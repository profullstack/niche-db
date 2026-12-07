import { describe, expect, test } from 'bun:test';

import {
  fiscalYearOf,
  toItem as fmrItem,
  hudFairMarketRents,
  rent,
  statesOf,
} from '../packages/adapters/src/hud-fmr.js';
import { adapterByName } from '../packages/adapters/src/index.js';
import {
  bblOf,
  daysBefore,
  PORTAL_KEYS,
  PORTALS,
  point,
  price,
  toItem,
  useOf,
  usPropertySales,
  zip5,
} from '../packages/adapters/src/us-property-sales.js';
import { normaliseItem } from '../packages/core/src/adapter.js';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';
const { COLLECTIONS, DEFAULT_FEEDS } = await import('../packages/core/src/seed.js');

/* Rows as the portals returned them on 2026-12-07, names included, because
 * the point of half these tests is that the names do not come out. */
const CT_ROW = {
  serialnumber: '2401650',
  listyear: '2024',
  daterecorded: '2025-09-30T00:00:00.000',
  town: 'Stamford',
  address: '45 CEDAR STREET #6',
  assessedvalue: '126670',
  saleamount: '950000',
  salesratio: '0.1333',
  propertytype: 'Commercial',
  nonusecode: '25 - Other',
  remarks: 'MULTIPLE PARCEL SALE PER JOHN Q PUBLIC',
  geo_coordinates: { type: 'Point', coordinates: [-73.53488, 41.04254] },
};

const ALLEGHENY_ROW = {
  PARID: '0124D00012000000',
  FULL_ADDRESS: '6405 OLIVANT ST, PITTSBURGH, PA 15206',
  PROPERTYCITY: 'PITTSBURGH',
  PROPERTYZIP: 15206,
  MUNIDESC: '12th Ward - PITTSBURGH',
  RECORDDATE: '2026-09-18',
  SALEDATE: '2026-09-16',
  PRICE: 125000.0,
  SALEDESC: 'VALID SALE',
  INSTRTYPDESC: 'DEED',
  CLASSDESC: 'RESIDENTIAL',
  USEDESC: 'SINGLE FAMILY',
  LAT: 40.47180275093904,
  LONG: -79.90296224,
};

const NYC_ROW = {
  borough: '1',
  neighborhood: 'ALPHABET CITY',
  building_class_category: '07 RENTALS - WALKUP APARTMENTS',
  block: '372',
  lot: '9',
  building_class_at_time_of: 'C7',
  address: '272 EAST 3 STREET',
  zip_code: '10009',
  residential_units: '8',
  commercial_units: '1',
  total_units: '9',
  land_square_feet: '2,021',
  gross_square_feet: '7129',
  year_built: '1900',
  sale_price: '4250000',
  sale_date: '2026-10-30T00:00:00.000',
};

const item = (key, row) => toItem(PORTALS[key].record(row), PORTALS[key]);

describe('use, from the record’s own class', () => {
  test('reads each jurisdiction’s wording', () => {
    expect(useOf('Residential')).toBe('residential');
    expect(useOf('Commercial')).toBe('commercial');
    expect(useOf('Industrial')).toBe('industrial');
    expect(useOf('Apartments')).toBe('residential');
    expect(useOf('Vacant Land')).toBe('land');
    expect(useOf('RENTALS - WALKUP APARTMENTS')).toBe('residential');
    expect(useOf('ONE FAMILY DWELLINGS')).toBe('residential');
    expect(useOf('OFFICE BUILDINGS')).toBe('commercial');
    expect(useOf('STORE BUILDINGS')).toBe('commercial');
    expect(useOf('WAREHOUSES')).toBe('industrial');
    expect(useOf('FACTORIES')).toBe('industrial');
  });

  test('the specific word wins over the general one', () => {
    // Land that is zoned commercial is land; a condo that is an office is commercial.
    expect(useOf('COMMERCIAL VACANT LAND')).toBe('land');
    expect(useOf('TAX CLASS 1 VACANT LAND')).toBe('land');
    expect(useOf('COMMERCIAL CONDOS')).toBe('commercial');
    expect(useOf('CONDO OFFICE BUILDINGS')).toBe('commercial');
    expect(useOf('CONDO WAREHOUSES/FACTORY/INDUS')).toBe('industrial');
    expect(useOf('Mixed Use')).toBe('mixed');
  });

  test('a class nobody mapped is other, and no class is nothing', () => {
    expect(useOf('Public Utility')).toBe('other');
    expect(useOf('AGRICULTURAL')).toBe('other');
    expect(useOf(null)).toBeNull();
    expect(useOf('')).toBeNull();
    expect(useOf('  ')).toBeNull();
  });
});

