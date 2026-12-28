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

const binding = (imdb, score, { n, t = '2026-01-01T00:00:00Z', rank = 'NormalRank' } = {}) => ({
  imdb: { value: imdb },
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
    expect(g.percentOf('91')).toBeNull();
    expect(g.percentOf('A+')).toBeNull();
    expect(g.percentOf('5/0')).toBeNull();
    expect(g.percentOf('120%')).toBeNull();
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
  });
});

/** A Wikidata that answers each method's query, padded past MIN_ANSWER. */
const wikidata = (extra = {}) => {
  const pad = Array.from({ length: g.MIN_ANSWER }, (_, i) => binding(`tt9${i}`, '50%'));
  const answers = {
    [g.METHODS.tomatometer]: [
      ...pad,
      binding('tt100', '39%', { n: 300 }),
      binding('tt300', '0%', { n: 40 }),
      binding('tt400', '90%'),
    ],
    [g.METHODS.metascore]: [...pad, binding('tt100', '38/100'), binding('tt200', '75/100')],
    [g.METHODS.popcornmeter]: [binding('tt100', '80%')],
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
    await item(igdb, 'igdb:game:7', 'Elden Ring', { ...rated, userRatingCount: 2395 });
    await item(igdb, 'igdb:game:8', 'Unloved', { ...rated, userRatingCount: 2 });
    await item(igdb, 'igdb:game:9', 'No Critics', { userRating: 90, userRatingCount: 500 });
  });

  test('pairs what has both halves, and leaves out what has one', async () => {
    expect(await g.rollupGoldilocks({ db, fetch: wikidata() })).toEqual({ games: 1, screen: 3 });
    const r = await g.goldilocksReport({ db });
    expect(r.scores.map((s) => [s.title, s.kind, s.goldilocks])).toEqual([
      ['Elden Ring', 'game', 95],
      ['100% Show', 'tv', 74.5],
      ['Avengers: Doomsday', 'film', 59.5],
      ['Zero', 'film', 30],
    ]);
    const doomsday = r.scores[2];
    expect(doomsday.critic).toEqual({ score: 39, by: g.LABELS.tomatometer, reviews: 300 });
    expect(doomsday.audience.by).toBe(g.LABELS.popcornmeter);
    expect(doomsday.gap).toBe(41);
    expect(r.scores[1].critic.by).toBe(g.LABELS.metascore);
    expect(r.scores[1].audience.by).toBe(g.LABELS.imdb);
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
    expect(left).toEqual(['Elden Ring', '100% Show', 'Avengers: Doomsday']);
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
    expect(res.headers.get('cache-control')).toContain('max-age=3600');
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
});
