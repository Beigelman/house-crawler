import { flightResultLeg, type FlightSearch } from '../../../../shared/flight';
import { supabase } from '../../lib/supabase';
import { check } from '../../lib/query-result';

export const flightSearchesQuery = {
  queryKey: ['flight-searches'],
  queryFn: async () =>
    (check(
      await supabase.from('flight_searches').select('*').order('name').order(
        'id',
      ),
    ) ?? []) as FlightSearch[],
};

export const flightStatusQuery = {
  queryKey: ['flight-status'],
  queryFn: async () => check(await supabase.rpc('flight_status')) ?? 'offline',
  refetchInterval: 30000,
};

export async function saveFlight(profile: FlightSearch) {
  const { id, revision } = profile;
  const values = {
    adults: profile.adults,
    cabin: profile.cabin,
    enabled: profile.enabled,
    first_departure: profile.legs[0].date,
    legs: profile.legs,
    name: profile.name.trim(),
    notification_emails: profile.notification_emails,
    origin_zone: profile.origin_zone,
    schedule_times: profile.schedule_times.slice().sort(),
    tap_only: profile.tap_only,
  };
  if (!revision) {
    check(await supabase.from('flight_searches').insert({ id, ...values }));
  } else {
    check(
      await supabase.from('flight_searches').update(values).eq('id', id).eq(
        'revision',
        revision,
      ).select('id').single(),
    );
  }
}

export async function flightHistory(search: FlightSearch) {
  return check(
    await supabase.from('flight_source_runs')
      .select(
        'id, observed_at, outcome, error_category, flight_price_observations(service,segments,price_cents)',
      )
      .eq('search_id', search.id).eq('revision', search.revision).eq(
        'source',
        'google_flights',
      ).eq('leg', flightResultLeg(search.legs))
      .order('observed_at', { ascending: false }).limit(62),
  ) ?? [];
}

export async function latestFlightQuote(search: FlightSearch) {
  return check(
    await supabase.from('flight_source_runs')
      .select('observed_at,outcome,flight_price_observations(price_cents)')
      .eq('search_id', search.id)
      .eq('revision', search.revision)
      .eq('source', 'google_flights')
      .eq('leg', flightResultLeg(search.legs))
      .order('observed_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .order('price_cents', { referencedTable: 'flight_price_observations' })
      .limit(1, { referencedTable: 'flight_price_observations' })
      .maybeSingle(),
  );
}

export async function enqueueFlight(id: string, key: string) {
  return check(
    await supabase.rpc('enqueue_flight', { p_search: id, p_key: key }),
  );
}
