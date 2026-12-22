update public.default_rules
set rules = jsonb_set(rules, '{fees}', '[
  {"min_area_m2":0, "design":0.08, "consultation":0.11, "full":0.15},
  {"min_area_m2":50, "design":0.07, "consultation":0.10, "full":0.13},
  {"min_area_m2":100, "design":0.06, "consultation":0.09, "full":0.12},
  {"min_area_m2":200, "design":0.05, "consultation":0.08, "full":0.10}
]'::jsonb)
where id = 1;
