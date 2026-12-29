import { sql } from './index.js';
import { pgArray } from './queries.js';
import { readNow, rtScoresByImdb, unreadMatching } from './rt-scores.js';

/**
 * The Goldilocks Score: the critic score and the audience score of a film, a
 * show or a game, averaged. Critics 39, audience 80, Goldilocks 59.5.
 *
 * Where each half comes from:
 *
 *   - Film and TV: Rotten Tomatoes and nothing else. The critic half is the
 *     Tomatometer and the audience half the Popcornmeter, both read from the
 *     title's own page on rottentomatoes.com (rt-scores.js). A title whose page
 *     has been read and has only one of the two gets no score.
 *   - Until a title's page has been read: the Tomatometer as Wikidata records
 *     it (it can be months old, hence `as_of`), and for the audience the
 *     Popcornmeter where Wikidata has it, else the IMDb rating times ten. Each
 *     half says where it was read (`via`), so a score that is not yet all
 *     Rotten Tomatoes says so.
 *   - Games: IGDB's critic and user ratings, both on the game's own row. A game
 *     IGDB has no critics for is led by its OpenCritic, Metacritic or CriticDB
 *     score on Wikidata. A game carries every free critic score it has, five at
 *     most (`critics`): the one the number is made of first, then the rest.
 *
 * `score` is out of 100 for the arithmetic; `display` is the number on its
 * source's own scale ("5.1/10"), which is what a reader is shown.
 *
 * A work with only one half gets no score. Nothing is estimated, and every row
 * names who each half is from, because 80% of an audience liking a film and an
 * average rating of 8.0 are not the same measurement.
 *
 * Every function takes `{ db }` so a test can hand it PGlite.
 */

export const SPARQL = 'https://query.wikidata.org/sparql';
const USER_AGENT = 'nichedb (https://nichedb.dev; hello@nichedb.dev)';

/** Wikidata's items for how a review score was worked out (P459). */
export const METHODS = {
  tomatometer: 'Q108403393',
  metascore: 'Q106515043',
  popcornmeter: 'Q131100566',
  'opencritic-top': 'Q114712322',
  'opencritic-recommend': 'Q119576498',
  criticdb: 'Q132178503',
};

/** Wikidata's items for who gave a review score (P447), where no method is recorded. */
export const REVIEWERS = {
  metacritic: 'Q150248',
};

export const LABELS = {
  tomatometer: 'Rotten Tomatoes Tomatometer',
  metascore: 'Metacritic Metascore',
  'rt-average': 'Rotten Tomatoes average critic rating',
  lexicon: 'Lexicon of International Films',
  allmovie: 'AllMovie',
  'opencritic-top': 'OpenCritic Top Critic Average',
  'opencritic-recommend': 'OpenCritic Critics Recommend',
  criticdb: 'CriticDB',
  popcornmeter: 'Rotten Tomatoes Popcornmeter',
  imdb: 'IMDb users',
  'igdb-critics': 'IGDB critics',
  'igdb-users': 'IGDB users',
};

/** Where nichedb read a score: not who made it, which `LABELS` says. */
export const VIA = {
  imdb: 'IMDb datasets',
  'igdb-critics': 'IGDB',
  'igdb-users': 'IGDB',
};
const viaOf = (by) => VIA[by] ?? 'Wikidata';

/**
 * The scale each source scores on. A score is kept out of 100 whichever it is,
 * so two can be averaged, but it is shown the way its source shows it: an
 * average rating of 5.1 out of 10 printed as "51%" reads as a share of good
 * reviews, which is what a Tomatometer is and that is not.
 * A source that is not here is a percentage.
 */
export const SCALES = {
  'rt-average': 10,
  imdb: 10,
  lexicon: 5,
  allmovie: 5,
  metascore: 100,
  'opencritic-top': 100,
  criticdb: 100,
  'igdb-critics': 100,
  'igdb-users': 100,
};

/** "39%", "38/100", "5.1/10" or "3.5/5": a score as its source writes it. */
export function shownAs(by, score) {
  const scale = SCALES[by];
  const n = Number(score);
  if (!scale) return `${n}%`;
  if (scale === 100) return `${n}/100`;
  const on = (n * scale) / 100;
  // Stars come in halves; a rating out of 10 to one decimal.
  return `${scale === 10 ? on.toFixed(1) : String(Math.round(on * 2) / 2)}/${scale}`;
}

