import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseRpc } from '../../platform/supabase-client.ts';
import type { ScrapedListing } from '../../../../shared/property.ts';
import type { PropertyStore } from '../ports.ts';

export function propertyStore(client: SupabaseClient): PropertyStore {
  const call = supabaseRpc(client);
  return {
    save: (r, items, profile) =>
      call<ScrapedListing[]>('save_listing_batch', {
        p_job: r.job_id,
        p_token: r.token,
        p_items: items,
        p_search: profile,
      }),
    source: (r, v) =>
      call('record_crawl_source', {
        p_job: r.job_id,
        p_token: r.token,
        p_source: v.source,
        p_search: v.search_id,
        p_count: v.count,
        p_outcome: v.outcome,
        p_error: v.error_category,
      }),
    recordValidation: (r, url, result) =>
      call('record_listing_validation', {
        p_job: r.job_id,
        p_token: r.token,
        p_url: url,
        p_result: result.last_check_result,
        p_reason: result.last_check_result === 'unknown' ? result.reason : null,
      }),
    listings: async () => {
      const all: ScrapedListing[] = [];
      for (let i = 0;; i += 1000) {
        const { data, error } = await client.from('listings').select('*')
          .order('url').range(i, i + 999);
        if (error) throw error;
        all.push(...data);
        if (data.length < 1000) return all;
      }
    },
  };
}
