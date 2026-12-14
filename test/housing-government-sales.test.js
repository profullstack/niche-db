import { describe, expect, test } from 'bun:test';
import { parsePage as parseAppfolio } from '../packages/adapters/src/appfolio.js';
import { COMPANIES as BUILDIUM_COMPANIES } from '../packages/adapters/src/buildium.js';
import {
  detroitLandBank,
  toItem as dlbaItem,
  parseListingsData,
} from '../packages/adapters/src/detroit-land-bank.js';
import { adapterByName } from '../packages/adapters/src/index.js';
import { stateCode } from '../packages/adapters/src/rental-listing.js';
import {
  BAY_AREA,
  cityLine,
  keepStored,
  listingKey,
  metroSearch,
  parseSearch,
  ruuster,
  toItem,
} from '../packages/adapters/src/ruuster.js';

const MARIN = {
  label: 'Marin, CA',
  value: 'a755eff2-a6f2-4981-96ab-5165d85899a5',
  source: 'county',
  data: { state: 'CA' },
};

import {
  parseStates,
  parseTable,
  SEARCHES,
  toItem as usdaItem,
  usdaResales,
} from '../packages/adapters/src/usda-resales.js';
import { normaliseItem } from '../packages/core/src/adapter.js';

const response = (body, status = 200) => ({
  status,
  ok: status >= 200 && status < 300,
  redirected: false,
  url: '',
  body: null,
  text: async () => body,
});

// The state <select> and result table as properties.sc.egov.usda.gov served them (2026-12-07).
const usdaSearch = (options) => `<form method="post" action="searchSFH">
<select id="stateCode" name="stateCode"  >
  <option value=""    selected="selected"></option>
  ${options}
</select></form>`;
const usdaResults = `<table id="propertySummariesTable" class="table">
  <thead class="new-properties-data-header"><tr>
    <th>Photo</th><th>Listing Type</th><th>Street Address</th><th>City</th><th>State</th>
    <th>County</th><th>Zip</th><th>Price/Bid</th><th>Beds</th><th>Baths</th><th>Sq. Ft.</th>
  </tr></thead>
  <tbody>
    <tr>
      <td>
        <a href="/resales/public/SFHPropertyDetail?id=6278&listingType=Foreclosure">
          <img src="https://properties.sc.egov.usda.gov:443/SFH_INTRANET/1684875633011-1.jpg" height="60" alt="x">
        </a>
      </td>
      <td>Foreclosure</td>
      <td>
        1687 Arnold Drive
        <br>
        <a target="_blank" href="https://www.google.com/maps/search/?api=1&query=x">Map</a>
      </td>
      <td>Starkville</td><td>Mississippi</td><td>Oktibbeha</td><td>39759</td>
      <td>
        $31,884
      </td>
      <td>3</td><td>2</td><td>1460</td>
    </tr>
    <tr>
      <td>
        <a href="/resales/public/SFHPropertyDetail?id=6250&listingType=Foreclosure">
          <img src="https://properties.sc.egov.usda.gov:443/SFH_INTRANET/1683831313261-1.pdf" alt="x">
        </a>
      </td>
      <td>Foreclosure</td>
      <td> 121 Cr 39 <br> <a href="#">Map</a> </td>
      <td>Vossburg,</td><td>Mississippi</td><td>Jasper</td><td>39366-9999</td>
      <td> $38,986 </td><td></td><td></td><td></td>
    </tr>
  </tbody>
</table>`;

