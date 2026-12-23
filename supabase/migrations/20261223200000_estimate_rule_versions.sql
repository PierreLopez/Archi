alter table public.default_rules add column revision integer not null default 1 check (revision > 0);
create table public.default_rule_versions (
  revision integer primary key check (revision > 0),
  changed_at timestamptz not null default now(),
  rules jsonb not null check (jsonb_typeof(rules) = 'object')
);
insert into public.default_rule_versions (revision, rules)
select revision, rules from public.default_rules;
alter table public.default_rule_versions enable row level security;
revoke all on public.default_rule_versions from public, anon, authenticated;
grant select on public.default_rule_versions to authenticated;
create policy default_rule_versions_read on public.default_rule_versions for select to authenticated using (true);

alter table public.architect_rules
  add column revision integer not null default 1 check (revision > 0),
  add column changed_at timestamptz not null default now();

create table public.architect_rule_versions (
  owner_id uuid not null references auth.users (id) on delete cascade,
  revision integer not null check (revision > 0),
  changed_at timestamptz not null,
  rules jsonb not null check (jsonb_typeof(rules) = 'object'),
  primary key (owner_id, revision)
);
insert into public.architect_rule_versions (owner_id, revision, changed_at, rules)
select owner_id, revision, changed_at, rules from public.architect_rules;

alter table public.architect_rule_versions enable row level security;
revoke all on public.architect_rule_versions from public, anon, authenticated;
grant select on public.architect_rule_versions to authenticated;
create policy read_own_architect_rule_versions on public.architect_rule_versions for select to authenticated
  using (owner_id = (select auth.uid()));

revoke insert, update on public.architect_rules from authenticated;

-- The server validates rules and supplies the verified identity. Serialize writes per owner,
-- then commit the current values and immutable history in the same transaction.
create function public.save_architect_rules(p_owner_id uuid, p_base_revision integer, p_rules jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_rules public.architect_rules%rowtype;
begin
  perform 1 from auth.users where id = p_owner_id for no key update;
  if not found then return null; end if;
  select * into current_rules from public.architect_rules where owner_id = p_owner_id;
  if current_rules.rules = p_rules then return to_jsonb(current_rules) - 'owner_id'; end if;
  if coalesce(current_rules.revision, 0) <> p_base_revision then return null; end if;

  insert into public.architect_rules (owner_id, rules, revision)
    values (p_owner_id, p_rules, 1)
    on conflict (owner_id) do update
      set rules = excluded.rules, revision = public.architect_rules.revision + 1, changed_at = now()
    returning * into current_rules;
  insert into public.architect_rule_versions (owner_id, revision, changed_at, rules)
    values (p_owner_id, current_rules.revision, current_rules.changed_at, current_rules.rules);
  return to_jsonb(current_rules) - 'owner_id';
end;
$$;
revoke all on function public.save_architect_rules(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_architect_rules(uuid, integer, jsonb) to service_role;
