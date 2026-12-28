import type { Database } from './database.types.ts';

export type FlightLeg = {
  origin: string;
  destination: string;
  date: string;
  flight?: string;
};

type Row = Database['public']['Tables']['flight_searches']['Row'];
export type FlightSearch = Omit<Row, 'legs' | 'schedule_since'> & {
  legs: FlightLeg[];
};

export type Segment = {
  origin: string;
  destination: string;
  departure: string;
  arrival: string;
  number: string;
  airline: string;
  operatedBy?: string;
};

export type Quote = {
  service: string;
  price_cents: number;
  segments: Segment[];
};

export function isReturn(legs: FlightLeg[]) {
  return legs.length === 2 && legs[0].origin === legs[1].destination &&
    legs[0].destination === legs[1].origin;
}

export function monthlyRequests(legCount: number, dailyRuns: number) {
  return 31 * legCount * dailyRuns;
}

export function flightResultLeg(legs: FlightLeg[]) {
  return legs.length === 1 ? 1 : 0;
}
