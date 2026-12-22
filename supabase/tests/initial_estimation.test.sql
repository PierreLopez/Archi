begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select is((select jsonb_array_length(rules -> 'prices') from public.default_rules), 36, 'Default tariff grid has all combinations');
select is((select rules ->> 'vat_rate' from public.default_rules)::numeric, 0.20::numeric, 'Default VAT is 20 percent');
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');
insert into public.cost_references (owner_id, name) values
  ('00000000-0000-0000-0000-000000000001', 'Référence A'),
  ('00000000-0000-0000-0000-000000000002', 'Référence B');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select is((select name from public.cost_references), 'Référence A', 'A can only read own references');
insert into public.projects (id, name, address, area_m2, property_type)
  values ('10000000-0000-0000-0000-000000000001', 'Projet A', 'Adresse A', 80, 'Maison');
update public.estimates set work_type = 'full_renovation', finish_level = 'standard', initial_condition = 'fair';
insert into public.estimate_versions(project_id, inputs, result)
values (
  '10000000-0000-0000-0000-000000000001',
  '{"area_m2":"80","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
  '{"budget_ht":"96000.00"}'
);
select is((select result ->> 'budget_ht' from public.estimate_versions), '96000.00', 'A reads the saved snapshot');
select throws_ok(
  $$ update public.estimate_versions set result = '{}' $$, '42501', null, 'Existing snapshot cannot be edited'
);
select throws_ok(
  $$ insert into public.estimate_versions(project_id,inputs,result)
     values ('10000000-0000-0000-0000-000000000001', '{"area_m2":"79"}', '{}') $$,
  '42501', null, 'A stale calculation cannot be appended'
);

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is_empty('select * from public.estimate_versions', 'B cannot read A snapshot');
select throws_ok(
  $$ insert into public.estimate_versions(project_id,inputs,result)
     values ('10000000-0000-0000-0000-000000000001',
     '{"area_m2":"80","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
     '{}') $$,
  '42501', null, 'B cannot append to A version history'
);

select * from finish();
rollback;
