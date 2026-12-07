import { PLACE_CATEGORY_SLUGS } from '@nichedb/core/places';
import { sql } from './index.js';

/**
 * The neighbourhood around a point in one read: per category of everyday
 * place, how many are within the radius and which is nearest, plus the
 * nearest transit stops and stations. What a home page needs for a
 * walkability score and a transit section.
 *
 * Both halves use the geographic GiST index (`items_geo_box_idx`, 0023) for
 * the radius envelope and the exact distance after it, as `geoSql` does; the
 * collection id narrows to one collection's rows inside the envelope.
 */

const TIMEOUT_MS = 10_000;
const ids = new Map();

async function collectionId(slug, db) {
  if (db === sql && ids.has(slug)) return ids.get(slug);
  const [row] = await db`select id from collections where slug = ${slug}`;
  if (!row) return 0;
  if (db === sql) ids.set(slug, row.id);
  return row.id;
}

function bounded(db, fn) {
  if (typeof db.begin !== 'function') return fn(db);
  const query = fn(db);
  return db.begin(async (tx) => {
    await tx.unsafe(`set local statement_timeout = ${TIMEOUT_MS}`);
    return tx`${query}`;
  });
}

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

/**
 * @param {{ lat: number, long: number, radiusM: number, transitRadiusM?: number, transitLimit?: number, db?: any }} q
 */
export async function placesSummary({
  lat,
  long,
  radiusM,
  transitRadiusM = radiusM,
  transitLimit = 10,
  db = sql,
}) {
  const [places, transit] = await Promise.all([
    collectionId('places', db),
    collectionId('transit', db),
  ]);
  const rows = await bounded(
    db,
    (d) => d`
      with p as (
        select i.id, i.data->>'category' as category, i.data->>'name' as name,
               ndb_geo_distance(i.data, ${long}::double precision, ${lat}::double precision) as d
        from items i
        where i.collection_id = ${places} and i.kind = 'place'
          and ndb_geo_box(i.data) is not null
          and ndb_geo_box(i.data) && ndb_radius_box(${long}::double precision, ${lat}::double precision, ${radiusM}::double precision)
      )
      select category, count(*)::int as count,
             (array_agg(json_build_object('id', id, 'name', name, 'distance_m', round(d::numeric, 0)) order by d))[1] as nearest,
             (array_agg(json_build_object('id', id, 'name', name, 'distance_m', round(d::numeric, 0)) order by d) filter (where name is not null))[1] as nearest_named
      from p where d <= ${radiusM}
      group by category
    `,
  );
  const stops =
    transitLimit > 0
      ? await bounded(
          db,
          (d) => d`
            select * from (
              select i.id, i.kind, i.title, i.data,
                     ndb_geo_distance(i.data, ${long}::double precision, ${lat}::double precision) as d
              from items i
              where i.collection_id = ${transit} and i.kind in ('transit-stop', 'transit-station')
                and ndb_geo_box(i.data) is not null
                and ndb_geo_box(i.data) && ndb_radius_box(${long}::double precision, ${lat}::double precision, ${transitRadiusM}::double precision)
            ) x
            where d <= ${transitRadiusM}
            order by d
            limit ${transitLimit}
          `,
        )
      : [];

  const categories = {};
  for (const slug of PLACE_CATEGORY_SLUGS) categories[slug] = { count: 0, nearest: null };
  for (const r of rows) {
    if (!r.category) continue;
    const best = json(r.nearest_named) ?? json(r.nearest);
    categories[r.category] = {
      count: Number(r.count),
      nearest: best
        ? {
            id: Number(best.id),
            name: best.name ?? null,
            distance_km: Number(best.distance_m) / 1000,
          }
        : null,
    };
  }
  return {
    categories,
    total: Object.values(categories).reduce((s, c) => s + c.count, 0),
    transit: stops.map((s) => transitOut(s)),
  };
}

/** A transit row in the summary: stops and rail stations in one shape. */
export function transitOut(row) {
  const d = json(row.data) ?? {};
  const place = d.place ?? (Number.isFinite(d.lat) ? { lat: d.lat, lon: d.lon } : null);
  const routes =
    row.kind === 'transit-stop'
      ? (d.routes ?? [])
      : (d.lines ?? []).map((l) => ({ name: l.name, short: l.name, color: l.color ?? null }));
  return {
    id: Number(row.id),
    kind: row.kind,
    name: d.name ?? row.title,
    system: d.system ?? null,
    agency: d.agency ?? d.system ?? null,
    mode: d.mode ?? 'rail',
    modes: d.modes ?? [d.mode ?? 'rail'],
    routes,
    lat: place?.lat ?? null,
    lon: place?.lon ?? null,
    wheelchair: d.wheelchair ?? null,
    distance_km: Math.round(Number(row.d)) / 1000,
  };
}
