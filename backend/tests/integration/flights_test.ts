import assert from 'node:assert/strict';
import * as local from '../support/local.ts';
import { option, trip } from '../support/flight-fixtures.ts';
import { flightDependencies } from '../../src/flight/dependencies.ts';
import { executeRun } from '../../src/runtime/execute-run.ts';
import { workerStore } from '../../src/runtime/supabase-worker-store.ts';

const { sql, rpc, admin } = local;
const config = {
  apiKey: 'test',
  scheduled: true,
  monthlyLimit: 20,
  runLimit: 10,
};

Deno.test('flight slots, access and concurrent scheduling share property queue', async () => {
  await local.reset();
  for (
    const [now, expected] of [
      ['2099-05-01T12:59:59Z', '2099-04-30T23:00:00Z'],
      ['2099-05-01T13:00:00Z', '2099-05-01T13:00:00Z'],
      ['2099-05-01T22:59:59Z', '2099-05-01T13:00:00Z'],
      ['2099-05-01T23:00:00Z', '2099-05-01T23:00:00Z'],
    ]
  ) {
    const [row] =
      await sql`select private.latest_search_slot(${now}::timestamptz, array['10:00','20:00']) as slot`;
    assert.equal(+new Date(row.slot), Date.parse(expected));
  }
  const poll = () => rpc('poll_flight_schedule', { p_scheduled: true });
  const jwt = await local.token();
  for (const auth of [jwt, local.config.ANON_KEY]) {
    assert(
      [401, 403].includes(
        (await rpc('poll_flight_schedule', { p_scheduled: true }, auth)).status,
      ),
    );
  }
  assert.equal((await poll()).body.outcome, 'no_profiles');
  await sql`insert into flight_searches ${
    sql({ ...trip, schedule_since: '-infinity' })
  }`;
  const jobs = await Promise.all([poll(), poll(), poll()]);
  assert.equal(jobs.filter((j) => j.body.outcome === 'accepted').length, 1);
  assert.equal((await rpc('enqueue_scheduled_crawl', {})).body.outcome, 'busy');
  assert.equal(await local.begin('worker'), null);
  const job = await local.begin('multisource_worker');
  assert.equal(job.kind, 'flight_collect');
  assert.equal(job.searches[0].legs.length, 3);
  await sql`update flight_searches set adults=2`;
  assert.equal(
    (await sql`select revision from flight_searches`)[0].revision,
    2,
  );
  const save = {
    p_job: job.job_id,
    p_token: job.token,
    p_leg: 0,
    p_search: trip.id,
    p_error: null,
    p_requests: 3,
    p_quotes: [],
  };
  assert.equal((await rpc('save_flight_result', save, jwt)).status, 403);
  assert.equal(
    (await rpc('save_flight_result', { ...save, p_leg: 5 })).status,
    400,
  );
  for (let i = 0; i < 2; i++) {
    assert((await rpc('save_flight_result', save)).status < 300);
  }
  const rows = await sql`select revision from flight_source_runs`;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].revision, 1);
  await sql`update private.worker_state set lease_expires_at='-infinity'`;
  assert.equal((await rpc('save_flight_result', save)).status, 400);
  assert.equal(await local.begin('multisource_worker'), null);
  assert.equal((await poll()).body.outcome, 'replayed');
});

Deno.test('manual and scheduled jobs preserve unchanged prices and enforce monthly budget', async () => {
  await local.reset();
  const search = { ...trip, legs: [trip.legs[0]], schedule_since: '-infinity' };
  await sql`insert into flight_searches ${sql(search)}`;
  const flights = flightDependencies({ ...config, monthlyLimit: 2 }, admin);
  flights.request = () =>
    Promise.resolve({ best_flights: [option(trip.legs[0])] });
  const run = () =>
    executeRun('worker', {
      flights,
      store: workerStore(admin),
      providers: () => {
        throw Error('house provider');
      },
      sendEmail: () => {
        throw Error('property notification');
      },
    });
  const jwt = await local.token();
  const enqueue = (key: string) =>
    rpc('enqueue_flight', { p_key: key, p_search: trip.id }, jwt);
  const key = crypto.randomUUID();
  assert.equal((await enqueue(key)).body, 'offline');
  await flights.poll();
  assert.equal((await run()).state, 'succeeded');
  assert.equal((await enqueue(key)).body, 'accepted');
  assert.equal((await enqueue(key)).body, 'replayed');
  assert.equal((await run()).state, 'succeeded');
  assert.equal((await enqueue(crypto.randomUUID())).body, 'rate_limited');
  const prices = await sql`select price_cents from flight_price_observations`;
  assert.deepEqual(prices.map((x) => Number(x.price_cents)), [125029, 125029]);
  await sql`update crawl_jobs set created_at=now()-interval '2 minutes'`;
  assert.equal((await enqueue(crypto.randomUUID())).body, 'accepted');
  assert.equal((await run()).state, 'failed');
  assert.equal(
    (await sql`select count(*)::int as n from flight_price_observations`)[0].n,
    2,
  );
  assert.equal(
    (await sql`select error_category from flight_source_runs order by id desc limit 1`)[
      0
    ].error_category,
    'budget',
  );
});
globalThis.addEventListener('unload', () => void sql.end());
