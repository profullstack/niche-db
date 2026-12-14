import { createHash } from 'node:crypto';
import { defineAdapter, looseDate, stripHtml } from '@nichedb/core/adapter';
import { listingTags, retireListing, robotsGate } from './rental-listing.js';

// These are the saved search's values, including Ruuster's misleadingly named
// lotSizeAcresMin: the search accepts square feet, while records return acres.
const sanJoseParams = new URLSearchParams({
  address: JSON.stringify({
    value: 'ChIJ9T_5iuTKj4ARe3GfygqMnbk',
    label: 'San Jose, CA',
    data: [
      { offset: 0, value: 'San Jose' },
      { offset: 10, value: 'CA' },
    ],
    source: 'googleAutocomplete',
  }),
  priceMin: '0',
  priceMax: '0',
  type: 'house',
  bedroomsMin: '2',
  bathroomsMin: '1',
  squareMin: '750',
  lotSizeAcresMin: '4500',
  yearBuiltMin: '2000',
});
sanJoseParams.append('status', 'Active');
sanJoseParams.append('status', 'ComingSoon');
export const SAN_JOSE_SEARCH = `https://realestateexperts.ruuster.com/agent/talar-davoudi/listings?${sanJoseParams}`;

/*
 * Metro searches on the same brokerage page. `isRental=true` is the page's
 * own switch for lease listings (`type=ResidentialLease` is ignored by the
 * API); without it the search returns homes for sale. The address values are
 * what the page's autocomplete returns: a Google place for a city, Ruuster's
 * own id for a county. The brokerage's MLS feeds cover California only
 * (MLSListings, CRMLS and their partners), so Boston, Phoenix and the rest
 * return nothing here and come from property managers' pages instead.
 */
const city = (label, value) => ({
  value,
  label,
  data: [
    { offset: 0, value: label.split(',')[0] },
    { offset: label.indexOf(',') + 2, value: label.slice(-2) },
  ],
  source: 'googleAutocomplete',
});
const county = (label, value) => ({ label, value, source: 'county', data: { state: 'CA' } });

export function metroSearch(place, { rental }) {
  const params = new URLSearchParams({ address: JSON.stringify(place) });
  params.append('status', 'Active');
  if (rental) params.append('isRental', 'true');
  return `https://realestateexperts.ruuster.com/agent/talar-davoudi/listings?${params}`;
}

