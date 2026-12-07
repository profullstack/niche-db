import { rm } from 'node:fs/promises';
import { defineAdapter } from '@nichedb/core/adapter';
import { dumpDir, gzipLines } from '@nichedb/core/dump';
import { placeItem, removedPlaceItem } from '@nichedb/core/places';

/**
 * Everyday places (groceries, cafes, parks, schools, pharmacies...) from
 * OpenStreetMap, for "what is within walking distance of this home".
 *
 * The PBF extracts are not read here. A state is a gigabyte (California 1.3 GB)
 * and nichedb runs on a box whose disk is full, so a weekly GitHub Actions job
 * (.github/workflows/osm-places.yml, scripts/osm-places/build.js) downloads
 * each state from Geofabrik, keeps the thirteen categories with osmium, and
 * publishes one gzipped NDJSON record per place as assets of the
 * `places-data` release, with a manifest. It also publishes, per state, the
 * DELTA against the previous week: the records that changed or are new and the
 * ids that are gone.
 *
 * This adapter reads the manifest. A state this source has never loaded, or
 * whose last load is not the delta's base, is read whole; otherwise only the
 * delta is. Upserts are keyed on the OSM id (`osm-n123`), so a re-read is
 * idempotent, and a place OSM dropped is rewritten as kind `place-removed`,
 * which every count leaves out.
 */

const RELEASE = 'https://github.com/profullstack/niche-db/releases/download/places-data';
const BATCH = 500;

export const osmPlaces = defineAdapter({
  name: 'osm-places',
  title: 'Everyday places from OpenStreetMap (weekly US extracts)',
  collection: 'places',
  description:
    'Groceries, restaurants, cafes, bars, parks, schools, pharmacies, health care, banks, libraries, shops, gyms and cinemas across the US, one row per OpenStreetMap node or area (reduced to its centre), with name, category, coordinates and address. Built weekly from the Geofabrik state extracts. © OpenStreetMap contributors, ODbL.',
  docs: 'https://download.geofabrik.de/north-america/us.html',
  kinds: ['place', 'place-removed'],
  cadenceMinutes: 6 * 60,
  budgetMs: 45 * 60_000,
  configFields: [
    { key: 'base', label: 'Release URL holding manifest.json', type: 'text' },
    {
      key: 'states',
      label: 'Only these states (USPS codes, empty for all)',
      type: 'list',
    },
  ],
  defaultSources: [
    { slug: 'osm-places-us', name: 'OpenStreetMap places, United States', config: {} },
  ],

  async *pull({ config, cursor, http, log }) {
    const base = String(config.base || RELEASE).replace(/\/$/, '');
    const manifest = await http.json(`${base}/manifest.json`, { timeoutMs: 60_000 });
    const only = new Set(
      (Array.isArray(config.states) ? config.states : String(config.states ?? '').split(','))
        .map((s) => String(s).trim().toLowerCase())
        .filter(Boolean),
    );
    const done = { ...(cursor.done ?? {}) };
    let cur = cursor.cur ?? null;
    let wrote = 0;
    const loaded = [];

    for (const [st, entry] of Object.entries(manifest?.states ?? {})) {
      if (only.size && !only.has(st)) continue;
      if (!entry?.version || done[st] === entry.version) continue;
      const delta = Boolean(entry.delta && entry.base && done[st] === entry.base);
      const file = delta ? entry.delta : entry.full;
      if (!file) continue;
      const skip = cur?.file === file ? Number(cur.line) || 0 : 0;
      const dir = await dumpDir('osm-places');
      const path = `${dir}/${file}`;
      const got = await http.download(`${base}/${file}`, path, { timeoutMs: 20 * 60_000 });
      if (!got.complete)
        return { cursor: { done, cur }, note: `${file} incomplete`, nextInMinutes: 5 };
      log(`${st}: ${delta ? 'delta' : 'full'} ${file} from line ${skip}`);

      let line = skip;
      let items = [];
      for await (const raw of gzipLines(path, { skip })) {
        line++;
        if (!raw) continue;
        let rec;
        try {
          rec = JSON.parse(raw);
        } catch {
          continue;
        }
        const it = rec.removed
          ? removedPlaceItem(rec.id, { extract: entry.version })
          : placeItem(rec, { extract: entry.version });
        if (it) items.push(it);
        if (items.length >= BATCH) {
          wrote += items.length;
          cur = { st, file, line };
          yield { items, cursor: { done, cur } };
          items = [];
        }
      }
      done[st] = entry.version;
      cur = null;
      wrote += items.length;
      yield { items, cursor: { done, cur } };
      loaded.push(`${st}${delta ? ' (delta)' : ''}`);
      await rm(path, { force: true });
    }
    return {
      cursor: { done, cur: null },
      note: loaded.length
        ? `${wrote} rows from ${loaded.join(', ')} (extract ${manifest?.version ?? '?'})`
        : `up to date with extract ${manifest?.version ?? '?'}`,
    };
  },
});
