# Notes for feed publishers

A feed suggested at `/submit` and approved becomes a `newsfeed` source in the
collection an admin picks (podcasts go to rssamplifier instead). These are the
parts of an RSS or Atom item it reads.

| Item field | RSS 2.0 | Atom | Shown as |
| --- | --- | --- | --- |
| id | `<guid>` (else `<link>`) | `<id>` | not shown; keeps one row per item across fetches |
| title | `<title>` | `<title>` | the card and page heading |
| primary link | `<link>` | `<link rel="alternate">` (or a link with no `rel`) | `open ↗` on the card, the host on the item page |
| summary | `<description>`, `<content:encoded>` | `<summary>`, `<content>` | plain text, first 600 characters; HTML is stripped, links in it are not followed or shown |
| date | `<pubDate>`, `<dc:date>` | `<published>`, `<updated>` | the item's time |
| image | `<enclosure type="image/…">`, `<media:content>`, `<media:thumbnail>` | same | the thumbnail |
| tags | `<category>` (up to 6) | `<category term>` | tags |
| author | `<dc:creator>` | `<author>` | stored in `data.author` |
| secondary link | `<atom:link rel="related" href="…" title="…"/>` | `<link rel="related" href="…" title="…"/>` | a second link beside the primary one, labelled with its title and its destination host |

## A secondary link

An item can carry one link besides its primary one: an official store page next
to a free browser demo, the paper behind a story, the product a review covers.
Declare it on purpose with `rel="related"`; a link that only appears inside the
description is never promoted to one.

RSS 2.0 (declare the Atom namespace on `<rss>`):

```xml
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <item>
      <title>Six Little Bites · Glorious Gulp</title>
      <link>https://example.com/glorious-gulp/six-little-bites/</link>
      <atom:link rel="related"
                 href="https://play.google.com/store/apps/details?id=com.example.gulp"
                 title="Get Glorious Gulp on Google Play"/>
    </item>
  </channel>
</rss>
```

Atom:

```xml
<entry>
  <link rel="alternate" href="https://example.com/glorious-gulp/six-little-bites/"/>
  <link rel="related" href="https://play.google.com/store/apps/details?id=com.example.gulp"
        title="Get Glorious Gulp on Google Play"/>
</entry>
```

The rules:

- One per item: the first `rel="related"` link with an `http` or `https`
  address that differs from the primary link. Any others are ignored.
- `title` is optional, plain text, and cut to 80 characters. Without it the link
  is labelled with its host alone. The destination host is always shown after
  the title, so readers see where the link goes.
- Attribute values must be in double quotes.
- It is stored on the item as `data.related` (`{ url, title }`) and returned by
  the API and MCP like the rest of `data`. Items without one have no `related`
  key.
- The primary `<link>` keeps doing what it did; the secondary link never
  replaces it.

The link appears from the next fetch after it is added to the feed. Sources are
fetched every 15 minutes.
