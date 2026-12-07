import { rm } from 'node:fs/promises';
import { defineAdapter, slugify } from '@nichedb/core/adapter';
import { dumpDir, zipMemberLines } from '@nichedb/core/dump';
import { AGENCIES } from '@nichedb/core/transit-agencies';
import { splitCsv } from './trains.js';
import { csvRows } from './transit.js';

/**
 * Every bus, tram, light rail, ferry (and commuter rail) stop of an agency,
 * from its public GTFS zip, with the routes that serve it. For "what transit
 * is near this home": one row per stop with coordinates, so a radius query
 * and sort=distance answer it.
 *
 * Routes per stop come from one streamed pass over stop_times.txt (trip ->
 * route, stop -> set of routes), computed once per feed per week; nothing of
 * the timetable is stored. Platforms are folded into their parent station, as
 * the rail station rows of `gtfs-transit` are. Where `gtfs-transit` already
 * has an agency's rail stations (BART, the NYC subway, the MBTA, the CTA L),
 * those route types are skipped here so a station is not listed twice.
 */

export const MODE_RANK = ['rail', 'light-rail', 'tram', 'ferry', 'bus'];

/** A GTFS route as one of bus, tram, light-rail, rail, ferry. */
export function routeMode(r) {
  const t = Number(r.route_type);
  const text = `${r.route_short_name ?? ''} ${r.route_long_name ?? ''} ${r.route_desc ?? ''}`;
  if (t === 3 || t === 11 || t === 200 || (t >= 700 && t < 800)) return 'bus';
  if (t === 4 || (t >= 1000 && t < 1300)) return 'ferry';
  if (t === 5 || t === 6 || t === 7 || (t >= 900 && t < 1000) || t === 1300 || t === 1400)
    return 'tram';
  if (t === 0) return /street ?car|trolley|tram|cable|historic/i.test(text) ? 'tram' : 'light-rail';
  if (t === 1 || t === 2 || t === 12 || (t >= 100 && t < 200) || (t >= 400 && t < 500))
    return 'rail';
  return 'bus';
}

const color = (c) =>
  /^[0-9a-f]{6}$/i.test(String(c ?? '').trim()) ? `#${String(c).trim().toUpperCase()}` : null;

/** Routes in the order a rider reads them: by short name, numbers numerically. */
export function sortRoutes(list) {
  return [...list].sort((a, b) =>
    String(a.short ?? a.name ?? '').localeCompare(String(b.short ?? b.name ?? ''), 'en', {
      numeric: true,
    }),
  );
}

