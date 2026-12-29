import { beforeAll, describe, expect, test } from 'bun:test';
import { migratedPglite, pgliteSql } from '../../../test/helpers/pglite.js';

process.env.DATABASE_URL ??= 'postgres://localhost/unused';

const rt = await import('./rt-scores.js');
const g = await import('./goldilocks.js');

/** A title page as Rotten Tomatoes serves it: the scorecard is JSON inside a script tag. */
const page = (card) =>
  `<html><body><h1>x</h1><script
      id="media-scorecard-json"
      data-json="mediaScorecard"
      type="application/json"
  >${JSON.stringify(card)}</script></body></html>`;

// rottentomatoes.com/m/avengers_doomsday on 2026-12-29.
const DOOMSDAY = {
  criticsScore: { scorePercent: '39%', reviewCount: 388, averageRating: '5.10' },
  audienceScore: { scorePercent: '80%', bandedRatingCount: '25,000+ Verified Ratings' },
  hideAudienceScore: false,
};

describe('reading a title page', () => {
  test('the two scores the page shows', () => {
    expect(rt.parseScorecard(page(DOOMSDAY))).toEqual({
      critic: 39,
      critic_count: 388,
      audience: 80,
      audience_count: 25000,
    });
  });

  test('a score the title does not have yet is null, and so is a hidden one', () => {
    const unrated = { criticsScore: { scorePercent: '' }, audienceScore: {} };
    expect(rt.parseScorecard(page(unrated))).toEqual({
      critic: null,
      critic_count: null,
      audience: null,
      audience_count: null,
    });
    const hidden = { ...DOOMSDAY, hideAudienceScore: true };
    expect(rt.parseScorecard(page(hidden))).toMatchObject({ critic: 39, audience: null });
    expect(
      rt.parseScorecard(page({ ...DOOMSDAY, criticsScore: { scorePercent: '140%' } })).critic,
    ).toBeNull();
  });

  test('a page without a scorecard, or with a broken one, is not a title page', () => {
    expect(rt.parseScorecard('<html><body>Not found</body></html>')).toBeNull();
    expect(rt.parseScorecard('<script id="media-scorecard-json">{oops</script>')).toBeNull();
    expect(rt.parseScorecard(null)).toBeNull();
  });

  test('an id is a film or a show page and nothing else', () => {
    const b = (imdb, id) => ({ imdb: { value: imdb }, rt: { value: id } });
    const ids = rt.pickIds([
      b('tt1', 'm/the_odyssey_2026'),
      b('tt2', 'tv/severance/s01'),
      b('tt2', 'tv/severance'),
      b('tt3', 'celebrity/someone'),
      b('tt4', 'm/../../etc/passwd'),
      b('tt5', 'https://evil.example/m/x'),
      b('nm6', 'm/x'),
      b('tt1', 'm/a_second_page'),
    ]);
    expect([...ids]).toEqual([
      ['tt1', 'm/the_odyssey_2026'],
      ['tt2', 'tv/severance'],
    ]);
  });

  test('a title in its first two years is read again in days, an older one in a month', () => {
    const now = Date.parse('2026-12-29T00:00:00Z');
    const days = (o) => Math.round((rt.nextAfter({ ...o, now }).getTime() - now) / 86_400_000);
    expect([days({ year: 2026 }), days({ year: 2025 }), days({ year: 2024 }), days({})]).toEqual([
      3, 3, 30, 30,
    ]);
  });
});

