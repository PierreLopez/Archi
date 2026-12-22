begin;
select plan(5);

select is(
  (select jsonb_array_length(rules -> 'lot_fallback') from public.default_rules where id = 1),
  9,
  'The fallback catalogue contains nine ordered lots'
);

select results_eq(
  $$ select sum((lot -> 'weights' ->> 'refresh')::numeric)
     from public.default_rules cross join lateral jsonb_array_elements(rules -> 'lot_fallback') as lot $$,
  $$ values (1::numeric) $$,
  'Refresh shares sum to 100 percent'
);
select results_eq(
  $$ select sum((lot -> 'weights' ->> 'partial_renovation')::numeric)
     from public.default_rules cross join lateral jsonb_array_elements(rules -> 'lot_fallback') as lot $$,
  $$ values (1::numeric) $$,
  'Partial renovation shares sum to 100 percent'
);
select results_eq(
  $$ select sum((lot -> 'weights' ->> 'full_renovation')::numeric)
     from public.default_rules cross join lateral jsonb_array_elements(rules -> 'lot_fallback') as lot $$,
  $$ values (1::numeric) $$,
  'Full renovation shares sum to 100 percent'
);
select results_eq(
  $$ select sum((lot -> 'weights' ->> 'heavy_restructuring')::numeric)
     from public.default_rules cross join lateral jsonb_array_elements(rules -> 'lot_fallback') as lot $$,
  $$ values (1::numeric) $$,
  'Heavy restructuring shares sum to 100 percent'
);
select * from finish();
rollback;
