import { describe, expect, test } from 'bun:test';
import {
  COMPANIES as APPFOLIO_COMPANIES,
  appfolio,
  parseSubdomain as appfolioSubdomain,
  availableDate,
  parsePage as parseAppfolio,
  parseMarkers,
} from '../packages/adapters/src/appfolio.js';
import {
  availability,
  buildium,
  propertyType as buildiumType,
  companyName,
  parsePage as parseBuildium,
} from '../packages/adapters/src/buildium.js';
import { adapterByName } from '../packages/adapters/src/index.js';
import {
  coordinates,
  fillCoordinates,
  listingTags,
  propertyTypeFromText,
  retireListing,
  robotsGate,
  splitUsAddress,
} from '../packages/adapters/src/rental-listing.js';
import { METRO_SOURCES, parseSearch, ruuster, toItem } from '../packages/adapters/src/ruuster.js';
import { normaliseItem } from '../packages/core/src/adapter.js';

// Seed and ingest read the variable at import; nothing here connects.
process.env.DATABASE_URL ??= 'postgres://localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';
const { retireMissing } = await import('../packages/core/src/ingest.js');
const { DEFAULT_FEEDS } = await import('../packages/core/src/seed.js');

// The robots.txt every AppFolio subdomain serves (2026-12-07), verbatim rules.
const APPFOLIO_ROBOTS = `User-agent: *
Crawl-delay: 10
Allow: /javascripts
Allow: /listings$
Allow: /listings/listings
Allow: /listings/javascript
Allow: /im/investor/login
Disallow: /
`;

