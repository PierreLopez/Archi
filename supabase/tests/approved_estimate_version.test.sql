begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');
insert into public.projects (id, owner_id, name, address, area_m2, property_type) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Projet A', 'Adresse fictive', 80, 'Maison'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'Projet B', 'Adresse fictive', 30, 'Maison');
insert into public.estimate_versions (id, project_id, inputs, result) overriding system value values
  (101, '10000000-0000-0000-0000-000000000001', '{}', '{"budget_ht":"100.00"}'),
  (102, '10000000-0000-0000-0000-000000000001', '{}', '{"budget_ht":"120.00"}'),
  (103, '10000000-0000-0000-0000-000000000002', '{}', '{"budget_ht":"200.00"}');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
update public.estimate_versions set name = 'Budget client' where id = 101;
select is((select name from public.estimate_versions where id = 101), 'Budget client', 'A renomme sa version');
select throws_ok($$ update public.estimate_versions set result = '{}' where id = 101 $$,
  '42501', null, 'A ne peut modifier le calcul enregistré');
select throws_ok($$ update public.projects set approved_estimate_version_id = 103 where name = 'Projet A' $$,
  '23503', null, 'Une version d’un autre projet ne peut devenir la référence');
update public.projects set approved_estimate_version_id = 101 where name = 'Projet A';
select is((select approved_estimate_version_id from public.projects where name = 'Projet A'),
  101::bigint, 'La référence peut être une version antérieure');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is_empty($$ update public.estimate_versions set name = 'Interdit' where id = 101 returning id $$,
  'B ne peut renommer une version de A');
select is_empty($$ update public.projects set approved_estimate_version_id = null where name = 'Projet A' returning id $$,
  'B ne peut modifier le budget validé de A');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
delete from public.projects where name = 'Projet A';
select is((select count(*) from public.projects), 0::bigint, 'La référence ne bloque pas la suppression du projet');
reset role;
select is((select array_agg(id) from public.estimate_versions), array[103::bigint], 'Les versions du projet supprimé sont supprimées');
select * from finish();
rollback;
