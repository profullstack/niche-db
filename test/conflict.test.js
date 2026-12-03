import { describe, expect, test } from 'bun:test';
import { iso2FromFips, iso2FromName } from '../packages/adapters/src/conflict-geo.js';
import {
  floorSlot,
  toItem as gdeltItem,
  latestSlot,
  parseExport,
  slotName,
  slotsToRead,
} from '../packages/adapters/src/gdelt-conflict.js';
import { ADAPTERS, adapterByName } from '../packages/adapters/src/index.js';
import {
  parseCandidateCsv,
  releaseLinks,
  toItem as ucdpItem,
  versionLabel,
} from '../packages/adapters/src/ucdp.js';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';
const { COLLECTIONS, DEFAULT_FEEDS } = await import('../packages/core/src/seed.js');

/** A 61-column GDELT export row, overridable by column index. */
function row(over = {}) {
  const c = new Array(61).fill('');
  Object.assign(c, {
    0: '1336181730',
    1: '20261203',
    6: 'BANGLADESH',
    26: '180',
    27: '180',
    28: '18',
    29: '4',
    30: '-9.0',
    31: '6',
    32: '2',
    33: '6',
    34: '-4.69',
    51: '4',
    52: 'Dhaka, Dhaka, Bangladesh',
    53: 'BG',
    54: 'BG81',
    56: '23.7231',
    57: '90.4086',
    59: '20261203051500',
    60: 'https://example.org/story',
    ...over,
  });
  return c;
}

describe('conflict collection', () => {
  test('exists, its adapters are registered, and feed slugs are free', () => {
    expect(COLLECTIONS.map((c) => c.slug)).toContain('conflict');
    for (const n of ['ucdp-candidate', 'ucdp-ged', 'gdelt-conflict']) {
      expect(adapterByName(n).collection).toBe('conflict');
    }
    expect(ADAPTERS.filter((a) => a.collection === 'conflict')).toHaveLength(3);
    expect(DEFAULT_FEEDS.filter((f) => f.collection === 'conflict').length).toBeGreaterThan(0);
  });
});

describe('country codes', () => {
  test('FIPS is not ISO', () => {
    expect(iso2FromFips('AS')).toBe('AU');
    expect(iso2FromFips('AU')).toBe('AT');
    expect(iso2FromFips('UK')).toBe('GB');
    expect(iso2FromFips('UP')).toBe('UA');
    expect(iso2FromFips('ZZ')).toBeNull();
  });
  test('UCDP names, including the former-name suffix', () => {
    expect(iso2FromName('Myanmar (Burma)')).toBe('MM');
    expect(iso2FromName('DR Congo (Zaire)')).toBe('CD');
    expect(iso2FromName('Russia (Soviet Union)')).toBe('RU');
    expect(iso2FromName('Ukraine')).toBe('UA');
    expect(iso2FromName('Atlantis')).toBeNull();
  });
});

