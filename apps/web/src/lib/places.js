/**
 * The query of /api/v1/places/summary and the places_nearby MCP tool:
 * a point, a radius (default 0.8 km, at most 5 km) and how many transit stops.
 */

const MAX_RADIUS_KM = 5;

export class BadQuery extends Error {
  status = 400;
}

function num(v, name, { min, max, fallback }) {
  if (v === undefined || v === null || v === '') {
    if (fallback !== undefined) return fallback;
    throw new BadQuery(`${name} is required`);
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new BadQuery(`${name} must be a number between ${min} and ${max}`);
  return n;
}

export function parseSummaryQuery(q) {
  const unit = q.unit ?? 'km';
  if (!['km', 'mi'].includes(unit)) throw new BadQuery('unit must be km or mi');
  const toM = unit === 'mi' ? 1609.344 : 1000;
  const maxR = unit === 'mi' ? MAX_RADIUS_KM / 1.609344 : MAX_RADIUS_KM;
  const radius = num(q.radius, 'radius', {
    min: 0.05,
    max: maxR,
    fallback: unit === 'mi' ? 0.5 : 0.8,
  });
  const transitRadius = num(q.transit_radius, 'transit_radius', {
    min: 0.05,
    max: maxR,
    fallback: radius,
  });
  return {
    lat: num(q.lat, 'lat', { min: -90, max: 90 }),
    long: num(q.long ?? q.lon ?? q.lng, 'long', { min: -180, max: 180 }),
    unit,
    radius,
    radiusM: radius * toM,
    transitRadius,
    transitRadiusM: transitRadius * toM,
    transitLimit: Math.floor(num(q.transit, 'transit', { min: 0, max: 50, fallback: 10 })),
  };
}
