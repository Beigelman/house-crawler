import assert from 'node:assert/strict';
import * as local from '../support/local.ts';
import { trip } from '../support/flight-fixtures.ts';
import { propertyScheduleTimes } from '../../../shared/schedule.ts';
import { workerStore } from '../../src/runtime/supabase-worker-store.ts';
import { pollWorker } from '../../src/runtime/poll-worker.ts';

Deno.test('SCHED-01 Brasília slots include exact boundaries and midnight catch-up', async () => {
  const cases = [
    ['2026-11-19T08:59:59Z', '2026-11-19T01:00:00Z'],
    ['2026-11-19T09:00:00Z', '2026-11-19T09:00:00Z'],
    ['2026-11-19T16:59:59Z', '2026-11-19T09:00:00Z'],
    ['2026-11-19T17:00:00Z', '2026-11-19T17:00:00Z'],
    ['2026-11-20T00:59:59Z', '2026-11-19T17:00:00Z'],
    ['2026-11-20T01:00:00Z', '2026-11-20T01:00:00Z'],
    ['2026-11-20T03:00:00Z', '2026-11-20T01:00:00Z'],
  ];
  for (const [now, expected] of cases) {
    const [row] = await local
      .sql`select private.latest_search_slot(${now}::timestamptz, array['06:00','14:00','22:00']) as slot`;
    assert.equal(
      new Date(row.slot).toISOString(),
      new Date(expected).toISOString(),
    );
  }
});

Deno.test('per-search schedules dispatch across both kinds in slot order and support manual-only searches', async () => {
  await local.reset();
  const { sql } = local;
  const manual = '55555555-5555-4555-8555-555555555555';
  const overlapping = '66666666-6666-4666-8666-666666666666';
  await sql`update saved_searches set schedule_times = array['06:00','08:45']`;
  await sql`insert into saved_searches
    select (jsonb_populate_record(null::saved_searches, to_jsonb(s) || jsonb_build_object(
      'id', ${manual}::text, 'schedule_times', '[]'::jsonb))).*
    from saved_searches s where id = ${local.profile}`;
  await sql`insert into flight_searches ${
    sql({ ...trip, schedule_times: ['07:15'] })
  }`;
  await sql`insert into flight_searches ${
    sql({
      ...trip,
      id: overlapping,
      schedule_times: ['08:45'],
    })
  }`;

  const poll = async () => {
    const [row] =
      await sql`select private.enqueue_due_searches(true, true, '2050-06-12T12:00:00Z') as result`;
    return row.result;
  };
  for (
    const [kind, search, slot] of [
      ['flight_collect', trip.id, '2050-06-12T10:15:00.000Z'],
      ['collect', local.profile, '2050-06-12T11:45:00.000Z'],
      ['flight_collect', overlapping, '2050-06-12T11:45:00.000Z'],
    ]
  ) {
    const result = await poll();
    assert.equal(result.outcome, 'accepted');
    const [job] =
      await sql`select * from crawl_jobs where id = ${result.job_id}`;
    assert.equal(job.kind, kind);
    assert.deepEqual(job.search_ids, [search]);
    assert.equal(new Date(job.scheduled_at).toISOString(), slot);
    await sql`update crawl_jobs set state = 'succeeded' where id = ${job.id}`;
  }
  assert.equal((await poll()).outcome, 'replayed');
  assert.equal(
    (await sql`select count(*)::int as count from crawl_jobs`)[0].count,
    3,
  );
  assert.equal(
    (await local.rpc('enqueue_crawl', {
      request_key: crypto.randomUUID(),
      search_ids: [manual],
    }, await local.token())).body.outcome,
    'accepted',
  );
});

Deno.test('schedule edits apply to future slots and keep the flight history revision', async () => {
  await local.reset();
  const { sql } = local;
  await sql`insert into flight_searches ${
    sql({ ...trip, schedule_since: '-infinity' })
  }`;
  assert.equal(
    (await local.rpc('poll_flight_schedule', { p_scheduled: true })).body
      .outcome,
    'accepted',
  );
  const [changed] =
    await sql`update flight_searches set schedule_times = array['07:25'] returning revision, schedule_since`;
  assert.equal(changed.revision, 1);
  const job = await local.begin('multisource_worker');
  assert.deepEqual(job.searches, []);
  const [row] =
    await sql`select private.enqueue_due_searches(false, true, ${changed.schedule_since}::timestamptz - interval '1 minute') as result`;
  assert.equal(row.result.outcome, 'no_profiles');

  for (const times of [['08:00', '08:00'], ['24:00'], [null]]) {
    await assert.rejects(
      async () =>
        await sql`update flight_searches set schedule_times = ${times}::text[]`,
      /check constraint/,
    );
  }
});

Deno.test('SCHED-02/03 concurrent polls persist one enabled-profile job and never replay completed slots', async () => {
  await local.reset();
  const secondProfile = '44444444-4444-4444-8444-444444444444';
  await local
    .sql`insert into saved_searches select (jsonb_populate_record(null::saved_searches,to_jsonb(s)||jsonb_build_object('id',${secondProfile}::text,'name','Second search'))).* from saved_searches s limit 1`;
  await local
    .sql`insert into saved_searches select (jsonb_populate_record(null::saved_searches,to_jsonb(s)||jsonb_build_object('id',gen_random_uuid(),'name','Disabled','enabled',false))).* from saved_searches s limit 1`;
  const results = await Promise.all(
    Array.from(
      { length: 4 },
      () => local.rpc('enqueue_scheduled_crawl', {}),
    ),
  );
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(results.filter((r) => r.body.outcome === 'accepted').length, 1);
  const rows = await local.sql`select * from crawl_jobs`;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].trigger, 'scheduled');
  assert.equal(rows[0].requested_by, null);
  assert.equal(rows[0].state, 'queued');
  assert.deepEqual([...rows[0].search_ids], [local.profile, secondProfile]);
  await local.sql`update crawl_jobs set state='succeeded'`;
  const replay = await local.rpc('enqueue_scheduled_crawl', {});
  assert.equal(replay.body.outcome, 'replayed');
  assert.equal(replay.body.job_id, rows[0].id);
  assert.equal((await local.sql`select * from crawl_jobs`).length, 1);
});

