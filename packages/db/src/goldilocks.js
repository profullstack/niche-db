import { sql } from './index.js';
import { pgArray } from './queries.js';

/**
 * The Goldilocks Score: the critic score and the audience score of a film, a
 * show or a game, averaged. Critics 39, audience 80, Goldilocks 59.5.
 *
 * Where each half comes from:
 *
 *   - Film and TV critics: Wikidata's review scores (P444, CC0). The
 *     Tomatometer, or the Metascore where there is no Tomatometer.
 *   - Film and TV audience: the Rotten Tomatoes Popcornmeter where Wikidata has
 *     it (a handful of titles), else the IMDb rating already on the title's row
 *     in `screen`, times ten.
 *   - Games: IGDB's critic and user ratings, both on the game's own row.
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
};

export const LABELS = {
  tomatometer: 'Rotten Tomatoes Tomatometer',
  metascore: 'Metacritic Metascore',
  popcornmeter: 'Rotten Tomatoes Popcornmeter',
  imdb: 'IMDb users',
  'igdb-critics': 'IGDB critics',
  'igdb-users': 'IGDB users',
};

/** Fewer opinions than this is not a consensus. */
export const MIN_REVIEWS = 5;
export const MIN_IMDB_VOTES = 100;
export const MIN_GAME_CRITICS = 3;
export const MIN_GAME_USERS = 10;

/** Below this many scores a Wikidata answer is broken, not news. */
export const MIN_ANSWER = 1000;

const BATCH = 1000;
export const KINDS = ['film', 'tv', 'game'];

