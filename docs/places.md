# Places and transit around a point

Two datasets for "what is near this home", read by property.pit.world's home
pages for a walkability score (computed by the site, not a licensed
"Walk Score") and a public transit section.

## `places`: everyday places from OpenStreetMap

One row per OpenStreetMap node or area (an area is reduced to the centroid of
its largest outer ring), kind `place`, in thirteen categories:

| category | OSM tags |
| --- | --- |
| `grocery` | shop=supermarket, greengrocer, convenience, bakery, butcher, deli |
| `restaurant` | amenity=restaurant, fast_food, food_court |
| `cafe` | amenity=cafe |
| `bar` | amenity=bar, pub |
| `park` | leisure=park, playground, garden, nature_reserve |
| `school` | amenity=school, kindergarten |
| `pharmacy` | amenity=pharmacy |
| `health` | amenity=clinic, doctors, hospital, dentist |
| `bank` | amenity=bank, atm |
| `library` | amenity=library |
| `shopping` | shop=mall, department_store, clothes, hardware, books |
| `fitness` | leisure=fitness_centre, sports_centre |
| `entertainment` | amenity=cinema, theatre, arts_centre |

An element matching two categories takes the first in this order.

- **Title:** the name, or the category label when unnamed (tagged `unnamed`).
- **data:** `{name, category, type, osmType, osmId, lat, lon, address?, brand?, website?, hours?, wheelchair?, state, extract, licence}`;
  `address` is `{line, city, postcode, state}` from the `addr:*` tags;
  `licence` is ODbL 1.0, credit "© OpenStreetMap contributors".
- **Tags:** `places`, `category:<x>`, `state:<xx>`, `city:<slug>` when `addr:city` is set.
- **External id:** `osm-<n|w|r><id>`, so every load is an idempotent upsert on the OSM id.

### How it is built

The PBF extracts are not read on the nichedb box (a state is up to 1.3 GB and
the disk is full). `.github/workflows/osm-places.yml` runs every Monday 04:17
UTC on a GitHub runner: `scripts/osm-places/build.js` downloads each state
from Geofabrik (all 50, DC and Puerto Rico; the brief's metro states first),
keeps the tags above with `osmium tags-filter`, exports GeoJSON lines and
writes one gzipped NDJSON record per place. It uploads, as assets of the
`places-data` release:

- `places-<st>-<yyyymmdd>.ndjson.gz`, every place in the state;
- `places-<st>-<yyyymmdd>.delta.ndjson.gz`, records new or changed since the
  previous build plus `{"id":"n123","removed":true}` for ids that are gone;
- `manifest.json`, states to files, versions and per-category counts.

The `osm-places` adapter (source `osm-places-us`, every six hours) reads the
manifest and loads a state whole the first time, then only its delta when its
last load is the delta's base. A removed place is rewritten as kind
`place-removed`, which no count includes. A place on a state border appears in
two Geofabrik extracts; the first state walked keeps it. A state whose
download fails keeps its previous build. Run the workflow by hand with
`gh workflow run osm-places.yml -f states=ca,ny` (or `all`).

## `transit-stop` rows in `transit`

Bus, tram, light rail, ferry and commuter rail stops from each agency's own
public GTFS zip (`gtfs-stops` adapter, one source per agency, weekly). Only
agencies whose terms allow redistribution are listed, in
`packages/core/src/transit-agencies.js`; each row carries its `licence`.

- **data:** `{name, stopId, code, agency, agencySlug, system, city, mode, modes, routes: [{name, short, color}], lat, lon, wheelchair, dataset, licence, source}`.
  `mode` is the stop's highest mode (rail > light-rail > tram > ferry > bus), `modes` all of them.
  `routes` is every route with a trip calling at the stop, from trips.txt and stop_times.txt.
- **Tags:** `transit`, `stop`, `city-<metro>`, `agency:<slug>`, `mode:<x>`, `step-free`.
- Platforms are folded into their parent station. Rail stations that
  `gtfs-transit` already lists (BART, NYC subway, MBTA, CTA L) are left out.
- A stop the feed no longer lists becomes kind `transit-stop-retired`.

The rail `transit-station` rows are unchanged (`data.lines`, `data.place.lat/lon`, `data.system`, `data.schedule`).

## One request per home page

```
GET /api/v1/places/summary?lat=37.710221&long=-122.450602&radius=0.8
```

| param | default | meaning |
| --- | --- | --- |
| `lat`, `long` (`lon`, `lng`) | required | the point |
| `radius` | 0.8 km / 0.5 mi | place radius, at most 5 km |
| `unit` | `km` | `km` or `mi`, for both radii |
| `transit` | 10 | how many nearest stops and stations (0 to 50; 0 skips) |
| `transit_radius` | `radius` | transit search radius |

```json
{
  "query": { "lat": 37.710221, "long": -122.450602, "radius": 0.8, "unit": "km", "transit": 10, "transit_radius": 0.8 },
  "categories": {
    "grocery": { "count": 7, "nearest": { "id": 123, "name": "Safeway", "distance_km": 0.312 } },
    "cafe": { "count": 0, "nearest": null }
  },
  "total": 41,
  "transit": [
    {
      "id": 456, "kind": "transit-stop", "name": "Mission St & Laura St", "system": "Muni",
      "agency": "San Francisco Municipal Transportation Agency", "mode": "bus", "modes": ["bus"],
      "routes": [{ "name": "MISSION", "short": "14", "color": "#E31837" }],
      "lat": 37.7095, "lon": -122.45, "wheelchair": true, "distance_km": 0.087
    },
    {
      "id": 789, "kind": "transit-station", "name": "Balboa Park", "system": "BART",
      "mode": "rail", "routes": [{ "name": "Yellow", "short": "Yellow", "color": "#FFFF33" }],
      "distance_km": 1.24
    }
  ],
  "labels": { "grocery": "Grocery" },
  "licence": { "places": { "name": "ODbL 1.0", "credit": "© OpenStreetMap contributors" } }
}
```

Every category is always present (count 0, nearest null when there is none).
`nearest` is the nearest named place when the category has one inside the
radius, else the nearest unnamed. `distance_km` is always kilometres. The
answer is cacheable for a day. Show "© OpenStreetMap contributors" wherever
the place data is shown.

The general item API answers the same questions row by row:

```
GET /api/v1/items?collection=places&tags=category:grocery&lat=37.710221&long=-122.450602&radius=0.8&sort=distance&limit=20
GET /api/v1/items?collection=transit&kind=transit-stop&lat=37.710221&long=-122.450602&radius=0.8&sort=distance&limit=20
```