Deno.test('SCHED-04 active manual work defers scheduled work; empty setup enqueues nothing', async () => {
  await local.reset();
  await local.sql`update saved_searches set enabled=false`;
  assert.equal(
    (await local.rpc('enqueue_scheduled_crawl', {})).body.outcome,
    'no_profiles',
  );
  assert.equal((await local.sql`select * from crawl_jobs`).length, 0);
  await local.reset();
  const manual = await local.rpc('enqueue_crawl', {
    request_key: crypto.randomUUID(),
    search_ids: [local.profile],
  }, await local.token());
  assert.equal(manual.body.outcome, 'accepted');
  for (const state of ['queued', 'running']) {
    await local.sql`update crawl_jobs set state=${state}`;
    assert.equal(
      (await local.rpc('enqueue_scheduled_crawl', {})).body.outcome,
      'busy',
    );
    assert.equal((await local.sql`select * from crawl_jobs`).length, 1);
  }
  await local.sql`update crawl_jobs set state='succeeded'`;
  assert.equal(
    (await local.rpc('enqueue_scheduled_crawl', {})).body.outcome,
    'accepted',
  );
  assert.equal((await local.sql`select * from crawl_jobs`).length, 2);
});

Deno.test('SCHED-06 scheduled enqueue denies anonymous and authenticated callers', async () => {
  await local.reset();
  for (const jwt of [local.config.ANON_KEY, await local.token()]) {
    for (const fn of ['enqueue_scheduled_crawl', 'poll_search_schedules']) {
      const r = await local.rpc(fn, {}, jwt);
      assert.equal(r.status, jwt === local.config.ANON_KEY ? 401 : 403);
    }
  }
  assert.equal((await local.sql`select * from crawl_jobs`).length, 0);
});

Deno.test('SCHED-05 real worker adapter schedules, claims and completes a durable job', async () => {
  await local.reset();
  const store = workerStore(local.admin);
  let stopped = false;
  await pollWorker({
    schedule: store.schedule,
    store: {
      ...store,
      finish: async (run, state, email) => {
        await store.finish(run, state, email);
        stopped = true;
      },
    },
    providers: () => ({
      collect: () =>
        Promise.resolve({ properties: [], outcome: 'succeeded', error: null }),
      verify: () =>
        Promise.resolve({
          last_check_result: 'unknown',
          reason: 'missing_price',
        }),
    }),
    sendEmail: () => Promise.resolve({ success: true }),
    shouldStop: () => stopped,
  });
  const [row] = await local
    .sql`select state, search_snapshot from crawl_jobs`;
  assert.equal(row.state, 'succeeded');
  assert.deepEqual(row.search_snapshot.map((p: { id: string }) => p.id), [
    local.profile,
  ]);
});

Deno.test('combined worker scheduler queues the two kinds in turn and reports flight availability', async () => {
  await local.reset();
  await local.sql`insert into flight_searches ${
    local.sql({
      ...trip,
      schedule_times: propertyScheduleTimes,
      schedule_since: '-infinity',
    })
  }`;
  const store = workerStore(local.admin);
  for (const kind of ['collect', 'flight_collect']) {
    assert.equal((await store.scheduleTogether?.())?.outcome, 'accepted');
    const [job] = await local
      .sql`select * from crawl_jobs where state = 'queued'`;
    assert.equal(job.kind, kind);
    await local
      .sql`update crawl_jobs set state = 'succeeded' where id = ${job.id}`;
  }
  assert.equal((await store.scheduleTogether?.())?.outcome, 'replayed');
  assert.equal(
    (await local.rpc('flight_status', {}, await local.token())).body,
    'scheduled',
  );
});

globalThis.addEventListener('unload', () => void local.sql.end());

Deno.test('SCHED-05/07 actual worker CLI schedules by default with no manual request', async () => {
  await local.reset();
  const root = new URL('../..', import.meta.url).pathname;
  const cwd = await Deno.makeTempDir({ prefix: 'scheduled-worker-' });
  const worker = new Deno.Command(Deno.execPath(), {
    args: [
      'run',
      '-A',
      '--config=' + root + 'deno.json',
      '--preload=' + root + 'tests/support/cli_preload.ts',
      root + 'src/worker.ts',
    ],
    cwd,
    env: { PROPERTY_TEST_MODE: 'scheduled' },
    stdout: 'piped',
    stderr: 'piped',
  }).spawn();
  const output = worker.output();
  try {
    const deadline = Date.now() + 15000;
    let rows: { state: string }[] = [];
    do {
      rows = await local.sql`select state from crawl_jobs`;
      if (rows[0]?.state === 'succeeded') break;
      await new Promise((r) => setTimeout(r, 100));
    } while (Date.now() < deadline);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].state, 'succeeded');
    const [run] = await local.sql`select state from crawl_jobs`;
    assert.equal(run.state, 'succeeded');
  } finally {
    worker.kill('SIGTERM');
    await output;
    await Deno.remove(cwd, { recursive: true });
  }
});