const PLACES = {
  'santa-clara-county': county('Santa Clara, CA', 'd2cc1565-a53e-4c54-ae55-919021ce44c5'),
  'san-mateo-county': county('San Mateo, CA', '60221dac-7b4d-464f-b1c7-0c475933ada4'),
  'alameda-county': county('Alameda, CA', '1da3aa1e-91b0-48a6-b0b5-2f091ef1e332'),
  'san-francisco': county('San Francisco, CA', '6594cd2a-a285-4981-8485-29362d91321f'),
  'contra-costa-county': county('Contra Costa, CA', 'b4ca7fa7-0b92-4054-9351-09a4394b8747'),
  'marin-county': county('Marin, CA', 'a755eff2-a6f2-4981-96ab-5165d85899a5'),
  'sonoma-county': county('Sonoma, CA', '22f32881-0442-4b81-9449-adbb8b4dddcb'),
  'napa-county': county('Napa, CA', '87a5f0ef-e7c8-45ac-8df7-8298b36ad584'),
  'solano-county': county('Solano, CA', 'd8a6d1b6-68ce-45d2-bf5e-f254d78db2b7'),
  'santa-cruz-county': county('Santa Cruz, CA', '800e4b72-53d8-49df-811a-f6b6eaf53224'),
  'monterey-county': county('Monterey, CA', 'e908b74e-2c8d-45e8-9011-fa6d2f90a329'),
  'sacramento-county': county('Sacramento, CA', 'd468f392-60d2-4536-8e2d-c83e8c26a605'),
  'orange-county': county('Orange, CA', '5c61d3fe-275c-4032-b606-3684557241f2'),
  'san-diego-county': county('San Diego, CA', 'dcaf5790-c34a-46d0-a805-b908581ba09a'),
  'riverside-county': county('Riverside, CA', 'd9413eee-56f8-4d6f-9417-7615a58e8d2f'),
  'san-bernardino-county': county('San Bernardino, CA', 'eea625c2-62c5-46ed-8cb7-7a92333bee0a'),
  'los-angeles': city('Los Angeles, CA', 'ChIJE9on3F3HwoAR9AhGJW_fL-I'),
  'san-diego': city('San Diego, CA', 'ChIJSx6SrQ9T2YARed8V_f0hOg0'),
  oakland: city('Oakland, CA', 'ChIJA-2qKIt9hYARZ5N1NdUVtHE'),
  riverside: city('Riverside, CA', 'ChIJu330f9-m3IAR6ApeEwXXofc'),
};
const PLACE_NAMES = {
  'santa-clara-county': 'Santa Clara County (San Jose)',
  'san-mateo-county': 'San Mateo County',
  'alameda-county': 'Alameda County (Oakland)',
  'san-francisco': 'San Francisco',
  'contra-costa-county': 'Contra Costa County',
  'marin-county': 'Marin County',
  'sonoma-county': 'Sonoma County',
  'napa-county': 'Napa County',
  'solano-county': 'Solano County',
  'santa-cruz-county': 'Santa Cruz County',
  'monterey-county': 'Monterey County',
  'sacramento-county': 'Sacramento County',
  'orange-county': 'Orange County',
  'san-diego-county': 'San Diego County',
  'riverside-county': 'Riverside County',
  'san-bernardino-county': 'San Bernardino County',
  'los-angeles': 'Los Angeles',
  'san-diego': 'San Diego',
  oakland: 'Oakland',
  riverside: 'Riverside',
};
/*
 * The SF Bay Area (property.pit.world's home view) is kept whole: every one of
 * its nine counties plus Santa Cruz, for rent and for sale, refreshed at least
 * every six hours. These defaults are `refresh`, so a change here reaches the
 * stored source rows on the next boot.
 */
export const BAY_AREA = [
  'santa-clara-county',
  'san-francisco',
  'alameda-county',
  'san-mateo-county',
  'contra-costa-county',
  'marin-county',
  'sonoma-county',
  'napa-county',
  'solano-county',
  'santa-cruz-county',
];
// Rentals for every California metro the brokerage's MLSes cover.
const RENTAL_PLACES = [
  ...BAY_AREA,
  'monterey-county',
  'sacramento-county',
  'los-angeles',
  'orange-county',
  'san-diego-county',
  'riverside-county',
  'san-bernardino-county',
];
/*
 * Homes for sale. Bay Area counties hold 400 to 3,900 listings each, so these
 * walk in summary mode (`details: false`): the list page's cards joined to the
 * map view's coordinates, with no per-listing request. Alameda and Santa Clara
 * reuse the older Oakland and San Jose source rows (below), now county-wide.
 */
const SALE_PLACES = [
  'san-francisco',
  'san-mateo-county',
  'contra-costa-county',
  'marin-county',
  'sonoma-county',
  'napa-county',
  'solano-county',
  'santa-cruz-county',
  'san-diego',
  'riverside',
];
const saleConfig = (key) => ({
  savedSearchUrl: metroSearch(PLACES[key], { rental: false }),
  pages: 100,
  currency: 'USD',
  resumeMinutes: 5,
  details: false,
  /*
   * Cards carry no MLS subtype, so each listing not yet stored typed gets one
   * detail request. 300 a run (on top of the ~105 page requests, all 250 ms
   * apart, inside the 4-minute run) types a county's backlog of ~1,600 within
   * a day of six-hourly walks; once typed, a listing costs nothing again.
   */
  detailBudget: 300,
});
const bay = (key) => BAY_AREA.includes(key);

