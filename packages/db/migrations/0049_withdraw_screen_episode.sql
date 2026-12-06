-- Privacy withdrawal (request received 2026-12-05): a TVmaze episode synopsis
-- named a private individual. Keep only hash tokens, never the name or URL.
--   1. sha256 of the episode URL as the tvmaze-schedule adapter writes it
--   2. sha256 of the slug-less episode URL (TVmaze renames change the slug)
--   3. sha256 of 'ext:' || external_id, matched by item-upsert.js, so the
--      provider's stable id stays suppressed whatever URL it arrives with
insert into item_suppressions (url_sha256)
values ('d53a2963b23e345115d421fe65df2e6fc8a07b9a67abba5940d3fe933e1c0481'),
       ('ca5a08a385f43a430eedf016f70b7a37067ef9501e4e067020b45d4c8505b828'),
       ('c80a7022e432b1a6e28c4f1e1230427d5af4b34bb5f6e5e54e601d9255fa57fc')
on conflict do nothing;

-- Remove the existing item; deleting it cascades to its delivery rows.
delete from items
 where source_id = (select id from sources where slug = 'tvmaze-schedule')
   and external_id = 'tvmaze:episode:3842344';
