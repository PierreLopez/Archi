begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
insert into public.projects (name, address, area_m2, property_type)
  values ('Test A', 'Adresse fictive', 80, 'Maison');
select is((select count(*) from public.projects), 1::bigint, 'A voit son projet');
select throws_ok(
  $$ update public.projects set owner_id = '00000000-0000-0000-0000-000000000002' $$,
  '42501', null, 'A ne peut pas transférer son projet'
);

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is((select count(*) from public.projects), 0::bigint, 'B ne voit pas le projet de A');
select is_empty(
  $$ update public.projects set name = 'Test B' returning id $$,
  'B ne modifie pas le projet de A'
);

set local role anon;
select throws_ok('select * from public.projects', '42501', null, 'Accès anonyme refusé');
select * from finish();
rollback;
