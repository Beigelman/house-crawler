import assert from 'node:assert/strict';
import { executeRun } from '../../src/runtime/execute-run.ts';
import type { ValidationResult } from '../../src/property/ports.ts';
import type { WorkerDependencies } from '../../src/runtime/ports.ts';
import { WimoveisProvider } from '../../src/property/providers/wimoveis.ts';
import { exitCode } from '../../src/runtime/exit-code.ts';
import { harness, listing, params } from '../support/property-fixtures.ts';

Deno.test('provider distinguishes removal, missing fields, blocking and HTTP errors', async () => {
  const original = globalThis.fetch;
  try {
    const provider = new WimoveisProvider(params);
    for (
      const [status, html, expected, reason] of [
        [410, '', 'removed', undefined],
        [
          200,
          '<div class="price-value">R$ 500.000</div>',
          'unknown',
          'missing_title',
        ],
        [200, '<h1>Apartment</h1>', 'unknown', 'missing_price'],
        [
          200,
          '<form id="challenge-form">Anúncio removido</form>',
          'unknown',
          'provider_blocked',
        ],
        [403, '', 'unknown', 'provider_blocked'],
        [400, '', 'unknown', 'unexpected_http_status'],
      ] as const
    ) {
      globalThis.fetch = () => Promise.resolve(new Response(html, { status }));
      const result = await provider.verify(listing.url);
      assert.equal(result.last_check_result, expected);
      assert.equal(
        result.last_check_result === 'unknown' ? result.reason : undefined,
        reason,
      );
      assert.equal(result.http_status, status);
      assert.equal(result.attempts, 1);
    }
  } finally {
    globalThis.fetch = original;
  }
});

const active = { last_check_result: 'active' } as const;
const removed = { last_check_result: 'removed' } as const;
const unknown = {
  last_check_result: 'unknown',
  reason: 'provider_blocked',
  http_status: 403,
  attempts: 1,
} as const;

function validator(results: ValidationResult[], blockedProvider = false) {
  const h = harness();
  const attempts: ValidationResult[] = [];
  const deps: WorkerDependencies = {
    ...h,
    sleep: () => Promise.resolve(),
    store: {
      ...h.store,
      claim: () =>
        Promise.resolve({
          job_id: 'run',
          token: 1,
          kind: 'validate',
          searches: [],
        }),
      listings: () =>
        Promise.resolve(results.map((result, i) => ({
          ...listing,
          url: (blockedProvider && result.last_check_result === 'unknown'
            ? 'https://www.dfimoveis.com.br/imovel/a'
            : listing.url) + '/' + i,
        }))),
      recordValidation: (_run, _url, result) => {
        attempts.push(result);
        return Promise.resolve();
      },
    },
    providers: (id) => ({
      ...h.providers(id),
      verify: (url) => Promise.resolve(results[Number(url.split('/').at(-1))]),
    }),
  };
  return { deps, attempts, calls: h.calls };
}

Deno.test('validation summary and exit code reflect definitive outcomes and configured health threshold', async () => {
  const cases = [
    {
      results: [active, removed],
      state: 'succeeded',
      health: 'healthy',
      code: 0,
    },
    { results: [], state: 'succeeded', health: 'healthy', code: 0 },
    {
      results: [
        ...Array(305).fill(active),
        ...Array(25).fill(removed),
        unknown,
      ],
      state: 'succeeded',
      health: 'completed_with_warnings',
      code: 0,
    },
    {
      results: [active, unknown, unknown],
      state: 'partial',
      health: 'degraded',
      code: 1,
    },
    {
      results: [unknown],
      state: 'failed',
      health: 'degraded',
      code: 1,
      limit: 99,
    },
    {
      results: [active, unknown],
      state: 'succeeded',
      health: 'completed_with_warnings',
      code: 0,
      limit: 50,
    },
    {
      results: [...Array(100).fill(active), ...Array(5).fill(unknown)],
      blockedProvider: true,
      state: 'partial',
      health: 'degraded',
      code: 1,
    },
  ];
  for (const test of cases) {
    const { deps, attempts } = validator(test.results, test.blockedProvider);
    const result = await executeRun('validate', {
      ...deps,
      validationMaxUnknownPercent: test.limit,
    });
    assert.equal(result.state, test.state);
    assert.equal(exitCode(result.state), test.code);
    assert.ok(result.validation);
    assert.equal(result.validation.health, test.health);
    assert.equal(result.validation.failures, 0);
    assert.equal(
      result.validation.active,
      test.results.filter((r) => r === active).length,
    );
    assert.equal(
      result.validation.removed,
      test.results.filter((r) => r === removed).length,
    );
    assert.equal(
      result.validation.unknown,
      test.results.filter((r) => r === unknown).length,
    );
    assert.equal(result.validation.total, test.results.length);
    assert.equal(
      result.validation.successes,
      result.validation.active + result.validation.removed,
    );
    assert.deepEqual(
      result.validation.degraded_providers,
      test.blockedProvider ? ['dfimoveis'] : [],
    );
    assert.deepEqual(attempts, test.results);
  }
});

Deno.test('unexpected provider and database errors abort validation and mark the run failed', async () => {
  for (const stage of ['provider', 'database']) {
    const { deps, attempts, calls } = validator([active, active]);
    const fail = () => Promise.reject(new Error(stage + ' unavailable'));
    if (stage === 'database') deps.store.recordValidation = fail;
    else {
      const providers = deps.providers;
      deps.providers = (...args) => ({ ...providers(...args), verify: fail });
    }
    await assert.rejects(
      () => executeRun('validate', deps),
      new RegExp(stage + ' unavailable'),
    );
    assert.deepEqual(attempts, []);
    assert.deepEqual(calls, [{
      name: 'finish',
      value: { state: 'failed', email: 'not_needed' },
    }]);
  }
});

Deno.test('validator wrapper forwards the command exit code and pings Healthchecks', async () => {
  const dir = await Deno.makeTempDir();
  try {
    const fakeDeno = dir + '/deno';
    const fakeCurl = dir + '/curl';
    await Deno.writeTextFile(
      fakeDeno,
      '#!/bin/bash\nexit "$TEST_EXIT_CODE"\n',
      { mode: 0o700 },
    );
    await Deno.writeTextFile(
      fakeCurl,
      '#!/bin/bash\ncase "${!#}" in */start) path=start;; */fail) path=fail;; *) path=success;; esac\nprintf "%s\\n" "$path" >> "$TEST_PING_LOG"\n',
      { mode: 0o700 },
    );
    for (const code of [0, 1, 2]) {
      const log = dir + '/pings-' + code;
      const wrapper = new URL(
        '../../scripts/run-house-validator.sh',
        import.meta.url,
      );
      const result = await new Deno.Command(wrapper, {
        env: {
          DENO_BIN: fakeDeno,
          CURL_BIN: fakeCurl,
          TEST_EXIT_CODE: String(code),
          TEST_PING_LOG: log,
        },
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assert.equal(result.code, code);
      assert.equal(
        await Deno.readTextFile(log),
        code === 0 ? 'start\nsuccess\n' : 'start\nfail\n',
      );
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
