with tariffs as (
  select jsonb_agg(jsonb_build_object(
    'work_type', work.kind, 'finish_level', finish.kind, 'initial_condition', state.kind,
    'price', work.base * finish.factor * state.factor
  ) order by work.kind, finish.kind, state.kind) as prices
  from (values ('refresh', 250), ('partial_renovation', 700),
               ('full_renovation', 1200), ('heavy_restructuring', 1900)) work(kind, base)
  cross join (values ('economy', 0.80), ('standard', 1.00), ('premium', 1.40)) finish(kind, factor)
  cross join (values ('good', 0.90), ('fair', 1.00), ('poor', 1.20)) state(kind, factor)
)
update public.default_rules
set rules = rules || jsonb_build_object(
  'prices', tariffs.prices, 'vat_rate', 0.20, 'grid_weight', 0.70,
  'weights', '{"work_type":0.30,"finish_level":0.25,"area":0.20,"initial_condition":0.15,"location":0.10}'::jsonb,
  'minimum_score', 0.60, 'reference_limit', 5
)
from tariffs
where id = 1;

-- Read model for the reference catalogue. Data entry and imports belong to US 7.
create table public.cost_references (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  completed_on date,
  area_m2 numeric(10,2) check (area_m2 > 0 and area_m2 <> 'NaN'::numeric),
  work_type public.work_type,
  finish_level public.finish_level,
  initial_condition public.initial_condition,
  municipality text,
  department text,
  region text,
  final_ht numeric(14,2) check (final_ht >= 0 and final_ht <> 'NaN'::numeric),
  quotes_ht numeric(14,2) check (quotes_ht >= 0 and quotes_ht <> 'NaN'::numeric),
  retained_ht numeric(14,2) check (retained_ht >= 0 and retained_ht <> 'NaN'::numeric)
);

create index cost_references_owner_lookup on public.cost_references (owner_id, id);
alter table public.cost_references enable row level security;
revoke all on public.cost_references from public, anon, authenticated;
grant select on public.cost_references to authenticated;
create policy read_private_cost_references on public.cost_references for select to authenticated
  using (owner_id = (select auth.uid()));

create table public.estimate_versions (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.estimates (project_id) on delete cascade,
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object'),
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default now()
);

create index estimate_versions_project_latest on public.estimate_versions (project_id, id desc);
alter table public.estimate_versions enable row level security;
revoke all on public.estimate_versions from public, anon, authenticated;
grant select, insert (project_id, inputs, result) on public.estimate_versions to authenticated;

create policy read_own_estimate_versions on public.estimate_versions for select to authenticated
  using (exists (
    select 1 from public.projects
    where projects.id = estimate_versions.project_id and projects.owner_id = (select auth.uid())
  ));

create policy append_current_draft_version on public.estimate_versions for insert to authenticated
  with check (exists (
    select 1 from public.projects join public.estimates on estimates.project_id = projects.id
    where projects.id = estimate_versions.project_id and projects.owner_id = (select auth.uid())
      and estimates.status = 'draft'
      and projects.area_m2 = (inputs ->> 'area_m2')::numeric
      and projects.address = inputs ->> 'address'
      and estimates.work_type::text = inputs ->> 'work_type'
      and estimates.finish_level::text = inputs ->> 'finish_level'
      and estimates.initial_condition::text = inputs ->> 'initial_condition'
  ));
