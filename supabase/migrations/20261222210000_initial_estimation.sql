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
revoke all on public.estimate_versions from public, anon, authenticated, service_role;
grant select on public.estimate_versions to authenticated;

create policy read_own_estimate_versions on public.estimate_versions for select to authenticated
  using (exists (
    select 1 from public.projects
    where projects.id = estimate_versions.project_id and projects.owner_id = (select auth.uid())
  ));

-- Only FastAPI may write official versions. The function rechecks ownership and inputs
-- under the project and estimate locks, then skips a concurrent identical calculation.
create function public.save_initial_estimate(
  p_project_id uuid, p_architect_id uuid, p_inputs jsonb, p_result jsonb
) returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  last_version public.estimate_versions%rowtype;
begin
  perform 1 from public.projects p join public.estimates e on e.project_id = p.id
  where p.id = p_project_id and p.owner_id = p_architect_id
    and e.status = 'draft' and p.area_m2 = (p_inputs ->> 'area_m2')::numeric
    and p.address = p_inputs ->> 'address'
    and e.work_type::text = p_inputs ->> 'work_type'
    and e.finish_level::text = p_inputs ->> 'finish_level'
    and e.initial_condition::text = p_inputs ->> 'initial_condition'
  for update of p, e;
  if not found then return false; end if;

  select * into last_version from public.estimate_versions
    where project_id = p_project_id order by id desc limit 1;
  if found and last_version.inputs = p_inputs and last_version.result = p_result then
    return true;
  end if;
  insert into public.estimate_versions (project_id, inputs, result)
    values (p_project_id, p_inputs, p_result);
  return true;
end;
$$;

revoke all on function public.save_initial_estimate(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_initial_estimate(uuid, uuid, jsonb, jsonb) to service_role;
