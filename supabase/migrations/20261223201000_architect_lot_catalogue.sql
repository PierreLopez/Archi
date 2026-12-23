-- The updated catalogue retains the existing fallback totals. New categories start at 0%.
with catalog as (
  select jsonb_agg(jsonb_build_object(
    'key', lot.key, 'name', lot.name, 'weights', jsonb_build_object(
      'refresh', lot.refresh / 100.0, 'partial_renovation', lot.partial / 100.0,
      'full_renovation', lot.complete / 100.0, 'heavy_restructuring', lot.heavy / 100.0
    )
  ) order by lot.position) as weights
  from (values
    (1, 'curage', 'Curage', 0, 0, 0, 0),
    (2, 'shell', 'Démolition, fondations, gros œuvre, façades', 5, 11, 18, 37),
    (3, 'vrd', 'VRD', 0, 0, 0, 0),
    (4, 'surface_cleaning', 'Aérogommage, sablage', 0, 0, 0, 0),
    (5, 'roofing', 'Charpente, couverture, zinguerie', 0, 0, 0, 0),
    (6, 'waterproofing', 'Étanchéité', 0, 0, 0, 0),
    (7, 'green_roof', 'Toiture végétalisée', 0, 0, 0, 0),
    (8, 'aluminium_joinery', 'Menuiseries extérieures aluminium', 0, 0, 0, 0),
    (9, 'steel_joinery', 'Menuiseries extérieures acier', 0, 0, 0, 0),
    (10, 'wood_joinery', 'Menuiseries extérieures bois', 0, 0, 0, 0),
    (11, 'automation', 'Automatismes, volets roulants, portail, garage', 0, 0, 0, 0),
    (12, 'partitions', 'Plâtrerie, isolation', 8, 12, 12, 10),
    (13, 'building_services', 'CVC, plomberie', 2, 15, 21, 19),
    (14, 'electricity', 'Électricité', 5, 12, 13, 11),
    (15, 'fireplace', 'Foyer bois', 0, 0, 0, 0),
    (16, 'flooring', 'Chapes, carrelage', 25, 18, 10, 6),
    (17, 'waxed_concrete', 'Béton ciré', 0, 0, 0, 0),
    (18, 'joinery', 'Parquet, agencement, cuisine', 10, 15, 15, 12),
    (19, 'metalwork', 'Serrurerie, métallerie', 0, 0, 0, 0),
    (20, 'marble', 'Marbrier', 0, 0, 0, 0),
    (21, 'mirrors', 'Miroitier', 0, 0, 0, 0),
    (22, 'paint', 'Peintures', 45, 17, 11, 5),
    (23, 'pool', 'Piscine', 0, 0, 0, 0),
    (24, 'landscape', 'Paysage', 0, 0, 0, 0),
    (25, 'furniture', 'Mobilier, banquette extérieure', 0, 0, 0, 0),
    (26, 'cleaning', 'Nettoyage', 0, 0, 0, 0)
  ) lot(position, key, name, refresh, partial, complete, heavy)
), updated as (
  update public.default_rules
  set rules = rules || jsonb_build_object('lot_fallback', catalog.weights), revision = 2
  from catalog
  where id = 1
  returning revision, rules
)
insert into public.default_rule_versions (revision, rules)
select revision, rules from updated;
