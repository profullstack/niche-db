import { unlink } from 'node:fs/promises';
import { defineAdapter } from '@nichedb/core/adapter';
import { iso2FromFips } from './conflict-geo.js';

/**
 * GDELT 2.0 Events: the last day of armed violence and unrest in the news,
 * placed on a map. GDELT is free for any use, commercial included, if it is
 * cited; every row carries the credit in `data.attribution`.
 *
 * GDELT writes one tab-separated export every 15 minutes (61 columns, no
 * header), named by its timestamp: `20261203051500.export.CSV.zip`. This reads
 * them by name, serially with a gap between requests because GDELT throttles
 * hard, and never fetches masterfilelist.txt (hundreds of megabytes) or the
 * mentions and GKG files beside each export.
 *
 * **What counts as conflict (decided here, once).** CAMEO's QuadClass 4 is
 * "material conflict", but it also holds root 15, *exhibit force posture*
 * (troop movements, alerts, exercises), which is a threat and not an event on
 * the ground. Root 14, *protest*, is QuadClass 3 and is the unrest half of the
 * feed. So the rule is by EventRootCode and not by QuadClass:
 *
 *   14 protest (demonstrations, strikes, blockades, riots)  -> kind `unrest`
 *   18 assault (abduction, bombings, assassination)         -> kind `violence`
 *   19 fight (clashes, artillery, air strikes)              -> kind `violence`
 *   20 unconventional mass violence (massacres, expulsion)  -> kind `violence`
 *
 * An event is kept only when all of these hold, because GDELT's coding is
 * automatic and noisy:
 *
 *   - NumSources >= 2: two outlets reported it (one is often a mis-parse);
 *   - the action is placed on a city or an administrative region
 *     (ActionGeo_Type 2 to 5) with coordinates. Type 1 is the country's
 *     centroid, a dot in a desert for "violence somewhere in Libya";
 *   - SQLDATE is within three days of DATEADDED. GDELT files a news story about
 *     an old event under the old date, so a 2025 date in a 2026 file is a
 *     retelling, not news;
 *   - it has a SOURCEURL.
 *
 * Rows are deduped by GlobalEventID. GDELT has no death counts, so
 * `data.fatalities` is null: only UCDP rows carry them.
 *
 * Not ACLED, whose terms forbid this use.
 */

export const EXPORT_BASE = 'https://data.gdeltproject.org/gdeltv2/';
export const LAST_UPDATE_URL = `${EXPORT_BASE}lastupdate.txt`;
export const SLOT_MS = 15 * 60_000;

/** Milliseconds between two requests to GDELT. */
const GAP_MS = 2000;
const MAX_SLOTS = 96;

/** CAMEO base codes this feed keeps, with the label and a short slug. */
export const CAMEO = {
  140: ['Political dissent', 'dissent'],
  141: ['Demonstration or rally', 'demonstration'],
  142: ['Hunger strike', 'hunger-strike'],
  143: ['Strike or boycott', 'strike'],
  144: ['Blockade or obstruction', 'blockade'],
  145: ['Violent protest or riot', 'riot'],
  180: ['Unconventional violence', 'violence'],
  181: ['Abduction, hijacking or hostage taking', 'abduction'],
  182: ['Physical assault', 'assault'],
  183: ['Bombing', 'bombing'],
  184: ['Use of human shields', 'human-shields'],
  185: ['Assassination attempt', 'assassination-attempt'],
  186: ['Assassination', 'assassination'],
  190: ['Military force', 'military-force'],
  191: ['Blockade or movement restriction', 'blockade'],
  192: ['Occupation of territory', 'occupation'],
  193: ['Small arms fighting', 'small-arms'],
  194: ['Artillery and tank fighting', 'artillery'],
  195: ['Aerial weapons', 'airstrike'],
  196: ['Ceasefire violation', 'ceasefire-violation'],
  200: ['Mass violence', 'mass-violence'],
  201: ['Mass expulsion', 'mass-expulsion'],
  202: ['Mass killings', 'mass-killing'],
  203: ['Ethnic cleansing', 'ethnic-cleansing'],
  204: ['Weapons of mass destruction', 'wmd'],
};

export const KEPT_ROOTS = new Set([14, 18, 19, 20]);

/** ActionGeo_Type: 1 country, 2 US state, 3 US city, 4 world city, 5 world state. */
const GEO_PRECISION = { 2: 'region', 3: 'city', 4: 'city', 5: 'region' };

