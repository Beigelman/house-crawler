export function ScheduleFields(
  { times, onChange }: {
    times: string[];
    onChange: (times: string[]) => void;
  },
) {
  return (
    <fieldset className='search-schedule'>
      <legend>Agendamento</legend>
      <label>
        Frequência<select
          value={times.length ? 'daily' : 'manual'}
          onChange={(e) => onChange(e.target.value === 'daily' ? [''] : [])}
        >
          <option value='daily'>Diariamente</option>
          <option value='manual'>Somente manual</option>
        </select>
      </label>
      {times.length > 0 && (
        <>
          <small>Horário de Brasília</small>
          <div className='search-schedule-times'>
            {times.map((time, i) => (
              <div className='search-schedule-time' key={i}>
                <label>
                  Horário {i + 1}
                  <input
                    type='time'
                    required
                    value={time}
                    onChange={(e) =>
                      onChange(times.map((t, index) =>
                        index === i ? e.target.value : t
                      ))}
                  />
                </label>
                {times.length > 1 && (
                  <button
                    type='button'
                    aria-label={`Remover horário ${i + 1}`}
                    onClick={() =>
                      onChange(times.filter((_, index) => index !== i))}
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>
          <button type='button' onClick={() => onChange([...times, ''])}>
            Adicionar horário
          </button>
        </>
      )}
    </fieldset>
  );
}

export function scheduleSummary(times: string[]) {
  return times.length
    ? `${times.slice().sort().join(' · ')} (Brasília)`
    : 'Somente manual';
}
