import { defineAdapter, slugify } from '@nichedb/core/adapter';

/**
 * What a home rents for, area by area: HUD Fair Market Rents.
 *
 * The US Department of Housing and Urban Development sets a Fair Market Rent
 * for every metropolitan area and non-metropolitan county each fiscal year:
 * the 40th percentile gross rent (rent plus essential utilities) of standard
 * units, by bedroom count. It is what a housing voucher pays against, and the
 * one rent figure that covers the whole country, is a work of the US
 * government and so carries no licence, and needs no key.
 *
 * Read from HUD's own open-data layer rather than huduser.gov, whose files sit
 * behind a browser check (202 and an empty body, measured 2026-12-07) and
 * whose API wants a token. The layer has 2,622 areas and a polygon each; the
 * polygon's centroid is kept so "rents near here" works like every other
 * geographic query.
 *
 * Not used, and why: Zillow's Observed Rent Index. The CSVs answer without a
 * key, but their terms page could not be read from here (403) and Zillow's
 * general terms restrict redistribution, so it is left out rather than assumed.
 */

const LAYER =
  'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Fair_Market_Rents/FeatureServer/0';

const BEDROOMS = [
  ['FMR_0BDR', 'studio'],
  ['FMR_1BDR', 'oneBedroom'],
  ['FMR_2BDR', 'twoBedroom'],
  ['FMR_3BDR', 'threeBedroom'],
  ['FMR_4BDR', 'fourBedroom'],
];

/** A rent, or nothing. Guarded before the cast: `Number(null)` is 0. */
export function rent(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/**
 * The fiscal year a layer edit belongs to.
 *
 * The layer has no year column. HUD publishes each year's rents in August or
 * September for the fiscal year that starts on 1 October, and corrects them
 * during it, so an edit from August onward is next calendar year's fiscal
 * year and an earlier one is the current. Said on every row as derived.
 */
export function fiscalYearOf(editMs) {
  const d = new Date(Number(editMs));
  if (!Number.isFinite(d.getTime()) || d.getUTCFullYear() < 2015) return null;
  return d.getUTCMonth() >= 7 ? d.getUTCFullYear() + 1 : d.getUTCFullYear();
}

/** "Santa Cruz-Watsonville, CA MSA" → ["CA"]; "…, DC-VA-MD HUD Metro FMR Area" → DC, VA, MD. */
export function statesOf(areaName) {
  const m = /,\s*([A-Z]{2}(?:-[A-Z]{2})*)(?:\s|$)/.exec(String(areaName ?? ''));
  return m ? m[1].split('-') : [];
}

export function toItem(feature, fiscalYear) {
  const a = feature?.attributes ?? {};
  const code = String(a.FMR_CODE ?? '').trim();
  const name = String(a.FMR_AREANAME ?? '').trim();
  if (!code || !name || !fiscalYear) return null;

  const rents = {};
  for (const [field, key] of BEDROOMS) {
    const value = rent(a[field]);
    if (value !== null) rents[key] = value;
  }
  const two = rents.twoBedroom;
  if (!two) return null;

  const states = statesOf(name);
  const lat = Number(feature?.centroid?.y);
  const lon = Number(feature?.centroid?.x);
  const located = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) > 1;
  const money = (n) => `$${n.toLocaleString('en-US')}`;

  return {
    externalId: `hud-fmr-${code}-fy${fiscalYear}`,
    kind: 'housing-statistic',
    title: `Fair Market Rent, ${name}, FY${fiscalYear}: ${money(two)}/month for two bedrooms`,
    summary: `HUD's FY${fiscalYear} Fair Market Rents for ${name}: ${BEDROOMS.map(([, key], i) =>
      rents[key] ? `${i === 0 ? 'studio' : `${i}-bedroom`} ${money(rents[key])}` : null,
    )
      .filter(Boolean)
      .join(
        ', ',
      )} a month. A Fair Market Rent is the 40th percentile gross rent, utilities included; it is not an average and not an asking rent.`,
    url: 'https://www.huduser.gov/portal/datasets/fmr.html',
    // The fiscal year starts on 1 October of the year before its number.
    publishedAt: `${fiscalYear - 1}-10-01`,
    timeKnown: false,
    precision: 'year',
    tags: [
      'housing',
      'us',
      'rent',
      'fair-market-rent',
      'statistic',
      ...states.map((s) => `state:${s.toLowerCase()}`),
      slugify(name).slice(0, 60),
    ],
    data: {
      measure: {
        name: 'Fair Market Rent, two bedrooms',
        value: two,
        unit: 'USD/month',
        period: `FY${fiscalYear}`,
        area: name,
        areaCode: code,
        country: 'US',
      },
      rents,
      currency: 'USD',
      fiscalYear,
      fiscalYearBasis:
        'derived from the date HUD last edited the layer; the layer has no year column',
      place: {
        country: 'US',
        state: states[0] ?? null,
        states,
        area: name,
        ...(located ? { lat, lon } : {}),
      },
      basis: '40th percentile gross rent (rent plus essential utilities) of standard-quality units',
      note: 'A Fair Market Rent is a HUD payment standard for a whole metropolitan area or county. It is not what any particular home rents for, and not a median.',
      source: 'US Department of Housing and Urban Development, Fair Market Rents',
      dataset: 'https://hudgis-hud.opendata.arcgis.com/datasets/fair-market-rents',
      licence: 'Public domain: a work of the United States government',
    },
  };
}

