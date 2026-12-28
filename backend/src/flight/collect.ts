import { flightResultLeg } from '../../../shared/flight.ts';
import {
  type FlightDependencies,
  FlightError,
  type FlightJob,
  type Result,
} from './ports.ts';

export async function collectFlights(
  job: FlightJob,
  deps: FlightDependencies | undefined,
  signal: AbortSignal,
) {
  if (!deps) throw new Error('Flight collection disabled');
  let successes = 0;
  let failures = 0;
  let requests = 0;
  let stopped: FlightError | undefined;
  const cache = new Map<string, unknown>();
  for (const profile of job.searches) {
    signal.throwIfAborted();
    const result: Result = {
      search: profile.id,
      leg: flightResultLeg(profile.legs),
      requests: 0,
      quotes: [],
      error: null,
    };
    try {
      result.quotes = await deps.provider.search(
        profile,
        profile.legs,
        async (params) => {
          signal.throwIfAborted();
          const key = params.toString();
          if (cache.has(key)) return cache.get(key);
          if (stopped) throw stopped;
          if (
            requests >= deps.runLimit || !await deps.reserve(job)
          ) throw new FlightError('budget');
          requests++;
          result.requests++;
          const data = await deps.request(params, signal);
          cache.set(key, data);
          return data;
        },
      );
      successes++;
    } catch (e) {
      signal.throwIfAborted();
      if (!(e instanceof FlightError)) throw e;
      if (['budget', 'rate_limit', 'credentials'].includes(e.category)) {
        stopped = e;
      }
      result.error = e.category;
      failures++;
    }
    signal.throwIfAborted();
    await deps.save(job, result);
  }
  return { kind: 'flight_collect' as const, successes, failures };
}
