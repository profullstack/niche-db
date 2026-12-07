import { decodeEntities, defineAdapter, stripHtml } from '@nichedb/core/adapter';
import {
  coordinates,
  fillCoordinates,
  listingTags,
  parseMoney,
  propertyTypeFromText,
  retireListing,
  robotsGate,
  splitUsAddress,
} from './rental-listing.js';

/*
 * AppFolio property managers' public vacancy pages.
 *
 * Every manager on AppFolio gets https://<company>.appfolio.com/listings, a page
 * built to be shared and syndicated: one card per vacancy (rent, square feet,
 * bed/bath, available date, title, address, description, first photo) and,
 * for the map, a JSON array of markers with each vacancy's latitude and
 * longitude keyed by the same detail-page link. Later pages are
 * /listings/listings?page=N.
 *
 * Their robots.txt allows exactly `/listings$` and `/listings/listings`, asks
 * for a 10 second Crawl-delay and disallows everything else, including the
 * /listings/detail/<uuid> pages. So the adapter reads only the index pages,
 * spaced by the Crawl-delay, and links to the detail page (the reader's
 * Contact button) without ever fetching it.
 */

const PAGE_CAP = 20;
const CARD = /<div class="listing-item result js-listing-item"[^>]*>/g;

const text = (html) => {
  if (html === null || html === undefined) return null;
  const s = stripHtml(decodeEntities(String(html).replace(/<br\s*\/?>/gi, '\n')));
  return s ? s.replace(/[ \t]+\n/g, '\n').trim() || null : null;
};
const grab = (html, re) => {
  const m = html.match(re);
  return m ? m[1] : null;
};
const numberOrNull = (v) => {
  if (v === null || v === undefined) return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

export function parseSubdomain(value) {
  const s = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\.appfolio\.com.*$/, '');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(s)) {
    throw new Error('appfolio needs the company subdomain, as in <company>.appfolio.com');
  }
  return s;
}

/** The map's marker array: detail path -> { latitude, longitude, photo }. */
export function parseMarkers(html) {
  const out = new Map();
  const at = html.indexOf('markers:');
  if (at < 0) return out;
  const start = html.indexOf('[', at);
  if (start < 0) return out;
  // Walk to the matching bracket; addresses and photo URLs never hold one
  // unescaped inside a JSON string, but count only outside strings anyway.
  let depth = 0;
  let inString = false;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return out;
  let markers;
  try {
    markers = JSON.parse(html.slice(start, end + 1));
  } catch {
    return out;
  }
  for (const m of Array.isArray(markers) ? markers : []) {
    if (typeof m?.detail_page_url !== 'string') continue;
    out.set(m.detail_page_url, {
      ...coordinates(m.latitude, m.longitude),
      photo: typeof m.default_photo_url === 'string' ? m.default_photo_url : null,
    });
  }
  return out;
}

/** Facts from the quick-facts box: { RENT: '$1,850', 'Square Feet': '985', ... }. */
function facts(card) {
  const out = {};
  for (const m of card.matchAll(
    /<dt class="detail-box__label">([^<]*)<\/dt>\s*<dd class="detail-box__value[^"]*">([\s\S]*?)<\/dd>/g,
  )) {
    out[text(m[1])?.toLowerCase() ?? ''] = text(m[2]);
  }
  return out;
}

const labelled = (card, label) =>
  text(
    grab(
      card,
      new RegExp(
        `<span style="font-weight:bold">${label}:<\\/span>([\\s\\S]*?)(?:<br>|<\\/span>|<\\/p>)`,
      ),
    ),
  );

