import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
const { registerPlaces } = await import('./places.js');

describe('/api/v1/places/summary', () => {
  test('passes the parsed query and shapes the answer', async () => {
    let asked = null;
    const app = new Hono();
    registerPlaces(app, {
      summary: async (q) => {
        asked = q;
        return {
          categories: {
            grocery: { count: 2, nearest: { id: 1, name: 'Safeway', distance_km: 0.11 } },
          },
          total: 2,
          transit: [{ id: 9, kind: 'transit-stop', name: 'Mission St & Laura' }],
        };
      },
    });
    const res = await app.request(
      '/api/v1/places/summary?lat=37.710221&long=-122.450602&unit=mi&radius=0.5&transit=3',
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('max-age=86400');
    expect(asked).toMatchObject({ lat: 37.710221, long: -122.450602, unit: 'mi', transitLimit: 3 });
    expect(asked.radiusM).toBeCloseTo(804.672);
    const body = await res.json();
    expect(body.query).toMatchObject({ radius: 0.5, unit: 'mi', transit: 3 });
    expect(body.categories.grocery.nearest.name).toBe('Safeway');
    expect(body.labels.grocery).toBe('Grocery');
    expect(body.licence.places.credit).toBe('© OpenStreetMap contributors');
    expect(body.transit[0].name).toBe('Mission St & Laura');
  });
});
