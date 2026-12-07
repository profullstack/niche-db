import { defineAdapter, slugify } from '@nichedb/core/adapter';

/**
 * US property sales from the public record: what a property actually sold
 * for, on what day, and what kind of property it was.
 *
 * The United States has no Land Registry. A sale is recorded by a county (or,
 * in Connecticut, a town), and whether the price is public at all is a matter
 * of state law: a dozen states do not disclose it. So there is no national
 * file, and this adapter is a set of jurisdictions that publish theirs under
 * terms that allow republishing, one source per jurisdiction, all emitting the
 * `property-sale` shape the England and Wales rows already use.
 *
 * These are deed and assessor records, not MLS listings. MLS data is licensed
 * per board and cannot be redistributed; the recorded sale is the public half.
 *
 * Every portal was queried on 2026-12-07:
 *
 *   connecticut  data.ct.gov 5mzw-sjtu, licence "Public Domain", every town,
 *                property type incl. Commercial and Industrial, a point on most
 *                rows. Published once a year: the newest row was 2025-09-30.
 *   allegheny    WPRDC (Pittsburgh and its county), CC0. Sales joined in one
 *                SQL request to the assessment class and the parcel centroid.
 *                Newest row 2026-11-23.
 *   nyc          Department of Finance rolling sales, usep-8jbt, twelve months,
 *                refreshed monthly. No coordinates of its own, so the lot is
 *                looked up in PLUTO by borough-block-lot. The portal answered
 *                503 to about one request in three that day, hence the retries.
 *
 * Left out on purpose. Philadelphia (`rtt_summary`): its licence "reserves all
 * rights in the database" and grants no redistribution. Cook County, IL: the
 * dataset states no licence. Neither is here until that changes.
 *
 * ## Names are never published
 *
 * Deed records carry the buyer and the seller. Nothing in this adapter reads
 * those columns: each portal names the fields it selects, and a record is
 * rebuilt field by field rather than passed through, so a column a portal adds
 * later cannot leak into an item. There is deliberately no `raw`.
 */

const today = () => new Date().toISOString().slice(0, 10);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A day, or nothing. Portals write `2026-11-23`, `2026-11-23T00:00:00.000`. */
export function saleDay(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw ?? '').trim());
  return m ? m[1] : null;
}

const JUNK = /^(unknown|not available|n\/a|none|null|-|0)$/i;

const clean = (v) => {
  const s = String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return !s || JUNK.test(s) ? null : s;
};

/**
 * A price, or nothing.
 *
 * Guarded before the cast: `Number(null)` is 0 and finite, and a $0 sale is a
 * transfer with no consideration, not a property that sold for nothing.
 */
export function price(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[$,]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** A count or an area, or nothing. Zero is "not stated" on these portals. */
const positive = (v) => price(v);

/** A coordinate inside the United States, or nothing. */
export function point(lat, lon) {
  if (lat === null || lat === undefined || lat === '') return null;
  if (lon === null || lon === undefined || lon === '') return null;
  const y = Number(lat);
  const x = Number(lon);
  if (!Number.isFinite(y) || !Number.isFinite(x)) return null;
  if (y < 17 || y > 72 || x > -64 || x < -180) return null;
  return { lat: y, lon: x };
}

/** Five digits, or nothing. Allegheny sends a number, Philadelphia-style ZIP+4 a string. */
export function zip5(v) {
  const m = /^(\d{5})/.exec(String(v ?? '').trim());
  return m && m[1] !== '00000' ? m[1] : null;
}

const USES = [
  [/vacant|\bland\b|\blots?\b/i, 'land'],
  [/factor|warehouse|industr|manufactur/i, 'industrial'],
  [/mixed/i, 'mixed'],
  [/commercial|office|store|retail|hotel|loft|garage|parking|theat|restaurant|bank/i, 'commercial'],
  [
    /residen|famil|dwelling|condo|coop|co-op|rental|apartment|walkup|elevator|mobile home|townhouse/i,
    'residential',
  ],
];

/**
 * What a property is used for, from the record's own class.
 *
 * Read from the words the jurisdiction wrote and nothing else. No class on the
 * record means no `use` on the item: an unknown is left unknown rather than
 * assumed residential, which is what most guesses would be and exactly the
 * error that would hide every commercial sale.
 */
export function useOf(classText) {
  const s = clean(classText);
  if (!s) return null;
  for (const [re, use] of USES) if (re.test(s)) return use;
  return 'other';
}

const titleCase = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());

