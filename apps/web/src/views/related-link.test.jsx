import { describe, expect, test } from 'bun:test';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
process.env.SITE_URL ??= 'https://nichedb.test';

const { parseFeed } = await import('../../../../packages/adapters/src/newsfeed.js');
const { ItemRow, RelatedLink } = await import('./components.jsx');

const PLAY = 'https://play.google.com/store/apps/details?id=com.example.gulp';

const rss = (extra) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
  <atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml"/>
  <item>
    <title>Six Little Bites · Glorious Gulp</title>
    <link>https://example.com/gulp/six-little-bites/</link>
    <guid>https://example.com/gulp/six-little-bites/</guid>
    <description>&lt;p&gt;&lt;a href="${PLAY}"&gt;Get it on Google Play&lt;/a&gt;&lt;/p&gt;</description>
    ${extra}
  </item>
</channel></rss>`;

const FEED = 'https://example.com/feed.xml';

describe('newsfeed secondary link (rel="related")', () => {
  test('an RSS atom:link rel="related" becomes data.related', () => {
    const [item] = parseFeed(
      rss(`<atom:link rel="related" href="${PLAY}" title="Get Glorious Gulp on Google Play"/>`),
      FEED,
    );
    expect(item.url).toBe('https://example.com/gulp/six-little-bites/');
    expect(item.data.related).toEqual({ url: PLAY, title: 'Get Glorious Gulp on Google Play' });
  });

  test('a link only inside the description is never promoted', () => {
    const [item] = parseFeed(rss(''), FEED);
    expect('related' in item.data).toBe(false);
  });

  test('channel-level self links are not read as an item link', () => {
    const [item] = parseFeed(rss(''), FEED);
    expect(item.data.related).toBeUndefined();
  });

  test('non-http schemes and the primary link itself are skipped; first valid wins', () => {
    const [item] = parseFeed(
      rss(`<atom:link rel="related" href="javascript:alert(1)" title="x"/>
           <atom:link rel="related" href="https://example.com/gulp/six-little-bites/"/>
           <atom:link rel="related" href="${PLAY}"/>
           <atom:link rel="related" href="https://other.example/"/>`),
      FEED,
    );
    expect(item.data.related).toEqual({ url: PLAY, title: null });
  });

  test('other rels are ignored and the title is cut to 80 characters', () => {
    const long = 'x'.repeat(200);
    const [item] = parseFeed(
      rss(`<atom:link rel="enclosure" href="https://cdn.example/a.mp3"/>
           <atom:link rel="related" href="${PLAY}" title="${long}"/>`),
      FEED,
    );
    expect(item.data.related.title.length).toBe(80);
  });

  test('an Atom entry with link rel="related" keeps its alternate link as primary', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <id>tag:example.com,2026:1</id>
      <title>Six Little Bites</title>
      <link rel="alternate" href="https://example.com/gulp/"/>
      <link rel="related" href="${PLAY}" title="Store page"/>
      <updated>2026-12-01T00:00:00Z</updated>
    </entry></feed>`;
    const [item] = parseFeed(atom, FEED);
    expect(item.url).toBe('https://example.com/gulp/');
    expect(item.data.related).toEqual({ url: PLAY, title: 'Store page' });
  });
});

describe('RelatedLink', () => {
  test('shows the title and the destination host', async () => {
    const html = String(
      await (<RelatedLink related={{ url: PLAY, title: 'Get Glorious Gulp on Google Play' }} />),
    );
    expect(html).toContain('Get Glorious Gulp on Google Play (play.google.com)');
    expect(html).toContain('rel="noopener nofollow"');
    expect(html).toContain('href="https://play.google.com/store/apps/details?id=com.example.gulp"');
  });

  test('falls back to the host alone and renders nothing for unsafe or missing urls', async () => {
    expect(String(await (<RelatedLink related={{ url: PLAY, title: null }} />))).toContain(
      'play.google.com ↗',
    );
    expect(String(await (<RelatedLink related={{ url: 'javascript:alert(1)' }} />))).toBe('');
    expect(String(await (<RelatedLink related={undefined} />))).toBe('');
  });

  test('an item card carries both links', async () => {
    const html = String(
      await (
        <ItemRow
          item={{
            id: 1,
            title: 'Six Little Bites',
            url: 'https://example.com/gulp/',
            kind: 'story',
            source_slug: 's',
            source_name: 'S',
            collection_slug: 'games',
            tags: [],
            data: { related: { url: PLAY, title: 'Store page' } },
          }}
        />
      ),
    );
    expect(html).toContain('href="https://example.com/gulp/"');
    expect(html).toContain('Store page (play.google.com)');
  });
});
