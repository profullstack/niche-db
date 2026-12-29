import { describe, expect, test } from 'bun:test';
import { isReservedNicheSlug } from '@nichedb/knowledge';
import { Hono } from 'hono';
import { PRICING_PAGE, pricingRedirect } from './pricing.js';

const app = new Hono();
app.get('/pricing', pricingRedirect);

describe('/pricing', () => {
  test('forwards to the page that lists the prices', async () => {
    const r = await app.request('/pricing');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(PRICING_PAGE);
    expect(PRICING_PAGE).toBe('/pro');
  });

  test('keeps the query string, so a referral or campaign tag survives', async () => {
    const r = await app.request('/pricing?ref=abc&utm_source=outreachgraph');
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/pro?ref=abc&utm_source=outreachgraph');
  });

  test('no niche can take the address', () => {
    expect(isReservedNicheSlug('pricing')).toBe(true);
  });

  test('the page route file registers it', async () => {
    const src = await Bun.file(new URL('./pages.js', import.meta.url)).text();
    expect(src).toContain("app.get('/pricing', pricingRedirect);");
  });
});