export function dollars(n) {
  if (!Number.isFinite(n)) return null;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}bn`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}m`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

const BOROUGHS = {
  1: 'Manhattan',
  2: 'Bronx',
  3: 'Brooklyn',
  4: 'Queens',
  5: 'Staten Island',
};

/** New York's ten-digit lot number: borough, five-digit block, four-digit lot. */
export function bblOf(borough, block, lot) {
  const b = Number(borough);
  const k = Number(block);
  const l = Number(lot);
  if (!BOROUGHS[b] || !Number.isInteger(k) || !Number.isInteger(l) || k <= 0 || l <= 0) return null;
  return `${b}${String(k).padStart(5, '0')}${String(l).padStart(4, '0')}`;
}

const socrataUrl = (domain, dataset, params) =>
  `https://${domain}/resource/${dataset}.json?${new URLSearchParams(params)}`;

/**
 * Each jurisdiction: where it is, how a page is asked for, and how one of its
 * rows becomes a record. A record is the common shape `toItem` reads; it holds
 * only the fields named here.
 */
export const PORTALS = {
  connecticut: {
    label: 'Connecticut',
    state: 'CT',
    source: 'Connecticut Office of Policy and Management, Real Estate Sales 2001 onward',
    licence: 'Public Domain (data.ct.gov)',
    dataset: 'https://data.ct.gov/d/5mzw-sjtu',
    newestSeen: '2025-09-30',
    pageUrl({ since, until, limit, offset, minPrice }) {
      const where = [
        'daterecorded IS NOT NULL',
        `daterecorded <= '${until}'`,
        `saleamount >= ${minPrice}`,
      ];
      if (since) where.push(`daterecorded >= '${since}'`);
      return socrataUrl('data.ct.gov', '5mzw-sjtu', {
        $select:
          'serialnumber,listyear,daterecorded,town,address,assessedvalue,saleamount,propertytype,residentialtype,nonusecode,geo_coordinates',
        $where: where.join(' AND '),
        $order: 'daterecorded DESC, serialnumber DESC',
        $limit: String(limit),
        $offset: String(offset),
      });
    },
    rows: (body) => body,
    record(row) {
      const serial = clean(row.serialnumber);
      const town = clean(row.town);
      const coords = row.geo_coordinates?.coordinates;
      const at = Array.isArray(coords) ? point(coords[1], coords[0]) : null;
      return {
        id: serial && town ? `ct-${row.listyear ?? 'x'}-${slugify(town)}-${serial}` : null,
        soldOn: saleDay(row.daterecorded),
        dateBasis: 'recorded',
        price: price(row.saleamount),
        address: clean(row.address),
        city: town,
        zip: null,
        at,
        classText: clean(row.propertytype),
        propertyType: clean(row.residentialtype) ?? clean(row.propertytype),
        extra: {
          assessedValue: price(row.assessedvalue),
          // The assessor's reason a sale is not usable as a market comparison
          // (a family transfer, a foreclosure, a multi-parcel sale). Absent on
          // an ordinary sale.
          nonUseCode: clean(row.nonusecode),
          listYear: clean(row.listyear),
        },
      };
    },
  },

  allegheny: {
    label: 'Allegheny County (Pittsburgh), PA',
    state: 'PA',
    source:
      'Allegheny County property sales transactions, via the Western Pennsylvania Regional Data Center',
    licence: 'Creative Commons CC0 (data.wprdc.org)',
    dataset: 'https://data.wprdc.org/dataset/real-estate-sales',
    newestSeen: '2026-11-23',
    pageUrl({ since, until, limit, offset, minPrice }) {
      // One request: the sale, the assessment class of the parcel, and the
      // parcel's centroid. The column list is the whole of what is read.
      const sql = `SELECT s."PARID",s."FULL_ADDRESS",s."PROPERTYCITY",s."PROPERTYZIP",s."MUNIDESC",s."RECORDDATE",s."SALEDATE",s."PRICE",s."SALEDESC",s."INSTRTYPDESC",a."CLASSDESC",a."USEDESC",c."LAT",c."LONG" FROM "5bbe6c55-bce6-4edb-9d04-68edeb6bf7b1" s LEFT JOIN "65855e14-549e-4992-b5be-d629afc676fa" a ON a."PARID"=s."PARID" LEFT JOIN "3fab7152-3f11-4788-8372-4c33f86ea813" c ON c."PIN"=s."PARID" WHERE s."PRICE">=${minPrice} AND s."SALEDATE"<='${until}'${since ? ` AND s."SALEDATE">='${since}'` : ''} ORDER BY s."SALEDATE" DESC, s."PARID" LIMIT ${limit} OFFSET ${offset}`;
      return `https://data.wprdc.org/api/3/action/datastore_search_sql?${new URLSearchParams({ sql })}`;
    },
    rows(body) {
      if (!body?.success) throw new Error('WPRDC did not answer the query');
      return body.result?.records;
    },
    record(row) {
      const parcel = clean(row.PARID);
      const soldOn = saleDay(row.SALEDATE);
      const amount = price(row.PRICE);
      const use = clean(row.USEDESC);
      return {
        id: parcel && soldOn && amount ? `allegheny-${parcel}-${soldOn}-${amount}` : null,
        soldOn,
        dateBasis: 'sale',
        price: amount,
        address: clean(String(row.FULL_ADDRESS ?? '').split(',')[0]),
        city: row.PROPERTYCITY ? titleCase(clean(row.PROPERTYCITY)) : null,
        area: clean(row.MUNIDESC),
        zip: zip5(row.PROPERTYZIP),
        at: point(row.LAT, row.LONG),
        // The use description decides land; the class decides the rest.
        classText: use && /vacant/i.test(use) ? use : clean(row.CLASSDESC),
        propertyType: use ? titleCase(use) : null,
        extra: {
          parcelId: parcel,
          recordedOn: saleDay(row.RECORDDATE),
          // The county's own verdict on whether the price is a market price.
          saleValidity: clean(row.SALEDESC),
          instrument: clean(row.INSTRTYPDESC),
        },
      };
    },
  },

  nyc: {
    label: 'New York City',
    state: 'NY',
    source: 'NYC Department of Finance, Citywide Rolling Calendar Sales',
    licence:
      'NYC Open Data: public data sets are published without licence or restriction on use (NYC Administrative Code 23-502)',
    dataset: 'https://data.cityofnewyork.us/d/usep-8jbt',
    newestSeen: '2026-10-31',
    pageUrl({ since, until, limit, offset, minPrice }) {
      const where = [
        'sale_date IS NOT NULL',
        `sale_date <= '${until}'`,
        `sale_price >= ${minPrice}`,
      ];
      if (since) where.push(`sale_date >= '${since}'`);
      return socrataUrl('data.cityofnewyork.us', 'usep-8jbt', {
        $select:
          'borough,neighborhood,building_class_category,block,lot,building_class_at_time_of,address,apartment_number,zip_code,residential_units,commercial_units,total_units,land_square_feet,gross_square_feet,year_built,sale_price,sale_date',
        $where: where.join(' AND '),
        $order: 'sale_date DESC, borough, block, lot',
        $limit: String(limit),
        $offset: String(offset),
      });
    },
    rows: (body) => body,
    record(row) {
      const bbl = bblOf(row.borough, row.block, row.lot);
      const soldOn = saleDay(row.sale_date);
      const amount = price(row.sale_price);
      // "07 RENTALS - WALKUP APARTMENTS": the number is the Department's
      // category code, the words are the category.
      const category = clean(
        String(row.building_class_category ?? '').replace(/^\d+[A-Z]?\s+/, ''),
      );
      const unit = clean(row.apartment_number);
      const street = clean(row.address);
      return {
        id: bbl && soldOn && amount ? `nyc-${bbl}-${soldOn}-${amount}` : null,
        soldOn,
        dateBasis: 'sale',
        price: amount,
        address: street ? `${street}${unit && !street.includes(unit) ? `, ${unit}` : ''}` : null,
        city: 'New York',
        area: BOROUGHS[Number(row.borough)] ?? null,
        neighbourhood: row.neighborhood ? titleCase(clean(row.neighborhood)) : null,
        zip: zip5(row.zip_code),
        at: null,
        lotKey: bbl,
        classText: category,
        propertyType: category ? titleCase(category) : null,
        extra: {
          bbl,
          buildingClass: clean(row.building_class_at_time_of),
          residentialUnits: positive(row.residential_units),
          commercialUnits: positive(row.commercial_units),
          totalUnits: positive(row.total_units),
          landSquareFeet: positive(row.land_square_feet),
          grossSquareFeet: positive(row.gross_square_feet),
          yearBuilt: positive(row.year_built),
        },
      };
    },
    /**
     * Rolling sales has no coordinates, PLUTO has one per tax lot. A condo
     * unit's own lot is not in PLUTO (it lists the building's billing lot), so
     * those rows stay without a point and are found by ZIP instead.
     */
    async locate(records, { getJson, log }) {
      const keys = [...new Set(records.map((r) => r.lotKey).filter(Boolean))];
      const found = new Map();
      for (let i = 0; i < keys.length; i += 150) {
        const batch = keys.slice(i, i + 150);
        try {
          const rows = await getJson(
            socrataUrl('data.cityofnewyork.us', '64uk-42ks', {
              $select: 'bbl,latitude,longitude',
              $where: `bbl in (${batch.join(',')})`,
              $limit: '1000',
            }),
          );
          for (const row of Array.isArray(rows) ? rows : []) {
            const at = point(row.latitude, row.longitude);
            if (at) found.set(String(row.bbl).split('.')[0], at);
          }
        } catch (err) {
          // A sale without a point is still a sale; it is not worth the run.
          log(`PLUTO lookup failed for ${batch.length} lot(s): ${err.message}`);
        }
      }
      for (const r of records) if (r.lotKey && found.has(r.lotKey)) r.at = found.get(r.lotKey);
    },
  },
};