describe('the list, the batches and the score', () => {
  let db;
  const NOW = Date.parse('2026-12-29T12:00:00Z');
  const now = () => NOW;
  /**
   * A new row is due from the database's clock, not from `now`. Pin the rows a
   * test adds to the test's day, or every read finds nothing due once the real
   * date has passed NOW.
   */
  const dueNow = () =>
    db`update rt_scores set next_at = ${new Date(NOW).toISOString()}::timestamptz where status = 'new'`;
  const row = async (imdb) => (await db`select * from rt_scores where imdb_id = ${imdb}`)[0];

  /** Wikidata answering the id list, padded past MIN_IDS with titles we hold nothing for. */
  const wikidataIds = async () => {
    const b = (imdb, id) => ({ imdb: { value: imdb }, rt: { value: id } });
    const pad = Array.from({ length: rt.MIN_IDS }, (_, i) => b(`tt9${i}`, `m/pad_${i}`));
    return Response.json({
      results: {
        bindings: [
          ...pad,
          b('tt100', 'm/avengers_doomsday'),
          b('tt200', 'tv/quiet_show'),
          b('tt300', 'm/page_is_gone'),
          b('tt400', 'm/server_error'),
        ],
      },
    });
  };

  beforeAll(async () => {
    db = pgliteSql(await migratedPglite());
    const [c] =
      await db`insert into collections (slug, name) values ('screen', 'Screen') returning id`;
    const [s] = await db`insert into sources (collection_id, adapter, slug, name)
      values (${c.id}, 'imdb-ratings', 'imdb-ratings', 'IMDb ratings') returning id`;
    const item = (ext, title, data) =>
      db`insert into items (collection_id, source_id, external_id, kind, title, data)
         values (${c.id}, ${s.id}, ${ext}, 'title', ${title}, ${JSON.stringify(data)}::text::jsonb)`;
    await item('imdb:title:tt100', 'Avengers: Doomsday', {
      category: 'film',
      year: 2026,
      rating: 6.6,
      ratingCount: 243709,
    });
    await item('imdb:title:tt200', 'Quiet Show', {
      category: 'tv',
      year: 1994,
      rating: 8,
      ratingCount: 900,
    });
    await item('imdb:title:tt300', 'Gone', {
      category: 'film',
      year: 2001,
      rating: 7,
      ratingCount: 500,
    });
    await item('imdb:title:tt400', 'Broken', {
      category: 'film',
      year: 2001,
      rating: 5,
      ratingCount: 300,
    });
  });

  test('lists the titles we hold that have a page, the best-known first', async () => {
    expect(await rt.seedRtTitles({ db, fetch: wikidataIds })).toEqual({
      wikidata: rt.MIN_IDS + 4,
      listed: 4,
    });
    await dueNow();
    const rows =
      await db`select imdb_id, rt_id, weight, status from rt_scores order by weight desc`;
    expect(rows.map((r) => [r.imdb_id, r.rt_id, r.weight, r.status])).toEqual([
      ['tt100', 'm/avengers_doomsday', 243709, 'new'],
      ['tt200', 'tv/quiet_show', 900, 'new'],
      ['tt300', 'm/page_is_gone', 500, 'new'],
      ['tt400', 'm/server_error', 300, 'new'],
    ]);
    // A short answer is Wikidata being broken, and the list is kept.
    const short = async () => Response.json({ results: { bindings: [] } });
    await expect(rt.seedRtTitles({ db, fetch: short })).rejects.toThrow('keeping the list');
    expect((await rt.rtProgress({ db })).listed).toBe(4);
  });

  test('reads each due page once, under our own name, and writes down what it found', async () => {
    const asked = [];
    const site = async (url, init) => {
      asked.push([String(url), init.headers['user-agent']]);
      if (String(url).endsWith('/m/avengers_doomsday')) return new Response(page(DOOMSDAY));
      if (String(url).endsWith('/tv/quiet_show'))
        return new Response(
          page({ criticsScore: { scorePercent: '95%', reviewCount: 40 }, audienceScore: {} }),
        );
      if (String(url).endsWith('/m/page_is_gone')) return new Response('nope', { status: 404 });
      return new Response('oops', { status: 500 });
    };
    expect(await rt.readRtBatch({ db, fetch: site, gapMs: 0, now })).toEqual({
      read: 4,
      ok: 2,
      gone: 1,
      failed: 1,
      refused: false,
      held: false,
      // The titles whose pages were read, for bringing their scores up to date at once.
      ids: ['tt100', 'tt200'],
    });
    expect(asked.map(([url]) => url)).toEqual([
      'https://www.rottentomatoes.com/m/avengers_doomsday',
      'https://www.rottentomatoes.com/tv/quiet_show',
      'https://www.rottentomatoes.com/m/page_is_gone',
      'https://www.rottentomatoes.com/m/server_error',
    ]);
    expect(asked.every(([, ua]) => ua.startsWith('nichedb ('))).toBe(true);

    const film = await row('tt100');
    expect([
      film.critic,
      film.critic_count,
      film.audience,
      film.audience_count,
      film.status,
    ]).toEqual([39, 388, 80, 25000, 'ok']);
    const days = (r) => Math.round((new Date(r.next_at).getTime() - NOW) / 86_400_000);
    // A 2026 film is still moving; a 1994 show has settled; a missing or failing page waits a month.
    expect([
      days(film),
      days(await row('tt200')),
      days(await row('tt300')),
      days(await row('tt400')),
    ]).toEqual([3, 30, 30, 30]);
    expect([(await row('tt300')).status, (await row('tt400')).status]).toEqual(['gone', 'error']);

    // Nothing is due now, so nothing is asked for.
    asked.length = 0;
    expect((await rt.readRtBatch({ db, fetch: site, gapMs: 0, now })).read).toBe(0);
    expect(asked).toEqual([]);
    expect(await rt.rtProgress({ db })).toEqual({ listed: 4, read: 2, both: 1, waiting: 0 });
  });

  test('a title read just now is scored just now, without the daily pass', async () => {
    // A stand-in score from before the page was read, as the daily pass would have left it.
    const [quiet] = await db`select id from items where external_id = 'imdb:title:tt200'`;
    await db`insert into goldilocks_scores
               (key, item_id, kind, title, year, critic, critic_by, audience, audience_by)
             values ('imdb:tt200', ${quiet.id}, 'tv', 'Quiet Show', 1994, 90, 'tomatometer', 80, 'imdb')`;
    expect(
      await g.rollupRead({ db, ids: ['tt100', 'tt200', 'tt300', 'nonsense', 'tt100'] }),
    ).toEqual({
      scored: 1,
      unscored: 1,
    });
    const film = await g.goldilocksById('tt100', { db });
    expect([film.goldilocks, film.critic.via, film.audience.display, film.audience.via]).toEqual([
      59.5,
      'Rotten Tomatoes',
      '80%',
      'Rotten Tomatoes',
    ]);
    // Read, and Rotten Tomatoes has no audience score for it: the stand-in goes.
    expect(await g.goldilocksById('tt200', { db })).toBeNull();
    expect(await g.rollupRead({ db, ids: [] })).toEqual({ scored: 0, unscored: 0 });
  });

  test("this year's and last year's titles are read before the back catalogue", async () => {
    await db`insert into rt_scores (imdb_id, rt_id, weight, year) values
               ('tt700', 'm/old_and_famous', 3000000, 1994),
               ('tt701', 'm/new_and_small', 50, 2026),
               ('tt702', 'm/last_year', 10, 2025),
               ('tt703', 'm/undated', 9000000, null)`;
    await dueNow();
    const asked = [];
    const site = async (url) => {
      asked.push(String(url).split('/').pop());
      return new Response(page(DOOMSDAY));
    };
    await rt.readRtBatch({ db, fetch: site, gapMs: 0, now, limit: 3 });
    expect(asked).toEqual(['new_and_small', 'last_year', 'undated']);
    await db`delete from rt_scores where imdb_id in ('tt700', 'tt701', 'tt702', 'tt703')`;
  });

  test('a film is both Rotten Tomatoes numbers once its page is read, and only then', async () => {
    const b = (id, score, n) => ({
      id: { value: id },
      score: { value: score },
      rank: { value: 'http://wikiba.se/ontology#NormalRank' },
      ...(n ? { n: { value: String(n) } } : {}),
      t: { value: '2026-07-01T00:00:00Z' },
    });
    const pad = Array.from({ length: g.MIN_ANSWER }, (_, i) => b(`tt9${i}`, '50%'));
    const wikidata = async (url) => {
      const q = decodeURIComponent(String(url));
      const tomatometers = [
        ...pad,
        b('tt100', '35%', 300),
        b('tt200', '90%', 30),
        b('tt300', '70%', 20),
      ];
      return Response.json({
        results: { bindings: q.includes(`wd:${g.METHODS.tomatometer} `) ? tomatometers : [] },
      });
    };
    expect(await g.rollupScreen({ db, fetch: wikidata, waits: [] })).toEqual({
      screen: 2,
      rotten_tomatoes_only: 1,
    });

    // Read: Rotten Tomatoes' own 39% and 80%, not Wikidata's older 35% nor IMDb's 6.6.
    const film = await g.goldilocksById('tt100', { db });
    expect(film.goldilocks).toBe(59.5);
    expect(film.critic).toEqual({
      score: 39,
      display: '39%',
      by: 'Rotten Tomatoes Tomatometer',
      reviews: 388,
      as_of: '2026-12-29',
      source: 'tomatometer',
      via: 'Rotten Tomatoes',
    });
    expect(film.audience).toEqual({
      score: 80,
      display: '80%',
      by: 'Rotten Tomatoes Popcornmeter',
      ratings: 25000,
      source: 'popcornmeter',
      via: 'Rotten Tomatoes',
    });

    // Read, and Rotten Tomatoes has no audience score for it: no score, whatever IMDb says.
    expect(await g.goldilocksById('tt200', { db })).toBeNull();

    // Not read (its page was gone): what Wikidata and IMDb have stands in, and says so.
    const stand = await g.goldilocksById('tt300', { db });
    expect([
      stand.critic.score,
      stand.critic.via,
      stand.audience.source,
      stand.audience.via,
    ]).toEqual([70, 'Wikidata', 'imdb', 'IMDb datasets']);
  });

  test('refused once, nothing more is asked for a day', async () => {
    await db`insert into rt_scores (imdb_id, rt_id, weight) values ('tt500', 'm/first', 9), ('tt600', 'm/second', 8)`;
    await dueNow();
    let asked = 0;
    const said = [];
    const refusing = async () => {
      asked++;
      return new Response('slow down', { status: 429 });
    };
    const out = await rt.readRtBatch({
      db,
      fetch: refusing,
      gapMs: 0,
      now,
      log: (m) => said.push(m),
    });
    expect(out).toMatchObject({ read: 0, refused: true });
    // The first refusal ends the batch: the second page is never asked for.
    expect(asked).toBe(1);
    expect(said.join()).toContain('refused with 429');
    expect((await row('tt500')).status).toBe('new');

    const later = await rt.readRtBatch({
      db,
      fetch: refusing,
      gapMs: 0,
      now: () => NOW + 3_600_000,
    });
    expect(later).toMatchObject({ held: true, read: 0, until: '2026-12-30T12:00:00.000Z' });
    expect(asked).toBe(1);

    // A day on, it asks again.
    const ok = async () => new Response(page(DOOMSDAY));
    const next = await rt.readRtBatch({ db, fetch: ok, gapMs: 0, now: () => NOW + rt.HOLD_MS + 1 });
    expect(next).toMatchObject({ held: false, ok: 2 });
  });

  test('the halves, case by case', () => {
    const read = {
      critic: 39,
      critic_count: 388,
      audience: 80,
      audience_count: 25000,
      at: '2026-12-29',
    };
    const tomatometer = { score: 35, count: 300, at: '2026-07-01' };
    expect(
      g.screenHalves({ rt: read, tomatometer, rating: 6.6, votes: 5000 }).audience,
    ).toMatchObject({
      score: 80,
      by: 'popcornmeter',
      via: 'Rotten Tomatoes',
    });
    // Read with one number missing, or too few reviews to be a Tomatometer: nothing.
    expect(
      g.screenHalves({ rt: { ...read, audience: null }, tomatometer, rating: 6.6, votes: 5000 }),
    ).toBeNull();
    expect(
      g.screenHalves({ rt: { ...read, critic: null }, tomatometer, rating: 6.6, votes: 5000 }),
    ).toBeNull();
    expect(
      g.screenHalves({ rt: { ...read, critic_count: 2 }, rating: 6.6, votes: 5000 }),
    ).toBeNull();
    // Not read: Wikidata's Popcornmeter before IMDb, IMDb only with enough votes, and never without a Tomatometer.
    const popcorn = { score: 77, count: 100 };
    expect(g.screenHalves({ tomatometer, popcorn, rating: 6.6, votes: 5000 }).audience.by).toBe(
      'popcornmeter',
    );
    expect(g.screenHalves({ tomatometer, rating: 6.6, votes: 5000 }).audience).toMatchObject({
      score: 66,
      by: 'imdb',
    });
    expect(g.screenHalves({ tomatometer, rating: 6.6, votes: 3 })).toBeNull();
    expect(g.screenHalves({ rating: 6.6, votes: 5000 })).toBeNull();
  });
});