describe('GDELT conflict filter', () => {
  test('keeps a twice-reported, placed assault with its source link', () => {
    const i = gdeltItem(row());
    expect(i.externalId).toBe('gdelt:1336181730');
    expect(i.kind).toBe('violence');
    expect(i.url).toBe('https://example.org/story');
    expect(i.data).toMatchObject({
      lat: 23.7231,
      lon: 90.4086,
      country_code: 'BD',
      admin1: 'Dhaka',
      event_date: '2026-12-03',
      fatalities: null,
    });
    expect(i.data.attribution).toContain('GDELT');
    expect(i.tags).toContain('country:bd');
  });
  test('protest is unrest; exhibit-force (root 15) is dropped', () => {
    expect(gdeltItem(row({ 27: '145', 28: '14', 29: '3' })).kind).toBe('unrest');
    expect(gdeltItem(row({ 27: '150', 28: '15', 29: '4' }))).toBeNull();
  });
  test('drops one-source, country-centroid, ungeolocated and linkless events', () => {
    expect(gdeltItem(row({ 32: '1' }))).toBeNull();
    expect(gdeltItem(row({ 51: '1' }))).toBeNull();
    expect(gdeltItem(row({ 56: '', 57: '' }))).toBeNull();
    expect(gdeltItem(row({ 60: '' }))).toBeNull();
  });
  test('drops a retelling of an old event', () => {
    expect(gdeltItem(row({ 1: '20251203' }))).toBeNull();
    expect(gdeltItem(row({ 1: '20261201' }))).not.toBeNull();
  });
  test('parseExport dedupes by event id across files', () => {
    const text = `${row().join('\t')}\n${row().join('\t')}\n${row({ 0: '2' }).join('\t')}\n`;
    const seen = new Set();
    expect(parseExport(text, seen)).toHaveLength(2);
    expect(parseExport(text, seen)).toHaveLength(0);
  });
  test('slots: names, last update and the walk window', () => {
    const lu =
      '1 x http://data.gdeltproject.org/gdeltv2/20261203051500.export.CSV.zip\n2 y http://data.gdeltproject.org/gdeltv2/20261203051500.mentions.CSV.zip';
    const newest = latestSlot(lu);
    expect(slotName(newest)).toBe('20261203051500');
    expect(slotName(floorSlot(new Date('2026-12-03T05:22:10Z')))).toBe('20261203051500');
    expect(slotsToRead(newest, null)).toHaveLength(96);
    const after = new Date(newest.getTime() - 2 * 900_000);
    expect(slotsToRead(newest, after).map(slotName)).toEqual(['20261203050000', '20261203051500']);
    expect(slotsToRead(newest, newest)).toEqual([]);
  });
});

describe('UCDP', () => {
  const header =
    'id,type_of_violence,conflict_new_id,conflict_name,dyad_name,side_a,side_b,number_of_sources,source_office,source_headline,where_prec,where_coordinates,where_description,adm_1,adm_2,latitude,longitude,country,region,date_start,date_end,deaths_a,deaths_b,deaths_civilians,deaths_unknown,best,high,low,code_status';
  const csv = `${header}\n644785,3,484,Govt - Civilians,Govt - Civilians,Government of Afghanistan,Civilians,2,Kabul Now;Tolo,A man was killed,1,Mihtarlam town,area,Laghman province,Mihtarlam district,34.66,70.2,Afghanistan,Asia,2026-10-06 00:00:00,2026-10-06 00:00:00,0,0,1,0,1,1,1,Clear\n9,1,1,x,x,a,b,1,,,1,,,,,,,Ukraine,Europe,2026-10-06,2026-10-06,0,0,0,0,0,0,0,Clear\n`;
  test('parses events, skips rows with no coordinates, credits CC BY 4.0', () => {
    const items = parseCandidateCsv(csv, { dataset: 'candidate', version: 'GEDEvent_v26_0_10' });
    expect(items).toHaveLength(1);
    expect(items[0].data).toMatchObject({
      lat: 34.66,
      lon: 70.2,
      country_code: 'AF',
      event_date: '2026-10-06',
      type: 'one-sided',
      version: '26.0.10',
      fatalities: { best: 1, low: 1, high: 1 },
    });
    expect(items[0].data.attribution).toContain('CC BY 4.0');
    expect(items[0].tags).toContain('ucdp-candidate');
  });
  test('toItem needs an id and a point', () => {
    expect(ucdpItem({ id: '', latitude: '1', longitude: '2' }, { dataset: 'ged' })).toBeNull();
  });
  test('reads current file names off the downloads page', () => {
    const html =
      '<a href="https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_0_10.csv">m</a><a href="https://ucdp.uu.se/downloads/candidateged/GEDEvent_v26_01_26_09.csv">y</a><a href="https://ucdp.uu.se/downloads/ged/ged261-csv.zip">g</a>';
    expect(releaseLinks(html, 'candidate').map((l) => l.name)).toEqual([
      'GEDEvent_v26_0_10.csv',
      'GEDEvent_v26_01_26_09.csv',
    ]);
    expect(releaseLinks(html, 'ged')[0].version).toBe('261');
    expect(versionLabel('261')).toBe('26.1');
  });
});
