import { beforeAll, describe, expect, test } from 'bun:test';
import { migratedPglite, pgliteSql } from './helpers/pglite.js';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';

const {
  isEnglishTitle,
  rankCollections,
  rankTerms,
  rollupTrendDay,
  rollupTrendDays,
  tallyTerms,
  titleTerms,
  trendingReport,
} = await import('../packages/db/src/trends.js');

/* Ported from rssamplifier.com packages/db/test/trends.test.js, feeds -> sources. */
describe('terms', () => {
  test('a title gives its subjects and leaves out the filler', () => {
    const terms = titleTerms("Joshua Wong's sentence is the longest yet");
    expect(terms.has('joshua wong')).toBe(true);
    expect(terms.has('sentence')).toBe(true);
    expect(terms.has('the')).toBe(false);
    expect(terms.has('longest yet')).toBe(false);
  });

  test('titles in another language are left out, names with no "the" are kept', () => {
    expect(isEnglishTitle('Kasus penyadapan dan dukungan Prabowo')).toBe(false);
    expect(isEnglishTitle('Die Erfindung der Zeit')).toBe(false);
    expect(isEnglishTitle('Democrats sweep the House in a blue wave')).toBe(true);
    expect(isEnglishTitle('Elden Ring Nightreign')).toBe(true);
    expect(isEnglishTitle('')).toBe(false);
  });

  test('a firehose is one voice', () => {
    const rows = [
      ...Array.from({ length: 500 }, () => ({
        source_id: 1,
        title: 'Release of the widget',
      })),
      { source_id: 2, title: 'Thoughts on the widget' },
    ];
    const { sources, terms, items } = tallyTerms(rows);
    expect(items).toBe(501);
    expect(sources).toBe(2);
    expect(terms.get('widget')).toBe(2);
  });
});

const rank = (current, prior, sources = [1000, 1000]) =>
  rankTerms({
    current: new Map(current),
    prior: new Map(prior),
    currentSources: sources[0],
    priorSources: sources[1],
  });

describe('rankTerms', () => {
  test('a rising subject ranks and a steady one does not', () => {
    const out = rank(
      [
        ['midterm results', 60],
        ['music', 400],
      ],
      [
        ['midterm results', 2],
        ['music', 390],
      ],
    );
    expect(out.map((t) => t.topic)).toEqual(['midterm results']);
    expect(out[0].count).toBe(60);
    expect(out[0].prior_count).toBe(2);
  });

  test('one subject appears once, under its name', () => {
    const out = rank(
      [
        ['joshua wong', 60],
        ['wong', 70],
        ['activist joshua', 40],
        ['wong sentenced', 30],
      ],
      [],
    );
    expect(out.map((t) => t.topic)).toEqual(['joshua wong']);
  });

  test('the rate is compared, so more sources running does not make everything trend', () => {
    expect(rank([['cats', 200]], [['cats', 100]], [2000, 1000])).toEqual([]);
  });

  test('too few sources is noise, and an empty window ranks nothing', () => {
    expect(rank([['rare thing', 5]], [])).toEqual([]);
    expect(rank([['subject', 50]], [], [0, 1000])).toEqual([]);
  });
});

describe('rankCollections', () => {
  test('growth first, shrinking and flat collections left out', () => {
    const out = rankCollections({
      current: new Map([
        ['games', 500],
        ['law', 90],
        ['books', 10],
        ['flat', 7],
      ]),
      prior: new Map([
        ['games', 100],
        ['law', 10],
        ['books', 40],
        ['flat', 7],
      ]),
    });
    expect(out).toEqual([
      { slug: 'games', items: 500, prior_items: 100, change: 400 },
      { slug: 'law', items: 90, prior_items: 10, change: 80 },
    ]);
  });
});

/* ------------------------------------------------------- against Postgres -- */

