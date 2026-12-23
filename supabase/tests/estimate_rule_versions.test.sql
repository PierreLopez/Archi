begin;
select plan(8);
insert into auth.users (id) values
  ('b8cc0000-0000-0000-0000-000000000001'),
  ('b8cc0000-0000-0000-0000-000000000002');

set local role service_role;
select public.save_architect_rules('b8cc0000-0000-0000-0000-000000000001', 0, '{"vat_rate":0.2}');
select public.save_architect_rules('b8cc0000-0000-0000-0000-000000000001', 1, '{"vat_rate":0.1}');
select public.save_architect_rules('b8cc0000-0000-0000-0000-000000000001', 2, '{"vat_rate":0.1}');
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b8cc0000-0000-0000-0000-000000000001', true);
select is((select revision from public.default_rules), 2, 'The lot catalogue advances the default rules version');
select is((select revision from public.architect_rules), 2, 'Only distinct changes advance the version');
select results_eq($$ select rules ->> 'vat_rate' from public.architect_rule_versions order by revision $$,
                  $$ values ('0.2'::text), ('0.1'::text) $$, 'Previous and current values are immutable snapshots');
select is((select count(*) from public.architect_rule_versions where changed_at is not null), 2::bigint, 'Versions are dated');
select throws_ok($$ update public.architect_rule_versions set rules = '{}' $$, '42501', null, 'History is read-only');
select throws_ok($$ update public.architect_rules set revision = 1 $$, '42501', null, 'Architects cannot choose a revision');
select set_config('request.jwt.claim.sub', 'b8cc0000-0000-0000-0000-000000000002', true);
select is((select count(*) from public.architect_rules), 0::bigint, 'The other architect cannot see the personal settings');
select is((select count(*) from public.architect_rule_versions), 0::bigint, 'The other architect cannot read history');

select * from finish();
rollback;