describe('the small parsers', () => {
  test('a missing price is not a sale for nothing', () => {
    expect(price(null)).toBeNull();
    expect(price('')).toBeNull();
    expect(price('0')).toBeNull();
    expect(price('950000')).toBe(950000);
    expect(price(125000.0)).toBe(125000);
    expect(price('$1,250,000')).toBe(1250000);
  });

  test('a point must be a real one inside the country', () => {
    expect(point(41.04, -73.53)).toEqual({ lat: 41.04, lon: -73.53 });
    expect(point(null, null)).toBeNull();
    expect(point(0, 0)).toBeNull();
    expect(point('REDACTED', -73.5)).toBeNull();
    // Swapped coordinates are the usual portal mistake.
    expect(point(-73.53, 41.04)).toBeNull();
  });

  test('ZIP codes', () => {
    expect(zip5(15206)).toBe('15206');
    expect(zip5('191353201')).toBe('19135');
    expect(zip5('00000')).toBeNull();
    expect(zip5(null)).toBeNull();
  });

  test('a New York lot number', () => {
    expect(bblOf('1', '372', '9')).toBe('1003720009');
    expect(bblOf('5', '7013', '53')).toBe('5070130053');
    expect(bblOf('9', '1', '1')).toBeNull();
    expect(bblOf('1', null, '9')).toBeNull();
  });

  test('days before', () => {
    expect(daysBefore('2026-10-15', 45)).toBe('2026-08-31');
  });
});

describe('a Connecticut commercial sale', () => {
  const it = item('connecticut', CT_ROW);

  test('has the shape the England and Wales rows have', () => {
    expect(it.kind).toBe('property-sale');
    expect(it.title).toBe('$950,000 — Commercial, Stamford, CT');
    expect(it.publishedAt).toBe('2025-09-30');
    expect(it.data.price).toBe(950000);
    expect(it.data.currency).toBe('USD');
    expect(it.data.soldOn).toBe('2025-09-30');
    expect(it.data.propertyType).toBe('Commercial');
    expect(it.data.place).toMatchObject({
      country: 'US',
      state: 'CT',
      city: 'Stamford',
      address: '45 CEDAR STREET #6',
    });
    expect(it.data.source).toContain('Connecticut');
    expect(it.data.licence).toContain('Public Domain');
  });

  test('is findable as commercial, by state and city, and on the map', () => {
    expect(it.data.use).toBe('commercial');
    expect(it.tags).toEqual(
      expect.arrayContaining([
        'us',
        'housing',
        'property-sale',
        'use:commercial',
        'state:ct',
        'city:stamford',
      ]),
    );
    expect(it.data.place.lat).toBe(41.04254);
    expect(it.data.place.lon).toBe(-73.53488);
  });

  test('does not carry the free-text remarks', () => {
    expect(JSON.stringify(it)).not.toContain('JOHN Q PUBLIC');
  });

  test('a row without coordinates has no point rather than a zero one', () => {
    const { geo_coordinates: _, ...rest } = CT_ROW;
    const bare = item('connecticut', rest);
    expect('lat' in bare.data.place).toBe(false);
    expect('lon' in bare.data.place).toBe(false);
  });

  test('a row without a class has no use at all', () => {
    const { propertytype: _, ...rest } = CT_ROW;
    const bare = item('connecticut', rest);
    expect('use' in bare.data).toBe(false);
    expect(bare.tags.some((t) => t.startsWith('use:'))).toBe(false);
  });
});

describe('an Allegheny County sale', () => {
  const it = item('allegheny', ALLEGHENY_ROW);

  test('address, city, ZIP, class and point', () => {
    expect(it.title).toBe('$125,000 — Single Family, Pittsburgh, PA');
    expect(it.data.place).toMatchObject({
      state: 'PA',
      city: 'Pittsburgh',
      address: '6405 OLIVANT ST',
      postcode: '15206',
      lat: 40.47180275093904,
      lon: -79.90296224,
    });
    expect(it.data.use).toBe('residential');
    expect(it.data.saleValidity).toBe('VALID SALE');
    expect(it.tags).toEqual(
      expect.arrayContaining(['use:residential', 'state:pa', 'city:pittsburgh', 'zip:15206']),
    );
    expect(it.data.licence).toContain('CC0');
  });

  test('vacant land is land whatever class it sits in', () => {
    const land = item('allegheny', { ...ALLEGHENY_ROW, USEDESC: 'VACANT LAND' });
    expect(land.data.use).toBe('land');
  });

  test('a sale with no price is not published', () => {
    expect(item('allegheny', { ...ALLEGHENY_ROW, PRICE: null })).toBeNull();
  });

  test('the query asks for no name column', () => {
    const url = decodeURIComponent(
      PORTALS.allegheny.pageUrl({
        since: '2026-09-01',
        until: '2026-12-07',
        limit: 1000,
        offset: 0,
        minPrice: 1000,
      }),
    );
    expect(url).not.toMatch(/owner|grantor|grantee|buyer|seller/i);
    expect(url).toContain(`"SALEDATE">='2026-09-01'`);
  });
});

