import { decodeEntities, defineAdapter } from '@nichedb/core/adapter';
import {
  coordinates,
  listingTags,
  parseMoney,
  retireListing,
  robotsGate,
} from './rental-listing.js';

/*
 * Homes the Detroit Land Bank Authority sells, from its own property search at
 * https://buildingdetroit.org/properties. The DLBA is the public authority that
 * holds and sells Detroit's tax-foreclosed and vacant houses: renovated
 * "Rehabbed & Ready" homes at a list price, "Own It Now" homes at a fixed
 * price, and online auctions with a minimum bid.
 *
 * The page renders its listings from a JSON object it embeds
 * (`listingsdata = {"pagination": ..., "listings": [...]}`), fifteen to a
 * page, each with price, beds, baths, area, neighbourhood, coordinates and a
 * photo; later pages are ?page=N. robots.txt is empty and allows the page.
 */

const ORIGIN = 'https://buildingdetroit.org';
const PAGE_CAP = 20;

/** The embedded listings object, or null when the page has none. */
export function parseListingsData(html) {
  const m = html.match(/listingsdata\s*=\s*/);
  if (!m) return null;
  try {
    const [value] = rawDecode(html, m.index + m[0].length);
    return value;
  } catch {
    return null;
  }
}

/* JSON.parse of the one value starting at `at`, ignoring whatever follows. */
function rawDecode(s, at) {
  let depth = 0;
  let inString = false;
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') depth++;
    else if ((c === '}' || c === ']') && --depth === 0) return [JSON.parse(s.slice(at, i + 1))];
  }
  throw new Error('unterminated JSON');
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const clean = (v) => {
  const s = decodeEntities(String(v ?? ''))
    .replace(/\r\n?/g, '\n')
    .trim();
  return s || null;
};

export function toItem(row) {
  const id = row?.property_id;
  const street = clean(row?.property_name);
  if (!id || !street) return null;
  const city = clean(row.city) ?? 'Detroit';
  const state = clean(row.state) ?? 'MI';
  const postalCode = clean(row.zipcode);
  const address = `${street}, ${city}, ${state}${postalCode ? ` ${postalCode}` : ''}`;
  const program = clean(row.name) ?? clean(row.category_type);
  const isAuction = /auction/i.test(row.category_type ?? '') || /auction/i.test(program ?? '');
  const underContract = /under contract/i.test(row.marketable_feature ?? '');
  const status = underContract ? 'Under contract' : 'Active';
  const price = parseMoney(row.new_price) ?? parseMoney(row.price);
  const photo = /^https:\/\//.test(row.file_path ?? '') ? row.file_path : null;
  const slug = clean(row.property_identifier);
  return {
    externalId: `detroit-land-bank:${id}`,
    kind: 'property-listing',
    title: address,
    summary: clean(row.short_description),
    url: slug ? `${ORIGIN}/properties/${encodeURIComponent(slug)}` : `${ORIGIN}/properties`,
    imageUrl: photo,
    tags: listingTags({
      city,
      state,
      postalCode,
      status,
      propertyType: 'house',
      isRental: false,
      extra: ['detroit-land-bank', 'seller:detroit-land-bank', 'government-sale'],
    }),
    data: {
      provider: 'detroit-land-bank',
      listingId: String(id),
      address,
      street,
      city,
      state,
      postalCode,
      neighbourhood: clean(row.neighbourhood),
      councilDistrict: clean(row.district),
      ...coordinates(row.latitude, row.longitude),
      price,
      currency: 'USD',
      isRental: false,
      minimumOffer: parseMoney(row.minimum_offer),
      bedrooms: num(row.bedrooms),
      bathrooms: num(row.bathrooms),
      squareFeet: num(row.area) || null,
      propertyType: 'house',
      saleProgram: program,
      isAuction,
      auctionStart: isAuction ? clean(row.auction_start_time) : null,
      auctionEnd: isAuction ? clean(row.auction_closing_time) : null,
      offerDeadline: clean(row.offer_deadline),
      status,
      photos: photo ? [photo] : [],
      seller: 'Detroit Land Bank Authority',
      attribution: { office: 'Detroit Land Bank Authority', source: 'buildingdetroit.org' },
    },
  };
}

export const detroitLandBank = defineAdapter({
  name: 'detroit-land-bank',
  title: 'Detroit Land Bank homes for sale',
  collection: 'housing',
  description:
    "Houses the Detroit Land Bank Authority (the city's public land bank) sells: renovated Rehabbed & Ready homes, Own It Now homes and online auctions, with price or minimum bid, beds, baths, area, neighbourhood, coordinates, photo and the official listing page, read from buildingdetroit.org/properties. A home that leaves the site is kept and marked off market.",
  docs: `${ORIGIN}/properties`,
  kinds: ['property-listing'],
  cadenceMinutes: 360,
  configFields: [],
  defaults: {},
  defaultSources: [
    {
      slug: 'detroit-land-bank',
      name: 'Detroit Land Bank Authority homes for sale',
      description:
        'Every home the Detroit Land Bank Authority lists for sale: Rehabbed & Ready, Own It Now and auctions.',
      config: {},
    },
  ],
  turnover: true,
  retire: (item) => retireListing(item),
  async pull({ http, deadline = Infinity, log = () => {} }) {
    const robots = await robotsGate(http, ORIGIN);
    const items = new Map();
    let page = 1;
    let last = 1;
    let complete = false;
    while (page <= Math.min(last, PAGE_CAP)) {
      const path = page === 1 ? '/properties' : `/properties?page=${page}`;
      if (!robots.allows(path)) throw new Error(`robots.txt disallows ${ORIGIN}${path}`);
      if (page > 1) {
        if (Date.now() + 20_000 > deadline) break;
        await new Promise((r) => setTimeout(r, Math.max(5_000, robots.delayMs)));
      }
      const html = await http.text(`${ORIGIN}${path}`, {
        headers: { accept: 'text/html' },
        timeoutMs: 30_000,
      });
      const data = parseListingsData(html);
      if (!data || !Array.isArray(data.listings)) {
        throw new Error(`${ORIGIN}${path} no longer embeds its listings`);
      }
      last = Number(data.pagination?.last_page) || page;
      for (const row of data.listings) {
        const item = toItem(row);
        if (item) items.set(item.externalId, item);
      }
      if (page >= last) complete = true;
      page++;
    }
    const list = [...items.values()];
    const note = `${list.length} homes on ${page - 1} page(s)${complete ? '' : '; stopped early, nothing retired'}`;
    log(note);
    return { items: list, note, complete };
  },
});
