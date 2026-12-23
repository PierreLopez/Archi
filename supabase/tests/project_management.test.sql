begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(16);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');
insert into public.projects (id, owner_id, name, address, area_m2, property_type, updated_at) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
    'Projet estimé', 'Adresse fictive', 80, 'Maison', '2000-01-01'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001',
    'Brouillon', 'Adresse fictive', 40, 'Maison', '2000-01-02'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002',
    'Autre compte', 'Adresse fictive', 30, 'Maison', '2000-01-01');

alter table public.estimates disable trigger criteria_update_timestamp;
update public.estimates set updated_at = '2000-01-01';
alter table public.estimates enable trigger criteria_update_timestamp;

insert into public.cost_references (owner_id, name)
  values ('00000000-0000-0000-0000-000000000001', 'Référence indépendante');
insert into public.estimate_versions (project_id, inputs, result, created_at) values
  ('10000000-0000-0000-0000-000000000001', '{}', '{"budget_ht":"123.45"}', '2000-01-03'),
  ('10000000-0000-0000-0000-000000000001', '{}', '{"budget_ht":"987.65","fees":{"amount_ht":"0.00"}}', '2000-01-04');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is((select public.list_projects() -> 0 ->> 'name'), 'Autre compte', 'B voit seulement son projet');
select is_empty(
  $$ update public.projects set status = 'accepted' where name = 'Projet estimé' returning id $$,
  'B ne change pas le statut de A'
);
select is_empty($$ delete from public.projects where name = 'Projet estimé' returning id $$, 'B ne supprime pas le projet de A');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select is(jsonb_array_length(public.list_projects()), 2, 'A voit ses deux projets');
select is(public.list_projects() -> 0 ->> 'name', 'Projet estimé', 'Une version récente fait remonter le projet');
select is(public.list_projects() -> 0 ->> 'budget_ht', '987.65', 'Le budget de la dernière version est lu');
select is(public.list_projects() -> 0 ->> 'fees_ht', '0.00', 'Des honoraires nuls restent une valeur');
select is(public.list_projects() -> 1 ->> 'budget_ht', null::text, 'Un brouillon a un budget inconnu');
select is(public.list_projects() -> 1 ->> 'status', 'draft', 'Le statut initial est Brouillon');
update public.estimates set work_type = 'refresh' where project_id = '10000000-0000-0000-0000-000000000002';
select is(public.list_projects() -> 0 ->> 'name', 'Brouillon', 'Une mise à jour des critères change le classement');
update public.projects set status = 'sent' where name = 'Projet estimé';
select is(
  (select status::text from public.projects where name = 'Projet estimé' and updated_at > '2000-01-04'),
  'sent', 'Changer le statut actualise le projet'
);
delete from public.projects where name = 'Projet estimé';
select is(jsonb_array_length(public.list_projects()), 1, 'A supprime son projet');
select is((select count(*) from public.cost_references), 1::bigint, 'La référence indépendante est préservée');

set local role anon;
select throws_ok('select public.list_projects()', '42501', null, 'La liste est privée');
reset role;
select is(
  (select count(*) from public.estimates where project_id = '10000000-0000-0000-0000-000000000001'),
  0::bigint, 'Le brouillon est supprimé avec le projet'
);
select is(
  (select count(*) from public.estimate_versions where project_id = '10000000-0000-0000-0000-000000000001'),
  0::bigint, 'Les versions sont supprimées avec le projet'
);
select * from finish();
rollback;