/** A title shows this many critic scores at most. */
export const MAX_CRITICS = 5;

const IMDB_ID = /^tt\d+$/;
/** An IGDB slug, which is what Wikidata files a game's IGDB id as (P5794). */
const IGDB_SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** Where a score read on Rotten Tomatoes' own page says it is from. */
export const RT_VIA = 'Rotten Tomatoes';

/**
 * Game critics on Wikidata, after IGDB's own. Metacritic scores a game once
 * per platform, so the platform with the most reviews speaks for the game; and
 * its statements carry no method, so only a score out of 100 is a Metascore
 * (its user score is out of 10).
 */
export const GAME_CRITICS = [
  { by: 'opencritic-top', item: METHODS['opencritic-top'] },
  {
    by: 'metascore',
    item: REVIEWERS.metacritic,
    qualifier: 'P447',
    shape: /\/\s*100$/,
    prefer: 'count',
  },
  { by: 'criticdb', item: METHODS.criticdb },
  { by: 'opencritic-recommend', item: METHODS['opencritic-recommend'] },
].map((c) => ({ ...c, id: 'P5794', valid: IGDB_SLUG }));

/** Fewer opinions than this is not a consensus. */
export const MIN_REVIEWS = 5;
export const MIN_IMDB_VOTES = 100;
export const MIN_GAME_CRITICS = 3;
export const MIN_GAME_USERS = 10;

/** Below this many scores a Wikidata answer is broken, not news. */
export const MIN_ANSWER = 1000;

const BATCH = 1000;
export const KINDS = ['film', 'tv', 'game'];

/**
 * '39%', '39 %', '38/100', '8.1/10' and '3,5/5' (a German decimal) as a whole
 * number out of 100, else null.
 */
export function percentOf(raw) {
  const m = String(raw ?? '')
    .trim()
    .match(/^(\d+(?:[.,]\d+)?)\s*(?:%|\/\s*(\d+))$/);
  if (!m) return null;
  const outOf = m[2] ? Number(m[2]) : 100;
  if (!(outOf > 0)) return null;
  const n = Math.round((Number(m[1].replace(',', '.')) / outOf) * 100);
  return n <= 100 ? n : null;
}

export const goldilocks = (critic, audience) => (critic + audience) / 2;

/**
 * Every score of one kind, with the id its title goes by: `item` is the method
 * (`qualifier` P459) or the reviewer (P447), `id` the property holding the
 * title's IMDb id (P345) or IGDB slug (P5794).
 */
export const scoreQuery = (item, { qualifier = 'P459', id = 'P345' } = {}) =>
  `SELECT ?id ?score ?n ?t ?rank WHERE {
 ?s pq:${qualifier} wd:${item} ; ps:P444 ?score ; wikibase:rank ?rank .
 ?item p:P444 ?s ; wdt:${id} ?id .
 OPTIONAL { ?s pq:P7887 ?n } OPTIONAL { ?s pq:P585 ?t }
}`;

/**
 * One score per id: the preferred statement, else the most recent, or with
 * `prefer: 'count'` the one from the most reviews. `valid` is what an id looks
 * like and `shape` what a score must look like to count. `at` is the day the
 * statement dates the score (P585), when it has one.
 */
export function pickScores(bindings, { valid = IMDB_ID, shape = null, prefer = 'newest' } = {}) {
  const best = new Map();
  for (const b of bindings ?? []) {
    const id = b.id?.value;
    const raw = b.score?.value;
    if (shape && !shape.test(String(raw ?? '').trim())) continue;
    const score = percentOf(raw);
    const rank = b.rank?.value ?? '';
    if (score === null || !valid.test(id ?? '') || rank.endsWith('DeprecatedRank')) continue;
    const count = b.n ? Math.round(Number(b.n.value)) : null;
    if (count !== null && count < MIN_REVIEWS) continue;
    const t = b.t?.value ?? '';
    const most = prefer === 'count' ? String(count ?? 0).padStart(9, '0') : '';
    const order = `${rank.endsWith('PreferredRank') ? 1 : 0}${most}${t}`;
    const had = best.get(id);
    if (!had || order > had.order) {
      const at = /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
      best.set(id, { score, count, at, order });
    }
  }
  return best;
}

