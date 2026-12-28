import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { enqueueFlight } from './flights.api';

const messages: Record<string, string> = {
  accepted: 'Coleta solicitada. Acompanhe em Execuções.',
  replayed: 'Solicitação já recebida.',
  rate_limited: 'Aguarde um minuto antes de tentar novamente.',
  busy: 'Há outra coleta pendente. Tente novamente quando terminar.',
  inactive: 'Busca pausada ou com partida vencida.',
  offline: 'Coletor de voos indisponível.',
};

export function FlightCollectButton(
  { searchId, name, enabled }: {
    searchId: string;
    name: string;
    enabled: boolean;
  },
) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const key = useRef<string | null>(null);
  const cache = useQueryClient();

  async function collect() {
    setPending(true);
    try {
      const result = await enqueueFlight(
        searchId,
        key.current ??= crypto.randomUUID(),
      );
      setMessage(messages[result ?? ''] ?? 'Não foi possível solicitar.');
      if (result === 'accepted' || result === 'replayed') key.current = null;
      void cache.invalidateQueries({ queryKey: ['runs'] });
    } catch {
      setMessage('Erro ao solicitar coleta. Tente novamente.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className='flight-collection'>
      <button
        type='button'
        aria-label={`Consultar voos para ${name}`}
        onClick={collect}
        disabled={!enabled || pending}
      >
        <Icon name='refresh' />Consultar voos
      </button>
      {message && <small role='status'>{message}</small>}
    </div>
  );
}
