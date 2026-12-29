import { config } from '@nichedb/config';

/**
 * What a page says about itself to a search engine or an answer engine: a
 * title that names the thing, a description made of its facts, and schema.org
 * JSON-LD for the thing, the page and the way to it.
 *
 * An item row is a pointer to something in the world (a film, a court opinion,
 * a package), so the page is an ItemPage whose `mainEntity` is that thing, and
 * the place it came from is its `sameAs`. Nothing here is estimated: a field is
 * written only when the row has it, and the facts table on the page shows the
 * same values the markup carries.
 *
 * Pure functions over a row. No database, so they are tested with plain objects.
 */

const DESCRIPTION_MAX = 158;

/** Whitespace collapsed and cut at a word: a meta description, not a paragraph. */
export function clamp(text, max = DESCRIPTION_MAX) {
  const s = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.·-]+$/, '')}…`;
}

/** JSON for a `<script type="application/ld+json">`: nothing in it can close the tag. */
export const ldJson = (value) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/** An object without its empty values, so a missing fact is absent and not `null`. */
function prune(value) {
  if (Array.isArray(value)) {
    const list = value.map(prune).filter((v) => v !== undefined);
    return list.length ? list : undefined;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const p = prune(v);
      if (p !== undefined) out[k] = p;
    }
    // An object that is only its type says nothing. One that is only an @id is a reference: kept.
    return Object.keys(out).some((k) => k !== '@type') ? out : undefined;
  }
  if (value === null || value === undefined || value === '') return undefined;
  return value;
}

const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

/** A name out of a string, or out of whichever shape a source wrote a name in. */
function nameOf(v) {
  if (!v || typeof v !== 'object') return text(v);
  const whole = text(v.name ?? v.displayName ?? v.title ?? v.shortName);
  if (whole) return whole;
  return [v.firstName ?? v.first_name, v.lastName ?? v.last_name]
    .map(text)
    .filter(Boolean)
    .join(' ');
}

const names = (v, limit = 5) =>
  (Array.isArray(v) ? v : v ? [v] : []).map(nameOf).filter(Boolean).slice(0, limit);

const httpUrl = (v) => (/^https?:\/\/\S+$/i.test(text(v)) ? text(v) : undefined);

const minutes = (n) => {
  const m = Math.round(Number(n));
  if (!(m > 0)) return '';
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
};

/**
 * The item's date as far as it is known. A row dated to the year says the year
 * and nothing finer; a row whose clock is not real (`time_known` false) says the
 * day and no time.
 */
export function dateOf(item) {
  const d = item?.published_at ? new Date(item.published_at) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const iso = d.toISOString();
  const say = (how) => d.toLocaleDateString('en-US', { ...how, timeZone: 'UTC' });
  if (item.precision === 'year')
    return { iso: iso.slice(0, 4), text: iso.slice(0, 4), year: d.getUTCFullYear() };
  if (item.precision === 'month')
    return {
      iso: iso.slice(0, 7),
      text: say({ month: 'long', year: 'numeric' }),
      year: d.getUTCFullYear(),
    };
  const day = say({ month: 'short', day: 'numeric', year: 'numeric' });
  const timed = item.precision !== 'day' && item.time_known !== false;
  return { iso: timed ? iso : iso.slice(0, 10), text: day, year: d.getUTCFullYear() };
}

/** Tags as keywords: `genre:crime` is "crime", and the kind and provider tags say nothing new. */
function keywordsOf(item, limit = 10) {
  const seen = new Set();
  const kind = String(item.kind ?? '').replace(/-/g, ' ');
  for (const tag of item.tags ?? []) {
    const word = String(tag).includes(':')
      ? String(tag).split(':').slice(1).join(':')
      : String(tag);
    const clean = word.replace(/-/g, ' ').trim();
    if (clean && clean !== kind && !seen.has(clean)) seen.add(clean);
  }
  return [...seen].slice(0, limit);
}

const org = (name) => (name ? { '@type': 'Organization', name } : undefined);
const people = (list) => names(list).map((name) => ({ '@type': 'Person', name }));
const list = (v, limit = 6) => names(v, limit).join(', ');

/**
 * What is known about each kind of item, as three small answers:
 *
 *   type(item)  the schema.org type of the thing
 *   noun(item)  what to call it in a sentence, and beside its title
 *   facts(item) rows for the facts table: [label, value]
 *   ld(item)    the type's own schema.org properties
 *
 * A kind that is not here still gets a page, a breadcrumb and a generic thing.
 */
const KINDS = {
  title: {
    type: (i) => (i.data?.category === 'tv' ? 'TVSeries' : 'Movie'),
    og: (i) => (i.data?.category === 'tv' ? 'video.tv_show' : 'video.movie'),
    noun: (i) => (i.data?.category === 'tv' ? 'TV series' : 'film'),
    facts: (i) => [
      ['Runtime', minutes(i.data?.runtimeMin ?? i.data?.averageRuntime)],
      ['Genres', list(i.data?.genres)],
      ['Network', nameOf(i.data?.network)],
      ['Status', text(i.data?.status)],
      ['Original title', i.data?.originalTitle !== i.title ? text(i.data?.originalTitle) : ''],
    ],
    ld: (i) => ({
      alternateName: i.data?.originalTitle !== i.title ? text(i.data?.originalTitle) : undefined,
      genre: names(i.data?.genres, 8),
      duration:
        i.data?.category !== 'tv' && Number(i.data?.runtimeMin) > 0
          ? `PT${Math.round(Number(i.data.runtimeMin))}M`
          : undefined,
    }),
  },
  game: {
    type: () => 'VideoGame',
    noun: () => 'video game',
    facts: (i) => [
      ['Developer', list(i.data?.developers)],
      ['Publisher', list(i.data?.publishers)],
      ['Platforms', list(i.data?.platforms, 10)],
      ['Genres', list(i.data?.genres)],
    ],
    ld: (i) => ({
      genre: names(i.data?.genres, 8),
      gamePlatform: names(i.data?.platforms, 12),
      author: names(i.data?.developers).map(org),
      publisher: names(i.data?.publishers).map(org),
    }),
  },
  book: {
    type: () => 'Book',
    og: () => 'book',
    noun: () => 'book',
    facts: (i) => [
      ['Author', list(i.data?.authors)],
      ['Language', text(i.data?.language)],
      ['Genres', list(i.data?.genres)],
    ],
    ld: (i) => ({
      author: people(i.data?.authors),
      inLanguage: text(i.data?.languageCode ?? i.data?.language),
      genre: names(i.data?.genres, 8),
      isbn: text(i.data?.isbn13 ?? i.data?.isbn),
    }),
  },
  'release-group': {
    type: () => 'MusicAlbum',
    og: () => 'music.album',
    noun: (i) => text(i.data?.primaryType).toLowerCase() || 'release',
    facts: (i) => [
      ['Artist', nameOf(i.data?.artistCredit)],
      [
        'Type',
        [i.data?.primaryType, ...(i.data?.secondaryTypes ?? [])]
          .map(text)
          .filter(Boolean)
          .join(', '),
      ],
    ],
    ld: (i) => ({
      byArtist: nameOf(i.data?.artistCredit)
        ? { '@type': 'MusicGroup', name: nameOf(i.data.artistCredit) }
        : undefined,
    }),
  },
  story: {
    type: () => 'NewsArticle',
    og: () => 'article',
    noun: () => 'news story',
    facts: (i) => [
      ['Outlet', text(i.data?.outletName ?? i.data?.outlet)],
      ['Author', nameOf(i.data?.author)],
      ['Section', text(i.data?.section)],
    ],
    ld: (i) => ({
      headline: clamp(i.title, 110),
      publisher: org(text(i.data?.outletName ?? i.data?.outlet)),
      author: people(i.data?.author),
      articleSection: text(i.data?.section),
    }),
  },
  opinion: {
    type: () => 'CreativeWork',
    og: () => 'article',
    noun: () => 'court opinion',
    facts: (i) => [
      ['Court', nameOf(i.data?.court)],
      ['Status', text(i.data?.precedentialStatus)],
    ],
    ld: (i) => ({ genre: 'Court opinion', publisher: org(nameOf(i.data?.court)) }),
  },
  version: {
    type: () => 'SoftwareSourceCode',
    noun: () => 'package release',
    facts: (i) => [
      ['Package', text(i.data?.name)],
      ['Version', text(i.data?.version)],
      [
        'Downloads',
        Number(i.data?.downloads) > 0 ? Number(i.data.downloads).toLocaleString('en-US') : '',
      ],
    ],
    ld: (i) => ({
      version: text(i.data?.version),
      codeRepository: httpUrl(i.data?.repository),
    }),
  },
  trial: {
    type: () => 'MedicalTrial',
    noun: () => 'clinical trial',
    facts: (i) => [
      ['Registry id', text(i.data?.nct)],
      ['Status', text(i.data?.status)],
      ['Phase', list(i.data?.phases)],
      ['Sponsor', nameOf(i.data?.sponsor)],
      ['Conditions', list(i.data?.conditions)],
      [
        'Enrollment',
        Number(i.data?.enrollment) > 0 ? Number(i.data.enrollment).toLocaleString('en-US') : '',
      ],
    ],
    ld: (i) => ({
      identifier: text(i.data?.nct),
      sponsor: org(nameOf(i.data?.sponsor)),
      healthCondition: names(i.data?.conditions).map((name) => ({
        '@type': 'MedicalCondition',
        name,
      })),
    }),
  },
  show: {
    type: () => 'PodcastSeries',
    noun: () => 'podcast',
    facts: (i) => [
      ['Host', nameOf(i.data?.host)],
      ['Language', text(i.data?.language)],
      [
        'Episodes',
        Number(i.data?.episodeCount) > 0 ? Number(i.data.episodeCount).toLocaleString('en-US') : '',
      ],
    ],
    ld: (i) => ({ webFeed: httpUrl(i.data?.feedUrl), inLanguage: text(i.data?.language) }),
  },
  place: {
    type: () => 'Place',
    noun: (i) => text(i.data?.type ?? i.data?.category).replace(/_/g, ' ') || 'place',
    facts: (i) => [
      ['Type', text(i.data?.type ?? i.data?.category).replace(/_/g, ' ')],
      ['State', text(i.data?.state)],
    ],
    ld: (i) => ({
      geo:
        Number.isFinite(Number(i.data?.lat)) &&
        Number.isFinite(Number(i.data?.lon)) &&
        i.data?.lat !== null
          ? {
              '@type': 'GeoCoordinates',
              latitude: Number(i.data.lat),
              longitude: Number(i.data.lon),
            }
          : undefined,
      address: text(i.data?.state)
        ? { '@type': 'PostalAddress', addressRegion: text(i.data.state) }
        : undefined,
    }),
  },
  event: {
    type: () => 'Event',
    noun: (i) => text(i.data?.type).toLowerCase() || 'event',
    dated: 'startDate',
    facts: (i) => [
      ['Venue', nameOf(i.data?.place)],
      ['Area', [nameOf(i.data?.area), text(i.data?.country)].filter(Boolean).join(', ')],
      ['Performers', list(i.data?.performers)],
      ['Cancelled', i.data?.cancelled ? 'Yes' : ''],
    ],
    ld: (i) => ({
      location:
        nameOf(i.data?.place) || nameOf(i.data?.area)
          ? {
              '@type': 'Place',
              name: nameOf(i.data?.place) || nameOf(i.data?.area),
              address: [nameOf(i.data?.area), text(i.data?.country)].filter(Boolean).join(', '),
            }
          : undefined,
      performer: names(i.data?.performers, 10).map((name) => ({
        '@type': 'PerformingGroup',
        name,
      })),
      eventStatus: i.data?.cancelled ? 'https://schema.org/EventCancelled' : undefined,
    }),
  },
  paper: {
    type: () => 'ScholarlyArticle',
    og: () => 'article',
    noun: () => 'research paper',
    facts: (i) => [
      ['Authors', list(i.data?.authors)],
      ['Journal', nameOf(i.data?.journal)],
      ['Publisher', nameOf(i.data?.publisher)],
      ['DOI', text(i.data?.doi)],
    ],
    ld: (i) => ({
      headline: clamp(i.title, 110),
      author: people(i.data?.authors),
      publisher: org(nameOf(i.data?.publisher)),
      isPartOf: nameOf(i.data?.journal)
        ? { '@type': 'Periodical', name: nameOf(i.data.journal) }
        : undefined,
      identifier: text(i.data?.doi),
    }),
  },
  fixture: {
    type: () => 'SportsEvent',
    noun: () => 'fixture',
    dated: 'startDate',
    facts: (i) => [
      ['League', nameOf(i.data?.league)],
      ['Home', nameOf(i.data?.home)],
      ['Away', nameOf(i.data?.away)],
      ['Venue', [nameOf(i.data?.venue), text(i.data?.venueCity)].filter(Boolean).join(', ')],
    ],
    ld: (i) => ({
      homeTeam: nameOf(i.data?.home)
        ? { '@type': 'SportsTeam', name: nameOf(i.data.home) }
        : undefined,
      awayTeam: nameOf(i.data?.away)
        ? { '@type': 'SportsTeam', name: nameOf(i.data.away) }
        : undefined,
      location: nameOf(i.data?.venue)
        ? { '@type': 'Place', name: nameOf(i.data.venue), address: text(i.data?.venueCity) }
        : undefined,
    }),
  },
  'mcp-server': {
    type: () => 'SoftwareSourceCode',
    noun: () => 'MCP server',
    facts: (i) => [
      ['Language', text(i.data?.language)],
      ['Licence', nameOf(i.data?.license)],
      ['Stars', Number(i.data?.stars) > 0 ? Number(i.data.stars).toLocaleString('en-US') : ''],
    ],
    ld: (i) => ({
      programmingLanguage: text(i.data?.language),
      codeRepository: /^https:\/\/(github|gitlab)\.com\//.test(text(i.url))
        ? text(i.url)
        : undefined,
    }),
  },
  document: {
    type: () => 'DigitalDocument',
    og: () => 'article',
    noun: (i) => text(i.data?.type).toLowerCase() || 'document',
    facts: (i) => [
      ['Agencies', list(i.data?.agencies)],
      ['Citation', text(i.data?.citation)],
      ['Docket', text(i.data?.docket)],
    ],
    ld: (i) => ({
      publisher: names(i.data?.agencies, 3).map(org),
      identifier: text(i.data?.citation),
    }),
  },
  deal: {
    type: () => 'Product',
    noun: () => 'deal',
    facts: (i) => [
      ['Store', text(i.data?.store)],
      ['Price', priceText(i.data)],
      ['Code', text(i.data?.code)],
    ],
    ld: (i) => ({ offers: offerOf(i) }),
  },
};
KINDS.audiobook = { ...KINDS.book, type: () => 'Audiobook', noun: () => 'audiobook' };
KINDS.product = { ...KINDS.deal, noun: () => 'product' };

function priceText(data) {
  const n = Number(data?.price);
  if (!(n > 0)) return '';
  const cur = text(data?.currency).toUpperCase();
  return cur ? `${n.toFixed(2)} ${cur}` : n.toFixed(2);
}

/** An offer only when there is a price and the currency it is in. */
function offerOf(item) {
  const n = Number(item.data?.price);
  const cur = text(item.data?.currency).toUpperCase();
  if (!(n > 0) || !/^[A-Z]{3}$/.test(cur)) return undefined;
  const until = item.data?.expires ? new Date(item.data.expires) : null;
  return {
    '@type': 'Offer',
    price: n.toFixed(2),
    priceCurrency: cur,
    url: httpUrl(item.url),
    seller: org(text(item.data?.store)),
    priceValidUntil:
      until && !Number.isNaN(until.getTime()) ? until.toISOString().slice(0, 10) : undefined,
  };
}

/** A score on its source's own scale ("8.9/10"), else out of 100. */
const own = (s) => s.display ?? `${s.score}%`;

/** "critics 100% (Rotten Tomatoes Tomatometer), audience 8.9/10 (IMDb users)". */
const scoreText = (g) =>
  `Goldilocks Score ${g.goldilocks}%: critics ${own(g.critic)} (${g.critic.by}), audience ${own(g.audience)} (${g.audience.by})`;

/**
 * The rows of the facts table. The ones every item has come first; a kind adds
 * its own; a row without a value is left out.
 */
export function itemFacts(item, { goldilocks = null } = {}) {
  const kind = KINDS[item.kind];
  const when = dateOf(item);
  const rows = [
    ['Kind', kind ? kind.noun(item) : text(item.kind).replace(/-/g, ' ')],
    [
      kind?.dated === 'startDate'
        ? 'Date'
        : item.kind === 'title' || item.kind === 'game'
          ? 'Released'
          : 'Published',
      when?.text ?? '',
    ],
    ...(kind?.facts(item) ?? []),
    ['Goldilocks Score', goldilocks ? `${goldilocks.goldilocks}%` : ''],
    ['Critics', goldilocks ? `${own(goldilocks.critic)} (${goldilocks.critic.by})` : ''],
    ['Audience', goldilocks ? `${own(goldilocks.audience)} (${goldilocks.audience.by})` : ''],
    ['Collection', text(item.collection_name)],
    ['Source', text(item.source_name)],
  ];
  return rows.filter(([, value]) => text(value));
}

/** What to put beside the title so the page name says what the thing is: "2016 film". */
function qualifierOf(item) {
  const kind = KINDS[item.kind];
  if (!kind) return '';
  const when = dateOf(item);
  const noun = kind.noun(item);
  if (item.kind === 'title' || item.kind === 'game')
    return [when?.year, noun].filter(Boolean).join(' ');
  if (item.kind === 'book' || item.kind === 'audiobook') {
    const by = names(item.data?.authors, 1)[0];
    return by ? `${noun} by ${by}` : noun;
  }
  if (item.kind === 'release-group') {
    const by = nameOf(item.data?.artistCredit);
    return by ? `${noun} by ${by}` : noun;
  }
  return '';
}

/**
 * A description out of facts, for an item whose source gave no summary:
 * "O.J.: Made in America is a 2016 film. Runtime: 7 h 47 min. Genres: …".
 */
function describe(item, facts, goldilocks) {
  const kind = KINDS[item.kind];
  const when = dateOf(item);
  const noun = kind ? kind.noun(item) : text(item.kind).replace(/-/g, ' ');
  const article = /^[aeiou]/i.test(noun) ? 'an' : 'a';
  const dated = item.kind === 'title' || item.kind === 'game';
  const lead = dated
    ? `${item.title} is ${when ? `a ${when.year} ` : `${article} `}${noun}`
    : `${item.title}: ${noun}${when ? `, ${when.text}` : ''}`;
  const skip = new Set([
    'Kind',
    'Published',
    'Released',
    'Date',
    'Goldilocks Score',
    'Critics',
    'Audience',
    'Collection',
    'Source',
  ]);
  const more = facts
    .filter(([label]) => !skip.has(label))
    .map(([label, value]) => `${label}: ${value}`);
  const from = text(item.source_name) ? `From ${item.source_name} on ${config.siteName}` : '';
  return [lead, ...(goldilocks ? [scoreText(goldilocks)] : []), ...more, from]
    .filter(Boolean)
    .join('. ')
    .concat('.');
}

const site = () => config.siteUrl;

const website = () => ({
  '@type': 'WebSite',
  '@id': `${site()}/#website`,
  url: `${site()}/`,
  name: config.siteName,
  potentialAction: {
    '@type': 'SearchAction',
    target: { '@type': 'EntryPoint', urlTemplate: `${site()}/search?q={search_term_string}` },
    'query-input': 'required name=search_term_string',
  },
});

