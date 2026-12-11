-- Livermore 10.11.2 / 10.11.3
-- Supabase Auth owns credentials and sessions. This table stores non-secret
-- account metadata only. Game profiles and simulation snapshots remain local
-- until the cloud-sync milestone.

create table if not exists public.account_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.account_profiles enable row level security;

drop policy if exists "Users can read their own account profile" on public.account_profiles;
create policy "Users can read their own account profile"
  on public.account_profiles for select
  using (auth.uid() = id);

drop policy if exists "Users can update their own account profile" on public.account_profiles;
create policy "Users can update their own account profile"
  on public.account_profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

create or replace function public.handle_new_livermore_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.account_profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_livermore on auth.users;
create trigger on_auth_user_created_livermore
  after insert on auth.users
  for each row execute procedure public.handle_new_livermore_user();
