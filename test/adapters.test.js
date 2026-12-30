import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import {
  academicDatasets,
  cleanOrganization,
  toItem as datasetItem,
  rejectReason as datasetReject,
  slugify,
} from '../packages/adapters/src/academic-datasets.js';
import { parseFeed as parseArxiv } from '../packages/adapters/src/arxiv.js';
import {
  advance as dhtAdvance,
  toItem as dhtItem,
  humanSize,
  isAdult,
} from '../packages/adapters/src/bittorrented.js';
import { parseFeed as parseEdgar, parseTitle } from '../packages/adapters/src/edgar.js';
import { toItem as frItem } from '../packages/adapters/src/federalregister.js';
import { parseFeed as parseGdacs } from '../packages/adapters/src/gdacs.js';
import { toItem as hfItem } from '../packages/adapters/src/huggingface.js';
import { ADAPTERS, adapterByName } from '../packages/adapters/src/index.js';
import { toItem as kaggleItem } from '../packages/adapters/src/kaggle.js';
import { toItem as launchItem } from '../packages/adapters/src/launchlibrary.js';
import { toItem as npmItem } from '../packages/adapters/src/npm.js';
import { parseUpdates } from '../packages/adapters/src/pypi.js';
import { toItem as statusItem } from '../packages/adapters/src/statuspage.js';
import { parseSteamDate, toItem as steamItem } from '../packages/adapters/src/steam.js';
import { toItem as usgsItem } from '../packages/adapters/src/usgs.js';
import { looseDate, normaliseItem, xmlItems } from '../packages/core/src/adapter.js';

// The seed module reaches the database package, which reads the environment at
// import. It needs the variable to exist, not to connect: nothing here queries.
process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';
const { COLLECTIONS, DEFAULT_FEEDS } = await import('../packages/core/src/seed.js');

const fixture = (name) =>
  readFile(new URL(`../packages/adapters/test/fixtures/${name}`, import.meta.url), 'utf8');

describe('registry', () => {
  test('every adapter is well formed and unique', () => {
    const names = new Set();
    for (const a of ADAPTERS) {
      expect(a.name).toMatch(/^[a-z0-9-]+$/);
      expect(names.has(a.name)).toBe(false);
      names.add(a.name);
      expect(typeof a.pull).toBe('function');
      expect(a.kinds.length).toBeGreaterThan(0);
      expect([
        'games',
        'packages',
        'filings',
        'law',
        'music',
        'books',
        'tabletop',
        'space',
        'chess',
        'alerts',
        'outages',
        'extensions',
        'health',
        'automotive',
        'ai-incidents',
        'research',
        'markets',
        'crypto',
        'blockchain',
        'crime',
        'public-money',
        'weather',
        'housing',
        'jobs',
        'news',
        'domains',
        'podcasts',
        'aviation',
        'water',
        'consumer-finance',
        'deals',
        'sports',
        'screen',
        'channels',
        'saas',
        'marketplace',
        'ai-media',
        'forums',
        'hosting',
        'threats',
        'vulns',
        'webrings',
        'profiles',
        'directory',
        'sites',
        'coupons',
        'dht',
        'algorithms',
        'models',
        'parts',
        'mcp',
        'workflows',
        'skills',
        'agents',
        'commands',
        'plugins',
        'hooks',
        'listings',
        'population',
        'events',
        'radio',
        'seedboxes',
        'peptides',
        'iptv',
        'weed',
        'launches',
        'blacklists',
        'phone',
        'aircraft',
        'satellites',
        'ships',
        'trains',
        'transit',
        'places',
        'prices',
        'injuries',
        'conflict',
        'directories',
      ]).toContain(a.collection);
    }
    expect(adapterByName('steam').title).toContain('Steam');
    expect(adapterByName('nope')).toBeNull();
  });
  test('every default source names a real collection and passes its own config fields', () => {
    for (const a of ADAPTERS) {
      for (const s of a.defaultSources ?? []) {
        expect(s.slug).toMatch(/^[a-z0-9-]+$/);
        for (const k of Object.keys(s.config ?? {})) {
          expect(a.configFields.map((f) => f.key)).toContain(k);
        }
      }
    }
  });
  test('no two seeded sources or feeds want the same slug', () => {
    /* `sources.slug` and `feeds.slug` are each unique across the whole
     * database, not per collection, so two adapters that happen to pick the
     * same name do not both get a row: the second insert is swallowed as an
     * existing one and that source never runs. Nothing in the seed log says
     * so, which is why this is asserted here rather than discovered later. */
    const clashes = (slugs) =>
      [...slugs.reduce((m, s) => m.set(s, (m.get(s) ?? 0) + 1), new Map())]
        .filter(([, n]) => n > 1)
        .map(([s]) => s);
    expect(clashes(ADAPTERS.flatMap((a) => (a.defaultSources ?? []).map((s) => s.slug)))).toEqual(
      [],
    );
    expect(clashes(DEFAULT_FEEDS.map((f) => f.slug))).toEqual([]);
  });
});

