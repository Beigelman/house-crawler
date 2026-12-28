-- Fixed-date flight searches share the workspace and the single worker lease.
create table public.flight_searches (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 80),
  enabled boolean not null default true,
  revision integer not null default 1,
  adults integer not null default 1 check (adults between 1 and 9),
  cabin text not null default 'economy' check (cabin in ('economy','premium','business','first')),
  tap_only boolean not null default false,
  origin_zone text not null default 'America/Sao_Paulo',
  legs jsonb not null,
  first_departure date not null
);

-- Keep the ordered legs atomic with their criteria. Revisions separate histories.
create function private.check_flight_search() returns trigger
language plpgsql set search_path = '' as $$
declare
  leg jsonb;
  previous_date date;
begin
  if jsonb_typeof(new.legs) <> 'array' or jsonb_array_length(new.legs) not between 1 and 4
    or not exists (select 1 from pg_timezone_names where name = new.origin_zone) then
    raise sqlstate '22023' using message = 'Invalid flight search';
  end if;
  for leg in select value from jsonb_array_elements(new.legs) loop
    if jsonb_typeof(leg) <> 'object' or not coalesce(
      leg->>'origin' ~ '^[A-Z]{3}$' and leg->>'destination' ~ '^[A-Z]{3}$'
      and leg->>'origin' <> leg->>'destination'
      and leg->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and (leg->>'date')::date >= coalesce(previous_date, '-infinity'::date)
      and (not (leg ? 'flight') or (jsonb_typeof(leg->'flight') = 'string'
        and leg->>'flight' ~ '^([A-Z0-9]{2}[0-9]{1,4})(,[A-Z0-9]{2}[0-9]{1,4}){0,5}$'))
      and leg - array['origin','destination','date','flight'] = '{}'::jsonb, false)
    then raise sqlstate '22023' using message = 'Invalid flight leg';
    end if;
    previous_date := (leg->>'date')::date;
  end loop;
  new.first_departure := (new.legs->0->>'date')::date;
  new.revision := 1;
  if tg_op = 'UPDATE' then
    new.revision := old.revision + (
      (new.legs,new.adults,new.cabin,new.tap_only,new.origin_zone)
      is distinct from (old.legs,old.adults,old.cabin,old.tap_only,old.origin_zone)
    )::integer;
  end if;
  return new;
end $$;
create trigger flight_search_revision before insert or update on public.flight_searches
  for each row execute function private.check_flight_search();

create table public.flight_source_runs (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.crawl_jobs(id),
  search_id uuid not null references public.flight_searches(id),
  revision integer not null,
  source text not null check (source = 'google_flights'),
  -- Zero denotes the whole ticket, 1..4 a separately shopped one-way fare.
  leg integer not null check (leg between 0 and 4),
  observed_at timestamptz not null default clock_timestamp(),
  outcome text not null check (outcome in ('succeeded','empty','failed')),
  error_category text,
  requests integer not null check (requests >= 0),
  unique (job_id,search_id,source,leg)
);
create index flight_history on public.flight_source_runs
  (search_id, revision, source, leg, observed_at desc);

create table public.flight_price_observations (
  run_id bigint not null references public.flight_source_runs(id),
  service text not null check (length(service) between 1 and 1000),
  segments jsonb not null check (jsonb_array_length(segments) > 0),
  price_cents bigint not null check (price_cents > 0),
  currency text not null default 'BRL' check (currency = 'BRL'),
  primary key (run_id, service)
);

alter table public.flight_searches enable row level security;
alter table public.flight_source_runs enable row level security;
alter table public.flight_price_observations enable row level security;
revoke all on public.flight_searches,public.flight_source_runs,public.flight_price_observations
  from public,anon,authenticated;
grant select on public.flight_searches,public.flight_source_runs,public.flight_price_observations
  to authenticated,service_role;
grant insert,update on public.flight_searches to authenticated,service_role;
grant insert on public.flight_source_runs,public.flight_price_observations to service_role;
create policy flight_read on public.flight_searches for select to authenticated using (true);
create policy flight_create on public.flight_searches for insert to authenticated with check (true);
create policy flight_edit on public.flight_searches for update to authenticated using (true) with check (true);
create policy flight_results on public.flight_source_runs for select to authenticated using (true);
create policy flight_prices on public.flight_price_observations for select to authenticated using (true);

