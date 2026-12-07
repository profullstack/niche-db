import { afterEach, describe, expect, test } from 'bun:test';

// As in vin-history.test.js: the config reads the environment at import and the
// library pulls in the database module for its cache. Nothing here connects.
process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';

const { config } = await import('../packages/config/src/index.js');
const {
  ASSUMED_MILES_PER_YEAR,
  assumedMiles,
  estimateValues,
  milesBand,
  normaliseValuation,
  VALUE_ELSEWHERE,
  valuationProvider,
  valueReport,
  zipRegion,
} = await import('../apps/web/src/lib/vin-value.js');

const VIN = '1C6SRFJT5RN223927';
const RATIOS = { privatePartyRatio: 0.91, tradeInRatio: 0.82 };

const realFetch = globalThis.fetch;
const realUrl = config.automotive.valuationUrl;
afterEach(() => {
  globalThis.fetch = realFetch;
  config.automotive.valuationUrl = realUrl;
});

/** Stand in for the provider, and remember what it was asked. */
function provider(answer) {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const body = typeof answer === 'function' ? answer(String(url)) : answer;
    return body === null
      ? new Response('no', { status: 422 })
      : new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  };
  return asked;
}

const SF = { zip: '94103', label: 'San Francisco, CA' };

describe('the inputs', () => {
  test('an odometer is banded to the thousand, and no odometer is its own band', () => {
    expect(milesBand(42_000)).toBe(42_000);
    expect(milesBand(42_499)).toBe(42_000);
    expect(milesBand(42_500)).toBe(43_000);
    expect(milesBand(null)).toBe(-1);
    expect(milesBand(0)).toBe(-1);
    expect(milesBand(Number.NaN)).toBe(-1);
  });

  test('a mileage nobody gave is the average for the age, never zero', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    expect(assumedMiles(2024, now)).toBe(2 * ASSUMED_MILES_PER_YEAR);
    // A car from this model year has still been driven off the lot.
    expect(assumedMiles(2026, now)).toBe(ASSUMED_MILES_PER_YEAR);
    expect(assumedMiles(2027, now)).toBe(ASSUMED_MILES_PER_YEAR);
    expect(assumedMiles(null, now)).toBeNull();
  });

  test('a ZIP code is checked before it is believed, and named when we can', async () => {
    const areaByKey = async () => ({ data: { cityName: 'San Francisco', state: 'CA' } });
    expect(await zipRegion('94103', { areaByKey })).toEqual(SF);
    expect(await zipRegion('94103-1234', { areaByKey })).toEqual(SF);
    expect(await zipRegion('not a zip', { areaByKey })).toBeNull();
    // A ZIP the population collection has never heard of is still a ZIP.
    expect(await zipRegion('94103', { areaByKey: async () => null })).toEqual({
      zip: '94103',
      label: null,
    });
    // And a database that is not there does not turn it into a bad one.
    const down = async () => {
      throw new Error('no database');
    };
    expect(await zipRegion('94103', { areaByKey: down })).toEqual({ zip: '94103', label: null });
  });
});

describe('reading what a provider said', () => {
  test('MarketCheck prices the dealer lot and knows the sticker', () => {
    const v = normaliseValuation({ marketcheck_price: 44_870, msrp: 67_105 });
    expect(v.retail).toEqual({ amount: 44_870 });
    expect(v.tradeIn).toBeNull();
    expect(v.privateParty).toBeNull();
    expect(v.msrp).toBe(67_105);
  });

  test('MarketCheck comparables give the range and the sample', () => {
    const v = normaliseValuation({
      marketcheck_price: 44_870,
      comparables: {
        num_found: 212,
        stats: { price: { percentiles: { '25.0': 42_100, '75.0': 47_300 } } },
      },
    });
    expect(v.retail).toEqual({ amount: 44_870, low: 42_100, high: 47_300 });
    expect(v.comparables).toBe(212);
  });

  test('VinAudit prices whichever market it was asked about', () => {
    const payload = {
      success: true,
      mean: 10_880.54,
      count: 271,
      certainty: 99,
      period: ['2025-08-17', '2025-10-10'],
      prices: { average: 10_880.54, below: 8479.55, above: 13_281.53 },
    };
    const retail = normaliseValuation(payload, { type: 'retail' });
    expect(retail.retail).toEqual({ amount: 10_881, low: 8480, high: 13_282 });
    expect(retail.tradeIn).toBeNull();
    expect(retail.comparables).toBe(271);
    expect(retail.certainty).toBe(99);

    const trade = normaliseValuation(payload, { type: 'tradein' });
    expect(trade.tradeIn).toEqual({ amount: 10_881, low: 8480, high: 13_282 });
    expect(trade.retail).toBeNull();
  });

  test('a provider that prices all three is taken at its word', () => {
    const v = normaliseValuation({ retail: 30_000, private_party: 27_500, trade_in: 24_000 });
    expect(v.retail.amount).toBe(30_000);
    expect(v.privateParty.amount).toBe(27_500);
    expect(v.tradeIn.amount).toBe(24_000);
  });

  test('a payload with no price in it is nothing, not a guess', () => {
    for (const payload of [{}, null, { message: 'ok' }, { price: 0 }, { price: 'call us' }]) {
      const v = normaliseValuation(payload);
      expect(v.retail).toBeNull();
      expect(v.tradeIn).toBeNull();
    }
  });

  test('a range that does not contain its own price is dropped', () => {
    const v = normaliseValuation({ price: 20_000, low: 21_000, high: 25_000 });
    expect(v.retail).toEqual({ amount: 20_000 });
  });
});