/** '39%', '39 %', '38/100' and '8.1/10' as a whole number out of 100, else null. */
export function percentOf(raw) {
  const m = String(raw ?? '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*(?:%|\/\s*(\d+))$/);
  if (!m) return null;
  const outOf = m[2] ? Number(m[2]) : 100;
  if (!(outOf > 0)) return null;
  const n = Math.round((Number(m[1]) / outOf) * 100);
  return n <= 100 ? n : null;
}

export const goldilocks = (critic, audience) => (critic + audience) / 2;

export const scoreQuery = (method) =>
  `SELECT ?imdb ?score ?n ?t ?rank WHERE {
 ?s pq:P459 wd:${method} ; ps:P444 ?score ; wikibase:rank ?rank .
 ?item p:P444 ?s ; wdt:P345 ?imdb .
 OPTIONAL { ?s pq:P7887 ?n } OPTIONAL { ?s pq:P585 ?t }
}`;

/** One score per IMDb id: the preferred statement, else the most recent. */
export function pickScores(bindings) {
  const best = new Map();
  for (const b of bindings ?? []) {
    const imdb = b.imdb?.value;
    const score = percentOf(b.score?.value);
    const rank = b.rank?.value ?? '';
    if (score === null || !/^tt\d+$/.test(imdb ?? '') || rank.endsWith('DeprecatedRank')) continue;
    const count = b.n ? Math.round(Number(b.n.value)) : null;
    if (count !== null && count < MIN_REVIEWS) continue;
    const order = `${rank.endsWith('PreferredRank') ? 1 : 0}${b.t?.value ?? ''}`;
    const had = best.get(imdb);
    if (!had || order > had.order) best.set(imdb, { score, count, order });
  }
  return best;
}

export async function fetchScores(method, { fetch = globalThis.fetch } = {}) {
  const res = await fetch(`${SPARQL}?query=${encodeURIComponent(scoreQuery(method))}`, {
    headers: { accept: 'application/sparql-results+json', 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`query.wikidata.org answered ${res.status}`);
  return pickScores((await res.json())?.results?.bindings);
}

async function save(db, rows) {
  if (!rows.length) return;
  await db`
    insert into goldilocks_scores
      (key, item_id, kind, title, year, critic, critic_by, critic_count,
       audience, audience_by, audience_count, updated_at)
    select r.*, clock_timestamp()
      from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(
        key text, item_id bigint, kind text, title text, year int,
        critic int, critic_by text, critic_count int,
        audience int, audience_by text, audience_count int)
    on conflict (key) do update set
      item_id = excluded.item_id, kind = excluded.kind, title = excluded.title,
      year = excluded.year, critic = excluded.critic, critic_by = excluded.critic_by,
      critic_count = excluded.critic_count, audience = excluded.audience,
      audience_by = excluded.audience_by, audience_count = excluded.audience_count,
      updated_at = excluded.updated_at`;
}

/** The database's clock, so what a pass did not touch can be told from what it did. */
const clock = async (db) => (await db`select clock_timestamp()::text as at`)[0].at;

const sourceId = async (db, adapter) =>
  (await db`select id from sources where adapter = ${adapter} order by id limit 1`)[0]?.id ?? null;

/** Films and shows: Wikidata's critics joined to the IMDb row by its id. */
export async function rollupScreen({ db = sql, fetch } = {}) {
  const source = await sourceId(db, 'imdb-ratings');
  if (source === null) return { screen: 0 };
  // One at a time: the query service is shared and asks for a gentle rate.
  const tomatometer = await fetchScores(METHODS.tomatometer, { fetch });
  const metascore = await fetchScores(METHODS.metascore, { fetch });
  const popcornmeter = await fetchScores(METHODS.popcornmeter, { fetch });
  if (tomatometer.size < MIN_ANSWER || metascore.size < MIN_ANSWER)
    throw new Error(
      `goldilocks: Wikidata gave ${tomatometer.size} Tomatometers and ${metascore.size} Metascores; keeping the last scores`,
    );
  const started = await clock(db);
  const ids = [...new Set([...tomatometer.keys(), ...metascore.keys()])];
  let saved = 0;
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
      const by = tomatometer.has(imdb) ? 'tomatometer' : 'metascore';
      const critic = (tomatometer.get(imdb) ?? metascore.get(imdb)) || null;
      const popcorn = popcornmeter.get(imdb);
      const votes = Number(item.votes) || 0;
      const rated = Number(item.rating) > 0 && votes >= MIN_IMDB_VOTES;
      if (!critic || (!popcorn && !rated)) continue;
      rows.push({
        key: `imdb:${imdb}`,
        item_id: Number(item.id),
        kind: item.category === 'tv' ? 'tv' : 'film',
        title: item.title,
        year: Number(item.year) || null,
        critic: critic.score,
        critic_by: by,
        critic_count: critic.count,
        audience: popcorn ? popcorn.score : Math.round(Number(item.rating) * 10),
        audience_by: popcorn ? 'popcornmeter' : 'imdb',
        audience_count: popcorn ? popcorn.count : votes,
      });
    }
    await save(db, rows);
    saved += rows.length;
  }
  await db`delete from goldilocks_scores
            where kind in ('film', 'tv') and updated_at < ${started}::timestamptz`;
  return { screen: saved };
}

/** Games: both halves are already on the IGDB row, read a page of ids at a time. */
export async function rollupGames({ db = sql } = {}) {
  const source = await sourceId(db, 'igdb-catalog');
  if (source === null) return { games: 0 };
  const started = await clock(db);
  let after = 0;
  let saved = 0;
  for (;;) {
    const page = await db`
      select id, external_id, title, extract(year from published_at)::int as year,
             data->>'criticRating' as critic, data->>'criticRatingCount' as critics,
             data->>'userRating' as audience, data->>'userRatingCount' as users
        from items
       where source_id = ${source} and id > ${after}
       order by id limit ${BATCH * 5}`;
    const rows = page
      .filter(
        (g) =>
          g.critic !== null &&
          g.audience !== null &&
          Number(g.critics) >= MIN_GAME_CRITICS &&
          Number(g.users) >= MIN_GAME_USERS,
      )
      .map((g) => ({
        key: g.external_id.replace('igdb:game:', 'igdb:'),
        item_id: Number(g.id),
        kind: 'game',
        title: g.title,
        year: g.year,
        critic: Math.round(Number(g.critic)),
        critic_by: 'igdb-critics',
        critic_count: Number(g.critics),
        audience: Math.round(Number(g.audience)),
        audience_by: 'igdb-users',
        audience_count: Number(g.users),
      }));
    await save(db, rows);
    saved += rows.length;
    if (page.length < BATCH * 5) break;
    after = Number(page.at(-1).id);
  }
  await db`delete from goldilocks_scores
            where kind = 'game' and updated_at < ${started}::timestamptz`;
  return { games: saved };
}

/** Both halves of the catalogue. Wikidata being down does not cost the games their pass. */
export async function rollupGoldilocks({ db = sql, fetch, log } = {}) {
  const games = await rollupGames({ db });
  log?.(`[goldilocks] ${JSON.stringify(games)}`);
  const screen = await rollupScreen({ db, fetch });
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

/** What a reader sees: one shape for the page, the API, the MCP tool and the CLI. */
export const scoreOut = (r) => ({
  id: publicId(r.key),
  title: r.title,
  kind: r.kind,
  year: r.year,
  goldilocks: Number(r.score),
  critic: { score: r.critic, by: LABELS[r.critic_by] ?? r.critic_by, reviews: r.critic_count },
  audience: {
    score: r.audience,
    by: LABELS[r.audience_by] ?? r.audience_by,
    ratings: r.audience_count,
  },
  gap: r.gap,
  item_id: Number(r.item_id),
});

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