describe('USDA resales', () => {
  test('the state list carries the counts the page offers', () => {
    const html = usdaSearch(
      '<option value="13"    \n>Georgia (2)</option><option value="28"    \n>Mississippi (5)</option>',
    );
    expect(parseStates(html)).toEqual([
      { value: '13', name: 'Georgia', count: 2 },
      { value: '28', name: 'Mississippi', count: 5 },
    ]);
    expect(stateCode('Mississippi')).toBe('MS');
    expect(stateCode('new york')).toBe('NY');
    expect(stateCode('Puerto Rico')).toBe('PR');
    expect(stateCode('Atlantis')).toBeNull();
  });

  test('table rows become for-sale listings labelled as a USDA sale', () => {
    const rows = parseTable(usdaResults);
    expect(rows).toHaveLength(2);
    const [a, b] = rows.map((r) => normaliseItem(usdaItem(r, SEARCHES[0])));
    expect(a).toMatchObject({
      externalId: 'usda-resales:SFH:6278',
      title: '1687 Arnold Drive, Starkville, MS 39759',
      url: 'https://properties.sc.egov.usda.gov/resales/public/SFHPropertyDetail?id=6278&listingType=Foreclosure',
      imageUrl: 'https://properties.sc.egov.usda.gov/SFH_INTRANET/1684875633011-1.jpg',
    });
    expect(a.data).toMatchObject({
      isRental: false,
      price: 31884,
      bedrooms: 3,
      bathrooms: 2,
      squareFeet: 1460,
      state: 'MS',
      postalCode: '39759',
      county: 'Oktibbeha',
      propertyType: 'house',
      seller: 'USDA',
      status: 'Active',
      attribution: { office: 'USDA Rural Development' },
    });
    expect(a.tags).toEqual(
      expect.arrayContaining([
        'housing',
        'for-sale',
        'seller:usda',
        'status:active',
        'city:starkville',
        'state:ms',
        'zip:39759',
        'property-type:house',
      ]),
    );
    // A trailing comma in the city, the -9999 ZIP+4 pad and a PDF "photo" are cleaned up.
    expect(b.data).toMatchObject({ city: 'Vossburg', postalCode: '39366', bedrooms: null });
    expect(b.data.photos).toEqual([]);
    expect(b.imageUrl).toBeNull();
    const none = usdaItem(
      { ...rows[0], Photo: rows[0].Photo.replace(/1684875633011-1\.jpg/, 'No_Image.jpg') },
      SEARCHES[0],
    );
    expect(none.data.photos).toEqual([]);
  });

  test('pull posts each offered state, geocodes, and is complete', async () => {
    const posted = [];
    const http = {
      request: async (url, opts = {}) => {
        if (url.endsWith('/robots.txt')) return response('', 404);
        posted.push([new URL(url).pathname, new URLSearchParams(opts.body).get('stateCode')]);
        return response(usdaResults);
      },
      text: async (url) =>
        url.endsWith('searchSFH')
          ? usdaSearch('<option value="28">Mississippi (2)</option>')
          : usdaSearch(''),
      json: async () => ({
        result: { addressMatches: [{ coordinates: { x: -88.8, y: 33.45 } }] },
      }),
    };
    const result = await usdaResales.pull({ http, previous: async () => new Map() });
    expect(posted).toEqual([['/resales/public/searchSFH', '28']]);
    expect(result.complete).toBe(true);
    expect(result.items).toHaveLength(2);
    expect(result.items[0].data).toMatchObject({ latitude: 33.45, longitude: -88.8 });
  }, 20_000);

  test('a page that is no longer the search form fails the run', async () => {
    const http = {
      request: async () => response('', 404),
      text: async () => '<html>maintenance</html>',
    };
    await expect(usdaResales.pull({ http })).rejects.toThrow('not the USDA search page');
  });
});

