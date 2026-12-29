import { config } from '@nichedb/config';
import { appIconFor, themeFor } from '@nichedb/premium';
import { bundledTemplate, latestTemplate, renderFooter } from '@profullstack/footer';
import { raw } from 'hono/html';
import { assetUrl } from '../lib/asset-version.js';
import { currentModules } from '../lib/modules.js';
import { clamp, ldJson } from '../lib/seo.js';

const faviconFor = (user) => {
  const icon = appIconFor({ plan: currentModules().plan, icon: user?.premium_icon });
  return assetUrl(icon === 'logo.svg' ? 'favicon.svg' : icon);
};

/**
 * The single HTML shell. Every page renders through here.
 *
 * The theme and the icon are a member's, and both go through the domain
 * package rather than being read straight off the user row: a stored theme
 * belonging to a membership that has lapsed resolves back to the default, so
 * the appearance a page gets is always one the reader is currently entitled
 * to. The same call is what makes an unknown value impossible to render.
 */
/*
 * @profullstack/footer (copyright and the webring), rendered on the server from
 * the package's @latest template. Rendered synchronously from the last template
 * fetched (refreshed in the background, cached an hour by the package): Layout
 * is a sync component, and the x402 gateway's crawl page renders it without await.
 */
/** Pages that carry no ad unit: the homepage and the legal pages. */
const NO_AD_PAGES = new Set(['/', '/privacy', '/terms']);

const FOOTER = {
  site: 'https://nichedb.dev/',
  links: [
    { label: 'About', href: '/about' },
    { label: 'Privacy', href: '/privacy' },
    { label: 'Terms', href: '/terms' },
    { label: 'API', href: '/docs/api' },
    { label: 'CLI', href: '/docs/cli' },
    { label: 'MCP', href: '/docs/mcp' },
    { label: 'Premium', href: '/premium' },
    { label: 'Status', href: '/crawlstatus' },
    { label: 'Code', href: 'https://github.com/profullstack/niche-db' },
  ],
  tagline: "Times are shown in your device's time zone.",
};
let footerTemplate = bundledTemplate;
const refreshFooterTemplate = () =>
  latestTemplate().then(
    (t) => {
      footerTemplate = t;
    },
    () => {},
  );
refreshFooterTemplate();

const ProfullstackFooter = () => {
  refreshFooterTemplate();
  return raw(renderFooter(footerTemplate, FOOTER));
};

const DEFAULT_DESCRIPTION =
  'An open, ever-growing database of real-time data. Follow a feed, get told. Web, RSS, API, CLI and MCP.';

/** The one description every tag about this page carries, cut to what a result shows. */
const descriptionOf = (props) => clamp(props.description) || DEFAULT_DESCRIPTION;