describe('core helpers', () => {
  test('looseDate keeps precision honest and anchors at noon UTC', () => {
    expect(looseDate('2026-09-05')).toMatchObject({ timeKnown: false, precision: 'day' });
    expect(looseDate('2026-09-05').publishedAt.toISOString()).toBe('2026-09-05T12:00:00.000Z');
    expect(looseDate('2026-09')).toMatchObject({ precision: 'month' });
    expect(looseDate('2027')).toMatchObject({ precision: 'year' });
    expect(looseDate('2026-09-05T10:00:00Z')).toMatchObject({
      timeKnown: true,
      precision: 'minute',
    });
  });
  test('normaliseItem stamps a content hash that changes only when content does', () => {
    const a = normaliseItem({ externalId: '1', title: 'A', tags: ['X', 'x', ' y '] });
    const b = normaliseItem({ externalId: '1', title: 'A', tags: ['x', 'y'] });
    const c = normaliseItem({ externalId: '1', title: 'B', tags: ['x', 'y'] });
    expect(a.tags).toEqual(['x', 'y']);
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).not.toBe(c.contentHash);
    expect(normaliseItem({ title: 'no id' })).toBeNull();
  });
  test('xmlItems reads RSS items with CDATA and attributes', () => {
    const xml = `<rss><channel><item><title><![CDATA[a &amp; b]]></title><link href="https://x"/><pubDate>Sat, 05 Sep 2026 15:59:32 GMT</pubDate></item></channel></rss>`;
    const [it] = xmlItems(xml, 'item');
    expect(it.title.text).toBe('a & b');
    expect(it.link.attrs.href).toBe('https://x');
  });
});

describe('steam', () => {
  test('parses every date shape the store uses', () => {
    expect(parseSteamDate('Jul 9, 2013')).toMatchObject({ precision: 'day' });
    expect(parseSteamDate('Jul 9, 2013').publishedAt.toISOString()).toBe(
      '2013-07-09T12:00:00.000Z',
    );
    expect(parseSteamDate('9 Jul, 2013').publishedAt.toISOString()).toBe(
      '2013-07-09T12:00:00.000Z',
    );
    expect(parseSteamDate('October 2026')).toMatchObject({ precision: 'month' });
    expect(parseSteamDate('Q4 2026')).toMatchObject({ precision: 'month' });
    expect(parseSteamDate('2027')).toMatchObject({ precision: 'year' });
    expect(parseSteamDate('Coming soon').publishedAt).toBeNull();
  });
  test('turns a list entry plus details into an item', () => {
    const it = steamItem(
      { id: 570, name: 'Dota 2', final_price: 0, discounted: false, currency: 'USD' },
      {
        name: 'Dota 2',
        short_description: 'MOBA',
        header_image: 'https://img',
        release_date: { coming_soon: false, date: 'Jul 9, 2013' },
        genres: [{ description: 'Action' }],
        platforms: { windows: true, mac: false },
        developers: ['Valve'],
        is_free: true,
      },
      'top_sellers',
    );
    expect(it.externalId).toBe('570');
    expect(it.tags).toEqual(['top-sellers', 'Action', 'windows', 'free']);
    expect(it.data.developers).toEqual(['Valve']);
    expect(it.url).toBe('https://store.steampowered.com/app/570/');
  });
});