alter table public.crawl_jobs drop constraint crawl_jobs_kind_check,
  add constraint crawl_jobs_kind_check check (kind in ('collect','validate','flight_collect'));
alter table private.worker_state
  add column flight_seen_at timestamptz,
  add column flight_scheduled boolean not null default false,
  add column flight_month date,
  add column flight_requests integer not null default 0;

create function private.flight_slot(p_now timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select max(slot) from (
    select ((p_now at time zone 'America/Sao_Paulo')::date - d.days
      + make_time(h.hour,0,0)) at time zone 'America/Sao_Paulo' as slot
    from (values (0),(1)) d(days) cross join (values (10),(20)) h(hour)
  ) slots where slot <= p_now
$$;

create function public.flight_status() returns text
language sql stable security definer set search_path = '' as $$
  select case when flight_seen_at is null or flight_seen_at < now() - interval '3 minutes'
    then 'offline' when flight_scheduled then 'scheduled' else 'manual' end
  from private.worker_state where singleton
$$;

-- Slots never coincide with property slots. The existing global unique index
-- on scheduled_at and the shared lock protect both schedulers.
create function public.poll_flight_schedule(p_scheduled boolean) returns jsonb
language plpgsql set search_path = '' as $$
declare
  slot timestamptz;
  chosen uuid[];
  job uuid;
begin
  perform pg_advisory_xact_lock(8127341);
  update private.worker_state set flight_seen_at=clock_timestamp(), flight_scheduled=p_scheduled
    where singleton;
  if not p_scheduled then return jsonb_build_object('outcome','disabled'); end if;
  slot := private.flight_slot(clock_timestamp());
  if exists (select 1 from public.crawl_jobs where scheduled_at=slot) then
    return jsonb_build_object('outcome','replayed');
  end if;
  if exists (select 1 from public.crawl_jobs where state in ('queued','running')) then
    return jsonb_build_object('outcome','busy');
  end if;
  select array_agg(id order by id) into chosen from public.flight_searches
    where enabled and first_departure >= (now() at time zone origin_zone)::date;
  if chosen is null then return jsonb_build_object('outcome','no_profiles'); end if;
  insert into public.crawl_jobs(kind,search_ids,trigger,scheduled_at)
    values ('flight_collect',chosen,'scheduled',slot) returning id into job;
  return jsonb_build_object('outcome','accepted','job_id',job,'scheduled_at',slot);
end $$;

create function public.enqueue_flight(p_search uuid,p_key uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  requester uuid := auth.uid();
  previous public.crawl_jobs;
begin
  if requester is null then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(8127341);
  select * into previous from public.crawl_jobs where requested_by=requester and request_key=p_key;
  if found then
    if previous.kind <> 'flight_collect' or previous.search_ids <> array[p_search] then
      raise sqlstate '22023';
    end if;
    return 'replayed';
  end if;
  if public.flight_status()='offline' then return 'offline'; end if;
  if p_key is null or not exists (
    select 1 from public.flight_searches where id=p_search and enabled
      and first_departure >= (now() at time zone origin_zone)::date
  ) then return 'inactive'; end if;
  if exists (select 1 from public.crawl_jobs where state in ('queued','running')) then
    return 'busy';
  end if;
  if exists (select 1 from public.crawl_jobs where requested_by=requester
    and trigger='manual' and created_at > clock_timestamp() - interval '60 seconds') then
    return 'rate_limited';
  end if;
  insert into public.crawl_jobs(kind,requested_by,request_key,search_ids,trigger)
    values ('flight_collect',requester,p_key,array[p_search],'manual');
  return 'accepted';
end $$;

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
  if l.lease_expires_at>clock_timestamp() then return null; end if;
  if l.job_id is not null then
    update public.crawl_jobs set state='interrupted',finished_at=clock_timestamp()
      where id=l.job_id and state='running';
  end if;
  select * into job from public.crawl_jobs where state='queued' order by created_at for update limit 1;
  if found then
    if p_kind not in ('worker','multisource_worker')
      or (job.kind='flight_collect' and p_kind='worker') then return null; end if;
  elsif p_kind in ('worker','multisource_worker') then return null;
  else
    insert into public.crawl_jobs(kind,state) values(p_kind,'running') returning * into job;
  end if;
  if job.kind='flight_collect' then
    select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) into snapshot
      from public.flight_searches s where s.enabled and s.id=any(job.search_ids)
      and s.first_departure >= (now() at time zone s.origin_zone)::date;
  else
    select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) into snapshot
      from public.saved_searches s where s.enabled and (job.trigger='cli' or s.id=any(job.search_ids));
  end if;
  update public.crawl_jobs set state='running',search_snapshot=snapshot,started_at=clock_timestamp()
    where id=job.id;
  update private.worker_state set token=token+1,job_id=job.id,
    lease_expires_at=clock_timestamp()+interval '120 seconds'
    where singleton returning * into l;
  return jsonb_build_object('job_id',job.id,'token',l.token,'searches',snapshot,'kind',job.kind);
