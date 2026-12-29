import { config } from '@nichedb/config';
import { describeAdapters, describeEnrichers } from '@nichedb/core';
import { geoQueryFields, geoSchema } from '@nichedb/core/geo';
import { cleanChannelName, parseName } from '@nichedb/core/names';
import { CHILD_LEVELS, normaliseKey, normaliseZip, zipKey } from '@nichedb/core/population';
import { facetFilter, linkedinKey, SENIORITY_LEVELS } from '@nichedb/core/profiles';
import {
  buildRows,
  checkNames,
  normaliseName,
  priceOut,
  queryTlds,
  tldOut,
} from '@nichedb/core/tlds';
import { CATEGORIES as TRAFFIC_CATEGORIES } from '@nichedb/core/traffic';
import { CITIES as TRANSIT_CITIES } from '@nichedb/core/transit';
import {
  goldilocksReport,
  KINDS as SCORE_KINDS,
  SORTS as SCORE_SORTS,
} from '@nichedb/db/goldilocks';
import { placesSummary } from '@nichedb/db/places';
import * as pop from '@nichedb/db/population';
import * as profiles from '@nichedb/db/profiles';
import * as q from '@nichedb/db/queries';
import * as reputationStore from '@nichedb/db/reputation';
import * as tldStore from '@nichedb/db/tlds';
import * as trafficStore from '@nichedb/db/traffic';
import { trendingReport } from '@nichedb/db/trends';
import { enqueueRun } from '@nichedb/queue';
import { whereToBuy } from '../books.js';
import { businessReport, hasInput, normaliseInput, rdapLookup } from '../business.js';
import { lookupCallerId } from '../caller-id.js';
import * as credits from '../credits.js';
import { liveReputationDeps } from '../dnsbl.js';
import { parseNumber, phoneReport } from '../phone.js';
import { parseSummaryQuery } from '../places.js';
import { areaOut } from '../population.js';
import { searchProducts } from '../products.js';
import {
  claimProfile,
  editProfile,
  profileByLinkedin,
  profileOut,
  resolveRef,
} from '../profiles.js';
import { reputationReport } from '../reputation.js';
import { allowedEnrichers, collectionOut, feedOut, itemOut, sourceOut } from '../serialize.js';
import { addSource, createFeed, Denied, editSource } from '../service.js';
import { submissionOut, submitFeed } from '../submissions.js';
import { catalogueRows, namesFrom } from '../tlds.js';
import { cityAlerts, cityTables, findStation, liveArrivals, liveVehicles } from '../transit.js';
import { airplaneReport, satelliteReport, shipReport, trainReport } from '../vehicles.js';
import { vulnReport } from '../vulns.js';
import { follow, hookCall, hooks } from '../webhooks.js';

/**
 * Every MCP tool, in the order they are worth learning. This array is the
 * single source of truth: tools/list is rendered from it and so is /docs/mcp.
 *
 * `run(args, ctx)` returns a JSON-serialisable value. Throw `toolError(msg)`
 * for "asked for something that is not there" -- that comes back as an
 * isError result the model can act on, not a transport failure.
 */
const toolError = (message) => Object.assign(new Error(message), { toolError: true });
const site = () => config.siteUrl;

function needUser(ctx) {
  if (!ctx.user)
    throw toolError(
      'This tool needs an API key: send Authorization: Bearer ndb_… (make one at /settings).',
    );
  return ctx.user;
}

/**
 * MCP tool annotations, so clients can auto-approve safe reads and ask before
 * side effects. READ touches only this database; LOOKUP is read-only but asks
 * outside services (RDAP, DNS blocklists, Open Library). write() changes state
 * here; pass destructiveHint when it overwrites or removes something, and
 * openWorldHint when it reaches out to a URL or a source.
 */
const READ = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const LOOKUP = { ...READ, openWorldHint: true };
const write = (hints = {}) => ({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
  ...hints,
});

const str = (d) => ({ type: 'string', description: d });
const int = (d) => ({ type: 'integer', description: d });
const list = (d) => ({ type: 'array', items: { type: 'string' }, description: d });

