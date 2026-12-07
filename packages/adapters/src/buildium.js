import { decodeEntities, defineAdapter, stripHtml } from '@nichedb/core/adapter';
import {
  fillCoordinates,
  listingTags,
  parseMoney,
  retireListing,
  robotsGate,
  splitUsAddress,
} from './rental-listing.js';

/*
 * Buildium property managers' public rentals pages.
 *
 * A manager on Buildium publishes its vacancies at
 * https://<company>.managebuilding.com/Resident/public/rentals, one page, one
 * card per unit with the facts in data attributes (bedrooms, bathrooms, rent,
 * square feet, type, "City,ST|ZIP") and the street, description, first photo
 * and availability in the card. The company name is the alt text of the page's
 * own logo. There are no coordinates, so a new address is geocoded once with
 * the keyless US Census geocoder and the result carried forward from the row
 * already stored. managebuilding.com serves no robots.txt (404), which allows
 * these paths; the gate still checks every run.
 */

const CARD =
  /<a class="featured-listing[^"]*" href="(\/Resident\/public\/rentals\/(\d+))"([\s\S]*?)<\/a>/g;

const text = (html) => {
  if (html === null || html === undefined) return null;
  const s = stripHtml(decodeEntities(String(html)));
  return s ? s.replace(/\s+/g, ' ').trim() || null : null;
};
const attr = (s, name) => {
  const m = s.match(new RegExp(`data-${name}="([^"]*)"`));
  return m ? decodeEntities(m[1]) : null;
};
const grab = (s, re) => {
  const m = s.match(re);
  return m ? m[1] : null;
};
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function parseSubdomain(value) {
  const s = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\.managebuilding\.com.*$/, '');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(s)) {
    throw new Error('buildium needs the company subdomain, as in <company>.managebuilding.com');
  }
  return s;
}

/** Buildium's unit types, as the property types a reader filters on. */
const TYPES = {
  multifamily: 'apartment',
  apartment: 'apartment',
  singlefamily: 'house',
  singlefamilyhome: 'house',
  condo: 'condo',
  townhome: 'townhouse',
  townhouse: 'townhouse',
  commercial: 'commercial',
  office: 'commercial',
  retail: 'commercial',
  industrial: 'commercial',
};
export const propertyType = (v) =>
  TYPES[
    String(v ?? '')
      .toLowerCase()
      .replace(/[^a-z]/g, '')
  ] ?? null;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/**
 * "available April 23" -> the next April 23 on or after `now` (Buildium omits
 * the year, and a vacancy page only advertises upcoming or current dates);
 * "available now" -> null with availableNow.
 */
export function availability(v, now = new Date()) {
  const s = String(v ?? '').toLowerCase();
  if (/\bnow\b/.test(s)) return { availableNow: true, availableDate: null };
  const m = s.match(
    /(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:,?\s*(\d{4}))?/,
  );
  if (!m) return { availableNow: false, availableDate: null };
  const mo = MONTHS.indexOf(m[1]);
  const d = Number(m[2]);
  let y = m[3] ? Number(m[3]) : now.getUTCFullYear();
  if (!m[3]) {
    const candidate = Date.UTC(y, mo, d);
    // More than two months in the past means next year's date.
    if (candidate < now.getTime() - 60 * 86_400_000) y++;
  }
  const iso = `${y}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { availableNow: false, availableDate: iso };
}

export function companyName(html) {
  return text(grab(html, /<img class="header__branding-logo[^"]*"[^>]*alt="([^"]*)"/));
}

export function parsePage(html, { subdomain, company, now = new Date() }) {
  const items = [];
  let cards = 0;
  for (const m of html.matchAll(CARD)) {
    cards++;
    const item = toItem(m, { subdomain, company, now });
    if (item) items.push(item);
  }
  return {
    items,
    cards,
    empty: cards === 0 && /no available rentals/i.test(html),
  };
}

export function toItem(match, { subdomain, company, now = new Date() }) {
  const [, path, id, body] = match;
  const origin = `https://${subdomain}.managebuilding.com`;
  const street = text(grab(body, /<h3 class="featured-listing__title">([\s\S]*?)<\/h3>/));
  const cityLine = text(grab(body, /<p class="featured-listing__address">([\s\S]*?)<\/p>/));
  if (!street || !cityLine) return null;
  const address = `${street}, ${cityLine}`;
  const parts = splitUsAddress(address);
  const [cityState, zipAttr] = String(attr(body, 'location') ?? '').split('|');
  const city = parts.city ?? (cityState?.split(',')[0]?.trim() || null);
  const state = parts.state ?? (cityState?.split(',')[1]?.trim() || null);
  const postalCode = parts.postalCode ?? (zipAttr?.trim() || null);
  const image = grab(body, /<img src="([^"]+)" class="featured-listing__image"/);
  const photo = image ? new URL(decodeEntities(image), origin).toString() : null;
  const type = propertyType(attr(body, 'type'));
  const sqft = num(attr(body, 'square-feet'));
  const when = availability(
    text(grab(body, /featured-listing__availability[^>]*>([\s\S]*?)<\/p>/)),
    now,
  );
  const status = 'Active';
  const office = company || `${subdomain}.managebuilding.com`;
  const description = text(
    grab(body, /<p class="featured-listing__description[^"]*">([\s\S]*?)<div/),
  );

  return {
    externalId: `buildium:${subdomain}:${id}`,
    kind: 'property-listing',
    title: address,
    summary: description,
    url: `${origin}${path}`,
    imageUrl: photo,
    tags: listingTags({
      city,
      state,
      postalCode,
      status,
      propertyType: type,
      isRental: true,
      extra: ['buildium'],
    }),
    data: {
      provider: 'buildium',
      listingId: id,
      address,
      street,
      city,
      state,
      postalCode,
      latitude: null,
      longitude: null,
      price: parseMoney(attr(body, 'rent')),
      currency: 'USD',
      isRental: true,
      bedrooms: num(attr(body, 'bedrooms')),
      bathrooms: num(attr(body, 'bathrooms')),
      // Buildium writes 0 for "not given".
      squareFeet: sqft && sqft > 0 ? sqft : null,
      lotSizeSquareFeet: null,
      yearBuilt: null,
      propertyType: type,
      unitType: attr(body, 'type'),
      status,
      ...when,
      photos: photo ? [photo] : [],
      attribution: { office, source: `${subdomain}.managebuilding.com` },
    },
  };
}

