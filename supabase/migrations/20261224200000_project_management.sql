create type public.project_status as enum ('draft', 'in_progress', 'sent', 'accepted', 'refused', 'archived');

alter table public.projects
  add column status public.project_status not null default 'draft',
  add column updated_at timestamptz;
alter table public.estimates add column updated_at timestamptz;

update public.projects set updated_at = created_at;
update public.estimates set updated_at = created_at;

alter table public.projects alter column updated_at set default now(), alter column updated_at set not null;
alter table public.estimates alter column updated_at set default now(), alter column updated_at set not null;

create function archi_internal.update_project_timestamp() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function archi_internal.update_project_timestamp() from public, anon, authenticated;

create trigger project_update_timestamp before update on public.projects
  for each row when (old.* is distinct from new.*) execute function archi_internal.update_project_timestamp();
create trigger criteria_update_timestamp before update on public.estimates
  for each row when (old.* is distinct from new.*) execute function archi_internal.update_project_timestamp();

grant delete on public.projects to authenticated;
create policy project_delete on public.projects for delete to authenticated
  using (owner_id = (select auth.uid()));

create function public.list_projects() returns jsonb
  language sql stable security invoker set search_path = ''
as $$
  select coalesce(jsonb_agg(to_jsonb(summary) order by summary.updated_at desc, summary.id desc), '[]'::jsonb)
  from (
    select p.id, p.name, p.address, p.area_m2, p.property_type, p.status,
      greatest(p.updated_at, draft.updated_at, version.created_at) as updated_at,
      version.result ->> 'budget_ht' as budget_ht,
      version.result #>> '{fees,amount_ht}' as fees_ht
    from public.projects p
    left join public.estimates draft on draft.project_id = p.id
    left join lateral (
      select v.result, v.created_at from public.estimate_versions v
      where v.project_id = p.id order by v.id desc limit 1
    ) version on true
  ) summary;
$$;

revoke all on function public.list_projects() from public, anon, authenticated;
grant execute on function public.list_projects() to authenticated;
