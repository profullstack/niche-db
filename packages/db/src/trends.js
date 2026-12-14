import { sql } from './index.js';

/**
 * What the index is filling up with more than it was last week (/trending).
 *
 * Ported from rssamplifier.com's trends (packages/db/src/trends.js there), with
 * items in place of feed_items. Grouping two weeks of items on a request does
 * not finish (a day is about 600k rows; a plain count of one took 53 s cold on
 * 2026-12-14), so each finished UTC day is rolled up once into trend_days,
 * trend_terms and trend_collections (migration 0051) and the API reads those.
 *
 * The choices the data forces:
 *
 *   - Sources, not items. One catalogue source writes more rows in an hour than
 *     a hundred small sources do in a week, so a term counts once per source
 *     per day.
 *   - Fresh items only. A source run for the first time, or a dump import,
 *     brings years of rows with today's first_seen_at; an item whose own date is
 *     more than three days older than the day being rolled is not news that day.
 *   - A sample. One item id in four is plenty to see a subject moving.
 *   - Rates, not counts. Which sources ran changes from week to week, so both
 *     windows are compared per source counted.
 *
 * Every function takes `{ db }` so a test can hand it PGlite.
 */

const PAGE = 5000;
/** Below this many sources in a day a term is one source's vocabulary. */
const MIN_DAY_SOURCES = 2;
/** Source-days a term needs across the window to be ranked at all. */
const MIN_WINDOW_SOURCES = 6;
/** A term must be at least this much more common than the window before. */
const MIN_LIFT = 1.5;
/** Smooths a term that was absent last window, so 12 from nothing is not infinite. */
const PRIOR_FLOOR = 3;
const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;
/** How far ahead an item's own date may be and still count (a release next month is news). */
const AHEAD_DAYS = 31;
/*
 * Ids are taken from the sequence as a row is inserted, first_seen_at is the
 * inserting transaction's start, and an upsert burns ids on every conflict
 * (about 8M ids for 600k new rows a day). So the day's id range is read from
 * the first_seen_at index and widened by this much on both sides, and the exact
 * first_seen_at test is applied to what that range holds.
 */
const ID_SLOP = 500_000;

const STOP = new Set(
  `a about after again against all also am an and any are around as at away back be because been before being
  best between big both but by can could day days did do does done down during each even every first for from
  get gets getting go goes going good got great had has have having he her here hers him his how i if in inside
  into is it its just know last latest less like live look looks made make makes many may me might more most much
  must my near need needs never new news next no not now of off old on once one only onto or other our out over
  own part people per place read really report reports right said same say says see she should show shows since
  so some still such take takes than that the their them then there these they thing things think this those
  three through time times to today together tomorrow too top two under until up update updates us use used using
  very via video vs want wants was watch way ways we week weeks well were what when where which while who whose
  why will win with within without work works world would year years yesterday yet you your
  january february march april may june july august september october november december
  jan feb mar apr jun jul aug sep sept oct nov dec
  monday tuesday wednesday thursday friday saturday sunday
  episode podcast review blog post article page free online home guide tips
  inc llc ltd corp co company limited release released version edition unknown untitled none`.split(
    /\s+/,
  ),
);

/*
 * Sources declare English and publish something else. A title with one of
 * these function words is not English enough to count. Unlike rssamp, a title
 * with no common English word is kept: an item title here is usually a name (a
 * game, a package, a company), not a headline, and names carry no "the".
 */
const FOREIGN = new Set(
  'dan yang di dengan untuk ke dari pada ini itu de la el los las del para por una con und der die das ein eine le les des du et que em do da os um nao il di per sono het een van'.split(
    ' ',
  ),
);