export const PORTAL_KEYS = Object.keys(PORTALS);

export function toItem(record, portal) {
  if (!record?.id || !record.soldOn || !record.price) return null;
  const use = useOf(record.classText);
  const type = record.propertyType ?? (record.classText ? titleCase(record.classText) : 'Property');
  const city = record.city ?? record.area ?? portal.label;
  const where = [record.address, record.city, portal.state, record.zip].filter(Boolean).join(', ');
  const amount = dollars(record.price);
  const extra = Object.fromEntries(
    Object.entries(record.extra ?? {}).filter(([, v]) => v !== null && v !== undefined),
  );

  return {
    externalId: `us-sale-${record.id}`,
    kind: 'property-sale',
    title: `${amount} — ${type}, ${city}, ${portal.state}`,
    summary: `${/^[aeiou]/i.test(type) ? 'An' : 'A'} ${type.toLowerCase()}${where ? ` at ${where}` : ''} ${record.dateBasis === 'recorded' ? 'was recorded as sold' : 'sold'} for ${amount} on ${record.soldOn}.`,
    url: portal.dataset,
    publishedAt: record.soldOn,
    timeKnown: false,
    precision: 'day',
    tags: [
      'housing',
      'us',
      'property-sale',
      use ? `use:${use}` : null,
      `state:${portal.state.toLowerCase()}`,
      record.city ? `city:${slugify(record.city)}` : null,
      record.zip ? `zip:${record.zip}` : null,
      record.area ? `area:${slugify(record.area).slice(0, 40)}` : null,
      slugify(type).slice(0, 40),
      record.price >= 1_000_000 ? 'usd-million-plus' : null,
    ].filter(Boolean),
    data: {
      place: {
        country: 'US',
        state: portal.state,
        city: record.city ?? null,
        area: record.area ?? null,
        neighbourhood: record.neighbourhood ?? null,
        address: record.address ?? null,
        postcode: record.zip ?? null,
        ...(record.at ? { lat: record.at.lat, lon: record.at.lon } : {}),
      },
      price: record.price,
      currency: 'USD',
      soldOn: record.soldOn,
      dateBasis: record.dateBasis,
      propertyType: type,
      // Absent when the record states no class. Never inferred.
      ...(use ? { use } : {}),
      propertyClass: record.classText ?? null,
      ...extra,
      jurisdiction: portal.label,
      note: 'A recorded sale from the public record, not a listing. Buyer and seller names are in the public record and are deliberately not republished here. Some recorded sales are not open-market sales (family transfers, foreclosures, multi-parcel deals); where the jurisdiction flags that, the flag is kept.',
      source: portal.source,
      dataset: portal.dataset,
      licence: portal.licence,
    },
  };
}