end $$;

-- Reserve before network I/O. Failed attempts count conservatively across restarts.
create function public.reserve_flight_request(p_job uuid,p_token bigint,p_limit integer)
returns boolean language plpgsql set search_path = '' as $$
declare
  current_month date := date_trunc('month',now() at time zone 'UTC')::date;
begin
  perform private.assert_worker_lease(p_job,p_token);
  if not exists (select 1 from public.crawl_jobs where id=p_job and kind='flight_collect')
    then raise sqlstate '22023'; end if;
  update private.worker_state set flight_month=current_month,
    flight_requests=case when flight_month=current_month then flight_requests+1 else 1 end
    where singleton and p_limit>0 and
      (flight_month is distinct from current_month or flight_requests<p_limit);
  return found;
end $$;

create function public.save_flight_result(
  p_job uuid,p_token bigint,p_search uuid,p_leg integer,p_requests integer,
  p_error text,p_quotes jsonb
) returns void language plpgsql set search_path = '' as $$
declare
  profile jsonb;
  result_id bigint;
begin
  perform private.assert_worker_lease(p_job,p_token);
  select s into profile from public.crawl_jobs j,jsonb_array_elements(j.search_snapshot) s
    where j.id=p_job and j.kind='flight_collect' and (s->>'id')::uuid=p_search;
  if profile is null or p_leg not between 0 and jsonb_array_length(profile->'legs')
    or (p_leg=0 and jsonb_array_length(profile->'legs')=1)
    or jsonb_typeof(p_quotes) is distinct from 'array'
    or (p_error is not null and jsonb_array_length(p_quotes)>0)
    then raise sqlstate '22023'; end if;
  insert into public.flight_source_runs(job_id,search_id,revision,source,leg,outcome,error_category,requests)
    values (p_job,p_search,(profile->>'revision')::integer,'google_flights',p_leg,
      case when p_error is not null then 'failed' when jsonb_array_length(p_quotes)=0 then 'empty'
      else 'succeeded' end,p_error,p_requests)
    on conflict (job_id,search_id,source,leg) do nothing returning id into result_id;
  if result_id is null then return; end if;
  insert into public.flight_price_observations(run_id,service,segments,price_cents)
    select result_id,q.service,q.segments,q.price_cents
    from jsonb_to_recordset(p_quotes) as q(service text,segments jsonb,price_cents bigint);
end $$;

revoke all on function private.check_flight_search(),private.flight_slot(timestamptz),
  public.poll_flight_schedule(boolean), public.reserve_flight_request(uuid,bigint,integer),
  public.save_flight_result(uuid,bigint,uuid,integer,integer,text,jsonb),
  public.flight_status(),public.enqueue_flight(uuid,uuid) from public,anon,authenticated;
grant execute on function private.flight_slot(timestamptz),public.poll_flight_schedule(boolean),
  public.reserve_flight_request(uuid,bigint,integer),
  public.save_flight_result(uuid,bigint,uuid,integer,integer,text,jsonb) to service_role;
grant execute on function public.flight_status(),public.enqueue_flight(uuid,uuid) to authenticated;
