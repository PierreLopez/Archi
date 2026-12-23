alter table public.default_rules add column revision integer not null default 1 check (revision > 0);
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
grant insert (rules), update (rules) on public.architect_rules to authenticated;

create schema if not exists archi_internal;
revoke all on schema archi_internal from public, anon, authenticated;
create function archi_internal.number_architect_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.rules is distinct from new.rules then
    new.revision := old.revision + 1;
    new.changed_at := now();
  end if;
  return new;
end;
$$;

create function archi_internal.record_architect_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is distinct from new.owner_id then
    return new;
  end if;
  insert into public.architect_rule_versions (owner_id, revision, changed_at, rules)
  values (new.owner_id, new.revision, new.changed_at, new.rules)
  on conflict (owner_id, revision) do nothing;
  return new;
end;
$$;
revoke all on function archi_internal.number_architect_rules() from public, anon, authenticated;
revoke all on function archi_internal.record_architect_rules() from public, anon, authenticated;

create trigger number_architect_rules before update on public.architect_rules
  for each row execute function archi_internal.number_architect_rules();
create trigger record_architect_rules after insert or update on public.architect_rules
  for each row execute function archi_internal.record_architect_rules();
