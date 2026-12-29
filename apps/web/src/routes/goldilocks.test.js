import { beforeAll, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { migratedPglite, pgliteSql } from '../../../../test/helpers/pglite.js';

process.env.DATABASE_URL ??= 'postgres://localhost/unused';
process.env.SITE_URL ??= 'https://nichedb.test';

const g = await import('@nichedb/db/goldilocks');
const { registerGoldilocks } = await import('./goldilocks.js');
// CI sets SITE_URL itself, so what a page links to is asked of the config and never assumed.
const SITE = (await import('@nichedb/config')).config.siteUrl;
const { withModules, decideModules } = await import('../lib/modules.js');

const binding = (id, score, { n, t = '2026-01-01T00:00:00Z', rank = 'NormalRank' } = {}) => ({
  id: { value: id },
  score: { value: score },
  rank: { value: `http://wikiba.se/ontology#${rank}` },
  ...(n ? { n: { value: String(n) } } : {}),
  t: { value: t },
});

describe('reading a score', () => {
  test('percentages and fractions, and nothing else', () => {
    expect(g.percentOf('39%')).toBe(39);
    expect(g.percentOf('39 %')).toBe(39);
    expect(g.percentOf('38/100')).toBe(38);
    expect(g.percentOf('8.1/10')).toBe(81);
    expect(g.percentOf('3,5/5')).toBe(70);
    expect(g.percentOf('35/5')).toBeNull();
    expect(g.percentOf('91')).toBeNull();
    expect(g.percentOf('A+')).toBeNull();
    expect(g.percentOf('5/0')).toBeNull();
    expect(g.percentOf('120%')).toBeNull();
  });

  test('a score is shown on its own scale, and kept out of 100 for the sum', () => {
    // Avengers: Doomsday, as Rotten Tomatoes writes it: 39% and an average of 5.1 out of 10.
    expect(g.shownAs('tomatometer', 39)).toBe('39%');
    expect(g.shownAs('rt-average', g.percentOf('5.1/10'))).toBe('5.1/10');
    expect(g.shownAs('metascore', 38)).toBe('38/100');
    expect(g.shownAs('imdb', 66)).toBe('6.6/10');
    expect(g.shownAs('imdb', 70)).toBe('7.0/10');
    expect(g.shownAs('lexicon', g.percentOf('3,5/5'))).toBe('3.5/5');
    expect(g.shownAs('allmovie', g.percentOf('8.0/10'))).toBe('4/5');
    expect(g.shownAs('opencritic-recommend', 97)).toBe('97%');
    expect(g.shownAs('igdb-critics', 97)).toBe('97/100');
    expect(g.shownAs('popcornmeter', 80)).toBe('80%');
    expect(g.shownAs('something-new', 12)).toBe('12%');
  });

  test('the example it was asked for with', () => {
    expect(g.goldilocks(39, 80)).toBe(59.5);
  });

  test('preferred beats newer, newer beats older, deprecated and thin are dropped', () => {
    const picked = g.pickScores([
      binding('tt1', '50%', { t: '2024-01-01T00:00:00Z' }),
      binding('tt1', '60%', { t: '2025-01-01T00:00:00Z' }),
      binding('tt2', '70%', { rank: 'PreferredRank', t: '2020-01-01T00:00:00Z' }),
      binding('tt2', '10%', { t: '2026-01-01T00:00:00Z' }),
      binding('tt3', '99%', { rank: 'DeprecatedRank' }),
      binding('tt4', '100%', { n: 2 }),
    ]);
    expect(picked.get('tt1').score).toBe(60);
    expect(picked.get('tt2').score).toBe(70);
    expect(picked.has('tt3')).toBe(false);
    expect(picked.has('tt4')).toBe(false);
    expect(picked.get('tt1').at).toBe('2025-01-01');
  });

  test('a game is found by its slug, a Metascore is out of 100, the most reviewed platform speaks', () => {
    const valid = g.GAME_CRITICS[0].valid;
    const metacritic = g.GAME_CRITICS.find((c) => c.by === 'metascore');
    const picked = g.pickScores(
      [
        binding('fallout-4', '84/100', { n: 40, t: '2026-06-01T00:00:00Z' }),
        binding('fallout-4', '88/100', { n: 90, t: '2020-01-01T00:00:00Z' }),
        binding('fallout-4', '7.9/10', { n: 9000 }),
        binding('tt100', '90/100', { n: 50 }),
      ],
      { valid: metacritic.valid, shape: metacritic.shape, prefer: metacritic.prefer },
    );
    expect(picked.get('fallout-4')).toMatchObject({ score: 88, count: 90, at: '2020-01-01' });
    expect(valid.test('ghosts-n-goblins-resurrection--1')).toBe(true);
    expect(valid.test('Not A Slug')).toBe(false);
    expect(g.scoreQuery(metacritic.item, metacritic)).toContain('pq:P447 wd:Q150248 ;');
    expect(g.scoreQuery(metacritic.item, metacritic)).toContain('wdt:P5794 ?id');
    expect(g.scoreQuery(g.METHODS.tomatometer)).toContain('pq:P459 wd:Q108403393 ;');
    expect(g.scoreQuery(g.METHODS.tomatometer)).toContain('wdt:P345 ?id');
  });
});

/** A Wikidata that answers each method's query, padded past MIN_ANSWER. */
const wikidata = (extra = {}) => {
  const pad = Array.from({ length: g.MIN_ANSWER }, (_, i) => binding(`tt9${i}`, '50%'));
  const answers = {
    [g.METHODS.tomatometer]: [
      ...pad,
      binding('tt100', '39%', { n: 300 }),
      binding('tt200', '75%'),
      binding('tt300', '0%', { n: 40 }),
      binding('tt400', '90%'),
    ],
    [g.METHODS.metascore]: [
      ...pad,
      binding('tt100', '38/100', { n: 60, t: '2026-12-20T00:00:00Z' }),
      binding('tt200', '75/100'),
    ],
    [g.METHODS.popcornmeter]: [binding('tt100', '80%')],
    [g.METHODS['opencritic-top']]: [
      binding('elden-ring', '95/100', { n: 120 }),
      binding('no-critics', '81/100', { n: 30 }),
    ],
    [g.REVIEWERS.metacritic]: [
      binding('elden-ring', '96/100', { n: 80 }),
      binding('elden-ring', '94/100', { n: 20 }),
    ],
    [g.METHODS.criticdb]: [binding('elden-ring', '93/100', { n: 9, t: '' })],
    [g.METHODS['opencritic-recommend']]: [binding('elden-ring', '98%', { n: 120 })],
    ...extra,
  };
  return async (url) => {
    const q = decodeURIComponent(String(url));
    const method = Object.keys(answers).find((m) => q.includes(`wd:${m} `));
    return Response.json({ results: { bindings: answers[method] } });
  };
};

describe('the rollup and the report', () => {
  let db;
  beforeAll(async () => {
    db = pgliteSql(await migratedPglite());
    const source = async (collection, adapter) => {
      const [c] =
        await db`insert into collections (slug, name) values (${collection}, ${collection})
        on conflict (slug) do update set name = excluded.name returning id`;
      const [s] = await db`insert into sources (collection_id, adapter, slug, name)
        values (${c.id}, ${adapter}, ${adapter}, ${adapter}) returning id`;
      return { c: c.id, s: s.id };
    };
    const item = (at, ext, title, data) =>
      db`insert into items (collection_id, source_id, external_id, kind, title, data)
         values (${at.c}, ${at.s}, ${ext}, 'title', ${title}, ${JSON.stringify(data)}::text::jsonb)`;
    const imdb = await source('screen', 'imdb-ratings');
    const igdb = await source('games', 'igdb-catalog');
    const film = { category: 'film', year: 2026, rating: 6.7, ratingCount: 5000 };
    await item(imdb, 'imdb:title:tt100', 'Avengers: Doomsday', film);
    await item(imdb, 'imdb:title:tt200', '100% Show', { ...film, category: 'tv', rating: 7.4 });
    await item(imdb, 'imdb:title:tt300', 'Zero', { ...film, rating: 6 });
    await item(imdb, 'imdb:title:tt400', 'Barely Seen', { ...film, ratingCount: 3 });
    const rated = { criticRating: 96.9, criticRatingCount: 10, userRating: 93.4 };
    await item(igdb, 'igdb:game:7', 'Elden Ring', {
      ...rated,
      userRatingCount: 2395,
      slug: 'elden-ring',
    });
    await item(igdb, 'igdb:game:8', 'Unloved', { ...rated, userRatingCount: 2 });
    await item(igdb, 'igdb:game:9', 'No Critics', { userRating: 90, userRatingCount: 500 });
  });

  test('pairs what has both halves, and leaves out what has one', async () => {
    expect(await g.rollupGoldilocks({ db, fetch: wikidata() })).toEqual({
      games: 1,
      screen: 3,
      rotten_tomatoes_only: 0,
    });
    const r = await g.goldilocksReport({ db });
    expect(r.scores.map((s) => [s.title, s.kind, s.goldilocks])).toEqual([
      ['Elden Ring', 'game', 95],
      ['100% Show', 'tv', 74.5],
      ['Avengers: Doomsday', 'film', 59.5],
      ['Zero', 'film', 30],
    ]);
    const doomsday = r.scores[2];
    expect(doomsday.critic).toEqual({
      score: 39,
      display: '39%',
      by: g.LABELS.tomatometer,
      reviews: 300,
      as_of: '2026-01-01',
      source: 'tomatometer',
      via: 'Wikidata',
    });
    expect(doomsday.audience.by).toBe(g.LABELS.popcornmeter);
    expect(doomsday.gap).toBe(41);
    // A film or a show is scored on Rotten Tomatoes' numbers only: its Metascore is not used.
    expect(r.scores[1].critic.by).toBe(g.LABELS.tomatometer);
    expect(r.scores[1].audience.by).toBe(g.LABELS.imdb);
    expect(r.scores[1].audience).toMatchObject({
      source: 'imdb',
      via: 'IMDb datasets',
      score: 74,
      display: '7.4/10',
    });
  });

  test('a film has its Rotten Tomatoes numbers and no others; a game has every free critic score', async () => {
    const r = await g.goldilocksReport({ db });
    const doomsday = r.scores.find((s) => s.id === 'tt100');
    expect(doomsday.critics).toEqual([doomsday.critic]);
    expect([doomsday.critic.source, doomsday.critic.display, doomsday.audience.display]).toEqual([
      'tomatometer',
      '39%',
      '80%',
    ]);
    expect(doomsday.goldilocks).toBe(59.5);
    // A Metascore alone scores nothing.
    expect(r.scores.some((s) => s.id === 'tt500')).toBe(false);

    const elden = r.scores.find((s) => s.id === 'igdb-7');
    expect(elden.critics.map((c) => [c.source, c.score, c.via])).toEqual([
      ['igdb-critics', 97, 'IGDB'],
      ['opencritic-top', 95, 'Wikidata'],
      ['metascore', 96, 'Wikidata'],
      ['criticdb', 93, 'Wikidata'],
      ['opencritic-recommend', 98, 'Wikidata'],
    ]);
    expect(elden.critic.as_of).toBeNull();
    expect(elden.goldilocks).toBe(95);
    const zero = r.scores.find((s) => s.title === 'Zero');
    expect(zero.critics.map((c) => c.source)).toEqual(['tomatometer']);
  });

  test('filters, sorts, and searches for the words as typed', async () => {
    const titles = async (o) => (await g.goldilocksReport({ db, ...o })).scores.map((s) => s.title);
    expect(await titles({ kind: 'game' })).toEqual(['Elden Ring']);
    expect((await titles({ sort: 'audience' }))[0]).toBe('Zero');
    expect((await titles({ sort: 'critics' }))[0]).toBe('Elden Ring');
    expect((await titles({ sort: 'worst' }))[0]).toBe('Zero');
    expect(await titles({ sort: 'agree' })).toEqual(['100% Show']);
    expect(await titles({ q: '100%' })).toEqual(['100% Show']);
    expect(await titles({ q: 'doomsday', kind: 'nonsense' })).toEqual(['Avengers: Doomsday']);
    const page = await g.goldilocksReport({ db, limit: '1', offset: '1' });
    expect([page.total, page.scores[0].title]).toEqual([4, '100% Show']);
  });

  test('any row about the same work finds the score', async () => {
    const tmdb = { collection_slug: 'screen', external_id: 'tmdb:1', data: { imdbId: 'tt100' } };
    expect((await g.goldilocksOf(tmdb, { db })).goldilocks).toBe(59.5);
    const game = { collection_slug: 'games', external_id: 'igdb:game:7', data: {} };
    expect((await g.goldilocksOf(game, { db })).goldilocks).toBe(95);
    expect(await g.goldilocksOf({ collection_slug: 'books', data: {} }, { db })).toBeNull();
  });

  test('a broken Wikidata answer keeps the last scores; a score that is gone goes', async () => {
    const broken = wikidata({ [g.METHODS.tomatometer]: [] });
    await expect(g.rollupScreen({ db, fetch: broken })).rejects.toThrow('keeping the last scores');
    expect((await g.goldilocksReport({ db })).total).toBe(4);
    const pad = Array.from({ length: g.MIN_ANSWER }, (_, i) => binding(`tt9${i}`, '50%'));
    await g.rollupScreen({ db, fetch: wikidata({ [g.METHODS.tomatometer]: pad }) });
    const left = (await g.goldilocksReport({ db })).scores.map((s) => s.title);
    // Their Tomatometers are gone and a Metascore does not stand in for one.
    expect(left).toEqual(['Elden Ring']);
    await g.rollupScreen({ db, fetch: wikidata() });
    expect((await g.goldilocksReport({ db })).total).toBe(4);
  });

  test('the page and the JSON', async () => {
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user', null);
      await withModules(decideModules({ plan: 'free', paid: false }), next);
    });
    registerGoldilocks(app, { report: (o) => g.goldilocksReport({ ...o, db }) });
    const html = await (await app.request('/goldilocks?kind=film&sort=audience')).text();
    expect(html).toContain('Avengers: Doomsday');
    expect(html).toContain('59');
    expect(html).toContain('/goldilocks?kind=tv&amp;sort=audience');
    const body = await (await app.request('/api/v1/goldilocks?q=elden')).json();
    expect(body.scores[0].goldilocks).toBe(95);
    expect(body.scores[0].page).toContain('/i/');
    expect(body.scores[0].id).toBe('igdb-7');
    expect(body.scores[0].badge).toEndWith('/goldilocks/badge/igdb-7.svg');
  });

  test('a public id is the key, and nothing else is one', () => {
    expect(g.publicId('imdb:tt100')).toBe('tt100');
    expect(g.publicId('igdb:7')).toBe('igdb-7');
    expect(g.keyOfPublicId('tt100')).toBe('imdb:tt100');
    expect(g.keyOfPublicId('igdb-7')).toBe('igdb:7');
    for (const bad of ['', '7', 'tt', 'igdb-', 'imdb:tt100', "tt1' or 1=1", undefined])
      expect(g.keyOfPublicId(bad)).toBeNull();
  });

  test('the badge, its link and the snippet on the page', async () => {
    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('user', null);
      await withModules(decideModules({ plan: 'free', paid: false }), next);
    });
    registerGoldilocks(app, {
      report: (o) => g.goldilocksReport({ ...o, db }),
      byId: (id) => g.goldilocksById(id, { db }),
    });

    const res = await app.request('/goldilocks/badge/tt200.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/svg+xml');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    // Five minutes: a score changes when its title's page is read, and the picture must follow.
    expect(res.headers.get('cache-control')).toContain('max-age=300');
    const svg = await res.text();
    expect(svg).toStartWith('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('>74.5%<');
    expect(svg).toContain('critics 75% · audience 74%');
    expect(svg).toContain('aria-label="Goldilocks Score 74.5%: critics 75%, audience 74%"');
    expect(svg).not.toContain('<script');

    const short = await (await app.request('/goldilocks/badge/igdb-7.svg?style=score')).text();
    expect(short).toContain('>95%<');
    expect(short).not.toContain('· audience');

    // No score is still an image, so the page it is on shows words and not a broken picture.
    for (const path of ['/goldilocks/badge/tt400.svg', '/goldilocks/badge/nonsense.svg']) {
      const none = await app.request(path);
      expect(none.status).toBe(404);
      expect(none.headers.get('content-type')).toContain('image/svg+xml');
      expect(await none.text()).toContain('no score');
    }

    const hop = await app.request('/goldilocks/tt100');
    expect(hop.status).toBe(302);
    expect(hop.headers.get('location')).toMatch(/^\/i\/\d+$/);
    expect((await app.request('/goldilocks/tt400')).status).toBe(404);

    const html = await (await app.request('/goldilocks?q=doomsday')).text();
    expect(html).toContain('Put this score on your site');
    // Our own page asks for the badge under an address that changes with the numbers,
    // so a browser holding the old picture fetches the new one; the address to paste stays plain.
    expect(html).toContain('<img src="/goldilocks/badge/tt100.svg?v=59.5-39-80"');
    // Every number names its source where a reader can see it, and a critic score its month.
    expect(html).toContain('Critics: Tomatometer, Jan 2026 · Audience: Popcornmeter');
    // On a row of its own across the table, so it wraps at full width on a phone.
    expect(html).toContain('<tr class="from"><td colspan="4" class="small muted">');
    expect(html).toContain(
      'title="Rotten Tomatoes Tomatometer, 300 reviews, as of Jan 1, 2026, via Wikidata"',
    );
    // A film lists no other critics: Rotten Tomatoes only.
    expect(html).not.toContain('Other critics:');
    const games = await (await app.request('/goldilocks?kind=game')).text();
    expect(games).toContain(
      'Other critics: OpenCritic 95/100 · Metascore 96/100 · CriticDB 93/100 · OpenCritic recommend 98%',
    );
    // A show still on its IMDb rating says the Rotten Tomatoes number is not in yet.
    const shows = await (await app.request('/goldilocks?kind=tv')).text();
    expect(shows).toContain('Audience: IMDb (Rotten Tomatoes audience score not read yet)');
    expect(html).toContain(
      `&lt;iframe src=&quot;${SITE}/goldilocks/embed&quot; title=&quot;Goldilocks Score&quot; width=&quot;340&quot; height=&quot;170&quot;`,
    );
    expect(html).toContain(
      `&lt;a href=&quot;${SITE}/goldilocks/tt100&quot;&gt;&lt;img src=&quot;${SITE}/goldilocks/badge/tt100.svg&quot; alt=&quot;Goldilocks Score: Avengers: Doomsday&quot; height=&quot;20&quot;&gt;&lt;/a&gt;`,
    );
    expect(html).toContain(
      `[![Goldilocks Score: Avengers: Doomsday](${SITE}/goldilocks/badge/tt100.svg)](${SITE}/goldilocks/tt100)`,
    );
  });

  test('the block on a title page lists every source', async () => {
    const { GoldilocksBlock } = await import('../views/goldilocks.jsx');
    const { render } = await import('../lib/http.js');
    const score = await g.goldilocksById('tt100', { db });
    const html = await render(<GoldilocksBlock score={score} />);
    expect(html).toContain(
      'Critics: 39%, Rotten Tomatoes Tomatometer, 300 reviews, as of Jan 1, 2026, via Wikidata. Used in the score.',
    );
    expect(html.match(/<li>Critics:/g)).toHaveLength(1);
    expect(html).toContain('Audience: 80%, Rotten Tomatoes Popcornmeter, via Wikidata.');
    // A Popcornmeter's count is a floor, and says so.
    const { sourceLine } = await import('../views/goldilocks.jsx');
    expect(
      sourceLine(
        {
          by: 'Rotten Tomatoes Popcornmeter',
          ratings: 25000,
          source: 'popcornmeter',
          via: 'Rotten Tomatoes',
        },
        'ratings',
      ),
    ).toBe('Rotten Tomatoes Popcornmeter, 25,000+ ratings, via Rotten Tomatoes');
    expect(html.match(/Used in the score/g)).toHaveLength(2);
  });

  test("Monday's list: last week's openings, reaching back only when the week is thin", async () => {
    expect(g.mondayOf(new Date('2026-12-30T15:00:00Z')).toISOString()).toBe(
      '2026-12-28T00:00:00.000Z',
    );
    expect(g.mondayOf(new Date('2026-12-28T00:00:00Z')).toISOString()).toBe(
      '2026-12-28T00:00:00.000Z',
    );
    const [{ id: collection }] = await db`select id from collections where slug = 'screen'`;
    const [{ id: source }] = await db`select id from sources where adapter = 'imdb-ratings'`;
    const opening = (ext, imdbId, at, type = 'theatrical') =>
      db`insert into items (collection_id, source_id, external_id, kind, title, published_at, data)
         values (${collection}, ${source}, ${ext}, 'release', 'x', ${at}::timestamptz,
                 ${JSON.stringify({ type, imdbId })}::text::jsonb)`;
    await opening('tmdb:release:1', 'tt100', '2026-12-25T00:00:00Z');
    await opening('tmdb:release:2', 'tt200', '2026-12-11T00:00:00Z');
    await opening('tmdb:digital:1', 'tt200', '2026-12-26T00:00:00Z', 'digital');
    await opening('tmdb:release:3', 'tt400', '2026-12-26T00:00:00Z'); // opened, never scored
    await opening('tmdb:release:4', 'tt100', '2026-12-28T00:00:00Z'); // this week: not yet

    const now = new Date('2026-12-29T12:00:00Z');
    const week = await g.goldilocksNew({ db, now, min: 1 });
    expect([week.from, week.to, week.weeks]).toEqual(['2026-12-21', '2026-12-28', 1]);
    expect(week.scores.map((s) => [s.id, s.opened])).toEqual([['tt100', '2026-12-25']]);

    const wider = await g.goldilocksNew({ db, now, min: 2 });
    expect([wider.from, wider.weeks]).toEqual(['2026-12-07', 3]);
    expect(wider.scores.map((s) => s.id).sort()).toEqual(['tt100', 'tt200']);

    const none = await g.goldilocksNew({ db, now: new Date('2025-01-01T00:00:00Z') });
    expect([none.weeks, none.scores]).toEqual([8, []]);
  });

  test('the widget and its JSON', async () => {
    const app = new Hono();
    let reads = 0;
    const now = new Date('2026-12-29T12:00:00Z');
    registerGoldilocks(app, {
      report: (o) => g.goldilocksReport({ ...o, db }),
      latest: () => {
        reads++;
        return g.goldilocksNew({ db, now, min: 2 });
      },
    });
    const res = await app.request('/goldilocks/embed?theme=dark');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-frame-options')).toBeNull();
    const html = await res.text();
    expect(html).toStartWith('<!doctype html><html lang="en" data-theme="dark">');
    expect(html).toContain('New in cinemas');
    expect(html).toContain(`href="${SITE}/goldilocks/tt100"`);
    expect(html).toContain('Avengers: Doomsday');
    expect(html).toContain(`action="${SITE}/goldilocks"`);
    expect(html).toContain('name="q"');
    expect(html).toContain('<base target="_blank"');
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html.match(/<li class="on"/g)).toHaveLength(1);

    const body = await (await app.request('/api/v1/goldilocks/new')).json();
    expect(body.weeks).toBe(3);
    expect(body.scores[0].badge).toContain('/goldilocks/badge/tt');
    expect(reads).toBe(1);

    // Nothing opened, or the read failed: still a search box, never an error page.
    for (const latest of [
      () => g.goldilocksNew({ db, now: new Date('2025-01-01T00:00:00Z') }),
      () => Promise.reject(new Error('down')),
    ]) {
      const bare = new Hono();
      registerGoldilocks(bare, { latest });
      const empty = await (await bare.request('/goldilocks/embed')).text();
      expect(empty).toContain('name="q"');
      expect(empty).not.toContain('<li');
    }
  });

  test('a title cannot write markup into its own snippet', async () => {
    const { badgeSnippet, badgeSvg } = await import('../lib/goldilocks-badge.js');
    const score = {
      ...(await g.goldilocksById('tt100', { db })),
      title: '"><script>x</script> [a](b)',
    };
    const snippet = badgeSnippet(score, { site: 'https://nichedb.test' });
    expect(snippet.html).not.toContain('<script>');
    expect(snippet.html).not.toContain('alt=""');
    expect(snippet.markdown).toContain('\\[a\\](b)');
    expect(badgeSvg(score)).not.toContain('<script');
  });

  test('a game IGDB has no critics for is led by OpenCritic; Wikidata down keeps what was read', async () => {
    const [{ c, s: src }] =
      await db`select collection_id as c, id as s from sources where adapter = 'igdb-catalog'`;
    const data = { userRating: 90, userRatingCount: 500, slug: 'no-critics' };
    await db`insert into items (collection_id, source_id, external_id, kind, title, data)
             values (${c}, ${src}, 'igdb:game:10', 'title', 'Only OpenCritic',
                     ${JSON.stringify(data)}::text::jsonb)`;
    expect(await g.rollupGames({ db, fetch: wikidata() })).toEqual({ games: 2 });
    const led = await g.goldilocksById('igdb-10', { db });
    expect(led.critic).toMatchObject({ source: 'opencritic-top', score: 81, via: 'Wikidata' });
    expect([led.goldilocks, led.critics.length]).toEqual([85.5, 1]);

    // Wikidata down: IGDB still scores its games, and nothing read before is lost or swept.
    const said = [];
    let asked = 0;
    const down = async () => {
      asked++;
      throw new Error('offline');
    };
    const pass = await g.rollupGames({ db, fetch: down, log: (m) => said.push(m), waits: [1] });
    expect(pass).toEqual({ games: 1 });
    // Asked again once before giving up on the first critic; the rest are not tried.
    expect(asked).toBe(2);

    // A dropped connection is asked again, and the answer that follows is used.
    let dropped = false;
    const flaky = async (url) => {
      if (!dropped) {
        dropped = true;
        throw new Error('ECONNRESET');
      }
      return wikidata()(url);
    };
    expect((await g.fetchScores(g.METHODS.popcornmeter, { fetch: flaky, waits: [1] })).size).toBe(
      1,
    );
    expect(said.join()).toContain('IGDB only this pass');
    expect((await g.goldilocksById('igdb-7', { db })).critics).toHaveLength(5);
    expect(await g.goldilocksById('igdb-10', { db })).not.toBeNull();

    // Back up, and the score OpenCritic no longer has is gone.
    await g.rollupGames({ db, fetch: wikidata({ [g.METHODS['opencritic-top']]: [] }) });
    expect(await g.goldilocksById('igdb-10', { db })).toBeNull();
    expect((await g.goldilocksById('igdb-7', { db })).critics.map((x) => x.source)).toEqual([
      'igdb-critics',
      'metascore',
      'criticdb',
      'opencritic-recommend',
    ]);
  });
});