describe('three figures from one', () => {
  test('with only dealer retail, the other two are derived and say so', () => {
    const v = estimateValues({ retail: { amount: 45_000 } }, RATIOS);
    expect(v.dealerRetail).toMatchObject({ amount: 45_000, basis: 'provider' });
    expect(v.privateParty).toMatchObject({ amount: 40_950, basis: 'derived', ratio: 0.91 });
    expect(v.tradeIn).toMatchObject({ amount: 36_900, basis: 'derived', ratio: 0.82 });
    expect(v.tradeIn.derivation).toMatch(/82% of dealer retail/);
    expect(v.privateParty.derivation).toMatch(/91% of dealer retail/);
  });

  test('a seller always gets least from a dealer and a buyer pays most to one', () => {
    for (const amount of [900, 4300, 18_750, 45_000, 131_000]) {
      const v = estimateValues({ retail: { amount } }, RATIOS);
      expect(v.tradeIn.amount).toBeLessThan(v.privateParty.amount);
      expect(v.privateParty.amount).toBeLessThan(v.dealerRetail.amount);
      for (const f of [v.tradeIn, v.privateParty, v.dealerRetail]) {
        expect(f.low).toBeLessThanOrEqual(f.amount);
        expect(f.high).toBeGreaterThanOrEqual(f.amount);
      }
    }
  });

  test('a range the provider gave is kept, and one of ours is labelled ours', () => {
    const given = estimateValues({ retail: { amount: 45_000, low: 42_000, high: 47_500 } }, RATIOS);
    expect(given.dealerRetail).toMatchObject({ low: 42_000, high: 47_500, range: 'provider' });
    const ours = estimateValues({ retail: { amount: 45_000 } }, RATIOS);
    expect(ours.dealerRetail).toMatchObject({ low: 42_750, high: 47_250, range: 'nichedb-band' });
  });

  test('a trade-in the provider priced is not overwritten by our ratio', () => {
    const v = estimateValues({ retail: { amount: 45_000 }, tradeIn: { amount: 39_000 } }, RATIOS);
    expect(v.tradeIn).toMatchObject({ amount: 39_000, basis: 'provider' });
    expect(v.tradeIn.ratio).toBeUndefined();
    // Private party then sits between the two measured ends.
    expect(v.privateParty).toMatchObject({ amount: 42_300, basis: 'derived' });
  });

  test('no dealer retail, no figures', () => {
    expect(estimateValues({})).toBeNull();
    expect(estimateValues({ tradeIn: { amount: 30_000 } })).toBeNull();
  });
});

