begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.projects (id, name, address, area_m2, property_type)
  values ('10000000-0000-0000-0000-000000000001', 'Projet A', 'Adresse fictive', 80, 'Maison');
select is((select status::text from public.estimates), 'draft', 'Insertion creates the draft');
select throws_ok(
  $$ update public.estimates set status = 'draft' $$, '42501', null, 'Draft writes are restricted'
);
select throws_ok(
  $$ insert into public.projects (name, address, area_m2, property_type) values ('Invalide', 'Adresse', 0, 'Maison') $$,
  '23514', null, 'Zero area rejected'
);
select is((select count(*) from public.estimates), 1::bigint, 'Invalid project creates no draft');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is_empty('select * from public.estimates', 'B cannot see A draft');
set local role anon;
select throws_ok('select * from public.estimates', '42501', null, 'Anonymous role cannot read drafts');
select * from finish();
rollback;
