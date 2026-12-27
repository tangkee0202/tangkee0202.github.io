begin;

create table if not exists public.focus_sync_entries (
  owner_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('session', 'task', 'project')),
  entry_id text not null check (length(entry_id) between 1 and 160),
  revision bigint not null default 1,
  payload jsonb,
  retention_at timestamptz,
  primary key (owner_id, kind, entry_id)
);

create index if not exists focus_sync_retention_idx
  on public.focus_sync_entries (retention_at)
  where retention_at is not null;

alter table public.focus_sync_entries enable row level security;
revoke all on public.focus_sync_entries from public, anon, authenticated;
grant select on public.focus_sync_entries to authenticated;
drop policy if exists focus_sync_read_own on public.focus_sync_entries;
create policy focus_sync_read_own on public.focus_sync_entries for select to authenticated
  using (owner_id = (select auth.uid()));

create or replace function public.focus_sync_cutoff()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((now() at time zone 'UTC') - interval '3 months') at time zone 'UTC'
$$;

create or replace function public.focus_sync_prune(target_owner uuid default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from public.focus_sync_entries
  where kind = 'session'
    and retention_at < public.focus_sync_cutoff()
    and (target_owner is null or owner_id = target_owner);

  update public.focus_sync_entries
  set payload = null, retention_at = null, revision = revision + 1
  where kind = 'task' and retention_at < public.focus_sync_cutoff()
    and (target_owner is null or owner_id = target_owner);
end;
$$;

revoke all on function public.focus_sync_prune(uuid) from public, anon, authenticated;

create or replace function public.focus_sync_exchange(changes jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := auth.uid();
  change jsonb;
  entry_kind text;
  entry_key text;
  expected_revision bigint;
  entry_value jsonb;
  entry_expiry timestamptz;
  stamp text;
  previous public.focus_sync_entries%rowtype;
  rejected integer := 0;
begin
  if account is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if changes is null or jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 100 then
    raise exception 'Expected an array of at most 100 changes';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text, 7249));
  perform public.focus_sync_prune(account);

  for change in select value from pg_catalog.jsonb_array_elements(changes) loop
    entry_kind := change->>'kind';
    entry_key := change->>'id';
    expected_revision := (change->>'revision')::bigint;
    entry_value := nullif(change->'payload', 'null'::jsonb);
    entry_expiry := null;
    stamp := null;
    if entry_kind is null or entry_kind not in ('session', 'task', 'project')
        or entry_key is null or length(entry_key) not between 1 and 160 then
      raise exception 'Invalid record key';
    end if;
    if entry_value is not null and (jsonb_typeof(entry_value) <> 'object'
        or (entry_value->>'id') is distinct from entry_key or pg_column_size(entry_value) > 131072) then
      raise exception 'Invalid or oversized record';
    end if;

    select * into previous from public.focus_sync_entries
    where owner_id = account and kind = entry_kind and entry_id = entry_key
    for update;

    if previous.revision is distinct from expected_revision then
      rejected := rejected + 1;
      continue;
    end if;
    if entry_value is null then
      if previous.revision is not null and previous.payload is not null then
        update public.focus_sync_entries
        set payload = null, revision = revision + 1
        where owner_id = account and kind = entry_kind and entry_id = entry_key;
      end if;
      continue;
    end if;

    if entry_kind = 'session' then
      stamp := entry_value->>'completedAt';
      if stamp is null then raise exception 'A focus record needs a completion date'; end if;
    elsif entry_kind = 'task' and entry_value->'done' = 'true'::jsonb then
      stamp := entry_value->>'completedAt';
    end if;
    if stamp is not null then
      if stamp !~ '^[0-9]{1,15}$' or stamp::numeric not between 1 and 253402300799999 then
        raise exception 'Invalid completion date';
      end if;
      entry_expiry := pg_catalog.to_timestamp(stamp::double precision / 1000);
    end if;

    if entry_expiry < public.focus_sync_cutoff() then
      if entry_kind = 'task' then
        insert into public.focus_sync_entries (owner_id, kind, entry_id, payload)
        values (account, entry_kind, entry_key, null)
        on conflict (owner_id, kind, entry_id) do update
          set payload = null, retention_at = null, revision = public.focus_sync_entries.revision + 1;
      else
        delete from public.focus_sync_entries
        where owner_id = account and kind = entry_kind and entry_id = entry_key;
      end if;
    else
      insert into public.focus_sync_entries (owner_id, kind, entry_id, payload, retention_at)
      values (account, entry_kind, entry_key, entry_value, entry_expiry)
      on conflict (owner_id, kind, entry_id) do update
        set payload = excluded.payload, retention_at = excluded.retention_at,
            revision = public.focus_sync_entries.revision + 1
        where public.focus_sync_entries.payload is distinct from excluded.payload;
    end if;
  end loop;

  return jsonb_build_object(
    'cutoff', floor(extract(epoch from public.focus_sync_cutoff()) * 1000),
    'conflicts', rejected,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', s.kind, 'id', s.entry_id, 'revision', s.revision, 'payload', s.payload
      ) order by s.kind, s.entry_id)
      from public.focus_sync_entries as s where s.owner_id = account
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.focus_sync_exchange(jsonb) from public, anon, authenticated;
grant execute on function public.focus_sync_exchange(jsonb) to authenticated;

-- Hosted scheduler
create extension if not exists pg_cron;
select cron.schedule(
  'tangkee-focus-retention',
  '17 3 * * *',
  'select public.focus_sync_prune();'
);

commit;