const appfolioCard = (
  uid,
  n,
  { address, rent = '$2,450', bedBath = '2 bd / 1 ba', available = 'NOW' } = {},
) => `
<div class="listing-item result js-listing-item" id="listing_${n}">
  <a href="/listings/detail/${uid}" target="_blank">
    <img class="listing-item__image is-placeholder lazy js-listing-image " data-original="https://images.cdn.appfolio.com/co/images/${uid}/medium.jpeg" alt="x" src="placeholder.png" />
  </a>
  <div class="detail-box hand-hidden u-space-bs js-listing-quick-facts"><dl>
    <div class="detail-box__item"><dt class="detail-box__label">RENT</dt><dd class="detail-box__value">${rent}</dd></div>
    <div class="detail-box__item"><dt class="detail-box__label">Square Feet</dt><dd class="detail-box__value">1,050</dd></div>
    <div class="detail-box__item"><dt class="detail-box__label">Bed / Bath</dt><dd class="detail-box__value">${bedBath}</dd></div>
    <div class="detail-box__item"><dt class="detail-box__label">Available</dt><dd class="detail-box__value js-listing-available">${available}</dd></div>
  </dl></div>
  <h2 class="listing-item__title js-listing-title">
    <a href="/listings/detail/${uid}" target="_blank">Sunny Townhome &amp; garden</a>
  </h2>
  <p class="u-space-an"><span class="u-pad-rm js-listing-address">${address ?? `${n} Main St , Felton, CA 95018`}</span></p>
  <p class="hand-hidden tablet-hidden u-space-ts js-listing-description">Quiet street.<br />Close to town.</p>
  <p class="hand-hidden tablet-hidden">
    <span class="js-listing-pet-policy"><span style="font-weight:bold">Pet Policy:</span> Cats allowed</span>
  </p>
</div>`;
const UID1 = '7aafdf55-0d3e-4c6c-b74f-1e8f5a86a733';
const UID2 = '3540ceb6-1007-444c-80b8-3add30f51a47';
const appfolioPage = ({ next = null, markers = true } = {}) => `<html><body>
${appfolioCard(UID1, 1)}
${appfolioCard(UID2, 2, { address: '2 Elm Ave, Brooklyn, NY 11201', rent: '$3,100', bedBath: 'Studio / 1 ba', available: '1/4/27' })}
${next ? `<li class="page-item"><a rel="next" class="page-link" href="${next}">2</a></li>` : ''}
<div class='no_vacancies u-hidden listings__no-vacancies'>No vacancies found.</div>
<script>
window.googleMap = new GoogleMap({
  container: 'googlemap',
  markers: ${
    markers
      ? JSON.stringify([
          {
            latitude: 37.05,
            longitude: -122.07,
            address: '1 Main St',
            default_photo_url: `https://images.cdn.appfolio.com/co/images/${UID1}/large.jpeg`,
            detail_page_url: `/listings/detail/${UID1}`,
          },
          {
            latitude: '40.69',
            longitude: '-73.99',
            address: 'x [y]',
            detail_page_url: `/listings/detail/${UID2}`,
          },
        ])
      : '[]'
  },
});
</script></body></html>`;

// A fetch Response's url is read-only, so the fakes are plain objects.
const response = (body, status = 200, extra = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  redirected: false,
  url: '',
  body: null,
  text: async () => body,
  ...extra,
});

describe('shared listing helpers', () => {
  test('tags carry what the property reader filters on', () => {
    expect(
      listingTags({
        city: 'San Lorenzo Valley',
        state: 'CA',
        postalCode: '95018-1234',
        status: 'Active',
        propertyType: 'house',
        isRental: true,
      }),
    ).toEqual([
      'housing',
      'rental',
      'city:san-lorenzo-valley',
      'state:ca',
      'zip:95018',
      'status:active',
      'property-type:house',
    ]);
    expect(listingTags({ isRental: false })).toEqual(['housing', 'for-sale']);
  });
  test('a retired listing keeps everything and says only that it is off market', () => {
    const item = {
      externalId: 'x',
      title: '1 Main St',
      tags: ['housing', 'rental', 'status:active'],
      data: { status: 'Active', mlsStatus: 'Active', price: 2000, isRental: true },
    };
    const out = retireListing(item, new Date('2026-12-07T00:00:00Z'));
    expect(out.tags).toEqual(['housing', 'rental', 'status:off-market']);
    expect(out.data).toMatchObject({
      status: 'Off market',
      mlsStatus: 'Off market',
      lastSeenStatus: 'Active',
      price: 2000,
      isRental: true,
      discontinued: true,
      offMarketAt: '2026-12-07T00:00:00.000Z',
    });
    expect(retireListing(out)).toBeNull();
  });
  test('addresses, coordinates and types', () => {
    expect(splitUsAddress('5261 Lewis Rd , Agoura Hills, CA 91301')).toEqual({
      street: '5261 Lewis Rd',
      city: 'Agoura Hills',
      state: 'CA',
      postalCode: '91301',
    });
    expect(splitUsAddress('Somewhere').city).toBeNull();
    expect(coordinates('37.1', '-122')).toEqual({ latitude: 37.1, longitude: -122 });
    expect(coordinates(0, 0).latitude).toBeNull();
    expect(coordinates(null, 5).latitude).toBeNull();
    expect(coordinates(91, 5).latitude).toBeNull();
    expect(propertyTypeFromText('Sunny Townhome')).toBe('townhouse');
    expect(propertyTypeFromText('2BR apartment downtown')).toBe('apartment');
    expect(propertyTypeFromText('Lovely place')).toBeNull();
  });
  test('robots.txt: a missing file allows, a broken one refuses, rules and Crawl-delay are read', async () => {
    const missing = await robotsGate({ request: async () => response('', 404) }, 'https://a.test');
    expect(missing.allows('/anything')).toBe(true);
    await expect(
      robotsGate({ request: async () => response('', 503) }, 'https://a.test'),
    ).rejects.toThrow('503');
    const af = await robotsGate(
      { request: async () => response(APPFOLIO_ROBOTS) },
      'https://a.test',
    );
    expect(af.delayMs).toBe(10_000);
    expect(af.allows('/listings')).toBe(true);
    expect(af.allows('/listings/listings?page=2')).toBe(true);
    expect(af.allows('/listings/detail/abc')).toBe(false);
    expect(af.allows('/listings/rental_applications/new')).toBe(false);
  });
  test('coordinates are carried from the stored row and geocoded only when new or moved', async () => {
    const asked = [];
    const http = {
      json: async (url) => {
        const address = new URL(url).searchParams.get('address');
        asked.push(address);
        if (address.startsWith('9 ')) return { result: { addressMatches: [] } };
        return { result: { addressMatches: [{ coordinates: { x: -122.1, y: 37.2 } }] } };
      },
    };
    const item = (id, address) => ({
      externalId: id,
      data: { address, latitude: null, longitude: null },
    });
    const items = [
      item('a', '1 A St, X, CA 95018'),
      item('b', '2 B St, X, CA 95018'),
      item('c', '9 Nowhere, X, CA'),
      item('d', '4 D St, X, CA'),
    ];
    const previous = async () =>
      new Map([
        ['a', { address: '1 A St, X, CA 95018', latitude: 37, longitude: -122 }],
        ['b', { address: 'old address', latitude: 1, longitude: 1 }],
        ['d', { address: '4 D St, X, CA', latitude: null, geocodeMiss: true }],
      ]);
    const counts = await fillCoordinates({ items, previous, http, pauseMs: 0 });
    expect(asked).toEqual(['2 B St, X, CA 95018', '9 Nowhere, X, CA']);
    expect(items[0].data).toMatchObject({ latitude: 37, longitude: -122 });
    expect(items[1].data).toMatchObject({ latitude: 37.2, longitude: -122.1 });
    expect(items[2].data).toMatchObject({ latitude: null, geocodeMiss: true });
    expect(items[3].data.geocodeMiss).toBe(true);
    expect(counts).toEqual({ geocoded: 2, missed: 1 });
  });
});

describe('retiring what a multi-run walk no longer lists', () => {
  test('keepIds, not the last run’s items, decide what is still listed', async () => {
    let askedKeep = null;
    const writes = [];
    const query = {
      sourceItemsExcept: async ({ keep }) => {
        askedKeep = keep;
        return [
          {
            external_id: 'gone',
            kind: 'property-listing',
            title: '3 Gone St',
            tags: ['housing', 'rental', 'status:active'],
            data: JSON.stringify({ status: 'Active', isRental: true }),
          },
        ];
      },
      upsertItems: async (args) => {
        writes.push(args);
        return { added: 0, updated: args.items.length };
      },
    };
    const n = await retireMissing({
      source: { id: 1, collection_id: 2 },
      adapter: ruuster,
      items: [],
      keepIds: ['a', 'b', 'a'],
      query,
    });
    expect(askedKeep).toEqual(['a', 'b']);
    expect(n).toBe(1);
    expect(writes[0].items[0].data.status).toBe('Off market');
  });
});

describe('AppFolio vacancy pages', () => {
  test('cards become rental listings with the map coordinates', () => {
    const page = parseAppfolio(appfolioPage(), { subdomain: 'co', company: 'Co Rentals' });
    expect(page.cards).toBe(2);
    const [a, b] = page.items.map(normaliseItem);
    expect(a.externalId).toBe(`appfolio:co:${UID1}`);
    expect(a.title).toBe('1 Main St, Felton, CA 95018');
    expect(a.url).toBe(`https://co.appfolio.com/listings/detail/${UID1}`);
    expect(a.tags).toEqual(
      expect.arrayContaining([
        'housing',
        'rental',
        'city:felton',
        'state:ca',
        'zip:95018',
        'status:active',
        'property-type:townhouse',
      ]),
    );
    expect(a.data).toMatchObject({
      isRental: true,
      price: 2450,
      currency: 'USD',
      bedrooms: 2,
      bathrooms: 1,
      squareFeet: 1050,
      latitude: 37.05,
      longitude: -122.07,
      city: 'Felton',
      state: 'CA',
      postalCode: '95018',
      status: 'Active',
      availableNow: true,
      availableDate: null,
      petPolicy: 'Cats allowed',
      attribution: { office: 'Co Rentals' },
    });
    // The map's large rendition and the card's medium one are one photo.
    expect(a.data.photos).toEqual([`https://images.cdn.appfolio.com/co/images/${UID1}/large.jpeg`]);
    expect(a.imageUrl).toBe(a.data.photos[0]);
    expect(a.summary).toContain('Sunny Townhome & garden');
    expect(b.data).toMatchObject({
      bedrooms: 0,
      price: 3100,
      latitude: 40.69,
      longitude: -73.99,
      state: 'NY',
      availableDate: '2027-01-04',
    });
    expect(b.data.attribution.office).toBe('Co Rentals');
  });
  test('without a company name the hosted page is credited', () => {
    const [a] = parseAppfolio(appfolioPage(), { subdomain: 'co', company: '' }).items;
    expect(a.data.attribution.office).toBe('co.appfolio.com');
  });
  test('markers, dates and subdomains', () => {
    expect(parseMarkers('no map here').size).toBe(0);
    expect(parseMarkers(appfolioPage()).get(`/listings/detail/${UID2}`).latitude).toBe(40.69);
    expect(availableDate('12/10/26')).toBe('2026-12-10');
    expect(availableDate('NOW')).toBeNull();
    expect(appfolioSubdomain('https://Utopia.appfolio.com/listings')).toBe('utopia');
    expect(() => appfolioSubdomain('evil.com/x')).toThrow();
  });
  test('pull reads only robots-allowed index pages at the Crawl-delay and is complete', async () => {
    const fetched = [];
    const http = {
      request: async (url) => {
        fetched.push(url);
        if (url.endsWith('/robots.txt'))
          return response(APPFOLIO_ROBOTS.replace('Crawl-delay: 10', ''));
        if (url.endsWith('/listings'))
          return response(appfolioPage({ next: '/listings/listings?page=2' }), 200, { url });
        return response(appfolioPage(), 200, { url });
      },
    };
    const started = Date.now();
    const result = await appfolio.pull({
      config: { subdomain: 'co' },
      http,
      previous: async () => new Map(),
    });
    expect(fetched).toEqual([
      'https://co.appfolio.com/robots.txt',
      'https://co.appfolio.com/listings',
      'https://co.appfolio.com/listings/listings?page=2',
    ]);
    // 10 s between pages even when robots.txt names no delay.
    expect(Date.now() - started).toBeGreaterThanOrEqual(9_900);
    expect(result.complete).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(fetched.some((u) => u.includes('/detail/'))).toBe(false);
  }, 20_000);
  test('a page that is no longer an AppFolio listings page fails the run', async () => {
    const http = {
      request: async (url) =>
        url.endsWith('/robots.txt')
          ? response('', 404)
          : response('<html>moved</html>', 200, { url }),
    };
    await expect(appfolio.pull({ config: { subdomain: 'co' }, http })).rejects.toThrow(
      'not an AppFolio',
    );
  });
  test('an empty vacancy page is a complete pull with nothing in it', async () => {
    const empty = "<div class='no_vacancies listings__no-vacancies'>No vacancies found.</div>";
    const http = {
      request: async (url) =>
        url.endsWith('/robots.txt') ? response('', 404) : response(empty, 200, { url }),
    };
    const result = await appfolio.pull({ config: { subdomain: 'co' }, http });
    expect(result).toMatchObject({ complete: true, items: [] });
  });
  test('seeds cover the twenty largest metros and are unique', () => {
    const subs = APPFOLIO_COMPANIES.map((c) => c.subdomain);
    expect(new Set(subs).size).toBe(subs.length);
    expect(subs.length).toBeGreaterThanOrEqual(20);
    const metros = new Set(APPFOLIO_COMPANIES.map((c) => c.metro));
    for (const m of [
      'New York',
      'Chicago',
      'Dallas-Fort Worth',
      'Houston',
      'Atlanta',
      'Washington',
      'Philadelphia',
      'Miami',
      'Phoenix',
      'Boston',
      'Riverside-San Bernardino',
      'San Francisco-Oakland',
      'Detroit',
      'Seattle',
      'Minneapolis-St Paul',
      'Tampa',
      'San Diego',
      'Denver',
      'Orlando',
      'Los Angeles',
    ]) {
      expect(metros.has(m), m).toBe(true);
    }
  });
});

