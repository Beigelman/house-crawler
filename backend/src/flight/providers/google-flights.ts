import {
  type FlightLeg,
  type FlightSearch,
  isReturn,
  type Quote,
  type Segment,
} from '../../../../shared/flight.ts';
import { toCentavos } from '../../../../shared/money.ts';
import { FlightError, type FlightProvider } from '../ports.ts';

const classes: Record<string, string> = {
  economy: '1',
  premium: '2',
  business: '3',
  first: '4',
};

function parameters(profile: FlightSearch, legs: FlightLeg[]) {
  const type = legs.length === 1 ? '2' : isReturn(legs) ? '1' : '3';
  const params = new URLSearchParams({
    engine: 'google_flights',
    gl: 'br',
    hl: 'pt-br',
    currency: 'BRL',
    adults: String(profile.adults),
    travel_class: classes[profile.cabin],
    type,
    no_cache: 'true',
  });
  if (profile.tap_only) params.set('include_airlines', 'TP');
  if (type === '3') {
    params.set(
      'multi_city_json',
      JSON.stringify(legs.map(({ origin, destination, date }) => ({
        departure_id: origin,
        arrival_id: destination,
        date,
      }))),
    );
  } else {
    params.set('departure_id', legs[0].origin);
    params.set('arrival_id', legs[0].destination);
    params.set('outbound_date', legs[0].date);
    if (type === '1') params.set('return_date', legs[1].date);
  }
  return params;
}

function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new FlightError('invalid_response');
  }
  return value as Record<string, unknown>;
}
function field(value: unknown, format: RegExp) {
  if (typeof value !== 'string' || !format.test(value)) {
    throw new FlightError('invalid_response');
  }
  return value;
}

function segment(raw: unknown): Segment {
  const f = object(raw);
  const from = object(f.departure_airport);
  const to = object(f.arrival_airport);
  const time = /^\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d$/;
  return {
    origin: field(from.id, /^[A-Z]{3}$/),
    destination: field(to.id, /^[A-Z]{3}$/),
    departure: field(from.time, time),
    arrival: field(to.time, time),
    number: field(f.flight_number, /^[A-Z0-9]{2}\s*\d{1,4}$/).replace(
      /\s/g,
      '',
    ),
    airline: field(f.airline, /^.{1,120}$/),
    ...(typeof f.operated_by === 'string' ? { operatedBy: f.operated_by } : {}),
  };
}

function options(raw: unknown, leg: FlightLeg, tapOnly: boolean) {
  const body = object(raw);
  const status = typeof body.search_metadata === 'object' &&
      body.search_metadata !== null && 'status' in body.search_metadata
    ? body.search_metadata.status
    : undefined;
  if (body.error && status !== 'Success') throw new FlightError('provider');
  if (
    body.search_parameters && object(body.search_parameters).currency !== 'BRL'
  ) throw new FlightError('invalid_response');
  const lists = [body.best_flights, body.other_flights].filter((x) =>
    x !== undefined
  );
  // SerpApi reports empty results as Success with an error message.
  if (body.error && !lists.length) return [];
  if (!lists.length || !lists.every(Array.isArray)) {
    throw new FlightError('invalid_response');
  }
  const found = [];
  let malformed = false;
  for (const item of lists.flat()) {
    try {
      const offer = object(item);
      if (!Array.isArray(offer.flights) || !offer.flights.length) {
        throw new FlightError('invalid_response');
      }
      const segments = offer.flights.map(segment);
      if (
        segments[0].origin !== leg.origin ||
        segments.at(-1)!.destination !== leg.destination ||
        !segments[0].departure.startsWith(leg.date) ||
        segments.some((s, i) =>
          i > 0 && segments[i - 1].destination !== s.origin
        )
      ) throw new FlightError('invalid_response');
      if (tapOnly && segments.some((s) => !s.number.startsWith('TP'))) continue;
      if (
        leg.flight && segments.map((s) => s.number).join(',') !== leg.flight
      ) continue;
      const price = typeof offer.price === 'number'
        ? toCentavos(offer.price)
        : 0;
      if (!Number.isSafeInteger(price) || price <= 0) {
        throw new FlightError('invalid_response');
      }
      found.push({ segments, price, token: offer.departure_token });
    } catch (e) {
      if (!(e instanceof FlightError)) throw e;
      malformed = true;
    }
  }
  if (!found.length && malformed) throw new FlightError('invalid_response');
  return found.sort((a, b) => a.price - b.price);
}

// Follow one selection path. Intermediate prices are never leg observations.
export const googleFlights: FlightProvider = {
  async search(profile, legs, request) {
    const params = parameters(profile, legs);
    const selected: Segment[] = [];
    const quotes = new Map<string, Quote>();
    for (const [i, leg] of legs.entries()) {
      const choices = options(
        await request(new URLSearchParams(params)),
        leg,
        profile.tap_only,
      );
      if (!choices.length) return [];
      if (i < legs.length - 1) {
        const next = choices.find((x) =>
          typeof x.token === 'string' && x.token
        );
        if (!next || typeof next.token !== 'string') {
          throw new FlightError('incomplete');
        }
        selected.push(...next.segments);
        params.set('departure_token', next.token);
        continue;
      }
      for (const choice of choices) {
        const segments = [...selected, ...choice.segments];
        const service = segments.map((s) =>
          [s.origin, s.destination, s.departure.slice(0, 10), s.number].join(
            '-',
          )
        ).join('/');
        if (!quotes.has(service)) {
          quotes.set(service, { service, segments, price_cents: choice.price });
        }
      }
    }
    return [...quotes.values()];
  },
};

// Never pass credential-bearing URLs, provider payloads or thrown fetch errors to logs.
export function serpRequest(apiKey: string, send = fetch) {
  return async (
    params: URLSearchParams,
    signal: AbortSignal,
  ): Promise<unknown> => {
    const url = new URL('https://serpapi.com/search.json');
    url.search = params.toString();
    url.searchParams.set('api_key', apiKey);
    const timeout = AbortSignal.timeout(45000);
    try {
      const response = await send(url, {
        signal: AbortSignal.any([signal, timeout]),
        redirect: 'error',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new FlightError(
          response.status === 429
            ? 'rate_limit'
            : [401, 403].includes(response.status)
            ? 'credentials'
            : 'provider',
        );
      }
      return await response.json();
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof FlightError) throw e;
      throw new FlightError(
        timeout.aborted
          ? 'timeout'
          : e instanceof SyntaxError
          ? 'invalid_response'
          : 'network',
      );
    }
  };
}
