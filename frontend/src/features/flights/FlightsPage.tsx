import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { FlightSearch } from '../../../../shared/flight';
import { Icon } from '../../components/Icon';
import { PageHeading } from '../../components/PageHeading';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { EmptyState } from '../../components/EmptyState';
import { flightSearchesQuery, flightStatusQuery } from './flights.api';
import { cabins, flightSearchStatus, tripLabel } from './flight-display';
import { FlightCollectButton } from './FlightCollectButton';
import { FlightHistory } from './FlightHistory';

function FlightCard(
  { search, offline }: {
    search: FlightSearch;
    offline: boolean;
  },
) {
  const status = flightSearchStatus(search);
  const active = status === 'Ativa';
  return (
    <article className='panel flight-card'>
      <div className='flight-heading'>
        <div>
          <span className='kicker'>
            {tripLabel(search.legs)}{' '}
            · Google Flights{search.tap_only ? ' · Somente TP' : ''}
          </span>
          <h2>{search.name}</h2>
          <small>
            {search.adults} {search.adults === 1 ? 'adulto' : 'adultos'} ·{' '}
            {cabins[search.cabin]}
          </small>
        </div>
        <div className='flight-actions'>
          <span className='badge' data-status={active ? 'active' : 'paused'}>
            {status}
          </span>
          <FlightCollectButton
            searchId={search.id}
            name={search.name}
            enabled={active && !offline}
          />
        </div>
      </div>
      <div className='flight-route'>
        {search.legs.map((l, i) => (
          <div key={i}>
            <strong>{l.origin} → {l.destination}</strong>
            <small>
              {l.date.split('-').reverse().join('/')}
              {l.flight ? ' · ' + l.flight : ''}
            </small>
          </div>
        ))}
      </div>
      <FlightHistory search={search} />
    </article>
  );
}

export function FlightsPage() {
  const profiles = useQuery({
    ...flightSearchesQuery,
    refetchInterval: 30000,
  });
  const worker = useQuery(flightStatusQuery);
  if (profiles.isPending || worker.isPending) return <LoadingState />;
  if (profiles.isError || worker.isError) {
    return (
      <ErrorState
        retry={() => {
          void profiles.refetch();
          void worker.refetch();
        }}
      />
    );
  }
  const searches = profiles.data;
  const status = worker.data;
  return (
    <>
      <PageHeading
        title='Voos'
        description='Acompanhe as cotações e o histórico de preços das suas viagens.'
        action={searches.length > 0 && (
          <Link className='button' to='/buscas'>Gerenciar buscas</Link>
        )}
      />
      <div className='flight-stack'>
        <div className='flight-banner'>
          <Icon name='plane' />
          <span>
            {status === 'scheduled'
              ? 'Coletas automáticas nos horários definidos em Buscas salvas.'
              : status === 'manual'
              ? 'Coleta manual disponível. Agendamento desligado.'
              : 'Coletor de voos offline ou desativado.'}
          </span>
        </div>
        {!searches.length && (
          <EmptyState>
            Crie uma busca de ida, ida e volta ou várias cidades.
          </EmptyState>
        )}
        {searches.map((search) => (
          <FlightCard
            key={search.id + '-' + search.revision}
            search={search}
            offline={status === 'offline'}
          />
        ))}
      </div>
    </>
  );
}