export const hudFairMarketRents = defineAdapter({
  name: 'hud-fair-market-rents',
  title: 'US rents by area (HUD Fair Market Rents)',
  collection: 'housing',
  description:
    'What a home rents for in every US metropolitan area and non-metropolitan county, by bedroom count: the Fair Market Rents HUD sets each fiscal year, 40th percentile gross rent with utilities. A US government work, free to republish. Keyless.',
  docs: 'https://www.huduser.gov/portal/datasets/fmr.html',
  kinds: ['housing-statistic'],
  // Set once a year and corrected a few times; a weekly look is plenty.
  cadenceMinutes: 60 * 24 * 7,
  defaults: {},
  defaultSources: [
    { slug: 'us-fair-market-rents', name: 'US rents by area (HUD Fair Market Rents)' },
  ],

  async pull({ http, log }) {
    const meta = await http.json(`${LAYER}?f=json`, { timeoutMs: 60_000 });
    const fiscalYear = fiscalYearOf(meta?.editingInfo?.dataLastEditDate);
    if (!fiscalYear) throw new Error('the HUD layer did not say when it was last edited');

    const items = [];
    for (let offset = 0; offset < 20000; offset += 1000) {
      const params = new URLSearchParams({
        where: '1=1',
        outFields: 'FMR_CODE,FMR_AREANAME,FMR_0BDR,FMR_1BDR,FMR_2BDR,FMR_3BDR,FMR_4BDR',
        returnGeometry: 'false',
        returnCentroid: 'true',
        outSR: '4326',
        orderByFields: 'OBJECTID',
        resultOffset: String(offset),
        resultRecordCount: '1000',
        f: 'json',
      });
      const page = await http.json(`${LAYER}/query?${params}`, { timeoutMs: 90_000 });
      if (page?.error) throw new Error(`HUD layer: ${page.error.message ?? 'query refused'}`);
      const features = page?.features;
      if (!Array.isArray(features)) throw new Error('the HUD layer did not return features');
      for (const f of features) {
        const item = toItem(f, fiscalYear);
        if (item) items.push(item);
      }
      if (features.length < 1000 && !page.exceededTransferLimit) break;
    }
    log(`${items.length} Fair Market Rent area(s), FY${fiscalYear}`);
    return { items, note: `${items.length} areas, FY${fiscalYear}` };
  },
});