const words = (title) =>
  (
    String(title ?? '')
      .toLowerCase()
      .replace(/&#?[a-z0-9]+;|https?:\S+/g, ' ')
      .replace(/[‘’]/g, "'")
      .match(/[a-z0-9][a-z0-9+#.'-]*[a-z0-9+#]|[a-z]/g) ?? []
  ).map((w) => w.replace(/'s$/, ''));

export function isEnglishTitle(title) {
  const list = words(title);
  return list.length > 0 && !list.some((w) => FOREIGN.has(w));
}

const usable = (word) =>
  !!word && word.length >= 3 && word.length <= 24 && !STOP.has(word) && !/^[0-9.+#'-]+$/.test(word);

/** Single words and adjacent pairs, the pairs being what names a subject. */
export function titleTerms(title) {
  const list = words(title);
  const out = new Set();
  for (let i = 0; i < list.length; i++) {
    if (!usable(list[i])) continue;
    out.add(list[i]);
    if (usable(list[i + 1])) out.add(`${list[i]} ${list[i + 1]}`);
  }
  return out;
}

/** @param {Iterable<{ source_id: string|number, title: string }>} rows */
export function tallyTerms(rows) {
  const bySource = new Map();
  let items = 0;
  for (const row of rows) {
    if (!isEnglishTitle(row.title)) continue;
    items++;
    const key = String(row.source_id);
    if (!bySource.has(key)) bySource.set(key, new Set());
    const terms = bySource.get(key);
    for (const term of titleTerms(row.title)) terms.add(term);
  }
  const terms = new Map();
  for (const seen of bySource.values()) {
    for (const term of seen) terms.set(term, (terms.get(term) ?? 0) + 1);
  }
  return { sources: bySource.size, items, terms };
}

export const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
const asDay = (v) => (v instanceof Date ? isoDay(v.getTime()) : String(v).slice(0, 10));

/** The id range a day's rows sit in, from the first_seen_at index; null when there are none. */
async function dayIdRange(db, from, to) {
  const [lo] = await db`
    select id from items where first_seen_at >= ${from}::timestamptz
     order by first_seen_at limit 1`;
  if (!lo) return null;
  const [hi] = await db`
    select id from items where first_seen_at >= ${to}::timestamptz
     order by first_seen_at limit 1`;
  const [max] = hi ? [hi] : await db`select max(id) as id from items`;
  return { lo: Number(lo.id) - ID_SLOP, hi: Number(max.id) + ID_SLOP };
}

/** Rolls one UTC day up, replacing any earlier result for it. */
export async function rollupTrendDay(day, { db = sql } = {}) {
  const from = `${day}T00:00:00Z`;
  const to = `${isoDay(dayMs(day) + DAY_MS)}T00:00:00Z`;
  const oldest = `${isoDay(dayMs(day) - 3 * DAY_MS)}T00:00:00Z`;
  const newest = `${isoDay(dayMs(day) + AHEAD_DAYS * DAY_MS)}T00:00:00Z`;

  const rows = [];
  let collections = [];
  const range = await dayIdRange(db, from, to);
  if (range) {
    collections = await db`
      select i.collection_id, count(*)::int as items
        from items i join collections c on c.id = i.collection_id
       where i.id >= ${range.lo} and i.id <= ${range.hi}
         and i.first_seen_at >= ${from}::timestamptz and i.first_seen_at < ${to}::timestamptz
         and c.public
       group by i.collection_id`;
    let after = range.lo - 1;
    for (;;) {
      const page = await db`
        select i.id, i.source_id, i.title
          from items i join collections c on c.id = i.collection_id
         where i.id > ${after} and i.id <= ${range.hi}
           and i.id % 4 = 0 -- one in four; a literal, so no bound number is typed as a float
           and i.first_seen_at >= ${from}::timestamptz and i.first_seen_at < ${to}::timestamptz
           and i.published_at >= ${oldest}::timestamptz and i.published_at < ${newest}::timestamptz
           and c.public
         order by i.id
         limit ${PAGE}`;
      for (const row of page) rows.push({ source_id: row.source_id, title: row.title });
      if (page.length < PAGE) break;
      after = Number(page.at(-1).id);
    }
  }

  const { sources, items, terms } = tallyTerms(rows);
  const kept = [...terms]
    .filter(([, n]) => n >= MIN_DAY_SOURCES)
    .map(([term, n]) => ({ term, sources: n }));
  await db`delete from trend_days where day = ${day}::date`;
  await db`insert into trend_days (day, sources, items, rolled_at)
           values (${day}::date, ${sources}, ${items}, now())`;
  if (kept.length)
    await db`
      insert into trend_terms (day, term, sources)
      select ${day}::date, r.term, r.sources
        from jsonb_to_recordset(${JSON.stringify(kept)}::text::jsonb) as r(term text, sources int)`;
  const counts = collections.map((r) => ({
    id: Number(r.collection_id),
    items: Number(r.items),
  }));
  if (counts.length)
    await db`
      insert into trend_collections (day, collection_id, items)
      select ${day}::date, r.id, r.items
        from jsonb_to_recordset(${JSON.stringify(counts)}::text::jsonb) as r(id bigint, items int)`;
  return {
    day,
    sources,
    items,
    terms: kept.length,
    collections: counts.length,
  };
}

/**
 * Rolls up the finished days still missing, oldest first. The first run does
 * `days` of them (about 15 s a day in production); after that it is one a day.
 * Idempotent: a day already rolled is left alone.
 *
 * @param {{ now?: number, days?: number, db?: any, log?: (...a: any[]) => void }} [options]
 */
export async function rollupTrendDays({ now = Date.now(), days = 15, db = sql, log } = {}) {
  const wanted = Array.from({ length: days }, (_, i) => isoDay(now - (days - i) * DAY_MS));
  const rows = await db`select day from trend_days where day >= ${wanted[0]}::date`;
  const have = new Set(rows.map((row) => asDay(row.day)));
  const done = [];
  for (const day of wanted.filter((d) => !have.has(d))) {
    const result = await rollupTrendDay(day, { db });
    log?.(`[trends] ${JSON.stringify(result)}`);
    done.push(result);
  }
  await db`delete from trend_days where day < ${isoDay(now - KEEP_DAYS * DAY_MS)}::date`;
  return done;
}

/**
 * Ranks terms from two windows.
 *
 * A subject shows up as a handful of overlapping terms (joshua wong, wong,
 * activist joshua, wong sentenced), so walking down the ranking keeps the first
 * and drops anything sharing a word with what is already kept. Pairs rank ahead
 * of their own single words because they say what the subject is.
 */
export function rankTerms({ current, prior, currentSources, priorSources, limit = 50 }) {
  if (!(currentSources > 0) || !(priorSources > 0)) return [];
  const scored = [];
  for (const [term, count] of current) {
    if (count < MIN_WINDOW_SOURCES) continue;
    const before = prior.get(term) ?? 0;
    const scaledBefore = (before * currentSources) / priorSources;
    const lift = count / (scaledBefore + PRIOR_FLOOR);
    if (lift < MIN_LIFT) continue;
    const pair = term.includes(' ') ? 1.5 : 1;
    scored.push({
      topic: term,
      count,
      prior_count: before,
      score: Math.round(lift * Math.log2(count) * pair * 100) / 100,
    });
  }
  scored.sort((a, b) => b.score - a.score || b.count - a.count);

  const taken = new Set();
  const out = [];
  for (const row of scored) {
    const parts = row.topic.split(' ');
    if (parts.some((w) => taken.has(w))) continue;
    for (const w of parts) taken.add(w);
    out.push(row);
    if (out.length >= limit) break;
  }
  return out;
}

/** Collections ranked by how many more items they took this window than the last. */
export function rankCollections({ current, prior, limit = 50 }) {
  const out = [];
  for (const [slug, items] of current) {
    const before = prior.get(slug) ?? 0;
    if (items - before > 0) out.push({ slug, items, prior_items: before, change: items - before });
  }
  out.sort((a, b) => b.change - a.change || b.items - a.items || a.slug.localeCompare(b.slug));
  return out.slice(0, limit);
}

/**
 * The current ranking: the latest `window` rolled days against the `window`
 * before them. Fewer than two full windows splits what there is in half rather
 * than showing nothing.
 *
 * @param {{ window?: number, limit?: number, db?: any }} [options]
 */
export async function trending({ window = 7, limit = 50, db = sql } = {}) {
  const days = await db`
    select day, sources, items, rolled_at from trend_days order by day desc limit ${window * 2}`;
  const generatedAt = days[0]?.rolled_at ? new Date(days[0].rolled_at).toISOString() : null;
  const empty = {
    topics: [],
    collections: [],
    days: days.length,
    sources: 0,
    generatedAt,
  };
  if (days.length < 2) return empty;
  const size = Math.min(window, Math.floor(days.length / 2));
  const recent = days.slice(0, size);
  const earlier = days.slice(size, size * 2);
  const span = (list) => [asDay(list.at(-1).day), asDay(list[0].day)];
  const terms = async (list) => {
    const [a, b] = span(list);
    const rows = await db`
      select term, sum(sources)::int as sources from trend_terms
       where day >= ${a}::date and day <= ${b}::date group by term`;
    return new Map(rows.map((row) => [row.term, Number(row.sources)]));
  };
  const cols = async (list) => {
    const [a, b] = span(list);
    const rows = await db`
      select c.slug, sum(t.items)::bigint as items
        from trend_collections t join collections c on c.id = t.collection_id
       where t.day >= ${a}::date and t.day <= ${b}::date and c.public
       group by c.slug`;
    return new Map(rows.map((row) => [row.slug, Number(row.items)]));
  };
  const sourcesIn = (list) => list.reduce((n, d) => n + Number(d.sources), 0);
  const [cur, pri, curCols, priCols] = await Promise.all([
    terms(recent),
    terms(earlier),
    cols(recent),
    cols(earlier),
  ]);
  return {
    topics: rankTerms({
      current: cur,
      prior: pri,
      currentSources: sourcesIn(recent),
      priorSources: sourcesIn(earlier),
      limit,
    }),
    collections: rankCollections({ current: curCols, prior: priCols, limit }),
    days: days.length,
    sources: sourcesIn(recent),
    generatedAt,
  };
}

/** The public JSON for /api/trending, the MCP tool and the CLI: one shape everywhere. */
export const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function trendingReport({ window, limit, db = sql } = {}) {
  const w = clampInt(window, 1, 14, 7);
  const l = clampInt(limit, 1, 200, 50);
  const result = await trending({ window: w, limit: l, db });
  return {
    source: 'nichedb',
    window_days: w,
    generated_at: result.generatedAt,
    documents: result.sources,
    topics: result.topics,
    collections: result.collections,
  };
}
