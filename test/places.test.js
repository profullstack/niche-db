import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Hono } from 'hono';
import {
  ALL_STATES,
  classifyPlace,
  GEOFABRIK_US,
  geometryCentre,
  osmiumFilters,
  PLACE_CATEGORY_SLUGS,
  placeItem,
  placeRecord,
  removedPlaceItem,
} from '../packages/core/src/places.js';
import { migratedPglite, pgliteSql } from './helpers/pglite.js';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
// Dumps go under the worktree, not the OS temp dir.
const dataDir = join(process.cwd(), '.tmp-places-test');
process.env.INGEST_DATA_DIR ??= dataDir;
const { osmPlaces } = await import('../packages/adapters/src/osm-places.js');
const { placesSummary } = await import('../packages/db/src/places.js');
const { parseSummaryQuery, registerPlaces } = await import('../apps/web/src/routes/places.js');

describe('OSM place categories', () => {
  test('maps the brief’s tags and ignores everything else', () => {
    expect(classifyPlace({ shop: 'supermarket' })).toEqual({
      category: 'grocery',
      type: 'shop=supermarket',
    });
    expect(classifyPlace({ amenity: 'fast_food' }).category).toBe('restaurant');
    expect(classifyPlace({ amenity: 'pub' }).category).toBe('bar');
    expect(classifyPlace({ leisure: 'playground' }).category).toBe('park');
    expect(classifyPlace({ amenity: 'atm' }).category).toBe('bank');
    expect(classifyPlace({ shop: 'books' }).category).toBe('shopping');
    expect(classifyPlace({ leisure: 'sports_centre' }).category).toBe('fitness');
    expect(classifyPlace({ amenity: 'arts_centre' }).category).toBe('entertainment');
    expect(classifyPlace({ amenity: 'parking' })).toBeNull();
    expect(classifyPlace({ shop: 'car' })).toBeNull();
    // First category in priority order wins when two apply.
    expect(classifyPlace({ shop: 'bakery', amenity: 'cafe' }).category).toBe('grocery');
    expect(PLACE_CATEGORY_SLUGS).toHaveLength(13);
  });
  test('osmium filters cover every tag once', () => {
    const f = osmiumFilters();
    expect(f).toContain(
      'nwr/amenity=restaurant,fast_food,food_court,cafe,bar,pub,school,kindergarten,pharmacy,clinic,doctors,hospital,dentist,bank,atm,library,cinema,theatre,arts_centre',
    );
    expect(f.find((x) => x.startsWith('nwr/shop='))).toContain('department_store');
    expect(f.find((x) => x.startsWith('nwr/leisure='))).toContain('nature_reserve');
  });
  test('every state the builder walks has a Geofabrik extract', () => {
    for (const s of ALL_STATES) expect(GEOFABRIK_US[s]).toBeTruthy();
    expect(new Set(ALL_STATES).size).toBe(ALL_STATES.length);
    expect(ALL_STATES[0]).toBe('ca');
  });
});

describe('geometry centre', () => {
  test('points, polygons, multipolygons', () => {
    expect(geometryCentre({ type: 'Point', coordinates: [-122.4506021, 37.7102213] })).toEqual({
      lat: 37.710221,
      lon: -122.450602,
    });
    const square = [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
      [0, 0],
    ];
    expect(geometryCentre({ type: 'Polygon', coordinates: [square] })).toEqual({ lat: 1, lon: 1 });
    const small = [
      [10, 10],
      [10.1, 10],
      [10.1, 10.1],
      [10, 10],
    ];
    expect(geometryCentre({ type: 'MultiPolygon', coordinates: [[small], [square]] })).toEqual({
      lat: 1,
      lon: 1,
    });
    expect(geometryCentre({ type: 'Point', coordinates: [500, 1] })).toBeNull();
    expect(geometryCentre(null)).toBeNull();
  });
});

