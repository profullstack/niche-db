import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import * as agenticjobs from '../packages/adapters/src/agenticjobs.js';
import * as aiornot from '../packages/adapters/src/aiornot.js';
import * as builtindie from '../packages/adapters/src/builtindie.js';
import * as c0upons from '../packages/adapters/src/c0upons.js';
import * as ch4nnels from '../packages/adapters/src/ch4nnels.js';
import { ADAPTERS, adapterByName } from '../packages/adapters/src/index.js';
import * as marketplace from '../packages/adapters/src/marketplacefeeds.js';
import * as p0dcasters from '../packages/adapters/src/p0dcasters.js';
import * as saasrow from '../packages/adapters/src/saasrow.js';
import * as searchpeptides from '../packages/adapters/src/searchpeptides.js';
import * as submitfleet from '../packages/adapters/src/submitfleet.js';
import * as tsbb from '../packages/adapters/src/tsbb.js';
import * as weedforcrypto from '../packages/adapters/src/weedforcrypto.js';
import { normaliseItem } from '../packages/core/src/adapter.js';

// The seed reaches the config module, which asserts its env at import rather
// than on first use. Nothing here connects; the value only has to exist.
process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';
const { COLLECTIONS, DEFAULT_FEEDS } = await import('../packages/core/src/seed.js');

/** A small sample of each live response, saved 2026-09-12. */
const fixture = (name) =>
  readFile(new URL(`../packages/adapters/test/fixtures/${name}`, import.meta.url), 'utf8');

/**
 * A pull context whose http answers from a table of URL prefix -> body, and
 * records what was asked for. A URL nothing matches is a 404, which is what
 * the real client throws on. The config is the adapter's own defaults under
 * whatever the test passes, which is exactly how the core builds it.
 */
function ctx(name, routes, over = {}) {
  const seen = [];
  const answer = async (url) => {
    seen.push(url);
    const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new Error(`404 from ${url}`);
    return hit[1];
  };
  return {
    seen,
    ctx: {
      cursor: {},
      env: {},
      log: () => {},
      budget: 0,
      deadline: Date.now() + 60_000,
      http: {
        json: async (url) => JSON.parse(await answer(url)),
        text: answer,
      },
      ...over,
      config: { ...adapterByName(name).defaults, ...(over.config ?? {}) },
    },
  };
}

const HOUSE = {
  p0dcasters: { collection: 'podcasts', kinds: ['show'], source: 'p0dcasters-shows' },
  saasrow: { collection: 'saas', kinds: ['product'], source: 'saasrow-products' },
  d0rz: { collection: 'marketplace', kinds: ['ask', 'offer'], source: 'd0rz-marketplace' },
  bl0ggers: { collection: 'marketplace', kinds: ['ask', 'offer'], source: 'bl0ggers-marketplace' },
  aiornot: { collection: 'ai-media', kinds: ['submission'], source: 'aiornot-media' },
  agenticjobs: { collection: 'jobs', kinds: ['job'], source: 'agenticjobs-postings' },
  tsbb: { collection: 'forums', kinds: ['post'], source: 'tsbb-topics' },
  c0upons: { collection: 'coupons', kinds: ['coupon'], source: 'c0upons-coupons' },
  ch4nnels: { collection: 'seedboxes', kinds: ['provider', 'plan'], source: 'ch4nnels-seedboxes' },
  searchpeptides: {
    collection: 'peptides',
    kinds: ['vendor', 'listing'],
    source: 'searchpeptides-register',
  },
  weedforcrypto: {
    collection: 'weed',
    kinds: ['dispensary'],
    source: 'weedforcrypto-dispensaries',
  },
  builtindie: { collection: 'launches', kinds: ['launch'], source: 'builtindie-launches' },
  submitfleet: {
    collection: 'directories',
    kinds: ['directory', 'launch-site'],
    source: 'submitfleet-directories',
  },
};

describe('registration', () => {
  for (const [name, want] of Object.entries(HOUSE)) {
    test(`${name} is registered against ${want.collection} with a keyless default source`, () => {
      const a = adapterByName(name);
      expect(a).toBeTruthy();
      expect(a.collection).toBe(want.collection);
      expect(a.kinds).toEqual(want.kinds);
      expect(a.needsEnv ?? []).toEqual([]);
      expect(a.defaultSources.map((s) => s.slug)).toEqual([want.source]);
      // The default config only names fields the adapter declares, or the
      // add-source page cannot show what the seed wrote.
      for (const k of Object.keys(a.defaultSources[0].config ?? {})) {
        expect(a.configFields.map((f) => f.key)).toContain(k);
      }
    });
  }

  test('the five house collections exist and every seeded feed names one that does', () => {
    for (const slug of [
      'saas',
      'marketplace',
      'ai-media',
      'forums',
      'coupons',
      'seedboxes',
      'peptides',
      'weed',
      'launches',
      'directories',
    ]) {
      expect(COLLECTIONS.some((c) => c.slug === slug)).toBe(true);
    }
    const collections = new Set(COLLECTIONS.map((c) => c.slug));
    const sources = new Set(ADAPTERS.flatMap((a) => (a.defaultSources ?? []).map((s) => s.slug)));
    for (const f of DEFAULT_FEEDS) {
      expect(collections.has(f.collection)).toBe(true);
      for (const s of f.query.sources ?? []) expect(sources.has(s)).toBe(true);
    }
  });

  /*
   * Source and feed slugs are unique across the whole database, not per
   * collection, so a slug shared with any other adapter would silently never
   * be created. Every house slug is prefixed with its site for that reason.
   */
  test('house slugs are site-prefixed and claimed once', () => {
    const slugs = ADAPTERS.flatMap((a) => (a.defaultSources ?? []).map((s) => s.slug));
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const [name, want] of Object.entries(HOUSE))
      expect(want.source.startsWith(name)).toBe(true);
    const feeds = DEFAULT_FEEDS.map((f) => f.slug);
    expect(new Set(feeds).size).toBe(feeds.length);
  });
});