const buildiumHtml = `<html><header>
<img class="header__branding-logo header__branding" src="/logo.png" alt="Sol Property Management"/>
</header>
<a class="featured-listing accent-color-border-on-hover" href="/Resident/public/rentals/72660"
    target="_self"
   data-bedrooms="3"
   data-bathrooms="2"
   data-rent="4200.00"
   data-square-feet="1115"
   data-type="SingleFamily"
   data-location="Aptos,CA|95003">
    <div class="featured-listing__image-container">
            <img src="/Resident/api/public/files/download?fileName=abc_406x539.jpg&amp;isPreview=true" class="featured-listing__image" alt="417 Belle Monti Court" />
    </div>
    <h3 class="featured-listing__title">417 Belle Monti Court</h3>
    <p class="featured-listing__address">Aptos, CA 95003</p>
    <p class="featured-listing__features">3 Bed | 2 Bath</p>
    <p class="featured-listing__description hide--mobile">
        Remodeled home near the golf course...
        <div class="form__vertical-spacer"></div>
    </p>
    <p class="featured-listing__price accent-color">$4,200</p>
    <p class="featured-listing__availability hide--mobile">
        available November 20
    </p>
</a>
<a class="featured-listing accent-color-border-on-hover" href="/Resident/public/rentals/161076"
   data-bedrooms="1" data-bathrooms="1" data-rent="995.00" data-square-feet="0" data-type="MultiFamily" data-location="Fort Myers,FL|33901">
    <h3 class="featured-listing__title">2324 Grand Ave</h3>
    <p class="featured-listing__address">Fort Myers, FL 33901</p>
    <p class="featured-listing__availability hide--mobile">available now</p>
</a>
</html>`;

