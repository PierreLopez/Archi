alter table public.cost_references
  add column initial_ht numeric(14,2) check (initial_ht >= 0 and initial_ht <> 'NaN'::numeric),
  add constraint cost_references_name_length check (char_length(btrim(name)) between 1 and 160) not valid,
  add constraint cost_references_location_length check (
    char_length(municipality) <= 120 and char_length(department) <= 120 and char_length(region) <= 120
  ) not valid;

grant insert (id, name, completed_on, area_m2, work_type, finish_level, initial_condition,
              municipality, department, region, initial_ht, final_ht, quotes_ht, retained_ht, lot_costs)
  on public.cost_references to authenticated;

create policy insert_own_cost_references on public.cost_references for insert to authenticated
  with check (owner_id = (select auth.uid()));