describe('rollup and report on PGlite', () => {
  let pg;
  let db;
  const DAY = 86_400_000;
  const NOW = Date.parse('2026-12-15T06:00:00Z');
  const day = (n) => new Date(NOW - n * DAY).toISOString().slice(0, 10);

  beforeAll(async () => {
    pg = await migratedPglite();
    db = pgliteSql(pg);
    const one = async (text, values = []) => (await pg.query(text, values)).rows[0];
    const games = (
      await one("insert into collections(slug,name) values ('games','Games') returning id")
    ).id;
    const news = (
      await one("insert into collections(slug,name) values ('news','News') returning id")
    ).id;
    const hidden = (
      await one(
        "insert into collections(slug,name,public) values ('hidden','Hidden',false) returning id",
      )
    ).id;
    const sources = [];
    for (let i = 0; i < 8; i++)
      sources.push(
        (
          await one(
            "insert into sources(collection_id,adapter,slug,name) values ($1,'rss',$2,$2) returning id",
            [i < 4 ? games : news, `s${i}`],
          )
        ).id,
      );
    const hiddenSource = (
      await one(
        "insert into sources(collection_id,adapter,slug,name) values ($1,'rss','sh','sh') returning id",
        [hidden],
      )
    ).id;
    let n = 0;
    // Ids are a multiple of the sample modulus (4), so every row is sampled.
    const add = async (src, col, title, seenDay, publishedDay = seenDay) => {
      n += 4;
      await pg.query(
        `insert into items (id, collection_id, source_id, external_id, title, published_at, first_seen_at)
         values ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`,
        [n, col, src, `e${n}`, title, `${publishedDay}T12:00:00Z`, `${seenDay}T12:00:00Z`],
      );
    };
    // The older week: a steady subject in every source, daily.
    for (let d = 14; d >= 8; d--)
      for (let s = 0; s < 8; s++)
        await add(sources[s], s < 4 ? games : news, 'Weekly patch notes roundup', day(d));
    // The latest week: the steady subject, plus a new one in every source, daily.
    for (let d = 7; d >= 1; d--) {
      for (let s = 0; s < 8; s++) {
        await add(sources[s], s < 4 ? games : news, 'Weekly patch notes roundup', day(d));
        await add(sources[s], s < 4 ? games : news, 'Hollow Knight Silksong delayed again', day(d));
      }
      // A catalogue backfill: old items first seen today never count as terms.
      for (let k = 0; k < 5; k++)
        await add(sources[k % 4], games, 'Ancient Backfill Title', day(d), day(d + 400));
      // A private collection never counts at all.
      for (let k = 0; k < 3; k++) await add(hiddenSource, hidden, 'Secret Silksong Leak', day(d));
    }
  });

  test('a day rolls up per source, without backfill or private collections', async () => {
    const r = await rollupTrendDay(day(1), { db });
    expect(r.sources).toBe(8);
    const rows = await db`select term, sources from trend_terms where day = ${day(1)}::date`;
    const terms = new Map(rows.map((x) => [x.term, Number(x.sources)]));
    expect(terms.get('silksong')).toBe(8);
    expect(terms.get('hollow knight')).toBe(8);
    expect(terms.has('ancient backfill')).toBe(false);
    expect(terms.has('secret silksong')).toBe(false);
    const cols = await db`
      select c.slug, t.items from trend_collections t join collections c on c.id = t.collection_id
       where t.day = ${day(1)}::date order by c.slug`;
    // games: 4 sources x 2 titles + 5 backfilled; news: 4 x 2; hidden left out.
    expect(cols.map((c) => [c.slug, Number(c.items)])).toEqual([
      ['games', 13],
      ['news', 8],
    ]);
  });

  test('the rollup fills missing days once, and is idempotent', async () => {
    const first = await rollupTrendDays({ now: NOW, days: 15, db });
    expect(first.length).toBe(14); // day(1) was already rolled
    const again = await rollupTrendDays({ now: NOW, days: 15, db });
    expect(again).toEqual([]);
  });

  test('the report keeps the contract, clamps, and ranks what rose', async () => {
    const r = await trendingReport({ window: '99', limit: '0', db });
    expect(Object.keys(r)).toEqual([
      'source',
      'window_days',
      'generated_at',
      'documents',
      'topics',
      'collections',
    ]);
    expect(r.source).toBe('nichedb');
    expect(r.window_days).toBe(14);
    expect(typeof r.generated_at).toBe('string');

    const week = await trendingReport({ window: 7, limit: 10, db });
    expect(week.window_days).toBe(7);
    expect(week.documents).toBe(56);
    const topics = week.topics.map((t) => t.topic);
    expect(topics).toContain('hollow knight');
    expect(topics.some((t) => t.includes('patch'))).toBe(false);
    for (const t of week.topics)
      expect(Object.keys(t)).toEqual(['topic', 'count', 'prior_count', 'score']);
    expect(week.collections[0]).toEqual({
      slug: 'games',
      items: 91,
      prior_items: 28,
      change: 63,
    });
    expect(week.collections.map((c) => c.slug)).not.toContain('hidden');
  });
});