describe('a title someone is looking at', () => {
  let db;
  const card = (critic, audience) => ({
    criticsScore: { scorePercent: `${critic}%`, reviewCount: 300 },
    audienceScore: { scorePercent: `${audience}%`, bandedRatingCount: '250,000+ Ratings' },
  });
  /** Rotten Tomatoes, counting what it is asked for. */
  const site = () => {
    const asked = [];
    const fetch = async (url) => {
      const path = String(url).split('rottentomatoes.com/')[1];
      asked.push(path);
      if (path === 'm/slow_film') throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
      if (path === 'm/avengers_doomsday') return new Response(page(card(39, 80)));
      return new Response(page(card(87, 91)));
    };
    return { fetch, asked };
  };

  beforeAll(async () => {
    db = pgliteSql(await migratedPglite());
    const [c] =
      await db`insert into collections (slug, name) values ('screen', 'Screen') returning id`;
    const [s] = await db`insert into sources (collection_id, adapter, slug, name)
      values (${c.id}, 'imdb-ratings', 'imdb-ratings', 'IMDb ratings') returning id`;
    const title = async (imdb, rtId, name, year, votes) => {
      const data = { category: 'film', year, rating: 8, ratingCount: votes };
      await db`insert into items (collection_id, source_id, external_id, kind, title, data)
               values (${c.id}, ${s.id}, ${`imdb:title:${imdb}`}, 'title', ${name},
                       ${JSON.stringify(data)}::text::jsonb)`;
      await db`insert into rt_scores (imdb_id, rt_id, weight, year, title)
               values (${imdb}, ${rtId}, ${votes}, ${year}, ${name})`;
    };
    await title('tt100', 'm/avengers_doomsday', 'Avengers: Doomsday', 2026, 243709);
    await title('tt200', 'm/inception', 'Inception', 2010, 2903226);
    await title('tt300', 'm/inception_the_cobol_job', 'Inception: The Cobol Job', 2010, 5000);
    await title('tt400', 'm/slow_film', 'Slow Film', 2001, 900);
  });

  test('typing a title reads its page and answers with its Rotten Tomatoes numbers', async () => {
    rt.forgetReadsNow();
    const { fetch, asked } = site();
    // Nothing is scored yet: no Wikidata pass has run and no page has been read.
    expect((await g.goldilocksReport({ db, q: 'inception' })).total).toBe(0);
    const found = await g.goldilocksLookup({ db, q: 'Inception', fetch });
    expect(asked).toEqual(['m/inception', 'm/inception_the_cobol_job']);
    expect(found.scores.map((s) => [s.id, s.goldilocks, s.critic.via, s.audience.display])).toEqual(
      [
        ['tt200', 89, 'Rotten Tomatoes', '91%'],
        ['tt300', 89, 'Rotten Tomatoes', '91%'],
      ],
    );
    // Asked again, nothing is read again: once is enough until the slow reader's turn.
    await g.goldilocksLookup({ db, q: 'inception', fetch });
    expect(asked).toHaveLength(2);
    // A game by that name is not a film, and a ranking with no title reads nothing.
    await g.goldilocksLookup({ db, q: 'doomsday', kind: 'game', fetch });
    await g.goldilocksLookup({ db, sort: 'newest', fetch });
    expect(asked).toHaveLength(2);
  });

  test("opening a title's page reads it once", async () => {
    rt.forgetReadsNow();
    const { fetch, asked } = site();
    const item = { collection_slug: 'screen', external_id: 'tmdb:1', data: { imdbId: 'tt100' } };
    const score = await g.goldilocksFresh(item, { db, fetch });
    expect([
      score.goldilocks,
      score.critic.display,
      score.audience.display,
      score.audience.via,
    ]).toEqual([59.5, '39%', '80%', 'Rotten Tomatoes']);
    expect((await g.goldilocksFresh(item, { db, fetch })).goldilocks).toBe(59.5);
    expect(asked).toEqual(['m/avengers_doomsday']);
    // A row that is not a film or a show asks for nothing.
    expect(
      await g.goldilocksFresh({ collection_slug: 'books', data: {} }, { db, fetch }),
    ).toBeNull();
    expect(asked).toHaveLength(1);
  });

  test('a slow page costs the reader nothing and does not bench the title', async () => {
    rt.forgetReadsNow();
    const { fetch, asked } = site();
    const found = await g.goldilocksLookup({ db, q: 'slow film', fetch });
    expect(asked).toEqual(['m/slow_film']);
    expect(found.total).toBe(0);
    const [row] = await db`select status, fetched_at, fails from rt_scores where imdb_id = 'tt400'`;
    expect([row.status, row.fetched_at, row.fails]).toEqual(['new', null, 0]);
  });

  test('refused or over the cap, nobody is asked', async () => {
    rt.forgetReadsNow();
    await db`insert into rt_scores_hold (one, until, status) values (true, now() + interval '1 hour', 429)`;
    const held = site();
    expect(await rt.readNow({ db, fetch: held.fetch, ids: ['tt400'] })).toEqual({
      ids: [],
      held: true,
    });
    expect(held.asked).toEqual([]);
    await db`delete from rt_scores_hold`;

    // More unread titles than a minute allows, asked for as fast as a script can.
    const many = Array.from(
      { length: rt.NOW_PER_MINUTE + 15 },
      (_, i) => `tt7${String(i).padStart(4, '0')}`,
    );
    for (const id of many)
      await db`insert into rt_scores (imdb_id, rt_id, weight, title) values (${id}, ${`m/x_${id}`}, 1, 'X')`;
    const flood = site();
    let read = 0;
    for (let i = 0; i < many.length; i += 20) {
      const ids = many.slice(i, i + 20);
      const out = await rt.readNow({
        db,
        fetch: flood.fetch,
        ids,
        max: 20,
        gapMs: 0,
        budgetMs: 60_000,
      });
      read += out.ids.length;
    }
    expect(read).toBe(rt.NOW_PER_MINUTE);
    expect(flood.asked).toHaveLength(rt.NOW_PER_MINUTE);
  });
});
