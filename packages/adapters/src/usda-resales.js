import { decodeEntities, defineAdapter, stripHtml } from '@nichedb/core/adapter';
import {
  fillCoordinates,
  listingTags,
  parseMoney,
  retireListing,
  robotsGate,
  stateCode,
} from './rental-listing.js';

/*
 * Homes, apartment buildings and farms the US Department of Agriculture sells:
 * USDA Rural Development single- and multi-family foreclosures and REO, and
 * Farm Service Agency farm and ranch inventory, all on the one federal site
 * https://properties.sc.egov.usda.gov/resales (a US government work).
 *
 * Each search page lists the states that hold properties, with a count, in its
 * state <select>; posting the search form for a state returns one table of
 * every property there (photo, listing type, street, city, state, county, ZIP,
 * price or bid, beds, baths, square feet; units for multi-family; acres for
 * farms). There are no coordinates, so a new address is geocoded once with the
 * US Census geocoder and carried forward. The inventory is small (tens of
 * properties nationwide), so one source reads all of it a few times a day.
 */

const ORIGIN = 'https://properties.sc.egov.usda.gov';

/** The three searches: form path, the propertyType it posts, and our type. */
export const SEARCHES = [
  { key: 'SFH', propertyType: 'Single Family', type: 'house', agency: 'USDA Rural Development' },
  {
    key: 'MFH',
    propertyType: 'Multi-Family',
    type: 'multi-family',
    agency: 'USDA Rural Development',
  },
  { key: 'FSA', propertyType: 'Farm & Ranch', type: 'farm', agency: 'USDA Farm Service Agency' },
];