export const Layout = (props) => (
  <html
    lang="en"
    data-theme={themeFor({ plan: currentModules().plan, theme: props.user?.premium_theme })}
  >
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <title>
        {props.title
          ? `${props.title} · ${config.siteName}`
          : `${config.siteName} — sources in, feeds out`}
      </title>
      <meta name="description" content={descriptionOf(props)} />
      <meta name="theme-color" content="#12161f" />
      {/* A page that may be listed may be quoted at length and shown with its picture. */}
      <meta
        name="robots"
        content={
          props.noindex
            ? 'noindex'
            : 'max-snippet:-1, max-image-preview:large, max-video-preview:-1'
        }
      />
      <link rel="manifest" href="/manifest.webmanifest" />
      <link
        rel="icon"
        type="image/x-icon"
        sizes="16x16 32x32"
        href={assetUrl('icons/favicon.ico')}
      />
      <link rel="icon" type="image/png" sizes="32x32" href={assetUrl('icons/favicon-32.png')} />
      <link rel="icon" type="image/png" sizes="16x16" href={assetUrl('icons/favicon-16.png')} />
      <link rel="icon" type="image/svg+xml" sizes="any" href={faviconFor(props.user)} />
      {[180, 152, 144, 120, 76].map((s) => (
        <link
          key={s}
          rel="apple-touch-icon"
          sizes={`${s}x${s}`}
          href={assetUrl(`icons/apple-touch-icon-${s}x${s}.png`)}
        />
      ))}
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
      <meta name="apple-mobile-web-app-title" content={config.siteName} />
      <meta name="mobile-web-app-capable" content="yes" />
      <link
        rel="alternate"
        type="application/rss+xml"
        title={`${config.siteName} — everything`}
        href="/f/everything.rss"
      />
      {props.feedUrl ? (
        <link
          rel="alternate"
          type="application/rss+xml"
          title={props.feedTitle ?? 'This feed'}
          href={props.feedUrl}
        />
      ) : null}
      <link rel="stylesheet" href={assetUrl('styles.css')} />
      {props.canonical ? (
        <link rel="canonical" href={`${config.siteUrl}${props.canonical}`} />
      ) : null}
      {props.openprofile ? <link rel="openprofile" href={props.openprofile} /> : null}
      <meta property="og:site_name" content={config.siteName} />
      <meta property="og:title" content={props.title ?? config.siteName} />
      <meta property="og:type" content={props.ogType ?? 'website'} />
      {props.canonical ? (
        <meta property="og:url" content={`${config.siteUrl}${props.canonical}`} />
      ) : null}
      <meta property="og:description" content={descriptionOf(props)} />
      {props.ogType === 'article' && props.published ? (
        <meta property="article:published_time" content={props.published} />
      ) : null}
      {props.ogType === 'article' && props.modified ? (
        <meta property="article:modified_time" content={props.modified} />
      ) : null}
      {/* A page with a picture of its own (an item's, a site record's) shows it; every other page shows the mark. */}
      <meta
        property="og:image"
        content={props.image ?? `${config.siteUrl}/icons/icon-512x512.png`}
      />
      <meta
        name="twitter:card"
        content={props.image && props.imageWide ? 'summary_large_image' : 'summary'}
      />
      <meta name="twitter:title" content={props.title ?? config.siteName} />
      <meta name="twitter:description" content={descriptionOf(props)} />
      <meta
        name="twitter:image"
        content={props.image ?? `${config.siteUrl}/icons/icon-512x512.png`}
      />
      {/* schema.org for the page (lib/seo.js). ldJson leaves nothing that could close the tag. */}
      {props.jsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: ldJson(props.jsonLd) }}
        />
      ) : null}
      {config.analytics.enabled && currentModules().tracking ? (
        <script
          src="https://crawlproof.com/stats.js"
          data-site={config.analytics.crawlproofSite}
          async
        />
      ) : null}
      {/* WebMCP (@profullstack/webmcp): site_info, open_page, search_site and this
          site's /mcp tools for the AI agent in the visitor's browser. No-op without WebMCP. */}
      <script
        type="module"
        data-webmcp=""
        src="https://cdn.jsdelivr.net/npm/@profullstack/webmcp@0/src/embed.js"
        data-mcp="/mcp"
        data-mcp-exclude="add_source,run_source,delete_webhook,rotate_webhook_secret"
        data-search-api="/api/v1/search?q={query}&limit={limit}"
        data-pages='{"feeds":"/feeds","mcp_servers":"/c/mcp","profiles":"/profiles","tlds":"/tlds","traffic":"/traffic","submit":"/submit","premium":"/premium"}'
      />
    </head>
    <body
      data-tz={props.user?.timezone ?? null}
      data-known-tz={props.user ? (props.user.timezone ?? 'UTC') : null}
    >
      <a class="skip" href="#main">
        Skip to content
      </a>
      <header class="topbar">
        <a class="brand" href="/">
          <img
            src={assetUrl(
              appIconFor({ plan: currentModules().plan, icon: props.user?.premium_icon }),
            )}
            alt=""
            width="56"
            height="56"
          />
          <span>{config.siteName}</span>
        </a>
        <search class="topsearch">
          <form method="get" action="/search">
            <label class="visually-hidden" for="q">
              Search
            </label>
            <input
              id="q"
              type="search"
              name="q"
              value={props.q ?? ''}
              placeholder="Search everything"
              autocomplete="off"
              enterkeyhint="search"
            />
            <button type="submit" class="ghost">
              Go
            </button>
          </form>
        </search>
        <nav>
          <a href="/sources">Sources</a>
          <a href="/feeds">Feeds</a>
          <a href="/trending">Trending</a>
          <a href="/goldilocks">Goldilocks</a>
          <a href="/submit">Submit a feed</a>
          <a href="/vin">VIN</a>
          <a href="/isbn">ISBN</a>
          <a href="/business">Business</a>
          <a href="/phone">Phone</a>
          <a href="/tlds">TLDs</a>
          <a href="/airplanes">Airplanes</a>
          <a href="/satellites">Satellites</a>
          <a href="/ships">Ships</a>
          <a href="/trains">Trains</a>
          <a href="/transit">Transit</a>
          <a href="/traffic">Bad IPs</a>
          {props.user?.role === 'admin' || props.user?.moderates ? (
            <a href="/admin/submissions">Queue</a>
          ) : null}
          {props.user ? <a href="/following">Following</a> : null}
          <a href="/docs/api">API</a>
          {currentModules().premium ? (
            <a href="/lounge">Lounge</a>
          ) : (
            <a class="premium-link" href="/premium">
              Premium · ${(config.premium.dayCents / 100).toFixed(2)}/day
            </a>
          )}
          {props.user ? (
            <a href="/settings">Settings</a>
          ) : (
            <a class="cta" rel="nofollow" href="/login">
              Sign in
            </a>
          )}
        </nav>
      </header>

      <main id="main" class={props.wide ? 'wide' : ''}>
        {/* Top of the content, never down by the footer. Put the ad-free offer
            beside the ad it removes. The homepage carries no ad. */}
        {config.ads.enabled && currentModules().ads && !NO_AD_PAGES.has(props.canonical) ? (
          <aside class="ad-slot">
            <div data-cp-ad data-slot={config.ads.slot} data-format="text_link" />
            <p class="small muted upsell">
              Ads and the tracker pay for the free tier.{' '}
              <a href="/premium?from=ad#plans">
                Premium turns both off for ${(config.premium.dayCents / 100).toFixed(2)} a day
              </a>
              .
            </p>
          </aside>
        ) : null}
        {props.children}
      </main>

      {/* Links and site details are part of the shared Profullstack footer. */}
      <ProfullstackFooter />

      <script src={assetUrl('vendor-webauthn.js')} defer />
      <script src={assetUrl('app.js')} defer />
      {config.ads.enabled && currentModules().ads ? (
        <script src="https://crawlproof.com/ad.js" async />
      ) : null}
    </body>
  </html>
);