const dlbaRow = (over = {}) => ({
  property_name: '14191 Rochelle',
  property_id: '9446330',
  price: '85000',
  short_description: '\r\n\r\nRenovated bungalow.',
  minimum_offer: '1000',
  city: 'Detroit',
  district: 'District 4',
  area: '864',
  bedrooms: '3',
  bathrooms: '1',
  marketable_feature: 'None',
  state: 'MI',
  zipcode: '48205',
  neighbourhood: 'Mapleridge',
  property_identifier: '14191-rochelle',
  name: 'Rehabbed & Ready',
  latitude: '42.42324595664005',
  longitude: '-82.97717330654179',
  category_type: 'List Only',
  new_price: '',
  file_path:
    'https://s3.us-east-2.amazonaws.com/dlba-production-bucket/property_images/9446330/a.jpg',
  ...over,
});
const dlbaPage = (page, last, rows) =>
  `<script>var x = 1; listingsdata = ${JSON.stringify({
    pagination: { total: '3', per_page: 15, current_page: page, last_page: last },
    listings: rows,
  })}; var markerlist = {"listings":[]};</script>`;

describe('Detroit Land Bank', () => {
  test('the embedded listings become for-sale homes credited to the land bank', () => {
    const data = parseListingsData(dlbaPage(1, 1, [dlbaRow()]));
    expect(data.pagination.last_page).toBe(1);
    const a = normaliseItem(dlbaItem(data.listings[0]));
    expect(a).toMatchObject({
      externalId: 'detroit-land-bank:9446330',
      title: '14191 Rochelle, Detroit, MI 48205',
      url: 'https://buildingdetroit.org/properties/14191-rochelle',
      summary: 'Renovated bungalow.',
    });
    expect(a.data).toMatchObject({
      isRental: false,
      price: 85000,
      bedrooms: 3,
      bathrooms: 1,
      squareFeet: 864,
      latitude: 42.42324595664005,
      longitude: -82.97717330654179,
      saleProgram: 'Rehabbed & Ready',
      isAuction: false,
      seller: 'Detroit Land Bank Authority',
      attribution: { office: 'Detroit Land Bank Authority' },
    });
    expect(a.tags).toEqual(
      expect.arrayContaining([
        'for-sale',
        'seller:detroit-land-bank',
        'status:active',
        'zip:48205',
      ]),
    );
    const auction = dlbaItem(
      dlbaRow({ name: 'Auction', category_type: 'Auction', marketable_feature: 'Under Contract' }),
    );
    expect(auction.data).toMatchObject({ isAuction: true, status: 'Under contract' });
    expect(parseListingsData('<html>no data</html>')).toBeNull();
  });

  test('pull walks every page and is complete', async () => {
    const fetched = [];
    const http = {
      request: async () => response('', 200),
      text: async (url) => {
        fetched.push(url);
        return url.includes('page=2')
          ? dlbaPage(2, 2, [dlbaRow({ property_id: '2', property_name: '1 B St' })])
          : dlbaPage(1, 2, [dlbaRow()]);
      },
    };
    const result = await detroitLandBank.pull({ http });
    expect(fetched).toEqual([
      'https://buildingdetroit.org/properties',
      'https://buildingdetroit.org/properties?page=2',
    ]);
    expect(result.complete).toBe(true);
    expect(result.items).toHaveLength(2);
  }, 20_000);
});

describe('AppFolio placeholder photos', () => {
  test('the "no photo" image is not stored as a photo', () => {
    const uid = '7aafdf55-0d3e-4c6c-b74f-1e8f5a86a733';
    const html = `<div class="listing-item result js-listing-item" id="listing_1">
      <a href="/listings/detail/${uid}"><img data-original="https://listings.cdn.appfolio.com/listings/assets/listings/packs/static/rental_listing/no_photo-53be9d9d39cbb1b27d98.png" /></a>
      <p><span class="u-pad-rm js-listing-address">1 Main St, Felton, CA 95018</span></p>
    </div>`;
    const [item] = parseAppfolio(html, { subdomain: 'co', company: '' }).items;
    expect(item.data.photos).toEqual([]);
    expect(item.imageUrl).toBeNull();
  });
});

