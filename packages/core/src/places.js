/**
 * Everyday places from OpenStreetMap: what is within walking distance of a
 * home. Shared by the extract builder (scripts/osm-places/build.js, run by a
 * GitHub Actions job because a state's PBF is a gigabyte and dev2's disk is
 * full), the `osm-places` adapter that loads what it publishes, and the
 * /api/v1/places/summary read.
 *
 * Pure functions only: no database, no network, so the builder can import
 * this file on a bare runner.
 */

/** OSM key=value pairs per category, in priority order: the first match wins. */
export const PLACE_CATEGORIES = [
  {
    slug: 'grocery',
    label: 'Grocery',
    match: { shop: ['supermarket', 'greengrocer', 'convenience', 'bakery', 'butcher', 'deli'] },
  },
  {
    slug: 'restaurant',
    label: 'Restaurant',
    match: { amenity: ['restaurant', 'fast_food', 'food_court'] },
  },
  { slug: 'cafe', label: 'Cafe', match: { amenity: ['cafe'] } },
  { slug: 'bar', label: 'Bar', match: { amenity: ['bar', 'pub'] } },
  {
    slug: 'park',
    label: 'Park',
    match: { leisure: ['park', 'playground', 'garden', 'nature_reserve'] },
  },
  { slug: 'school', label: 'School', match: { amenity: ['school', 'kindergarten'] } },
  { slug: 'pharmacy', label: 'Pharmacy', match: { amenity: ['pharmacy'] } },
  {
    slug: 'health',
    label: 'Health care',
    match: { amenity: ['clinic', 'doctors', 'hospital', 'dentist'] },
  },
  { slug: 'bank', label: 'Bank', match: { amenity: ['bank', 'atm'] } },
  { slug: 'library', label: 'Library', match: { amenity: ['library'] } },
  {
    slug: 'shopping',
    label: 'Shopping',
    match: { shop: ['mall', 'department_store', 'clothes', 'hardware', 'books'] },
  },
  { slug: 'fitness', label: 'Fitness', match: { leisure: ['fitness_centre', 'sports_centre'] } },
  {
    slug: 'entertainment',
    label: 'Entertainment',
    match: { amenity: ['cinema', 'theatre', 'arts_centre'] },
  },
];

export const PLACE_CATEGORY_SLUGS = PLACE_CATEGORIES.map((c) => c.slug);
const LABEL = Object.fromEntries(PLACE_CATEGORIES.map((c) => [c.slug, c.label]));
export const categoryLabel = (slug) => LABEL[slug] ?? slug;

export const OSM_LICENCE = {
  name: 'ODbL 1.0',
  url: 'https://opendatacommons.org/licenses/odbl/1-0/',
  credit: '© OpenStreetMap contributors',
  copyright: 'https://www.openstreetmap.org/copyright',
};

/** The `osmium tags-filter` expressions that keep exactly the tags above. */
export function osmiumFilters() {
  const byKey = new Map();
  for (const c of PLACE_CATEGORIES)
    for (const [k, vs] of Object.entries(c.match))
      byKey.set(k, [...new Set([...(byKey.get(k) ?? []), ...vs])]);
  return [...byKey].map(([k, vs]) => `nwr/${k}=${vs.join(',')}`);
}

/** The category and matched OSM tag of a tag set, or null when none applies. */
export function classifyPlace(tags = {}) {
  for (const c of PLACE_CATEGORIES)
    for (const [k, vs] of Object.entries(c.match))
      if (tags[k] && vs.includes(tags[k])) return { category: c.slug, type: `${k}=${tags[k]}` };
  return null;
}

const round6 = (n) => Math.round(n * 1e6) / 1e6;

/** Area-weighted centroid of one ring; the vertex mean when it has no area. */
function ringCentre(ring) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-14) {
    const pts = ring.length > 1 ? ring.slice(0, -1) : ring;
    return {
      lon: pts.reduce((s, p) => s + p[0], 0) / pts.length,
      lat: pts.reduce((s, p) => s + p[1], 0) / pts.length,
      area: 0,
    };
  }
  return { lon: cx / (3 * a), lat: cy / (3 * a), area: Math.abs(a / 2) };
}

