import { config } from '@nichedb/config';
import { geoQueryFields } from '@nichedb/core/geo';
import { profilePath } from '@nichedb/core/profiles';
import { goldilocksFresh } from '@nichedb/db/goldilocks';
import * as premiumDb from '@nichedb/db/premium';
import * as profiles from '@nichedb/db/profiles';
import * as q from '@nichedb/db/queries';
import { awardKinds } from '@nichedb/premium';
import { feedAd } from '../lib/ads.js';
import { cached, isProUser, render, requireUser, wantsJson } from '../lib/http.js';
import { currentModules } from '../lib/modules.js';
import { entitlementsOf, planOf } from '../lib/premium.js';
import { buildJsonFeed, buildRss } from '../lib/rss.js';
import { scannerContextOptions } from '../lib/scanner-context.js';
import { allowedEnrichers } from '../lib/serialize.js';
import { canEditFeed } from '../lib/service.js';
import { Privacy, Terms } from '../views/legal.jsx';
import {
  About,
  CollectionPage,
  FeedPage,
  Following,
  ItemPage,
  Landing,
  SearchPage,
} from '../views/pages.jsx';
import { PoliceCoveragePage } from '../views/police-coverage.jsx';
import { pricingRedirect } from './pricing.js';

/**
 * What a free reader gets where a members-only collection would be.
 *
 * A 402 rather than a 404: the thing exists, it is not theirs yet, and a page
 * that pretends it is not there cannot sell them the thing that would open it.
 */
function earlyAccessWall(c, subject) {
  const price = `$${(config.premium.dayCents / 100).toFixed(2)} a day`;
  const name = subject.name ?? subject.title ?? 'This';
  if (wantsJson(c))
    return c.json(
      {
        error: `${name} is open to members first.`,
        premium: { price, url: `${config.siteUrl}/premium` },
      },
      402,
    );
  return c.redirect(
    `/premium?notice=${encodeURIComponent(`${name} is in early access — members see it first (${price}).`)}`,
    303,
  );
}