describe('Buildium seeds', () => {
  test('Boston and New York come first, and every subdomain is unique', () => {
    const subs = BUILDIUM_COMPANIES.map((c) => c.subdomain);
    expect(new Set(subs).size).toBe(subs.length);
    const per = (m) => BUILDIUM_COMPANIES.filter((c) => c.metro === m).length;
    expect(per('Boston')).toBeGreaterThanOrEqual(30);
    expect(per('New York')).toBeGreaterThanOrEqual(20);
    expect(per('SF Bay Area')).toBeGreaterThanOrEqual(40);
    for (const m of ['Chicago', 'Miami', 'Atlanta', 'Detroit', 'Tampa']) {
      expect(per(m), m).toBeGreaterThan(0);
    }
    for (const s of subs) expect(s).toMatch(/^[a-z0-9][a-z0-9-]{0,62}$/);
  });
});

describe('Ruuster Bay Area summary walks', () => {
  test('every Bay Area county is searched for rent and for sale, refreshed every 6 hours', () => {
    const sources = new Map(ruuster.defaultSources.map((s) => [s.slug, s]));
    for (const key of BAY_AREA) {
      const rent = sources.get(`ruuster-${key}-rentals`);
      expect(rent, key).toBeTruthy();
      expect(rent.cadenceMinutes).toBeLessThanOrEqual(360);
      expect(rent.refresh).toBe(true);
    }
    const sales = [
      ...BAY_AREA.filter((k) => !['alameda-county', 'santa-clara-county'].includes(k)).map(
        (k) => `ruuster-${k}-homes-for-sale`,
      ),
      'ruuster-oakland-homes-for-sale',
      'ruuster-san-jose-homes',
    ];
    for (const slug of sales) {
      const s = sources.get(slug);
      expect(s, slug).toBeTruthy();
      expect(s.cadenceMinutes).toBeLessThanOrEqual(360);
      expect(s.refresh).toBe(true);
      expect(s.config.details).toBe(false);
      const label = JSON.parse(parseSearch(s.config.savedSearchUrl).params.get('address')).label;
      expect(label).toMatch(/, CA$/);
    }
    expect(
      JSON.parse(
        parseSearch(sources.get('ruuster-san-jose-homes').config.savedSearchUrl).params.get(
          'address',
        ),
      ).label,
    ).toBe('Santa Clara, CA');
  });

  test('cards are joined to map coordinates without a request per listing', async () => {
    expect(cityLine('Mill Valley, CA 94941')).toEqual({
      city: 'Mill Valley',
      state: 'CA',
      postalCode: '94941',
    });
    expect(cityLine('nowhere')).toEqual({});
    const card = (n) => ({
      id: `u${n}`,
      mlsRecordId: `M${n}`,
      firstAddress: `${n} Elm St`,
      secondAddress: 'Novato, CA 94947',
      price: 900000 + n,
      status: 'Active',
      type: 'Residential',
      isRental: false,
      bedrooms: 3,
      bathrooms: 2,
      square: 1400,
      media: [`https://ruuster-public.s3.amazonaws.com/x/${n}.jpeg`],
    });
    const asked = [];
    const http = {
      request: async () => response('', 404),
      json: async (url) => {
        const u = new URL(url);
        asked.push(`${u.pathname}${u.searchParams.get('view') ? ' map' : ''}`);
        if (u.pathname === '/api/listings/u2')
          return { id: 'u2', location: { coordinates: [38.2, -122.6] } };
        if (u.searchParams.get('view') === 'map') {
          return {
            records: [{ id: 'u1', location: { coordinates: [38.1, -122.5] } }],
            totalCount: 2,
          };
        }
        return { records: [card(1), card(2)], totalCount: 2 };
      },
    };
    const result = await ruuster.pull({
      config: {
        ...ruuster.defaults,
        details: false,
        savedSearchUrl: metroSearch(MARIN, { rental: false }),
      },
      http,
      deadline: Date.now() + 60_000,
      // u1 is already stored with its type and details; u2 has never been seen.
      previous: async (ids) =>
        new Map(
          ids
            .filter((id) => id.includes(':M1:'))
            .map((id) => [id, { propertyType: 'house', detailVersion: 2 }]),
        ),
    });
    expect(result.complete).toBe(true);
    // One list page, one map page, and a detail request only for the card the map missed.
    expect(asked).toEqual(['/api/listings', '/api/listings map', '/api/listings/u2']);
    const [a, b] = result.items.map(normaliseItem);
    expect(a.data).toMatchObject({
      city: 'Novato',
      state: 'CA',
      postalCode: '94947',
      latitude: 38.1,
      longitude: -122.5,
      isRental: false,
      price: 900001,
      propertyType: 'house',
    });
    expect(a.tags).toEqual(expect.arrayContaining(['for-sale', 'zip:94947', 'city:novato']));
    expect(b.data.latitude).toBe(38.2);
  });
});

