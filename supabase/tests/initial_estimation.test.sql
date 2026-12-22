begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(13);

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
select throws_ok(
  $$ insert into public.estimate_versions(project_id,inputs,result)
     values ('10000000-0000-0000-0000-000000000001', '{}', '{}', null) $$,
  '42501', null, 'Client cannot insert an official result'
);
select throws_ok(
  $$ select public.save_initial_estimate('10000000-0000-0000-0000-000000000001',
     '00000000-0000-0000-0000-000000000001', '{}', '{}', null) $$,
  '42501', null, 'Client cannot invoke the server writer'
);

set local role service_role;
select ok(public.save_initial_estimate(
  '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
  '{"area_m2":"80","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
  '{"budget_ht":"96000.00"}', null
), 'Backend saves valid snapshot');
select ok(public.save_initial_estimate(
  '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
  '{"area_m2":"80","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
  '{"budget_ht":"96000.00"}', null
), 'Identical retries succeed without duplication');
select is(public.save_initial_estimate(
  '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002',
  '{"area_m2":"80","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
  '{"budget_ht":"96000.00"}', null
), false, 'Backend writer checks the actual owner');
select is(public.save_initial_estimate(
  '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
  '{"area_m2":"79","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
  '{"budget_ht":"96000.00"}', null
), false, 'Backend writer checks current inputs');

select is(public.save_initial_estimate(
  '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
  '{"area_m2":"80","address":"Adresse A","work_type":"full_renovation","finish_level":"standard","initial_condition":"fair"}',
  '{"budget_ht":"123.45"}', null
), false, 'A different update from a stale base version is refused');

set local role authenticated;
select is((select result ->> 'budget_ht' from public.estimate_versions), '96000.00', 'Conflict preserves the existing snapshot');

set local role authenticated;
select is((select count(*) from public.estimate_versions), 1::bigint, 'A reads one official snapshot');
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is_empty('select * from public.estimate_versions', 'B cannot read A snapshot');

select * from finish();
rollback;
