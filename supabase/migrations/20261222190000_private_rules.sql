create table public.default_rules (
  id smallint primary key check (id = 1),
  rules jsonb not null check (jsonb_typeof(rules) = 'object')
);

create table public.architect_rules (
  owner_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  rules jsonb not null check (jsonb_typeof(rules) = 'object')
);

-- Tariffs, weights, fees and VAT remain unset until the product values are agreed.
insert into public.default_rules (id, rules)
values (1, '{"prices": [], "fees": [], "vat_rate": null, "weights": {}, "lots": []}');

alter table public.default_rules enable row level security;
alter table public.architect_rules enable row level security;
revoke all on public.default_rules, public.architect_rules from public, anon, authenticated;
grant select on public.default_rules to authenticated;
grant select, insert, update on public.architect_rules to authenticated;

create policy defaults_read on public.default_rules for select to authenticated using (true);
create policy own_rules_read on public.architect_rules for select to authenticated
  using (owner_id = (select auth.uid()));
create policy own_rules_create on public.architect_rules for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy own_rules_update on public.architect_rules for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