describe('edgar', () => {
  test('reads the latest-filings atom feed', async () => {
    const items = parseEdgar(await fixture('edgar-form-d.atom'));
    expect(items.length).toBe(2);
    expect(items[0].externalId).toBe('0002153540-26-000001');
    expect(items[0].data.cik).toBe('0002153540');
    expect(items[0].data.form).toBe('D');
    expect(items[0].title).toContain('Balto Series');
    expect(items[0].url).toContain('sec.gov/Archives');
    expect(items[0].tags).toContain('edgar');
  });
  test('title parser handles the SEC shape', () => {
    expect(parseTitle('8-K - ACME CORP (0000123456) (Filer)')).toEqual({
      form: '8-K',
      company: 'ACME CORP',
      cik: '0000123456',
      role: 'Filer',
    });
  });
});

describe('pypi', () => {
  test('reads the updates feed', async () => {
    const items = parseUpdates(await fixture('pypi-updates.xml'), 'version');
    expect(items.length).toBe(2);
    expect(items[0].externalId).toBe('yield-audit@0.3.2');
    expect(items[0].data).toEqual({ name: 'yield-audit', version: '0.3.2' });
    expect(items[0].url).toBe('https://pypi.org/project/yield-audit/0.3.2/');
  });
});

describe('simple mappers', () => {
  test('npm', () => {
    const it = npmItem(
      '@scope/pkg',
      {
        version: '1.2.3',
        description: 'd',
        keywords: ['a'],
        repository: { url: 'git+https://github.com/x/y.git' },
        bin: { pkg: 'cli.js' },
      },
      new Date('2026-09-05T00:00:00Z'),
    );
    expect(it.externalId).toBe('@scope/pkg@1.2.3');
    expect(it.tags).toEqual(['npm', '@scope', 'a']);
    expect(it.data.repository).toBe('https://github.com/x/y');
    expect(it.data.bin).toEqual(['pkg']);
  });
  test('huggingface', () => {
    const it = hfItem(
      {
        id: 'org/model',
        lastModified: '2026-09-05T16:21:40.000Z',
        tags: ['transformers', 'region:us'],
        pipeline_tag: 'text-generation',
        likes: 3,
      },
      'models',
    );
    expect(it.kind).toBe('model');
    expect(it.url).toBe('https://huggingface.co/org/model');
    expect(it.tags).toEqual(['huggingface', 'text-generation', 'transformers']);
    expect(hfItem({ id: 'd/s' }, 'datasets').url).toBe('https://huggingface.co/datasets/d/s');
  });
  test('kaggle', () => {
    const row = {
      id: 1,
      ref: 'jessicali9530/acnh',
      title: 'Animal Crossing',
      subtitle: 'Items and villagers',
      ownerRef: 'jessicali9530',
      licenseName: 'CC0: Public Domain',
      totalBytes: 1000,
      lastUpdated: '2021-06-08T15:05:09.513Z',
      usabilityRating: 1,
      voteCount: 60634,
      downloadCount: 104816,
      tags: [{ ref: 'video games', name: 'video games' }],
    };
    const it = kaggleItem(row);
    expect(it.externalId).toBe('dataset:jessicali9530/acnh');
    expect(it.kind).toBe('dataset');
    expect(it.url).toBe('https://www.kaggle.com/datasets/jessicali9530/acnh');
    expect(it.summary).toBe('Items and villagers');
    expect(it.tags).toEqual(['kaggle', 'dataset', 'cc0-public-domain', 'video-games']);
    expect(it.data.votes).toBe(60634);
    // Machine-generated uploads score 0.25 and fall below the default bar.
    expect(kaggleItem({ ...row, usabilityRating: 0.25 }, { minUsability: 0.5 })).toBeNull();
    expect(kaggleItem({ ...row, isPrivate: true })).toBeNull();
    expect(kaggleItem({ ...row, ref: 'noslash' })).toBeNull();
  });
  test('federal register', () => {
    const it = frItem({
      document_number: '2026-18279',
      title: 'T',
      type: 'Proposed Rule',
      abstract: 'A',
      html_url: 'https://fr/x',
      publication_date: '2026-09-08',
      agencies: [{ name: 'FCC' }],
    });
    expect(it.externalId).toBe('2026-18279');
    expect(it.precision).toBe('day');
    expect(it.tags).toEqual(['federal-register', 'proposed-rule', 'fcc']);
  });
});

