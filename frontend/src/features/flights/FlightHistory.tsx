import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FlightSearch, Segment } from '../../../../shared/flight';
import { flightHistory } from './flights.api';
import { date, money } from '../../lib/formatters';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';

const errors: Record<string, string> = {
  budget: 'Limite de consultas atingido',
  network: 'Erro de conexão',
  credentials: 'Verifique a chave do provedor',
  rate_limit: 'Limite do provedor atingido',
  timeout: 'Tempo esgotado',
  incomplete: 'Itinerário incompleto',
  invalid_response: 'Resposta inválida',
};

function PriceSeries({ search }: { search: FlightSearch }) {
  const [service, choose] = useState('');
  const history = useQuery({
    queryKey: ['flight-history', search.id, search.revision],
    queryFn: () => flightHistory(search),
    refetchInterval: 30000,
  });
  if (history.isPending) return <LoadingState />;
  if (history.isError) {
    return <ErrorState retry={() => void history.refetch()} />;
  }
  if (!history.data.length) {
    return <p>Aguardando a primeira coleta desta busca.</p>;
  }
  const services = new Map<string, string>();
  const samples = history.data.map((run) => {
    const offers = run.flight_price_observations;
    for (const q of offers) {
      if (!services.has(q.service)) {
        services.set(
          q.service,
          (q.segments as Segment[]).map((s) =>
            s.number + ' ' + s.origin + '–' + s.destination
          ).join(' · '),
        );
      }
    }
    const quote = offers.filter((q) =>
      !service || q.service === service
    ).sort((a, b) => a.price_cents - b.price_cents)[0];
    return { ...run, price: quote?.price_cents ?? null, quote };
  });
  const valid = samples.filter((s) => s.price !== null);
  const last = valid[0];
  const prices = valid.map((s) => s.price!);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const delta = prices[0] - prices[1];
  const points = samples.slice().reverse().map((sample, i, all) => ({
    x: all.length === 1 ? 300 : 8 + i * 584 / (all.length - 1),
    y: sample.price === null
      ? null
      : max === min
      ? 50
      : 90 - (sample.price - min) * 80 / (max - min),
    sample,
  }));
  return (
    <div className='flight-series'>
      <label>
        Comparar preços<select
          value={service}
          onChange={(e) => choose(e.target.value)}
        >
          <option value=''>Menor preço observado em cada coleta</option>
          {[...services].map(([id, label]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
      </label>
      {samples[0].price === null && (
        <p role='status'>
          {samples[0].outcome === 'failed'
            ? errors[samples[0].error_category ?? ''] ?? 'Falha na consulta'
            : 'Sem oferta correspondente na última coleta'} ·{' '}
          {date(samples[0].observed_at)}
        </p>
      )}
      {last && (
        <>
          <div className='flight-metrics'>
            <div>
              <small>Última cotação</small>
              <strong>{money(prices[0])}</strong>
              <small>{date(last.observed_at)}</small>
            </div>
            <div>
              <small>Menor preço</small>
              <strong>{money(min)}</strong>
              <small>
                {prices.length} {prices.length === 1 ? 'cotação' : 'cotações'}
              </small>
            </div>
            <div>
              <small>Variação</small>
              <strong>
                {prices.length < 2
                  ? '—'
                  : delta === 0
                  ? 'Sem mudança'
                  : (delta > 0 ? '+' : '') + money(delta)}
              </strong>
              <small>Desde a cotação anterior</small>
            </div>
          </div>
          <svg
            viewBox='0 0 600 100'
            className='price-chart'
            role='img'
            aria-label='Preços em ordem de coleta. Veja todos os valores no histórico.'
          >
            {[10, 50, 90].map((y) => (
              <line
                key={y}
                x1='0'
                x2='600'
                y1={y}
                y2={y}
                stroke='var(--line-strong)'
                strokeDasharray='4 6'
              />
            ))}
            {points.map(({ x, y, sample }, i) => {
              const prev = points[i - 1];
              return y === null
                ? (
                  <circle
                    key={sample.id}
                    cx={x}
                    cy='94'
                    r='3'
                    fill='var(--focus)'
                  />
                )
                : (
                  <g key={sample.id}>
                    {prev && prev.y !== null && (
                      <line
                        x1={prev.x}
                        y1={prev.y}
                        x2={x}
                        y2={y}
                        stroke='currentColor'
                        strokeWidth='2'
                      />
                    )}
                    <circle cx={x} cy={y} r='3.5' fill='currentColor'>
                      <title>
                        {date(sample.observed_at)} · {money(sample.price)}
                      </title>
                    </circle>
                  </g>
                );
            })}
          </svg>
          <div className='flight-heading'>
            <small>{date(points[0].sample.observed_at)}</small>
            <small>{date(samples[0].observed_at)}</small>
          </div>
          <div>
            {(last.quote.segments as Segment[]).map((s, i) => (
              <div className='source-row' key={i}>
                <b>{s.number} · {s.origin} → {s.destination}</b>
                <span>{s.departure} → {s.arrival}</span>
                <small>{s.operatedBy ?? s.airline}</small>
              </div>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>Histórico das últimas {samples.length} coletas</summary>
        {samples.map((s) => (
          <div className='source-row' key={s.id}>
            <time>{date(s.observed_at)}</time>
            <span>
              {s.price === null
                ? s.outcome === 'failed' ? 'Falha' : 'Sem oferta'
                : money(s.price)}
            </span>
          </div>
        ))}
      </details>
    </div>
  );
}

export function FlightHistory({ search }: { search: FlightSearch }) {
  return (
    <section className='flight-history'>
      <small>
        {search.legs.length === 1
          ? 'Cotação de ida.'
          : 'Preço total da viagem.'}{' '}
        Valores em reais exibidos pelo Google Flights. Confirme o total e a
        bagagem com o vendedor.
      </small>
      <PriceSeries search={search} />
    </section>
  );
}
