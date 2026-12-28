import type { FlightLeg, FlightSearch, Quote } from '../../../shared/flight.ts';

export type FlightJob = {
  kind: 'flight_collect';
  job_id: string;
  token: number;
  searches: FlightSearch[];
};

export interface FlightProvider {
  search(
    profile: FlightSearch,
    legs: FlightLeg[],
    request: (params: URLSearchParams) => Promise<unknown>,
  ): Promise<Quote[]>;
}
export type Result = {
  search: string;
  leg: number;
  requests: number;
  error: string | null;
  quotes: Quote[];
};

export interface FlightDependencies {
  poll(): Promise<unknown>;
  provider: FlightProvider;
  request(params: URLSearchParams, signal: AbortSignal): Promise<unknown>;
  reserve(job: FlightJob): Promise<boolean>;
  save(job: FlightJob, result: Result): Promise<void>;
  runLimit: number;
}
export class FlightError extends Error {
  constructor(
    readonly category:
      | 'budget'
      | 'network'
      | 'timeout'
      | 'rate_limit'
      | 'credentials'
      | 'provider'
      | 'invalid_response'
      | 'incomplete',
  ) {
    super(category);
  }
}
