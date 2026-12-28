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
    (await rpc('flight_price_changes', {
      p_job: job.job_id,
      p_token: job.token,
    }, jwt)).status,
    403,
  );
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

Deno.test('flight alerts compare the last matching fare and keep delivery failures separate', async () => {
  await local.reset();
  const [leg] = trip.legs;
  const recipient = 'flight-alerts@example.test';
  const search = {
    ...trip,
    name: 'Itália <2027>',
    legs: [leg],
    notification_emails: [recipient],
    schedule_since: '-infinity',
  };
  await sql`insert into flight_searches ${sql(search)}`;
  const flights = flightDependencies(config, admin);
  const jwt = await local.token();
  const emails: {
    to: string[];
    subject: string;
    html: string;
    text: string;
  }[] = [];
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const fetch = globalThis.fetch;
  let deliveryFails = false;
  Deno.env.set('RESEND_API_KEY', 're_local-flight-alert-test');
  globalThis.fetch = async (input, init) => {
    if (String(input) !== 'https://api.resend.com/emails') {
      return await fetch(input, init);
    }
    emails.push(JSON.parse(String(init?.body)));
    return deliveryFails
      ? Response.json({ name: 'validation_error', message: 'Rejected' }, {
        status: 422,
      })
      : Response.json({ id: 'local-flight-alert' });
  };
  async function run(
    response: unknown,
    expectedState: string,
    emailState: string,
    scheduled = false,
  ) {
    flights.request = () => Promise.resolve(response);
    if (scheduled) {
      assert.equal(
        (await flights.poll() as { outcome: string }).outcome,
        'accepted',
      );
    } else {
      await sql`update crawl_jobs set created_at = now() - interval '2 minutes'`;
      assert.equal(
        (await rpc('enqueue_flight', {
          p_search: trip.id,
          p_key: crypto.randomUUID(),
        }, jwt)).body,
        'accepted',
      );
    }
    const result = await executeRun('worker', {
      flights,
      store: workerStore(admin),
      providers: () => {
        throw Error('house provider');
      },
      sendEmail: () => {
        throw Error('property notification');
      },
    });
    assert.equal(result.state, expectedState);
    const [job] =
      await sql`select email_state from crawl_jobs where id = ${result
        .job_id!}`;
    assert.equal(job.email_state, emailState);
  }
  const offers = (first: number, second: number) => ({
    best_flights: [option(leg, first, 'TP 11'), option(leg, second, 'TP 12')],
  });
  try {
    await run(offers(1250, 2250), 'succeeded', 'not_needed', true);
    await run(offers(1250, 2250), 'succeeded', 'not_needed');
    await run({ best_flights: [] }, 'succeeded', 'not_needed');
    await run({}, 'failed', 'not_needed');
    assert.equal(emails.length, 0);

    await run(
      {
        best_flights: [
          ...offers(1350, 2050).best_flights,
          option(leg, 800, 'TP 13'),
        ],
      },
      'succeeded',
      'sent',
    );
    assert.equal(emails.length, 2);
    const [increase, decrease] = emails;
    assert.deepEqual(increase.to, [recipient]);
    assert.deepEqual(decrease.to, [recipient]);
    assert.match(increase.subject, /Aumento/);
    assert.match(
      increase.text,
      /Preço anterior: R\$\s1\.250,00\nPreço atual: R\$\s1\.350,00/,
    );
    assert.match(increase.html, /Itália &lt;2027&gt;/);
    assert.match(increase.html, /TP11 · BSB → LIS/);
    assert.match(decrease.subject, /Queda/);
    assert.match(
      decrease.text,
      /Preço anterior: R\$\s2\.250,00\nPreço atual: R\$\s2\.050,00/,
    );
    assert.match(decrease.html, /TP12 · BSB → LIS/);
    assert(!emails.some(({ text }) => text.includes('TP13')));

    await run(offers(1350, 2050), 'succeeded', 'not_needed');
    deliveryFails = true;
    await run(offers(1500, 2050), 'succeeded', 'failed');
    await sql`update flight_searches set adults = 2 where id = ${trip.id}`;
    await run(offers(2000, 2500), 'succeeded', 'not_needed');
    await sql`update flight_searches set notification_emails = '{}' where id = ${trip.id}`;
    await run(offers(2100, 2500), 'succeeded', 'not_needed');
    assert.equal(emails.length, 3);
  } finally {
    globalThis.fetch = fetch;
    if (apiKey === undefined) Deno.env.delete('RESEND_API_KEY');
    else Deno.env.set('RESEND_API_KEY', apiKey);
  }
});
globalThis.addEventListener('unload', () => void sql.end());
