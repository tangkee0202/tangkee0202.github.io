begin;

create table if not exists public.focus_sync_preferences (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb,
  constraint focus_sync_preferences_size check (pg_catalog.octet_length(preferences::text) <= 8192)
);

alter table public.focus_sync_preferences enable row level security;
revoke all on public.focus_sync_preferences from public, anon, authenticated;
grant select on public.focus_sync_preferences to authenticated;
drop policy if exists focus_sync_preferences_read_own on public.focus_sync_preferences;
create policy focus_sync_preferences_read_own on public.focus_sync_preferences
  for select to authenticated using (owner_id = (select auth.uid()));

create or replace function public.focus_sync_settings(
  changes jsonb default '{}'::jsonb,
  seed jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := auth.uid();
  result jsonb;
begin
  if account is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(changes) is distinct from 'object'
     or pg_catalog.jsonb_typeof(seed) is distinct from 'object'
     or pg_catalog.octet_length((seed || changes)::text) > 8192
     or exists (
       select 1 from pg_catalog.jsonb_each(seed || changes) as entry
       where entry.key !~ '^(focus|todo)\.[a-zA-Z]+$'
          or entry.key in ('focus.notifications', 'focus.webhookUrl', 'todo.notify')
          or pg_catalog.jsonb_typeof(entry.value) not in ('boolean', 'number', 'string')
     ) then
    raise exception 'Invalid preferences' using errcode = '22023';
  end if;

  if seed <> '{}'::jsonb or changes <> '{}'::jsonb then
    insert into public.focus_sync_preferences as saved (owner_id, preferences)
      values (account, seed || changes)
      on conflict (owner_id) do update
        set preferences = seed || saved.preferences || changes
        where saved.preferences is distinct from (seed || saved.preferences || changes);
  end if;

  select preferences into result from public.focus_sync_preferences where owner_id = account;
  return coalesce(result, '{}'::jsonb);
end;
$$;

revoke all on function public.focus_sync_settings(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.focus_sync_settings(jsonb, jsonb) to authenticated;

do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'focus_sync_preferences'
    ) then
      alter publication supabase_realtime add table public.focus_sync_preferences;
    end if;
    if not exists (
      select 1 from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'focus_sync_entries'
    ) then
      alter publication supabase_realtime add table public.focus_sync_entries;
    end if;
  end if;
end;
$$;

commit;