export const TOOLS = [
  {
    name: 'stats',
    title: 'Database Stats',
    annotations: READ,
    description:
      'What this deployment holds: collections, sources, items, items added today, feeds.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => q.siteStats(),
  },
  {
    name: 'list_collections',
    title: 'List Collections',
    annotations: READ,
    description: 'The collections (niches) with their source, feed and item counts.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => (await q.listCollections()).map((c) => collectionOut(c, site())),
  },
  {
    name: 'list_adapters',
    title: 'List Adapters',
    annotations: READ,
    description:
      'Every adapter this deployment can run, with the config fields each takes. Use before add_source.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => describeAdapters(),
  },
  {
    name: 'list_enrichers',
    title: 'List Enrichers',
    annotations: READ,
    description:
      'Every enricher (YouTube videos, Wikipedia, repo stats, downloads, company profiles, TL;DRs) and which collections turn it on by default. Items carry their results under `enrichment`.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => describeEnrichers(),
  },
  {
    name: 'list_sources',
    title: 'List Sources',
    annotations: READ,
    description: 'Sources with status, last run and item counts. Optionally one collection.',
    inputSchema: {
      type: 'object',
      properties: {
        collection: str('Collection slug, e.g. games (optional; see list_collections)'),
      },
    },
    run: async ({ collection }) => {
      const col = collection ? await q.getCollection(collection) : null;
      if (collection && !col) throw toolError(`No collection named ${collection}`);
      return (await q.listSources({ collectionId: col?.id ?? null })).map(sourceOut);
    },
  },
  {
    name: 'list_feeds',
    title: 'List Feeds',
    annotations: READ,
    description: 'Public feeds, most followed first. Optionally one collection.',
    inputSchema: {
      type: 'object',
      properties: { collection: str('Collection slug, e.g. games (see list_collections)') },
    },
    run: async ({ collection }) => {
      const col = collection ? await q.getCollection(collection) : null;
      if (collection && !col) throw toolError(`No collection named ${collection}`);
      return (await q.listFeeds({ collectionId: col?.id ?? null })).map((f) => feedOut(f, site()));
    },
  },
  {
    name: 'feed_items',
    title: 'Feed Items',
    annotations: READ,
    description: 'What a feed selects, newest first. Page with before_id.',
    inputSchema: {
      type: 'object',
      properties: {
        ...geoSchema,
        feed: str('Feed slug, e.g. new-on-steam (see list_feeds)'),
        limit: int('Rows to return, integer 1-200, default 30, e.g. 50'),
        before_id: int(
          'Keyset cursor: the smallest item id from the previous page, e.g. 81234567; not with sort=distance',
        ),
        offset: int('Rows to skip when sort=distance, integer, e.g. 30'),
      },
      required: ['feed'],
    },
    run: async ({ feed, limit, before_id, offset, ...location }) => {
      const f = await q.getFeed(String(feed));
      if (!f) throw toolError(`No feed named ${feed}`);
      const items = await q.feedItems(f, {
        ...geoQueryFields(location),
        offset,
        limit: Math.min(Number(limit) || 30, 200),
        beforeId: before_id ?? null,
        timeoutMs: config.web.queryTimeoutMs,
      });
      return {
        feed: feedOut(f, site()),
        items: items.map((i) => itemOut(i, site(), { enrichers: allowedEnrichers(f) })),
      };
    },
  },
  {
    name: 'recent_items',
    title: 'Recent Items',
    annotations: READ,
    description: 'Newest items, optionally narrowed to a collection, source or kind.',
    inputSchema: {
      type: 'object',
      properties: {
        ...geoSchema,
        collection: str('Collection slug, e.g. games (see list_collections)'),
        source: str('Source slug, e.g. steam-new-releases (see list_sources)'),
        kind: str('Item kind, e.g. release, title, filing (optional)'),
        limit: int('Rows to return, integer 1-200, default 30, e.g. 50'),
        before_id: int(
          'Keyset cursor: the smallest item id from the previous page, e.g. 81234567; not with sort=distance',
        ),
        offset: int('Rows to skip when sort=distance, integer, e.g. 30'),
      },
    },
    run: async ({ collection, source, kind, limit, before_id, offset, ...location }) => {
      const col = collection ? await q.getCollection(collection) : null;
      if (collection && !col) throw toolError(`No collection named ${collection}`);
      const src = source ? await q.getSource(source) : null;
      if (source && !src) throw toolError(`No source named ${source}`);
      const items = await q.recentItems({
        timeoutMs: config.web.queryTimeoutMs,
        offset,
        ...geoQueryFields(location),
        collectionId: col?.id ?? null,
        sourceId: src?.id ?? null,
        kind: kind ?? null,
        limit: Math.min(Number(limit) || 30, 200),
        beforeId: before_id ?? null,
      });
      return items.map((i) => itemOut(i, site()));
    },
  },
  {
    name: 'trending',
    title: 'Trending',
    annotations: READ,
    description:
      "What the index is filling up with more than the window before: `collections` that took the most more new items (items, prior_items, change), and `topics`, words and names turning up in more sources' item titles (count and prior_count are source-days; score is the lift). Read from a daily rollup, so it changes once a day.",
    inputSchema: {
      type: 'object',
      properties: {
        window: int('Days per window, integer 1-14, default 7, e.g. 7'),
        limit: int('Rows per list, integer 1-200, default 50, e.g. 20'),
      },
    },
    run: async ({ window, limit }) => trendingReport({ window, limit }),
  },
  {
    name: 'goldilocks',
    title: 'Goldilocks Score',
    annotations: READ,
    description:
      'Films, TV shows and video games by Goldilocks Score: the critic score and the audience score averaged, each half naming who it is from. `critics` lists every free critic score the title has, five at most, the one used in the score first; each has `score` (out of 100, for comparing), `display` (the number on the scale its source uses, e.g. 5.1/10: quote this one), `by` (who made it), `source` (its short name), `via` (where it was read) and `as_of` (the day its source dates it: Rotten Tomatoes numbers come from Wikidata and can be months old). Look one title up with `q`, or rank them with `kind` and `sort`. `gap` is audience minus critics. `id` names the title in its embeddable badge, /goldilocks/badge/<id>.svg.',
    inputSchema: {
      type: 'object',
      properties: {
        q: str('Words in the title, e.g. inception'),
        kind: { ...str('One kind only, e.g. film'), enum: SCORE_KINDS },
        sort: {
          ...str(
            'score (best first, the default), worst, newest, audience (liked more by audiences), critics (liked more by critics) or agree (both alike), e.g. audience',
          ),
          enum: SCORE_SORTS,
        },
        limit: int('Rows to return, integer 1-200, default 50, e.g. 20'),
        offset: int('Rows to skip, integer, default 0, e.g. 50'),
      },
    },
    run: async ({ q: title, kind, sort, limit, offset }) =>
      goldilocksReport({ q: title, kind, sort, limit, offset }),
  },
  {
    name: 'upcoming',
    title: 'Upcoming Items',
    annotations: READ,
    description: 'Items dated in the future (releases, launches, deadlines), soonest first.',
    inputSchema: {
      type: 'object',
      properties: {
        ...geoSchema,
        collection: str('Collection slug, e.g. games (see list_collections)'),
        days: int('How many days ahead to look, integer, default 30, e.g. 90'),
        limit: int('Rows to return, integer 1-200, default 50, e.g. 20'),
      },
    },
    run: async ({ collection, days, limit, ...location }) => {
      const col = collection ? await q.getCollection(collection) : null;
      if (collection && !col) throw toolError(`No collection named ${collection}`);
      const items = await q.upcomingItems({
        ...geoQueryFields(location),
        collectionId: col?.id ?? null,
        days: Number(days) || 30,
        limit: Math.min(Number(limit) || 50, 200),
        timeoutMs: config.web.queryTimeoutMs,
      });
      return items.map((i) => itemOut(i, site()));
    },
  },
  {
    name: 'search_items',
    title: 'Search Items',
    annotations: READ,
    description:
      'Full-text search over titles, summaries and tags. Use this first when you know a name.',
    inputSchema: {
      type: 'object',
      properties: {
        ...geoSchema,
        q: str('Search words, e.g. elden ring'),
        collection: str('Collection slug, e.g. games (see list_collections)'),
        kind: str('Item kind, e.g. release, title, filing (optional)'),
        limit: int('Rows to return, integer 1-100, default 20, e.g. 10'),
      },
      required: ['q'],
    },
    run: async ({ q: term, collection, kind, limit, ...location }) => {
      const col = collection ? await q.getCollection(collection) : null;
      if (collection && !col) throw toolError(`No collection named ${collection}`);
      const items = await q.searchItems(String(term), {
        ...geoQueryFields(location),
        collectionId: col?.id ?? null,
        kind: kind ?? null,
        limit: Math.min(Number(limit) || 20, 100),
        timeoutMs: config.web.queryTimeoutMs,
      });
      return items.map((i) => itemOut(i, site()));
    },
  },
  {
    name: 'match_items',
    title: 'Match Names to Items',
    annotations: READ,
    description:
      'Which title, channel or fixture is this name? Give a file name, a release name or a playlist entry ("Top.Gun.Maverick.2022.1080p.mkv", "US: ESPN2 HD"); it is cleaned (year, season and episode, quality tags, playlist decorations) and matched by similarity. A matchup ("NFL: Chiefs vs Bills", "Lakers @ Celtics", "Rangers at Celtic 19:45") is answered by the fixture whose two teams those are, kicking off between 36 hours ago and 7 days ahead unless date narrows it. Each result carries a score in 0..1. Use screen for films and TV, channels for television channels, sports for fixtures.',
    inputSchema: {
      type: 'object',
      properties: {
        ...geoSchema,
        q: str('The name as written, e.g. Top.Gun.Maverick.2022.1080p.mkv or US: ESPN2 HD'),
        collection: str('Collection slug: screen, channels or sports (optional), e.g. screen'),
        kind: str('Item kind: title, channel or fixture (optional), e.g. title'),
        year: int('A four-digit year to prefer, when known, e.g. 2022'),
        date: str(
          'A day (YYYY-MM-DD) to look for a fixture on, plus a day either side, e.g. 2026-11-02',
        ),
        limit: int('Rows to return, integer 1-50, default 5, e.g. 3'),
      },
      required: ['q'],
    },
    run: async ({ q: term, collection, kind, year, date, limit, ...location }) => {
      const col = collection ? await q.getCollection(collection) : null;
      if (collection && !col) throw toolError(`No collection named ${collection}`);
      const parsed = parseName(String(term));
      const sports = !col || col.slug === 'sports' || kind === 'fixture';
      const items = await q.matchItems(parsed.name, {
        ...geoQueryFields(location),
        collectionId: col?.id ?? null,
        kind: kind ?? null,
        year: Number(year) || parsed.year || null,
        teams: sports ? parsed.teams : null,
        league: parsed.league,
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(date ?? '')) ? date : null,
        fallback: parsed.kind === 'fixture' ? cleanChannelName(String(term)) : null,
        limit: Math.min(Number(limit) || 5, 50),
        timeoutMs: config.web.queryTimeoutMs,
      });
      return {
        parsed,
        items: items.map((i) => ({ ...itemOut(i, site()), score: Number(i.score) })),
      };
    },
  },
  {
    name: 'get_item',
    title: 'Get Item',
    annotations: READ,
    description: 'One item with its full adapter payload.',
    inputSchema: {
      type: 'object',
      properties: { id: int('Numeric item id from any listing, e.g. 81234567') },
      required: ['id'],
    },
    run: async ({ id }) => {
      const item = await q.getItem(Number(id));
      if (!item) throw toolError(`No item ${id}`);
      return itemOut(item, site());
    },
  },
  {
    name: 'places_nearby',
    title: 'Places and Transit Nearby',
    annotations: READ,
    description:
      'What is within walking distance of a point in the US: per category of everyday place (grocery, restaurant, cafe, bar, park, school, pharmacy, health, bank, library, shopping, fitness, entertainment) the count inside the radius and the nearest one, from OpenStreetMap (© OpenStreetMap contributors, ODbL), plus the nearest transit stops and rail stations with their routes and modes.',
    inputSchema: {
      type: 'object',
      required: ['lat', 'long'],
      properties: {
        lat: { type: 'number', minimum: -90, maximum: 90, description: 'Latitude, e.g. 37.710221' },
        long: {
          type: 'number',
          minimum: -180,
          maximum: 180,
          description: 'Longitude, e.g. -122.450602',
        },
        radius: { type: 'number', description: 'Radius, default 0.8 km (0.5 mi), at most 5 km' },
        unit: { type: 'string', enum: ['km', 'mi'], description: 'Unit of radius, default km' },
        transit: int('How many nearest transit stops and stations, default 10, max 50'),
      },
    },
    run: async (args) => {
      let parsed;
      try {
        parsed = parseSummaryQuery({
          lat: args.lat,
          long: args.long,
          radius: args.radius,
          unit: args.unit,
          transit: args.transit,
        });
      } catch (err) {
        throw toolError(err.message);
      }
      return { query: parsed, ...(await placesSummary(parsed)) };
    },
  },
  {
    name: 'population',
    title: 'Population Lookup',
    annotations: READ,
    description:
      'Population and demography, drilled down from the world to the ZIP code. Give a `key` (us, us-ca, us-ca-los-angeles, gb, gb-england-london), a US `zip`, or a place name in `q`; no argument is the world. Answers with the area (population, year, measures: age, income, home value, rent, poverty, education, unemployment, race and Hispanic origin for the US; growth, age structure, births, deaths, fertility, life expectancy, migration, GDP per head and Gini for countries), how many areas of each level it contains, and the largest of its children at `level` (country, state, city or zip). Sources: World Bank, US Census ACS 5-year, GeoNames.',
    inputSchema: {
      type: 'object',
      properties: {
        key: str('Area key, e.g. us, us-ca, us-ca-los-angeles, us-90210, de (optional)'),
        zip: str('A US ZIP code (optional), 5 digits, e.g. 90210'),
        q: str('A place name to look up, e.g. Springfield (optional)'),
        level: str('Which children to list: country, state, city or zip (optional)'),
        limit: int('Children to list, default 20, max 500'),
        offset: int('Skip this many children, for paging'),
      },
    },
    run: async ({ key, zip, q: term, level, limit, offset }) => {
      const n = Math.min(Math.max(1, Number(limit) || 20), 500);
      const skip = Math.max(0, Number(offset) || 0);
      if (term && !zip && !key) {
        const z = normaliseZip(term);
        if (!z) return { q: term, areas: (await pop.areasNamed(term, { limit: n })).map(areaOut) };
        zip = z;
      }
      const areaKey = zip
        ? normaliseZip(zip)
          ? zipKey(normaliseZip(zip))
          : null
        : key
          ? normaliseKey(key)
          : null;
      if ((zip || key) && !areaKey) throw toolError('That is not an area key or a ZIP code.');
      if (!areaKey) {
        const [levels, list] = await Promise.all([
          pop.populationStats(),
          pop.areasIn({ level: 'country', limit: n, offset: skip }),
        ]);
        return { levels, total: list.total, countries: list.areas.map(areaOut) };
      }
      const row = await pop.areaByKey(areaKey);
      if (!row) throw toolError(`No area ${areaKey}. Try q with its name.`);
      const counts = await pop.childCounts(areaKey);
      const offered = (CHILD_LEVELS[row.data?.level] ?? []).filter((l) => counts[l] > 0);
      const child = offered.includes(level) ? level : offered[0];
      const list = child
        ? await pop.areasIn({ within: areaKey, level: child, limit: n, offset: skip })
        : null;
      return {
        area: areaOut(row),
        contains: counts,
        children: child
          ? { level: child, total: list.total, areas: list.areas.map(areaOut) }
          : null,
      };
    },
  },
  {
    name: 'where_to_buy_book',
    title: 'Where to Buy a Book',
    annotations: LOOKUP,
    description:
      "Where to buy a book. Give an `isbn` (10 or 13 digits, hyphens fine), or a `title` and `author`, or `item` (a books-collection item id). Answers with the edition from Open Library (title, authors, publisher, pages, cover), `online`: links at Amazon, Bookshop.org, Barnes & Noble, Books-A-Million, Target, Walmart, Powell's, ThriftBooks, Better World Books, AbeBooks, eBay, BookFinder, Google Play Books, Kobo, Libby and WorldCat, each with `kind` (new, used, ebook, borrow) and `sponsored`. Give a US `zip` for `inStore`: the chains' store finders for that ZIP and the bookshops and libraries within 10 miles from OpenStreetMap, with address, phone, hours and distance. Most sellers publish no stock or prices, so call a shop with the ISBN; `statedOffers` lists the ones whose own page data does state a price and stock for this ISBN (from the product graph, with `seenAt`).",
    inputSchema: {
      type: 'object',
      properties: {
        isbn: str('ISBN-10 or ISBN-13, hyphens fine (optional), e.g. 978-0-14-143951-8'),
        title: str('Title, when there is no ISBN (optional), e.g. Pride and Prejudice'),
        author: str('Author, with a title (optional), e.g. Jane Austen'),
        item: str('A books-collection item id (optional), e.g. 81234567'),
        zip: str('A US ZIP code for shops near you (optional), 5 digits, e.g. 97209'),
      },
    },
    run: async (args) => {
      const out = await whereToBuy(args);
      if (out.error) throw toolError(out.error);
      return out;
    },
  },
  {
    name: 'find_product',
    title: 'Find a Product Across Stores',
    annotations: LOOKUP,
    description:
      'Find a product and every store selling it, from the product graph: offers that stores state in their own product page data (schema.org Product/Offer), read by the pit.world crawler and joined across stores by barcode or part number. Give `gtin` (any UPC, EAN, ISBN-13 or GTIN-14; hyphens fine) or `brand` + `mpn` for an exact product, or `q` for words (a name, brand, part number or SKU; a bare barcode in `q` works too). `host` keeps one store. Each product has `key`, `name`, `brand`, `gtin`, `mpn`, `stores`, `lowPrice` + `currency` (only when every buyable offer shares one currency) and `offers` sorted buyable-first then cheapest: `seller`, `host`, `price`, `currency`, `availability` (schema.org word: InStock, OutOfStock, PreOrder...), `condition`, `variant`, `offerUrl`, `seenAt`. Prices are what the page said when last read, not live; quote `seenAt` with them. No store pays to be listed.',
    inputSchema: {
      type: 'object',
      properties: {
        q: str('Words to match (optional), e.g. sony wh-1000xm5'),
        gtin: str('A UPC, EAN, ISBN-13 or GTIN-14 (optional), e.g. 0027242923232'),
        brand: str('Brand, with mpn (optional), e.g. Bosch'),
        mpn: str("The maker's part number, with brand (optional), e.g. GSR12V-300B22"),
        host: str('Only this store (optional), e.g. example-shop.com'),
        limit: int('Products to return, integer 1-50, default 10, e.g. 5'),
      },
    },
    run: async (args) => {
      const out = await searchProducts({ limit: 10, ...args });
      if (out.error) throw toolError(out.error);
      return {
        count: out.products.length,
        products: out.products.map((p) => ({
          ...p,
          page: `${config.siteUrl}/products/${encodeURIComponent(p.key)}`,
        })),
      };
    },
  },
  {
    name: 'create_feed',
    title: 'Create Feed',
    annotations: write(),
    description:
      'Save a query as a feed (needs a key). Sources, kinds and tags narrow; q is a text match; upcoming keeps only future-dated items.',
    inputSchema: {
      type: 'object',
      properties: {
        ...geoSchema,
        collection: str('Collection slug, e.g. games (see list_collections)'),
        name: str('Display name for the feed, e.g. Rust releases'),
        description: str('One line about the feed (optional), e.g. Every Rust crate release'),
        sources: list('Source slugs to include (optional), e.g. ["crates"]'),
        kinds: list('Item kinds to include (optional), e.g. ["release"]'),
        tags: list('Tags, any one matches (optional), e.g. ["rust", "cli"]'),
        q: str('Text the items must match (optional), e.g. tokio'),
        upcoming: {
          type: 'boolean',
          description: 'true keeps only items dated in the future, e.g. true; default false',
        },
        enrichers: list(
          'Enricher names to show (see list_enrichers), e.g. ["youtube"]; omit for the collection defaults',
        ),
        public: { type: 'boolean', description: 'Listed publicly, true or false, default true' },
      },
      required: ['collection', 'name'],
    },
    run: async (args, ctx) => {
      const user = needUser(ctx);
      const feed = await createFeed(user, {
        collection: args.collection,
        name: args.name,
        description: args.description,
        query: {
          ...geoQueryFields(args),
          sources: args.sources,
          kinds: args.kinds,
          tags: args.tags,
          q: args.q,
          upcoming: args.upcoming,
          enrichers: args.enrichers,
        },
        isPublic: args.public,
      });
      return feedOut(await q.getFeed(feed.slug), site());
    },
  },
  {
    name: 'follow_feed',
    title: 'Follow Feed',
    annotations: write({ idempotentHint: true }),
    description: 'Follow a feed as the key owner (needs a key). Channels: webpush, email, webhook.',
    inputSchema: {
      type: 'object',
      properties: {
        feed: str('Feed slug, e.g. new-on-steam (see list_feeds)'),
        channels: list('Delivery channels: webpush, email, webhook; default ["webpush", "email"]'),
        webhook_url: str(
          'https URL for the webhook channel, e.g. https://example.com/hooks/nichedb',
        ),
        webhook_secret: str(
          'Shared secret the receiver verifies signatures with, any string, e.g. s3cret-value',
        ),
      },
      required: ['feed'],
    },
    run: async ({ feed, channels, webhook_url, webhook_secret }, ctx) => {
      const user = needUser(ctx);
      const f = await q.getFeed(String(feed));
      if (!f) throw toolError(`No feed named ${feed}`);
      await follow(user, f, {
        channels,
        webhookUrl: webhook_url ?? null,
        webhookSecret: webhook_secret ?? null,
      });
      return { ok: true, feed: feedOut(await q.getFeed(f.slug), site()) };
    },
  },
  {
    name: 'list_webhooks',
    title: 'List Webhooks',
    annotations: READ,
    description:
      "The key owner's account webhook endpoints (never their secrets) and the event types this site emits. Needs a key.",
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, ctx) => {
      const user = needUser(ctx);
      return {
        endpoints: await hooks.listEndpoints(String(user.id)),
        event_types: hooks.eventTypes,
      };
    },
  },
  {
    name: 'create_webhook',
    title: 'Create Webhook',
    annotations: write(),
    description:
      'Add an account webhook: signed POSTs (Standard Webhooks + CloudEvents) to an https URL for events such as feed.item.published (new items in feeds you follow), feed.followed, feed.created, submission.approved. Patterns like feed.* work; omit events for all. Returns the signing secret. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: {
        url: str(
          'Public https URL that receives the POSTs, e.g. https://example.com/hooks/nichedb',
        ),
        events: list(
          'Event types or patterns, default all, e.g. ["feed.*", "submission.approved"]',
        ),
        description: str('A note for yourself (optional), e.g. staging receiver'),
      },
      required: ['url'],
    },
    run: async ({ url, events, description }, ctx) => {
      const user = needUser(ctx);
      return hookCall(() =>
        hooks.createEndpoint(String(user.id), { url, events, description: description ?? '' }),
      );
    },
  },
  {
    name: 'update_webhook',
    title: 'Update Webhook',
    annotations: write({ destructiveHint: true, idempotentHint: true }),
    description:
      'Change an account webhook: url, events, description, or enabled (true turns it back on and clears its failure count). Needs a key.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Webhook id from list_webhooks, e.g. wh_01JB2X3Y4Z'),
        url: str('New https URL (optional), e.g. https://example.com/hooks/v2'),
        events: list('New event types or patterns (optional), e.g. ["feed.item.published"]'),
        description: str('New note (optional), e.g. production receiver'),
        enabled: {
          type: 'boolean',
          description: 'true turns it on and clears failures, false pauses it',
        },
      },
      required: ['id'],
    },
    run: async ({ id, ...patch }, ctx) => {
      const user = needUser(ctx);
      return hookCall(() => hooks.updateEndpoint(String(user.id), String(id), patch));
    },
  },
  {
    name: 'delete_webhook',
    title: 'Delete Webhook',
    annotations: write({ destructiveHint: true, idempotentHint: true }),
    description: 'Remove an account webhook and its delivery log. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: { id: str('Webhook id from list_webhooks, e.g. wh_01JB2X3Y4Z') },
      required: ['id'],
    },
    run: async ({ id }, ctx) => {
      const user = needUser(ctx);
      return hookCall(() => hooks.deleteEndpoint(String(user.id), String(id)));
    },
  },
  {
    name: 'test_webhook',
    title: 'Send Test Webhook',
    annotations: write({ openWorldHint: true }),
    description:
      'Send a webhook.test event to one of your endpoints now and report the HTTP status. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: { id: str('Webhook id from list_webhooks, e.g. wh_01JB2X3Y4Z') },
      required: ['id'],
    },
    run: async ({ id }, ctx) => {
      const user = needUser(ctx);
      return hookCall(() => hooks.test(String(user.id), String(id)));
    },
  },
  {
    name: 'rotate_webhook_secret',
    title: 'Rotate Webhook Secret',
    annotations: write({ destructiveHint: true }),
    description:
      'Replace a webhook signing secret; the old one stops working at once. Returns the new secret. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: { id: str('Webhook id from list_webhooks, e.g. wh_01JB2X3Y4Z') },
      required: ['id'],
    },
    run: async ({ id }, ctx) => {
      const user = needUser(ctx);
      return hookCall(() => hooks.rotateSecret(String(user.id), String(id)));
    },
  },
  {
    name: 'webhook_deliveries',
    title: 'Webhook Deliveries',
    annotations: READ,
    description:
      'Recent webhook deliveries with status, attempts, last error and payload: for one endpoint, or all of yours. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str('Webhook id (optional; omit for all of yours), e.g. wh_01JB2X3Y4Z'),
        limit: int('Rows to return, integer 1-200, default 20, e.g. 50'),
      },
    },
    run: async ({ id, limit }, ctx) => {
      const user = needUser(ctx);
      return {
        deliveries: await hookCall(() =>
          hooks.deliveries(String(user.id), { endpointId: id ?? undefined, limit: limit ?? 20 }),
        ),
      };
    },
  },
  {
    name: 'submit_feed',
    title: 'Suggest a Feed',
    annotations: write({ idempotentHint: true }),
    description:
      'Suggest an RSS or Atom feed for the index. No key needed. An admin reviews every suggestion before anything is fetched; approved podcast feeds are handed to rssamplifier, everything else becomes a source here.',
    inputSchema: {
      type: 'object',
      properties: {
        url: str('The feed URL, starting with https://'),
        collection: str(
          'Collection slug it belongs in, e.g. podcasts (optional; an admin decides otherwise)',
        ),
        note: str('Why it belongs here: who publishes it, what it covers (optional)'),
        email: str('Where to hear back, if you are not sending a key (optional)'),
      },
      required: ['url'],
    },
    run: async (args, ctx) => {
      const { submission, duplicate } = await submitFeed({
        user: ctx.user ?? null,
        url: args.url,
        collection: args.collection ?? null,
        note: args.note ?? null,
        email: args.email ?? null,
      });
      return {
        ok: true,
        duplicate,
        submission: submissionOut(submission),
        note: duplicate
          ? 'That feed was already suggested and is waiting for review.'
          : 'Suggested. An admin will review it; approved feeds appear on their collection page.',
      };
    },
  },
  {
    name: 'search_profiles',
    title: 'Search Profiles',
    annotations: READ,
    description:
      'People: one entry per person assembled from every app that serves their OpenProfile.md (podcasters from p0dcasters, public profiles from OutreachGraph). Search by name, headline or anything in the document; newest change first. Each answer carries the page, the openprofile.md URL, accounts, topics, Broadcast shows, the Guest section, and the job title, company and seniority the person published (filter on them with title, company, seniority or tags).',
    inputSchema: {
      type: 'object',
      properties: {
        q: str('Text to match against the name, headline and document (optional)'),
        since: str(
          'ISO 8601 time: only profiles changed after it (optional), e.g. 2026-10-01T00:00:00Z',
        ),
        title: str('Job title, matched as its tag (`CTO` is title:cto) (optional)'),
        company: str('Company domain, URL or name (optional), e.g. example.com'),
        seniority: {
          type: 'string',
          enum: SENIORITY_LEVELS,
          description: 'Seniority derived from the title (optional)',
        },
        tags: list('Facet tags every result must carry: title:…, company:…, seniority:…'),
        limit: int('Rows to return, integer 1-200, default 30, e.g. 50'),
      },
    },
    run: async ({ q: term, since, limit, title, company, seniority, tags }) => {
      let facets;
      try {
        facets = facetFilter({ title, company, seniority, tags });
      } catch (err) {
        throw toolError(err.message);
      }
      return (
        await profiles.listProfiles({
          q: term ?? null,
          since: since ?? null,
          limit: Math.min(Number(limit) || 30, 200),
          tags: facets,
        })
      ).map(profileOut);
    },
  },
  {
    name: 'find_profile_by_linkedin',
    title: 'Find Profile by LinkedIn',
    annotations: READ,
    description:
      'The public profile a LinkedIn profile or company URL belongs to (linkedin.com/in/… or /company/…), or null. LinkedIn only: profiles are never looked up by email.',
    inputSchema: {
      type: 'object',
      properties: { url: str('A LinkedIn URL, e.g. https://www.linkedin.com/in/ada') },
      required: ['url'],
    },
    run: async ({ url }) => {
      if (!linkedinKey(url)) throw toolError('Not a LinkedIn profile or company URL.');
      const profile = await profileByLinkedin(String(url));
      return profile ? { profile: profileOut(profile), markdown: profile.doc } : null;
    },
  },
  {
    name: 'get_profile',
    title: 'Get Profile',
    annotations: READ,
    description:
      'One person by id, `<slug>-<id>` or handle: the parsed view and the OpenProfile.md as served.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: str('Profile id, slug-id or handle, e.g. 4821, ada-lovelace-4821 or ada'),
      },
      required: ['ref'],
    },
    run: async ({ ref }) => {
      const { profile } = await resolveRef(String(ref));
      if (!profile?.public) throw toolError(`No profile ${ref}`);
      return { profile: profileOut(profile), markdown: profile.doc };
    },
  },
  {
    name: 'claim_profile',
    title: 'Claim Profile',
    annotations: write({ idempotentHint: true }),
    description:
      'Claim a profile as the key owner (needs a key). Proven when the key owner’s email is one the profile lists, or when the person’s site or show page links back to the profile’s nichedb page. An admin may claim on behalf of an email.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: str('Profile id, slug-id or handle, e.g. 4821, ada-lovelace-4821 or ada'),
        email: str('Admins only: claim it for this email address, e.g. ada@example.com'),
      },
      required: ['ref'],
    },
    run: async ({ ref, email }, ctx) => {
      const user = needUser(ctx);
      const { profile } = await resolveRef(String(ref));
      if (!profile) throw toolError(`No profile ${ref}`);
      const out = await claimProfile(user, profile, { email: email ?? null });
      return { ...out, profile: profileOut(await profiles.getProfile(profile.id)) };
    },
  },
  {
    name: 'update_profile',
    title: 'Update Profile',
    annotations: write({ destructiveHint: true, idempotentHint: true }),
    description:
      'Edit a profile you own (needs a key). Send `markdown`, a whole OpenProfile.md that replaces what you wrote before, or any of `name`, `headline`, `emoji`, `pronouns`, `web`, `identity` (key: value, null removes), `sections` (name: body, `none` removes), `handle`, `public`. What you write wins over every source and survives every re-read.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: str('Profile id, slug-id or handle, e.g. 4821, ada-lovelace-4821 or ada'),
        markdown: str('A complete OpenProfile.md document as Markdown, starting "# Name"'),
        name: str('Display name, e.g. Ada Lovelace'),
        headline: str('One-line headline, e.g. Founder at Example Labs'),
        emoji: str(
          'Your mark next to your name: one emoji or an OpenEmoji :shortcode:; empty removes',
        ),
        pronouns: str('As you write them (she/her, they/them, any); empty removes, never inferred'),
        web: str('Your home page (Website, Homepage and Site are the same key); empty removes'),
        identity: {
          type: 'object',
          description:
            'Identity keys: Kind, Emoji, Pronouns, Web, Email, Location, ...; null removes',
        },
        sections: {
          type: 'object',
          description:
            'Section bodies by name (accounts, topics, broadcast, guest, ...); the word none removes one',
        },
        handle: str(
          'Your URL handle, lowercase letters, digits and dashes, e.g. ada for /c/profiles/ada',
        ),
        public: { type: 'boolean', description: 'Listed and pulled by other directories' },
      },
      required: ['ref'],
    },
    run: async (args, ctx) => {
      const user = needUser(ctx);
      const { profile } = await resolveRef(String(args.ref));
      if (!profile) throw toolError(`No profile ${args.ref}`);
      const updated = await editProfile(user, profile, {
        markdown: typeof args.markdown === 'string' ? args.markdown : undefined,
        patch: {
          name: args.name,
          headline: args.headline,
          emoji: args.emoji,
          pronouns: args.pronouns,
          web: args.web,
          identity: args.identity,
          sections: args.sections,
        },
        handle: args.handle,
        isPublic: args.public,
      });
      return { profile: profileOut(updated), markdown: updated.doc };
    },
  },
  {
    name: 'add_source',
    title: 'Add Source',
    annotations: write({ openWorldHint: true }),
    description:
      'Add a source: an adapter with a config, fetched on a schedule (needs a key; admins and Pro). Call list_adapters first for the fields.',
    inputSchema: {
      type: 'object',
      properties: {
        adapter: str('Adapter name from list_adapters, e.g. github-releases'),
        collection: str("Collection slug, e.g. packages; defaults to the adapter's"),
        name: str('Display name, e.g. Bun releases'),
        config: {
          type: 'object',
          description: 'Adapter config fields from list_adapters, e.g. {"repo": "oven-sh/bun"}',
        },
        cadence_minutes: int('Minutes between fetches, integer 5-1440, e.g. 60'),
      },
      required: ['adapter'],
    },
    run: async (args, ctx) => {
      const user = needUser(ctx);
      const s = await addSource(user, {
        adapter: args.adapter,
        collection: args.collection,
        name: args.name,
        config: args.config ?? {},
        cadenceMinutes: args.cadence_minutes,
      });
      await enqueueRun(s.id).catch(() => {});
      return sourceOut(await q.getSource(s.slug));
    },
  },
  {
    name: 'run_source',
    title: 'Run Source Now',
    annotations: write({ openWorldHint: true }),
    description:
      'Fetch a source now instead of waiting for its schedule (needs a key; owner or admin).',
    inputSchema: {
      type: 'object',
      properties: { source: str('Source slug, e.g. steam-new-releases (see list_sources)') },
      required: ['source'],
    },
    run: async ({ source }, ctx) => {
      const user = needUser(ctx);
      const s = await q.getSource(String(source));
      if (!s) throw toolError(`No source named ${source}`);
      await editSource(user, s, {}); // permission check
      await q.requestRun(s.id);
      await enqueueRun(s.id, { force: true }).catch(() => {});
      return { ok: true, source: s.slug };
    },
  },
  {
    name: 'search_tlds',
    title: 'Search TLDs',
    annotations: READ,
    description:
      "Top-level domains: every label in IANA's root, with type, registry, RDAP server and each registrar's one-year register/renew/transfer price (Porkbun, Dynadot, Cloudflare, OVHcloud). Sorted by renewal by default, because the first year is a promotion. `best` is the cheapest USD price across registrars; with `registrar` it is that registrar's own price in its currency. Answers carry facet counts. `trap: true` keeps only labels that renew at 2x the first year or more.",
    inputSchema: {
      type: 'object',
      properties: {
        q: str('Text in the label, its Unicode form or the registry name (optional)'),
        type: str(
          'generic, country-code, sponsored, generic-restricted, infrastructure, test; comma separated (optional)',
        ),
        manager: str('Exact registry name, as IANA writes it (optional)'),
        registrar: str(
          'porkbun, dynadot, cloudflare, ovh (optional): only labels it sells, at its prices',
        ),
        max_renew: { type: 'number', description: 'Highest renewal price (optional)' },
        max_register: { type: 'number', description: 'Highest first-year price (optional)' },
        trap: { type: 'boolean', description: 'Only labels renewing at 2x the first year or more' },
        idn: {
          type: 'boolean',
          description: 'true: internationalised labels only; false: ASCII only',
        },
        status: str('delegated (default), removed, or all, e.g. removed'),
        sort: str(
          'renew (default), register, transfer, restore, ratio, tld, registrars, type, manager, first_seen',
        ),
        order: str('Sort direction: asc or desc, e.g. desc'),
        limit: int('Rows to return, integer 1-500, default 50, e.g. 100'),
        offset: int('Rows to skip for paging, integer, default 0, e.g. 50'),
      },
    },
    run: async (args = {}) => {
      const result = queryTlds(await catalogueRows(), {
        ...args,
        limit: Math.min(Number(args.limit) || 50, 500),
      });
      return {
        total: result.total,
        facets: result.facets,
        tlds: result.rows.map((r) => tldOut(r, site())),
      };
    },
  },
  {
    name: 'get_tld',
    title: 'Get TLD',
    annotations: READ,
    description:
      'One top-level domain: type, registry, RDAP server, when it entered or left the root, every registrar price (register, renew, transfer, restore, promotions, privacy, restrictions) and its change history.',
    inputSchema: {
      type: 'object',
      properties: { tld: str('The label, with or without the dot; Unicode or xn-- both work') },
      required: ['tld'],
    },
    run: async ({ tld }) => {
      const raw = String(tld ?? '')
        .toLowerCase()
        .replace(/^\./, '');
      const ascii = normaliseName(`x.${raw}`)?.slice(2) ?? raw;
      const row = await tldStore.getTld(ascii);
      if (!row) throw toolError(`.${raw} is not in IANA's list`);
      const [built] = buildRows({ tlds: [row], prices: row.prices.filter((p) => !p.gone_at) });
      return {
        ...tldOut(built, site()),
        no_longer_sold_at: row.prices.filter((p) => p.gone_at).map(priceOut),
        changes: row.changes,
      };
    },
  },
  {
    name: 'tld_changes',
    title: 'TLD Changes',
    annotations: READ,
    description:
      "Top-level domains added to or removed from IANA's root, newest first, with the IANA list version each happened in. Nobody else publishes this diff.",
    inputSchema: {
      type: 'object',
      properties: {
        since: str('ISO 8601 time: only changes after it (optional), e.g. 2026-01-01T00:00:00Z'),
        change: str('added, removed or returned (optional), e.g. added'),
        limit: int('Rows to return, integer 1-1000, default 100, e.g. 25'),
      },
    },
    run: async ({ since, change, limit }) =>
      tldStore.listChanges({
        since: since ?? null,
        change: ['added', 'removed', 'returned'].includes(change) ? change : null,
        limit: limit ?? 100,
      }),
  },
  {
    name: 'check_domain',
    title: 'Check Domain Registration',
    annotations: LOOKUP,
    description:
      'Is a domain name registered? Asks each registry over RDAP. Give `name` as a full name (foo.watches), or a bare word with `tlds` (foo + com,dev,io), or several names comma separated. Each answer is registered (with registrar and expiry), not_registered, or unknown. not_registered means the registry holds no registration; the name may still be reserved or premium, so it is not a promise that it is for sale. unknown (no RDAP server, a timeout, a 429) is never a yes. Each answer carries the cheapest known USD price for its ending.',
    inputSchema: {
      type: 'object',
      properties: {
        name: str(
          'A full name, a bare word with tlds, or names comma separated, e.g. foo.watches or a.com,b.dev',
        ),
        tlds: str('Endings to try a bare word under, comma separated (optional)'),
      },
      required: ['name'],
    },
    run: async ({ name, tlds }) => {
      const { names, truncated } = namesFrom({ name, tlds });
      if (!names.length) throw toolError('name is required');
      const rows = await catalogueRows();
      const byTld = new Map(rows.map((r) => [r.tld, r]));
      const results = await checkNames(names, {
        rdapFor: async (t) => byTld.get(t)?.rdap ?? null,
        userAgent: `niche-db/0.1 (+${site()})`,
      });
      return {
        truncated,
        results: results.map((r) => ({ ...r, cheapest: byTld.get(r.tld)?.best ?? null })),
      };
    },
  },
  {
    name: 'caller_id_lookup',
    title: 'Caller ID Lookup',
    annotations: LOOKUP,
    description:
      'The caller ID name (CNAM) for a US or Canadian number: the name a phone shows when it calls, usually the business for a business line and often none for a mobile, plus the line type and carrier as the network has them today (ports included). A paid lookup, cached 30 days and capped daily; answers `callerId` { name, lineType, carrier, ocn, ported, lookedUpAt }.',
    inputSchema: {
      type: 'object',
      properties: { number: str('A US or Canadian number, e.g. +1 202 456 1111') },
      required: ['number'],
    },
    run: async ({ number }) => {
      const n = parseNumber(number);
      if (!n) throw toolError('not a phone number with its country code');
      const r = await lookupCallerId(n.e164);
      if (r.error) throw toolError(r.error);
      return { number: n.e164, ...r };
    },
  },
  {
    name: 'phone_lookup',
    title: 'Phone Number Lookup',
    annotations: LOOKUP,
    description:
      'A phone number, with its country code (+1 202 555 0143; ten digits are read as North American). Answers `number` (valid, country, national and international format, line type where the country publishes it), and for North America `areaCode`, `exchange`, `block` and `carrier` (the carrier the block was ASSIGNED to by NANPA, with a landline/wireless/voip guess from its name; ports are not public), `reports.fcc` (unwanted-call complaints naming it as caller or call-back number: count, types, recent) and `reports.sms` (the smshub.dev SMS blacklist), and `businesses` that publish it. Never the owner of a personal line.',
    inputSchema: {
      type: 'object',
      properties: { number: str('A phone number with country code, e.g. +1 202 555 0143') },
      required: ['number'],
    },
    run: async ({ number }) => {
      const r = await phoneReport(number);
      if (r.error) throw toolError(r.error);
      return r;
    },
  },
  {
    name: 'airplane_lookup',
    title: 'Aircraft Lookup',
    annotations: LOOKUP,
    description:
      'An aircraft by N-number (N172SP, or 172SP), Mode S hex (A2D8E1) or flight callsign (UAL1895), or words to search the US register (Cessna 172). Answers `record` (the FAA registration: maker, model, year, seats, engines, airworthiness, status, expiry, hex; private owners are withheld) and `live` (where adsb.lol sees it now: lat, lon, altitude, speed, squawk), or `matches` for words. A foreign aircraft has no record but may be live.',
    inputSchema: {
      type: 'object',
      properties: { query: str('N-number, hex, callsign or words, e.g. N172SP') },
      required: ['query'],
    },
    run: async ({ query }) => {
      const r = await airplaneReport(query);
      if (r.error) throw toolError(r.error);
      return r;
    },
  },
  {
    name: 'satellite_lookup',
    title: 'Satellite Lookup',
    annotations: LOOKUP,
    description:
      'A satellite, rocket stage or piece of debris by NORAD number (25544), international designator (1998-067A) or name. Answers `record` (GCAT: owner, country, maker, launch and reentry dates, mass, orbit, status), `tle` (latest elements from SatNOGS) and `position` (where it is over the Earth now: lat, lon, altitude km, speed, period, and how old the elements are), or `matches` for a designator or name.',
    inputSchema: {
      type: 'object',
      properties: { query: str('NORAD number, designator or name, e.g. 25544') },
      required: ['query'],
    },
    run: async ({ query }) => {
      const r = await satelliteReport(query);
      if (r.error) throw toolError(r.error);
      return r;
    },
  },
  {
    name: 'ship_lookup',
    title: 'Ship Lookup',
    annotations: LOOKUP,
    description:
      'A ship or boat by MMSI (9 digits), IMO number (7 digits) or name, from open AIS (Digitraffic, northern Baltic). Answers `record` (name, type, flag, size, call sign, stated destination, last position) and `live` (position, speed, course, navigation status now, when in range), or `matches` for a name.',
    inputSchema: {
      type: 'object',
      properties: { query: str('MMSI, IMO or name, e.g. 230629000') },
      required: ['query'],
    },
    run: async ({ query }) => {
      const r = await shipReport(query);
      if (r.error) throw toolError(r.error);
      return r;
    },
  },
  {
    name: 'train_lookup',
    title: 'Train Lookup',
    annotations: LOOKUP,
    description:
      'A train by number (Amtrak 5, VIA 1, IC 1, or a bare number) or a European station by name. Answers `record` (the stored run: operator, route, origin, destination, state, delay, last and next stop, every stop with scheduled and actual times; or a station with UIC code, coordinates and operators) and `live` (the same run rebuilt from the upstream now), or `matches` when several runs or stations fit. Amtrak and VIA Rail via Amtraker, Finland via Fintraffic, stations via Trainline (ODbL).',
    inputSchema: {
      type: 'object',
      properties: { query: str('Train number, run id or station name, e.g. Amtrak 5') },
      required: ['query'],
    },
    run: async ({ query }) => {
      const r = await trainReport(query);
      if (r.error) throw toolError(r.error);
      return r;
    },
  },
  {
    name: 'transit_station',
    title: 'Transit Station Arrivals',
    annotations: LOOKUP,
    description:
      'Next arrivals and the timetable at a public transit station. Give `city` (nyc, boston, bay-area, chicago, london) and `station` (a station id from transit_city, or a name to match). Answers the station (lines, place, step-free), `arrivals` (line, toward, due time, minutes away; live from the agency) and `schedule` (per line and direction on weekdays, Saturday and Sunday: first and last departure, trips and busiest hour).',
    inputSchema: {
      type: 'object',
      properties: {
        city: str('City slug, e.g. nyc'),
        station: str('Station id or name, e.g. 127 or Times Sq'),
      },
      required: ['city', 'station'],
    },
    run: async ({ city, station }) => {
      if (!TRANSIT_CITIES[city])
        throw toolError(`Unknown city ${city}: ${Object.keys(TRANSIT_CITIES).join(', ')}`);
      let s = await findStation(city, station);
      if (!s) {
        const t = await cityTables(city);
        const want = String(station).toLowerCase();
        s =
          t.stations.find((x) => x.data.name.toLowerCase() === want) ??
          t.stations.find((x) => x.data.name.toLowerCase().includes(want));
      }
      if (!s) throw toolError(`No station ${station} in ${city}`);
      return {
        station: {
          id: s.data.stationId,
          name: s.data.name,
          lines: s.data.lines,
          place: s.data.place,
        },
        arrivals: await liveArrivals(city, s),
        schedule: s.data.schedule,
      };
    },
  },
  {
    name: 'transit_city',
    title: 'City Transit Overview',
    annotations: LOOKUP,
    description:
      'A city’s public transit now: its lines, its stations (id, name, lines), the service alerts in force and, with `vehicles: true`, every vehicle position the agency publishes. Cities: nyc, boston, bay-area, chicago, london, toronto, philadelphia.',
    inputSchema: {
      type: 'object',
      properties: {
        city: str('City slug, e.g. london'),
        vehicles: { type: 'boolean', description: 'Include live vehicle positions' },
      },
      required: ['city'],
    },
    run: async ({ city, vehicles }) => {
      const c = TRANSIT_CITIES[city];
      if (!c) throw toolError(`Unknown city ${city}: ${Object.keys(TRANSIT_CITIES).join(', ')}`);
      const [t, alerts] = await Promise.all([cityTables(city), cityAlerts(city)]);
      return {
        city: c.name,
        system: c.system,
        lines: t.lines.map((l) => ({ id: l.data.routeId, name: l.data.name, color: l.data.color })),
        stations: t.stations.map((s) => ({
          id: s.data.stationId,
          name: s.data.name,
          lines: (s.data.lines ?? []).map((l) => l.name),
        })),
        alerts: alerts.map((a) => a.title),
        ...(vehicles ? { vehicles: await liveVehicles(city) } : {}),
      };
    },
  },
  {
    name: 'business_standing',
    title: 'Business Standing Check',
    annotations: LOOKUP,
    description:
      "Is a business on anybody's list? Give its `name`, and any of `domain`, `state` (two letters), `number` (state entity number) and `ein`. Answers with `standing` (flagged, incomplete or clear; clear only when every list was checked and found nothing), the `findings` behind it, and each section: US Treasury OFAC sanctions (SDN and consolidated, aliases included), GLEIF LEI records, SEC EDGAR filers, state registry status (OpenCorporates) and SAM.gov exclusions when keyed, and the domain over RDAP plus Spamhaus/URIBL/SURBL/Safe Browsing when the operator enabled them. A name match is not an identity: confirm against address and identifiers.",
    inputSchema: {
      type: 'object',
      properties: {
        name: str('Company name, e.g. Profullstack, Inc.'),
        domain: str('Its website or mail domain (optional)'),
        state: str('Two-letter US state it is registered in (optional), e.g. CA'),
        number: str('State entity number, e.g. 4218574 (optional)'),
        ein: str('US EIN, kept to identify it, never checked (optional)'),
      },
    },
    run: async (args) => {
      const input = normaliseInput(args);
      if (!hasInput(input)) throw toolError('Give a name, a domain or an entity number.');
      return businessReport(input, { rdap: rdapLookup });
    },
  },
  {
    name: 'reputation_lookup',
    title: 'IP and Domain Reputation',
    annotations: LOOKUP,
    description:
      'Is an IP address or a domain on a blocklist? Give `indicator` (an IPv4/IPv6 address or a domain; a URL is reduced to its host). Answers `listed`, a rough 0-100 `score` with the `reasons` behind it, the nichedb /traffic record (addresses our own servers banned and a person approved), the abuse.ch indicators (ThreatFox, URLhaus, Feodo Tracker; a domain is checked with its parent domains), the SURBL standing of a watched domain, and live DNS blocklists in `dnsbl` (an address: Spamhaus ZEN with SBL/CSS/XBL/PBL decoded, SpamCop, PSBL, Mailspike; a domain and its parents: Spamhaus DBL, URIBL, SURBL). A domain is also resolved and each A/AAAA address is checked the same way, in `addresses` (each with `ip`, `listed`, `traffic`, `indicators`, `dnsbl`). A list whose own test entry failed is named in `unknown`, not treated as a miss. Not listed is not the same as clean.',
    inputSchema: {
      type: 'object',
      properties: { indicator: str('An IP address or a domain, e.g. 203.0.113.9 or evil.example') },
      required: ['indicator'],
    },
    run: async ({ indicator }) => {
      const report = await reputationReport(indicator, {
        ...liveReputationDeps,
        items: (probes) => reputationStore.itemsByAdapterIds(probes),
        traffic: (ip) => trafficStore.lookupIp(ip),
      });
      if (report.error) throw toolError(report.error);
      return report;
    },
  },
  {
    name: 'vuln_lookup',
    title: 'Vulnerability Lookup',
    annotations: LOOKUP,
    description:
      'Everything known about one vulnerability, as an OpenVuln record (a valid OSV record). Give `id`: a CVE (CVE-2026-12537), GHSA, OSV, PYSEC, GO, RUSTSEC, MAL (malicious package) or NDB (nichedb.dev write-up) id. Answers OSV fields (`aliases`, `summary`, `details`, `affected` with version ranges, `severity` vectors, `references`) and `database_specific.openvuln`: `label` (critical/high/medium/low), `fix` (`status` fixed/partial/mitigated/unfixed/unknown, first fixed `versions`, `workaround`), `exploitation` (`status` exploited-ransomware/exploited/poc-public/none-known; `kev` from CISA with added/due/ransomware, null when checked and absent; `epss` score and percentile read live from FIRST; `ai`, AI exploit benchmark tasks such as ExploitGym with `result`, where `unstated` means in the benchmark with no published result), `subject` (package, agent, campaign...), `class`, and `sources` naming where each field came from. Never contains exploit code.',
    inputSchema: {
      type: 'object',
      properties: {
        id: str('A vulnerability id, e.g. CVE-2026-12537, GHSA-wpqr-6v78-jr5g, MAL-2026-18177'),
      },
      required: ['id'],
    },
    run: async ({ id }) => {
      const r = await vulnReport(id);
      if (r.error) throw toolError(r.error);
      return r.record;
    },
  },
  {
    name: 'traffic_list',
    title: 'Traffic Blocklist',
    annotations: READ,
    description:
      'The nichedb /traffic blocklist: IP addresses our own servers banned for exploit attempts, scanning, brute force or spam, each published only after a reviewer (a person, or riotcoder applying published rules) read the evidence and approved it. Newest approvals first. Optional `days` keeps addresses seen in the last N days, `category` one of exploit, brute-force, scanner, spam, other. Without an API key the newest 100 are returned; with one, `limit` (up to 1000) and `offset` page the whole list.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Only addresses seen in the last N days (optional)' },
        category: str('exploit, brute-force, scanner, spam or other (optional)'),
        limit: { type: 'number', description: 'Rows to return, up to 1000 with an API key' },
        offset: { type: 'number', description: 'Rows to skip, with an API key' },
      },
    },
    run: async ({ days, category, limit, offset }, ctx) => {
      const full = Boolean(ctx?.user);
      const n = Number(days);
      const params = {
        limit: full
          ? Math.min(1000, Math.max(1, Number(limit) || 100))
          : config.traffic.anonymousListLimit,
        offset: full ? Math.max(0, Number(offset) || 0) : 0,
        maxAgeDays: Number.isFinite(n) && n > 0 ? Math.min(n, 3650) : null,
        category: Object.hasOwn(TRAFFIC_CATEGORIES, category ?? '') ? category : null,
      };
      const [stats, rows] = await Promise.all([
        trafficStore.trafficStats(),
        trafficStore.listPublished(params),
      ]);
      return { approved: stats.approved, full, ...params, addresses: rows };
    },
  },
  {
    name: 'redeem_code',
    title: 'Redeem Credit Code',
    annotations: write(),
    description:
      'Redeem a credit code (CR-XXXX-XXXX-XXXX-XXXX) for the key owner. A code is worth days of Premium, added after any term already held. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: {
        code: str('The credit code, any case, dashes optional, e.g. CR-AB12-CD34-EF56-GH78'),
      },
      required: ['code'],
    },
    run: async ({ code }, ctx) => {
      const user = needUser(ctx);
      const r = await credits.redeemCode(user.id, code);
      if (!r.ok) throw toolError(r.error);
      return { ok: true, unit: credits.UNIT, days: r.days };
    },
  },
  {
    name: 'list_invites',
    title: 'List Invites',
    annotations: READ,
    description:
      "The key owner's invites: how many are left of the quota, and each invite with its status (open, used, expired, revoked). Needs a key.",
    inputSchema: { type: 'object', properties: {} },
    run: async (_args, ctx) => credits.myInvites(needUser(ctx).id),
  },
  {
    name: 'create_invite',
    title: 'Create Invite',
    annotations: write(),
    description:
      'Make one invite link as the key owner. Invites are scarce (a few per account); when the invited person signs up, both get days of Premium. The link is returned once. Needs a key.',
    inputSchema: {
      type: 'object',
      properties: {
        note: str('Who it is for, only the owner sees it (optional), e.g. Grace at Example Labs'),
      },
    },
    run: async ({ note }, ctx) => {
      const r = await credits.createInvite(needUser(ctx).id, note ?? '');
      if (!r.ok) throw toolError(r.error);
      return r.invite;
    },
  },
];

export const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export const describe = (t) => ({
  name: t.name,
  title: t.title,
  description: t.description,
  inputSchema: t.inputSchema,
  annotations: t.annotations,
});

/** Turn a Denied into a tool error so the model sees why. */
export async function runTool(tool, args, ctx) {
  try {
    return await tool.run(args ?? {}, ctx);
  } catch (err) {
    if (err instanceof Denied) throw toolError(err.message);
    throw err;
  }
}
