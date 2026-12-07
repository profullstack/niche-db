import { slugify } from '@nichedb/core/adapter';
import { robotsAllows } from './storefront-platforms.js';

/** The token our User-Agent leads with ("niche-db/0.1 (+https://nichedb.dev)"). */
export const ROBOTS_AGENT = 'niche-db';

/**
 * Read an origin's robots.txt once per run and answer for each path before it
 * is fetched. A missing file (404/410) allows everything, as every crawler
 * reads it; any other failure refuses the run rather than guessing. The
 * Crawl-delay is honoured as the floor between requests to that origin
 * (capped at a minute so one odd file cannot stall a worker).
 */
export async function robotsGate(http, origin) {
  const res = await http.request(`${origin}/robots.txt`, { headers: { accept: 'text/plain' } });
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel?.().catch?.(() => {});
    return { allows: () => true, delayMs: 0 };
  }
  if (!res.ok) throw new Error(`robots.txt for ${origin} answered ${res.status}; not crawling`);
  const text = await res.text();
  const delays = [...text.matchAll(/^\s*crawl-delay\s*:\s*([\d.]+)/gim)].map((m) => Number(m[1]));
  const delay = Math.max(0, ...delays.filter(Number.isFinite));
  return {
    allows: (path) => robotsAllows(text, path, ROBOTS_AGENT),
    delayMs: Math.min(60_000, Math.round(delay * 1000)),
  };
}

/**
 * What the housing `property-listing` adapters share: the tags a reader such as
 * property.pit.world filters on, and what a listing becomes once its source
 * stops showing it.
 *
 * The reader asks for `tags=housing,state:xx,city:<slug>` and keeps rows whose
 * `data.isRental` is true, and a metro page asks by `bbox`, which only finds a
 * row whose `data` carries latitude and longitude. So every listing adapter
 * writes the same field names (price is the monthly rent for a rental) and the
 * same tags, built here.
 */

export const OFF_MARKET = 'Off market';

/** The five-digit ZIP of a US postal code ("95018-1234" -> "95018"), or null. */
export const zip5 = (v) => {
  const m = String(v ?? '').match(/^\s*(\d{5})(?:-\d{4})?\s*$/);
  return m ? m[1] : null;
};

/** Housing tags for one listing; unknown values add no tag. */
export function listingTags({
  city,
  state,
  postalCode,
  status,
  propertyType,
  isRental,
  extra = [],
}) {
  const zip = zip5(postalCode);
  return [
    'housing',
    ...extra,
    isRental === true ? 'rental' : isRental === false ? 'for-sale' : null,
    city ? `city:${slugify(city)}` : null,
    state ? `state:${slugify(state)}` : null,
    zip ? `zip:${zip}` : null,
    status ? `status:${slugify(status)}` : null,
    propertyType ? `property-type:${slugify(propertyType)}` : null,
  ].filter(Boolean);
}

/**
 * A listing its source no longer shows: kept, never deleted, with its status
 * set to off market. Nothing upstream says whether it leased, sold or was
 * withdrawn, so it says only that. `discontinued` keeps the core from offering
 * the same row for retirement on every later run; the next pull that lists it
 * again overwrites the whole row with the live one.
 */
export function retireListing(item, now = new Date()) {
  const data = item?.data ?? {};
  if (data.discontinued === true || data.status === OFF_MARKET) return null;
  return {
    ...item,
    tags: [
      ...(item.tags ?? []).filter((t) => !t.startsWith('status:')),
      `status:${slugify(OFF_MARKET)}`,
    ],
    data: {
      ...data,
      status: OFF_MARKET,
      mlsStatus: data.mlsStatus ? OFF_MARKET : (data.mlsStatus ?? null),
      lastSeenStatus: data.status ?? null,
      offMarketAt: now.toISOString(),
      discontinued: true,
    },
  };
}

/**
 * A property type from listing text, for sources that publish none. Only an
 * explicit word counts; anything else stays unknown rather than guessed.
 */
