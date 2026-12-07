import { describe, expect, test } from 'bun:test';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';

const { estimateValues, VALUE_ELSEWHERE } = await import('../apps/web/src/lib/vin-value.js');
const { ValueReport } = await import('../apps/web/src/views/automotive.jsx');

const VIN = '1C6SRFJT5RN223927';
const render = (props) => String(ValueReport(props) ?? '');

const priced = (over = {}) => ({
  available: true,
  currency: 'USD',
  ...estimateValues(
    { retail: { amount: 45_000 } },
    { privatePartyRatio: 0.91, tradeInRatio: 0.82 },
  ),
  msrp: 67_105,
  miles: 42_000,
  milesAssumed: false,
  zip: '94103',
  region: 'San Francisco, CA',
  regional: true,
  provider: 'Test Prices',
  method: ['Dealer retail is the estimate.', '82% of dealer retail.'],
  elsewhere: VALUE_ELSEWHERE,
  disclaimer: 'An estimate, not an offer.',
  ...over,
});

describe('the value section of the VIN page', () => {
  test('three prices, in the order a seller reads them, each with its range', () => {
    const html = render({ value: priced(), vin: VIN, miles: 42_000 });
    const at = (s) => html.indexOf(s);
    expect(at('Trade-in')).toBeGreaterThan(-1);
    expect(at('Trade-in')).toBeLessThan(at('Private party'));
    expect(at('Private party')).toBeLessThan(at('Dealer retail'));
    expect(html).toContain('$36,900');
    expect(html).toContain('$40,950');
    expect(html).toContain('$45,000');
    expect(html).toContain('$42,750 to $47,250');
    expect(html).toContain('42,000 miles');
    expect(html).toContain('San Francisco, CA');
    expect(html).toContain('$67,105 new');
  });

  test('a figure we derived is never shown as one the provider measured', () => {
    const html = render({ value: priced(), vin: VIN, miles: 42_000 });
    expect(html.match(/worked out from dealer retail/g)).toHaveLength(2);
    expect(html.match(/priced by the provider/g)).toHaveLength(1);
    expect(html).toContain('An estimate, not an offer.');
  });

  test('an assumed mileage is marked where the mileage is printed', () => {
    const html = render({ value: priced({ milesAssumed: true, miles: 24_000 }), vin: VIN });
    expect(html).toContain('24,000 miles');
    expect(html).toContain('(assumed)');
  });

  test('with no ZIP code it asks for one and keeps the VIN and the odometer', () => {
    const html = render({
      value: {
        available: false,
        reason: 'zip-needed',
        explanation: 'Add a ZIP code for a price.',
        elsewhere: VALUE_ELSEWHERE,
      },
      vin: VIN,
      miles: 42_000,
    });
    expect(html).toContain('name="zip"');
    expect(html).toContain(`value="${VIN}"`);
    expect(html).toContain('value="42000"');
    expect(html).toContain('Price it');
    expect(html).not.toContain('$');
  });

  test('with no provider it prints no price and says where to get one', () => {
    const html = render({
      value: {
        available: false,
        reason: 'no-provider-configured',
        explanation: 'No price was looked up for this VIN.',
        elsewhere: VALUE_ELSEWHERE,
      },
      vin: VIN,
      miles: 42_000,
    });
    expect(html).toContain('No price was looked up for this VIN.');
    expect(html).toContain('Kelley Blue Book');
    expect(html).not.toContain('name="zip"');
    expect(html).not.toContain('value-amount');
  });

  test('a lookup with no value section renders nothing', () => {
    expect(render({ value: null, vin: VIN })).toBe('');
  });
});