describe('p0dcasters', () => {
  test('reads every outline of the OPML, decoding entities and dropping repeats', async () => {
    const outlines = p0dcasters.parseOpml(await fixture('p0dcasters.opml'));
    expect(outlines.length).toBe(7);
    expect(outlines[4].title).toBe('" Reluctant Radio syndicated radio show');
    expect(outlines[3].title).toBe('Die 5-Finger-Formel: 5F = besser leben');

    const { ctx: c } = ctx('p0dcasters', {
      'https://p0dcasters.com/opml': await fixture('p0dcasters.opml'),
    });
    const out = await adapterByName('p0dcasters').pull(c);
    // Seven outlines, one of them the first feed listed twice.
    expect(out.items.length).toBe(6);
    const it = out.items[0];
    expect(it.kind).toBe('show');
    expect(it.externalId).toBe('http://shademountain.org/recordings/feed/');
    expect(it.url).toBe('http://shademountain.org');
    expect(it.data.feedUrl).toBe('http://shademountain.org/recordings/feed/');
    expect(it.tags).toEqual(['podcast', 'self-hosted', 'p0dcasters']);
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a show with no site lands on its feed rather than nowhere', async () => {
    const outlines = p0dcasters.parseOpml(await fixture('p0dcasters.opml'));
    const bare = outlines.find((o) => !o.htmlUrl);
    expect(bare).toBeTruthy();
    const it = p0dcasters.toItem(bare);
    expect(it.url).toBe(bare.xmlUrl);
    expect(it.data.siteUrl).toBeNull();
    expect(p0dcasters.toItem({ text: 'folder' })).toBeNull();
  });
});

describe('submitfleet', () => {
  const row = {
    id: 'dst_1',
    name: 'Tool &amp; Pile',
    domain: 'toolpile.example',
    url: 'https://toolpile.example/',
    submit_url: 'https://toolpile.example/submit',
    kind: 'launch-site',
    description: 'A pile of tools.',
    categories: ['ai', 'saas'],
    price: 'free',
    price_note: 'Free with a badge',
    badge: 'required',
    automatic: 'confirmed',
    form: null,
    first_seen_at: '2026-12-30T00:00:00.000Z',
    checked_at: null,
    updated_at: '2026-12-30T01:00:00.000Z',
  };
  const BASE = 'https://submitfleet.pwa.pit.world/api/v1/directories?limit=500';

  test('a directory carries its price, badge and automation as tags and its submit page as data', () => {
    const it = submitfleet.toItem(row);
    expect(it.title).toBe('Tool & Pile');
    expect(it.kind).toBe('launch-site');
    expect(it.tags).toEqual([
      'submitfleet',
      'price:free',
      'badge:required',
      'automatic',
      'ai',
      'saas',
    ]);
    expect(it.data.submitUrl).toBe('https://toolpile.example/submit');
    const bare = submitfleet.toItem({
      ...row,
      price: 'unknown',
      badge: 'none',
      automatic: 'likely',
      categories: null,
    });
    expect(bare.tags).toEqual(['submitfleet']);
    expect(submitfleet.toItem({ ...row, url: 'javascript:alert(1)' })).toBeNull();
    expect(submitfleet.toItem({ id: 'x' })).toBeNull();
  });

  test('walks everything once, picks a cut walk up again, then asks only for changes', async () => {
    const pull = adapterByName('submitfleet').pull;
    const at = (query, doc) => ctx('submitfleet', { [`${BASE}${query}`]: JSON.stringify(doc) }).ctx;
    const cut = await pull({
      ...at('', { directories: [row], next: 'dst_1' }),
      config: { pages: 1 },
      cursor: null,
    });
    expect(cut.items.map((i) => i.externalId)).toEqual(['dst_1']);
    expect(cut.cursor.after).toBe('dst_1');
    const rest = await pull({
      ...at('&after=dst_1', { directories: [{ ...row, id: 'dst_2' }], next: null }),
      config: {},
      cursor: cut.cursor,
    });
    expect(rest.items.map((i) => i.externalId)).toEqual(['dst_2']);
    const started = cut.cursor.started;
    expect(rest.cursor).toEqual({ since: started, full: started });
    const none = { directories: [], next: null };
    const later = await pull({
      ...at(`&since=${encodeURIComponent(started)}`, none),
      config: {},
      cursor: rest.cursor,
    });
    expect(later.cursor.full).toBe(started);
    // A day on, everything is read again, with no `since` in the address.
    const old = { since: started, full: '2020-01-01T00:00:00.000Z' };
    const { ctx: c, seen } = ctx('submitfleet', { [BASE]: JSON.stringify(none) });
    const again = await pull({ ...c, config: {}, cursor: old });
    expect(String(seen[0]?.url ?? seen[0])).toBe(BASE);
    expect(again.cursor.full).toBe(again.cursor.since);
  });
});

describe('saasrow', () => {
  test('a product carries its category, pricing and tags as tags and its votes as data', async () => {
    const { data } = JSON.parse(await fixture('saasrow-products.json'));
    const it = saasrow.toItem(data[0]);
    expect(it.kind).toBe('product');
    expect(it.externalId).toBe('fe9f761d-01c2-4f50-9a54-f6f146123c22');
    expect(it.title).toBe('nixamp');
    expect(it.url).toBe('https://www.saasrow.com/software/fe9f761d-01c2-4f50-9a54-f6f146123c22');
    expect(it.data.website).toBe('https://nixamp.com');
    expect(it.tags).toEqual([
      'saasrow',
      'music',
      'pricing:free',
      'music',
      'player',
      'terminal',
      'streaming',
      'x402',
    ]);
    expect(normaliseItem(it).tags).toEqual([
      'saasrow',
      'music',
      'pricing:free',
      'player',
      'terminal',
      'streaming',
      'x402',
    ]);
    expect(it.data.category).toBe('Music');
    expect(it.imageUrl).toContain('software-images');
    expect(saasrow.toItem({ id: 'x' })).toBeNull();
  });

  test('walks offset pages until the directory says there is no next', async () => {
    const page = await fixture('saasrow-products.json');
    const empty = JSON.stringify({
      data: [],
      pagination: { total: 467, limit: 100, offset: 100, next: null },
    });
    const { ctx: c, seen } = ctx('saasrow', {
      'https://saasrow.pwa.pit.world/api/v1/products?sort=recent&limit=100&offset=0': page,
      'https://saasrow.pwa.pit.world/api/v1/products?sort=recent&limit=100&offset=100': empty,
    });
    const out = await adapterByName('saasrow').pull(c);
    expect(out.items.length).toBe(3);
    expect(seen.length).toBe(2);
    expect(seen[1]).toContain('offset=100');
  });

  test('never asks for more pages than configured', async () => {
    const page = await fixture('saasrow-products.json');
    const { ctx: c, seen } = ctx(
      'saasrow',
      { 'https://saasrow.pwa.pit.world/api/v1/products': page },
      {
        config: { pages: 1 },
      },
    );
    await adapterByName('saasrow').pull(c);
    expect(seen.length).toBe(1);
  });
});

