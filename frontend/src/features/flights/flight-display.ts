import {
  type FlightLeg,
  type FlightSearch,
  isReturn,
} from '../../../../shared/flight';

export const cabins: Record<string, string> = {
  economy: 'Econômica',
  premium: 'Econômica premium',
  business: 'Executiva',
  first: 'Primeira classe',
};

export function tripLabel(legs: FlightLeg[]) {
  return legs.length === 1
    ? 'Só ida'
    : isReturn(legs)
    ? 'Ida e volta'
    : 'Várias cidades';
}

export function today(zone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(
    new Date(),
  );
}

export function flightSearchStatus(search: FlightSearch) {
  if (search.first_departure < today(search.origin_zone)) return 'Encerrada';
  return search.enabled ? 'Ativa' : 'Pausada';
}