/**
 * One point for a GeoJSON geometry: the point itself, or the centroid of the
 * largest outer ring of a (multi)polygon. A park's centroid can fall outside
 * a crescent-shaped park; for "how far is the nearest park" that is close
 * enough, and it is what the brief asks for.
 */
export function geometryCentre(g) {
  if (!g?.coordinates) return null;
  let p = null;
  if (g.type === 'Point') p = { lon: g.coordinates[0], lat: g.coordinates[1] };
  else if (g.type === 'Polygon') p = ringCentre(g.coordinates[0] ?? []);
  else if (g.type === 'MultiPolygon') {
    let best = null;
    for (const poly of g.coordinates) {
      const c = ringCentre(poly[0] ?? []);
      if (!best || c.area > best.area) best = c;
    }
    p = best;
  } else if (g.type === 'LineString') p = ringCentre([...g.coordinates, g.coordinates[0]]);
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return null;
  if (Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null;
  return { lat: round6(p.lat), lon: round6(p.lon) };
}

const OSM_TYPES = { n: 'node', w: 'way', r: 'relation', a: 'area' };

const clean = (v) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, 200) : null;
};

/**
 * One feature of `osmium export -f geojsonseq --add-unique-id=type_id` as the
 * compact record the builder publishes, or null when it is not a place we keep.
 */
export function placeRecord(feature, state) {
  const tags = feature?.properties ?? {};
  const hit = classifyPlace(tags);
  if (!hit) return null;
  const id = String(feature.id ?? tags['@id'] ?? '');
  const m = /^([nwra])(\d+)$/.exec(id);
  if (!m) return null;
  // osmium numbers an area 2 x way id, or 2 x relation id + 1 (type_id gives "a<n>").
  if (m[1] === 'a') {
    const n = BigInt(m[2]);
    m[1] = n % 2n === 0n ? 'w' : 'r';
    m[2] = String(n % 2n === 0n ? n / 2n : (n - 1n) / 2n);
  }
  const at = geometryCentre(feature.geometry);
  if (!at) return null;
  const street = [clean(tags['addr:housenumber']), clean(tags['addr:street'])]
    .filter(Boolean)
    .join(' ');
  const address = {
    line: street || null,
    city: clean(tags['addr:city']),
    postcode: clean(tags['addr:postcode']),
    state: clean(tags['addr:state']),
  };
  const rec = {
    id: `${m[1]}${m[2]}`,
    name: clean(tags.name),
    category: hit.category,
    type: hit.type,
    lat: at.lat,
    lon: at.lon,
    state: String(state).toLowerCase(),
  };
  if (Object.values(address).some(Boolean)) rec.address = address;
  for (const [k, as] of [
    ['brand', 'brand'],
    ['website', 'website'],
    ['opening_hours', 'hours'],
    ['wheelchair', 'wheelchair'],
  ]) {
    const v = clean(tags[k]);
    if (v) rec[as] = v;
  }
  return rec;
}

const slug = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);

/** A published record as a `places` row. */
export function placeItem(rec, { extract = null } = {}) {
  const m = /^([nwra])(\d+)$/.exec(String(rec?.id ?? ''));
  if (!m || !rec.category) return null;
  const osmType = OSM_TYPES[m[1]];
  const label = categoryLabel(rec.category);
  const city = rec.address?.city ?? null;
  const where = [rec.address?.line, city, rec.state?.toUpperCase()].filter(Boolean).join(', ');
  return {
    externalId: `osm-${m[1]}${m[2]}`,
    kind: 'place',
    title: rec.name || label,
    summary: `${rec.name ? `${rec.name}, a` : 'A'} ${label.toLowerCase()} (${rec.type})${where ? ` at ${where}` : ''}. From OpenStreetMap.`,
    url: `https://www.openstreetmap.org/${osmType === 'area' ? 'way' : osmType}/${m[2]}`,
    publishedAt: null,
    timeKnown: false,
    precision: 'day',
    tags: [
      'places',
      `category:${rec.category}`,
      rec.state ? `state:${slug(rec.state)}` : null,
      city ? `city:${slug(city)}` : null,
      rec.name ? null : 'unnamed',
    ].filter(Boolean),
    data: {
      name: rec.name ?? null,
      category: rec.category,
      type: rec.type,
      osmType,
      osmId: Number(m[2]),
      lat: rec.lat,
      lon: rec.lon,
      ...(rec.address ? { address: rec.address } : {}),
      ...(rec.brand ? { brand: rec.brand } : {}),
      ...(rec.website ? { website: rec.website } : {}),
      ...(rec.hours ? { hours: rec.hours } : {}),
      ...(rec.wheelchair ? { wheelchair: rec.wheelchair } : {}),
      state: rec.state ?? null,
      extract,
      licence: OSM_LICENCE,
    },
  };
}