describe('new niches', () => {
  test('arxiv atom', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2609.01234v1</id><title>A  Paper</title><summary>Abstract here.</summary><published>2026-09-05T00:00:00Z</published><author><name>A. Person</name></author><category term="cs.AI"/><category term="cs.LG"/></entry></feed>`;
    const [p] = parseArxiv(xml);
    expect(p.externalId).toBe('2609.01234v1');
    expect(p.url).toBe('https://arxiv.org/abs/2609.01234');
    expect(p.tags).toEqual(['arxiv', 'cs.ai', 'cs.lg']);
    expect(p.data.authors).toEqual(['A. Person']);
  });
  test('gdacs rss', () => {
    const xml = `<rss><channel><item><title>Green earthquake alert</title><link>https://www.gdacs.org/report.aspx?eventid=1</link><guid>EQ1</guid><description>&lt;p&gt;M5&lt;/p&gt;</description><pubDate>Sat, 05 Sep 2026 10:00:00 GMT</pubDate><gdacs:eventtype>EQ</gdacs:eventtype><gdacs:alertlevel>Green</gdacs:alertlevel><gdacs:country>Japan</gdacs:country></item></channel></rss>`;
    const [d] = parseGdacs(xml);
    expect(d.externalId).toBe('EQ1');
    expect(d.tags).toEqual(['gdacs', 'earthquake', 'green-alert', 'japan']);
    expect(d.summary).toBe('M5');
  });
  test('launch precision maps to time_known', () => {
    const base = {
      id: 'x',
      name: 'Falcon 9 | Starlink',
      slug: 'f9',
      net: '2026-09-06T01:00:00Z',
      launch_service_provider: { name: 'SpaceX' },
      rocket: { configuration: { name: 'Falcon 9' } },
      status: { name: 'Go', abbrev: 'Go' },
    };
    expect(launchItem({ ...base, net_precision: { name: 'Minute' } })).toMatchObject({
      timeKnown: true,
      precision: 'minute',
    });
    expect(launchItem({ ...base, net_precision: { name: 'Month' } })).toMatchObject({
      timeKnown: false,
      precision: 'month',
    });
    expect(launchItem(base).tags).toContain('SpaceX');
  });
  test('usgs bands magnitude', () => {
    const f = {
      id: 'q1',
      properties: {
        mag: 6.2,
        place: '10 km N of Somewhere, Japan',
        time: 1788631318736,
        url: 'https://u',
        tsunami: 0,
      },
      geometry: { coordinates: [1, 2, 10] },
    };
    const it = usgsItem(f);
    expect(it.title).toBe('M6.2 — 10 km N of Somewhere, Japan');
    expect(it.tags).toContain('strong');
    expect(it.tags).toContain('japan');
  });
  test('statuspage incident carries its latest update', () => {
    const it = statusItem(
      'www.githubstatus.com',
      { name: 'GitHub' },
      {
        id: 'i1',
        name: 'Slow pushes',
        status: 'monitoring',
        impact: 'minor',
        created_at: '2026-09-05T00:00:00Z',
        shortlink: 'https://stspg.io/x',
        incident_updates: [{ status: 'monitoring', body: 'A fix <b>is</b> deployed.' }],
        components: [{ name: 'Git Operations' }],
      },
    );
    expect(it.externalId).toBe('www.githubstatus.com:i1');
    expect(it.summary).toBe('monitoring: A fix is deployed.');
    expect(it.tags).toEqual([
      'statuspage',
      'github',
      'monitoring',
      'impact-minor',
      'git operations',
    ]);
  });
});

