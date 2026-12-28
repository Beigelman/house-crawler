import assert from 'node:assert/strict';
import {
  googleFlights,
  serpRequest,
} from '../../src/flight/providers/google-flights.ts';
import { collectFlights } from '../../src/flight/collect.ts';
import { FlightError, type Result } from '../../src/flight/ports.ts';
import { option, trip } from '../support/flight-fixtures.ts';

Deno.test('Google multi-city follows selection tokens and only uses final price', async () => {
  const results: Result[] = [];
  const calls: URLSearchParams[] = [];
  const [a, b, c] = trip.legs;
  const responses = [
    [option(a, 2200, 'TP 11', 'one')],
    [option(b, 2450, 'TP 12', 'two')],
    [option(c, 3599.29, 'TP 13'), option(c, 4200, 'TP 13')],
  ];
  const summary = await collectFlights({
    kind: 'flight_collect',
    job_id: 'j',
    token: 1,
    searches: [trip, { ...trip, id: 'second' }],
  }, {
    provider: googleFlights,
    poll: () => Promise.resolve(),
    runLimit: 6,
    reserve: () => Promise.resolve(true),
    request: (params) => {
      calls.push(params);
      return Promise.resolve({ other_flights: responses.shift() });
    },
    save: (_, result) => {
      results.push(result);
      return Promise.resolve();
    },
    priceChanges: () => Promise.resolve([]),
  }, new AbortController().signal);
  assert.equal(summary.successes, 2);
  assert.equal(summary.failures, 0);
  assert.deepEqual(calls.map((c) => c.get('type')), ['3', '3', '3']);
  assert.equal(JSON.parse(calls[0].get('multi_city_json')!).length, 3);
  assert.deepEqual(calls.map((c) => c.get('departure_token')), [
    null,
    'one',
    'two',
  ]);
  assert(
    calls.every((c) =>
      c.get('include_airlines') === 'TP' && c.get('currency') === 'BRL'
    ),
  );
  assert.deepEqual(
    results.map((r) => r.quotes.map((q) => q.price_cents)),
    [[359929], [359929]],
  );
  assert.equal(results[0].quotes[0].segments.length, 3);
  assert.deepEqual(results.map((r) => r.leg), [0, 0]);
  assert.deepEqual(results.map((r) => r.requests), [3, 0]);
});

Deno.test('one-way pins, connections, TAP marketing and currency validation', async () => {
  const a = trip.legs[0];
  const offer = option({ ...a, destination: 'OPO' }, 100, 'TP 45');
  offer.flights.push(...option({ ...a, origin: 'OPO' }, 300, 'TP 46').flights);
  offer.flights[1].departure_airport.time = '2099-05-02 01:00';
  offer.flights[1].arrival_airport.time = '2099-05-02 02:00';
  const get = (flight: string) =>
    googleFlights.search(
      trip,
      [{ ...a, flight }],
      () => Promise.resolve({ best_flights: [offer, option(a, 10, 'AD 33')] }),
    );
  assert.equal((await get('TP45,TP46'))[0].price_cents, 10000);
  assert.deepEqual(await get('TP77'), []);
  assert.deepEqual(await get('AD33'), []);
  for (
    const value of [
      {},
      { search_parameters: { currency: 'USD' }, best_flights: [offer] },
      { other_flights: [{}] },
      { error: 'secret' },
    ]
  ) {
    await assert.rejects(
      googleFlights.search(trip, [a], () => Promise.resolve(value)),
      FlightError,
    );
  }
  await assert.rejects(
    googleFlights.search(
      trip,
      [a, { ...a, origin: 'LIS', destination: 'BSB' }],
      (p) => {
        assert.equal(p.get('type'), '1');
        return Promise.resolve({ other_flights: [option(a)] });
      },
    ),
    /incomplete/,
  );
});

Deno.test('SerpApi success with no flights is an empty result', async () => {
  const error = "Google Flights hasn't returned any results for this query.";
  for (const legs of [trip.legs, [trip.legs[0]]]) {
    assert.deepEqual(
      await googleFlights.search(
        trip,
        legs,
        () =>
          Promise.resolve({ search_metadata: { status: 'Success' }, error }),
      ),
      [],
    );
  }
  await assert.rejects(
    googleFlights.search(
      trip,
      trip.legs,
      () => Promise.resolve({ search_metadata: { status: 'Error' }, error }),
    ),
    (e: unknown) => e instanceof FlightError && e.category === 'provider',
  );
});

Deno.test('billing caps and credentials stop further calls, no token leakage', async () => {
  for (const status of [401, 429, 500]) {
    let sent = 0;
    const send: typeof fetch = () => {
      sent++;
      return Promise.resolve(new Response('secret', { status }));
    };
    const rows: Result[] = [];
    const summary = await collectFlights({
      kind: 'flight_collect',
      job_id: 'j',
      token: 1,
      searches: [trip, { ...trip, id: 'second' }, { ...trip, id: 'third' }],
    }, {
      provider: googleFlights,
      runLimit: 2,
      poll: () => Promise.resolve(),
      request: serpRequest('secret', send),
      reserve: () => Promise.resolve(true),
      save: (_, result) => {
        rows.push(result);
        return Promise.resolve();
      },
      priceChanges: () => Promise.resolve([]),
    }, new AbortController().signal);
    assert.equal(summary.failures, 3);
    assert.equal(sent, status === 500 ? 2 : 1);
    assert(!JSON.stringify(rows).includes('secret'));
    const stopped = status === 401 ? 'credentials' : 'rate_limit';
    assert.deepEqual(
      rows.map((row) => row.error),
      status === 500
        ? ['provider', 'provider', 'budget']
        : Array(3).fill(stopped),
    );
  }
});
