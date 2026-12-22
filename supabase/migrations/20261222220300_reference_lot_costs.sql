-- Private reference costs grouped by the stable keys of the work lot catalogue.
alter table public.cost_references
  add column lot_costs jsonb not null default '{}'::jsonb
  check (jsonb_typeof(lot_costs) = 'object');
