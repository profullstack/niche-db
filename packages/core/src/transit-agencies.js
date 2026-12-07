/**
 * Transit agencies whose stops the `gtfs-stops` adapter loads, each from the
 * agency's own public GTFS zip, keyless. Only feeds whose terms allow a third
 * party to redistribute derived data are listed; every row carries `licence`.
 *
 * city          the metro slug, as the `transit` collection's `city-<slug>` tags
 * skipRouteTypes route types `gtfs-transit` already lists as stations
 * agencyIds     for a multi-agency feed, the agency_id values to keep
 */
export const AGENCIES = {};