describe('Ruuster summary walks type their listings', () => {
  const card = (n, extra = {}) => ({
    id: `u${n}`,
    mlsRecordId: `M${n}`,
    firstAddress: `${n} Elm St`,
    secondAddress: 'Novato, CA 94947',
    price: 900000 + n,
    status: 'Active',
    type: 'Residential',
    isRental: false,
    media: [`https://ruuster-public.s3.amazonaws.com/x/${n}.jpeg`],
    ...extra,
  });
  const detail = (n) => ({
    ...card(n),
    subType: n % 2 ? 'Condominium' : 'SingleFamilyResidence',
    unifiedSubtype: n % 2 ? 'condo' : 'house',
    bedrooms: 3,
    bathrooms: 2,
    yearBuilt: 1990,
    description: `Listing ${n} remarks`,
    onMarketTimestamp: '2026-12-01T10:00:00.000Z',
    location: { coordinates: [38.1, -122.5] },
    mlsComplianceInfo: { agentName: 'A. Agent', brokerage: 'B Realty', mlsName: 'BAREIS' },
  });
  function walk({ cards, stored = new Map(), budget = 150, detailBudget } = {}) {
    const asked = [];
    const http = {
      request: async () => response('', 404),
      json: async (url) => {
        const u = new URL(url);
        if (u.pathname.startsWith('/api/listings/')) {
          const id = u.pathname.split('/').pop();
          asked.push(id);
          return detail(Number(id.slice(1)));
        }
        if (u.searchParams.get('view') === 'map') {
          return {
            records: cards.map((c) => ({ id: c.id, location: { coordinates: [38, -122] } })),
            totalCount: cards.length,
          };
        }
        const page = Number(u.searchParams.get('page'));
        return { records: cards.slice((page - 1) * 10, page * 10), totalCount: cards.length };
      },
    };
    const lookups = [];
    return ruuster
      .pull({
        config: {
          ...ruuster.defaults,
          ...saleConfigOf('ruuster-marin-county-homes-for-sale'),
          ...(detailBudget === undefined ? {} : { detailBudget }),
        },
        http,
        budget,
        deadline: Date.now() + 60_000,
        previous: async (ids) => {
          lookups.push(ids);
          return new Map(ids.filter((id) => stored.has(id)).map((id) => [id, stored.get(id)]));
        },
      })
      .then((result) => ({ result, asked, lookups, items: result.items.map(normaliseItem) }));
  }
  const saleConfigOf = (slug) => ruuster.defaultSources.find((s) => s.slug === slug).config;

  test('the summary walks are in summary mode with their own detail budget', () => {
    for (const s of ruuster.defaultSources.filter((x) => x.config.details === false))
      expect(s.config.detailBudget).toBeGreaterThan(150);
  });

  test('an untyped listing gets one detail request and comes back typed with its details', async () => {
    const { asked, items, lookups } = await walk({ cards: [card(1), card(2)] });
    expect(asked).toEqual(['u1', 'u2']);
    expect(lookups).toHaveLength(1);
    const [condo, house] = items;
    expect(condo.data).toMatchObject({
      propertyType: 'condo',
      bedrooms: 3,
      bathrooms: 2,
      description: 'Listing 1 remarks',
      attribution: { agent: 'A. Agent', mls: 'BAREIS' },
    });
    expect(condo.summary).toBe('Listing 1 remarks');
    expect(typeof condo.data.detailedAt).toBe('string');
    expect(house.data.propertyType).toBe('house');
    expect(house.tags).toContain('property-type:house');
  });

  test('a listing already stored typed costs no detail request, and keeps its type', async () => {
    const first = await walk({ cards: [card(1), card(2)] });
    const stored = new Map(first.items.map((it) => [it.externalId, JSON.stringify(it.data)]));
    // The same listings, a price cut later, read again in summary mode.
    const again = await walk({
      cards: [card(1, { price: 800000 }), card(2, { status: 'Pending' })],
      stored,
    });
    expect(again.asked).toEqual([]);
    const [condo, house] = again.items;
    expect(condo.data).toMatchObject({
      propertyType: 'condo',
      price: 800000,
      bedrooms: 3,
      yearBuilt: 1990,
      attribution: { agent: 'A. Agent', brokerage: 'B Realty' },
    });
    expect(condo.data.detailedAt).toBe(first.items[0].data.detailedAt);
    expect(condo.summary).toBe('Listing 1 remarks');
    expect(condo.publishedAt).toEqual(first.items[0].publishedAt);
    expect(condo.tags).toContain('property-type:condo');
    // The card's own facts still win: the new status, not the stored one.
    expect(house.data.status).toBe('Pending');
    expect(house.tags).toEqual(expect.arrayContaining(['status:pending', 'property-type:house']));
    expect(house.tags).not.toContain('status:active');
  });

  test('a listing looked up once but still untyped is not looked up again', async () => {
    const stored = new Map([
      [
        listingKey(card(1)),
        { propertyType: null, detailedAt: '2026-12-14T00:00:00Z', detailVersion: 2 },
      ],
    ]);
    const { asked } = await walk({ cards: [card(1)], stored });
    expect(asked).toEqual([]);
  });

  test('a listing detailed before property details were kept is looked up once more', async () => {
    const stored = new Map([
      [listingKey(card(1)), { propertyType: 'house', detailedAt: '2026-12-14T00:00:00Z' }],
    ]);
    const { asked, items } = await walk({ cards: [card(1)], stored });
    expect(asked).toHaveLength(1);
    expect(items[0].data.detailVersion).toBe(2);
  });

  test('the budget caps detail requests; the walk still completes and the rest wait', async () => {
    const cards = Array.from({ length: 12 }, (_, n) => card(n + 1));
    const { asked, items, result } = await walk({ cards, detailBudget: 3 });
    expect(asked).toHaveLength(3);
    expect(items).toHaveLength(12);
    expect(result.complete).toBe(true);
    expect(items.filter((it) => it.data.propertyType).length).toBe(3);
    expect(items[5].data.propertyType).toBe(null);
  });

  test('a relisted row is not carried as retired', () => {
    const live = normaliseItem(
      keepStored(
        toItem(
          { ...card(1), location: { coordinates: [38, -122] } },
          parseSearch(metroSearch(MARIN, { rental: false })),
        ),
        {
          propertyType: 'condo',
          status: 'Off market',
          discontinued: true,
          offMarketAt: '2026-12-01T00:00:00Z',
        },
      ),
    );
    expect(live.data.status).toBe('Active');
    expect(live.data.discontinued).toBeUndefined();
    expect(live.data.propertyType).toBe('condo');
  });
});

describe('registration', () => {
  test('both government sellers are registered in housing with one source each', () => {
    for (const name of ['usda-resales', 'detroit-land-bank']) {
      const a = adapterByName(name);
      expect(a.collection).toBe('housing');
      expect(a.kinds).toEqual(['property-listing']);
      expect(a.defaultSources).toHaveLength(1);
      expect(typeof a.retire).toBe('function');
    }
  });
});
