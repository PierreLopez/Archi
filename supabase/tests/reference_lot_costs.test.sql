begin;
select plan(4);
insert into auth.users (id) values
  ('b6cc0000-0000-0000-0000-000000000001'),
  ('b6cc0000-0000-0000-0000-000000000002');

insert into public.cost_references (owner_id, name, lot_costs)
values ('b6cc0000-0000-0000-0000-000000000001', 'Chantier A', '{"electricity":{"final_ht":1280}}'),
       ('b6cc0000-0000-0000-0000-000000000002', 'Chantier B', '{"electricity":{"quotes_ht":95}}');

select throws_ok(
  $$ insert into public.cost_references (owner_id, name, lot_costs)
     values ('b6cc0000-0000-0000-0000-000000000001', 'Invalide', '[]') $$,
  '23514', null, 'Reference lots must be keyed by catalogue ID'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b6cc0000-0000-0000-0000-000000000001', true);
select results_eq($$ select lot_costs #>> '{electricity,final_ht}' from public.cost_references $$,
                  $$ values ('1280'::text) $$, 'Architect A only reads their own lot costs');
select throws_ok($$ update public.cost_references set lot_costs = '{}' $$, '42501', null,
                 'The reference read model stays read-only for authenticated users');
select set_config('request.jwt.claim.sub', 'b6cc0000-0000-0000-0000-000000000002', true);
select results_eq($$ select lot_costs #>> '{electricity,quotes_ht}' from public.cost_references $$,
                  $$ values ('95'::text) $$, 'Architect B only reads their own lot costs');

select * from finish();
rollback;