const co = (subdomain, metro) => ({ subdomain, metro });
/* Managers with vacancies on their Buildium page on 2026-12-07. */
export const COMPANIES = [
  co('solpropertymanagement', 'Santa Cruz'),
  co('propertymanagementinvestment', 'Los Angeles'),
  co('landlordpropmgmt', 'Los Angeles'),
  co('totalpm', 'Bakersfield'),
  co('newventurerealtyllc', 'Chicago'),
  co('srmpropertymgmt', 'New York'),
  co('zivkovicassociatesrealestateservicesllc', 'Fort Myers'),
  co('propertymanagement-office', 'Macon and Gallipolis'),
  co('cypressrentalmanagement', 'Shreveport'),
  co('allpropertymanagement', 'Martinsville, Indiana'),
  co('propforward', 'Ohio'),
];

export const buildium = defineAdapter({
  name: 'buildium',
  title: 'Buildium property manager vacancies',
  collection: 'housing',
  description:
    "Rental vacancies a property manager publishes on its public Buildium rentals page (<company>.managebuilding.com/Resident/public/rentals): monthly rent, beds, baths, square feet, unit type, availability, photo and the manager's own listing link, geocoded once with the US Census geocoder. A vacancy that leaves the page is kept and marked off market.",
  docs: 'https://solpropertymanagement.managebuilding.com/Resident/public/rentals',
  kinds: ['property-listing'],
  cadenceMinutes: 360,
  configFields: [
    {
      key: 'subdomain',
      label: 'Company subdomain',
      type: 'text',
      required: true,
      placeholder: 'solpropertymanagement',
      help: 'The <company> in <company>.managebuilding.com.',
    },
  ],
  defaults: {},
  defaultSources: COMPANIES.map((c) => ({
    slug: `buildium-${c.subdomain}`,
    name: `${c.subdomain}.managebuilding.com rentals (Buildium)`,
    description: `Rental vacancies published by the property manager at ${c.subdomain}.managebuilding.com (${c.metro}).`,
    config: { subdomain: c.subdomain },
  })),
  turnover: true,
  retire: (item) => retireListing(item),
  async pull({ config, http, previous, deadline = Infinity, log = () => {} }) {
    const subdomain = parseSubdomain(config.subdomain);
    const origin = `https://${subdomain}.managebuilding.com`;
    const path = '/Resident/public/rentals';
    const robots = await robotsGate(http, origin);
    if (!robots.allows(path)) throw new Error(`robots.txt disallows ${origin}${path}`);
    const html = await http.text(`${origin}${path}`, {
      headers: { accept: 'text/html' },
      timeoutMs: 30_000,
    });
    const company = companyName(html);
    const page = parsePage(html, { subdomain, company });
    if (page.cards === 0 && !page.empty) {
      throw new Error(`${origin}${path} is not a Buildium rentals page any more`);
    }

    const { geocoded, missed } = await fillCoordinates({
      items: page.items,
      previous,
      http,
      deadline,
      log,
    });
    const located = page.items.filter((i) => i.data.latitude !== null).length;
    const note = `${page.items.length} vacancies${company ? ` from ${company}` : ''}; ${located} located (${geocoded} geocoded now, ${missed} unmatched)`;
    log(note);
    return { items: page.items, note, complete: true };
  },
});