describe('the value report', () => {
  test('with no provider it says so, prices nothing and points somewhere useful', async () => {
    config.automotive.valuationUrl = '';
    const asked = provider({ marketcheck_price: 1 });
    const r = await valueReport({ vin: VIN, miles: 42_000, zip: '94103', region: SF });
    expect(r.available).toBe(false);
    expect(r.reason).toBe('no-provider-configured');
    expect(r.elsewhere).toBe(VALUE_ELSEWHERE);
    expect(r.dealerRetail).toBeUndefined();
    expect(asked).toHaveLength(0);
    expect(valuationProvider()).toBeNull();
  });

  test('a template without {vin} is not a provider', () => {
    config.automotive.valuationUrl = 'https://prices.example/v1/value?zip={zip}';
    expect(valuationProvider()).toBeNull();
  });

  test('no ZIP code means no call: the provider is metered and nobody asked', async () => {
    config.automotive.valuationUrl = 'https://prices.example/v1?vin={vin}&miles={miles}&zip={zip}';
    const asked = provider({ marketcheck_price: 44_870 });
    const r = await valueReport({ vin: VIN, miles: 42_000 });
    expect(r).toMatchObject({ available: false, reason: 'zip-needed', needs: ['zip'] });
    expect(asked).toHaveLength(0);
  });

  test('a ZIP code that is not one is refused before the provider hears it', async () => {
    config.automotive.valuationUrl = 'https://prices.example/v1?vin={vin}&miles={miles}&zip={zip}';
    const asked = provider({ marketcheck_price: 44_870 });
    const r = await valueReport({ vin: VIN, miles: 42_000, zip: 'SW1A 1AA' });
    expect(r).toMatchObject({ available: false, reason: 'bad-zip' });
    expect(asked).toHaveLength(0);
  });

  test('the car, the odometer and the market all reach the provider', async () => {
    config.automotive.valuationUrl = 'https://prices.example/v1?vin={vin}&miles={miles}&zip={zip}';
    const asked = provider({ marketcheck_price: 44_870, msrp: 67_105 });
    const r = await valueReport({
      vin: VIN,
      miles: 42_000,
      zip: '94103',
      region: SF,
      refresh: true,
    });
    expect(asked).toEqual([`https://prices.example/v1?vin=${VIN}&miles=42000&zip=94103`]);
    expect(r).toMatchObject({
      available: true,
      currency: 'USD',
      miles: 42_000,
      milesAssumed: false,
      zip: '94103',
      region: 'San Francisco, CA',
      regional: true,
      msrp: 67_105,
      cached: false,
    });
    expect(r.dealerRetail).toMatchObject({ amount: 44_870, basis: 'provider' });
    expect(r.privateParty.basis).toBe('derived');
    expect(r.tradeIn.basis).toBe('derived');
    expect(r.tradeIn.amount).toBeLessThan(r.privateParty.amount);
    expect(r.method.join(' ')).toMatch(/42,000 miles near San Francisco, CA/);
    expect(r.disclaimer).toMatch(/not an offer/);
  });

  test('a missing odometer is assumed from the age and labelled as assumed', async () => {
    config.automotive.valuationUrl = 'https://prices.example/v1?vin={vin}&miles={miles}&zip={zip}';
    const asked = provider({ marketcheck_price: 44_870 });
    const year = new Date().getUTCFullYear() - 3;
    const r = await valueReport({
      vin: VIN,
      zip: '94103',
      region: SF,
      modelYear: year,
      refresh: true,
    });
    expect(asked[0]).toContain(`miles=${3 * ASSUMED_MILES_PER_YEAR}`);
    expect(r.milesAssumed).toBe(true);
    expect(r.method.join(' ')).toMatch(/No mileage was given/);
  });

  test('no odometer and no model year is asked for, not invented', async () => {
    config.automotive.valuationUrl = 'https://prices.example/v1?vin={vin}&miles={miles}&zip={zip}';
    const asked = provider({ marketcheck_price: 44_870 });
    const r = await valueReport({ vin: VIN, zip: '94103', region: SF, refresh: true });
    expect(r).toMatchObject({ available: false, reason: 'miles-needed' });
    expect(asked).toHaveLength(0);
  });

  test('a provider that prices trade-in itself is asked twice and believed', async () => {
    config.automotive.valuationUrl =
      'https://prices.example/v2?vin={vin}&mileage={miles}&type={type}';
    const asked = provider((url) =>
      url.endsWith('type=tradein')
        ? { success: true, prices: { average: 38_200, below: 36_000, above: 40_100 } }
        : { success: true, count: 140, prices: { average: 45_000, below: 42_000, above: 48_000 } },
    );
    const r = await valueReport({
      vin: VIN,
      miles: 42_000,
      zip: '94103',
      region: SF,
      refresh: true,
    });
    expect(asked).toHaveLength(2);
    expect(r.regional).toBe(false);
    expect(r.dealerRetail).toMatchObject({ amount: 45_000, low: 42_000, high: 48_000 });
    expect(r.tradeIn).toMatchObject({ amount: 38_200, basis: 'provider', range: 'provider' });
    expect(r.privateParty.basis).toBe('derived');
    expect(r.comparables).toBe(140);
    expect(r.method.join(' ')).toMatch(/priced nationally/);
  });

  test('a provider that cannot price the car leaves no price behind', async () => {
    config.automotive.valuationUrl = 'https://prices.example/v1?vin={vin}&miles={miles}&zip={zip}';
    for (const answer of [null, {}, { success: false }, { marketcheck_price: null }]) {
      provider(answer);
      const r = await valueReport({
        vin: VIN,
        miles: 42_000,
        zip: '94103',
        region: SF,
        refresh: true,
      });
      expect(r.available).toBe(false);
      expect(r.reason).toBe('provider-error');
      expect(r.dealerRetail).toBeUndefined();
      expect(r.elsewhere).toBe(VALUE_ELSEWHERE);
    }
  });

  test('without a VIN there is nothing to price', async () => {
    const r = await valueReport({ miles: 42_000, zip: '94103' });
    expect(r).toMatchObject({ available: false, reason: 'no-vin' });
  });
});
