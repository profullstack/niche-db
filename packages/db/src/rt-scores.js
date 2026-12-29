import { sql } from './index.js';
import { pgArray } from './queries.js';

/**
 * Rotten Tomatoes scores, read from the title's own page there.
 *
 * A film's or a show's Goldilocks Score is its Tomatometer and its
 * Popcornmeter averaged, and the only place that has both, current, is
 * rottentomatoes.com: Wikidata has the Tomatometer months late and the
 * Popcornmeter for a handful of titles. So each title's page is read, slowly:
 *
 *   - which titles: Wikidata's Rotten Tomatoes id (P1258) for every IMDb id we
 *     hold ratings for (`seedRtTitles`, daily);
 *   - how: one page at a time with a pause between, under our own name, the
 *     10 second limit of the crawler rule on each; this year's and last year's
 *     titles first, then the best-known (`readRtBatch`, every few minutes).
 *     `ids` in its answer are the titles it read, so their scores can be
 *     brought up to date at once (`rollupRead` in goldilocks.js);
 *   - how often: a title in its first two years every three days, an older one
 *     monthly, a page that is gone or that failed monthly too.
 *
 * Rotten Tomatoes' Terms of Use do not permit automated reading. This was
 * turned on knowing that (2026-12-29); `RT_SCORES=false` turns it off, and the
 * scores then age and fall back to Wikidata's and IMDb's as before. Being
 * refused (403, 429) stops the batch at once and holds off for a day: a site
 * that says no is not asked again a second later.
 *
 * Every function takes `{ db }` so a test can hand it PGlite.
 */

export const SPARQL = 'https://query.wikidata.org/sparql';
export const RT = 'https://www.rottentomatoes.com';
const USER_AGENT = 'nichedb (https://nichedb.dev; hello@nichedb.dev)';

/** The crawler rule: ten seconds for one page, connect to body. */
const FETCH_TIMEOUT_MS = 10_000;
const DAY = 86_400_000;
/** A title this recent is still being reviewed and rated. */
const FRESH_YEARS = 2;
const FRESH_EVERY_MS = 3 * DAY;
const SETTLED_EVERY_MS = 30 * DAY;
/** Refused: nothing is asked of the site again for this long. */
export const HOLD_MS = DAY;

const BATCH = 1000;
/** Fewer ids than this is a broken answer, not Wikidata's list. */
export const MIN_IDS = 10_000;

/** `m/the_odyssey_2026` or `tv/severance`: a title page, and nothing that could leave it. */
export const RT_ID = /^(m|tv)\/[A-Za-z0-9_-]{1,120}$/;

export const idsQuery = `SELECT ?imdb ?rt WHERE { ?item wdt:P1258 ?rt ; wdt:P345 ?imdb }`;

/** Wikidata's IMDb id to Rotten Tomatoes id, one each: a title with two ids keeps the film or show page. */
export function pickIds(bindings) {
  const ids = new Map();
  for (const b of bindings ?? []) {
    const imdb = b.imdb?.value ?? '';
    const rt = String(b.rt?.value ?? '').replace(/^\/+|\/+$/g, '');
    // A season or an episode page (tv/x/s01) is not the series.
    if (!/^tt\d+$/.test(imdb) || !RT_ID.test(rt)) continue;
    if (!ids.has(imdb)) ids.set(imdb, rt);
  }
  return ids;
}

/**
 * List the titles to read: every IMDb id of ours that Wikidata gives a Rotten
 * Tomatoes page for. New ones are added, a changed page id is taken and read
 * again, and nothing is removed.
 */