/** Column positions in an export row (0-based). */
const C = {
  id: 0,
  sqldate: 1,
  actor1Name: 6,
  actor1Country: 7,
  actor2Name: 16,
  actor2Country: 17,
  eventCode: 26,
  baseCode: 27,
  root: 28,
  quad: 29,
  goldstein: 30,
  mentions: 31,
  sources: 32,
  articles: 33,
  tone: 34,
  geoType: 51,
  geoName: 52,
  geoCountry: 53,
  geoAdm1: 54,
  geoLat: 56,
  geoLon: 57,
  added: 59,
  url: 60,
};

const num = (v) => {
  const s = String(v ?? '').trim();
  const n = Number(s);
  return s !== '' && Number.isFinite(n) ? n : null;
};

/** "20261203051500" -> Date. */
export function stamp(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s ?? '').trim());
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}

/** Date -> "20261203051500". */
export function slotName(d) {
  return d
    .toISOString()
    .replace(/[-:T]/g, '')
    .replace(/\.\d+Z$/, '');
}

/** The 15-minute slot at or before `d`. */
export function floorSlot(d) {
  return new Date(Math.floor(d.getTime() / SLOT_MS) * SLOT_MS);
}

/** The export zip's URL for a slot. */
export const exportUrl = (d) => `${EXPORT_BASE}${slotName(d)}.export.CSV.zip`;

const isoDay = (s) => /^(\d{4})(\d{2})(\d{2})$/.exec(String(s ?? ''));

/**
 * One export row (array of 61 strings) as an item, or null when it is not a
 * material, geolocated, twice-reported conflict event of the last few days.
 */
export function toItem(cols) {
  if (!cols || cols.length < 61) return null;
  const root = num(cols[C.root]);
  if (!KEPT_ROOTS.has(root)) return null;
  const sources = num(cols[C.sources]);
  if (sources === null || sources < 2) return null;
  const geoType = num(cols[C.geoType]);
  const precision = GEO_PRECISION[geoType];
  if (!precision) return null;
  const lat = num(cols[C.geoLat]);
  const lon = num(cols[C.geoLon]);
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const url = String(cols[C.url] ?? '').trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const id = String(cols[C.id] ?? '').trim();
  if (!/^\d+$/.test(id)) return null;

  const added = stamp(cols[C.added]);
  const dm = isoDay(cols[C.sqldate]);
  if (!added || !dm) return null;
  const eventDay = new Date(Date.UTC(+dm[1], +dm[2] - 1, +dm[3]));
  const lagDays = (added.getTime() - eventDay.getTime()) / 86_400_000;
  if (lagDays > 3 || lagDays < -1) return null;

  const base = num(cols[C.baseCode]);
  const [label, slug] = CAMEO[base] ?? CAMEO[root * 10] ?? ['Conflict event', 'conflict'];
  const kind = root === 14 ? 'unrest' : 'violence';
  const place = String(cols[C.geoName] ?? '').trim() || null;
  const parts = place ? place.split(',').map((s) => s.trim()) : [];
  const countryCode = iso2FromFips(cols[C.geoCountry]);
  // "City, Region, Country" -> region; "Region, Country" has none to give.
  const admin1 = parts.length >= 3 ? parts[parts.length - 2] : null;
  const a1 = String(cols[C.actor1Name] ?? '').trim() || null;
  const a2 = String(cols[C.actor2Name] ?? '').trim() || null;
  const goldstein = num(cols[C.goldstein]);
  const day = `${dm[1]}-${dm[2]}-${dm[3]}`;

  return {
    externalId: `gdelt:${id}`,
    kind,
    title: [label, [a1, a2].filter(Boolean).join(' vs ') || null, place]
      .filter(Boolean)
      .join(' · '),
    summary: null,
    url,
    publishedAt: added,
    timeKnown: true,
    precision: 'minute',
    tags: [
      'gdelt',
      'gdelt-conflict',
      kind,
      slug,
      countryCode ? `country:${countryCode.toLowerCase()}` : null,
    ].filter(Boolean),
    data: {
      provider: 'gdelt',
      dataset: 'events-2.0',
      event_id: id,
      lat,
      lon,
      country: parts.length >= 2 ? parts[parts.length - 1] : null,
      country_code: countryCode,
      country_fips: String(cols[C.geoCountry] ?? '').trim() || null,
      admin1,
      place,
      location_precision: precision,
      event_date: day,
      detected_at: added.toISOString(),
      type: slug,
      type_label: label,
      cameo_code: String(cols[C.eventCode] ?? '').trim() || null,
      cameo_root: root,
      quad_class: num(cols[C.quad]),
      actors: [a1, a2].filter(Boolean),
      fatalities: null,
      goldstein,
      avg_tone: num(cols[C.tone]),
      number_of_sources: sources,
      number_of_mentions: num(cols[C.mentions]),
      number_of_articles: num(cols[C.articles]),
      source_url: url,
      attribution: 'GDELT Project (gdeltproject.org), Events 2.0',
      license: 'GDELT: free for any use with citation',
    },
  };
}