describe('Buildium rentals pages', () => {
  const now = new Date('2026-12-07T00:00:00Z');
  test('cards become rental listings credited to the company in the page logo', () => {
    const company = companyName(buildiumHtml);
    expect(company).toBe('Sol Property Management');
    const page = parseBuildium(buildiumHtml, { subdomain: 'sol', company, now });
    expect(page.cards).toBe(2);
    const [a, b] = page.items.map(normaliseItem);
    expect(a).toMatchObject({
      externalId: 'buildium:sol:72660',
      title: '417 Belle Monti Court, Aptos, CA 95003',
      url: 'https://sol.managebuilding.com/Resident/public/rentals/72660',
      imageUrl:
        'https://sol.managebuilding.com/Resident/api/public/files/download?fileName=abc_406x539.jpg&isPreview=true',
    });
    expect(a.data).toMatchObject({
      isRental: true,
      price: 4200,
      bedrooms: 3,
      bathrooms: 2,
      squareFeet: 1115,
      propertyType: 'house',
      city: 'Aptos',
      state: 'CA',
      postalCode: '95003',
      availableDate: '2026-11-20',
      attribution: { office: 'Sol Property Management' },
    });
    expect(a.tags).toEqual(
      expect.arrayContaining(['rental', 'city:aptos', 'state:ca', 'zip:95003']),
    );
    expect(b.data).toMatchObject({
      squareFeet: null,
      propertyType: 'apartment',
      availableNow: true,
      state: 'FL',
    });
  });
  test('availability without a year rolls forward only when well past', () => {
    expect(
      availability('available December 1', new Date('2026-12-07T00:00:00Z')).availableDate,
    ).toBe('2026-12-01');
    expect(
      availability('available January 15', new Date('2026-12-07T00:00:00Z')).availableDate,
    ).toBe('2027-01-15');
    expect(availability('available now').availableNow).toBe(true);
    expect(buildiumType('Condo')).toBe('condo');
    expect(buildiumType('Unknown')).toBeNull();
  });
  test('pull geocodes new addresses with the Census geocoder and is complete', async () => {
    const asked = [];
    const http = {
      request: async () => response('', 404),
      text: async () => buildiumHtml,
      json: async (url) => {
        asked.push(new URL(url).hostname);
        return { result: { addressMatches: [{ coordinates: { x: -121.89, y: 36.97 } }] } };
      },
    };
    const result = await buildium.pull({
      config: { subdomain: 'sol' },
      http,
      previous: async () => new Map(),
    });
    expect(result.complete).toBe(true);
    expect(asked).toEqual(['geocoding.geo.census.gov', 'geocoding.geo.census.gov']);
    expect(result.items[0].data).toMatchObject({ latitude: 36.97, longitude: -121.89 });
  }, 10_000);
  test('a page with neither cards nor the empty notice fails the run', async () => {
    const http = { request: async () => response('', 404), text: async () => '<html>login</html>' };
    await expect(buildium.pull({ config: { subdomain: 'sol' }, http })).rejects.toThrow(
      'not a Buildium',
    );
  });
});

