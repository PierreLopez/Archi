begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.projects (name, address, area_m2, property_type)
  values ('Projet A', 'Adresse fictive', 80, 'Maison');
select is((select work_type::text from public.estimates), null::text, 'Draft has no default criteria');
update public.estimates set work_type = 'refresh', finish_level = 'economy', initial_condition = 'fair';
select is((select work_type::text from public.estimates), 'refresh', 'Owner selects the work type');
update public.estimates set work_type = 'full_renovation';
select is((select work_type::text from public.estimates), 'full_renovation', 'Owner changes work type');
select is((select finish_level::text from public.estimates), 'economy', 'Partial update preserves other choices');
select throws_ok($$update public.estimates set work_type = 'unknown'$$, '22P02', null, 'Unknown choice is invalid');
select throws_ok($$update public.estimates set status = 'draft'$$, '42501', null, 'Cannot write draft status');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is_empty($$update public.estimates set work_type = 'refresh' returning project_id$$, 'B cannot change A criteria');

set local role anon;
select throws_ok($$update public.estimates set work_type = 'refresh'$$, '42501', null, 'Anonymous role cannot write criteria');

select * from finish();
rollback;
