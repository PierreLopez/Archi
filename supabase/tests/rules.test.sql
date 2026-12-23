begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'one@example.test'),
  ('00000000-0000-0000-0000-000000000002', 'two@example.test');

set local role service_role;
select public.save_architect_rules('00000000-0000-0000-0000-000000000001', 0, '{"test": "A"}');
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select is((select rules ->> 'test' from public.architect_rules), 'A', 'A reads its override');

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select is_empty('select * from public.architect_rules', 'B cannot see A overrides');
select throws_ok($$update public.architect_rules set rules = '{}' returning owner_id$$, '42501', null, 'B cannot update A overrides');
select is((select count(*) from public.default_rules), 1::bigint, 'B has access to defaults');
select throws_ok($$update public.default_rules set rules = '{}'$$, '42501', null, 'Defaults are read-only');

set local role anon;
select throws_ok('select * from public.default_rules', '42501', null, 'Anonymous role cannot read defaults');
select * from finish();
rollback;