describe('marketplaces (d0rz, bl0ggers)', () => {
  test('lifts the budget, rate, city and tags back out of the description', () => {
    const { body, fields } = marketplace.splitDescription(
      'Walk my dog.\n\nSecond paragraph.\n\nBudget: $1,500\n\nCity: Dallas, TX\n\nTags: dogs, walking',
    );
    expect(body).toBe('Walk my dog.\n\nSecond paragraph.');
    expect(fields).toEqual({ budget: '$1,500', city: 'Dallas, TX', tags: 'dogs, walking' });
  });

  test('an ask carries its category, city and budget; an offer its rate', async () => {
    const [ask] = marketplace.parseFeed(await fixture('d0rz-asks.xml'), {
      site: 'd0rz',
      kind: 'ask',
    });
    expect(ask.kind).toBe('ask');
    expect(ask.externalId).toBe('https://d0rz.com/asks/fd04f468-9950-47ce-ab1a-379df7efd268');
    expect(ask.title).toBe('Need a website usability tester for a local delivery app');
    expect(ask.summary).toContain('Dallas-Fort Worth');
    expect(ask.summary).not.toContain('Budget:');
    expect(ask.tags).toEqual(['d0rz', 'ask', 'other', 'city:dallas-tx']);
    expect(ask.data).toMatchObject({
      category: 'other',
      city: 'Dallas, TX',
      budget: 15,
      rate: null,
    });

    const offers = marketplace.parseFeed(await fixture('d0rz-offers.xml'), {
      site: 'd0rz',
      kind: 'offer',
    });
    expect(offers[0].kind).toBe('offer');
    expect(offers[0].title).toBe('Anything around Springfield,OH');
    expect(offers[0].summary).toContain('Uber & Lyft');
    // A post with no rate line is a post with no rate, not a zero.
    expect(offers[0].data.rate).toBeNull();
    expect(offers[1].data).toMatchObject({ budget: null, rate: 20, city: 'Dallas, TX' });
  });

  test('d0rz reads both boards and files each under its own kind', async () => {
    const { ctx: c, seen } = ctx('d0rz', {
      'https://d0rz.com/asks/rss.xml': await fixture('d0rz-asks.xml'),
      'https://d0rz.com/offers/rss.xml': await fixture('d0rz-offers.xml'),
    });
    const out = await adapterByName('d0rz').pull(c);
    expect(seen).toEqual(['https://d0rz.com/asks/rss.xml', 'https://d0rz.com/offers/rss.xml']);
    expect(out.items.map((i) => i.kind)).toEqual(['ask', 'ask', 'ask', 'offer', 'offer']);
    for (const it of out.items) expect(normaliseItem(it).publishedAt).toBeTruthy();
  });

  test('bl0ggers shares the parser, reads its own host, and an empty feed is not a failure', async () => {
    const lines = [];
    const { ctx: c, seen } = ctx(
      'bl0ggers',
      {
        'https://bl0ggers.com/asks/rss.xml': await fixture('bl0ggers-asks.xml'),
        'https://bl0ggers.com/offers/rss.xml': await fixture('bl0ggers-asks.xml'),
      },
      { log: (m) => lines.push(m) },
    );
    const out = await adapterByName('bl0ggers').pull(c);
    expect(seen.every((u) => u.startsWith('https://bl0ggers.com/'))).toBe(true);
    expect(out.items).toEqual([]);
    expect(lines.some((l) => l.includes('failed'))).toBe(false);
  });

  test('one side can be turned off, and a failed side does not lose the other', async () => {
    const { ctx: c, seen } = ctx(
      'd0rz',
      { 'https://d0rz.com/asks/rss.xml': await fixture('d0rz-asks.xml') },
      { config: { sides: 'offers, asks' } },
    );
    const out = await adapterByName('d0rz').pull(c);
    expect(seen.length).toBe(2);
    expect(out.items.length).toBe(3);
  });
});

