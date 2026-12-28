import type { FlightLeg, FlightSearch } from '../../../shared/flight.ts';
import { flightScheduleTimes } from '../../../shared/schedule.ts';

export const trip: FlightSearch = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Itália',
  notification_emails: [],
  revision: 1,
  schedule_times: flightScheduleTimes,
  enabled: true,
  adults: 1,
  origin_zone: 'America/Sao_Paulo',
  first_departure: '2099-05-01',
  cabin: 'economy',
  tap_only: true,
  legs: [
    { origin: 'BSB', destination: 'LIS', date: '2099-05-01' },
    { origin: 'LIS', destination: 'FCO', date: '2099-05-05' },
    { origin: 'FCO', destination: 'BSB', date: '2099-05-15' },
  ],
};

export function option(
  leg: FlightLeg,
  price = 1250.29,
  number = 'TP 123',
  token?: string,
) {
  return {
    price,
    departure_token: token,
    flights: [{
      departure_airport: { id: leg.origin, time: leg.date + ' 09:00' },
      arrival_airport: { id: leg.destination, time: leg.date + ' 12:00' },
      airline: 'TAP Air Portugal',
      flight_number: number,
    }],
  };
}