describe('Ruuster metro searches', () => {
  test('rental sources ask the page for leases and carry the reader tags', () => {
    const rentals = METRO_SOURCES.filter((s) => s.slug.endsWith('-rentals'));
    expect(rentals.length).toBeGreaterThanOrEqual(10);
    for (const s of rentals) {
      const parsed = parseSearch(s.config.savedSearchUrl);
      expect(parsed.params.get('isRental')).toBe('true');
      expect(parsed.params.getAll('status')).toEqual(['Active']);
      expect(JSON.parse(parsed.params.get('address')).label).toMatch(/, CA$/);
    }
    for (const s of METRO_SOURCES.filter((x) => x.slug.endsWith('-for-sale'))) {
      expect(parseSearch(s.config.savedSearchUrl).params.has('isRental')).toBe(false);
    }
    const item = normaliseItem(
      toItem(
        {
          id: 'u1',
          mlsRecordId: 'ML1',
          firstAddress: '1 Plum St #A',
          secondAddress: 'Capitola, CA 95010',
          city: 'Capitola',
          state: 'CA',
          postalCode: '95010',
          price: 3400,
          status: 'Active',
          isRental: true,
          unifiedSubtype: 'other',
          subType: 'Apartment',
          location: { coordinates: [36.97, -121.95] },
          mlsComplianceInfo: { agentName: 'A', brokerage: 'B Realty', mlsName: 'MLSListings' },
        },
        parseSearch(METRO_SOURCES[0].config.savedSearchUrl),
      ),
    );
    expect(item.tags).toEqual(
      expect.arrayContaining([
        'rental',
        'zip:95010',
        'city:capitola',
        'state:ca',
        'status:active',
        'property-type:apartment',
      ]),
    );
    expect(item.data).toMatchObject({
      isRental: true,
      price: 3400,
      latitude: 36.97,
      attribution: { office: 'B Realty' },
    });
  });
  test('a finished walk names everything it saw, so the rest can be retired', async () => {
    const row = {
      id: 'u1',
      mlsRecordId: 'ML1',
      firstAddress: '1 Plum St',
      secondAddress: 'Capitola, CA 95010',
      city: 'Capitola',
      state: 'CA',
      status: 'Active',
      isRental: true,
    };
    const http = {
      request: async () => response('', 404),
      json: async (url) =>
        new URL(url).pathname === '/api/listings' ? { records: [row], totalCount: 1 } : row,
    };
    const result = await ruuster.pull({
      config: { ...ruuster.defaults, ...METRO_SOURCES[0].config },
      http,
      deadline: Date.now() + 60_000,
    });
    expect(result.complete).toBe(true);
    expect(result.keep).toHaveLength(1);
    expect(typeof ruuster.retire).toBe('function');
  });
});

describe('registration and feeds', () => {
  test('both adapters are registered in housing with unique default sources', () => {
    for (const name of ['appfolio', 'buildium']) {
      const a = adapterByName(name);
      expect(a.collection).toBe('housing');
      expect(a.kinds).toEqual(['property-listing']);
      expect(a.needsEnv ?? []).toEqual([]);
      const slugs = a.defaultSources.map((s) => s.slug);
      expect(new Set(slugs).size).toBe(slugs.length);
    }
    const all = ['ruuster', 'appfolio', 'buildium'].flatMap((n) =>
      adapterByName(n).defaultSources.map((s) => s.slug),
    );
    expect(new Set(all).size).toBe(all.length);
  });
  test('rentals and homes-for-sale feeds exist', () => {
    const slugs = DEFAULT_FEEDS.map((f) => f.slug);
    expect(slugs).toContain('rental-listings');
    expect(slugs).toContain('homes-for-sale');
  });
});
