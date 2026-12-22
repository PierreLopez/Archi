create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id),
  name text not null check (length(btrim(name)) > 0),
  address text not null check (length(btrim(address)) > 0),
  area_m2 numeric(10,2) not null check (area_m2 > 0 and area_m2 <> 'NaN'::numeric),
  property_type text not null check (length(btrim(property_type)) > 0),
  created_at timestamptz not null default now()
);

create index projects_owner_created_idx on public.projects (owner_id, created_at desc);

alter table public.projects enable row level security;
revoke all on public.projects from public, anon, authenticated;
grant select, insert, update on public.projects to authenticated;

create policy project_read on public.projects for select to authenticated
  using (owner_id = (select auth.uid()));
create policy project_create on public.projects for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy project_update on public.projects for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