describe('academic-datasets', () => {
  const pullFixture = async () => {
    const doc = JSON.parse(await fixture('academic-datasets.json'));
    const lines = [];
    const out = await academicDatasets.pull({
      config: academicDatasets.defaults,
      cursor: {},
      env: {},
      http: { json: async () => doc },
      log: (m) => lines.push(m),
      deadline: Date.now() + 60_000,
    });
    return { doc, out, lines };
  };

  test('is retired: not registered, and neither its collection nor its feeds are seeded', () => {
    // Pulled on 2026-10-04 (migration 0035). The module stays so it can come back.
    expect(adapterByName('academic-datasets')).toBeNull();
    expect(ADAPTERS).not.toContain(academicDatasets);
    expect(COLLECTIONS.map((c) => c.slug)).not.toContain('datasets');
    expect(DEFAULT_FEEDS.filter((f) => f.collection === 'datasets')).toEqual([]);
    expect(DEFAULT_FEEDS.map((f) => f.slug).filter((s) => s.startsWith('datasets-'))).toEqual([]);
    // What it would seed, were it registered again.
    expect(academicDatasets.collection).toBe('datasets');
    expect(academicDatasets.defaultSources.map((s) => s.slug)).toEqual(['academic-datasets']);
  });

  test('a public-domain, mirrored dataset with no description gets a built summary', async () => {
    const { out } = await pullFixture();
    const item = out.items[0];
    expect(item.externalId).toBe('cab7744573688b0b39c521ef66453435785762ac');
    expect(item.kind).toBe('dataset');
    expect(item.title).toBe(
      'LUMINOUS Database: Lumbar Multifidus Muscle Segmentation From Ultrasound',
    );
    expect(item.url).toBe(
      'https://academictorrents.com/details/cab7744573688b0b39c521ef66453435785762ac',
    );
    expect(item.summary).toBe('Dataset, 58 MB, public domain');
    expect(item.tags).toEqual([
      'license:public-domain',
      'verdict:public-domain',
      'basis:public-domain',
      'category:dataset',
      'mirrored',
      'org:stanford-university',
      'org:ecole-polytechnique-federale-de-lausanne',
      'country:us',
      'country:ch',
    ]);
    expect(item.publishedAt.toISOString()).toBe('2015-12-17T04:24:54.000Z');
    expect(item.data).toEqual({
      infohash: 'cab7744573688b0b39c521ef66453435785762ac',
      sizeBytes: 61234567,
      magnet: 'magnet:?xt=urn:btih:cab7744573688b0b39c521ef66453435785762ac&dn=LUMINOUS',
      webseeds: ['https://archive.org/download/'],
      attestation: { basis: 'public-domain' },
      verdict: 'public-domain',
      terms: 'sellable without restriction',
      mirrored: { id: 'sha256:3f1d2a', at: '2026-10-04T14:24:00.000Z' },
      creator: 'Albert Cui and Howard Chung and Nicholas Hanson-Holtry',
      published: '2015-12-17T04:24:54.000Z',
      organizations: [
        // Only the listed keys survive: `employees` is not one of them.
        {
          name: 'Stanford University',
          domain: 'stanford.edu',
          type: 'education',
          country: 'US',
          website: 'https://www.stanford.edu',
          wikidata: 'Q41506',
          ror: 'https://ror.org/00f54p054',
          lei: 'JIUV0DC2REIJXQ26CR37',
          opencorporates: 'us_ca/C1264149',
          via: 'ror',
        },
        // Every identifier that fails its own shape is null, not passed on.
        {
          name: 'École Polytechnique Fédérale de Lausanne',
          domain: 'epfl.ch',
          type: 'education',
          country: 'CH',
          website: null,
          wikidata: null,
          ror: null,
          lei: null,
          opencorporates: null,
          via: 'wikidata',
        },
        // The nameless third organization is dropped.
      ],
      spec: 'openfile',
      publisher: { name: 'bittorrented.com dataset mirror', web: 'https://bittorrented.com' },
    });
    const stored = normaliseItem(item);
    expect(stored.tags).toContain('mirrored');
    expect(stored.tags.length).toBeLessThan(40);
    expect(stored.publishedAt.toISOString()).toBe('2015-12-17T04:24:54.000Z');
  });

  test('a dataset with no organizations gets no org or country tags', async () => {
    const { out } = await pullFixture();
    const item = out.items[1];
    expect(item.tags.some((t) => t.startsWith('org:') || t.startsWith('country:'))).toBe(false);
    expect(item.publishedAt).toBeNull();
    expect(item.data.creator).toBeNull();
    expect(item.data.published).toBeNull();
    expect(item.data.organizations).toEqual([]);
  });

  test('an older document without creator, published or organizations still imports', async () => {
    const { doc } = await pullFixture();
    const { creator, published, organizations, ...old } = doc.datasets[0];
    const item = datasetItem(old);
    expect(item.publishedAt).toBeNull();
    expect(item.data.creator).toBeNull();
    expect(item.data.organizations).toEqual([]);
    expect(item.tags).toEqual([
      'license:public-domain',
      'verdict:public-domain',
      'basis:public-domain',
      'category:dataset',
      'mirrored',
    ]);
    expect(datasetItem({ ...old, published: 'last spring' }).publishedAt).toBeNull();
    expect(datasetItem({ ...old, organizations: 'Stanford' }).data.organizations).toEqual([]);
  });

  test('org slugs strip diacritics and punctuation and stop at 60 characters', () => {
    expect(slugify('École Polytechnique Fédérale de Lausanne')).toBe(
      'ecole-polytechnique-federale-de-lausanne',
    );
    expect(slugify('  AT&T Labs, Inc. ')).toBe('at-t-labs-inc');
    expect(slugify('x'.repeat(59) + ' y z').length).toBeLessThanOrEqual(60);
    expect(slugify('x'.repeat(59) + ' y z').endsWith('-')).toBe(false);
    expect(slugify('***')).toBe('');
  });

  test('a dataset with many organizations stays well under the tag cap', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      name: `Org ${i}`,
      domain: `org${i}.example`,
      country: `A${String.fromCharCode(65 + (i % 26))}`,
      via: 'ror',
    }));
    const item = datasetItem({
      infohash: '0123456789abcdef0123456789abcdef01234567',
      name: 'x',
      attestation: { basis: 'public-domain' },
      organizations: many,
    });
    expect(item.tags.length).toBeLessThanOrEqual(30);
    expect(item.data.organizations).toHaveLength(50);
    expect(cleanOrganization({ domain: 'a.example' })).toBeNull();
  });

  test('an open-licence course keeps its SPDX id and its own description', async () => {
    const { out } = await pullFixture();
    const item = out.items[1];
    expect(item.summary).toBe('Lecture videos and notes for an introduction to algorithms.');
    expect(item.tags).toEqual([
      'license:cc-by-sa-4.0',
      'verdict:share-alike',
      'basis:open-license',
      'category:course',
    ]);
    expect(item.data.attestation).toEqual({ basis: 'open-license', license: 'CC-BY-SA-4.0' });
    expect(item.data.mirrored).toBeNull();
    expect(item.data.webseeds).toEqual([]);
  });

  test('a record without a public-domain or open-licence basis is skipped and logged', async () => {
    const { doc, out, lines } = await pullFixture();
    expect(out.items.map((i) => i.externalId)).not.toContain(
      'fedcba9876543210fedcba9876543210fedcba98',
    );
    expect(out.items).toHaveLength(2);
    expect(lines.some((l) => l.includes('fedcba98') && l.includes('fair-use'))).toBe(true);
    expect(out.cursor).toEqual({ updated: '2026-10-04T15:00:00.000Z' });
    expect(out.note).toContain('1 skipped');
    expect(datasetItem(doc.datasets[2])).toBeNull();
  });

  test('the gate turns away malformed records too', () => {
    const ok = {
      infohash: '0123456789abcdef0123456789abcdef01234567',
      name: 'x',
      attestation: { basis: 'open-license', license: 'CC-BY-4.0' },
    };
    expect(datasetReject(ok)).toBeNull();
    expect(datasetReject({ ...ok, infohash: 'nope' })).toContain('40 hex');
    expect(datasetReject({ ...ok, attestation: null })).toBe('no attestation');
    expect(datasetReject({ ...ok, attestation: { basis: 'open-license' } })).toContain('SPDX');
    expect(datasetReject({ ...ok, attestation: { basis: 'proprietary' } })).toContain('basis');
    expect(datasetReject(null)).toBe('not an object');
  });

  test('a document without a datasets array fails the run', async () => {
    await expect(
      academicDatasets.pull({
        config: academicDatasets.defaults,
        cursor: {},
        env: {},
        http: { json: async () => ({ error: 'not found' }) },
        log: () => {},
        deadline: Date.now() + 60_000,
      }),
    ).rejects.toThrow('datasets');
  });
});

