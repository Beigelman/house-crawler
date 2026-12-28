alter table public.flight_searches
  add column notification_emails text[] not null default '{}',
  add constraint flight_searches_notification_emails_check
    check (private.valid_notification_emails(notification_emails));

create function public.flight_price_changes(p_job uuid, p_token bigint)
returns jsonb language plpgsql set search_path = '' as $$
declare
  changes jsonb;
begin
  perform private.assert_worker_lease(p_job, p_token);
  select coalesce(jsonb_agg(jsonb_build_object(
    'search_id', current_run.search_id,
    'segments', current_price.segments,
    'price_cents', current_price.price_cents,
    'previous_price_cents', previous.price_cents
  ) order by current_run.id, current_price.service), '[]'::jsonb) into changes
  from public.flight_source_runs current_run
  join public.flight_price_observations current_price on current_price.run_id = current_run.id
  cross join lateral (
    select price.price_cents
    from public.flight_source_runs earlier
    join public.flight_price_observations price on price.run_id = earlier.id
    where earlier.search_id = current_run.search_id
      and earlier.revision = current_run.revision
      and earlier.source = current_run.source
      and earlier.leg = current_run.leg
      and (earlier.observed_at, earlier.id) < (current_run.observed_at, current_run.id)
      and price.service = current_price.service
      and price.currency = current_price.currency
    order by earlier.observed_at desc, earlier.id desc
    limit 1
  ) previous
  where current_run.job_id = p_job and current_run.outcome = 'succeeded'
    and previous.price_cents <> current_price.price_cents;
  return changes;
end $$;

revoke all on function public.flight_price_changes(uuid, bigint) from public, anon, authenticated;
grant execute on function public.flight_price_changes(uuid, bigint) to service_role;
