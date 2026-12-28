import { getSupabaseClient } from '../platform/supabase-client.ts';
import type { FlightDependencies, PriceChange } from './ports.ts';
import { googleFlights, serpRequest } from './providers/google-flights.ts';
import type { SupabaseClient } from '@supabase/supabase-js';

export function flightDependencies(config: {
  apiKey: string;
  monthlyLimit: number;
  runLimit: number;
  scheduled: boolean;
}, client: SupabaseClient = getSupabaseClient()): FlightDependencies {
  async function call(name: string, args: Record<string, unknown>) {
    const { data, error } = await client.rpc(name, args);
    if (error) {
      if (name === 'poll_flight_schedule' && error.code === 'PGRST202') {
        throw new MissingFlightSchema();
      }
      throw new Error(`Database operation failed: ${name} (${error.code})`);
    }
    return data;
  }
  return {
    poll: () => call('poll_flight_schedule', { p_scheduled: config.scheduled }),
    provider: googleFlights,
    request: serpRequest(config.apiKey),
    runLimit: config.runLimit,
    reserve: async (job) =>
      await call('reserve_flight_request', {
        p_job: job.job_id,
        p_token: job.token,
        p_limit: config.monthlyLimit,
      }) === true,
    save: async (job, result) => {
      await call('save_flight_result', {
        p_job: job.job_id,
        p_token: job.token,
        p_search: result.search,
        p_leg: result.leg,
        p_requests: result.requests,
        p_error: result.error,
        p_quotes: result.quotes,
      });
    },
    priceChanges: async (job) =>
      await call('flight_price_changes', {
        p_job: job.job_id,
        p_token: job.token,
      }) as PriceChange[],
  };
}

export class MissingFlightSchema extends Error {
  constructor() {
    super(
      'Database missing poll_flight_schedule. Check SUPABASE_URL and migration 20261227120000_flight_search.sql.',
    );
  }
}
