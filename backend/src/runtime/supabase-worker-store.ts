import type { SupabaseClient } from '@supabase/supabase-js';
import { fromSearchRow, type SearchRow } from '../../../shared/search.ts';
import type { FlightJob } from '../flight/ports.ts';
import { getSupabaseClient, supabaseRpc } from '../platform/supabase-client.ts';
import { propertyStore } from '../property/persistence/supabase-property-store.ts';
import type { CrawlJob } from '../property/ports.ts';
import type { WorkerStore } from './ports.ts';

export function workerStore(
  client: SupabaseClient = getSupabaseClient(),
): WorkerStore {
  const call = supabaseRpc(client);
  return {
    ...propertyStore(client),
    schedule: () => call('enqueue_scheduled_crawl', {}),
    scheduleTogether: async () => {
      const { data, error } = await client.rpc('poll_search_schedules');
      if (error?.code === 'PGRST202') return null;
      if (error) {
        throw new Error(
          `Database operation failed: poll_search_schedules (${error.code})`,
        );
      }
      return data;
    },
    activeJobId: async () => {
      const { data, error } = await client.from('crawl_jobs').select('id').eq(
        'state',
        'running',
      ).order('started_at', { ascending: false }).limit(1);
      if (error) throw error;
      return data?.[0]?.id ?? null;
    },
    claim: async (kind, flightsEnabled = false) => {
      await call('seed_saved_search', {});
      const job = await call<
        | Omit<CrawlJob, 'searches'> & { searches: SearchRow[] }
        | FlightJob
        | null
      >('claim_crawl_job', {
        // Only advertise flight support when this process can handle those jobs.
        // Pre-flight databases reject multisource_worker with SQLSTATE 22023.
        p_kind: kind === 'worker' && flightsEnabled
          ? 'multisource_worker'
          : kind,
      });
      if (job?.kind === 'flight_collect') return job;
      return job ? { ...job, searches: job.searches.map(fromSearchRow) } : null;
    },
    renew: (run) =>
      call('renew_worker_lease', { p_job: run.job_id, p_token: run.token }),
    finish: (run, state, email, error) =>
      call('finish_crawl_job', {
        p_job: run.job_id,
        p_token: run.token,
        p_state: state,
        p_email: email,
        p_error: error ?? null,
      }),
    heartbeat: async () => {
      await call('record_worker_heartbeat', {});
    },
  };
}
