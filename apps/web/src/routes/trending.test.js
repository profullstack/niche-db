/**
 * /trending and /api/trending, routed and rendered over a fake report.
 *
 * What would be embarrassing: the JSON contract the weekly email reads
 * drifting, the query not reaching the report, the hour of cache missing on
 * the API (or a shared cache put on a page that carries the reader's nav).
 */
import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';

const { registerTrending } = await import('./trending.js');
const { withModules, decideModules } = await import('../lib/modules.js');

const REPORT = {
  source: 'nichedb',
  window_days: 7,
  generated_at: '2026-12-14T00:30:00.000Z',
  documents: 640,
  topics: [{ topic: 'hollow knight', count: 56, prior_count: 0, score: 64.4 }],
  collections: [{ slug: 'games', items: 9100, prior_items: 2800, change: 6300 }],
};

function app(calls = []) {
  const a = new Hono();
  a.use('*', async (c, next) => {
    c.set('user', null);
    await withModules(decideModules({ plan: 'free', paid: false }), next);
  });
  registerTrending(a, {
    report: async (args) => {
      calls.push(args);
      return { ...REPORT, window_days: Number(args.window) || 7 };
    },
  });
  return a;
}

describe('/api/trending', () => {
  test('answers the contract, cached an hour, open to any origin', async () => {
    const calls = [];
    const r = await app(calls).request('/api/trending?window=3&limit=20');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    const body = await r.json();
    expect(Object.keys(body)).toEqual([
      'source',
      'window_days',
      'generated_at',
      'documents',
      'topics',
      'collections',
    ]);
    expect(body.window_days).toBe(3);
    expect(calls).toEqual([{ window: '3', limit: '20' }]);
  });

  test('/api/v1/trending is the same report', async () => {
    const r = await app().request('/api/v1/trending');
    expect(r.status).toBe(200);
    expect((await r.json()).source).toBe('nichedb');
  });
});

describe('/trending', () => {
  test('renders both halves, no shared cache', async () => {
    const r = await app().request('/trending?window=7');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBeNull();
    const html = await r.text();
    expect(html).toContain('Collections growing fastest');
    expect(html).toContain('href="/c/games"');
    expect(html).toContain('+6,300');
    expect(html).toContain('hollow knight');
    expect(html).toContain('/api/trending?window=7');
  });
});