const text = (html) => {
  if (html === null || html === undefined) return null;
  const s = stripHtml(decodeEntities(String(html)));
  return s ? s.replace(/\s+/g, ' ').trim() || null : null;
};
const num = (v) => {
  const s = String(v ?? '').replace(/[$,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** The states a search page offers: [{ value: '28', name: 'Mississippi', count: 5 }]. */
export function parseStates(html) {
  const select = html.match(/<select id="stateCode"[\s\S]*?<\/select>/)?.[0] ?? '';
  const out = [];
  for (const m of select.matchAll(/<option value="(\d+)"[^>]*>\s*([^<(]+?)\s*\((\d+)\)\s*</g)) {
    out.push({ value: m[1], name: m[2].trim(), count: Number(m[3]) });
  }
  return out;
}

/** The result table as one object per row keyed by its column headers. */
export function parseTable(html) {
  const table = html.match(/<table id="propertySummariesTable"[\s\S]*?<\/table>/)?.[0];
  if (!table) return null;
  const headers = [...table.matchAll(/<th>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]) ?? '');
  const rows = [];
  for (const tr of table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    if (cells.length !== headers.length) continue;
    const row = {};
    headers.forEach((h, i) => {
      row[h] = cells[i];
    });
    rows.push(row);
  }
  return rows;
}

const ZIP = /^(\d{5})(?:-(\d{4}))?$/;

export function toItem(row, search) {
  const photoCell = row.Photo ?? '';
  const detail = photoCell.match(/href="(\/resales\/public\/[A-Z]+PropertyDetail\?id=(\d+)[^"]*)"/);
  if (!detail) return null;
  const id = detail[2];
  const street = text((row['Street Address'] ?? '').split(/<br\s*\/?>/i)[0]);
  const city = text(row.City)?.replace(/,$/, '') ?? null;
  const state = stateCode(text(row.State));
  const zipRaw = text(row.Zip) ?? '';
  const zm = zipRaw.match(ZIP);
  // USDA pads unknown ZIP+4 with -9999.
  const postalCode = zm ? (zm[2] && zm[2] !== '9999' ? `${zm[1]}-${zm[2]}` : zm[1]) : null;
  if (!street || !city || !state) return null;
  const address = `${street}, ${city}, ${state}${postalCode ? ` ${postalCode}` : ''}`;
  const image = photoCell.match(/<img src="(https:\/\/[^"]+)"/)?.[1] ?? null;
  // Some "photos" are PDFs of the listing sheet, and No_Image.jpg is the
  // placeholder for none; only real images are photos.
  const photo =
    image && /\.(?:jpe?g|png|gif|webp)$/i.test(image) && !/\/No_Image\.[a-z]+$/i.test(image)
      ? image.replace(':443/', '/')
      : null;
  const listingType = text(row['Listing Type']);
  const price = parseMoney(text(row['Price/Bid'] ?? row['Value/Bid']));
  const status = 'Active';
  const url = `${ORIGIN}${decodeEntities(detail[1])}`;
  return {
    externalId: `usda-resales:${search.key}:${id}`,
    kind: 'property-listing',
    title: address,
    summary: `${search.agency} ${listingType ? `${listingType.toLowerCase()} ` : ''}${search.propertyType.toLowerCase()} property for sale in ${text(row.County) ?? city} County, ${state}.`,
    url,
    imageUrl: photo,
    tags: listingTags({
      city,
      state,
      postalCode,
      status,
      propertyType: search.type,
      isRental: false,
      extra: ['usda', 'seller:usda', 'government-sale'],
    }),
    data: {
      provider: 'usda-resales',
      listingId: id,
      address,
      street,
      city,
      state,
      postalCode,
      county: text(row.County),
      latitude: null,
      longitude: null,
      price,
      currency: 'USD',
      isRental: false,
      bedrooms: num(text(row.Beds)),
      bathrooms: num(text(row.Baths)),
      squareFeet: num(text(row['Sq. Ft.'])) || null,
      totalUnits: num(text(row['Total Units'])),
      acres: num(text(row['Total Acres'])),
      propertyType: search.type,
      listingType,
      status,
      photos: photo ? [photo] : [],
      seller: 'USDA',
      sellerProgram: search.agency,
      attribution: { office: search.agency, source: 'properties.sc.egov.usda.gov' },
    },
  };
}

export const usdaResales = defineAdapter({
  name: 'usda-resales',
  title: 'USDA homes and farms for sale',
  collection: 'housing',
  description:
    'Foreclosed and real-estate-owned homes, apartment buildings and farms the US Department of Agriculture sells (Rural Development single- and multi-family housing, Farm Service Agency farms and ranches), read from the federal resales site properties.sc.egov.usda.gov. Price or minimum bid, beds, baths, square feet, units or acres, photo and the official detail page; geocoded once with the US Census geocoder. A property that leaves the site is kept and marked off market.',
  docs: `${ORIGIN}/resales/public/home`,
  kinds: ['property-listing'],
  cadenceMinutes: 720,
  configFields: [],
  defaults: {},
  defaultSources: [
    {
      slug: 'usda-resales',
      name: 'USDA homes and farms for sale',
      description:
        'Every single-family, multi-family and farm property USDA Rural Development and the Farm Service Agency list for sale, nationwide.',
      config: {},
    },
  ],
  turnover: true,
  retire: (item) => retireListing(item),
  async pull({ http, previous, deadline = Infinity, log = () => {} }) {
    const robots = await robotsGate(http, ORIGIN);
    const items = new Map();
    let states = 0;
    for (const search of SEARCHES) {
      const path = `/resales/public/search${search.key}`;
      if (!robots.allows(path)) throw new Error(`robots.txt disallows ${ORIGIN}${path}`);
      const page = await http.text(`${ORIGIN}${path}`, { headers: { accept: 'text/html' } });
      const offered = parseStates(page);
      if (!/id="stateCode"/.test(page)) {
        throw new Error(`${ORIGIN}${path} is not the USDA search page any more`);
      }
      for (const st of offered) {
        if (Date.now() + 30_000 > deadline) {
          throw new Error('deadline reached before every state was read; nothing retired');
        }
        await new Promise((r) => setTimeout(r, Math.max(2_000, robots.delayMs)));
        const body = new URLSearchParams({
          stateCode: st.value,
          propertyType: search.propertyType,
          listingType: 'All Types',
          Search: 'Search',
        });
        const res = await http.request(`${ORIGIN}${path}`, {
          method: 'POST',
          headers: { accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' },
          body: String(body),
          timeoutMs: 30_000,
        });
        if (!res.ok) throw new Error(`${res.status} from ${ORIGIN}${path} for ${st.name}`);
        const rows = parseTable(await res.text());
        if (rows === null) throw new Error(`no result table for ${st.name} (${search.key})`);
        states++;
        for (const row of rows) {
          const item = toItem(row, search);
          if (item) items.set(item.externalId, item);
        }
      }
    }
    const list = [...items.values()];
    const { geocoded, missed } = await fillCoordinates({
      items: list,
      previous,
      http,
      deadline,
      log,
    });
    const located = list.filter((i) => i.data.latitude !== null).length;
    const note = `${list.length} properties from ${states} state searches; ${located} located (${geocoded} geocoded now, ${missed} unmatched)`;
    log(note);
    return { items: list, note, complete: true };
  },
});