describe('records and rows', () => {
  const feature = {
    type: 'Feature',
    id: 'n123',
    geometry: { type: 'Point', coordinates: [-122.45, 37.71] },
    properties: {
      shop: 'supermarket',
      name: 'Safeway',
      'addr:housenumber': '625',
      'addr:street': 'Monterey Blvd',
      'addr:city': 'San Francisco',
      'addr:postcode': '94127',
      brand: 'Safeway',
      opening_hours: 'Mo-Su 06:00-24:00',
    },
  };
  test('placeRecord keeps the compact fields', () => {
    const r = placeRecord(feature, 'CA');
    expect(r).toEqual({
      id: 'n123',
      name: 'Safeway',
      category: 'grocery',
      type: 'shop=supermarket',
      lat: 37.71,
      lon: -122.45,
      state: 'ca',
      address: { line: '625 Monterey Blvd', city: 'San Francisco', postcode: '94127', state: null },
      brand: 'Safeway',
      hours: 'Mo-Su 06:00-24:00',
    });
    expect(JSON.stringify(r).startsWith('{"id":"n123"')).toBe(true);
    expect(placeRecord({ ...feature, properties: { amenity: 'parking' } }, 'ca')).toBeNull();
    expect(placeRecord({ ...feature, id: 'x1' }, 'ca')).toBeNull();
  });
  test('placeItem: title, tags, data and licence', () => {
    const it = placeItem(placeRecord(feature, 'ca'), { extract: '20261207' });
    expect(it.externalId).toBe('osm-n123');
    expect(it.kind).toBe('place');
    expect(it.title).toBe('Safeway');
    expect(it.url).toBe('https://www.openstreetmap.org/node/123');
    expect(it.tags).toEqual(['places', 'category:grocery', 'state:ca', 'city:san-francisco']);
    expect(it.data).toMatchObject({
      name: 'Safeway',
      category: 'grocery',
      osmType: 'node',
      osmId: 123,
      lat: 37.71,
      lon: -122.45,
      extract: '20261207',
    });
    expect(it.data.licence.credit).toBe('© OpenStreetMap contributors');
    const unnamed = placeItem({
      id: 'w9',
      category: 'park',
      type: 'leisure=park',
      lat: 1,
      lon: 2,
      state: 'ny',
    });
    expect(unnamed.title).toBe('Park');
    expect(unnamed.tags).toContain('unnamed');
    expect(unnamed.url).toBe('https://www.openstreetmap.org/way/9');
    const gone = removedPlaceItem('r77', { extract: '20261214' });
    expect(gone).toMatchObject({ externalId: 'osm-r77', kind: 'place-removed' });
    expect(gone.data.lat).toBeUndefined();
  });
});

describe('osm-places adapter', () => {
  afterAll(async () => rm(dataDir, { recursive: true, force: true }));

  const rec = (id, name) =>
    JSON.stringify({
      id,
      name,
      category: 'cafe',
      type: 'amenity=cafe',
      lat: 37.7,
      lon: -122.4,
      state: 'ca',
    });

  async function drain(gen) {
    const batches = [];
    for (;;) {
      const { value, done } = await gen.next();
      if (done) return { batches, result: value };
      batches.push(value);
    }
  }
  function fakeHttp(manifest, files) {
    return {
      json: async () => manifest,
      download: async (url, path) => {
        await writeFile(path, gzipSync(files[url.split('/').pop()]));
        return { path, complete: true };
      },
    };
  }

  test('reads a state whole, then only its delta', async () => {
    const full = [rec('n1', 'A'), rec('n2', 'B'), rec('n3', 'C')].join('\n');
    const m1 = {
      version: 'v1',
      states: { ca: { version: 'v1', full: 'ca-v1.gz', delta: null, base: null } },
    };
    const run1 = await drain(
      osmPlaces.pull({
        config: {},
        cursor: {},
        http: fakeHttp(m1, { 'ca-v1.gz': full }),
        log: () => {},
      }),
    );
    const items1 = run1.batches.flatMap((b) => b.items);
    expect(items1.map((i) => i.externalId)).toEqual(['osm-n1', 'osm-n2', 'osm-n3']);
    expect(run1.result.cursor).toEqual({ done: { ca: 'v1' }, cur: null });

    const delta = [rec('n2', 'B renamed'), JSON.stringify({ id: 'n3', removed: true })].join('\n');
    const m2 = {
      version: 'v2',
      states: { ca: { version: 'v2', full: 'ca-v2.gz', delta: 'ca-v2.delta.gz', base: 'v1' } },
    };
    const run2 = await drain(
      osmPlaces.pull({
        config: {},
        cursor: run1.result.cursor,
        http: fakeHttp(m2, { 'ca-v2.delta.gz': delta }),
        log: () => {},
      }),
    );
    const items2 = run2.batches.flatMap((b) => b.items);
    expect(items2.map((i) => [i.externalId, i.kind, i.title])).toEqual([
      ['osm-n2', 'place', 'B renamed'],
      ['osm-n3', 'place-removed', 'Removed from OpenStreetMap (n3)'],
    ]);

    // Already current: nothing read.
    const run3 = await drain(
      osmPlaces.pull({
        config: {},
        cursor: run2.result.cursor,
        http: fakeHttp(m2, {}),
        log: () => {},
      }),
    );
    expect(run3.batches).toEqual([]);
    expect(run3.result.note).toContain('up to date');

    // A source two versions behind reads the full file, not a delta it has no base for.
    const run4 = await drain(
      osmPlaces.pull({
        config: {},
        cursor: { done: { ca: 'v0' } },
        http: fakeHttp(m2, { 'ca-v2.gz': full }),
        log: () => {},
      }),
    );
    expect(run4.batches.flatMap((b) => b.items)).toHaveLength(3);
  });
});

