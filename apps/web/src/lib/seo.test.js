import { describe, expect, test } from 'bun:test';

process.env.DATABASE_URL ??= 'postgres://localhost/unused';
process.env.SITE_URL ??= 'https://nichedb.test';

const seo = await import('./seo.js');
// CI sets SITE_URL itself, so what a page links to is asked of the config and never assumed.
const { config } = await import('@nichedb/config');
const SITE = config.siteUrl;

/** nichedb.dev/i/4021123, the page this was asked for with: a film whose source gave no summary. */
const film = {
  id: 4021123,
  kind: 'title',
  title: 'O.J.: Made in America',
  summary: null,
  url: 'https://www.imdb.com/title/tt5275892/',
  image_url: null,
  published_at: '2016-07-01T12:00:00.000Z',
  time_known: false,
  precision: 'year',
  updated_at: '2026-12-28T01:59:26.022Z',
  tags: ['title', 'film', 'imdb', 'genre:biography', 'genre:crime', 'genre:documentary'],
  collection_slug: 'screen',
  collection_name: 'Screen',
  source_slug: 'imdb-ratings',
  source_name: 'IMDb ratings',
  data: {
    category: 'film',
    year: 2016,
    genres: ['Biography', 'Crime', 'Documentary'],
    runtimeMin: 467,
    originalTitle: 'O.J.: Made in America',
    imdbId: 'tt5275892',
  },
};
const score = {
  goldilocks: 94.5,
  critic: { score: 100, by: 'Rotten Tomatoes Tomatometer' },
  audience: { score: 89, by: 'IMDb users' },
};
const thingOf = (s) => s.jsonLd['@graph'].find((n) => n['@id']?.endsWith('#item'));

describe('the words', () => {
  test('a description is cut at a word and never mid-sentence punctuation', () => {
    expect(seo.clamp('  a   b\n c ')).toBe('a b c');
    const long = `${'word '.repeat(60)}end`;
    const cut = seo.clamp(long);
    expect(cut.length).toBeLessThanOrEqual(158);
    expect(cut).toEndWith('word…');
    expect(seo.clamp(null)).toBe('');
  });

  test('JSON-LD cannot close its own script tag', () => {
    const out = seo.ldJson({ name: '</script><script>alert(1)</script> & co' });
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
    expect(out).not.toContain('&');
    expect(JSON.parse(out).name).toBe('</script><script>alert(1)</script> & co');
  });

  test('a date says only what is known', () => {
    expect(seo.dateOf(film)).toEqual({ iso: '2016', text: '2016', year: 2016 });
    const day = { published_at: '2026-07-23T00:00:00Z', precision: 'day' };
    expect(seo.dateOf(day)).toMatchObject({ iso: '2026-07-23', text: 'Jul 23, 2026' });
    const clockless = {
      published_at: '2026-07-23T12:00:00Z',
      precision: 'minute',
      time_known: false,
    };
    expect(seo.dateOf(clockless).iso).toBe('2026-07-23');
    const timed = { published_at: '2026-07-23T18:30:00Z', precision: 'minute' };
    expect(seo.dateOf(timed).iso).toBe('2026-07-23T18:30:00.000Z');
    expect(seo.dateOf({ published_at: null })).toBeNull();
    expect(seo.dateOf({ published_at: 'nonsense' })).toBeNull();
  });
});

