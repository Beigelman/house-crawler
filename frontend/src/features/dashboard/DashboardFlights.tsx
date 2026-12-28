import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { FlightSearch } from '../../../../shared/flight';
import {
  flightSearchesQuery,
  flightStatusQuery,
  latestFlightQuote,
} from '../flights/flights.api';
import { flightSearchStatus } from '../flights/flight-display';
import { date, money } from '../../lib/formatters';
import { ErrorState } from '../../components/ErrorState';
import { LoadingState } from '../../components/LoadingState';
import { Icon } from '../../components/Icon';

const number = new Intl.NumberFormat('pt-BR');

function FlightQuote({ search }: { search: FlightSearch }) {
  const latest = useQuery({
    queryKey: ['flight-latest-quote', search.id, search.revision],
    queryFn: () => latestFlightQuote(search),
    refetchInterval: 30000,
  });
  const sample = latest.data;
  const price = sample?.flight_price_observations[0]?.price_cents;
  const status = latest.isPending
    ? 'Carregando…'
    : latest.isError
    ? 'Cotação indisponível'
    : !sample
    ? 'Aguardando coleta'
    : sample.outcome === 'failed'
    ? 'Falha na última coleta'
    : 'Sem oferta';

  return (
    <li className='dashboard-flight-row'>
      <div>
        <strong>{search.name}</strong>
        <small>
          {search.legs.map(({ origin, destination }) =>
            `${origin} → ${destination}`
          ).join(' · ')}
        </small>
      </div>
      <div>
        {price === undefined
          ? <small>{status}</small>
          : <strong>{money(price)}</strong>}
        {sample && <small>{date(sample.observed_at)}</small>}
      </div>
    </li>
  );
}

export function DashboardFlights() {
  const profiles = useQuery({ ...flightSearchesQuery, refetchInterval: 30000 });
  const worker = useQuery(flightStatusQuery);
  const active = (profiles.data ?? [])
    .filter((search) => flightSearchStatus(search) === 'Ativa')
    .sort((a, b) => a.first_departure.localeCompare(b.first_departure));
  const collector = worker.isPending
    ? 'Carregando…'
    : worker.data === 'scheduled'
    ? 'Agendado'
    : worker.data === 'manual'
    ? 'Manual'
    : 'Indisponível';

  return (
    <section
      className='panel dashboard-domain'
      aria-labelledby='overview-flights'
    >
      <header className='dashboard-domain-heading'>
        <span className='icon-tile'>
          <Icon name='plane' />
        </span>
        <h2 id='overview-flights'>Voos</h2>
        <Link className='text-action' to='/voos'>
          Ver voos <Icon name='arrow' />
        </Link>
      </header>
      {profiles.isPending
        ? <LoadingState />
        : profiles.isError
        ? <ErrorState retry={() => void profiles.refetch()} />
        : (
          <>
            <div className='stats'>
              <article>
                <span>Buscas ativas</span>
                <strong>{number.format(active.length)}</strong>
              </article>
              <article>
                <span>Coletor de voos</span>
                <strong className='dashboard-mode'>{collector}</strong>
              </article>
            </div>
            {active.length > 0
              ? (
                <div>
                  <h3>Últimas cotações das próximas viagens</h3>
                  <ul className='dashboard-flight-list'>
                    {active.slice(0, 3).map((search) => (
                      <FlightQuote key={search.id} search={search} />
                    ))}
                  </ul>
                </div>
              )
              : (
                <p>
                  Nenhuma busca de voos ativa.{' '}
                  <Link to='/buscas'>Gerenciar buscas de voos</Link>
                </p>
              )}
          </>
        )}
    </section>
  );
}
