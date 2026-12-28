-- Keep existing searches eligible for their previous daily slots. New or
-- rescheduled searches become eligible at their first future slot.
create function private.valid_schedule_times(p_times text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(array_ndims(p_times), 1) = 1
    and cardinality(p_times) = count(distinct run_time)
    and coalesce(bool_and(run_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'), true)
  from unnest(p_times) as times(run_time)
$$;

alter table public.saved_searches
  add column schedule_times text[] not null default array['06:00','14:00','22:00']
    check (private.valid_schedule_times(schedule_times)),
  add column schedule_since timestamptz not null default '-infinity';
alter table public.flight_searches
  add column schedule_times text[] not null default array['10:00','20:00']
    check (private.valid_schedule_times(schedule_times)),
  add column schedule_since timestamptz not null default '-infinity';
alter table public.saved_searches alter column schedule_since set default clock_timestamp();
alter table public.flight_searches alter column schedule_since set default clock_timestamp();

create function private.update_schedule_since() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.enabled is distinct from old.enabled
    or not (new.schedule_times @> old.schedule_times and old.schedule_times @> new.schedule_times)
  then
    new.schedule_since := clock_timestamp();
  else
    new.schedule_since := old.schedule_since;
  end if;
  return new;
end $$;

create trigger saved_search_schedule_since before update of schedule_times, enabled, schedule_since
  on public.saved_searches for each row execute function private.update_schedule_since();
create trigger flight_search_schedule_since before update of schedule_times, enabled, schedule_since
  on public.flight_searches for each row execute function private.update_schedule_since();

-- Two collections can share a slot. The queue lock and each job's search_ids
-- track which searches have already been queued for that slot.
alter table public.crawl_jobs drop constraint crawl_jobs_scheduled_at_key;
create index crawl_jobs_schedule on public.crawl_jobs(kind, scheduled_at) where trigger = 'scheduled';

create function private.latest_search_slot(p_now timestamptz, p_times text[]) returns timestamptz
language sql stable set search_path = '' as $$
  select max(slot)
  from (
    select ((p_now at time zone 'America/Sao_Paulo')::date - d.days
      + times.run_time::time) at time zone 'America/Sao_Paulo' as slot
    from (values (0),(1)) d(days) cross join unnest(p_times) as times(run_time)
  ) slots where slot <= p_now
$$;

create function private.enqueue_due_searches(p_properties boolean, p_flights boolean, p_now timestamptz)
returns jsonb language plpgsql set search_path = '' as $$
declare
  next_job record;
  queued_id uuid;
begin
  perform pg_advisory_xact_lock(8127341);
  with searches as (
    select id, 'collect' as kind, schedule_times, schedule_since
    from public.saved_searches where p_properties and enabled
    union all
    select id, 'flight_collect', schedule_times, schedule_since
    from public.flight_searches where p_flights and enabled
      and first_departure >= (p_now at time zone origin_zone)::date
  ), due as (
    select id, kind, schedule_since, private.latest_search_slot(p_now, schedule_times) as slot
    from searches
  ), grouped as (
    select d.kind, d.slot,
      array_agg(d.id order by d.id) filter (where previous.id is null) as pending_ids,
      (array_agg(previous.id order by previous.id) filter (where previous.id is not null))[1] as prior_id
    from due d
    left join lateral (
      select j.id from public.crawl_jobs j
      where j.trigger = 'scheduled' and j.kind = d.kind and j.scheduled_at = d.slot
        and d.id = any(j.search_ids)
      order by j.id limit 1
    ) previous on true
    where d.slot >= d.schedule_since
    group by d.kind, d.slot
  )
  select * into next_job from grouped order by pending_ids is null, slot, kind limit 1;

  if not found then return jsonb_build_object('outcome', 'no_profiles'); end if;
  if next_job.pending_ids is null then
    return jsonb_build_object('outcome', 'replayed', 'job_id', next_job.prior_id, 'scheduled_at', next_job.slot);
  end if;
  if exists (select 1 from public.crawl_jobs where state in ('queued', 'running')) then
    return jsonb_build_object('outcome', 'busy');
  end if;
  insert into public.crawl_jobs(kind, search_ids, trigger, scheduled_at)
    values (next_job.kind, next_job.pending_ids, 'scheduled', next_job.slot) returning id into queued_id;
  return jsonb_build_object('outcome', 'accepted', 'job_id', queued_id, 'scheduled_at', next_job.slot);
end $$;

create or replace function public.enqueue_scheduled_crawl() returns jsonb
language sql set search_path = '' as $$
  select private.enqueue_due_searches(true, false, clock_timestamp())
$$;

create or replace function public.poll_flight_schedule(p_scheduled boolean) returns jsonb
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(8127341);
  update private.worker_state set flight_seen_at = clock_timestamp(), flight_scheduled = p_scheduled
    where singleton;
  if not p_scheduled then return jsonb_build_object('outcome', 'disabled'); end if;
  return private.enqueue_due_searches(false, true, clock_timestamp());
end $$;

create function public.poll_search_schedules() returns jsonb
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(8127341);
  update private.worker_state set flight_seen_at = clock_timestamp(), flight_scheduled = true
    where singleton;
  return private.enqueue_due_searches(true, true, clock_timestamp());
end $$;

-- A search changed after it was queued waits for its next scheduled slot.
create or replace function public.claim_crawl_job(p_kind text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  l private.worker_state;
  job public.crawl_jobs;
  snapshot jsonb;
begin
  if p_kind not in ('collect','validate','worker','multisource_worker') then raise sqlstate '22023'; end if;
  perform pg_advisory_xact_lock(8127341);
  select * into l from private.worker_state where singleton for update;
  if l.lease_expires_at > clock_timestamp() then return null; end if;
  if l.job_id is not null then
    update public.crawl_jobs set state = 'interrupted', finished_at = clock_timestamp()
      where id = l.job_id and state = 'running';
  end if;
  select * into job from public.crawl_jobs where state = 'queued' order by created_at for update limit 1;
  if found then
    if p_kind not in ('worker','multisource_worker')
      or (job.kind = 'flight_collect' and p_kind = 'worker') then return null; end if;
  elsif p_kind in ('worker','multisource_worker') then return null;
  else
    insert into public.crawl_jobs(kind, state) values (p_kind, 'running') returning * into job;
  end if;
  if job.kind = 'flight_collect' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]'::jsonb) into snapshot
      from public.flight_searches s where s.enabled and s.id = any(job.search_ids)
      and s.first_departure >= (now() at time zone s.origin_zone)::date
      and (job.trigger <> 'scheduled' or job.scheduled_at >= s.schedule_since);
  else
    select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]'::jsonb) into snapshot
      from public.saved_searches s where s.enabled and (job.trigger = 'cli' or s.id = any(job.search_ids))
      and (job.trigger <> 'scheduled' or job.scheduled_at >= s.schedule_since);
  end if;
  update public.crawl_jobs set state = 'running', search_snapshot = snapshot, started_at = clock_timestamp()
    where id = job.id;
  update private.worker_state set token = token + 1, job_id = job.id,
    lease_expires_at = clock_timestamp() + interval '120 seconds'
    where singleton returning * into l;
  return jsonb_build_object('job_id', job.id, 'token', l.token, 'searches', snapshot, 'kind', job.kind);
end $$;

drop function private.schedule_slot(timestamptz);
drop function private.flight_slot(timestamptz);

revoke all on function private.valid_schedule_times(text[]) from public, anon;
grant execute on function private.valid_schedule_times(text[]) to authenticated, service_role;
revoke all on function private.update_schedule_since(), private.latest_search_slot(timestamptz, text[]),
  private.enqueue_due_searches(boolean, boolean, timestamptz), public.poll_search_schedules()
  from public, anon, authenticated;
grant execute on function private.latest_search_slot(timestamptz, text[]),
  private.enqueue_due_searches(boolean, boolean, timestamptz), public.poll_search_schedules() to service_role;