/** The way to a page, as the crumbs above its heading show it. */
const breadcrumb = (id, crumbs) => ({
  '@type': 'BreadcrumbList',
  '@id': `${id}#breadcrumb`,
  itemListElement: crumbs.map(([name, path], n) => ({
    '@type': 'ListItem',
    position: n + 1,
    name,
    item: `${site()}${path}`,
  })),
});

/**
 * Everything an item page's head needs: `title`, `description`, the picture
 * and whether it is wide enough for a large card, the Open Graph type and
 * dates, and the JSON-LD graph. `facts` is the table the page shows.
 */
export function itemSeo(item, { goldilocks = null } = {}) {
  const kind = KINDS[item.kind];
  const when = dateOf(item);
  const page = `${site()}/i/${item.id}`;
  const facts = itemFacts(item, { goldilocks });
  const qualifier = qualifierOf(item);
  const title = qualifier ? `${item.title} (${qualifier})` : item.title;
  const summary = text(item.summary);
  // A summary of a few words says less than the facts do.
  const said =
    summary.length >= 50
      ? goldilocks
        ? `${summary.replace(/[.\s]+$/, '')}. ${scoreText(goldilocks)}.`
        : summary
      : describe(item, facts, goldilocks);
  const description = clamp(said);
  const wide = httpUrl(item.data?.backdropUrl);
  const image = wide ?? httpUrl(item.image_url);
  const external = httpUrl(item.url);
  const type = kind ? kind.type(item) : external ? 'CreativeWork' : 'Thing';
  const dated =
    kind?.dated ??
    (type === 'Place' || type === 'Thing' || type === 'Product' ? null : 'datePublished');

  const thing = prune({
    '@type': type,
    '@id': `${page}#item`,
    name: item.title,
    // The thing is described at length; only the page's own description is cut to a result's width.
    description: clamp(summary.length >= 50 ? summary : said, 500),
    url: page,
    mainEntityOfPage: page,
    sameAs: external ? [external] : undefined,
    image,
    ...(dated && when ? { [dated]: when.iso } : {}),
    keywords: keywordsOf(item).join(', '),
    ...(kind?.ld(item) ?? {}),
  });

  const graph = [
    website(),
    prune({
      '@type': 'ItemPage',
      '@id': page,
      url: page,
      name: title,
      description,
      isPartOf: { '@id': `${site()}/#website` },
      breadcrumb: { '@id': `${page}#breadcrumb` },
      mainEntity: { '@id': `${page}#item` },
      primaryImageOfPage: image,
      dateModified: item.updated_at ? new Date(item.updated_at).toISOString() : undefined,
    }),
    breadcrumb(page, [
      [config.siteName, '/'],
      ...(item.collection_slug
        ? [[text(item.collection_name) || item.collection_slug, `/c/${item.collection_slug}`]]
        : []),
      ...(item.source_slug
        ? [[text(item.source_name) || item.source_slug, `/s/${item.source_slug}`]]
        : []),
      [item.title, `/i/${item.id}`],
    ]),
    thing,
  ];

  return {
    title,
    description,
    image,
    imageWide: Boolean(wide),
    ogType: kind?.og?.(item) ?? 'website',
    published: when && dated === 'datePublished' ? when.iso : undefined,
    modified: item.updated_at ? new Date(item.updated_at).toISOString() : undefined,
    facts,
    jsonLd: { '@context': 'https://schema.org', '@graph': graph },
  };
}

