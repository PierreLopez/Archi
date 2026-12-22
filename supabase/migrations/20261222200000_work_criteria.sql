create type public.work_type as enum ('refresh', 'partial_renovation', 'full_renovation', 'heavy_restructuring');
create type public.finish_level as enum ('economy', 'standard', 'premium');
create type public.initial_condition as enum ('good', 'fair', 'poor');

alter table public.estimates
  add column work_type public.work_type,
  add column finish_level public.finish_level,
  add column initial_condition public.initial_condition;

grant update (work_type, finish_level, initial_condition) on public.estimates to authenticated;

create policy project_draft_criteria_update on public.estimates for update to authenticated
  using (status = 'draft' and exists (
    select 1 from public.projects
    where projects.id = estimates.project_id
      and projects.owner_id = (select auth.uid())
  ))
  with check (status = 'draft' and exists (
    select 1 from public.projects
    where projects.id = estimates.project_id
      and projects.owner_id = (select auth.uid())
  ));
