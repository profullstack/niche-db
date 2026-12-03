import { unlink } from 'node:fs/promises';
import { defineAdapter } from '@nichedb/core/adapter';
import { iso2FromName } from './conflict-geo.js';
import { csvRecords, parseCsv } from './gutenberg-catalog.js';

/**
 * UCDP: the Uppsala Conflict Data Program's event data, CC BY 4.0.
 *
 * One row per event of organized lethal violence (at least one death): state
 * against state or rebels (state-based), group against group (non-state), and
 * an armed group or government killing civilians (one-sided), each placed to
 * the village where the sources allow and carrying a best, low and high death
 * count. It is hand-coded from news and NGO reports, so it lags: the Candidate
 * dataset is published monthly about three weeks after the month ends, and
 * the yearly GED, which supersedes it, each June for the year before.
 *
 * **The API needs a token now.** ucdpapi.pcr.uu.se answers 401 "API token
 * required. Add header: x-ucdp-access-token" to every version (checked
 * 2026-12-02), and a token is issued by request to UCDP. The downloads at
 * ucdp.uu.se/downloads are keyless, so both sources read those: the downloads
 * page is read each night for the current file names (the version is in the
 * name, `GEDEvent_v26_0_10.csv`), and a file already walked is not read again.
 *
 * Not ACLED. ACLED's terms need a paid licence for any commercial use and
 * forbid redistributing its events; UCDP's licence is CC BY 4.0 and only asks
 * for the credit every row here carries in `data.attribution`.
 */

export const DOWNLOADS_URL = 'https://ucdp.uu.se/downloads/';

export const TYPES = {
  1: { slug: 'state-based', label: 'State-based conflict', page: 'conflict' },
  2: { slug: 'non-state', label: 'Non-state conflict', page: 'nonstate' },
  3: { slug: 'one-sided', label: 'One-sided violence', page: 'onesided' },
};

/** UCDP's where_prec: how exactly the place is known, 1 best. */
const PRECISION = {
  1: 'exact',
  2: 'within 25 km',
  3: 'second-order admin area',
  4: 'first-order admin area',
  5: 'linear feature or region',
  6: 'country',
  7: 'international waters or airspace',
};

const int = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.round(n) : null;
};
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};
const day = (v) => /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? ''))?.[1] ?? null;
const slug = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * The CSV files the downloads page links for one dataset, newest version
 * first. `candidate` gives the monthly file and the year-to-date one beside
 * it; `ged` gives the yearly zip.
 */
export function releaseLinks(html, dataset) {
  const re =
    dataset === 'ged'
      ? /href="(https:\/\/ucdp\.uu\.se\/downloads\/ged\/ged(\d+)-csv\.zip)"/gi
      : /href="(https:\/\/ucdp\.uu\.se\/downloads\/candidateged\/(GEDEvent_v[\d_]+)\.csv)"/gi;
  const out = new Map();
  for (const m of String(html ?? '').matchAll(re)) out.set(m[1], m[2]);
  return [...out].map(([url, version]) => ({ url, version, name: url.split('/').pop() }));
}

/** "GEDEvent_v26_0_10" -> "26.0.10", "261" -> "26.1". */
export function versionLabel(version) {
  const v = String(version ?? '');
  const m = /^GEDEvent_v([\d_]+)$/i.exec(v);
  if (m) return m[1].replace(/_/g, '.');
  if (/^\d{3}$/.test(v)) return `${v.slice(0, 2)}.${v.slice(2)}`;
  return v;
}

/**
 * One UCDP event as an item. `row` is the CSV record as an object keyed by
 * header; `dataset` names the release it came from for the credit line.
 */
