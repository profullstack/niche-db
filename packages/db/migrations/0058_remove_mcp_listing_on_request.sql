-- Publisher request (received 2026-12-30): remove one /c/mcp server row that
-- the mcpservers.org source imported, with branding and pricing the publisher
-- has retired, and keep it from being imported again. The publisher's page on
-- mcpservers.org and the repository it pointed at both 404 now, but the
-- adapter skips a missing page rather than deleting its row, so the row stayed.
-- The mcpservers.org source itself is live (its sitemap changes daily) and
-- stays on. Only hash tokens here, never the name or URL:
--   1. sha256 of the repository URL the row was keyed on (any MCP source that
--      keys on the same folded repository is held back by this one)
--   2. sha256 of the mcpservers.org listing URL (used as the key when a page
--      names no repository)
--   3. sha256 of 'ext:' || external_id of the imported row
--   4. sha256 of 'ext:' || the GitHub topic search id for the same repository
insert into item_suppressions (url_sha256)
values ('80c32eb711de10d58e84b2fb12e30e0049731a3ccb67db0b2b810723e1f27ed6'),
       ('643c747f2ad01b27e96eea0665b420cae61560e49ea33fd6906d73fcad3345c4'),
       ('8cde75148d891c08a37db1e2bdff66899e8be52f4909207b601765bd0ad5f436'),
       ('2d06b8dcfdd3e03c8cc83b4e5483ba31f365119319738077823cfb11fb3e2dc4')
on conflict do nothing;

-- Remove the existing item; deleting it cascades to its delivery rows.
delete from items
 where source_id = (select id from sources where slug = 'mcpservers-org-servers')
   and encode(sha256(convert_to('ext:' || external_id, 'UTF8')), 'hex')
       = '8cde75148d891c08a37db1e2bdff66899e8be52f4909207b601765bd0ad5f436';