describe('a New York City sale', () => {
  const it = item('nyc', NYC_ROW);

  test('category code is dropped and the use read from the words', () => {
    expect(it.title).toBe('$4.25m — Rentals - Walkup Apartments, New York, NY');
    expect(it.data.use).toBe('residential');
    expect(it.data.propertyClass).toBe('RENTALS - WALKUP APARTMENTS');
    expect(it.data.bbl).toBe('1003720009');
    expect(it.data.place).toMatchObject({
      city: 'New York',
      area: 'Manhattan',
      neighbourhood: 'Alphabet City',
      postcode: '10009',
    });
    expect(it.tags).toEqual(
      expect.arrayContaining([
        'state:ny',
        'city:new-york',
        'zip:10009',
        'area:manhattan',
        'usd-million-plus',
      ]),
    );
    // Sterling's feed keys on `million-plus`; a dollar million is a different thing.
    expect(it.tags).not.toContain('million-plus');
  });

  test('the lot is located from PLUTO, and a failed lookup costs only the point', async () => {
    const records = [PORTALS.nyc.record(NYC_ROW)];
    await PORTALS.nyc.locate(records, {
      getJson: async () => [
        { bbl: '1003720009.00000000', latitude: '40.7222', longitude: '-73.9830' },
      ],
      log() {},
    });
    expect(records[0].at).toEqual({ lat: 40.7222, lon: -73.983 });

    const again = [PORTALS.nyc.record(NYC_ROW)];
    await PORTALS.nyc.locate(again, {
      getJson: async () => {
        throw new Error('503');
      },
      log() {},
    });
    expect(again[0].at).toBeNull();
    expect(toItem(again[0], PORTALS.nyc)).not.toBeNull();
  });
});

describe('no personal names, on any portal', () => {
  test('no query selects one and no item carries the raw row', () => {
    for (const key of PORTAL_KEYS) {
      const url = decodeURIComponent(
        PORTALS[key].pageUrl({
          since: null,
          until: '2026-12-07',
          limit: 1000,
          offset: 0,
          minPrice: 1000,
        }),
      );
      expect(url).not.toMatch(/owner|grantor|grantee|buyer|seller|name/i);
    }
    // Even if a portal sent the columns anyway, a record is rebuilt field by field.
    const leaky = {
      ...ALLEGHENY_ROW,
      OWNERNAME: 'JANE DOE',
      buyer_name: 'JANE DOE',
      seller_name: 'JOHN ROE',
      grantors: 'JOHN ROE',
    };
    const out = JSON.stringify(item('allegheny', leaky));
    expect(out).not.toContain('JANE DOE');
    expect(out).not.toContain('JOHN ROE');
    expect('raw' in item('allegheny', leaky).data).toBe(false);
  });

  test('every portal names its source and licence', () => {
    for (const key of PORTAL_KEYS) {
      expect(PORTALS[key].source).toBeTruthy();
      expect(PORTALS[key].licence).toBeTruthy();
      expect(PORTALS[key].state).toMatch(/^[A-Z]{2}$/);
    }
  });
});

describe('the walk', () => {
  const fakeHttp = (pages) => {
    const urls = [];
    return {
      urls,
      async json(url) {
        urls.push(decodeURIComponent(url).replace(/\+/g, ' '));
        return pages.shift() ?? [];
      },
    };
  };

  const drain = async (gen) => {
    const items = [];
    for (;;) {
      const { value, done } = await gen.next();
      if (done) return { items, outcome: value };
      expect(value.cursor).toBeUndefined();
      items.push(...value.items);
    }
  };

  test('a first run reads newest first with no date floor, and ends on a cursor', async () => {
    const http = fakeHttp([[CT_ROW]]);
    const { items, outcome } = await drain(
      usPropertySales.pull({ config: { portal: 'connecticut' }, cursor: {}, http, log() {} }),
    );
    expect(items).toHaveLength(1);
    expect(http.urls[0]).toContain('daterecorded DESC');
    expect(http.urls[0]).not.toContain('daterecorded >=');
    expect(outcome.cursor).toEqual({ since: '2025-09-30' });
  });

  test('a later run re-reads an overlap behind its cursor', async () => {
    const http = fakeHttp([[]]);
    const { outcome } = await drain(
      usPropertySales.pull({
        config: { portal: 'connecticut' },
        cursor: { since: '2025-09-30' },
        http,
        log() {},
      }),
    );
    expect(http.urls[0]).toContain("daterecorded >= '2025-08-16'");
    // Nothing new: the cursor stays where it was rather than going backwards.
    expect(outcome.cursor).toEqual({ since: '2025-09-30' });
  });

  test('an unknown portal is an error that says which exist', async () => {
    const gen = usPropertySales.pull({ config: { portal: 'atlantis' }, cursor: {}, log() {} });
    await expect(gen.next()).rejects.toThrow(/connecticut/);
  });
});