/** Days before `day`, as a day. */
export function daysBefore(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const PAGE = 1000;

export const usPropertySales = defineAdapter({
  name: 'us-property-sales',
  title: 'US property sales (public record)',
  collection: 'housing',
  description:
    'Property sales from US public records: the address, the price actually paid, the date and the class of property, residential and commercial alike, with coordinates where the record has them. Connecticut statewide, Allegheny County (Pittsburgh) and New York City, each under a licence that allows republishing. Deed and assessor records, not MLS listings; buyer and seller names are never included. Keyless.',
  docs: 'https://dev.socrata.com/docs/queries/',
  kinds: ['property-sale'],
  cadenceMinutes: 60 * 24,
  budgetMs: 20 * 60 * 1000,
  configFields: [
    {
      key: 'portal',
      label: 'Jurisdiction',
      type: 'select',
      options: PORTAL_KEYS,
    },
    {
      key: 'minPrice',
      label: 'Minimum price',
      type: 'number',
      placeholder: '1000',
      help: 'Recorded transfers below this are nominal (one dollar, love and affection) and are skipped.',
    },
    {
      key: 'firstRunRows',
      label: 'Rows on the first run',
      type: 'number',
      placeholder: '20000',
      help: 'Newest first. Later runs read only what is new, plus an overlap for late recordings.',
    },
    { key: 'maxRows', label: 'Rows per later run', type: 'number', placeholder: '5000' },
    {
      key: 'overlapDays',
      label: 'Overlap days',
      type: 'number',
      placeholder: '45',
      help: 'Sales are recorded weeks after they happen, so each run re-reads this far behind the newest sale it has seen.',
    },
  ],
  defaults: { minPrice: 1000, firstRunRows: 20000, maxRows: 5000, overlapDays: 45 },
  defaultSources: PORTAL_KEYS.map((key) => ({
    slug: `us-property-sales-${key}`,
    name: `Property sales: ${PORTALS[key].label}`,
    config: { portal: key },
  })),

  async *pull({ config, cursor, http, log, deadline }) {
    const key = String(config.portal ?? '').toLowerCase();
    const portal = PORTALS[key];
    if (!portal)
      throw new Error(`us-property-sales needs a portal: one of ${PORTAL_KEYS.join(', ')}`);

    const minPrice = Math.max(1, Math.floor(Number(config.minPrice) || 1000));
    const first = !DAY.test(String(cursor?.since ?? ''));
    const cap = first
      ? Math.max(PAGE, Number(config.firstRunRows) || 20000)
      : Math.max(PAGE, Number(config.maxRows) || 5000);
    const overlap = Math.max(0, Number(config.overlapDays) || 45);
    const since = first ? null : daysBefore(cursor.since, overlap);
    // A deed dated next year is a typing error; several portals have them.
    const until = today();

    /* The city portal answers 503 to a healthy request often enough that one
     * retry (which the shared client already makes) is not enough. */
    const getJson = async (url) => {
      let last;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          return await http.json(url, {
            headers: { accept: 'application/json' },
            timeoutMs: 90_000,
          });
        } catch (err) {
          last = err;
          await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        }
      }
      throw last;
    };

    let newest = first ? null : cursor.since;
    let total = 0;
    for (let offset = 0; offset < cap; offset += PAGE) {
      if (deadline && Date.now() > deadline) {
        log('out of time; the next run continues from the newest sale seen');
        break;
      }
      const body = await getJson(portal.pageUrl({ since, until, limit: PAGE, offset, minPrice }));
      const rows = portal.rows(body);
      if (!Array.isArray(rows)) throw new Error(`${portal.label} did not return a list of rows`);

      const records = rows.map((row) => portal.record(row)).filter((r) => r?.id);
      if (portal.locate) await portal.locate(records, { getJson, log });
      const items = records.map((r) => toItem(r, portal)).filter(Boolean);
      for (const item of items) {
        if (!newest || item.publishedAt > newest) newest = item.publishedAt;
      }
      total += items.length;
      log(`${items.length} sale(s) in ${portal.label} at offset ${offset}`);
      // No cursor with the batch: it is saved once, when the walk ends. A run
      // that dies part way through its first backfill then starts that
      // backfill again (writes are idempotent) instead of resuming as if the
      // older pages had been read.
      yield { items };
      if (rows.length < PAGE) break;
    }
    log(`${total} sale(s) in ${portal.label}${newest ? `, newest ${newest}` : ''}`);
    return {
      cursor: newest ? { since: newest } : (cursor ?? {}),
      note: `${total} in ${portal.label}`,
    };
  },
});
