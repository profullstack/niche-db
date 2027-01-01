import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { externalIdToken, upsertItemBatch } from '../packages/db/src/item-upsert.js';
import { migratedPglite, pgliteSql } from './helpers/pglite.js';

/*
 * 0057 (hide a launch, keep the record) and 0058 (remove an MCP server row)
 * carry only hash tokens, so these tests swap each migration's tokens for the
 * tokens of made-up rows and run the real SQL against them: the statements
 * are what is under test, not the preimages.
 */

const URL_0057 = '50c102b866913aa0a194033bc4ff29c8139962dec507802e2a98197bd605914e';
const EXT_0057 = '404835f15c102cea67362bf22fd261d62d8744c32eff13cebb2055cd41a29d20';
const TOKENS_0058 = {
  repo: '80c32eb711de10d58e84b2fb12e30e0049731a3ccb67db0b2b810723e1f27ed6',
  listing: '643c747f2ad01b27e96eea0665b420cae61560e49ea33fd6906d73fcad3345c4',
  ext: '8cde75148d891c08a37db1e2bdff66899e8be52f4909207b601765bd0ad5f436',
  topic: '2d06b8dcfdd3e03c8cc83b4e5483ba31f365119319738077823cfb11fb3e2dc4',
};
const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');
const noBound = (_db, _timeout, makeQuery) => makeQuery(_db);
const migration = (name) =>
  readFile(new URL(`../packages/db/migrations/${name}`, import.meta.url), 'utf8');

async function source(db, collection, slug, adapter) {
  let { rows } = await db.query('select id from collections where slug = $1', [collection]);
  const collectionId = rows.length
    ? rows[0].id
    : (
        await db.query('insert into collections (slug, name) values ($1, $1) returning id', [
          collection,
        ])
      ).rows[0].id;
  ({ rows } = await db.query('select id from sources where slug = $1', [slug]));
  const sourceId = rows.length
    ? rows[0].id
    : (
        await db.query(
          'insert into sources (collection_id, adapter, slug, name) values ($1, $2, $3, $3) returning id',
          [collectionId, adapter, slug],
        )
      ).rows[0].id;
  return { collectionId, sourceId };
}

const ids = async (db, sourceId) =>
  (
    await db.query('select external_id from items where source_id = $1 order by 1', [sourceId])
  ).rows.map((r) => r.external_id);

test('0057 moves the launch to retired_items, keeps others, and blocks its return', async () => {
  const db = await migratedPglite();
  const sql = pgliteSql(db);
  try {
    const { collectionId, sourceId } = await source(
      db,
      'launches',
      'builtindie-launches',
      'builtindie',
    );
    const hiddenUrl = 'https://launch.example/p/hidden';
    await db.query(
      `insert into items (collection_id, source_id, external_id, kind, title, url)
       values ($1, $2, 'launch:hidden', 'launch', 'Hidden', $3),
              ($1, $2, 'launch:kept', 'launch', 'Kept', 'https://launch.example/p/kept')`,
      [collectionId, sourceId, hiddenUrl],
    );
    const real = await migration('0057_hide_launch_on_owner_request.sql');
    expect(new Set(real.match(/'[0-9a-f]{64}'/g)).size).toBe(2);
    const sqlText = real
      .replaceAll(URL_0057, sha256(hiddenUrl))
      .replaceAll(EXT_0057, externalIdToken('launch:hidden'));
    await db.exec(sqlText);

    expect(await ids(db, sourceId)).toEqual(['launch:kept']);
    const archived = await db.query(
      'select external_id, title, retired_collection, retired_reason from retired_items where source_id = $1',
      [sourceId],
    );
    expect(archived.rows).toEqual([
      {
        external_id: 'launch:hidden',
        title: 'Hidden',
        retired_collection: 'launches',
        retired_reason: "hidden on the owner's request",
      },
    ]);

    // Running it again (deploy after a by-hand apply) archives nothing twice.
    await db.exec(sqlText);
    const count = await db.query('select count(*)::int as n from retired_items');
    expect(count.rows[0].n).toBe(1);

    const again = await upsertItemBatch({
      collectionId,
      sourceId,
      items: [
        { externalId: 'launch:hidden', kind: 'launch', title: 'Back', url: hiddenUrl },
        { externalId: 'launch:new', kind: 'launch', title: 'New', url: 'https://launch.example/n' },
      ],
      db: sql,
      writeTimeoutMs: 0,
      bound: noBound,
    });
    expect(again).toEqual({ added: 1, updated: 0 });
    expect(await ids(db, sourceId)).toEqual(['launch:kept', 'launch:new']);
  } finally {
    await db.close();
  }
}, 60_000);

test('0058 removes the MCP row and holds back the same repository from any source', async () => {
  const db = await migratedPglite();
  const sql = pgliteSql(db);
  try {
    const dir = await source(db, 'mcp', 'mcpservers-org-servers', 'mcpservers-org');
    const other = await source(db, 'mcp', 'github-mcp-topics', 'github-topics');
    const repo = 'https://git.example/owner/removed';
    const listing = 'https://directory.example/servers/owner/removed';
    const ext = 'mcpservers:servers/owner/removed';
    await db.query(
      `insert into items (collection_id, source_id, external_id, kind, title, url)
       values ($1, $2, $3, 'mcp-server', 'Removed', $4),
              ($1, $2, 'mcpservers:servers/owner/kept', 'mcp-server', 'Kept', 'https://git.example/owner/kept')`,
      [dir.collectionId, dir.sourceId, ext, repo],
    );
    const real = await migration('0058_remove_mcp_listing_on_request.sql');
    expect(new Set(real.match(/'[0-9a-f]{64}'/g)).size).toBe(4);
    const sqlText = real
      .replaceAll(TOKENS_0058.repo, sha256(repo))
      .replaceAll(TOKENS_0058.listing, sha256(listing))
      .replaceAll(TOKENS_0058.ext, externalIdToken(ext))
      .replaceAll(TOKENS_0058.topic, externalIdToken('gh:owner/removed'));
    await db.exec(sqlText);

    expect(await ids(db, dir.sourceId)).toEqual(['mcpservers:servers/owner/kept']);

    const fromDirectory = await upsertItemBatch({
      collectionId: dir.collectionId,
      sourceId: dir.sourceId,
      items: [{ externalId: ext, kind: 'mcp-server', title: 'Back', url: repo }],
      db: sql,
      writeTimeoutMs: 0,
      bound: noBound,
    });
    const fromTopics = await upsertItemBatch({
      collectionId: other.collectionId,
      sourceId: other.sourceId,
      items: [
        { externalId: 'gh:owner/removed', kind: 'mcp-server', title: 'Back', url: repo },
        { externalId: 'gh:owner/listed', title: 'Listed', url: listing },
        { externalId: 'gh:owner/fine', title: 'Fine', url: 'https://git.example/owner/fine' },
      ],
      db: sql,
      writeTimeoutMs: 0,
      bound: noBound,
    });
    expect(fromDirectory).toEqual({ added: 0, updated: 0 });
    expect(fromTopics).toEqual({ added: 1, updated: 0 });
    expect(await ids(db, other.sourceId)).toEqual(['gh:owner/fine']);
  } finally {
    await db.close();
  }
}, 60_000);