describe('HUD Fair Market Rents', () => {
  const FEATURE = {
    attributes: {
      FMR_CODE: 'METRO42100M42100',
      FMR_AREANAME: 'Santa Cruz-Watsonville, CA MSA',
      FMR_0BDR: 3179,
      FMR_1BDR: 3298,
      FMR_2BDR: 4214,
      FMR_3BDR: 5377,
      FMR_4BDR: 5659,
    },
    centroid: { x: -122.00192306258498, y: 37.05637021438017 },
  };

  test('the fiscal year of an edit', () => {
    expect(fiscalYearOf(1759276162016)).toBe(2026); // 2025-09-30
    expect(fiscalYearOf(Date.UTC(2026, 2, 1))).toBe(2026);
    expect(fiscalYearOf(Date.UTC(2026, 7, 20))).toBe(2027);
    expect(fiscalYearOf(null)).toBeNull();
    expect(fiscalYearOf('nonsense')).toBeNull();
  });

  test('states of an area name', () => {
    expect(statesOf('Santa Cruz-Watsonville, CA MSA')).toEqual(['CA']);
    expect(statesOf('Washington-Arlington-Alexandria, DC-VA-MD HUD Metro FMR Area')).toEqual([
      'DC',
      'VA',
      'MD',
    ]);
    expect(statesOf('Santa Cruz County, AZ')).toEqual(['AZ']);
    expect(statesOf('Nowhere')).toEqual([]);
  });

  test('an empty rent is not a free home', () => {
    expect(rent(null)).toBeNull();
    expect(rent(0)).toBeNull();
    expect(rent(4214)).toBe(4214);
  });

  test('an area becomes a rent statistic on the map', () => {
    const it = fmrItem(FEATURE, 2026);
    expect(it.kind).toBe('housing-statistic');
    expect(it.externalId).toBe('hud-fmr-METRO42100M42100-fy2026');
    expect(it.title).toContain('$4,214/month');
    expect(it.publishedAt).toBe('2025-10-01');
    expect(it.tags).toEqual(expect.arrayContaining(['rent', 'us', 'state:ca', 'fair-market-rent']));
    expect(it.data.rents).toEqual({
      studio: 3179,
      oneBedroom: 3298,
      twoBedroom: 4214,
      threeBedroom: 5377,
      fourBedroom: 5659,
    });
    expect(it.data.measure.value).toBe(4214);
    expect(it.data.place.lat).toBeCloseTo(37.056, 2);
    expect(it.data.licence).toContain('Public domain');
    expect(normaliseItem(it)).not.toBeNull();
  });

  test('no two-bedroom figure, or no year, is no row', () => {
    expect(fmrItem({ attributes: { ...FEATURE.attributes, FMR_2BDR: null } }, 2026)).toBeNull();
    expect(fmrItem(FEATURE, null)).toBeNull();
  });
});

describe('where they sit', () => {
  test('both adapters are registered in the existing housing collection', () => {
    expect(adapterByName('us-property-sales')).toBe(usPropertySales);
    expect(adapterByName('hud-fair-market-rents')).toBe(hudFairMarketRents);
    expect(usPropertySales.collection).toBe('housing');
    expect(hudFairMarketRents.collection).toBe('housing');
    expect(COLLECTIONS.filter((c) => c.slug === 'housing')).toHaveLength(1);
  });

  test('one source per jurisdiction', () => {
    expect(usPropertySales.defaultSources.map((s) => s.slug)).toEqual(
      PORTAL_KEYS.map((k) => `us-property-sales-${k}`),
    );
    for (const s of usPropertySales.defaultSources) expect(PORTALS[s.config.portal]).toBeTruthy();
  });

  test('the collection says what it now holds, and has the feeds', () => {
    const housing = COLLECTIONS.find((c) => c.slug === 'housing');
    expect(housing.description).toContain('commercial');
    expect(housing.description).toContain('US property sales');
    const feeds = Object.fromEntries(
      DEFAULT_FEEDS.filter((f) => f.collection === 'housing').map((f) => [f.slug, f]),
    );
    expect(feeds['us-property-sales'].query).toEqual({ kinds: ['property-sale'], tags: ['us'] });
    expect(feeds['commercial-property-sales'].query.tags).toContain('use:commercial');
    expect(feeds.rents.query).toEqual({ kinds: ['housing-statistic'], tags: ['rent'] });
  });

  test('items survive normalisation with their tags intact', () => {
    const n = normaliseItem(item('connecticut', CT_ROW));
    expect(n.tags).toContain('use:commercial');
    expect(n.tags).toContain('state:ct');
  });
});