export const METRO_SOURCES = [
  ...RENTAL_PLACES.map((key) => ({
    slug: `ruuster-${key}-rentals`,
    name: `${PLACE_NAMES[key]} rentals: Ruuster MLS search`,
    description: `Active residential lease listings in ${PLACE_NAMES[key]}, CA from the brokerage's MLS feeds, with the monthly rent, photos, coordinates and listing agent. A listing that leaves the search is kept and marked off market.`,
    cadenceMinutes: 360,
    ...(bay(key) ? { refresh: true } : {}),
    config: {
      savedSearchUrl: metroSearch(PLACES[key], { rental: true }),
      pages: 20,
      currency: 'USD',
      resumeMinutes: 5,
    },
  })),
  ...SALE_PLACES.map((key) => ({
    slug: `ruuster-${key}-homes-for-sale`,
    name: `${PLACE_NAMES[key]} homes for sale: Ruuster MLS search`,
    description: `Active homes for sale in ${PLACE_NAMES[key]}, CA from the brokerage's MLS feeds, with price, photos and coordinates. A listing that leaves the search is kept and marked off market.`,
    cadenceMinutes: bay(key) ? 360 : 720,
    ...(bay(key) ? { refresh: true } : {}),
    config: bay(key)
      ? saleConfig(key)
      : {
          savedSearchUrl: metroSearch(PLACES[key], { rental: false }),
          pages: 20,
          currency: 'USD',
          resumeMinutes: 5,
        },
  })),
  // The first Oakland and San Jose sources, made county-wide for Alameda and
  // Santa Clara so their stored rows (and items) carry on under the same slug.
  {
    slug: 'ruuster-oakland-homes-for-sale',
    name: 'Alameda County (Oakland) homes for sale: Ruuster MLS search',
    description:
      "Active homes for sale in Alameda County (Oakland), CA from the brokerage's MLS feeds, with price, photos and coordinates. A listing that leaves the search is kept and marked off market.",
    cadenceMinutes: 360,
    refresh: true,
    config: saleConfig('alameda-county'),
  },
];

const UI_PARAMS = new Set([
  'timestamp',
  'view',
  'page',
  'slug',
  'hash',
  'forcedRegistration',
  'registrationPopupAfter',
  'redirectUrl',
  'customCrmTags',
  'isEmbedded',
  'isLikesView',
  'shouldFetchFilterOptions',
  'isNonBoundsAddressChanged',
  'isNeededSendToCRM',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
]);

const SUBTYPES = {
  singlefamilyresidence: 'house',
  apartment: 'apartment',
  condominium: 'condo',
  townhouse: 'townhouse',
  duplex: 'multi-family',
  triplex: 'multi-family',
  quadruplex: 'multi-family',
  manufacturedhome: 'manufactured',
  manufacturedonland: 'manufactured',
  mobilehome: 'manufactured',
  stockcooperative: 'co-op',
  cabin: 'house',
};

const clean = (v) => (typeof v === 'string' ? stripHtml(v) || null : null);
const numeric = (v) =>
  v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
const bounded = (v, fallback, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
};
const digest = (v) => createHash('sha256').update(v).digest('hex');
const MAP_SPAN = 20;

/** "Mill Valley, CA 94941" (a card's second address line) as city, state and ZIP. */
export function cityLine(v) {
  const m = String(v ?? '')
    .trim()
    .match(/^(.+?),\s*([A-Z]{2})(?:\s+(\d{5})(?:-\d{4})?)?$/);
  return m ? { city: m[1].trim(), state: m[2], postalCode: m[3] ?? null } : {};
}
const urlOrNull = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : null);

/** Turn an agent's browser search into the same public GET the page uses. */
export function parseSearch(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('ruuster needs a savedSearchUrl from a Ruuster agent listing search');
  }
  const match = url.pathname.match(/^\/agent\/([a-z0-9-]+)\/listings\/?$/i);
  if (
    url.protocol !== 'https:' ||
    !/^[a-z0-9-]+\.ruuster\.com$/i.test(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    !match
  ) {
    throw new Error('savedSearchUrl must be https://<brokerage>.ruuster.com/agent/<slug>/listings');
  }
  const params = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (UI_PARAMS.has(key) || key.startsWith('utm_')) continue;
    if (!params.getAll(key).includes(value)) params.append(key, value);
  }
  params.sort();
  const searchUrl = `${url.origin}/agent/${match[1]}/listings?${params}`;
  params.set('slug', match[1]);
  params.set('shouldFetchFilterOptions', 'false');
  params.set('isNeededSendToCRM', 'false');
  return { origin: url.origin, agentSlug: match[1], params, searchUrl, key: digest(searchUrl) };
}