/**
 * A collection is a dataset: what it holds, that it is free to read, and where
 * a program reads it.
 */
export function collectionSeo(collection) {
  const page = `${site()}/c/${collection.slug}`;
  const description = clamp(collection.description ?? `${collection.name} on ${config.siteName}.`);
  return {
    description,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        website(),
        {
          '@type': 'CollectionPage',
          '@id': page,
          url: page,
          name: collection.name,
          description,
          isPartOf: { '@id': `${site()}/#website` },
          breadcrumb: { '@id': `${page}#breadcrumb` },
          mainEntity: { '@id': `${page}#dataset` },
        },
        breadcrumb(page, [
          [config.siteName, '/'],
          [collection.name, `/c/${collection.slug}`],
        ]),
        prune({
          '@type': 'Dataset',
          '@id': `${page}#dataset`,
          name: `${collection.name} on ${config.siteName}`,
          // A dataset's description is read at length; the page's is not.
          description: clamp(collection.description ?? '', 4000) || description,
          url: page,
          isAccessibleForFree: true,
          creator: { '@type': 'Organization', name: config.siteName, url: `${site()}/` },
          distribution: [
            {
              '@type': 'DataDownload',
              encodingFormat: 'application/json',
              contentUrl: `${site()}/api/v1/items?collection=${encodeURIComponent(collection.slug)}`,
            },
          ],
        }),
      ],
    },
  };
}

/** The home page: the site, and who runs it. */
export const siteJsonLd = () => ({
  '@context': 'https://schema.org',
  '@graph': [
    website(),
    {
      '@type': 'Organization',
      '@id': `${site()}/#organization`,
      name: config.siteName,
      url: `${site()}/`,
      logo: `${site()}/icons/icon-512x512.png`,
    },
  ],
});
