-- Owner request (received 2026-12-31): hide one built.indie launch and its
-- NicheDB copy from public view while keeping both records. built.indie keeps
-- its row with status 'hidden' (the admin take-down), so its API no longer
-- serves the launch and the `builtindie` adapter stops seeing it.
--
-- WHY AN ARCHIVE AND NOT A FLAG. `items` has no hidden state, and every public
-- read (/i/<id>, /c/<slug>, search, feeds, the API, MCP, sitemaps, the hourly
-- dumps) reads it without asking, as 0035 explains. Adding a column to `items`
-- would need an exclusive lock on the busiest table and a predicate in every
-- one of those queries. So the row moves to `retired_items` (same columns plus
-- when and why), which no public route reads, and its tokens go into
-- `item_suppressions`, so no later ingest can publish it again. Only hash
-- tokens here, never the name or URL:
--   1. sha256 of the launch page URL as the builtindie adapter writes it
--   2. sha256 of 'ext:' || external_id, matched by item-upsert.js
--
-- TO UNHIDE (only if the owner asks): delete the two tokens from
-- item_suppressions, then
--   insert into items (collection_id, source_id, external_id, kind, title,
--                      summary, url, image_url, published_at, time_known,
--                      precision, tags, data, content_hash, first_seen_at,
--                      dedupe_key)
--   select r.collection_id, r.source_id, r.external_id, r.kind, r.title,
--          r.summary, r.url, r.image_url, r.published_at, r.time_known,
--          r.precision, r.tags, r.data, r.content_hash, r.first_seen_at,
--          r.dedupe_key
--     from retired_items r
--    where encode(sha256(convert_to('ext:' || r.external_id, 'UTF8')), 'hex')
--          = '404835f15c102cea67362bf22fd261d62d8744c32eff13cebb2055cd41a29d20'
--   on conflict do nothing;
-- and set the listing live again on built.indie.

insert into retired_items
select i.*, 'launches', now(), 'hidden on the owner''s request'
  from items i
 where i.source_id = (select id from sources where slug = 'builtindie-launches')
   and encode(sha256(convert_to('ext:' || i.external_id, 'UTF8')), 'hex')
       = '404835f15c102cea67362bf22fd261d62d8744c32eff13cebb2055cd41a29d20';

insert into item_suppressions (url_sha256)
values ('50c102b866913aa0a194033bc4ff29c8139962dec507802e2a98197bd605914e'),
       ('404835f15c102cea67362bf22fd261d62d8744c32eff13cebb2055cd41a29d20')
on conflict do nothing;

-- Deleting the item cascades to its delivery rows; the archive keeps the record.
delete from items
 where source_id = (select id from sources where slug = 'builtindie-launches')
   and encode(sha256(convert_to('ext:' || external_id, 'UTF8')), 'hex')
       = '404835f15c102cea67362bf22fd261d62d8744c32eff13cebb2055cd41a29d20';
