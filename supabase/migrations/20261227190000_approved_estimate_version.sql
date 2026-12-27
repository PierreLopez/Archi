alter table public.estimate_versions
  add column name text check (name is null or (name = btrim(name) and char_length(name) between 1 and 80)),
  add constraint estimate_version_project_identity unique (project_id, id);

grant update (name) on public.estimate_versions to authenticated;
create policy rename_own_estimate_versions on public.estimate_versions for update to authenticated
  using (exists (
    select 1 from public.projects
    where projects.id = estimate_versions.project_id and projects.owner_id = (select auth.uid())
  ));

alter table public.projects
  add column approved_estimate_version_id bigint,
  add constraint project_approved_estimate_version foreign key (id, approved_estimate_version_id)
    references public.estimate_versions (project_id, id)
    on delete set null (approved_estimate_version_id);
