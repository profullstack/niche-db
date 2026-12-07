import { describe, expect, test } from 'bun:test';
import { AGENCIES } from '../packages/core/src/transit-agencies.js';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
const { csvRows } = await import('../packages/adapters/src/transit.js');
const { gtfsStops, routeMode, sortRoutes, stopsFromFeed } = await import(
  '../packages/adapters/src/transit-stops.js'
);

async function* lines(text) {
  for (const l of text.split('\n')) yield l;
}

describe('route modes', () => {
  test('GTFS route types, basic and extended', () => {
    expect(routeMode({ route_type: '3' })).toBe('bus');
    expect(routeMode({ route_type: '715' })).toBe('bus');
    expect(routeMode({ route_type: '4' })).toBe('ferry');
    expect(routeMode({ route_type: '1200' })).toBe('ferry');
    expect(routeMode({ route_type: '5' })).toBe('tram');
    expect(routeMode({ route_type: '0', route_long_name: 'Market & Wharves Streetcar' })).toBe(
      'tram',
    );
    expect(routeMode({ route_type: '0', route_long_name: 'Judah' })).toBe('light-rail');
    expect(routeMode({ route_type: '2' })).toBe('rail');
    expect(routeMode({ route_type: '1' })).toBe('rail');
    expect(routeMode({ route_type: '109' })).toBe('rail');
  });
  test('routes sort numerically by short name', () => {
    expect(
      sortRoutes([{ short: '49' }, { short: '8' }, { short: '14R' }, { short: '14' }]).map(
        (r) => r.short,
      ),
    ).toEqual(['8', '14', '14R', '49']);
  });
});

describe('stops from a feed', () => {
  AGENCIES['test-muni'] = {
    agency: 'Test Municipal Transit',
    system: 'Muni',
    city: 'bay-area',
    gtfs: 'https://example.test/gtfs.zip',
    licence: { name: 'Test terms', url: 'https://example.test/terms' },
    skipRouteTypes: [1],
  };
  const feed = {
    routes: csvRows(
      [
        'route_id,agency_id,route_short_name,route_long_name,route_type,route_color',
        '14,SFMTA,14,MISSION,3,e31837',
        'J,SFMTA,J,CHURCH,0,a96614',
        'F,SFMTA,F,MARKET & WHARVES STREETCAR,0,',
        'SUB,SFMTA,X,"Subway, already listed",1,000000',
      ].join('\n'),
    ),
    stops: csvRows(
      [
        'stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding',
        '100,15100,Mission St & Laura St,37.7095,-122.45,0,,1',
        '200,,Church & Market,37.767,-122.429,1,,',
        '201,,Church & Market inbound,37.7671,-122.4291,0,200,',
        '202,,Church & Market outbound,37.7669,-122.4289,0,200,',
        '300,,Subway only,37.78,-122.41,0,,',
        '400,,Bad coords,0,0,0,,',
      ].join('\n'),
    ),
    trips: csvRows(
      ['route_id,service_id,trip_id', '14,W,t14', 'J,W,tJ', 'F,W,tF', 'SUB,W,tS'].join('\n'),
    ),
  };
  const stopTimes = [
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    't14,08:00:00,08:00:00,100,1',
    't14,08:10:00,08:10:00,201,2',
    'tJ,08:00:00,08:00:00,201,1',
    'tJ,08:05:00,08:05:00,202,2',
    'tF,09:00:00,09:00:00,"202",1',
    'tS,09:00:00,09:00:00,300,1',
    't14,08:20:00,08:20:00,400,3',
  ].join('\r\n');

  test('one row per stop or station with its routes and modes', async () => {
    const items = await stopsFromFeed('test-muni', { ...feed, stopTimes: lines(stopTimes) });
    const by = Object.fromEntries(items.map((i) => [i.data.stopId, i]));
    expect(Object.keys(by).sort()).toEqual(['100', '200']);
    expect(by['100']).toMatchObject({
      externalId: 'test-muni-stop-100',
      kind: 'transit-stop',
      title: 'Mission St & Laura St (Muni)',
    });
    expect(by['100'].data).toMatchObject({
      code: '15100',
      mode: 'bus',
      modes: ['bus'],
      routes: [{ name: 'MISSION', short: '14', color: '#E31837' }],
      lat: 37.7095,
      lon: -122.45,
      wheelchair: true,
      agency: 'Test Municipal Transit',
      system: 'Muni',
      licence: { name: 'Test terms', url: 'https://example.test/terms' },
    });
    expect(by['100'].tags).toEqual([
      'transit',
      'stop',
      'city-bay-area',
      'agency:test-muni',
      'mode:bus',
      'step-free',
    ]);
    // Platforms fold into the parent; the light rail outranks the bus as the stop's mode.
    expect(by['200'].data.mode).toBe('light-rail');
    expect(by['200'].data.modes).toEqual(['light-rail', 'tram', 'bus']);
    expect(by['200'].data.routes.map((r) => r.short)).toEqual(['14', 'F', 'J']);
    expect(by['200'].data.routes.find((r) => r.short === 'F').color).toBeNull();
  });
  test('retire marks a dropped stop and leaves retired rows alone', () => {
    const r = gtfsStops.retire({
      kind: 'transit-stop',
      tags: ['transit', 'stop', 'mode:bus'],
      data: { name: 'x' },
    });
    expect(r.kind).toBe('transit-stop-retired');
    expect(r.tags).toEqual(['transit', 'mode:bus', 'retired']);
    expect(r.data.discontinued).toBe(true);
    expect(gtfsStops.retire({ kind: 'transit-stop-retired', tags: [], data: {} })).toBeNull();
  });
});

describe('agency list', () => {
  test('every agency has a keyless URL, a licence and a metro', () => {
    for (const [slug, a] of Object.entries(AGENCIES)) {
      if (slug.startsWith('test-')) continue;
      expect(slug).toMatch(/^[a-z0-9-]+$/);
      expect(a.gtfs).toMatch(/^https?:\/\//);
      // AC Transit's token is the public one on its own page; nothing else carries a key.
      if (slug !== 'actransit') expect(a.gtfs).not.toMatch(/api_key|token=|apikey/i);
      expect(a.licence?.url).toMatch(/^https?:\/\//);
      expect(a.licence?.name).toBeTruthy();
      expect(a.city).toMatch(/^[a-z-]+$/);
      expect(a.system).toBeTruthy();
    }
  });
});