export function registerPages(app) {
  app.get('/', async (c) =>
    cached(c, 'home', async () => {
      const [stats, collections, latest, feeds] = await Promise.all([
        q.siteStats(),
        q.listCollections(),
        q.recentItems({ limit: 30 }),
        q.listFeeds(),
      ]);
      return render(
        <Landing
          user={c.get('user')}
          stats={stats}
          collections={collections.filter(
            (col) => !col.early_access || entitlementsOf(c).plan !== 'free',
          )}
          latest={latest}
          feeds={feeds}
        />,
      );
    }),
  );

  // The address people say out loud for the webrings directory. The collection
  // itself lives under /c like every other one, so this only ever forwards.
  app.get('/crimes', (c) => c.redirect(`/c/crime${new URL(c.req.url).search}`, 302));
  app.get('/scanners', (c) => {
    const params = new URL(c.req.url).searchParams;
    params.set('kind', 'scanner-stream');
    return c.redirect(`/c/crime?${params}`, 302);
  });
  app.get('/rings', (c) => c.redirect('/c/webrings', 301));
  // Prices are on /pro; see ./pricing.js.
  app.get('/pricing', pricingRedirect);

  app.get('/c/crime/coverage', async (c) =>
    c.html(
      await render(
        <PoliceCoveragePage
          user={c.get('user')}
          search={(c.req.query('q') ?? '').slice(0, 100)}
          minimum={c.req.query('min') === '100000' ? 100000 : 50000}
          pending={c.req.query('pending') === '1'}
        />,
      ),
    ),
  );

  app.get('/c/:slug', async (c) => {
    const collection = await q.getCollection(c.req.param('slug'));
    if (!collection) return c.notFound();
    // Early access is a real gate, not a label: a collection being built is
    // readable by members and by nobody else until it is opened.
    if (collection.early_access && entitlementsOf(c).plan === 'free')
      return earlyAccessWall(c, collection);
    const geo = geoQueryFields(c.req.query());
    const offset = Math.min(10000, Math.max(0, Math.floor(Number(c.req.query('offset')) || 0)));
    const tag = c.req.query('tag') ?? null;
    const kind = c.req.query('kind') ?? null;
    const before = Number(c.req.query('before')) || null;
    const key = `c:${collection.slug}:${tag ?? ''}:${kind ?? ''}:${before ?? ''}:${JSON.stringify(geo)}:${offset}`;
    return cached(c, key, async () => {
      const pseudo = {
        collection_id: collection.id,
        query: { ...geo, tags: tag ? [tag] : [], kinds: kind ? [kind] : [] },
      };
      // The counts, kinds and tags are the worker's stored row: counting a
      // large collection live took ten seconds and held the pool for every
      // crawler page. Only a collection the worker has not reached yet is
      // counted here.
      const stored = await q.storedCollectionStats(collection.id);
      const [stats, sources, feeds, latest, upcoming, kinds, tags] = await Promise.all([
        stored ?? q.collectionStats(collection.id),
        q.listSources({ collectionId: collection.id }),
        q.listFeeds({ collectionId: collection.id }),
        q.feedItems(pseudo, {
          limit: 50,
          beforeId: before,
          offset,
          timeoutMs: config.web.queryTimeoutMs,
        }),
        before || tag || kind || Object.keys(geo).length
          ? []
          : q.upcomingItems({
              collectionId: collection.id,
              days: 14,
              limit: 8,
              timeoutMs: config.web.queryTimeoutMs,
            }),
        stored ? stored.kinds : q.kindsForCollection(collection.id),
        stored ? stored.tags : q.topTags(collection.id),
      ]);
      return render(
        <CollectionPage
          user={c.get('user')}
          collection={collection}
          stats={stats}
          sources={sources}
          feeds={feeds}
          latest={latest}
          upcoming={upcoming}
          kinds={kinds}
          tags={tags}
          geo={geo}
          offset={offset}
          tag={tag}
          kind={kind}
        />,
      );
    });
  });

  /** A feed page, or its RSS / JSON Feed rendering by extension. */
  app.get('/f/:slug', async (c) => {
    const raw = c.req.param('slug');
    const m = raw.match(/^(.+)\.(rss|xml|json)$/);
    const slug = m ? m[1] : raw;
    const feed =
      slug === 'everything'
        ? {
            id: 0,
            slug: 'everything',
            name: `${config.siteName}: everything`,
            collection_slug: null,
            query: {},
            public: true,
            follower_count: 0,
          }
        : await q.getFeed(slug);
    if (!feed) return c.notFound();
    const user = c.get('user');
    if (!feed.public && !canEditFeed(user, feed)) return c.notFound();
    const geo = geoQueryFields(c.req.query());
    const offset = Math.min(10000, Math.max(0, Math.floor(Number(c.req.query('offset')) || 0)));
    const before = Number(c.req.query('before')) || null;
    const items =
      feed.id === 0
        ? await q.recentItems({
            ...geo,
            limit: 100,
            beforeId: before,
            offset,
            timeoutMs: config.web.queryTimeoutMs,
          })
        : await q.feedItems(feed, {
            ...geo,
            limit: m ? 100 : 50,
            beforeId: before,
            offset,
            timeoutMs: config.web.queryTimeoutMs,
          });

    if (m) {
      // A free feed carries one sponsored item at the top; Pro and paid
      // readers that switched ads off get the items alone.
      const ad = currentModules().ads ? await feedAd() : null;
      const args = {
        title: feed.name,
        link: `${config.siteUrl}/f/${feed.slug}`,
        description: feed.description,
        selfUrl: `${config.siteUrl}/f/${feed.slug}.${m[2]}${new URL(c.req.url).search}`,
        items: ad ? [ad, ...items] : items,
        siteUrl: config.siteUrl,
      };
      c.header('cache-control', 'public, max-age=300');
      if (m[2] === 'json') {
        c.header('content-type', 'application/feed+json; charset=utf-8');
        return c.body(JSON.stringify(buildJsonFeed(args), null, 2));
      }
      c.header('content-type', 'application/rss+xml; charset=utf-8');
      return c.body(buildRss(args));
    }
    if (feed.id === 0) return c.redirect('/', 303);

    const key = `f:${feed.slug}:${before ?? ''}:${JSON.stringify(geo)}:${offset}`;
    return cached(c, key, async () => {
      const following = user ? await q.isFollowing({ userId: user.id, feedId: feed.id }) : false;
      const follow = following ? await q.getFollow({ userId: user.id, feedId: feed.id }) : null;
      return render(
        <FeedPage
          user={user}
          feed={feed}
          geo={geo}
          offset={offset}
          items={items}
          following={following}
          follow={follow}
          canEdit={canEditFeed(user, feed)}
          query={q.feedQuery(feed)}
          enrichers={allowedEnrichers(feed)}
          notice={c.req.query('notice')}
          error={c.req.query('error')}
        />,
      );
    });
  });

  app.get('/i/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id)) return c.notFound();
    const item = await q.getItem(id);
    if (!item) return c.notFound();
    // A row that stands for a person is read on the person's own page.
    const personId = profiles.profileIdOfItem(item);
    if (personId && item.collection_slug === 'profiles') {
      const p = await profiles.getProfile(personId);
      if (p) return c.redirect(profilePath(p), 302);
    }
    if (item.early_access && entitlementsOf(c).plan === 'free') return earlyAccessWall(c, item);
    const user = c.get('user');
    const contextOptions =
      item.kind === 'scanner-stream' ? scannerContextOptions(c.req.query()) : {};
    const nearby =
      item.kind === 'scanner-stream'
        ? await q.nearbyCrime(item, { ...contextOptions, limit: 10 })
        : null;
    const [score, counts, balance] = await Promise.all([
      goldilocksFresh(item).catch(() => null),
      premiumDb.awardCounts({ targetType: 'item', targetId: id }).catch(() => []),
      user ? premiumDb.creditBalance(user.id).catch(() => 0) : Promise.resolve(0),
    ]);
    return cached(
      c,
      `i:${id}:${JSON.stringify(contextOptions)}`,
      () =>
        render(
          <ItemPage
            user={user}
            item={item}
            goldilocks={score}
            nearby={nearby}
            contextOptions={contextOptions}
            plan={planOf(c)}
            awardCounts={counts}
            awards={awardKinds()}
            balance={balance}
            enrichers={allowedEnrichers({ collection_slug: item.collection_slug })}
          />,
        ),
      600,
    );
  });

  app.get('/search', async (c) => {
    const term = (c.req.query('q') ?? '').trim().slice(0, 200);
    const collectionSlug = c.req.query('collection') || null;
    const collections = await q.listCollections();
    const col = collectionSlug ? collections.find((x) => x.slug === collectionSlug) : null;
    let results = [];
    let timedOut = false;
    if (term) {
      try {
        results = await q.searchItems(term, {
          ...geoQueryFields(c.req.query()),
          collectionId: col?.id ?? null,
          limit: 50,
          timeoutMs: config.web.queryTimeoutMs,
        });
      } catch (err) {
        // The page still renders, with the form and a word on what to change.
        if (!q.isStatementTimeout(err)) throw err;
        timedOut = true;
      }
    }
    return c.html(
      await render(
        <SearchPage
          user={c.get('user')}
          q={term}
          results={results}
          collections={collections}
          collection={collectionSlug}
          timedOut={timedOut}
        />,
      ),
    );
  });

  app.get('/following', async (c) => {
    const user = requireUser(c);
    const [follows, items] = await Promise.all([q.listFollows(user.id), q.followedItems(user.id)]);
    return c.html(await render(<Following user={user} follows={follows} items={items} />));
  });

  app.get('/privacy', async (c) => c.html(await render(<Privacy user={c.get('user')} />)));
  app.get('/terms', async (c) => c.html(await render(<Terms user={c.get('user')} />)));

  app.get('/about', async (c) =>
    c.html(await render(<About user={c.get('user')} stats={await q.siteStats()} />)),
  );

  app.get('/pro', async (c) => {
    const { ProPage } = await import('../views/pages.jsx');
    const { priceFor } = await import('@nichedb/payments/referrals');
    const { sql } = await import('@nichedb/db');
    const user = c.get('user');
    const price = user
      ? await priceFor(sql, {
          userId: user.id,
          referredBy: user.referred_by,
          amountCents: config.membership.priceCents,
        })
      : { amountCents: config.membership.priceCents, discountCents: 0 };
    return c.html(
      await render(
        <ProPage
          user={user}
          pro={await isProUser(user)}
          enabled={config.membership.enabled}
          price={price}
          notice={c.req.query('notice')}
          error={c.req.query('error')}
        />,
      ),
    );
  });
}
