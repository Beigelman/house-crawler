import { type FormEvent, useState } from 'react';
import {
  type FlightLeg,
  type FlightSearch,
  monthlyRequests,
} from '../../../../shared/flight';
import { flightScheduleTimes } from '../../../../shared/schedule.ts';
import { saveFlight } from './flights.api';
import { Icon } from '../../components/Icon';
import { ScheduleFields } from '../searches/ScheduleFields';
import { cabins, today, tripLabel } from './flight-display';
const blank = (): FlightLeg => ({ origin: '', destination: '', date: '' });

export function newFlight(): FlightSearch {
  return {
    id: crypto.randomUUID(),
    name: '',
    notification_emails: [],
    enabled: true,
    revision: 0,
    schedule_times: flightScheduleTimes,
    adults: 1,
    cabin: 'economy',
    tap_only: false,
    origin_zone: 'America/Sao_Paulo',
    legs: [blank()],
    first_departure: '',
  };
}

export function FlightForm(
  { initial, close, titleId, pending, setPending }: {
    initial: FlightSearch;
    close: (saved: boolean) => void;
    titleId: string;
    pending: boolean;
    setPending: (pending: boolean) => void;
  },
) {
  const [form, set] = useState(initial);
  const [emailInput, setEmailInput] = useState(
    initial.notification_emails?.join(', ') ?? '',
  );
  const [error, setError] = useState('');
  const { legs, schedule_times: scheduleTimes } = form;
  const dailyRuns = new Set(scheduleTimes.filter(Boolean)).size;
  function update(i: number, change: Partial<FlightLeg>) {
    set({
      ...form,
      legs: legs.map((l, k) => i === k ? { ...l, ...change } : l),
    });
  }
  function move(i: number, by: number) {
    const next = legs.slice();
    next.splice(i + by, 0, ...next.splice(i, 1));
    set({ ...form, legs: next });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!form.name.trim()) return setError('Informe um nome para a busca.');
    if (new Set(scheduleTimes).size !== scheduleTimes.length) {
      return setError('Escolha horários diferentes para cada coleta.');
    }
    if (legs.some((l) => l.origin === l.destination)) {
      return setError('Escolha aeroportos diferentes em cada trecho.');
    }
    if (
      form.tap_only &&
      legs.some((l) => l.flight?.split(',').some((n) => !n.startsWith('TP')))
    ) return setError('Use apenas números de voo TP para o filtro da TAP.');
    setPending(true);
    try {
      await saveFlight({
        ...form,
        notification_emails: [
          ...new Set(
            emailInput.split(',').map((email) => email.trim()).filter(
              Boolean,
            ),
          ),
        ],
      });
      close(true);
    } catch {
      setError(
        'Não foi possível salvar. Revise os trechos e atualize a página se a busca mudou em outra conta.',
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <form className='flight-form' onSubmit={submit}>
      <div className='flight-heading'>
        <h2 id={titleId}>
          {form.revision ? 'Editar busca de voos' : 'Nova busca de voos'}
        </h2>
        <span className='badge' data-status='active'>{tripLabel(legs)}</span>
      </div>
      <div className='flight-fields'>
        <label>
          Nome da busca<input
            autoFocus
            required
            maxLength={80}
            value={form.name}
            placeholder='Férias em Portugal'
            onChange={(e) => set({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          Adultos<input
            type='number'
            min='1'
            max='9'
            required
            value={form.adults || ''}
            onChange={(e) => set({ ...form, adults: Number(e.target.value) })}
          />
        </label>
        <label>
          Cabine<select
            value={form.cabin}
            onChange={(e) => set({ ...form, cabin: e.target.value })}
          >
            {Object.entries(cabins).map(([key, name]) => (
              <option key={key} value={key}>{name}</option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <h3>Trechos</h3>
        <small>
          Use os códigos dos aeroportos. Para acompanhar uma conexão específica,
          separe os voos por vírgula.
        </small>
        {legs.map((l, i) => (
          <fieldset key={i} className='flight-leg'>
            <legend>Trecho {i + 1}</legend>
            <label>
              Origem<input
                value={l.origin}
                placeholder='BSB'
                maxLength={3}
                pattern='[A-Z]{3}'
                required
                onChange={(e) =>
                  update(i, { origin: e.target.value.toUpperCase() })}
              />
            </label>
            <label>
              Destino<input
                value={l.destination}
                placeholder='LIS'
                maxLength={3}
                pattern='[A-Z]{3}'
                required
                onChange={(e) =>
                  update(i, { destination: e.target.value.toUpperCase() })}
              />
            </label>
            <label>
              Partida<input
                type='date'
                value={l.date}
                required
                min={legs[i - 1]?.date || today(form.origin_zone)}
                onChange={(e) => update(i, { date: e.target.value })}
              />
            </label>
            <label>
              Voos (opcional)<input
                value={l.flight ?? ''}
                placeholder='TP58'
                pattern='([A-Z0-9]{2}[0-9]{1,4})(,[A-Z0-9]{2}[0-9]{1,4}){0,5}'
                onChange={(e) =>
                  update(i, {
                    flight: e.target.value.toUpperCase().replace(/\s/g, '') ||
                      undefined,
                  })}
              />
            </label>
            {legs.length > 1 && (
              <div className='flight-actions'>
                <button
                  type='button'
                  disabled={!i}
                  aria-label={`Subir trecho ${i + 1}`}
                  onClick={() => move(i, -1)}
                >
                  ↑
                </button>
                <button
                  type='button'
                  disabled={i === legs.length - 1}
                  aria-label={`Descer trecho ${i + 1}`}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  type='button'
                  aria-label={`Remover trecho ${i + 1}`}
                  onClick={() =>
                    set({ ...form, legs: legs.filter((_, k) => k !== i) })}
                >
                  ×
                </button>
              </div>
            )}
          </fieldset>
        ))}
        <div className='flight-actions'>
          {legs.length === 1 && (
            <button
              type='button'
              onClick={() =>
                set({
                  ...form,
                  legs: [...legs, {
                    ...blank(),
                    origin: legs[0].destination,
                    destination: legs[0].origin,
                  }],
                })}
            >
              Adicionar volta
            </button>
          )}
          {legs.length < 4 && (
            <button
              type='button'
              onClick={() =>
                set({
                  ...form,
                  legs: [...legs, {
                    ...blank(),
                    origin: legs.at(-1)!.destination,
                  }],
                })}
            >
              <Icon name='plus' />Adicionar trecho
            </button>
          )}
        </div>
      </div>
      <label>
        Fuso da primeira origem<select
          value={form.origin_zone}
          onChange={(e) => set({ ...form, origin_zone: e.target.value })}
        >
          {[
            ...new Set([
              form.origin_zone,
              ...Intl.supportedValuesOf('timeZone'),
            ]),
          ].map((z) => <option key={z}>{z}</option>)}
        </select>
      </label>
      <div>
        <label>
          Email para alertas de preço<input
            type='email'
            multiple
            autoComplete='email'
            aria-describedby={`${titleId}-price-alerts`}
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
          />
        </label>
        <small id={`${titleId}-price-alerts`}>
          Receba um aviso quando a tarifa subir ou baixar. Separe os endereços
          por vírgula ou deixe em branco para desativar os avisos.
        </small>
      </div>
      <ScheduleFields
        times={scheduleTimes}
        onChange={(times) => set({ ...form, schedule_times: times })}
      />
      <div className='flight-settings'>
        <label>
          <input
            type='checkbox'
            checked={form.tap_only}
            onChange={(e) => set({ ...form, tap_only: e.target.checked })}
          />Somente voos com código TAP (TP) no Google Flights
        </label>
        <label>
          <input
            type='checkbox'
            checked={form.enabled}
            onChange={(e) => set({ ...form, enabled: e.target.checked })}
          />Monitoramento ativo
        </label>
        {form.enabled && dailyRuns > 0 && (
          <small>
            Até {monthlyRequests(legs.length, dailyRuns)}{' '}
            consultas agendadas em 31 dias.
          </small>
        )}
        {form.revision > 0 && (
          <small>Alterar os critérios de voo inicia um novo histórico.</small>
        )}
      </div>
      {error && <p role='alert'>{error}</p>}
      <div className='flight-actions'>
        <button type='submit' className='primary' disabled={pending}>
          {pending ? 'Salvando…' : 'Salvar busca'}
        </button>
        <button type='button' disabled={pending} onClick={() => close(false)}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
