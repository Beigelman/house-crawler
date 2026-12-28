import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { enqueueCollection } from '../runs/runs.api';
import { Icon } from '../../components/Icon';

export function CollectButton(
  { searchId, name, enabled }: {
    searchId: string;
    name: string;
    enabled: boolean;
  },
) {
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const key = useRef<string | null>(null);
  const cache = useQueryClient();
  const label = pending ? 'Solicitando…' : 'Coletar agora';
  return (
    <div className='saved-search-collection'>
      <button
        type='button'
        aria-label={`${label} para ${name}`}
        disabled={!enabled || pending}
        onClick={async () => {
          setPending(true);
          try {
            const requestResult = await enqueueCollection(
              searchId,
              key.current ??= crypto.randomUUID(),
            );
            setMessage(
              requestResult.outcome === 'rate_limited'
                ? `Aguarde ${requestResult.retry_after_seconds}s`
                : requestResult.outcome === 'busy'
                ? 'Já existe uma coleta pendente'
                : requestResult.outcome === 'replayed'
                ? 'Solicitação já recebida'
                : 'Coleta solicitada',
            );
            if (
              requestResult.outcome === 'accepted' ||
              requestResult.outcome === 'replayed'
            ) {
              key.current = null;
            }
            void cache.invalidateQueries({ queryKey: ['runs'] });
          } catch {
            setMessage('Não foi possível solicitar a coleta. Tente novamente.');
          } finally {
            setPending(false);
          }
        }}
      >
        <Icon name='refresh' /> {label}
      </button>
      {message && (
        <small role='status'>
          {message} <Link to='/execucoes'>Ver execuções</Link>
        </small>
      )}
    </div>
  );
}