export function toItem(row, { dataset, version }) {
  const id = String(row.id ?? '').trim();
  const lat = num(row.latitude);
  const lon = num(row.longitude);
  if (!id || lat === null || lon === null) return null;
  const type = TYPES[int(row.type_of_violence)] ?? null;
  const best = int(row.best);
  const low = int(row.low);
  const high = int(row.high);
  const country = String(row.country ?? '').trim() || null;
  const code = iso2FromName(country);
  const date = day(row.date_start);
  const dateEnd = day(row.date_end);
  const place = String(row.where_coordinates ?? '').trim() || null;
  const admin1 = String(row.adm_1 ?? '').trim() || null;
  const sideA = String(row.side_a ?? '').trim() || null;
  const sideB = String(row.side_b ?? '').trim() || null;
  const region = String(row.region ?? '').trim() || null;
  const label = versionLabel(version);
  const datasetName =
    dataset === 'ged' ? 'UCDP Georeferenced Event Dataset' : 'UCDP Candidate Events Dataset';
  const conflictId = int(row.conflict_new_id);
  const url =
    type && conflictId !== null
      ? `https://ucdp.uu.se/${type.page}/${conflictId}`
      : 'https://ucdp.uu.se/';
  const where = [place, country].filter(Boolean).join(', ');
  const killed = best === null ? null : best === 1 ? '1 killed' : `${best} killed`;
  const headline = String(row.source_headline ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  const offices = String(row.source_office ?? '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    externalId: `ucdp:${id}`,
    kind: 'violence',
    title: [
      sideA && sideB ? `${sideA} vs ${sideB}` : (row.dyad_name ?? type?.label ?? 'Violence'),
      killed,
      where,
    ]
      .filter(Boolean)
      .join(' · '),
    summary: headline.length ? headline.slice(0, 3).join(' / ').slice(0, 600) : null,
    url,
    publishedAt: date ? new Date(`${date}T12:00:00Z`) : null,
    timeKnown: false,
    precision: 'day',
    tags: [
      'ucdp',
      dataset === 'ged' ? 'ucdp-ged' : 'ucdp-candidate',
      type?.slug,
      code ? `country:${code.toLowerCase()}` : null,
      region ? `region:${slug(region)}` : null,
      best && best > 0 ? 'fatal' : null,
      best !== null && best >= 10 ? 'deaths-10-plus' : null,
      best !== null && best >= 100 ? 'deaths-100-plus' : null,
    ].filter(Boolean),
    data: {
      provider: 'ucdp',
      dataset: dataset === 'ged' ? 'ged' : 'candidate',
      version: label,
      event_id: id,
      lat,
      lon,
      country,
      country_code: code,
      region,
      admin1,
      admin2: String(row.adm_2 ?? '').trim() || null,
      place,
      place_description: String(row.where_description ?? '').trim() || null,
      location_precision: PRECISION[int(row.where_prec)] ?? null,
      event_date: date,
      event_date_end: dateEnd,
      type: type?.slug ?? null,
      type_label: type?.label ?? null,
      conflict: String(row.conflict_name ?? '').trim() || null,
      conflict_id: conflictId,
      dyad: String(row.dyad_name ?? '').trim() || null,
      actors: [sideA, sideB].filter(Boolean),
      fatalities: {
        best,
        low,
        high,
        side_a: int(row.deaths_a),
        side_b: int(row.deaths_b),
        civilians: int(row.deaths_civilians),
        unknown: int(row.deaths_unknown),
      },
      status: String(row.code_status ?? '').trim() || null,
      number_of_sources: int(row.number_of_sources),
      sources: offices,
      source_headlines: headline.slice(0, 5),
      source_url: url,
      attribution: `${datasetName} ${label}, Uppsala Conflict Data Program (ucdp.uu.se), CC BY 4.0`,
      license: 'CC-BY-4.0',
    },
  };
}

/** Records (arrays) to objects keyed by the header row. */
function keyed(header, rec) {
  const o = {};
  for (let i = 0; i < header.length; i++) o[header[i]] = rec[i];
  return o;
}

export function parseCandidateCsv(text, release) {
  const [header, ...rows] = parseCsv(text);
  if (!header?.includes('id') || !header.includes('latitude')) return [];
  const out = [];
  for (const r of rows) {
    const item = toItem(keyed(header, r), release);
    if (item) out.push(item);
  }
  return out;
}

const BATCH = 500;

export const ucdpCandidate = defineAdapter({
  name: 'ucdp-candidate',
  title: 'UCDP Candidate Events (monthly)',
  collection: 'conflict',
  description:
    'Organized lethal violence worldwide from the UCDP Candidate Events Dataset: one row per event with place, date, the two sides and best/low/high deaths, released monthly about three weeks after the month ends. Reads the keyless CSV downloads (the UCDP API now needs a token). CC BY 4.0, credited on every row.',
  docs: 'https://ucdp.uu.se/downloads/#candidate',
  kinds: ['violence'],
  cadenceMinutes: 1440,
  budgetMs: 20 * 60_000,
  configFields: [],
  defaultSources: [{ slug: 'ucdp-candidate', name: 'Conflict: UCDP Candidate Events (monthly)' }],
  async *pull({ http, cursor, log }) {
    const html = await http.text(DOWNLOADS_URL, { timeoutMs: 30_000 });
    const links = releaseLinks(html, 'candidate');
    if (!links.length) throw new Error('no candidate CSV linked from the UCDP downloads page');
    const done = { ...(cursor?.done ?? {}) };
    // Year-to-date file first, monthly after, so the newest coding of an
    // event is the one left standing.
    const todo = links
      .filter((l) => !done[l.name])
      .sort((a, b) => b.version.length - a.version.length);
    let total = 0;
    for (const release of todo) {
      const text = await http.text(release.url, { timeoutMs: 180_000 });
      const items = parseCandidateCsv(text, { dataset: 'candidate', version: release.version });
      log(`${release.name}: ${items.length} events`);
      total += items.length;
      for (let i = 0; i < items.length; i += BATCH) {
        const last = i + BATCH >= items.length;
        if (last) done[release.name] = new Date().toISOString();
        yield {
          items: items.slice(i, i + BATCH),
          ...(last ? { cursor: { done } } : {}),
        };
      }
    }
    return {
      cursor: { done },
      note: todo.length
        ? `${total} events from ${todo.map((r) => r.name).join(', ')}`
        : `no new release (${links.map((l) => l.name).join(', ')})`,
    };
  },
});

/**
 * The yearly GED as a zip of one CSV, 1989 to last year, ~40 MB zipped. Only
 * the years from `sinceYear` are kept (default: the newest year the release
 * covers), streamed through `unzip -p` so the inflated file is never held.
 */
export const ucdpGed = defineAdapter({
  name: 'ucdp-ged',
  title: 'UCDP GED (yearly)',
  collection: 'conflict',
  description:
    'The UCDP Georeferenced Event Dataset, the reviewed yearly release that supersedes the monthly candidate events: every event of organized lethal violence with place, date, sides and deaths. Keyless download, read once per release; keeps the newest year by default. CC BY 4.0, credited on every row.',
  docs: 'https://ucdp.uu.se/downloads/#ged_global',
  kinds: ['violence'],
  cadenceMinutes: 1440,
  budgetMs: 30 * 60_000,
  configFields: [
    {
      key: 'sinceYear',
      label: 'From year',
      type: 'number',
      help: 'Keep events from this year on. Empty keeps only the newest year in the release.',
    },
  ],
  defaultSources: [{ slug: 'ucdp-ged', name: 'Conflict: UCDP GED (yearly)' }],
  async *pull({ http, cursor, config, log }) {
    const html = await http.text(DOWNLOADS_URL, { timeoutMs: 30_000 });
    const [release] = releaseLinks(html, 'ged');
    if (!release) throw new Error('no GED CSV zip linked from the UCDP downloads page');
    if (cursor?.done?.[release.name]) {
      return { cursor, note: `${release.name} already read` };
    }
    // ged261 is version 26.1, which covers up to the end of 2025.
    const coversTo = 2000 + Number(release.version.slice(0, 2)) - 1;
    const since = Number(config.sinceYear) || coversTo;
    const { dumpDir } = await import('@nichedb/core/dump');
    const path = `${await dumpDir('ucdp-ged')}/${release.name}`;
    const got = await http.download(release.url, path);
    if (!got.complete) return { cursor, note: `${release.name}: ${got.bytes} bytes so far` };

    const proc = Bun.spawn(['unzip', '-p', path], {
      stdout: 'pipe',
      stderr: 'ignore',
      stdin: 'ignore',
    });
    let header = null;
    let batch = [];
    let kept = 0;
    for await (const rec of csvRecords(proc.stdout)) {
      if (!header) {
        header = rec;
        continue;
      }
      const row = keyed(header, rec);
      if (Number(row.year) < since) continue;
      const item = toItem(row, { dataset: 'ged', version: release.version });
      if (!item) continue;
      batch.push(item);
      kept++;
      if (batch.length >= BATCH) {
        yield { items: batch };
        batch = [];
      }
    }
    await proc.exited;
    const done = { ...(cursor?.done ?? {}), [release.name]: new Date().toISOString() };
    if (batch.length) yield { items: batch, cursor: { done } };
    await unlink(path).catch(() => {});
    log(`${release.name}: ${kept} events from ${since}`);
    return { cursor: { done }, note: `${kept} events ${since}+ from ${release.name}` };
  },
});
