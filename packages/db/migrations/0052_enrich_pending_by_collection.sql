-- The enricher asks for the newest unenriched items of each collection. The
-- index it had was by id alone and was never used: a collection that is nearly
-- all enriched was walked from the top, minutes per run (207 s on average).
-- On the live database this was built beforehand with `concurrently`.
create index if not exists items_collection_enrich_pending_idx
  on items (collection_id, id desc) where enriched_at is null;
drop index if exists items_enrich_pending_idx;
