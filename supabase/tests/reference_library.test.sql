begin;
select plan(6);
insert into auth.users (id) values
  ('b7cc0000-0000-0000-0000-000000000001'),
  ('b7cc0000-0000-0000-0000-000000000002');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b7cc0000-0000-0000-0000-000000000001', true);
select lives_ok(
  $$ insert into public.cost_references (name, initial_ht, lot_costs)
     values ('Référence privée', 80000, '{"electricity":{"final_ht":0}}') $$,
  'An authenticated architect can create a private reference'
);
select is((select owner_id from public.cost_references),
          'b7cc0000-0000-0000-0000-000000000001'::uuid, 'The authenticated architect owns their inserted reference');
select is((select lot_costs #>> '{electricity,final_ht}' from public.cost_references),
          '0', 'A known zero is preserved');
select throws_ok(
  $$ insert into public.cost_references (owner_id, name) values ('b7cc0000-0000-0000-0000-000000000002', 'Autre compte') $$,
  '42501', null, 'The caller cannot provide another owner'
);
select set_config('request.jwt.claim.sub', 'b7cc0000-0000-0000-0000-000000000002', true);
select is((select count(*) from public.cost_references), 0::bigint, 'References are private to the original architect');
set local role anon;
select throws_ok($$ insert into public.cost_references (name) values ('Compte anonyme') $$,
                 '42501', null, 'Only authenticated users can create references');

select * from finish();
rollback;
