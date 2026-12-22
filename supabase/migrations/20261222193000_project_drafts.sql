create type public.estimate_status as enum ('draft');

create table public.estimates (
  project_id uuid primary key references public.projects (id) on delete cascade,
  status public.estimate_status not null default 'draft',
  created_at timestamptz not null default now()
);

alter table public.estimates enable row level security;
revoke all on public.estimates from public, anon, authenticated;
grant select on public.estimates to authenticated;

create policy project_estimate_read on public.estimates for select to authenticated
  using (exists (
    select 1 from public.projects
    where projects.id = estimates.project_id
      and projects.owner_id = (select auth.uid())
  ));

create schema if not exists archi_internal;
revoke all on schema archi_internal from public, anon, authenticated;

-- The project insert and its draft must commit together, including direct RLS-protected inserts.
create function archi_internal.create_project_draft() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  insert into public.estimates (project_id) values (new.id);
  return new;
end;
$$;

revoke all on function archi_internal.create_project_draft() from public, anon, authenticated;
create trigger project_initial_draft
  after insert on public.projects
  for each row execute function archi_internal.create_project_draft();

insert into public.estimates (project_id)
select id from public.projects;