export function stopItem(slug, s, { routes = [], modes = [] } = {}) {
  const a = AGENCIES[slug];
  const lat = Number(s.stop_lat);
  const lon = Number(s.stop_lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return null;
  const ms = MODE_RANK.filter((m) => modes.includes(m));
  const mode = ms[0] ?? 'bus';
  const shorts = routes.map((r) => r.short || r.name).filter(Boolean);
  return {
    externalId: `${slug}-stop-${s.stop_id}`,
    kind: 'transit-stop',
    title: `${s.stop_name} (${a.system})`,
    summary: `${s.stop_name}, a ${mode.replace('-', ' ')} stop of ${a.agency}${shorts.length ? `, served by ${shorts.slice(0, 12).join(', ')}${shorts.length > 12 ? ` and ${shorts.length - 12} more` : ''}` : ''}.`,
    url: s.stop_url || null,
    publishedAt: null,
    timeKnown: false,
    precision: 'day',
    tags: [
      'transit',
      'stop',
      `city-${a.city}`,
      `agency:${slug}`,
      ...ms.map((m) => `mode:${m}`),
      s.wheelchair_boarding === '1' ? 'step-free' : null,
    ].filter(Boolean),
    data: {
      name: s.stop_name,
      stopId: s.stop_id,
      code: s.stop_code || null,
      agency: a.agency,
      agencySlug: slug,
      system: a.system,
      city: a.city,
      mode,
      modes: ms,
      routes,
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
      wheelchair:
        s.wheelchair_boarding === '1' ? true : s.wheelchair_boarding === '2' ? false : null,
      dataset: a.gtfs,
      licence: a.licence,
      source: `${a.agency} GTFS`,
    },
  };
}

/**
 * The stops of one feed with their routes. `lines` yields stop_times.txt line
 * by line; the small files are passed in already parsed. Exported for tests.
 */
export async function stopsFromFeed(slug, { routes, stops, trips, stopTimes }) {
  const a = AGENCIES[slug];
  const skip = new Set((a.skipRouteTypes ?? []).map(Number));
  const routeById = new Map();
  for (const r of routes) {
    if (skip.has(Number(r.route_type))) continue;
    if (a.agencyIds && r.agency_id && !a.agencyIds.includes(r.agency_id)) continue;
    routeById.set(r.route_id, {
      name: r.route_long_name || r.route_short_name || r.route_id,
      short: r.route_short_name || null,
      color: color(r.route_color),
      mode: routeMode(r),
    });
  }
  const byId = new Map(stops.map((s) => [s.stop_id, s]));
  const parentOf = (id) => {
    const s = byId.get(id);
    return s?.parent_station && byId.has(s.parent_station) ? s.parent_station : id;
  };
  const tripRoute = new Map();
  for (const t of trips) if (routeById.has(t.route_id)) tripRoute.set(t.trip_id, t.route_id);

  const served = new Map();
  let cols = null;
  for await (const raw of stopTimes) {
    const line = raw.replace(/\r$/, '');
    if (!line) continue;
    if (!cols) {
      const h = splitCsv(line.replace(/^﻿/, ''), ',').map((x) => x.trim());
      cols = { trip: h.indexOf('trip_id'), stop: h.indexOf('stop_id') };
      continue;
    }
    const f = line.includes('"') ? splitCsv(line, ',') : line.split(',');
    const route = tripRoute.get(f[cols.trip]?.trim());
    if (!route) continue;
    const station = parentOf(f[cols.stop]?.trim());
    const set = served.get(station) ?? new Set();
    set.add(route);
    served.set(station, set);
  }

  const items = [];
  for (const [station, set] of served) {
    const s = byId.get(station);
    if (!s) continue;
    const rs = [...set].map((id) => routeById.get(id));
    const routesOut = sortRoutes(
      [...new Map(rs.map((r) => [`${r.short}|${r.name}`, r])).values()].map(
        ({ name, short, color: c }) => ({ name, short, color: c }),
      ),
    );
    const item = stopItem(slug, s, {
      routes: routesOut,
      modes: [...new Set(rs.map((r) => r.mode))],
    });
    if (item) items.push(item);
  }
  return items;
}

async function member(path, name) {
  const out = [];
  try {
    for await (const l of zipMemberLines(path, name)) out.push(l);
  } catch {
    return '';
  }
  return out.join('\n');
}

export const gtfsStops = defineAdapter({
  name: 'gtfs-stops',
  title: 'Bus, tram, light rail and ferry stops (GTFS)',
  collection: 'transit',
  description:
    "Every stop of a transit agency from its public GTFS feed, with its coordinates, modes, wheelchair boarding and the routes (name, number, colour) that serve it, worked out from the timetable once a week. Only feeds whose terms allow redistribution, each row carrying the agency's licence.",
  docs: 'https://gtfs.org/schedule/',
  kinds: ['transit-stop', 'transit-stop-retired'],
  cadenceMinutes: 7 * 24 * 60,
  budgetMs: 30 * 60_000,
  configFields: [
    { key: 'agency', label: 'Agency', type: 'select', options: Object.keys(AGENCIES) },
  ],
  defaultSources: Object.entries(AGENCIES).map(([slug, a]) => ({
    slug: `transit-stops-${slug}`,
    name: `${a.agency}: stops and routes`,
    config: { agency: slug },
  })),

  /** A stop the feed dropped: kept for anyone holding its id, out of kind=transit-stop. */
  retire(item) {
    if (item.kind !== 'transit-stop') return null;
    return {
      ...item,
      kind: 'transit-stop-retired',
      tags: [...(item.tags ?? []).filter((t) => t !== 'stop'), 'retired'],
      data: { ...item.data, retired: true, discontinued: true },
    };
  },

  async pull({ config, http, log }) {
    const slug = String(config.agency);
    const a = AGENCIES[slug];
    if (!a) throw new Error(`gtfs-stops has no agency ${slug}`);
    const dir = await dumpDir(`transit-stops-${slugify(slug)}`);
    const path = `${dir}/gtfs.zip`;
    await rm(path, { force: true });
    const got = await http.download(a.gtfs, path, { timeoutMs: 15 * 60_000 });
    if (!got.complete) return { note: 'download incomplete', nextInMinutes: 30 };
    try {
      const items = await stopsFromFeed(slug, {
        routes: csvRows(await member(path, 'routes.txt')),
        stops: csvRows(await member(path, 'stops.txt')),
        trips: csvRows(await member(path, 'trips.txt')),
        stopTimes: zipMemberLines(path, 'stop_times.txt'),
      });
      const counts = {};
      for (const it of items) counts[it.data.mode] = (counts[it.data.mode] ?? 0) + 1;
      const note = `${items.length} stops (${Object.entries(counts)
        .map(([m, n]) => `${n} ${m}`)
        .join(', ')})`;
      log(note);
      // The whole feed was read: a stop it no longer lists is retired, not deleted.
      return { items, note, complete: items.length > 0 };
    } finally {
      await rm(path, { force: true });
    }
  },
});