/** A place OpenStreetMap no longer has: kept as a row, out of every count. */
export function removedPlaceItem(id, { extract = null } = {}) {
  const m = /^([nwra])(\d+)$/.exec(String(id ?? ''));
  if (!m) return null;
  return {
    externalId: `osm-${m[1]}${m[2]}`,
    kind: 'place-removed',
    title: `Removed from OpenStreetMap (${m[1]}${m[2]})`,
    summary: `This place is no longer in the OpenStreetMap extract of ${extract ?? 'this week'}.`,
    url: `https://www.openstreetmap.org/${OSM_TYPES[m[1]] === 'area' ? 'way' : OSM_TYPES[m[1]]}/${m[2]}`,
    publishedAt: null,
    timeKnown: false,
    precision: 'day',
    tags: ['places', 'removed'],
    data: {
      osmType: OSM_TYPES[m[1]],
      osmId: Number(m[2]),
      removed: true,
      extract,
      licence: OSM_LICENCE,
    },
  };
}

/** States Geofabrik publishes under north-america/us, by USPS code. */
export const GEOFABRIK_US = {
  al: 'alabama',
  ak: 'alaska',
  az: 'arizona',
  ar: 'arkansas',
  ca: 'california',
  co: 'colorado',
  ct: 'connecticut',
  de: 'delaware',
  dc: 'district-of-columbia',
  fl: 'florida',
  ga: 'georgia',
  hi: 'hawaii',
  id: 'idaho',
  il: 'illinois',
  in: 'indiana',
  ia: 'iowa',
  ks: 'kansas',
  ky: 'kentucky',
  la: 'louisiana',
  me: 'maine',
  md: 'maryland',
  ma: 'massachusetts',
  mi: 'michigan',
  mn: 'minnesota',
  ms: 'mississippi',
  mo: 'missouri',
  mt: 'montana',
  ne: 'nebraska',
  nv: 'nevada',
  nh: 'new-hampshire',
  nj: 'new-jersey',
  nm: 'new-mexico',
  ny: 'new-york',
  nc: 'north-carolina',
  nd: 'north-dakota',
  oh: 'ohio',
  ok: 'oklahoma',
  or: 'oregon',
  pa: 'pennsylvania',
  pr: 'puerto-rico',
  ri: 'rhode-island',
  sc: 'south-carolina',
  sd: 'south-dakota',
  tn: 'tennessee',
  tx: 'texas',
  ut: 'utah',
  vt: 'vermont',
  va: 'virginia',
  wa: 'washington',
  wv: 'west-virginia',
  wi: 'wisconsin',
  wy: 'wyoming',
};

/** The order the builder walks: the brief's metros first, then the rest. */
export const PRIORITY_STATES = [
  'ca',
  'ny',
  'nj',
  'il',
  'tx',
  'ga',
  'dc',
  'md',
  'va',
  'pa',
  'fl',
  'az',
  'ma',
  'mi',
  'wa',
  'mn',
  'co',
];
export const ALL_STATES = [
  ...PRIORITY_STATES,
  ...Object.keys(GEOFABRIK_US).filter((s) => !PRIORITY_STATES.includes(s)),
];
