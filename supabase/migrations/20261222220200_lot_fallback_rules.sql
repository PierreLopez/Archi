-- Version-one fallback shares used when an estimate lacks historical lot amounts.
with lot_rules as (
  select jsonb_agg(jsonb_build_object(
    'key', lot.key, 'name', lot.name, 'weights', jsonb_build_object(
      'refresh', lot.refresh / 100.0, 'partial_renovation', lot.partial / 100.0,
      'full_renovation', lot.complete / 100.0, 'heavy_restructuring', lot.heavy / 100.0
    )
  ) order by lot.position) as weights
  from (values
    (1, 'demolition', 'Dépose et démolition', 5, 8, 10, 15),
    (2, 'structure', 'Gros œuvre et structure', 0, 3, 8, 22),
    (3, 'partitions', 'Cloisons et plafonds', 8, 12, 12, 10),
    (4, 'electricity', 'Électricité', 5, 12, 13, 11),
    (5, 'plumbing', 'Plomberie et sanitaires', 2, 10, 13, 11),
    (6, 'hvac', 'Chauffage et ventilation', 0, 5, 8, 8),
    (7, 'joinery', 'Menuiseries et cuisine', 10, 15, 15, 12),
    (8, 'flooring', 'Sols et revêtements', 25, 18, 10, 6),
    (9, 'paint', 'Peinture et finitions', 45, 17, 11, 5)
  ) lot(position, key, name, refresh, partial, complete, heavy)
)
update public.default_rules
set rules = rules || jsonb_build_object('lot_fallback', lot_rules.weights)
from lot_rules
where id = 1;