/**
 * How long to wait before asking again. A pass is ten queries, and the query
 * service drops a connection now and then: one dropped answer should not cost
 * a day of scores.
 */
export const RETRY_WAITS_MS = [3000, 10_000];

export async function fetchScores(
  item,
  { fetch = globalThis.fetch, waits = RETRY_WAITS_MS, qualifier, id, ...pick } = {},
) {
  const query = scoreQuery(item, { qualifier, id });
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${SPARQL}?query=${encodeURIComponent(query)}`, {
        headers: { accept: 'application/sparql-results+json', 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`query.wikidata.org answered ${res.status}`);
      return pickScores((await res.json())?.results?.bindings, pick);
    } catch (err) {
      if (attempt >= waits.length) throw err;
      await new Promise((done) => setTimeout(done, waits[attempt]));
    }
  }
}

/**
 * One Map per critic of `list`, asked one at a time: the query service is
 * shared and asks for a gentle rate.
 */
async function fetchCritics(list, { fetch, waits } = {}) {
  const got = {};
  for (const { by, item, lead: _lead, ...opts } of list)
    got[by] = await fetchScores(item, { fetch, waits, ...opts });
  return got;
}

/** A score as `more_critics` keeps it. */
const kept = (by, s) => ({ by, score: s.score, count: s.count ?? null, at: s.at ?? null });

/**
 * `keepMore` leaves a row's other critic scores as they are: for a pass that
 * could not read them, which is not the same as their being gone.
 */
async function save(db, rows, { keepMore = false } = {}) {
  if (!rows.length) return;
  await db`
    insert into goldilocks_scores
      (key, item_id, kind, title, year, critic, critic_by, critic_count, critic_at,
       audience, audience_by, audience_count, more_critics, critic_via, audience_via,
       updated_at)
    select r.*, clock_timestamp()
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(
        key text, item_id bigint, kind text, title text, year int,
        critic int, critic_by text, critic_count int, critic_at text,
        audience int, audience_by text, audience_count int, more_critics jsonb,
        critic_via text, audience_via text)
    on conflict (key) do update set
      item_id = excluded.item_id, kind = excluded.kind, title = excluded.title,
      year = excluded.year, critic = excluded.critic, critic_by = excluded.critic_by,
      critic_count = excluded.critic_count, critic_at = excluded.critic_at,
      audience = excluded.audience,
      audience_by = excluded.audience_by, audience_count = excluded.audience_count,
      more_critics = case when ${keepMore}::boolean then goldilocks_scores.more_critics
                          else excluded.more_critics end,
      critic_via = excluded.critic_via, audience_via = excluded.audience_via,
      updated_at = excluded.updated_at`;
}

/** The database's clock, so what a pass did not touch can be told from what it did. */
const clock = async (db) => (await db`select clock_timestamp()::text as at`)[0].at;

const sourceId = async (db, adapter) =>
  (await db`select id from sources where adapter = ${adapter} order by id limit 1`)[0]?.id ?? null;

/** Films and shows: Wikidata's critics joined to the IMDb row by its id. */
export async function rollupScreen({ db = sql, fetch, waits } = {}) {
  const source = await sourceId(db, 'imdb-ratings');
  if (source === null) return { screen: 0 };
  // Every read comes before the first write: one that fails keeps the last scores whole.
  const tomatometer = await fetchScores(METHODS.tomatometer, { fetch, waits });
  const popcornmeter = await fetchScores(METHODS.popcornmeter, { fetch, waits });
  if (tomatometer.size < MIN_ANSWER)
    throw new Error(
      `goldilocks: Wikidata gave ${tomatometer.size} Tomatometers; keeping the last scores`,
    );
  const read = await rtScoresByImdb({ db });
  const started = await clock(db);
  const ids = [...new Set([...tomatometer.keys(), ...read.keys()])];
  let saved = 0;
  let allRt = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    const wanted = ids.slice(i, i + BATCH).map((id) => `imdb:title:${id}`);
    const items = await db`
      select id, external_id, title, data->>'category' as category, data->>'year' as year,
             data->>'rating' as rating, data->>'ratingCount' as votes
        from items
       where source_id = ${source} and external_id = any(${pgArray(wanted)}::text[])`;
    const rows = [];
    for (const item of items) {
      const imdb = item.external_id.slice('imdb:title:'.length);
      const halves = screenHalves({
        rt: read.get(imdb),
        tomatometer: tomatometer.get(imdb),
        popcorn: popcornmeter.get(imdb),
        rating: Number(item.rating),
        votes: Number(item.votes) || 0,
      });
      if (!halves) continue;
      const { critic, audience } = halves;
      if (critic.via === RT_VIA && audience.via === RT_VIA) allRt++;
      rows.push({
        key: `imdb:${imdb}`,
        item_id: Number(item.id),
        kind: item.category === 'tv' ? 'tv' : 'film',
        title: item.title,
        year: Number(item.year) || null,
        critic: critic.score,
        critic_by: 'tomatometer',
        critic_count: critic.count,
        critic_at: critic.at,
        critic_via: critic.via,
        audience: audience.score,
        audience_by: audience.by,
        audience_count: audience.count,
        audience_via: audience.via,
        more_critics: [],
      });
    }
    await save(db, rows);
    saved += rows.length;
  }
  await db`delete from goldilocks_scores
            where kind in ('film', 'tv') and updated_at < ${started}::timestamptz`;
  return { screen: saved, rotten_tomatoes_only: allRt };
}

/**
 * Bring the scores of titles whose Rotten Tomatoes page was just read up to
 * date, without waiting for the daily pass: a page read at 14:00 shows on the
 * site at 14:00. A read page is the whole answer for its title (both numbers,
 * or no score), so nothing is asked of Wikidata here.
 */
export async function rollupRead({ db = sql, ids = [] } = {}) {
  const wanted = [...new Set(ids)].filter((id) => /^tt\d+$/.test(id));
  const source = await sourceId(db, 'imdb-ratings');
  if (!wanted.length || source === null) return { scored: 0, unscored: 0 };
  const read = await rtScoresByImdb({ db, ids: wanted });
  let scored = 0;
  let unscored = 0;
  for (let i = 0; i < wanted.length; i += BATCH) {
    const batch = wanted.slice(i, i + BATCH).filter((id) => read.has(id));
    if (!batch.length) continue;
    const items = await db`
      select id, external_id, title, data->>'category' as category, data->>'year' as year
        from items
       where source_id = ${source}
         and external_id = any(${pgArray(batch.map((id) => `imdb:title:${id}`))}::text[])`;
    const rows = [];
    const none = [];
    for (const item of items) {
      const imdb = item.external_id.slice('imdb:title:'.length);
      const halves = screenHalves({ rt: read.get(imdb) });
      if (!halves) {
        none.push(`imdb:${imdb}`);
        continue;
      }
      rows.push({
        key: `imdb:${imdb}`,
        item_id: Number(item.id),
        kind: item.category === 'tv' ? 'tv' : 'film',
        title: item.title,
        year: Number(item.year) || null,
        critic: halves.critic.score,
        critic_by: 'tomatometer',
        critic_count: halves.critic.count,
        critic_at: halves.critic.at,
        critic_via: halves.critic.via,
        audience: halves.audience.score,
        audience_by: halves.audience.by,
        audience_count: halves.audience.count,
        audience_via: halves.audience.via,
        more_critics: [],
      });
    }
    await save(db, rows);
    // Read, and Rotten Tomatoes has only one of the two: the stand-in score goes.
    if (none.length)
      await db`delete from goldilocks_scores where key = any(${pgArray(none)}::text[])`;
    scored += rows.length;
    unscored += none.length;
  }
  return { scored, unscored };
}

/**
 * The two halves of a film's or a show's score, or null when it has no score.
 *
 * `rt` is what the title's Rotten Tomatoes page said when it was read. Once
 * there is one, it is the whole answer: both numbers from there, and no score
 * when either is missing. Before that, what Wikidata and IMDb have stands in.
 */
export function screenHalves({ rt, tomatometer, popcorn, rating, votes }) {
  const enough = (count) => count === null || count === undefined || count >= MIN_REVIEWS;
  if (rt) {
    if (rt.critic === null || rt.audience === null || !enough(rt.critic_count)) return null;
    return {
      critic: { score: rt.critic, count: rt.critic_count ?? null, at: rt.at ?? null, via: RT_VIA },
      audience: {
        score: rt.audience,
        by: 'popcornmeter',
        count: rt.audience_count ?? null,
        via: RT_VIA,
      },
    };
  }
  if (!tomatometer) return null;
  const critic = {
    score: tomatometer.score,
    count: tomatometer.count,
    at: tomatometer.at,
    via: null,
  };
  if (popcorn)
    return {
      critic,
      audience: { score: popcorn.score, by: 'popcornmeter', count: popcorn.count, via: null },
    };
  if (!(rating > 0) || votes < MIN_IMDB_VOTES) return null;
  return {
    critic,
    audience: { score: Math.round(rating * 10), by: 'imdb', count: votes, via: null },
  };
}

/**
 * Games: both halves are on the IGDB row, read a page of ids at a time, and
 * Wikidata adds the critics IGDB is not: OpenCritic, Metacritic, CriticDB.
 * They lead a game IGDB has an audience for and no critics.
 *
 * Wikidata being down does not cost the games their pass: the rows are scored
 * from IGDB alone, keep the other critics they had, and none is swept away.
 */
export async function rollupGames({ db = sql, fetch, log, waits } = {}) {
  const source = await sourceId(db, 'igdb-catalog');
  if (source === null) return { games: 0 };
  let extra = null;
  try {
    extra = await fetchCritics(GAME_CRITICS, { fetch, waits });
  } catch (err) {
    log?.(`[goldilocks] game critics on Wikidata not read (${err?.message}); IGDB only this pass`);
  }
  const started = await clock(db);
  let after = 0;
  let saved = 0;
  for (;;) {
    const page = await db`
      select id, external_id, title, extract(year from published_at)::int as year,
             data->>'slug' as slug,
             data->>'criticRating' as critic, data->>'criticRatingCount' as critics,
             data->>'userRating' as audience, data->>'userRatingCount' as users
        from items
       where source_id = ${source} and id > ${after}
       order by id limit ${BATCH * 5}`;
    const rows = [];
    for (const g of page) {
      if (g.audience === null || Number(g.users) < MIN_GAME_USERS) continue;
      const found = [];
      if (g.critic !== null && Number(g.critics) >= MIN_GAME_CRITICS)
        found.push({
          by: 'igdb-critics',
          score: Math.round(Number(g.critic)),
          count: Number(g.critics),
          at: null,
        });
      if (extra && g.slug)
        for (const { by } of GAME_CRITICS) {
          const s = extra[by].get(g.slug);
          if (s) found.push(kept(by, s));
        }
      const [lead, ...more] = found;
      if (!lead) continue;
      rows.push({
        key: g.external_id.replace('igdb:game:', 'igdb:'),
        item_id: Number(g.id),
        kind: 'game',
        title: g.title,
        year: g.year,
        critic: lead.score,
        critic_by: lead.by,
        critic_count: lead.count,
        critic_at: lead.at,
        audience: Math.round(Number(g.audience)),
        audience_by: 'igdb-users',
        audience_count: Number(g.users),
        more_critics: more.slice(0, MAX_CRITICS - 1),
      });
    }
    await save(db, rows, { keepMore: !extra });
    saved += rows.length;
    if (page.length < BATCH * 5) break;
    after = Number(page.at(-1).id);
  }
  if (extra)
    await db`delete from goldilocks_scores
              where kind = 'game' and updated_at < ${started}::timestamptz`;
  return { games: saved };
}

/** Both halves of the catalogue. Wikidata being down does not cost the games their pass. */
export async function rollupGoldilocks({ db = sql, fetch, log, waits } = {}) {
  const games = await rollupGames({ db, fetch, log, waits });
  log?.(`[goldilocks] ${JSON.stringify(games)}`);
  const screen = await rollupScreen({ db, fetch, waits });
  log?.(`[goldilocks] ${JSON.stringify(screen)}`);
  return { ...games, ...screen };
}

/**
 * The name a score goes by in a URL: `tt1375666` for a film or a show, `igdb-119133`
 * for a game. It is the row's key, so it outlives the item row it points at.
 */
export const publicId = (key) =>
  String(key)
    .replace(/^imdb:/, '')
    .replace(/^igdb:/, 'igdb-');

/** The key behind a public id, or null when it is not one. */
export function keyOfPublicId(id) {
  const s = String(id ?? '');
  if (/^tt\d{1,12}$/.test(s)) return `imdb:${s}`;
  const m = s.match(/^igdb-(\d{1,12})$/);
  return m ? `igdb:${m[1]}` : null;
}

/** One critic score as a reader sees it. `source` is the short name, for code that labels by it. */
const criticOut = ({ by, score, count, at, via }) => ({
  score,
  display: shownAs(by, score),
  by: LABELS[by] ?? by,
  reviews: count ?? null,
  as_of: at ?? null,
  source: by,
  via: via ?? viaOf(by),
});

/** `more_critics` as an array, whichever way the driver hands a jsonb back. */
function moreOf(raw) {
  let list = raw;
  if (typeof raw === 'string')
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  return (Array.isArray(list) ? list : []).filter(
    (c) => c && typeof c.by === 'string' && Number.isFinite(Number(c.score)),
  );
}

/**
 * What a reader sees: one shape for the page, the API, the MCP tool and the CLI.
 * `critic` is the score the number is made of; `critics` is that one and then
 * every other critic score the title has.
 */
export const scoreOut = (r) => {
  const critic = criticOut({
    by: r.critic_by,
    score: r.critic,
    count: r.critic_count,
    at: r.critic_at,
    via: r.critic_via,
  });
  return {
    id: publicId(r.key),
    title: r.title,
    kind: r.kind,
    year: r.year,
    goldilocks: Number(r.score),
    critic,
    critics: [
      critic,
      ...moreOf(r.more_critics)
        .slice(0, MAX_CRITICS - 1)
        .map((c) => criticOut({ ...c, score: Number(c.score) })),
    ],
    audience: {
      score: r.audience,
      display: shownAs(r.audience_by, r.audience),
      by: LABELS[r.audience_by] ?? r.audience_by,
      ratings: r.audience_count,
      source: r.audience_by,
      via: r.audience_via ?? viaOf(r.audience_by),
    },
    gap: r.gap,
    item_id: Number(r.item_id),
  };
};

/** The key a row about a work is scored under, whichever source the row is from. */
export function keyOf(item) {
  if (item?.collection_slug === 'screen') {
    const id = String(item.data?.imdbId ?? '');
    return /^tt\d+$/.test(id) ? `imdb:${id}` : null;
  }
  if (item?.collection_slug === 'games') {
    const m = String(item.external_id ?? '').match(/^igdb:(?:game:)?(\d+)$/);
    return m ? `igdb:${m[1]}` : null;
  }
  return null;
}

/** The score of one item, or null when it has none. */
export async function goldilocksOf(item, { db = sql } = {}) {
  const key = keyOf(item);
  if (!key) return null;
  const [row] = await db`select * from goldilocks_scores where key = ${key}`;
  return row ? scoreOut(row) : null;
}

/**
 * Read these titles' Rotten Tomatoes pages now if nobody has yet, and score
 * them. Never the reason a page fails: whatever goes wrong, the caller carries
 * on with what is already stored.
 */
async function readAndScore({ db, fetch, ids, max, log }) {
  try {
    const { ids: read } = await readNow({ db, fetch, ids, max, log });
    if (read.length) await rollupRead({ db, ids: read });
    return read.length;
  } catch (err) {
    log?.(`[goldilocks] on-demand read failed: ${err?.message}`);
    return 0;
  }
}

/**
 * The score of an item someone is looking at. A film or a show whose Rotten
 * Tomatoes page has never been read is read first, so the page they opened
 * shows Rotten Tomatoes' numbers and not a stand-in.
 */
export async function goldilocksFresh(item, { db = sql, fetch, log } = {}) {
  const key = keyOf(item);
  if (key?.startsWith('imdb:'))
    await readAndScore({ db, fetch, ids: [key.slice('imdb:'.length)], max: 1, log });
  return goldilocksOf(item, { db });
}

/**
 * The ranking as a person asks for it. When they typed a title, the films and
 * shows of that name whose pages have never been read are read first (five at
 * most), so the answer has Rotten Tomatoes' numbers for the film they meant,
 * including one that had no score at all until now.
 */
export async function goldilocksLookup({ fetch, log, ...opts } = {}) {
  const db = opts.db ?? sql;
  const term = String(opts.q ?? '').trim();
  if (term && opts.kind !== 'game') {
    const ids = await unreadMatching({ db, term, limit: 5 }).catch(() => []);
    if (ids.length) await readAndScore({ db, fetch, ids, max: 5, log });
  }
  return goldilocksReport(opts);
}

/** The score filed under a public id, or null: what a badge on someone else's page asks for. */
export async function goldilocksById(id, { db = sql } = {}) {
  const key = keyOfPublicId(id);
  if (!key) return null;
  const [row] = await db`select * from goldilocks_scores where key = ${key}`;
  return row ? scoreOut(row) : null;
}

/** 00:00 UTC on the Monday of `now`'s week: when the week before it is over. */
export function mondayOf(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
}

const WEEK = 7 * 86_400_000;

/**
 * Monday's scores for what opened in cinemas the week before, most rated first.
 *
 * A film that opened on Friday often has no critic score on Wikidata by Monday,
 * so when the week holds fewer than `min` scored films the window reaches back
 * a week at a time, `weeks` at most, and `weeks` in the answer says how far it
 * went. The opening date is the theatrical release row TMDB gave the film.
 */
export async function goldilocksNew({ now, weeks = 8, min = 5, limit = 10, db = sql } = {}) {
  const to = mondayOf(now ?? new Date());
  const from = new Date(to.getTime() - weeks * WEEK);
  const rows = await db`
    select g.*, min(i.published_at) as opened
      from items i
      join goldilocks_scores g on g.key = 'imdb:' || (i.data->>'imdbId')
     where i.collection_id = (select id from collections where slug = 'screen')
       and i.kind = 'release' and i.data->>'type' = 'theatrical'
       and i.published_at >= ${from.toISOString()}::timestamptz
       and i.published_at < ${to.toISOString()}::timestamptz
     group by g.key`;
  const age = (r) => Math.floor((to.getTime() - new Date(r.opened).getTime() - 1) / WEEK) + 1;
  let back = 1;
  while (back < weeks && rows.filter((r) => age(r) <= back).length < min) back++;
  const scores = rows
    .filter((r) => age(r) <= back)
    .sort((a, b) => (b.audience_count ?? 0) - (a.audience_count ?? 0) || (a.key < b.key ? -1 : 1))
    .slice(0, limit)
    .map((r) => ({ ...scoreOut(r), opened: new Date(r.opened).toISOString().slice(0, 10) }));
  return {
    source: 'nichedb',
    formula: '(critic + audience) / 2',
    from: new Date(to.getTime() - back * WEEK).toISOString().slice(0, 10),
    to: to.toISOString().slice(0, 10),
    weeks: back,
    scores,
  };
}

export const SORTS = ['score', 'worst', 'audience', 'critics', 'agree', 'newest'];

/**
 * The ranking. `audience` is what audiences liked far more than critics,
 * `critics` the other way round, `agree` the best of what both liked alike.
 */
export async function goldilocksReport({ kind, sort, q, limit, offset, db = sql } = {}) {
  const k = KINDS.includes(kind) ? kind : null;
  const s = SORTS.includes(sort) ? sort : 'score';
  const term = String(q ?? '')
    .trim()
    .slice(0, 100);
  const like = term ? `%${term.replace(/[\\%_]/g, '\\$&')}%` : null;
  const n = Math.min(200, Math.max(1, Math.floor(Number(limit)) || 50));
  const skip = Math.min(100_000, Math.max(0, Math.floor(Number(offset)) || 0));
  const rows = await db`
    select *, count(*) over ()::int as total
      from goldilocks_scores
     where (${k}::text is null or kind = ${k}::text)
       and (${like}::text is null or title ilike ${like}::text)
       and (${s}::text <> 'agree' or abs(gap) <= 3)
     order by
       case when ${s}::text = 'worst' then score end asc,
       case when ${s}::text = 'audience' then gap end desc,
       case when ${s}::text = 'critics' then gap end asc,
       case when ${s}::text = 'newest' then year end desc nulls last,
       score desc, audience_count desc nulls last, key
     limit ${n} offset ${skip}`;
  const [at] = await db`select max(updated_at) as at from goldilocks_scores`;
  return {
    source: 'nichedb',
    formula: '(critic + audience) / 2',
    kind: k,
    sort: s,
    q: term || null,
    total: rows[0]?.total ?? 0,
    limit: n,
    offset: skip,
    updated_at: at?.at ? new Date(at.at).toISOString() : null,
    scores: rows.map(scoreOut),
  };
}
