alter table public.crawl_source_runs
  add column listing_url text,
  add column listing_check_result text check (listing_check_result in ('active', 'removed', 'unknown'));

create function public.record_listing_validation(
  p_job uuid,
  p_token bigint,
  p_url text,
  p_result text,
  p_reason text
) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  listing_source text;
begin
  perform private.assert_worker_lease(p_job, p_token);
  if p_result is null or p_result not in ('active', 'removed', 'unknown')
    or (p_result = 'unknown') <> (p_reason is not null)
    or p_reason = '' then
    raise sqlstate '22023' using message = 'Invalid listing validation outcome';
  end if;
  if not exists (select 1 from public.crawl_jobs where id = p_job and kind = 'validate') then
    raise sqlstate '22023' using message = 'Validation job required';
  end if;

  select source into strict listing_source from public.listings where url = p_url for update;
  perform public.save_listing_batch(
    p_job, p_token, jsonb_build_array(jsonb_build_object('url', p_url, 'last_check_result', p_result))
  );
  -- Keep legacy source-summary counts while retaining the actual listing outcome.
  insert into public.crawl_source_runs (
    job_id, source, count, outcome, error_category, listing_url, listing_check_result
  ) values (
    p_job, listing_source, 1,
    case when p_result = 'unknown' then 'failed' else 'succeeded' end,
    p_reason, p_url, p_result
  );
end;
$$;

revoke all on function public.record_listing_validation(uuid, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_listing_validation(uuid, bigint, text, text, text)
  to service_role;
