import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { dashboard } from './dashboard.api';
import { DashboardFlights } from './DashboardFlights';
import { DashboardHero } from './DashboardHero';
import { date } from '../../lib/formatters';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { Icon } from '../../components/Icon';

const number = new Intl.NumberFormat('pt-BR');

function DashboardProperties() {
  const query = useQuery({
    queryKey: ['dashboard'],
    queryFn: dashboard,
    refetchInterval: 30000,
  });

  return (
    <section
      className='panel dashboard-domain'
      aria-labelledby='overview-properties'
    >
      <header className='dashboard-domain-heading'>
        <span className='icon-tile'>
          <Icon name='home' />
        </span>
        <h2 id='overview-properties'>Imóveis</h2>
        <Link className='text-action' to='/imoveis'>
          Explorar imóveis <Icon name='arrow' />
        </Link>
      </header>
      {query.isPending
        ? <LoadingState />
        : query.isError
        ? <ErrorState retry={() => void query.refetch()} />
        : <PropertySummary {...query.data} />}
    </section>
  );
}

function PropertySummary(
  { active, recent, df, wi, run, heartbeat }: Awaited<
    ReturnType<typeof dashboard>
  >,
) {
  const online = heartbeat &&
    Date.now() - new Date(heartbeat).getTime() <= 120000;
  const sourceTotal = df + wi;
  const sources = [['DF Imóveis', df], ['Wimoveis', wi]] as const;

  return (
    <>
      <div className='stats'>
        <article>
          <span>Imóveis ativos</span>
          <strong>{number.format(active)}</strong>
        </article>
        <article>
          <span>Novos em 7 dias</span>
          <strong>{number.format(recent)}</strong>
        </article>
      </div>
      <div>
        <h3>Anúncios por fonte</h3>
        {sources.map(([label, count]) => (
          <div className='source-breakdown' key={label}>
            <div className='source-row'>
              <span>{label}</span>
              <b>{number.format(count)}</b>
            </div>
            <div className='source-track' aria-hidden='true'>
              <span
                style={{
                  width: sourceTotal ? `${count / sourceTotal * 100}%` : '0%',
                }}
              />
            </div>
          </div>
        ))}
        {active === 0 && (
          <p>
            <span>Nenhum imóvel coletado</span>{' '}
            <Link to='/buscas'>Gerenciar buscas</Link>
          </p>
        )}
      </div>
      <div className='dashboard-property-run'>
        <div>
          <h3>Coletor</h3>
          <strong className='status-text' data-online={Boolean(online)}>
            {online ? 'Online' : 'Offline'}
          </strong>
          <small>
            {heartbeat ? 'Visto em ' + date(heartbeat) : 'Nunca conectado'}
          </small>
        </div>
        <div>
          <h3>Última execução</h3>
          {run
            ? (
              <>
                <strong>{run.state}</strong>
                <small>{date(run.started_at)}</small>
              </>
            )
            : <p>Sem execuções</p>}
          <Link className='text-action' to='/execucoes'>
            Ver histórico <Icon name='arrow' />
          </Link>
        </div>
      </div>
    </>
  );
}

export function DashboardPage() {
  return (
    <>
      <DashboardHero />
      <div className='dashboard-grid'>
        <DashboardProperties />
        <DashboardFlights />
      </div>
    </>
  );
}
