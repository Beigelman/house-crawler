import { useId, useState } from 'react';
import type { SavedSearch } from '../../../../shared/property.ts';
import { propertyScheduleTimes } from '../../../../shared/schedule.ts';
import { saveProfile } from './searches.api';
import { ScheduleFields } from './ScheduleFields';

const numericFields = [
  ['numberOfSuites', 'Suítes mínimas'],
  ['minArea', 'Área mínima'],
  ['maxArea', 'Área máxima'],
  ['minPrice', 'Preço mínimo'],
  ['maxPrice', 'Preço máximo'],
] as const;

const amenityFields = [['hasElevator', 'Exigir elevador'], [
  'hasParking',
  'Exigir vaga',
]] as const;

export function SearchProfileForm(
  { initial, close, titleId, pending, setPending }: {
    initial: SavedSearch;
    close: (saved: boolean) => void;
    titleId: string;
    pending: boolean;
    setPending: (pending: boolean) => void;
  },
) {
  const [profile, setProfile] = useState(initial);
  const [emailInput, setEmailInput] = useState(
    initial.notificationEmails.join(','),
  );
  const [message, setMessage] = useState('');
  const emailId = useId();
  const scheduleTimes = profile.scheduleTimes ?? propertyScheduleTimes;
  const setParam = <Key extends keyof SavedSearch['params']>(
    key: Key,
    value: SavedSearch['params'][Key],
  ) => setProfile({ ...profile, params: { ...profile.params, [key]: value } });
  return (
    <form
      className='profile'
      onSubmit={async (e) => {
        e.preventDefault();
        if (pending) return;
        if (new Set(scheduleTimes).size !== scheduleTimes.length) {
          setMessage('Escolha horários diferentes para cada coleta.');
          return;
        }
        setPending(true);
        try {
          const notificationEmails = [
            ...new Set(
              emailInput.split(',').map((email) => email.trim()).filter(
                Boolean,
              ),
            ),
          ];
          setEmailInput(notificationEmails.join(','));
          await saveProfile({ ...profile, notificationEmails });
          close(true);
        } catch {
          setMessage(
            'Não foi possível salvar. Confira os campos e os limites.',
          );
        } finally {
          setPending(false);
        }
      }}
    >
      <div className='profile-heading'>
        <h2 id={titleId}>
          {initial.name ? 'Editar busca de imóveis' : 'Nova busca de imóveis'}
        </h2>
        <span
          className='badge'
          data-status={profile.enabled ? 'active' : undefined}
        >
          {profile.enabled ? 'Ativa' : 'Inativa'}
        </span>
      </div>
      <div className='form-grid'>
        <label>
          Nome da busca<input
            autoFocus
            required
            maxLength={80}
            value={profile.name}
            onChange={(e) => setProfile({ ...profile, name: e.target.value })}
          />
        </label>
        <label>
          Bairros<input
            required
            aria-label='Bairros'
            value={profile.params.neighborhoods.join(',')}
            onChange={(e) =>
              setParam(
                'neighborhoods',
                e.target.value.split(',').map((x) => x.trim()),
              )}
          />
          <small>asa-norte, asa-sul, octogonal</small>
        </label>
        <label>
          Quartos<input
            required
            value={profile.params.numberOfRooms.join(',')}
            onChange={(e) =>
              setParam('numberOfRooms', e.target.value.split(',').map(Number))}
          />
        </label>
        {numericFields.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              type='number'
              required
              min={0}
              step={key === 'numberOfSuites' ? 1 : 'any'}
              value={profile.params[key]}
              onChange={(e) =>
                setParam(
                  key,
                  Number(e.target.value),
                )}
            />
          </label>
        ))}
        <div className='notification-email'>
          <label>
            Email para novidades
            <input
              type='email'
              multiple
              autoComplete='email'
              aria-describedby={emailId}
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
            />
          </label>
          <small id={emailId}>
            Separe os endereços por vírgula. Deixe em branco para desativar os
            emails.
          </small>
        </div>
      </div>
      <ScheduleFields
        times={scheduleTimes}
        onChange={(times) => setProfile({ ...profile, scheduleTimes: times })}
      />
      <div className='toggles'>
        {amenityFields
          .map(([key, label]) => (
            <label key={key}>
              <input
                type='checkbox'
                checked={profile.params[key]}
                onChange={(e) => setParam(key, e.target.checked)}
              />
              {label}
            </label>
          ))}
        {[['dfimoveis', 'DF Imóveis'], ['wimoveis', 'Wimoveis']].map((
          [v, l],
        ) => (
          <label key={v}>
            <input
              type='checkbox'
              checked={profile.providers.includes(v)}
              onChange={(e) =>
                setProfile({
                  ...profile,
                  providers: e.target.checked
                    ? [...profile.providers, v]
                    : profile.providers.filter((x) => x !== v),
                })}
            />
            {l}
          </label>
        ))}
        <label>
          <input
            type='checkbox'
            checked={profile.enabled}
            onChange={(e) =>
              setProfile({ ...profile, enabled: e.target.checked })}
          />Busca ativa
        </label>
      </div>
      <div className='profile-actions'>
        <button type='submit' className='primary' disabled={pending}>
          {pending ? 'Salvando…' : 'Salvar busca'}
        </button>
        <button type='button' disabled={pending} onClick={() => close(false)}>
          Cancelar
        </button>
        {message && <span role='alert'>{message}</span>}
      </div>
    </form>
  );
}
