-- Livermore cloud profiles and revision-checked simulation snapshots.
-- Apply after 202612110001_account_profiles.sql.

create table if not exists public.game_profiles (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 32),
  investor_level text not null check (investor_level in ('beginner','intermediate','standard','advanced','master','institutional')),
  seed jsonb not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  last_played_at_ms bigint not null,
  unique (owner_id, id)
);

create index if not exists game_profiles_owner_last_played_idx
  on public.game_profiles(owner_id, last_played_at_ms desc);

create table if not exists public.game_profile_snapshots (
  profile_id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  snapshot_version integer not null check (snapshot_version > 0),
  tick bigint not null check (tick >= 0),
  seed jsonb not null,
  serialized_state text not null,
  revision integer not null default 1 check (revision > 0),
  updated_at_ms bigint not null,
  foreign key (owner_id, profile_id) references public.game_profiles(owner_id, id) on delete cascade
);

alter table public.game_profiles enable row level security;
alter table public.game_profile_snapshots enable row level security;

drop policy if exists "Owners manage their game profiles" on public.game_profiles;
create policy "Owners manage their game profiles"
  on public.game_profiles for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "Owners manage their snapshots" on public.game_profile_snapshots;
create policy "Owners manage their snapshots"
  on public.game_profile_snapshots for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create or replace function public.save_game_profile_snapshot(
  p_profile_id text,
  p_expected_revision integer,
  p_snapshot_version integer,
  p_tick bigint,
  p_seed jsonb,
  p_serialized_state text,
  p_updated_at_ms bigint
) returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  next_revision integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.game_profiles
    where id = p_profile_id and owner_id = auth.uid()
  ) then
    raise exception 'Profile not found or not owned by authenticated user' using errcode = '42501';
  end if;
  if p_expected_revision < 0 or p_snapshot_version < 1 or p_tick < 0 then
    raise exception 'Invalid snapshot metadata' using errcode = '22023';
  end if;

  insert into public.game_profile_snapshots (
    profile_id, owner_id, snapshot_version, tick, seed,
    serialized_state, revision, updated_at_ms
  ) values (
    p_profile_id, auth.uid(), p_snapshot_version, p_tick, p_seed,
    p_serialized_state, 1, p_updated_at_ms
  )
  on conflict (profile_id) do update set
    snapshot_version = excluded.snapshot_version,
    tick = excluded.tick,
    seed = excluded.seed,
    serialized_state = excluded.serialized_state,
    revision = public.game_profile_snapshots.revision + 1,
    updated_at_ms = excluded.updated_at_ms
  where public.game_profile_snapshots.owner_id = auth.uid()
    and public.game_profile_snapshots.revision = p_expected_revision
  returning revision into next_revision;

  if next_revision is null then
    raise exception 'Snapshot revision conflict. Pull the latest cloud snapshot before retrying.'
      using errcode = '40001';
  end if;
  return next_revision;
end;
$$;

revoke all on function public.save_game_profile_snapshot(text, integer, integer, bigint, jsonb, text, bigint) from public;
grant execute on function public.save_game_profile_snapshot(text, integer, integer, bigint, jsonb, text, bigint) to authenticated;