/** The kept items of one export file's text, deduped by GlobalEventID. */
export function parseExport(text, seen = new Set()) {
  const items = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line) continue;
    const item = toItem(line.replace(/\r$/, '').split('\t'));
    if (!item || seen.has(item.externalId)) continue;
    seen.add(item.externalId);
    items.push(item);
  }
  return items;
}

/** Newest export slot named in lastupdate.txt, or null. */
export function latestSlot(text) {
  const m = /\/(\d{14})\.export\.CSV\.zip/.exec(String(text ?? ''));
  return m ? stamp(m[1]) : null;
}

/**
 * The slots still to read: after `cursorSlot` (or a day before `newest`), up to
 * and including `newest`, oldest first, at most one day of them.
 */
export function slotsToRead(newest, cursorSlot) {
  const floor = new Date(newest.getTime() - (MAX_SLOTS - 1) * SLOT_MS);
  let from = cursorSlot ? new Date(cursorSlot.getTime() + SLOT_MS) : floor;
  if (from < floor) from = floor;
  const out = [];
  for (let t = from.getTime(); t <= newest.getTime(); t += SLOT_MS) out.push(new Date(t));
  return out;
}

async function inflate(path) {
  const proc = Bun.spawn(['unzip', '-p', path], {
    stdout: 'pipe',
    stderr: 'ignore',
    stdin: 'ignore',
  });
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  return text;
}

export const gdeltConflict = defineAdapter({
  name: 'gdelt-conflict',
  title: 'GDELT conflict and unrest (nightly)',
  collection: 'conflict',
  description:
    'Armed violence and unrest worldwide from the GDELT 2.0 Events feed: the last day of 15-minute exports, kept when the event is an assault, fight, mass violence or protest, reported by at least two outlets and placed on a city or region, each with its news link. GDELT is free with citation, credited on every row. No death counts: UCDP rows carry those.',
  docs: 'https://www.gdeltproject.org/data.html#documentation',
  kinds: ['violence', 'unrest'],
  cadenceMinutes: 1440,
  budgetMs: 25 * 60_000,
  configFields: [],
  defaultSources: [{ slug: 'gdelt-conflict', name: 'Conflict: GDELT events (nightly)' }],
  async *pull({ http, cursor, deadline, log }) {
    const lu = await http.text(LAST_UPDATE_URL, { timeoutMs: 30_000 });
    const newest = latestSlot(lu);
    if (!newest) throw new Error('no export file named in GDELT lastupdate.txt');
    const after = cursor?.slot ? stamp(cursor.slot) : null;
    const slots = slotsToRead(newest, after);
    const { dumpDir } = await import('@nichedb/core/dump');
    const dir = await dumpDir('gdelt-conflict');
    const seen = new Set();
    let last = cursor?.slot ?? null;
    let files = 0;
    let missing = 0;
    let kept = 0;
    let blocked = false;
    for (const slot of slots) {
      if (deadline && Date.now() > deadline - 30_000) break;
      const name = slotName(slot);
      const path = `${dir}/${name}.export.CSV.zip`;
      let text;
      try {
        const got = await http.download(exportUrl(slot), path, { timeoutMs: 60_000 });
        if (!got.complete) break;
        text = await inflate(path);
      } catch (err) {
        await unlink(path).catch(() => {});
        // GDELT skips slots now and then (404). A recent one may simply not be
        // published yet, so stop and retry from there; an old one is a gap.
        if (/404/.test(String(err?.message))) {
          missing++;
          if (newest.getTime() - slot.getTime() < 3 * 3_600_000) break;
          last = name;
          await Bun.sleep(GAP_MS);
          continue;
        }
        if (/429|503/.test(String(err?.message))) blocked = true;
        log(`${name}: ${String(err?.message ?? err).slice(0, 120)}`);
        break;
      }
      await unlink(path).catch(() => {});
      files++;
      last = name;
      const items = parseExport(text, seen);
      kept += items.length;
      yield { items, cursor: { slot: name } };
      await Bun.sleep(GAP_MS);
    }
    log(`${files} file(s) read, ${missing} missing, ${kept} conflict events kept`);
    return {
      cursor: { slot: last },
      note: `${kept} events from ${files} of ${slots.length} file(s)${missing ? `, ${missing} missing` : ''}${blocked ? ', throttled' : ''}`,
    };
  },
});