export async function seedRtTitles({ db = sql, fetch = globalThis.fetch, log } = {}) {
  const [source] =
    await db`select id from sources where adapter = 'imdb-ratings' order by id limit 1`;
  if (!source) return { listed: 0 };
  const res = await fetch(`${SPARQL}?query=${encodeURIComponent(idsQuery)}`, {
    headers: { accept: 'application/sparql-results+json', 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`query.wikidata.org answered ${res.status}`);
  const ids = pickIds((await res.json())?.results?.bindings);
  if (ids.size < MIN_IDS)
    throw new Error(
      `rt-scores: Wikidata gave ${ids.size} Rotten Tomatoes ids; keeping the list as it is`,
    );
  const all = [...ids.keys()];
  let listed = 0;
  for (let i = 0; i < all.length; i += BATCH) {
    const wanted = all.slice(i, i + BATCH).map((id) => `imdb:title:${id}`);
    const items = await db`
      select external_id, data->>'ratingCount' as votes, data->>'year' as year
        from items
       where source_id = ${source.id} and external_id = any(${pgArray(wanted)}::text[])`;
    const rows = items.map((item) => {
      const imdb = item.external_id.slice('imdb:title:'.length);
      const year = Number(item.year);
      return {
        imdb_id: imdb,
        rt_id: ids.get(imdb),
        weight: Math.min(2_000_000_000, Number(item.votes) || 0),
        year: year >= 1870 && year <= 2200 ? year : null,
      };
    });
    if (!rows.length) continue;
    await db`
      insert into rt_scores (imdb_id, rt_id, weight, year)
      select r.* from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
                 as r(imdb_id text, rt_id text, weight int, year int)
      on conflict (imdb_id) do update set
        weight = excluded.weight,
        year = excluded.year,
        next_at = case when rt_scores.rt_id <> excluded.rt_id then now() else rt_scores.next_at end,
        rt_id = excluded.rt_id`;
    listed += rows.length;
  }
  log?.(`[rt-scores] ${JSON.stringify({ wikidata: ids.size, listed })}`);
  return { wikidata: ids.size, listed };
}

/** '94%' as 94, and '' (no score yet) as null. */
const percent = (raw) => {
  const m = String(raw ?? '')
    .trim()
    .match(/^(\d{1,3})%?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n <= 100 ? n : null;
};

/** '25,000+ Verified Ratings' as 25000: the lower bound is all the page says. */
const lowerBound = (raw) => {
  const m = String(raw ?? '').match(/\d[\d,]*/);
  const n = m ? Number(m[0].replace(/,/g, '')) : Number.NaN;
  return Number.isFinite(n) && n > 0 && n < 2_000_000_000 ? n : null;
};

/**
 * The two scores on a title page, out of the scorecard the page carries as
 * JSON. Null when the page has no scorecard at all (it is not a title page,
 * or the page changed shape); a score the title does not have yet is null
 * inside it. The audience score is the one the page shows.
 */
export function parseScorecard(html) {
  const m = String(html ?? '').match(
    /<script[^>]*\bid=["']media-scorecard-json["'][^>]*>([\s\S]*?)<\/script>/i,
  );
  if (!m) return null;
  let card;
  try {
    card = JSON.parse(m[1]);
  } catch {
    return null;
  }
  if (!card || typeof card !== 'object') return null;
  const critics = card.criticsScore ?? {};
  const audience = card.hideAudienceScore ? {} : (card.audienceScore ?? {});
  const count = Number(critics.reviewCount ?? critics.ratingCount);
  return {
    critic: percent(critics.scorePercent),
    critic_count: Number.isFinite(count) && count > 0 ? Math.round(count) : null,
    audience: percent(audience.scorePercent),
    audience_count: lowerBound(audience.bandedRatingCount),
  };
}

/** When a title is read again: often while it is new, monthly once it has settled. */
export function nextAfter({ year, now = Date.now() } = {}) {
  const fresh = Number(year) >= new Date(now).getUTCFullYear() - (FRESH_YEARS - 1);
  return new Date(now + (fresh ? FRESH_EVERY_MS : SETTLED_EVERY_MS));
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function held(db, now) {
  const [row] = await db`select until from rt_scores_hold`;
  return row?.until && new Date(row.until).getTime() > now ? new Date(row.until) : null;
}

/**
 * Read up to `limit` due pages, the best-known first, `gapMs` apart.
 *
 * A refusal ends the batch and holds off for a day. A page that is gone, a
 * page with no scorecard and a failure are each written down and left for a
 * month, so one bad id is never asked for again and again.
 */
export async function readRtBatch({
  db = sql,
  fetch = globalThis.fetch,
  limit = 100,
  gapMs = 3000,
  now = () => Date.now(),
  log,
} = {}) {
  const out = { read: 0, ok: 0, gone: 0, failed: 0, refused: false, held: false, ids: [] };
  const hold = await held(db, now());
  if (hold) return { ...out, held: true, until: hold.toISOString() };
  // Never-read before read-again; among those, a title in its first two years
  // before the back catalogue (they are the ones being looked up); then the
  // best-known first.
  const fresh = new Date(now()).getUTCFullYear() - (FRESH_YEARS - 1);
  const due = await db`
    select imdb_id, rt_id, year
      from rt_scores
     where next_at <= ${new Date(now()).toISOString()}::timestamptz
     order by (fetched_at is null) desc, (coalesce(year, 0) >= ${fresh}) desc,
              weight desc, next_at, imdb_id
     limit ${Math.max(1, Math.min(1000, Math.floor(limit)))}`;
  for (const [n, row] of due.entries()) {
    if (n) await wait(gapMs);
    out.read++;
    let res;
    let card = null;
    let failure = null;
    try {
      if (!RT_ID.test(row.rt_id)) throw new Error('not a title page id');
      res = await fetch(`${RT}/${row.rt_id}`, {
        headers: { accept: 'text/html', 'user-agent': USER_AGENT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.status === 403 || res.status === 429) {
        const until = new Date(now() + HOLD_MS).toISOString();
        await db`
          insert into rt_scores_hold (one, until, status)
          values (true, ${until}::timestamptz, ${res.status})
          on conflict (one) do update set until = excluded.until, status = excluded.status`;
        log?.(`[rt-scores] refused with ${res.status}; nothing more is asked until ${until}`);
        out.read--;
        out.refused = true;
        return out;
      }
      if (res.ok) card = parseScorecard(await res.text());
      else if (res.status !== 404 && res.status !== 410) failure = `answered ${res.status}`;
    } catch (err) {
      failure = err?.name === 'TimeoutError' ? 'timed out' : (err?.message ?? 'failed');
    }
    const at = new Date(now()).toISOString();
    if (card) {
      out.ok++;
      out.ids.push(row.imdb_id);
      await db`
        update rt_scores set
          critic = ${card.critic}, critic_count = ${card.critic_count},
          audience = ${card.audience}, audience_count = ${card.audience_count},
          status = 'ok', fails = 0, fetched_at = ${at}::timestamptz,
          next_at = ${nextAfter({ year: row.year, now: now() }).toISOString()}::timestamptz
        where imdb_id = ${row.imdb_id}`;
    } else {
      // Gone, shapeless or failed: left alone for a month. The last scores read stay as they are.
      if (failure) out.failed++;
      else out.gone++;
      await db`
        update rt_scores set
          status = ${failure ? 'error' : 'gone'}, fails = least(fails + 1, 100),
          fetched_at = ${at}::timestamptz,
          next_at = ${new Date(now() + SETTLED_EVERY_MS).toISOString()}::timestamptz
        where imdb_id = ${row.imdb_id}`;
    }
  }
  if (out.read) log?.(`[rt-scores] ${JSON.stringify({ ...out, ids: out.ids.length })}`);
  return out;
}

/**
 * Every title read so far, by IMDb id: `{ critic, critic_count, audience,
 * audience_count, at }`. A title whose page was read and is there (`ok`) is in
 * it even when it has no scores yet, because that is an answer too.
 */
export async function rtScoresByImdb({ db = sql, ids = null } = {}) {
  const map = new Map();
  const put = (r) =>
    map.set(r.imdb_id, {
      critic: r.critic,
      critic_count: r.critic_count,
      audience: r.audience,
      audience_count: r.audience_count,
      at: r.fetched_at ? new Date(r.fetched_at).toISOString().slice(0, 10) : null,
    });
  // A handful of titles just read, asked for by id.
  if (ids) {
    for (let i = 0; i < ids.length; i += BATCH) {
      const rows = await db`
        select imdb_id, critic, critic_count, audience, audience_count, fetched_at
          from rt_scores
         where status = 'ok' and imdb_id = any(${pgArray(ids.slice(i, i + BATCH))}::text[])`;
      for (const r of rows) put(r);
    }
    return map;
  }
  let after = '';
  for (;;) {
    const page = await db`
      select imdb_id, critic, critic_count, audience, audience_count, fetched_at
        from rt_scores
       where status = 'ok' and imdb_id > ${after}
       order by imdb_id limit ${BATCH * 5}`;
    for (const r of page) put(r);
    if (page.length < BATCH * 5) break;
    after = page.at(-1).imdb_id;
  }
  return map;
}

/** How the reading stands, for a log line or a status page. */
export async function rtProgress({ db = sql } = {}) {
  const [row] = await db`
    select count(*)::int as listed,
           count(*) filter (where status = 'ok')::int as read,
           count(*) filter (where status = 'ok' and critic is not null and audience is not null)::int as both,
           count(*) filter (where fetched_at is null)::int as waiting
      from rt_scores`;
  return row;
}
