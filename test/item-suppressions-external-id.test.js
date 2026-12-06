import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import {
  externalIdToken,
  upsertItemBatch,
} from "../packages/db/src/item-upsert.js";
import { migratedPglite, pgliteSql } from "./helpers/pglite.js";

const MIGRATION = new URL(
  "../packages/db/migrations/0049_withdraw_screen_episode.sql",
  import.meta.url,
);
const noBound = (_db, _timeout, makeQuery) => makeQuery(_db);

async function screenSource(db) {
  let { rows } = await db.query(
    "select id from collections where slug = 'screen'",
  );
  const collectionId = rows.length
    ? rows[0].id
    : (
        await db.query(
          "insert into collections (slug, name) values ('screen', 'Screen') returning id",
        )
      ).rows[0].id;
  ({ rows } = await db.query(
    "select id from sources where slug = 'tvmaze-schedule'",
  ));
  const sourceId = rows.length
    ? rows[0].id
    : (
        await db.query(
          "insert into sources (collection_id, adapter, slug, name) values ($1, 'tvmaze-schedule', 'tvmaze-schedule', 'TVmaze') returning id",
          [collectionId],
        )
      ).rows[0].id;
  return { collectionId, sourceId };
}

test("withdrawn episode is removed and stays out under any URL", async () => {
  const db = await migratedPglite();
  const sql = pgliteSql(db);
  try {
    const { collectionId, sourceId } = await screenSource(db);
    await db.query(
      `insert into items (collection_id, source_id, external_id, title, url)
       values ($1, $2, 'tvmaze:episode:3842344', 'Withdrawn', 'https://tvmaze.example/a'),
              ($1, $2, 'tvmaze:episode:1', 'Kept', 'https://tvmaze.example/b')`,
      [collectionId, sourceId],
    );
    await db.exec(await readFile(MIGRATION, "utf8"));
    const left = await db.query(
      "select external_id from items where source_id = $1",
      [sourceId],
    );
    expect(left.rows.map((r) => r.external_id)).toEqual(["tvmaze:episode:1"]);

    const tokens = await db.query(
      "select 1 from item_suppressions where url_sha256 = $1",
      [externalIdToken("tvmaze:episode:3842344")],
    );
    expect(tokens.rows.length).toBe(1);

    const again = await upsertItemBatch({
      collectionId,
      sourceId,
      items: [
        {
          externalId: "tvmaze:episode:3842344",
          title: "Back",
          url: "https://tvmaze.example/renamed",
        },
        {
          externalId: "tvmaze:episode:2",
          title: "New",
          url: "https://tvmaze.example/c",
        },
        { externalId: "tvmaze:episode:3", title: "No url" },
      ],
      db: sql,
      writeTimeoutMs: 0,
      bound: noBound,
    });
    expect(again).toEqual({ added: 2, updated: 0 });
    const ids = await db.query(
      "select external_id from items where source_id = $1 order by 1",
      [sourceId],
    );
    expect(ids.rows.map((r) => r.external_id)).toEqual([
      "tvmaze:episode:1",
      "tvmaze:episode:2",
      "tvmaze:episode:3",
    ]);
  } finally {
    await db.close();
  }
});