// A listing is syndicated through several MLS feeds with different Ruuster
// UUIDs. The MLS listing number plus address joins those copies without joining
// unrelated properties whose local MLS happens to reuse the same number.
export function listingKey(row) {
  const number = clean(row?.mlsRecordId);
  // Some feeds omit the street suffix ("1674 Husted" / "1674 Husted Ave").
  // Keep the street name, number and unit, and join only within the same MLS id.
  const street = clean(row?.firstAddress)
    ?.toLowerCase()
    .replace(
      /\b(?:avenue|ave|street|st|road|rd|drive|dr|court|ct|lane|ln|way|boulevard|blvd|place|pl|circle|cir|terrace|ter)\.?\b(?=\s*(?:#|unit\b|apt\b|$))/g,
      '',
    );
  const address = [street, clean(row?.secondAddress)].filter(Boolean).join(' ');
  if (number && address) {
    const normal = address.toLowerCase().replace(/[^a-z0-9]/g, '');
    return `mls:${number}:${digest(normal).slice(0, 20)}`;
  }
  return clean(row?.id) ? `ruuster:${row.id}` : null;
}

/*
 * The "Property Details" block of a listing page: Ruuster's `details` tree
 * (sections, sub-sections, items). Kept as display sections, minus who the
 * agent and owner are (attribution covers the listing office; owner names are
 * personal data), and read into `features` for filtering.
 */
export const DETAIL_VERSION = 2;
const SKIP_SECTIONS = /listing agent|co-listing|buyer agent|ownership|owner/i;
const LIST_KEYS = {
  heating: 'heating',
  cooling: 'cooling',
  appliances: 'appliances',
  laundry: 'laundry',
  poolFeatures: 'pool',
  viewFeatures: 'view',
  communityFeatures: 'community',
  architecturalStyle: 'style',
  hoaIncludes: 'hoaIncludes',
  flooring: 'flooring',
  features: 'parking',
  parkingFeatures: 'parking',
  fireplaceFeatures: 'fireplace',
  basement: 'basement',
  waterSource: 'water',
  sewer: 'sewer',
};
const NUM_KEYS = {
  totalStories: 'stories',
  totalFireplaces: 'fireplaces',
  parkingTotal: 'parking',
  garageSpaces: 'garage',
  carportSpaces: 'carport',
};
const NONE = /^(none|no|n\/a|na|see remarks|other|unknown)$/i;
export function propertyDetails(details) {
  if (!Array.isArray(details) || details.length === 0) return { sections: null, features: null };
  const sections = [];
  const features = {};
  const walk = (nodes, title, out) => {
    for (const n of nodes) {
      if (!n || typeof n !== 'object') continue;
      if (n.type === 'item') {
        if (!out) continue;
        const value = typeof n.value === 'number' ? String(n.value) : clean(n.value);
        const key = clean(n.tKey);
        if (!value || !key || /^https?:/i.test(value) || /email|phone|mlsid$/i.test(key)) continue;
        if (!out.items.some((i) => i.key === key))
          out.items.push({ key, label: clean(n.title) ?? key, value });
        if (LIST_KEYS[key]) {
          const list = (features[LIST_KEYS[key]] ??= []);
          for (const v of value
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean))
            if (!list.includes(v)) list.push(v);
        } else if (NUM_KEYS[key]) {
          const x = Number(value.replace(/[^\d.]/g, ''));
          if (Number.isFinite(x) && value.trim() !== '') features[NUM_KEYS[key] + 'Count'] = x;
        } else if (key === 'hoa') features.hoa = value;
        else if (key === 'seniorCommunity') features.seniorCommunity = /^y/i.test(value);
      } else if (Array.isArray(n.items)) {
        const name = clean(n.title) ?? title;
        if (SKIP_SECTIONS.test(name ?? '')) continue;
        if (title === null) {
          const section = { title: name, items: [] };
          walk(n.items, name, section);
          if (section.items.length) sections.push(section);
        } else walk(n.items, name, out);
      }
    }
  };
  walk(details, null, null);
  // "None" says the home has no pool / no cooling: keep it out of the lists
  // a filter matches on, but remember that the listing said so.
  for (const k of Object.values(LIST_KEYS)) {
    if (!features[k]) continue;
    const real = features[k].filter((v) => !NONE.test(v));
    if (real.length === 0) features[k + 'None'] = true;
    features[k] = real;
    if (real.length === 0) delete features[k];
  }
  return {
    sections: sections.length ? sections : null,
    features: Object.keys(features).length ? features : null,
  };
}

export function toItem(row, { origin, agentSlug, currency = 'USD' }, externalId = listingKey(row)) {
  if (!row?.id || !externalId || row.isDeleted || row.isHideAddress) return null;
  const address = [clean(row.firstAddress), clean(row.secondAddress)].filter(Boolean).join(', ');
  if (!address) return null;
  const photos = [
    ...new Set(
      (Array.isArray(row.media) ? row.media : [])
        .map((m) => urlOrNull(typeof m === 'string' ? m : m?.imagePath))
        .filter(Boolean),
    ),
  ].slice(0, 100);
  const city = clean(row.city);
  const state = clean(row.state);
  const status = clean(row.status);
  // Lease rows are often unifiedSubtype "other" while the MLS subtype says
  // what they are (Apartment, Condominium, Duplex); use that when it does.
  const unified = clean(row.unifiedSubtype);
  const propertyType =
    (unified && unified !== 'other' ? unified : null) ??
    SUBTYPES[
      clean(row.subType)
        ?.toLowerCase()
        .replace(/[^a-z]/g, '') ?? ''
    ] ??
    unified ??
    clean(row.subType) ??
    // A summary card has only the MLS property type: "Residential" says
    // nothing a reader can filter on, the others map cleanly.
    { residentialincome: 'multi-family', land: 'land', manufacturedinpark: 'manufactured' }[
      clean(row.type)
        ?.toLowerCase()
        .replace(/[^a-z]/g, '') ?? ''
    ] ??
    null;
  const lotSizeAcres = numeric(row.lotSizeAcres);
  const coordinates = row.location?.coordinates;
  // Ruuster's response uses [latitude, longitude], despite calling this a Point.
  const latitude = Array.isArray(coordinates) ? numeric(coordinates[0]) : null;
  const longitude = Array.isArray(coordinates) ? numeric(coordinates[1]) : null;
  const located =
    latitude !== null &&
    longitude !== null &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180;
  const attribution = row.mlsComplianceInfo ?? {};
  const date = looseDate(row.onMarketTimestamp ?? row.originalEntryTimestamp ?? row.onMarketDate);

  return {
    externalId,
    kind: 'property-listing',
    title: address,
    summary: clean(row.description),
    url: `${origin}/agent/${agentSlug}/listings/${encodeURIComponent(row.id)}`,
    imageUrl: photos[0] ?? null,
    ...date,
    tags: listingTags({
      city,
      state,
      postalCode: clean(row.postalCode),
      status,
      propertyType,
      isRental: row.isRental === true,
      extra: ['ruuster'],
    }),
    data: {
      provider: 'ruuster',
      ruusterId: row.id,
      mlsRecordId: clean(row.mlsRecordId),
      mlsId: clean(row.mlsId),
      address,
      city,
      state,
      postalCode: clean(row.postalCode),
      latitude: located ? latitude : null,
      longitude: located ? longitude : null,
      price: numeric(row.price),
      previousPrice: numeric(row.oldPrice),
      currency,
      bedrooms: numeric(row.bedrooms),
      bathrooms: numeric(row.bathrooms),
      squareFeet: numeric(row.square),
      lotSizeAcres,
      lotSizeSquareFeet: lotSizeAcres === null ? null : Math.round(lotSizeAcres * 43560),
      yearBuilt: numeric(row.yearBuilt),
      propertyType,
      status,
      mlsStatus: clean(row.mlsStatus),
      listedAt: date.publishedAt ? date.publishedAt.toISOString() : null,
      // The item's summary, kept in data too so a summary-mode run can carry it.
      description: clean(row.description),
      photos,
      isRental: row.isRental === true,
      newConstruction: row.newConstruction === true,
      garageSpaces: numeric(row.garageSpaces),
      parkingSpaces: numeric(row.parkingSpaces),
      associationFee: numeric(row.associationFee),
      daysOnMarket: numeric(row.daysOnMarket),
      updatedAt: clean(row.modificationTimestamp),
      statusChangedAt: clean(row.statusChangeTimestamp),
      priceChangedAt: clean(row.priceChangeTimestamp),
      openHouses: (Array.isArray(row.openHouse) ? row.openHouse : []).map((h) => ({
        startsAt: clean(h.OpenHouseStartTime),
        endsAt: clean(h.OpenHouseEndTime),
      })),
      ...(row.details
        ? (({ sections, features }) => ({
            propertyDetails: sections,
            features,
            detailVersion: DETAIL_VERSION,
          }))(propertyDetails(row.details))
        : {}),
      attribution: {
        agent: clean(attribution.agentName),
        office: clean(attribution.brokerage) ?? clean(row.listOfficeName),
        brokerage: clean(attribution.brokerage) ?? clean(row.listOfficeName),
        mls: clean(attribution.mlsName) ?? clean(row.mls?.originalName),
        source: clean(attribution.mlsSource),
        listingNumber: clean(attribution.listingNumber) ?? clean(row.mlsRecordId),
        contact: clean(attribution.attributionContact) ?? clean(row.AttributionContact),
      },
    },
  };
}

/*
 * What a summary card does not say and one detail request did. A summary run
 * rewrites the whole row, so these are carried over from the stored row
 * whenever the card leaves them empty; the card wins wherever it speaks.
 * Status, price and the retirement marks are never carried: they are the
 * card's to state.
 */
const DETAIL_FIELDS = [
  'propertyType',
  'propertyDetails',
  'features',
  'detailVersion',
  'detailedAt',
  'description',
  'listedAt',
  'city',
  'state',
  'postalCode',
  'latitude',
  'longitude',
  'bedrooms',
  'bathrooms',
  'squareFeet',
  'lotSizeAcres',
  'lotSizeSquareFeet',
  'yearBuilt',
  'garageSpaces',
  'parkingSpaces',
  'associationFee',
  'photos',
  'attribution',
];
const parseData = (v) => (typeof v === 'string' ? JSON.parse(v) : (v ?? null));
const blank = (v) =>
  v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** A summary-mode item with the detail-only fields its stored row already holds. */
export function keepStored(item, stored) {
  const prev = parseData(stored);
  if (!item || !prev || typeof prev !== 'object') return item;
  const data = { ...item.data };
  for (const key of DETAIL_FIELDS) {
    const old = prev[key];
    if (blank(old)) continue;
    if (key === 'attribution' && old && typeof old === 'object') {
      const mine = data.attribution ?? {};
      data.attribution = { ...old };
      for (const [k, v] of Object.entries(mine)) if (!blank(v)) data.attribution[k] = v;
    } else if (blank(data[key])) {
      data[key] = old;
    } else if (key === 'photos' && Array.isArray(old) && old.length > data.photos.length) {
      // A card shows a photo or two; the detail's whole gallery stays.
      data.photos = old;
    }
  }
  const out = {
    ...item,
    summary: item.summary ?? data.description ?? null,
    imageUrl: data.photos?.[0] ?? item.imageUrl ?? null,
    data,
    tags: listingTags({
      city: data.city,
      state: data.state,
      postalCode: data.postalCode,
      status: data.status,
      propertyType: data.propertyType,
      isRental: data.isRental,
      extra: ['ruuster'],
    }),
  };
  if (!item.publishedAt && data.listedAt) Object.assign(out, looseDate(data.listedAt));
  return out;
}

export const ruuster = defineAdapter({
  name: 'ruuster',
  title: 'Ruuster property listings',
  collection: 'housing',
  description:
    'Properties matching a Ruuster agent saved search, with prices, addresses, photos, property details and MLS attribution. Syndicated copies are combined by MLS listing number and address.',
  docs: 'https://realestateexperts.ruuster.com/agent/talar-davoudi/listings',
  kinds: ['property-listing'],
  cadenceMinutes: 60,
  configFields: [
    { key: 'savedSearchUrl', label: 'Saved search URL', type: 'text', required: true },
    {
      key: 'pages',
      label: 'Pages per run',
      type: 'number',
      help: 'Ten upstream records per page. Interrupted walks resume next run.',
    },
    { key: 'currency', label: 'Listing currency', type: 'select', options: ['USD', 'CAD'] },
    {
      key: 'resumeMinutes',
      label: 'Minutes between the runs of one walk',
      type: 'number',
      help: 'A search bigger than one run continues after this pause (1 by default).',
    },
    {
      key: 'detailBudget',
      label: 'Detail requests per run',
      type: 'number',
      help: "Overrides the deployment's per-run budget. In summary mode it goes to listings not yet stored with a type.",
    },
    {
      key: 'details',
      label: 'Fetch each listing',
      type: 'select',
      options: ['true', 'false'],
      help: 'false reads only the result cards and map coordinates (no description or MLS attribution), for searches of thousands.',
    },
  ],
  defaults: { pages: 20, currency: 'USD', resumeMinutes: 1 },
  defaultSources: [
    {
      // Began as one agent's San Jose saved search (SAN_JOSE_SEARCH); now all
      // of Santa Clara County for sale, under the same slug.
      slug: 'ruuster-san-jose-homes',
      name: 'Santa Clara County (San Jose) homes for sale: Ruuster MLS search',
      cadenceMinutes: 360,
      refresh: true,
      config: saleConfig('santa-clara-county'),
    },
    ...METRO_SOURCES,
  ],
  // A finished walk names every listing it saw; the rest are marked off
  // market. Rentals turn over whole within weeks, so more rows leaving than
  // listed is ordinary and the walk's own completeness is the guard.
  turnover: true,
  retire: (item) => retireListing(item),
  async pull({
    config,
    cursor = {},
    http,
    budget = 150,
    deadline = Infinity,
    log = () => {},
    previous,
  }) {
    const search = parseSearch(config.savedSearchUrl);
    const currency = config.currency ?? 'USD';
    if (!['USD', 'CAD'].includes(currency)) throw new Error('ruuster currency must be USD or CAD');
    const pages = bounded(config.pages ?? 20, 20, 1, 100);
    const resumeMinutes = bounded(config.resumeMinutes ?? 1, 1, 1, 120);
    const robots = await robotsGate(http, search.origin);
    for (const path of ['/api/listings', `/api/listings/x`]) {
      if (!robots.allows(path)) throw new Error(`robots.txt disallows ${search.origin}${path}`);
    }
    const spacing = Math.max(250, robots.delayMs);
    // A source may name its own per-run budget (the summary walks do, to type
    // their backlog); otherwise the deployment's.
    const detailBudget = bounded(config.detailBudget ?? budget, 150, 0, 1000);
    const resume = cursor.searchKey === search.key;
    let page = resume ? bounded(cursor.page ?? 1, 1, 1, 100000) : 1;
    let offset = resume ? bounded(cursor.offset ?? 0, 0, 0, 10) : 0;
    const seen = new Set(resume && Array.isArray(cursor.seen) ? cursor.seen : []);
    const items = [];
    let total = null;
    let details = 0;
    let lastRequest = 0;
    let complete = false;

    const get = async (url) => {
      const wait = Math.max(0, lastRequest + spacing - Date.now());
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      lastRequest = Date.now();
      return http.json(url, { timeoutMs: Math.min(20000, Math.max(1, deadline - Date.now())) });
    };
    const hasTime = () => Date.now() + 1000 < deadline;

    /*
     * Summary mode reads coordinates from the page's map view: `view=map`
     * returns up to 200 rows with their location, and its page N starts at
     * the same row as list page N (row (N-1)*10), so one map page covers
     * list pages N..N+19.
     */
    const withDetails = config.details !== false && config.details !== 'false';
    const located = new Map();
    let mapFrom = -Infinity;
    const readMap = async (from) => {
      const params = new URLSearchParams(search.params);
      params.set('page', String(from));
      params.set('view', 'map');
      const doc = await get(`${search.origin}/api/listings?${params}`);
      if (!Array.isArray(doc?.records)) throw new Error('ruuster returned an invalid map page');
      located.clear();
      for (const r of doc.records) if (r?.id && r.location) located.set(r.id, r.location);
      mapFrom = from;
    };

    for (let n = 0; n < pages && hasTime(); n++) {
      if (withDetails && details >= detailBudget) break;
      search.params.set('page', String(page));
      const doc = await get(`${search.origin}/api/listings?${search.params}`);
      if (!Array.isArray(doc?.records) || !Number.isInteger(doc.totalCount) || doc.totalCount < 0) {
        throw new Error('ruuster returned an invalid listing page');
      }
      total = doc.totalCount;
      const rows = doc.records;
      // Summary mode asks what this source already holds for the page's cards:
      // a listing stored with its type (or already looked up) costs no detail.
      const stored =
        withDetails || typeof previous !== 'function'
          ? new Map()
          : await previous(rows.map((r) => listingKey(r)).filter(Boolean));
      // Ruuster currently fixes the page size at ten; failing explicitly is
      // safer than silently skipping inventory if its pagination changes.
      if (rows.length > 10 || (rows.length < 10 && (page - 1) * 10 + rows.length < total)) {
        throw new Error('ruuster returned an inconsistent listing page');
      }
      while (offset < rows.length) {
        const card = rows[offset];
        const key = listingKey(card);
        if (!card?.id || !key) throw new Error('ruuster returned a listing without an identity');
        if (!seen.has(key)) {
          if (!hasTime()) break;
          let item;
          if (withDetails) {
            if (details >= detailBudget) break;
            const detail = await get(
              `${search.origin}/api/listings/${encodeURIComponent(card.id)}`,
            );
            if (!detail || detail.id !== card.id)
              throw new Error('ruuster returned invalid listing details');
            details++;
            item = toItem({ ...card, ...detail }, { ...search, currency }, key);
          } else {
            if (!(mapFrom <= page && page < mapFrom + MAP_SPAN)) await readMap(page);
            const location = located.get(card.id);
            const prev = parseData(stored.get(key));
            /*
             * Cards carry no MLS subtype or property details, so a listing gets
             * one detail request (subtype, description, property details,
             * attribution) the first time it is seen, and once more when the
             * stored detail predates DETAIL_VERSION, while the budget lasts; the rest wait for a
             * later run. So does a card the map page missed (the order shifted
             * between the two requests), for its coordinates.
             */
            const untyped = (prev?.detailVersion ?? 0) < DETAIL_VERSION;
            let detail = null;
            if ((untyped || !location) && details < detailBudget) {
              const d = await get(`${search.origin}/api/listings/${encodeURIComponent(card.id)}`);
              details++;
              if (d?.id === card.id) detail = d;
            }
            const row = detail
              ? {
                  ...cityLine(card.secondAddress),
                  ...card,
                  ...detail,
                  location: detail.location ?? location,
                }
              : { ...cityLine(card.secondAddress), ...card, location };
            item = toItem(row, { ...search, currency }, key);
            if (item && detail) {
              item.data.detailedAt = new Date().toISOString();
              item.data.detailVersion = DETAIL_VERSION;
            }
            if (item && prev) item = keepStored(item, prev);
          }
          if (item) items.push(item);
          seen.add(key);
        }
        offset++;
      }
      if (offset < rows.length) break;
      complete = rows.length === 0 || (page - 1) * 10 + rows.length >= total;
      page++;
      offset = 0;
      if (complete) break;
    }
    const note = `${items.length} properties fetched; ${seen.size} distinct listings in this walk${total === null ? '' : ` / ${total} upstream records`}; ${complete ? 'complete' : `resume page ${page}, row ${offset + 1}`}`;
    log(note);
    return {
      items,
      cursor: complete ? {} : { searchKey: search.key, page, offset, seen: [...seen] },
      note,
      // `keep` is the whole walk, not this run: the ids the search still lists.
      ...(complete ? { complete: true, keep: [...seen] } : { nextInMinutes: resumeMinutes }),
    };
  },
});