describe('an item page', () => {
  test('a film with no summary is described by its facts', () => {
    const s = seo.itemSeo(film, { goldilocks: score });
    expect(s.title).toBe('O.J.: Made in America (2016 film)');
    expect(s.description).toStartWith(
      'O.J.: Made in America is a 2016 film. Goldilocks Score 94.5%: critics 100% (Rotten Tomatoes Tomatometer), audience 89% (IMDb users).',
    );
    expect(s.description.length).toBeLessThanOrEqual(158);
    expect(s.ogType).toBe('video.movie');
    expect(s.facts).toEqual([
      ['Kind', 'film'],
      ['Released', '2016'],
      ['Runtime', '7 h 47 min'],
      ['Genres', 'Biography, Crime, Documentary'],
      ['Goldilocks Score', '94.5%'],
      ['Critics', '100% (Rotten Tomatoes Tomatometer)'],
      ['Audience', '89% (IMDb users)'],
      ['Collection', 'Screen'],
      ['Source', 'IMDb ratings'],
    ]);
  });

  test("a score is said on its source's own scale", () => {
    const g = {
      goldilocks: 52.5,
      critic: { score: 39, display: '39%', by: 'Rotten Tomatoes Tomatometer' },
      audience: { score: 66, display: '6.6/10', by: 'IMDb users' },
    };
    const s = seo.itemSeo({ ...film, title: 'Avengers: Doomsday' }, { goldilocks: g });
    expect(s.description).toContain(
      'Goldilocks Score 52.5%: critics 39% (Rotten Tomatoes Tomatometer), audience 6.6/10 (IMDb users)',
    );
    expect(s.facts).toContainEqual(['Audience', '6.6/10 (IMDb users)']);
  });

  test('the graph: the site, the page, the way to it and the thing', () => {
    const s = seo.itemSeo(film, { goldilocks: score });
    const graph = s.jsonLd['@graph'];
    expect(s.jsonLd['@context']).toBe('https://schema.org');
    expect(graph.map((n) => n['@type'])).toEqual([
      'WebSite',
      'ItemPage',
      'BreadcrumbList',
      'Movie',
    ]);
    expect(graph[0].potentialAction.target.urlTemplate).toBe(
      `${SITE}/search?q={search_term_string}`,
    );
    expect(graph[1]).toMatchObject({
      '@id': `${SITE}/i/4021123`,
      mainEntity: { '@id': `${SITE}/i/4021123#item` },
      dateModified: '2026-12-28T01:59:26.022Z',
    });
    expect(graph[2].itemListElement.map((c) => [c.position, c.name, c.item])).toEqual([
      [1, config.siteName, `${SITE}/`],
      [2, 'Screen', `${SITE}/c/screen`],
      [3, 'IMDb ratings', `${SITE}/s/imdb-ratings`],
      [4, 'O.J.: Made in America', `${SITE}/i/4021123`],
    ]);
    expect(graph[3]).toEqual({
      '@type': 'Movie',
      '@id': `${SITE}/i/4021123#item`,
      name: 'O.J.: Made in America',
      description: `O.J.: Made in America is a 2016 film. Goldilocks Score 94.5%: critics 100% (Rotten Tomatoes Tomatometer), audience 89% (IMDb users). Runtime: 7 h 47 min. Genres: Biography, Crime, Documentary. From IMDb ratings on ${config.siteName}.`,
      url: `${SITE}/i/4021123`,
      mainEntityOfPage: `${SITE}/i/4021123`,
      sameAs: ['https://www.imdb.com/title/tt5275892/'],
      datePublished: '2016',
      keywords: 'film, imdb, biography, crime, documentary',
      genre: ['Biography', 'Crime', 'Documentary'],
      duration: 'PT467M',
    });
    // No rating is marked up: the scores are other sites' and are said in words only.
    expect(JSON.stringify(s.jsonLd)).not.toContain('aggregateRating');
  });

  test('a show is a TVSeries and carries no film runtime', () => {
    const show = {
      ...film,
      data: {
        ...film.data,
        category: 'tv',
        runtimeMin: null,
        averageRuntime: 45,
        network: { name: 'ESPN' },
      },
    };
    const s = seo.itemSeo(show);
    expect(s.title).toBe('O.J.: Made in America (2016 TV series)');
    expect(s.ogType).toBe('video.tv_show');
    expect(thingOf(s)['@type']).toBe('TVSeries');
    expect(thingOf(s).duration).toBeUndefined();
    expect(s.facts).toContainEqual(['Network', 'ESPN']);
    expect(s.facts).toContainEqual(['Runtime', '45 min']);
  });

  test('a summary is kept, and a wide picture makes a large card', () => {
    const story = {
      id: 9,
      kind: 'story',
      title: 'EgyptAir wants to fly to Australia',
      summary:
        'The airline has asked regulators for rights to a route it last flew decades ago, and says a decision is expected within the year.',
      url: 'https://news.example/egyptair',
      image_url: 'https://news.example/a.jpg',
      published_at: '2026-12-20T08:15:00Z',
      precision: 'minute',
      updated_at: '2026-12-20T09:00:00Z',
      tags: ['story', 'aviation'],
      collection_slug: 'news',
      collection_name: 'News',
      source_slug: 'example',
      source_name: 'Example News',
      data: {
        outletName: 'Example News',
        section: 'World',
        backdropUrl: 'https://news.example/wide.jpg',
      },
    };
    const s = seo.itemSeo(story);
    expect(s.title).toBe(story.title);
    expect(s.description).toBe(story.summary);
    expect([s.image, s.imageWide, s.ogType]).toEqual([
      'https://news.example/wide.jpg',
      true,
      'article',
    ]);
    expect(s.published).toBe('2026-12-20T08:15:00.000Z');
    expect(thingOf(s)).toMatchObject({
      '@type': 'NewsArticle',
      headline: story.title,
      datePublished: '2026-12-20T08:15:00.000Z',
      publisher: { '@type': 'Organization', name: 'Example News' },
      articleSection: 'World',
      image: 'https://news.example/wide.jpg',
    });
  });

  test('a game names who made it and what it runs on', () => {
    const game = {
      id: 7,
      kind: 'game',
      title: 'Elden Ring',
      summary: 'An action RPG.',
      published_at: '2022-02-25T00:00:00Z',
      precision: 'day',
      tags: ['game'],
      collection_slug: 'games',
      collection_name: 'Games',
      source_slug: 'igdb-catalog',
      source_name: 'IGDB',
      data: {
        developers: ['FromSoftware'],
        publishers: ['Bandai Namco'],
        platforms: ['PC', 'PS5'],
        genres: ['RPG'],
      },
    };
    const s = seo.itemSeo(game);
    expect(s.title).toBe('Elden Ring (2022 video game)');
    // Three words of summary say less than the facts.
    expect(s.description).toStartWith(
      'Elden Ring is a 2022 video game. Developer: FromSoftware. Publisher: Bandai Namco.',
    );
    expect(thingOf(s)).toMatchObject({
      '@type': 'VideoGame',
      datePublished: '2022-02-25',
      gamePlatform: ['PC', 'PS5'],
      author: [{ '@type': 'Organization', name: 'FromSoftware' }],
    });
    // No link out: the thing is not said to be the same as anything.
    expect(thingOf(s).sameAs).toBeUndefined();
  });

  test('names come out of whichever shape a source wrote them in', () => {
    const book = {
      id: 3,
      kind: 'audiobook',
      title: 'A Christmas Carol',
      summary: null,
      published_at: '2010-01-01T00:00:00Z',
      precision: 'year',
      tags: [],
      data: {
        authors: [{ firstName: 'Charles', lastName: 'Dickens' }, 'Someone Else', { name: '' }],
        language: 'English',
      },
    };
    const s = seo.itemSeo(book);
    expect(s.title).toBe('A Christmas Carol (audiobook by Charles Dickens)');
    expect(thingOf(s)).toMatchObject({
      '@type': 'Audiobook',
      author: [
        { '@type': 'Person', name: 'Charles Dickens' },
        { '@type': 'Person', name: 'Someone Else' },
      ],
    });
  });

  test('an offer needs a price and its currency; an event its place', () => {
    const deal = {
      id: 1,
      kind: 'deal',
      title: 'Shoes',
      tags: [],
      url: 'https://shop.example/x',
      data: { price: 62, store: 'Shop' },
    };
    expect(thingOf(seo.itemSeo(deal)).offers).toBeUndefined();
    const priced = {
      ...deal,
      data: { ...deal.data, currency: 'usd', expires: '2027-01-05T00:00:00Z' },
    };
    expect(thingOf(seo.itemSeo(priced)).offers).toEqual({
      '@type': 'Offer',
      price: '62.00',
      priceCurrency: 'USD',
      url: 'https://shop.example/x',
      seller: { '@type': 'Organization', name: 'Shop' },
      priceValidUntil: '2027-01-05',
    });
    const gig = {
      id: 2,
      kind: 'event',
      title: 'Stromgitarrenfest',
      published_at: '2014-08-01T00:00:00Z',
      precision: 'day',
      tags: [],
      data: { place: { name: 'Zeche' }, area: { name: 'Bochum' }, country: 'DE', cancelled: true },
    };
    const thing = thingOf(seo.itemSeo(gig));
    expect(thing).toMatchObject({
      '@type': 'Event',
      startDate: '2014-08-01',
      location: { '@type': 'Place', name: 'Zeche', address: 'Bochum, DE' },
      eventStatus: 'https://schema.org/EventCancelled',
    });
    expect(thing.datePublished).toBeUndefined();
  });

  test('a kind nobody wrote a rule for still gets a page, a trail and a thing', () => {
    const odd = {
      id: 5,
      kind: 'gauge-reading',
      title: 'River at Bridge',
      summary: null,
      url: null,
      published_at: null,
      tags: ['gauge-reading', 'state:ca'],
      collection_slug: 'water',
      collection_name: 'Water',
      source_slug: 'noaa',
      source_name: 'NOAA',
      data: { anything: { nested: [1, 2] } },
    };
    const s = seo.itemSeo(odd);
    expect(s.title).toBe('River at Bridge');
    expect(s.description).toBe(`River at Bridge: gauge reading. From NOAA on ${config.siteName}.`);
    expect(s.ogType).toBe('website');
    expect(thingOf(s)).toMatchObject({ '@type': 'Thing', name: 'River at Bridge', keywords: 'ca' });
    expect(s.facts).toEqual([
      ['Kind', 'gauge reading'],
      ['Collection', 'Water'],
      ['Source', 'NOAA'],
    ]);
    // A row with nothing but a title and an id does not throw.
    expect(seo.itemSeo({ id: 1, title: 'x' }).jsonLd['@graph']).toHaveLength(4);
  });
});

describe('a collection and the site', () => {
  test('a collection is a dataset with a way to read it', () => {
    const s = seo.collectionSeo({
      slug: 'screen',
      name: 'Screen',
      description: 'Films and shows: releases, ratings and news.',
    });
    const types = s.jsonLd['@graph'].map((n) => n['@type']);
    expect(types).toEqual(['WebSite', 'CollectionPage', 'BreadcrumbList', 'Dataset']);
    expect(s.jsonLd['@graph'][3]).toMatchObject({
      name: `Screen on ${config.siteName}`,
      isAccessibleForFree: true,
      distribution: [
        {
          contentUrl: `${SITE}/api/v1/items?collection=screen`,
          encodingFormat: 'application/json',
        },
      ],
    });
    expect(seo.collectionSeo({ slug: 'x', name: 'X', description: null }).description).toBe(
      `X on ${config.siteName}.`,
    );
  });

  test('the home page says what the site is', () => {
    expect(seo.siteJsonLd()['@graph'].map((n) => n['@type'])).toEqual(['WebSite', 'Organization']);
  });
});