describe('places summary', () => {
  let pg;
  let sql;
  const one = async (text, values = []) => (await pg.query(text, values)).rows[0];
  beforeAll(async () => {
    pg = await migratedPglite();
    sql = pgliteSql(pg);
    const places = (
      await one("insert into collections(slug,name) values ('places','Places') returning id")
    ).id;
    const transit = (
      await one("insert into collections(slug,name) values ('transit','Transit') returning id")
    ).id;
    const ps = (
      await one(
        "insert into sources(collection_id,adapter,slug,name,enabled) values ($1,'osm-places','osm-places-us','OSM',true) returning id",
        [places],
      )
    ).id;
    const ts = (
      await one(
        "insert into sources(collection_id,adapter,slug,name,enabled) values ($1,'gtfs-stops','transit-stops-sfmta','Muni',true) returning id",
        [transit],
      )
    ).id;
    const add = (col, src, id, kind, title, data) =>
      pg.query(
        'insert into items (collection_id,source_id,external_id,kind,title,tags,data) values ($1,$2,$3,$4,$5,$6,$7)',
        [col, src, id, kind, title, [], JSON.stringify(data)],
      );
    // 46 Laura St, SF is 37.710221,-122.450602; 0.001 deg lat is about 111 m.
    await add(places, ps, 'osm-n1', 'place', 'Safeway', {
      name: 'Safeway',
      category: 'grocery',
      lat: 37.7112,
      lon: -122.4506,
    });
    await add(places, ps, 'osm-n2', 'place', 'Grocery', {
      name: null,
      category: 'grocery',
      lat: 37.7105,
      lon: -122.4506,
    });
    await add(places, ps, 'osm-n3', 'place', 'Far Cafe', {
      name: 'Far Cafe',
      category: 'cafe',
      lat: 37.75,
      lon: -122.45,
    });
    await add(places, ps, 'osm-n4', 'place-removed', 'Gone', {
      category: 'grocery',
      lat: 37.7103,
      lon: -122.4506,
      removed: true,
    });
    await add(places, ps, 'osm-n5', 'place', 'Balboa Park', {
      name: 'Balboa Park',
      category: 'park',
      lat: 37.714,
      lon: -122.448,
    });
    await add(transit, ts, 'sfmta-stop-1', 'transit-stop', 'Mission St & Laura (Muni)', {
      name: 'Mission St & Laura',
      mode: 'bus',
      modes: ['bus'],
      routes: [{ name: 'Mission', short: '14', color: '#E31837' }],
      lat: 37.7095,
      lon: -122.45,
      agency: 'San Francisco Municipal Transportation Agency',
      system: 'Muni',
    });
    await add(
      transit,
      ts,
      'bay-area-station-BALB',
      'transit-station',
      'Balboa Park (San Francisco Bay Area)',
      {
        name: 'Balboa Park',
        system: 'BART',
        place: { lat: 37.7215, lon: -122.4475 },
        lines: [{ route: 'Yellow-N', name: 'Yellow', color: '#FFFF33' }],
      },
    );
  });

  test('counts per category, nearest named first, removed places left out', async () => {
    const s = await placesSummary({ lat: 37.710221, long: -122.450602, radiusM: 800, db: sql });
    expect(s.categories.grocery.count).toBe(2);
    expect(s.categories.grocery.nearest.name).toBe('Safeway');
    expect(s.categories.grocery.nearest.distance_km).toBeCloseTo(0.11, 1);
    expect(s.categories.cafe).toEqual({ count: 0, nearest: null });
    expect(s.categories.park.count).toBe(1);
    expect(s.total).toBe(3);
    expect(Object.keys(s.categories)).toHaveLength(13);
  });
  test('transit: stops and rail stations nearest first', async () => {
    const s = await placesSummary({ lat: 37.710221, long: -122.450602, radiusM: 1600, db: sql });
    expect(s.transit.map((t) => [t.kind, t.name, t.mode])).toEqual([
      ['transit-stop', 'Mission St & Laura', 'bus'],
      ['transit-station', 'Balboa Park', 'rail'],
    ]);
    expect(s.transit[0].routes[0].short).toBe('14');
    expect(s.transit[1].routes[0]).toEqual({ name: 'Yellow', short: 'Yellow', color: '#FFFF33' });
    expect(s.transit[1].lat).toBe(37.7215);
  });
  test('the route validates and shapes the answer', async () => {
    expect(() => parseSummaryQuery({ lat: '37.7' })).toThrow('long is required');
    expect(() => parseSummaryQuery({ lat: '37.7', long: '-122', radius: '50' })).toThrow('radius');
    expect(parseSummaryQuery({ lat: '37.7', long: '-122' })).toMatchObject({
      radius: 0.8,
      radiusM: 800,
      transitLimit: 10,
    });
    expect(
      parseSummaryQuery({ lat: '37.7', long: '-122', unit: 'mi', radius: '0.5' }).radiusM,
    ).toBeCloseTo(804.672);
    const app = new Hono();
    registerPlaces(app, { summary: (q) => placesSummary({ ...q, db: sql }) });
    const res = await app.request(
      '/api/v1/places/summary?lat=37.710221&long=-122.450602&radius=0.8',
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.categories.grocery.count).toBe(2);
    expect(body.labels.grocery).toBe('Grocery');
    expect(body.licence.places.credit).toBe('© OpenStreetMap contributors');
    expect(body.transit[0].name).toBe('Mission St & Laura');
  });
});