describe('bittorrented dht', () => {
  const row = {
    id: '86d6675e152370409b120538f7481c451a083fe9',
    infohash: '86D6675E152370409B120538F7481C451A083FE9',
    name: '  salem   spirits ',
    magnet_uri: 'magnet:?xt=urn:btih:86d6675e152370409b120538f7481c451a083fe9&dn=salem spirits',
    size: 465042298,
    files_count: 3,
    seeders: 1,
    leechers: 0,
    created_at: '2026-09-12T00:00:28.014674+00:00',
    content_type: 'music',
    source: 'dht',
  };

  test('a row becomes a torrent keyed by its lower-cased infohash', () => {
    const item = dhtItem(row);
    expect(item.externalId).toBe('86d6675e152370409b120538f7481c451a083fe9');
    expect(item.kind).toBe('torrent');
    expect(item.title).toBe('salem spirits');
    expect(item.summary).toBe('3 files, 443 MB, 1 seeder, 0 leechers when crawled');
    expect(item.url).toBe('https://bittorrented.com/dht/86d6675e152370409b120538f7481c451a083fe9');
    expect(item.tags).toEqual(['dht', 'type:music', 'seeded']);
    expect(item.data.magnet).toBe(
      'magnet:?xt=urn:btih:86d6675e152370409b120538f7481c451a083fe9&dn=salem%20spirits',
    );
    expect(normaliseItem(item).publishedAt.toISOString()).toBe('2026-09-12T00:00:28.014Z');
  });

  test('an unclassified, unseeded torrent says so in its tags and summary', () => {
    const item = dhtItem({ ...row, content_type: null, seeders: 0, files_count: 0, size: null });
    expect(item.tags).toEqual(['dht', 'type:unknown', 'unseeded']);
    expect(item.summary).toBe('0 seeders, 0 leechers when crawled');
    expect(item.data.sizeBytes).toBeNull();
  });

  test('adult material never becomes an item', () => {
    expect(isAdult({ ...row, content_type: 'xxx' })).toBe(true);
    expect(isAdult({ ...row, content_type: null, name: 'Some.Movie.XXX.1080p' })).toBe(true);
    expect(isAdult({ ...row, content_type: 'movie', name: 'Sussex Downs walk' })).toBe(false);
    expect(dhtItem({ ...row, content_type: 'xxx' })).toBeNull();
  });

  test('a malformed row is dropped', () => {
    expect(dhtItem({ ...row, infohash: 'nope' })).toBeNull();
    expect(dhtItem({ ...row, name: '   ' })).toBeNull();
    expect(dhtItem(null)).toBeNull();
  });

  test('sizes read like a person would say them', () => {
    expect(humanSize(0)).toBeNull();
    expect(humanSize(900)).toBe('900 B');
    expect(humanSize(1536)).toBe('1.5 KB');
    expect(humanSize(465042298)).toBe('443 MB');
    expect(humanSize(9.4 * 1024 ** 2)).toBe('9.4 MB');
    expect(humanSize(12 * 1024 ** 3)).toBe('12 GB');
  });

  test('the cursor pages inside one timestamp and moves past it with the rows already read', () => {
    const t1 = '2026-09-12T00:00:28+00:00';
    const t2 = '2026-09-12T00:05:00+00:00';
    // A short page ending on a new timestamp: move there, remember the two rows at it.
    expect(
      dhtAdvance({ since: t1, offset: 0 }, [
        { created_at: t1 },
        { created_at: t2 },
        { created_at: t2 },
      ]),
    ).toEqual({
      since: t2,
      offset: 2,
    });
    // A page that is all one timestamp, which we are already inside: keep counting.
    expect(dhtAdvance({ since: t2, offset: 2 }, [{ created_at: t2 }, { created_at: t2 }])).toEqual({
      since: t2,
      offset: 4,
    });
    // A page that is all one new timestamp: start counting there.
    expect(dhtAdvance({ since: t1, offset: 7 }, [{ created_at: t2 }, { created_at: t2 }])).toEqual({
      since: t2,
      offset: 2,
    });
    // Nothing read: nothing moves.
    expect(dhtAdvance({ since: t1, offset: 3 }, [])).toEqual({ since: t1, offset: 3 });
  });
});
