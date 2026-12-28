import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SavedSearch } from '../../../../shared/property.ts';
import { propertyScheduleTimes } from '../../../../shared/schedule.ts';
import type { FlightSearch } from '../../../../shared/flight';
import { flightSearchesQuery, flightStatusQuery } from '../flights/flights.api';
import { flightSearchStatus } from '../flights/flight-display';
import { FlightCollectButton } from '../flights/FlightCollectButton';
import { FlightForm, newFlight } from '../flights/FlightForm';
import { searches } from './searches.api';
import { SearchProfileForm } from './SearchProfileForm';
import { scheduleSummary } from './ScheduleFields';
import { CollectButton } from './CollectButton';
import { LoadingState } from '../../components/LoadingState';
import { ErrorState } from '../../components/ErrorState';
import { PageHeading } from '../../components/PageHeading';
import { Icon } from '../../components/Icon';

type Editor =
  | { type: 'choose' }
  | { type: 'property'; search: SavedSearch }
  | { type: 'flight'; search: FlightSearch };

function newPropertySearch(): SavedSearch {
  return {
    id: crypto.randomUUID(),
    name: '',
    enabled: true,
    notificationEmails: [],
    providers: ['wimoveis', 'dfimoveis'],
    params: {
      neighborhoods: ['asa-norte'],
      numberOfRooms: [3],
      numberOfSuites: 0,
      minArea: 90,
      maxArea: 150,
      minPrice: 1000000,
      maxPrice: 1400000,
      hasElevator: false,
      hasParking: false,
    },
  };
}

function SavedSearchRow(
  { name, summary, scheduleTimes, status, edit, action }: {
    name: string;
    summary: string;
    scheduleTimes: string[];
    status: string;
    edit: () => void;
    action?: ReactNode;
  },
) {
  return (
    <li className='saved-search-row'>
      <div>
        <h3>{name}</h3>
        <small>{summary}</small>
        <small className='saved-search-schedule'>
          {scheduleSummary(scheduleTimes)}
        </small>
      </div>
      <div className='saved-search-actions'>
        <span
          className='badge'
          data-status={status === 'Ativa' ? 'active' : undefined}
        >
          {status}
        </span>
        <button
          type='button'
          aria-label={`Editar ${name}`}
          onClick={edit}
        >
          Editar
        </button>
        {action}
      </div>
    </li>
  );
}

function SearchEditorDialog(
  { editor, edit, close }: {
    editor: Editor;
    edit: (editor: Editor) => void;
    close: (saved: boolean) => void;
  },
) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const formProps = { titleId, pending, setPending, close };

  return (
    <dialog
      ref={dialog}
      className='panel search-dialog'
      data-picker={editor.type === 'choose'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) close(false);
      }}
    >
      {editor.type === 'choose' && (
        <div className='search-type-picker'>
          <h2 id={titleId}>Tipo de busca</h2>
          <div className='saved-search-actions'>
            <button
              type='button'
              autoFocus
              onClick={() =>
                edit({ type: 'property', search: newPropertySearch() })}
            >
              <Icon name='home' /> Imóveis
            </button>
            <button
              type='button'
              onClick={() => edit({ type: 'flight', search: newFlight() })}
            >
              <Icon name='plane' /> Voos
            </button>
            <button type='button' onClick={() => close(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {editor.type === 'property' && (
        <SearchProfileForm initial={editor.search} {...formProps} />
      )}
      {editor.type === 'flight' && (
        <FlightForm initial={editor.search} {...formProps} />
      )}
    </dialog>
  );
}

export function SearchesPage() {
  const cache = useQueryClient();
  const properties = useQuery({ queryKey: ['searches'], queryFn: searches });
  const flights = useQuery(flightSearchesQuery);
  const flightWorker = useQuery({
    ...flightStatusQuery,
    enabled: !!flights.data?.length,
  });
  const flightCollectionAvailable = flightWorker.isSuccess &&
    flightWorker.data !== 'offline';
  const [editor, open] = useState<Editor | null>(null);
  const [notice, setNotice] = useState('');

  if (properties.isPending && flights.isPending) return <LoadingState />;
  if (properties.isError && flights.isError) {
    return (
      <ErrorState
        retry={() => {
          void properties.refetch();
          void flights.refetch();
        }}
      />
    );
  }

  function edit(next: Editor) {
    setNotice('');
    open(next);
  }

  function close(saved: boolean) {
    if (saved) {
      void cache.invalidateQueries({
        queryKey: editor?.type === 'flight'
          ? flightSearchesQuery.queryKey
          : ['searches'],
      });
      setNotice('Busca salva');
    }
    open(null);
  }

  const groups = [
    {
      title: 'Imóveis',
      query: properties,
      rows: properties.data?.map((search) => (
        <SavedSearchRow
          key={search.id}
          name={search.name}
          summary={search.params.neighborhoods.join(', ')}
          scheduleTimes={search.scheduleTimes ?? propertyScheduleTimes}
          status={search.enabled ? 'Ativa' : 'Inativa'}
          edit={() => edit({ type: 'property', search })}
          action={
            <CollectButton
              searchId={search.id}
              name={search.name}
              enabled={search.enabled}
            />
          }
        />
      )),
    },
    {
      title: 'Voos',
      query: flights,
      rows: flights.data?.map((search) => {
        const status = flightSearchStatus(search);
        return (
          <SavedSearchRow
            key={search.id}
            name={search.name}
            summary={search.legs.map((leg) =>
              `${leg.origin} → ${leg.destination}`
            ).join(' · ')}
            scheduleTimes={search.schedule_times}
            status={status}
            edit={() => edit({ type: 'flight', search })}
            action={
              <FlightCollectButton
                searchId={search.id}
                name={search.name}
                enabled={flightCollectionAvailable && status === 'Ativa'}
              />
            }
          />
        );
      }),
    },
  ];
  const empty = groups.every(({ query, rows }) =>
    query.isSuccess && !rows?.length
  );
  return (
    <>
      <PageHeading
        title='Buscas salvas'
        description='Crie e edite as buscas compartilhadas entre as contas do painel.'
        action={
          <button
            type='button'
            className='primary'
            onClick={() => edit({ type: 'choose' })}
          >
            <Icon name='plus' /> Nova busca
          </button>
        }
      />
      {editor && (
        <SearchEditorDialog editor={editor} edit={edit} close={close} />
      )}
      <div className='profiles'>
        {notice && <p role='status'>{notice}</p>}
        {empty && (
          <div className='state'>
            <span className='icon-tile'>
              <Icon name='search' />
            </span>
            <h2>Nenhuma busca salva</h2>
          </div>
        )}
        {groups.map(({ title, query, rows }) => {
          if (query.isSuccess && !rows?.length) return null;
          return (
            <section
              key={title}
              className='panel saved-search-group'
              aria-label={title}
            >
              <h2>{title}</h2>
              {query.isPending
                ? <LoadingState />
                : query.isError
                ? <ErrorState retry={() => void query.refetch()} />
                : <ul className='saved-search-list'>{rows}</ul>}
            </section>
          );
        })}
      </div>
    </>
  );
}