describe('aiornot', () => {
  test('a submission carries its media, categories and the feed it came from', async () => {
    const [it] = aiornot.parseFeed(await fixture('aiornot-latest.xml'), 'latest');
    expect(it.kind).toBe('submission');
    expect(it.externalId).toBe('media:med_792571a62a1945a79e9bb2e9463b6112');
    expect(it.url).toBe('https://aiornot.pwa.pit.world/m/ai-or-not-animal-mtu2lpg8');
    expect(it.imageUrl).toContain('/media/pool/');
    expect(it.summary).toBe('Guess: AI or Not AI. No guesses yet — be the first.');
    expect(it.tags).toEqual(['aiornot', 'latest', 'animal', 'photorealistic', 'image']);
    expect(it.data).toMatchObject({ mediaType: 'image', feeds: ['latest'] });
  });

  test('a submission on two feeds is stored once and tagged with both', async () => {
    const latest = await fixture('aiornot-latest.xml');
    const { ctx: c } = ctx('aiornot', {
      'https://aiornot.pwa.pit.world/rss.xml': latest,
      'https://aiornot.pwa.pit.world/rss/featured.xml': await fixture('aiornot-featured.xml'),
      // The same document again, as if everything new were also trending.
      'https://aiornot.pwa.pit.world/rss/trending.xml': latest,
    });
    const out = await adapterByName('aiornot').pull(c);
    expect(out.items.length).toBe(6);
    const animal = out.items.find((i) => i.url.endsWith('ai-or-not-animal-mtu2lpg8'));
    expect(animal.tags).toContain('latest');
    expect(animal.tags).toContain('trending');
    expect(animal.tags).not.toContain('featured');
    expect(animal.data.feeds).toEqual(['latest', 'trending']);
    // The dedupe key the collection uses is the canonical URL, so the same
    // submission from two feeds is one key.
    const keys = out.items.map((i) => normaliseItem(i).dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('reads latest first whatever order the config lists', async () => {
    const { ctx: c, seen } = ctx(
      'aiornot',
      {
        'https://aiornot.pwa.pit.world/rss.xml': await fixture('aiornot-latest.xml'),
        'https://aiornot.pwa.pit.world/rss/trending.xml': await fixture('aiornot-trending.xml'),
      },
      { config: { feeds: ['trending', 'latest'] } },
    );
    await adapterByName('aiornot').pull(c);
    expect(seen).toEqual([
      'https://aiornot.pwa.pit.world/rss.xml',
      'https://aiornot.pwa.pit.world/rss/trending.xml',
    ]);
  });
});

describe('agenticjobs', () => {
  test('a posting names its company in the title and carries pay as written', async () => {
    const { items } = JSON.parse(await fixture('agenticjobs-jobs.json'));
    const it = agenticjobs.toItem(items[0]);
    expect(it.kind).toBe('job');
    expect(it.externalId).toBe('3b0d293e-e2af-4609-af4d-1c4762a48a1e');
    expect(it.title).toBe('promote us to your other communities — Profullstack, Inc.');
    expect(it.url).toBe(
      'https://agenticjobs.pwa.pit.world/jobs/promote-us-to-your-other-communities',
    );
    expect(it.publishedAt.toISOString()).toBe('2026-09-11T11:33:18.752Z');
    expect(it.tags).toEqual([
      'agenticjobs',
      'temporary',
      'remote',
      'intern',
      'agents:welcome',
      'company:profullstack-inc',
      'ai',
      'promo',
      'ai',
    ]);
    expect(it.data).toMatchObject({
      company: 'Profullstack, Inc.',
      remote: true,
      location: 'Remote',
      agentPolicy: 'welcome',
      applyVia: 'board',
    });
    expect(it.data.pay.lines[0].unit).toContain('share');
    expect(agenticjobs.toItem({ ...items[0], status: 'draft' })).toBeNull();
  });

  test('walks offset pages and stops at the total', async () => {
    const page = await fixture('agenticjobs-jobs.json');
    const { ctx: c, seen } = ctx('agenticjobs', {
      'https://agenticjobs.pwa.pit.world/api/v1/jobs': page,
    });
    const out = await adapterByName('agenticjobs').pull(c);
    expect(out.items.length).toBe(2);
    // Two postings of a total of two: the first page is also the last.
    expect(seen.length).toBe(1);
    expect(seen[0]).toContain('sort=recent&limit=100&offset=0');
  });
});

describe('tsbb', () => {
  test('reads only real forums with topics in them', async () => {
    const forums = tsbb.readableForums(JSON.parse(await fixture('tsbb-forums.json')));
    expect(forums.map((f) => f.slug)).toEqual([
      'announcements',
      'general',
      'app-showcase',
      'agentic-ai',
    ]);
    expect(forums[0].name).toBe('Announcements');
  });

  test('a topic carries its forum, author and opening post', async () => {
    const [it] = tsbb.parseFeed(await fixture('tsbb-feed-general.xml'), {
      slug: 'general',
      name: 'General discussion',
    });
    expect(it.kind).toBe('post');
    expect(it.externalId).toBe('https://tsbb.pwa.pit.world/t/this-is-neat-1');
    expect(it.title).toBe('This is neat');
    expect(it.summary).toBe('a new bulletin system in 2 hours.');
    expect(it.tags).toEqual(['tsbb', 'forum:general', 'by:anthony']);
    expect(it.data).toMatchObject({
      forum: 'general',
      forumName: 'General discussion',
      author: 'anthony',
    });
  });

  test('pulls the forum list, then each readable forum feed, and survives a missing one', async () => {
    const lines = [];
    const { ctx: c, seen } = ctx(
      'tsbb',
      {
        'https://tsbb.pwa.pit.world/api/v1/forums': await fixture('tsbb-forums.json'),
        'https://tsbb.pwa.pit.world/f/announcements/feed.xml': await fixture(
          'tsbb-feed-announcements.xml',
        ),
        'https://tsbb.pwa.pit.world/f/general/feed.xml': await fixture('tsbb-feed-general.xml'),
      },
      { log: (m) => lines.push(m) },
    );
    const out = await adapterByName('tsbb').pull(c);
    expect(seen[0]).toBe('https://tsbb.pwa.pit.world/api/v1/forums');
    expect(seen.length).toBe(5);
    expect(out.items.length).toBe(4);
    expect(out.items.filter((i) => i.tags.includes('forum:announcements')).length).toBe(3);
    expect(lines.some((l) => l.includes('app-showcase') && l.includes('agentic-ai'))).toBe(true);
  });

  test('a configured forum list narrows the walk', async () => {
    const { ctx: c, seen } = ctx(
      'tsbb',
      {
        'https://tsbb.pwa.pit.world/api/v1/forums': await fixture('tsbb-forums.json'),
        'https://tsbb.pwa.pit.world/f/general/feed.xml': await fixture('tsbb-feed-general.xml'),
      },
      { config: { forums: 'general' } },
    );
    const out = await adapterByName('tsbb').pull(c);
    expect(seen.length).toBe(2);
    expect(out.items.length).toBe(1);
  });
});

describe('c0upons', () => {
  test('a submitted coupon carries its store, code and discount, and links to its page', async () => {
    const rows = JSON.parse(await fixture('c0upons-coupons.json'));
    const it = c0upons.toItem(rows[0]);
    expect(it.kind).toBe('coupon');
    expect(it.externalId).toBe('647');
    expect(it.title).toBe(
      'ChatGPT Business: 2 seats for the price of 1 for 48 months ($25/mo off)',
    );
    expect(it.url).toBe('https://c0upons.pwa.pit.world/coupons/647');
    expect(it.tags).toEqual([
      'c0upons',
      'openai',
      'source:submitted',
      'coupon-code',
      'discount:fixed',
    ]);
    expect(it.data.store).toBe('OpenAI');
    expect(it.data.storeKey).toBe('openai');
    expect(it.data.storeDomain).toBeNull();
    expect(it.data.code).toBe('tdsynnexus');
    expect(it.data.discountType).toBe('fixed');
    expect(it.data.discountValue).toBe(25);
    expect(it.data.dealUrl).toBe('https://chatgpt.com/?promoCode=tdsynnexus');
    expect(it.data.source).toBe('submitted');
    expect(it.publishedAt).toBeInstanceOf(Date);
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a row c0upons copied from this database is not read back', async () => {
    const rows = JSON.parse(await fixture('c0upons-coupons.json'));
    expect(rows[1].source).toBe('nichedb');
    expect(c0upons.toItem(rows[1])).toBeNull();
    expect(c0upons.toItem({ id: 'x', title: 'no id' })).toBeNull();
    expect(c0upons.toItem({ id: 5, title: '   ' })).toBeNull();
  });

  test('a reddit listing keeps its source, the deal link and the store domain the favicon names', async () => {
    const rows = JSON.parse(await fixture('c0upons-coupons.json'));
    const woolino = c0upons.toItem(rows[2]);
    expect(woolino.tags).toEqual(['c0upons', 'woolino', 'source:reddit', 'discount:fixed']);
    expect(woolino.data.code).toBeNull();
    expect(woolino.data.sourceId).toBe('couponcodes:1wf40lq');
    expect(woolino.data.dealUrl).toBe('https://prz.io/O5oZ5jeCL');
    expect(woolino.imageUrl).toBeNull();

    const starlink = c0upons.toItem(rows[3]);
    expect(starlink.data.storeDomain).toBe('starlink.com');
    expect(starlink.imageUrl).toBe('https://www.google.com/s2/favicons?domain=starlink.com&sz=128');
    expect(c0upons.domainFromLogo('https://example.com/logo.png')).toBeNull();
  });

  test('the walk reads whole pages, keeps what is not ours, and stops at a short page', async () => {
    const rows = JSON.parse(await fixture('c0upons-coupons.json'));
    const lines = [];
    const { ctx: c, seen } = ctx(
      'c0upons',
      {
        'https://c0upons.pwa.pit.world/api/coupons?limit=200&offset=0': JSON.stringify(rows),
      },
      { log: (m) => lines.push(m) },
    );
    const out = await adapterByName('c0upons').pull(c);
    expect(seen).toEqual(['https://c0upons.pwa.pit.world/api/coupons?limit=200&offset=0']);
    expect(out.items.map((i) => i.externalId)).toEqual(['647', '796', '801']);
    expect(lines[0]).toBe('3 coupons of 4 read, 1 already ours');
  });

  test('a full page asks for the next one and a repeat across the boundary counts once', async () => {
    const rows = JSON.parse(await fixture('c0upons-coupons.json'));
    const full = Array.from({ length: 200 }, (_, i) => ({ ...rows[2], id: 1000 + i }));
    const { ctx: c, seen } = ctx('c0upons', {
      'https://c0upons.pwa.pit.world/api/coupons?limit=200&offset=0': JSON.stringify(full),
      'https://c0upons.pwa.pit.world/api/coupons?limit=200&offset=200': JSON.stringify([
        full[199],
        rows[0],
      ]),
    });
    const out = await adapterByName('c0upons').pull(c);
    expect(seen.length).toBe(2);
    expect(out.items.length).toBe(201);
  });
});

describe('ch4nnels', () => {
  test('a provider carries countries, apps, features and payment as tags, unknowns as null', async () => {
    const { providers } = JSON.parse(await fixture('ch4nnels-seedboxes.json'));
    const it = ch4nnels.toProvider(providers[0]);
    expect(it.kind).toBe('provider');
    expect(it.externalId).toBe('provider:alpha-seed');
    expect(it.url).toBe('https://ch4nnels.com/seedboxes/alpha-seed');
    expect(it.data.website).toBe('https://alpha.example');
    expect(it.tags).toEqual([
      'seedbox',
      'country:nl',
      'app:plex',
      'app:qbittorrent',
      'feature:shared',
      'feature:10gbps',
      'pay:crypto',
      'pay:card',
      'unmetered',
      '10gbps',
    ]);
    expect(it.publishedAt.toISOString()).toBe('2026-10-19T00:00:00.000Z');
    const bare = ch4nnels.toProvider(providers[1]);
    expect(bare.data.trial).toBeNull();
    expect(bare.data.fromEurMonthly).toBeNull();
    expect(bare.tags).toContain('unverified-pricing');
    expect(ch4nnels.toProvider(providers[2])).toBeNull();
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a plan says what it costs and what it gets, and an unpublished price stays unpublished', async () => {
    const { providers } = JSON.parse(await fixture('ch4nnels-seedboxes.json'));
    const big = ch4nnels.toPlan(providers[0], providers[0].plans[1], 1);
    expect(big.externalId).toBe('plan:alpha-seed:big:1');
    expect(big.title).toBe('Alpha Seed Big');
    expect(big.summary).toBe('€20/mo, 8 TB HDD, 10 Gbps, unmetered, shared, NL');
    // No order link of its own: the register's provider page.
    expect(big.url).toBe('https://ch4nnels.com/seedboxes/alpha-seed');
    expect(big.tags).toEqual([
      'seedbox',
      'provider:alpha-seed',
      'type:shared',
      'disk:hdd',
      'country:nl',
      'unmetered',
      '10gbps',
    ]);
    expect(big.data.eurPerTb).toBe(2.5);
    const dedi = ch4nnels.toPlan(providers[1], providers[1].plans[0], 0);
    expect(dedi.data.price).toBeNull();
    expect(dedi.summary).toBe('price not published, dedicated');
    expect(dedi.tags).toContain('unpriced');
    expect(ch4nnels.toPlan(providers[1], providers[1].plans[1], 1)).toBeNull();
  });

  test('a prepaid pack is priced once, not per month, and is not filed as unpriced', () => {
    // The register's own rows for its house seedbox, as /api/v1/seedboxes serves them.
    const house = {
      slug: 'bittorrented',
      name: 'BitTorrented seedbox',
      url: 'https://bittorrented.com',
      pricing_url: 'https://bittorrented.com/seedboxes',
      locations: ['AT', 'US', 'JP'],
      payments: ['crypto'],
      status: 'verified',
      checked_at: '2026-12-29',
      monthly_eur: null,
      featured: true,
      ours: true,
      page: 'https://ch4nnels.com/seedboxes/bittorrented',
      plans: [
        {
          name: '125 GB for $1',
          type: null,
          price: null,
          currency: 'USD',
          billing: 'prepaid',
          monthly_eur: null,
          storage_gb: null,
          traffic_tb: 0.125,
          price_once: 1,
          eur_per_tb: null,
        },
        {
          name: '2000 GB for $16',
          type: null,
          price: null,
          currency: 'USD',
          billing: 'prepaid',
          monthly_eur: null,
          storage_gb: null,
          traffic_tb: 2,
          price_once: 16,
          eur_per_tb: null,
        },
      ],
    };
    const pack = ch4nnels.toPlan(house, house.plans[0], 0);
    expect(pack.summary).toBe('$1 one-off, 125 GB prepaid');
    expect(pack.data.price).toBeNull();
    expect(pack.data.eurMonthly).toBeNull();
    expect(pack.data.priceOnce).toBe(1);
    expect(pack.data.billing).toBe('prepaid');
    expect(pack.tags).toEqual(['seedbox', 'provider:bittorrented', 'prepaid']);
    expect(ch4nnels.toPlan(house, house.plans[1], 1).summary).toBe('$16 one-off, 2 TB prepaid');
    expect(normaliseItem(pack)).toBeTruthy();

    // The provider says whose it is, and that the register puts it first.
    const row = ch4nnels.toProvider(house);
    expect(row.data.ours).toBe(true);
    expect(row.data.featured).toBe(true);
    expect(row.data.fromEurMonthly).toBeNull();
    expect(row.tags).toEqual([
      'seedbox',
      'country:at',
      'country:us',
      'country:jp',
      'pay:crypto',
      'prepaid',
      'ours',
    ]);
  });

  test('a monthly plan carries no one-off price and nobody else is marked ours', async () => {
    const { providers } = JSON.parse(await fixture('ch4nnels-seedboxes.json'));
    const big = ch4nnels.toPlan(providers[0], providers[0].plans[1], 1);
    expect(big.data.priceOnce).toBeNull();
    expect(big.tags).not.toContain('prepaid');
    const alpha = ch4nnels.toProvider(providers[0]);
    expect(alpha.data.ours).toBe(false);
    expect(alpha.data.featured).toBe(false);
    expect(alpha.tags).not.toContain('ours');
    expect(alpha.tags).not.toContain('prepaid');
  });

  test('one read of the register gives every provider and plan', async () => {
    const { ctx: c, seen } = ctx('ch4nnels', {
      'https://ch4nnels.com/api/v1/seedboxes': await fixture('ch4nnels-seedboxes.json'),
      'https://ch4nnels.com/api/v1/price-checks': await fixture('ch4nnels-price-checks.json'),
    });
    const out = await adapterByName('ch4nnels').pull(c);
    expect(seen).toEqual([
      'https://ch4nnels.com/api/v1/seedboxes',
      'https://ch4nnels.com/api/v1/price-checks',
    ]);
    // The daily pricing-page check rides along on the provider row.
    const alpha = out.items.find((i) => i.externalId === 'provider:alpha-seed');
    expect(alpha.tags).toContain('price:drift');
    expect(alpha.data.priceCheck.verdict).toBe('drift');
    expect(out.items.find((i) => i.externalId === 'provider:bravo').data.priceCheck).toBeNull();
    expect(out.items.map((i) => i.externalId)).toEqual([
      'provider:alpha-seed',
      'plan:alpha-seed:small:0',
      'plan:alpha-seed:big:1',
      'provider:bravo',
      'plan:bravo:dedi:0',
    ]);
    expect(out.note).toBe('2 providers, 3 plans');
    for (const it of out.items) expect(normaliseItem(it)).toBeTruthy();
  });
});

describe('searchpeptides', () => {
  test('a vendor carries lab results, payment, shipping and its contact card', async () => {
    const { vendors } = JSON.parse(await fixture('searchpeptides-export.json'));
    const it = searchpeptides.toVendor(vendors[0]);
    expect(it.kind).toBe('vendor');
    expect(it.externalId).toBe('vendor:acme-peptides');
    expect(it.url).toBe('https://search.peptides.pit.world/v/acme-peptides');
    expect(it.summary).toBe(
      'verification 81/100, Finnrick 84/100, 6 of 6 lab tests passed, 2 listings, ships from US',
    );
    expect(it.tags).toEqual([
      'peptide-vendor',
      'ships-from:us',
      'pay:crypto',
      'pay:zelle',
      'lab-tested',
      'all-tests-passed',
      'score:80-plus',
      'verification:scored',
      'verified:70-plus',
      'verified:80-plus',
      'priced',
      'coupon',
      'ordering:checkout',
      'contact:email',
      'contact:phone',
      'contact:telegram',
      'contact:instagram',
    ]);
    expect(it.data.contact.emails).toEqual(['sales@acme.example']);
    expect(it.data.contact.socials.telegram).toEqual(['https://t.me/acmepeps']);
    expect(it.publishedAt.toISOString()).toBe('2026-10-19T00:00:00.000Z');
    expect(it.data.verificationScore).toBe(81);
    expect(it.data.verification.components.map((c) => c.key)).toEqual(['lab', 'rating']);
    expect(it.data.verification.rules).toBe('https://search.peptides.pit.world/rules');
    const bare = searchpeptides.toVendor(vendors[1]);
    expect(bare.data.score).toBeNull();
    // Too little evidence stays a status, never a number.
    expect(bare.data.verificationScore).toBeNull();
    expect(bare.data.verification.status).toBe('insufficient');
    expect(bare.summary).toContain('verification: insufficient data');
    expect(bare.tags).toContain('verification:insufficient');
    expect(bare.data.contact.emails).toEqual([]);
    expect(bare.url).toBe('https://search.peptides.pit.world/v/zen-bio');
    expect(searchpeptides.toVendor(vendors[2])).toBeNull();
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a listing says what it costs per mg, and an unpublished price stays unpublished', async () => {
    const { vendors, listings } = JSON.parse(await fixture('searchpeptides-export.json'));
    const by = new Map(vendors.map((v) => [v.slug, v]));
    const bpc = searchpeptides.toListing(listings[0], by);
    expect(bpc.externalId).toBe('listing:1');
    expect(bpc.title).toBe('BPC-157 10mg (Acme Peptides)');
    expect(bpc.summary).toBe('$40, $4/mg, 10 mg, Acme Peptides');
    expect(bpc.tags).toEqual([
      'peptide-listing',
      'peptide:bpc-157',
      'vendor:acme-peptides',
      'form:vial',
      'in-stock',
      'passed-test',
      'lab-tested-vendor',
    ]);
    expect(bpc.data.vendorVerificationScore).toBe(81);
    const blend = searchpeptides.toListing(listings[1], by);
    expect(blend.data.priceUsd).toBeNull();
    expect(blend.tags).toContain('unpriced');
    expect(blend.tags).toContain('blend');
    expect(blend.url).toBe('https://search.peptides.pit.world/v/acme-peptides');
    expect(searchpeptides.toListing(listings[3], by)).toBeNull();
  });

  test('one read of the export gives every vendor and listing', async () => {
    const { ctx: c, seen } = ctx('searchpeptides', {
      'https://search.peptides.pit.world/api/v1/export': await fixture(
        'searchpeptides-export.json',
      ),
    });
    const out = await adapterByName('searchpeptides').pull(c);
    expect(seen).toEqual(['https://search.peptides.pit.world/api/v1/export']);
    expect(out.items.map((i) => i.externalId)).toEqual([
      'vendor:acme-peptides',
      'vendor:zen-bio',
      'listing:1',
      'listing:2',
      'listing:3',
    ]);
    expect(out.note).toBe('2 vendors, 3 listings');
    for (const it of out.items) expect(normaliseItem(it)).toBeTruthy();
  });
});

describe('ch4nnels-iptv', () => {
  test('a service carries countries, payment and its pricing-page check; the resold one says so', async () => {
    const { providers } = JSON.parse(await fixture('ch4nnels-iptv.json'));
    const it = ch4nnels.toIptvProvider(providers[0], {
      verdict: 'ok',
      checkedAt: '2026-10-19T12:10:00.000Z',
      pageUrl: 'https://argontv.nl/pricing',
    });
    expect(it.externalId).toBe('iptv:argontv');
    expect(it.url).toBe('https://ch4nnels.com/p/argontv');
    expect(it.tags).toEqual([
      'iptv',
      'kind:independent',
      'country:gb',
      'country:nl',
      'pay:card',
      'pay:crypto',
      'max:4k',
      'trial',
      'epg',
      'catchup',
      'price:ok',
    ]);
    expect(it.data.resoldByCh4nnels).toBe(true);
    expect(it.data.website).toBe('https://argontv.nl');
    const bare = ch4nnels.toIptvProvider(providers[1]);
    expect(bare.data.priceCheck).toBeNull();
    expect(bare.data.resoldByCh4nnels).toBe(false);
    expect(ch4nnels.toIptvProvider(providers[2])).toBeNull();
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a plan says what it costs for how long; an unpublished price stays unpublished', async () => {
    const { providers } = JSON.parse(await fixture('ch4nnels-iptv.json'));
    const six = ch4nnels.toIptvPlan(providers[0], providers[0].plans[1], 1);
    expect(six.externalId).toBe('iptv-plan:argontv:6:1');
    expect(six.summary).toBe('€20 for 6 months, €3.33/mo, 3 devices');
    const none = ch4nnels.toIptvPlan(providers[1], providers[1].plans[0], 0);
    expect(none.title).toBe('DirecTV Stream 1 month');
    expect(none.tags).toContain('unpriced');
  });

  test('one read of the register and the checks gives every service and plan', async () => {
    const { ctx: c, seen } = ctx('ch4nnels-iptv', {
      'https://ch4nnels.com/api/v1/providers': await fixture('ch4nnels-iptv.json'),
      'https://ch4nnels.com/api/v1/price-checks': await fixture('ch4nnels-price-checks.json'),
    });
    const out = await adapterByName('ch4nnels-iptv').pull(c);
    expect(seen).toEqual([
      'https://ch4nnels.com/api/v1/providers',
      'https://ch4nnels.com/api/v1/price-checks',
    ]);
    expect(out.items.map((i) => i.externalId)).toEqual([
      'iptv:argontv',
      'iptv-plan:argontv:1:0',
      'iptv-plan:argontv:6:1',
      'iptv:directv-stream',
      'iptv-plan:directv-stream:1:0',
    ]);
    expect(out.items.find((i) => i.externalId === 'iptv:directv-stream').tags).toContain(
      'price:down',
    );
    expect(out.note).toBe('2 providers, 3 plans');
    for (const it of out.items) expect(normaliseItem(it)).toBeTruthy();
  });

  test('without the checks document the register still syncs, with no verdicts', async () => {
    const { ctx: c } = ctx('ch4nnels-iptv', {
      'https://ch4nnels.com/api/v1/providers': await fixture('ch4nnels-iptv.json'),
    });
    const out = await adapterByName('ch4nnels-iptv').pull(c);
    expect(out.items.length).toBe(5);
    expect(out.items[0].data.priceCheck).toBeNull();
  });
});

describe('weedforcrypto', () => {
  test('a dispensary carries place, regime, delivery and crypto as tags and coordinates as geo', async () => {
    const { dispensaries } = JSON.parse(await fixture('weedforcrypto-dispensaries.json'));
    const it = weedforcrypto.toDispensary(dispensaries[0]);
    expect(it.kind).toBe('dispensary');
    expect(it.externalId).toBe('dispensary:6b1f0c5e-0a6e-4b8e-9a51-0f1a2b3c4d5e');
    expect(it.url).toBe(
      'https://weedforcrypto.pwa.pit.world/dispensaries/housing-works-cannabis-llc-new-york',
    );
    expect(it.tags).toEqual([
      'cannabis',
      'country:us',
      'region:us-ny',
      'adult-use',
      'crypto',
      'coinpay',
      'claimed',
      'license:adult-use-conditional-retail-dispensary-license',
      'geo',
    ]);
    expect(it.summary).toBe(
      'Licensed adult-use cannabis adult-use conditional retail dispensary license in New York, NY, US. Licence OCM-CAURD-22-000001 (active). Takes crypto through CoinPay.',
    );
    expect(it.data.lat).toBeCloseTo(40.7302, 3);
    expect(it.data.long).toBeCloseTo(-73.9927, 3);
    expect(it.publishedAt.toISOString()).toBe('2026-10-19T12:20:00.000Z');
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a national list names no region tag, unknown coordinates stay off, and a row without an id is dropped', async () => {
    const { dispensaries } = JSON.parse(await fixture('weedforcrypto-dispensaries.json'));
    const uy = weedforcrypto.toDispensary(dispensaries[1]);
    expect(uy.tags).toEqual(['cannabis', 'country:uy', 'adult-use', 'license:pharmacy']);
    expect(uy.data.lat).toBeUndefined();
    expect(uy.publishedAt).toBeNull();
    expect(uy.summary).toBe(
      'Licensed adult-use cannabis pharmacy in Montevideo, UY. Licence UY-UY-farmacia-pitagoras-montevideo (active).',
    );
    expect(weedforcrypto.toDispensary(dispensaries[2])).toBeNull();
  });

  test('a run walks the pages, saves the next page as it goes and resets when done', async () => {
    const body = await fixture('weedforcrypto-dispensaries.json');
    const { ctx: c, seen } = ctx('weedforcrypto', {
      'https://weedforcrypto.pwa.pit.world/api/v1/dispensaries': body,
    });
    const run = adapterByName('weedforcrypto').pull(c);
    const batches = [];
    let step = await run.next();
    while (!step.done) {
      batches.push(step.value);
      step = await run.next();
    }
    expect(seen).toEqual([
      'https://weedforcrypto.pwa.pit.world/api/v1/dispensaries?limit=200&page=1',
    ]);
    expect(batches).toHaveLength(1);
    expect(batches[0].items).toHaveLength(2);
    expect(batches[0].cursor).toEqual({});
    expect(step.value).toEqual({ cursor: {}, note: '2 dispensaries' });
  });

  test('a run past its deadline stops where it is and comes back in minutes', async () => {
    const { ctx: c, seen } = ctx(
      'weedforcrypto',
      {},
      { cursor: { page: 7 }, deadline: Date.now() - 1 },
    );
    const step = await adapterByName('weedforcrypto').pull(c).next();
    expect(seen).toEqual([]);
    expect(step.done).toBe(true);
    expect(step.value.cursor).toEqual({ page: 7 });
    expect(step.value.nextInMinutes).toBe(5);
  });
});

describe('builtindie', () => {
  const NOW = Date.parse('2026-10-19T12:00:00Z');

  test('a launch links the board page, keeps the site in data, and tags what the board knows', async () => {
    const { products } = JSON.parse(await fixture('builtindie-products.json'));
    const it = builtindie.toLaunch(products[0], NOW);
    expect(it.kind).toBe('launch');
    expect(it.externalId).toBe('launch:nichedb');
    expect(it.title).toBe('nichedb: Every niche, one feed');
    expect(it.summary).toBe(
      'Structured, followable feeds for every niche. Search, API, CLI and MCP.',
    );
    expect(it.url).toBe('https://built.indie.pit.world/p/nichedb');
    expect(it.imageUrl).toBe('https://built.indie.pit.world/m/abc/card.png');
    expect(it.publishedAt.toISOString()).toBe('2026-10-19T11:02:03.571Z');
    expect(it.tags).toEqual([
      'builtindie',
      'developer',
      'ai',
      'verified',
      'featured',
      'openstack',
      'opensaas',
      'llms-txt',
    ]);
    expect(it.data.website).toBe('https://nichedb.dev/');
    expect(it.data.votes).toBe(3);
    expect(it.data.videos).toEqual(['https://www.youtube.com/watch?v=x']);
    expect(it.data.stack).toEqual(['Bun 1.4', 'Postgres 17']);
    expect(it.data.plans).toEqual([{ name: 'Premium, a month', price: 30, period: 'month' }]);
    expect(normaliseItem(it)).toBeTruthy();
  });

  test('a bare launch falls back to its name and the board URL, and an old Featured week is not featured', async () => {
    const { products } = JSON.parse(await fixture('builtindie-products.json'));
    const bare = builtindie.toLaunch(products[1], NOW);
    expect(bare.title).toBe('Bare');
    expect(bare.summary).toBeNull();
    expect(bare.url).toBe('https://built.indie.pit.world/p/bare');
    expect(bare.imageUrl).toBeNull();
    expect(bare.publishedAt).toBeNull();
    expect(bare.tags).toEqual(['builtindie']);
    expect(bare.data.maker).toBeNull();
    expect(builtindie.toLaunch(products[2], NOW)).toBeNull();
    expect(builtindie.toLaunch({ ...products[0], status: 'hidden' }, NOW)).toBeNull();
  });

  test('pages the API until a short page', async () => {
    const { products } = JSON.parse(await fixture('builtindie-products.json'));
    const full = Array.from({ length: 100 }, (_, i) => ({ ...products[0], slug: `p${i}` }));
    const base = 'https://built.indie.pit.world/api/v1/products?window=new';
    const { ctx: c, seen } = ctx('builtindie', {
      [`${base}&limit=100&offset=0`]: JSON.stringify({ products: full }),
      [`${base}&limit=100&offset=100`]: JSON.stringify({ products: [full[0], products[1]] }),
    });
    const out = await adapterByName('builtindie').pull(c);
    expect(seen).toEqual([`${base}&limit=100&offset=0`, `${base}&limit=100&offset=100`]);
    // The repeat of p0 on page two is dropped.
    expect(out.items.length).toBe(101);
    expect(out.note).toBe('101 launches');
  });
});
