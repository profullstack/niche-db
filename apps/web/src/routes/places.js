import { categoryLabel, OSM_LICENCE, PLACE_CATEGORIES } from '@nichedb/core/places';
import { placesSummary } from '@nichedb/db/places';
import { parseSummaryQuery } from '../lib/places.js';

/**
 * GET /api/v1/places/summary?lat=&long=[&radius=0.8][&unit=km|mi][&transit=10][&transit_radius=]
 *
 * One request per home page: per category of everyday place (OpenStreetMap,
 * the `places` collection) the count within the radius and the nearest one,
 * and the nearest transit stops and rail stations (the `transit` collection).
 * See docs/places.md.
 */

export { parseSummaryQuery };

export function registerPlaces(app, { summary = placesSummary } = {}) {
  app.get('/api/v1/places/summary', async (c) => {
    const q = parseSummaryQuery(c.req.query());
    const out = await summary(q);
    c.header('cache-control', 'public, max-age=86400');
    return c.json({
      query: {
        lat: q.lat,
        long: q.long,
        radius: q.radius,
        unit: q.unit,
        transit: q.transitLimit,
        transit_radius: q.transitRadius,
      },
      categories: out.categories,
      total: out.total,
      transit: out.transit,
      labels: Object.fromEntries(PLACE_CATEGORIES.map((x) => [x.slug, categoryLabel(x.slug)])),
      licence: {
        places: OSM_LICENCE,
        transit: 'Each stop carries its agency licence at /api/v1/items/<id> (data.licence).',
      },
    });
  });
}