export function propertyTypeFromText(...texts) {
  const s = texts.filter(Boolean).join(' ').toLowerCase();
  if (/\btown ?(?:home|house)s?\b/.test(s)) return 'townhouse';
  if (/\bcondo(?:minium)?s?\b/.test(s)) return 'condo';
  if (/\bduplex\b|\btriplex\b|\bfourplex\b|\bquadplex\b/.test(s)) return 'multi-family';
  if (/\bapartments?\b|\bapt\b|\bstudio\b|\blofts?\b|\bflat\b/.test(s)) return 'apartment';
  if (/\b(?:single[- ]family|house|home|bungalow|ranch|cottage|rambler)\b/.test(s)) return 'house';
  if (/\b(?:office|retail|warehouse|commercial|industrial)\b/.test(s)) return 'commercial';
  return null;
}

/** "$1,850" / "$1,850 - $2,100" / "1850.00" -> 1850 (the low end), or null. */
export function parseMoney(v) {
  const m = String(v ?? '')
    .replace(/,/g, '')
    .match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A US one-line address "123 Main St, Felton, CA 95018" split into parts. */
export function splitUsAddress(line) {
  const s = String(line ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .trim();
  const m = s.match(/^(.*?),\s*([^,]+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)?$/);
  if (!m) return { street: s || null, city: null, state: null, postalCode: null };
  return { street: m[1].trim() || null, city: m[2].trim(), state: m[3], postalCode: m[4] ?? null };
}

/**
 * The US Census geocoder (keyless, public domain): one-line address to
 * coordinates, or nulls when it finds no match. Its x is longitude, y latitude.
 */
export async function censusGeocode(http, address) {
  const url = new URL('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress');
  url.searchParams.set('address', address);
  url.searchParams.set('benchmark', 'Public_AR_Current');
  url.searchParams.set('format', 'json');
  const doc = await http.json(String(url), { timeoutMs: 20_000 });
  const hit = doc?.result?.addressMatches?.[0]?.coordinates;
  return hit ? coordinates(hit.y, hit.x) : { latitude: null, longitude: null };
}

/**
 * Give every item without coordinates some: the stored row's when its address
 * has not changed, else the Census geocoder, `limit` a run and a second
 * apart. An address the geocoder could not place is marked and not asked
 * again until it changes. Mutates `item.data`; returns counts for the run note.
 */
export async function fillCoordinates({
  items,
  previous,
  http,
  deadline = Infinity,
  log = () => {},
  limit = 60,
  pauseMs = 1000,
}) {
  const need = items.filter((i) => i.data.latitude === null || i.data.latitude === undefined);
  const stored =
    need.length && typeof previous === 'function'
      ? await previous(need.map((i) => i.externalId))
      : new Map();
  let geocoded = 0;
  let missed = 0;
  for (const item of need) {
    const before = stored.get(item.externalId);
    const same = before && before.address === item.data.address;
    const kept = same ? coordinates(before.latitude, before.longitude) : null;
    if (kept && kept.latitude !== null) {
      Object.assign(item.data, kept);
      continue;
    }
    if (same && before.geocodeMiss === true) {
      item.data.geocodeMiss = true;
      continue;
    }
    if (!item.data.address || geocoded >= limit || Date.now() + 25_000 > deadline) continue;
    if (geocoded > 0 && pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
    geocoded++;
    try {
      const hit = await censusGeocode(http, item.data.address);
      Object.assign(item.data, hit);
      if (hit.latitude === null) {
        missed++;
        item.data.geocodeMiss = true;
      }
    } catch (err) {
      missed++;
      log(`geocode failed for ${item.externalId}: ${err.message}`);
    }
  }
  return { geocoded, missed };
}

const STATE_CODES = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
  'puerto rico': 'PR',
  guam: 'GU',
  'virgin islands': 'VI',
};

/** "Mississippi" or "MS" -> "MS"; anything else -> null. */
export function stateCode(v) {
  const s = String(v ?? '').trim();
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  return STATE_CODES[s.toLowerCase().replace(/\s+/g, ' ')] ?? null;
}

/** Finite latitude/longitude pair, or nulls. */
export function coordinates(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);
  const ok =
    lat !== null &&
    lat !== undefined &&
    lat !== '' &&
    lon !== null &&
    lon !== undefined &&
    lon !== '' &&
    Number.isFinite(la) &&
    Number.isFinite(lo) &&
    Math.abs(la) <= 90 &&
    Math.abs(lo) <= 180 &&
    !(la === 0 && lo === 0);
  return ok ? { latitude: la, longitude: lo } : { latitude: null, longitude: null };
}