/** "1/4/27" -> "2027-01-04"; "NOW" -> null (available now is a flag, not a date). */
export function availableDate(v) {
  const m = String(v ?? '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const mo = Number(m[1]);
  const d = Number(m[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Split a page into vacancy cards and turn each into an item. */
export function parsePage(html, { subdomain, company }) {
  const markers = parseMarkers(html);
  const starts = [...html.matchAll(CARD)].map((m) => m.index);
  const items = [];
  for (let i = 0; i < starts.length; i++) {
    const card = html.slice(starts[i], starts[i + 1] ?? html.length);
    const item = toItem(card, { subdomain, company, markers });
    if (item) items.push(item);
  }
  return {
    items,
    cards: starts.length,
    next: grab(html, /<a rel="next" class="page-link" href="([^"]+)"/),
  };
}

export function toItem(card, { subdomain, company, markers = new Map() }) {
  const detail = grab(card, /href="(\/listings\/detail\/([0-9a-f-]{36}))"/i);
  const uid = detail?.split('/').pop();
  if (!uid) return null;
  const f = facts(card);
  const addressLine = text(
    grab(card, /<span class="u-pad-rm js-listing-address">([\s\S]*?)<\/span>/),
  )?.replace(/\s+,/g, ',');
  if (!addressLine) return null;
  const { street, city, state, postalCode } = splitUsAddress(addressLine);
  const title = text(
    grab(card, /<h2 class="listing-item__title js-listing-title">\s*<a[^>]*>([\s\S]*?)<\/a>/),
  );
  const description = text(grab(card, /<p class="[^"]*js-listing-description">([\s\S]*?)<\/p>/));
  const bedBath = f['bed / bath'] ?? '';
  const bedrooms = /studio/i.test(bedBath) ? 0 : numberOrNull(grab(bedBath, /([\d.]+)\s*bd/i));
  const bathrooms = numberOrNull(grab(bedBath, /([\d.]+)\s*ba/i));
  const available = f.available ?? null;
  const marker = markers.get(detail) ?? { latitude: null, longitude: null, photo: null };
  const image = grab(card, /data-original="(https:\/\/[^"]+)"/);
  // The map's large and the card's medium rendition are one photo.
  const photoKey = (u) => u.replace(/\/(?:small|medium|large)\.[a-z]+$/i, '');
  const photos = [];
  for (const u of [marker.photo, image]) {
    // A vacancy without photos gets AppFolio's "no photo" placeholder image.
    if (/\/no_photo[^/]*$/i.test(u ?? '')) continue;
    if (/^https:\/\//.test(u ?? '') && !photos.some((p) => photoKey(p) === photoKey(u)))
      photos.push(u);
  }
  const propertyType = propertyTypeFromText(title, description?.slice(0, 300));
  const office = company || `${subdomain}.appfolio.com`;
  const status = 'Active';
  const date = availableDate(available);

  return {
    externalId: `appfolio:${subdomain}:${uid}`,
    kind: 'property-listing',
    title: addressLine,
    summary: [title, description].filter(Boolean).join('\n\n') || null,
    url: `https://${subdomain}.appfolio.com${detail}`,
    imageUrl: photos[0] ?? null,
    tags: listingTags({
      city,
      state,
      postalCode,
      status,
      propertyType,
      isRental: true,
      extra: ['appfolio'],
    }),
    data: {
      provider: 'appfolio',
      listingId: uid,
      headline: title,
      address: addressLine,
      street,
      city,
      state,
      postalCode,
      latitude: marker.latitude,
      longitude: marker.longitude,
      price: parseMoney(f.rent),
      currency: 'USD',
      isRental: true,
      bedrooms,
      bathrooms,
      squareFeet: numberOrNull(f['square feet']),
      lotSizeSquareFeet: null,
      yearBuilt: null,
      propertyType,
      status,
      availableNow: /^now$/i.test(String(available ?? '').trim()),
      availableDate: date,
      photos,
      amenities: labelled(card, 'Amenities'),
      utilitiesIncluded: labelled(card, 'Utilities Included'),
      appliances: labelled(card, 'Appliances'),
      petPolicy: labelled(card, 'Pet Policy'),
      applyUrl: `https://${subdomain}.appfolio.com/listings/rental_applications/new?listable_uid=${uid}&source=Website`,
      attribution: { office, source: `${subdomain}.appfolio.com` },
    },
  };
}

/** One AppFolio company to seed: subdomain and the name it trades under, if known. */
const co = (subdomain, metro, name = null) => ({ subdomain, metro, name });

/*
 * Companies with a live vacancy page on 2026-12-07, picked so the twenty
 * largest US metros get rentals first (several national managers add scattered
 * coverage everywhere). Names are given only where the page or its listings
 * say it; otherwise the attribution is the hosted page itself.
 */
export const COMPANIES = [
  // New York (NYC, northern New Jersey)
  co('abjproperties', 'New York'),
  co('tulirealty', 'New York'),
  // Los Angeles / Orange County and Riverside-San Bernardino
  co('utopiamanagement', 'Los Angeles', 'Utopia Management'),
  co('fairgrove', 'Los Angeles'),
  co('lrsrm', 'Los Angeles'),
  co('nationwide', 'Los Angeles'),
  co('amanica', 'Riverside-San Bernardino'),
  co('riversidepropmgmt', 'Riverside-San Bernardino'),
  co('heymingandjohnson', 'Riverside-San Bernardino'),
  co('laverne', 'Riverside-San Bernardino'),
  co('firstrate', 'Riverside-San Bernardino'),
  // Chicago
  co('becovic', 'Chicago'),
  co('danielmanagementgroup', 'Chicago'),
  co('sixzerosixrealty', 'Chicago'),
  co('dimensions', 'Chicago'),
  co('tmgmgmt', 'Chicago'),
  co('highlandrealestatepartners', 'Chicago'),
  // Dallas-Fort Worth and Houston
  co('bridgetower', 'Dallas-Fort Worth'),
  co('c21jfpm', 'Dallas-Fort Worth'),
  co('greenrealestategroup', 'Dallas-Fort Worth'),
  co('cbapex', 'Dallas-Fort Worth'),
  co('rdecapitalgroup', 'Dallas-Fort Worth'),
  co('fowlerpropertymgmt', 'Dallas-Fort Worth'),
  co('leap', 'Houston'),
  co('proservicepm', 'Houston'),
  co('tomspm', 'Houston'),
  co('mardia', 'Houston'),
  co('rpmtx016', 'Houston'),
  // Atlanta
  co('atlanta1', 'Atlanta'),
  co('brickstonemanagement', 'Atlanta'),
  // Washington DC
  co('baymanagementgrouplaurel', 'Washington'),
  co('streamlinemgmt2', 'Washington'),
  co('nestdc', 'Washington'),
  co('chamberstheory', 'Washington'),
  co('wilkinsonpm', 'Washington'),
  co('goldberg', 'Washington'),
  co('thosdwalsh', 'Washington'),
  co('ejfrealestateservices', 'Washington'),
  // Philadelphia
  co('tcsmgt', 'Philadelphia'),
  // Miami / Fort Lauderdale
  co('cruiseproperty', 'Miami'),
  co('infinityllc', 'Miami'),
  co('nadlanmgmt', 'Miami'),
  // Phoenix
  co('chamberlin', 'Phoenix'),
  co('sundial', 'Phoenix'),
  co('diamondassetmanagement', 'Phoenix'),
  co('phoenixpm', 'Phoenix'),
  co('realty480pm', 'Phoenix'),
  co('egrealestate', 'Phoenix'),
  // Boston
  co('smginc', 'Boston'),
  // San Francisco-Oakland and San Jose
  co('orvick', 'San Francisco-Oakland'),
  co('affordablepm', 'San Francisco-Oakland'),
  co('cornerstone', 'San Francisco-Oakland'),
  co('altosrealty', 'San Francisco-Oakland'),
  co('goldenstate', 'San Francisco-Oakland'),
  // Santa Cruz (Felton and the San Lorenzo Valley)
  co('baileypm', 'Santa Cruz'),
  co('kendallpotter', 'Santa Cruz'),
  co('blueskysantacruz', 'Santa Cruz'),
  // Detroit
  co('glrprop', 'Detroit'),
  co('curator', 'Detroit'),
  // Seattle
  co('olympicmanagement', 'Seattle'),
  co('pacificcrest', 'Seattle'),
  co('rpa', 'Seattle'),
  co('haven', 'Seattle'),
  co('brinkpm', 'Seattle'),
  co('pilotnw', 'Seattle'),
  // Minneapolis-St Paul
  co('athomeapartments', 'Minneapolis-St Paul'),
  co('gcremn', 'Minneapolis-St Paul'),
  co('bbhmanagement', 'Minneapolis-St Paul'),
  co('dmcompanies', 'Minneapolis-St Paul'),
  co('level10', 'Minneapolis-St Paul'),
  co('witsmanagement', 'Minneapolis-St Paul'),
  // Tampa and Orlando
  co('atriummanagement', 'Tampa'),
  co('rpmfl017', 'Tampa'),
  co('rpmrealty', 'Tampa'),
  co('innovativerealty', 'Orlando'),
  co('infinity', 'Orlando'),
  // San Diego
  co('ccpmgmt', 'San Diego'),
  co('bestproperty', 'San Diego'),
  // Denver
  co('pmiaspire', 'Denver'),
  co('keyrenter016', 'Denver'),
  co('skylinepm', 'Denver'),
  co('altospm', 'Denver'),
  co('metrex', 'Denver'),
  co('dormanrealestate', 'Denver'),
  // National managers with homes in many of these metros
  co('evernest', 'National', 'Evernest'),
  co('nomadlabs', 'National'),
  co('alexanderforrest', 'National'),
  co('rentalpm', 'National'),
  co('northpointam', 'National'),
  co('renosy', 'National'),
  co('auben', 'National'),
];

export const appfolio = defineAdapter({
  name: 'appfolio',
  title: 'AppFolio property manager vacancies',
  collection: 'housing',
  description:
    "Rental vacancies a property manager publishes on its public AppFolio listings page (<company>.appfolio.com/listings): monthly rent, beds, baths, square feet, available date, photo, map coordinates and the manager's own listing link. Only the index pages robots.txt allows are read, at its Crawl-delay; a vacancy that leaves the page is kept and marked off market.",
  docs: 'https://utopiamanagement.appfolio.com/listings',
  kinds: ['property-listing'],
  cadenceMinutes: 360,
  configFields: [
    {
      key: 'subdomain',
      label: 'Company subdomain',
      type: 'text',
      required: true,
      placeholder: 'utopiamanagement',
      help: 'The <company> in <company>.appfolio.com/listings.',
    },
    {
      key: 'name',
      label: 'Company name',
      type: 'text',
      help: 'Shown as "Listed by". Leave empty to credit the hosted page.',
    },
  ],
  defaults: {},
  defaultSources: COMPANIES.map((c) => ({
    slug: `appfolio-${c.subdomain}`,
    name: `${c.name ?? `${c.subdomain}.appfolio.com`} rentals (AppFolio)`,
    description: `Rental vacancies published by ${c.name ?? `the property manager at ${c.subdomain}.appfolio.com`}${c.metro === 'National' ? ', across many US metros' : ` (${c.metro} and nearby)`}.`,
    config: { subdomain: c.subdomain, ...(c.name ? { name: c.name } : {}) },
  })),
  turnover: true,
  retire: (item) => retireListing(item),
  async pull({ config, http, previous, deadline = Infinity, log = () => {} }) {
    const subdomain = parseSubdomain(config.subdomain);
    const company = typeof config.name === 'string' ? config.name.trim() : '';
    const origin = `https://${subdomain}.appfolio.com`;
    const robots = await robotsGate(http, origin);
    const spacing = Math.max(10_000, robots.delayMs);
    const items = new Map();
    let path = '/listings';
    let pages = 0;
    let complete = false;
    let last = 0;
    while (path && pages < PAGE_CAP) {
      if (!robots.allows(path)) throw new Error(`robots.txt disallows ${origin}${path}`);
      if (pages > 0) {
        const wait = last + spacing - Date.now();
        if (Date.now() + Math.max(0, wait) + 15_000 > deadline) break;
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
      last = Date.now();
      const res = await http.request(`${origin}${path}`, {
        headers: { accept: 'text/html' },
        timeoutMs: 30_000,
      });
      // A company that left AppFolio redirects the page to its own site.
      if (res.redirected && !new URL(res.url).hostname.endsWith('.appfolio.com')) {
        throw new Error(`${origin}/listings now redirects to ${new URL(res.url).hostname}`);
      }
      if (!res.ok) throw new Error(`${res.status} from ${origin}${path}`);
      const html = await res.text();
      pages++;
      const page = parsePage(html, { subdomain, company });
      if (page.cards === 0 && !html.includes('listings__no-vacancies')) {
        throw new Error(`${origin}${path} is not an AppFolio listings page any more`);
      }
      for (const it of page.items) items.set(it.externalId, it);
      if (!page.next || page.cards === 0) {
        complete = true;
        break;
      }
      const next = new URL(page.next, origin);
      if (next.origin !== origin) break;
      path = `${next.pathname}${next.search}`;
    }
    const list = [...items.values()];
    // The map normally places every card; the odd one it leaves out is geocoded.
    const { geocoded } = await fillCoordinates({ items: list, previous, http, deadline, log });
    const located = list.filter((i) => i.data.latitude !== null).length;
    const note = `${list.length} vacancies on ${pages} page(s), ${located} with coordinates (${geocoded} geocoded)${complete ? '' : '; page cap or deadline reached, nothing retired'}`;
    log(note);
    return { items: list, note, complete };
  },
});
