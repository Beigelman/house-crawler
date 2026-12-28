import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { localCredentials } from '../../src/local-worker.ts';
import { flightDependencies } from '../../src/flight/dependencies.ts';
import { workerStore } from '../../src/runtime/supabase-worker-store.ts';
import { configurationFromEnvironment } from '../../src/runtime/config.ts';
import { pollWorker } from '../../src/runtime/poll-worker.ts';
import { harness } from '../support/property-fixtures.ts';

Deno.test('flight collection and scheduling default to enabled with a provider key', () => {
  const settings = {
    FLIGHT_ENABLED: undefined,
    FLIGHT_SCHEDULE_ENABLED: undefined,
    WORKER_SCHEDULE_ENABLED: undefined,
    FLIGHT_MONTHLY_LIMIT: undefined,
    FLIGHT_RUN_LIMIT: undefined,
    SERPAPI_KEY: 'test-key',
  };
  const previous = Object.keys(settings).map((key) =>
    [key, Deno.env.get(key)] as const
  );
  try {
    for (const [key, value] of Object.entries(settings)) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
    assert.equal(configurationFromEnvironment(false).flights?.scheduled, true);

    for (const key of ['FLIGHT_SCHEDULE_ENABLED', 'WORKER_SCHEDULE_ENABLED']) {
      Deno.env.set(key, 'false');
      assert.equal(
        configurationFromEnvironment(false).flights?.scheduled,
        false,
      );
      Deno.env.delete(key);
    }

    Deno.env.set('FLIGHT_ENABLED', 'false');
    assert.equal(configurationFromEnvironment(false).flights, undefined);

    Deno.env.delete('FLIGHT_ENABLED');
    Deno.env.delete('SERPAPI_KEY');
    assert.equal(configurationFromEnvironment(false).flights, undefined);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});

for (const mode of ['disabled', 'old_schema', 'enabled']) {
  Deno.test(`queue claim compatibility: flights ${mode}`, async () => {
    const claims: string[] = [];
    const client = createClient('http://127.0.0.1:54321', 'test-key', {
      auth: { persistSession: false },
      global: {
        fetch: (url, init) => {
          const rpc = String(url).split('/').at(-1);
          if (rpc === 'poll_flight_schedule' && mode === 'old_schema') {
            return Promise.resolve(
              Response.json({ code: 'PGRST202' }, { status: 404 }),
            );
          }
          if (rpc === 'claim_crawl_job') {
            const { p_kind } = JSON.parse(String(init?.body));
            claims.push(p_kind);
            if (
              mode !== 'enabled' &&
              !['worker', 'collect', 'validate'].includes(p_kind)
            ) {
              return Promise.resolve(
                Response.json({ code: '22023' }, { status: 400 }),
              );
            }
          }
          return Promise.resolve(Response.json(null));
        },
      },
    });
    const store = workerStore(client);
    let stopped = false;
    await pollWorker({
      ...harness(),
      store,
      flights: mode === 'disabled' ? undefined : flightDependencies({
        scheduled: false,
        apiKey: 'test',
        monthlyLimit: 1,
        runLimit: 1,
      }, client),
      sleep: () => {
        stopped = true;
        return Promise.resolve();
      },
      shouldStop: () => stopped,
    });
    assert.deepEqual(claims, [
      mode === 'enabled' ? 'multisource_worker' : 'worker',
    ]);
    await store.claim('collect', true);
    await store.claim('validate', true);
    assert.deepEqual(claims.slice(1), ['collect', 'validate']);
  });
}

Deno.test('local worker rejects remote and malformed CLI credentials without revealing keys', () => {
  const secret = 'sb_secret_example';
  const status = (api: string) =>
    JSON.stringify({ API_URL: api, SECRET_KEY: secret });
  const api = 'http://127.0.0.1:54321';
  assert.deepEqual(localCredentials(status(api)), { api, secret });
  for (
    const value of [
      status('https://remote.example'),
      status(api + '@example.test'),
      secret,
      '{}',
    ]
  ) {
    assert.throws(
      () => localCredentials(value),
      (error) => error instanceof Error && !error.message.includes(secret),
    );
  }
});
