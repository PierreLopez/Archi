-- Prevent concurrent edits from overwriting a newer budget, VAT or fee decision.
drop function public.save_initial_estimate(uuid, uuid, jsonb, jsonb);

create function public.save_initial_estimate(
  p_project_id uuid, p_architect_id uuid, p_inputs jsonb, p_result jsonb, p_base_version_id bigint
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
  if last_version.id is distinct from p_base_version_id then return false; end if;

  insert into public.estimate_versions (project_id, inputs, result)
    values (p_project_id, p_inputs, p_result);
  return true;
end;
$$;

revoke all on function public.save_initial_estimate(uuid, uuid, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.save_initial_estimate(uuid, uuid, jsonb, jsonb, bigint) to service_role;
