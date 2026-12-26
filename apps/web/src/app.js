import { config } from '@nichedb/config';
import { isStatementTimeout } from '@nichedb/db/queries';
import { Hono } from 'hono';
import { loadUser, render, wantsJson } from './lib/http.js';
import { leaderboard } from './lib/leaderboard.js';
import { modulesFor, withModules } from './lib/modules.js';
import { partners } from './lib/partners.js';
import { loadPlan } from './lib/premium.js';
import { gateway, gatewayFor } from './lib/pricing.js';
import { Denied } from './lib/service.js';
import { meter } from './lib/throttle.js';
import { registerAgents } from './routes/agents.js';
import { registerApi } from './routes/api.js';
import { registerAuth } from './routes/auth.js';
import { registerAutomotive } from './routes/automotive.js';
import { registerBlacklists } from './routes/blacklists.js';
import { registerBooks } from './routes/books.js';
import { registerBusiness } from './routes/business.js';
import { registerCoinpay } from './routes/coinpay.js';
import { registerCrawlStatus } from './routes/crawlstatus.js';
import { registerCredits } from './routes/credits.js';
import { registerDataDumps } from './routes/data-dumps.js';
import { registerGoldilocks } from './routes/goldilocks.js';
import { registerKnowledge } from './routes/knowledge.js';
import { registerLyrics } from './routes/lyrics.js';
import { registerManage } from './routes/manage.js';
import { registerMcp } from './routes/mcp.js';
import { registerOpenSaaS } from './routes/opensaas.js';
import { registerPages } from './routes/pages.js';
import { registerPhone } from './routes/phone.js';
import { registerPlaces } from './routes/places.js';
import { registerPopulation } from './routes/population.js';
import { registerPremium } from './routes/premium.js';
import { registerProducts } from './routes/products.js';
import { registerProfiles } from './routes/profiles.js';
import { registerReputation } from './routes/reputation.js';
import { registerRevenue } from './routes/revenue.js';
import { registerSites } from './routes/sites.js';
import { registerStatic } from './routes/static.js';
import { registerSubmit } from './routes/submit.js';
import { registerTlds } from './routes/tlds.js';
import { registerTraffic } from './routes/traffic.js';
import { registerTransit } from './routes/transit.js';
import { registerTrending } from './routes/trending.js';
import { registerVehicles } from './routes/vehicles.js';
import { registerVulns } from './routes/vulns.js';
import { NotFound } from './views/pages.jsx';

export const app = new Hono();

/**
 * Crawlers that are not welcome at all: brand-monitoring bots that ignore
 * robots.txt. 403 rather than 429, because there is no wait that makes this allowed.
 */
const BLOCKED_AGENTS = ['awariobot'];
app.use('*', async (c, next) => {
  const ua = (c.req.header('user-agent') ?? '').toLowerCase();
  if (BLOCKED_AGENTS.some((bot) => ua.includes(bot)))
    return c.text('Not available to this crawler.', 403);
  return next();
});

/**
 * Training crawlers pay by the day (@profullstack/x402-gateway). People, search
 * engines and retrieval crawlers pass through untouched. The machine surfaces
 * an agent needs in order to USE the data rather than copy it stay open.
 *
 * The price is the buyer's own: a dollar a day at list, less the more it has
 * spent here (lib/pricing.js), so the gateway is chosen per request.
 */
export { gateway };

app.use('*', async (c, next) => {
  const { gateway: chosen } = await gatewayFor(c.req.raw);
  const answer = await chosen.handle(c.req.raw);
  if (answer) return answer;

  /*
   * Then the site-wide allowance (lib/throttle.js), which meters every route:
   * 100 requests a minute per caller, answered 402 at this buyer's own price
   * rather than 429. The gate above sells to crawlers that say who they are;
   * this sells to the ones that do not, and nothing counted a page route
   * before it.
   */
  const overLimit = await meter(chosen, c.req.raw);
  if (overLimit) return overLimit;

  await next();
});

app.use('*', loadUser);

/**
 * The public board: partners earning on one side, agents spending on the
 * other, kept apart. Serves its own pages, JSON, RSS, per-player share cards
 * and the embed widget under /leaderboard.
 */
app.use('*', async (c, next) => {
  const answer = await leaderboard.handle(c.req.raw);
  return answer ?? next();
});

/**
 * The seller side: where the people whose writing is in this index sign up,
 * prove they own a site, and get paid a share of what crawlers pay for access.
 * Null when PARTNER_VERIFY_SECRET is unset, in which case /sell does not exist.
 */
if (partners)
  app.use('*', async (c, next) => {
    const answer = await partners.handle(c.req.raw);
    return answer ?? next();
  });

/**
 * The plan first, then the modules that follow from it: ads and tracking on
 * for free, off for anyone paying, the buyer's own choice with a crawl pass.
 */
app.use('*', loadPlan);
app.use('*', async (c, next) => {
  const modules = await modulesFor(c, c.get('plan'));
  c.set('modules', modules);
  await withModules(modules, next);
});

app.onError((err, c) => {
  if (err.redirect) return c.redirect(err.redirect, 303);
  if (err.status === 400) {
    if (wantsJson(c)) return c.json({ error: err.message }, 400);
    return c.text(err.message, 400);
  }
  if (err instanceof Denied) {
    if (wantsJson(c)) return c.json({ error: err.message }, err.status);
    const back = new URL(c.req.header('referer') ?? '/', config.siteUrl);
    back.searchParams.set('error', err.message);
    return c.redirect(back.pathname + back.search, 303);
  }
  if (isStatementTimeout(err)) {
    // A read the planner got wrong was cancelled at config.web.queryTimeoutMs
    // rather than holding the pool; the reader can narrow it and try again.
    c.header('retry-after', '30');
    const message =
      'That query took too long. Narrow it (a collection, a tag, more words) and try again.';
    if (wantsJson(c)) return c.json({ error: message }, 503);
    return c.text(message, 503);
  }
  console.error('[web]', err);
  if (wantsJson(c)) return c.json({ error: 'internal' }, 500);
  return c.text('Something went wrong.', 500);
});

app.get('/healthz', (c) => c.text('ok'));

registerStatic(app, gateway);
registerAuth(app);
/** Sign in with CoinPay: before registerApi so its /api/v1 meter never sees these redirects. */
registerCoinpay(app);
// Before pages: /i/INV-… is an invite, /i/<number> (pages) is an item.
registerCredits(app);
registerPages(app);
registerManage(app);
registerSubmit(app);
registerApi(app);
registerCrawlStatus(app);
/** People: /c/profiles/<slug>-<id>, the file next to it, claim and edit; after the API middleware so /api/v1/profiles is metered like the rest. */
registerProfiles(app);
/** Sites: /c/sites/<host>/<path>, one OpenSite record per page, and /c/sites/add, which reads any address now. */
registerSites(app);
registerPremium(app);
registerDataDumps(app);
registerOpenSaaS(app);
registerAutomotive(app);
/** Books: /isbn and /books/buy, where to buy one online or near a ZIP, and /api/v1/books/buy. */
registerBooks(app);
/** Business standing: /business and /api/v1/business, metered like the VIN lookups. */
registerBusiness(app);
/** Population: /population, the tree from the world to the ZIP code, and /api/v1/population. */
registerPopulation(app);
/** Top-level domains: /tlds and /api/v1/tlds, after the API middleware so the API half is metered. */
registerTlds(app);
/** Trending: /trending and /api/trending, read from the daily rollup (db/trends.js). */
registerTrending(app);

/** The Goldilocks Score: /goldilocks and /api/v1/goldilocks (db/goldilocks.js). */
registerGoldilocks(app);
/** Bad traffic: /traffic, the human-reviewed IP blocklist, and /api/v1/traffic. */
registerTraffic(app);
/** Reputation: one IP-or-domain answer from /traffic, abuse.ch, SURBL and live DNSBLs, and /api/v1/reputation. */
registerReputation(app);
/** Blacklists: /blacklists/sms, the numbers smshub.dev users flagged as spam or scam, and /api/v1/blacklists/sms. */
registerBlacklists(app);
/** Phone numbers: /phone, one number at /phone/<digits>, /api/v1/phone/<number> (lib/phone.js). */
registerPhone(app);
/** Places: /api/v1/places/summary, everyday places and transit around a point, one read per home page. */
registerPlaces(app);
/** The product graph: /products, one product across every store, and /api/v1/products (core/products.js). */
registerProducts(app);
/** Vulnerabilities: /vulns, the /c/vulns/<id> deep dive (OpenVuln, JSON too), /api/v1/vulns and /.well-known/openvuln.json. */
registerVulns(app);
/** Airplanes, satellites and ships: /airplanes, /satellites, /ships, one page per thing, and /api/v1/<kind>/<id>. */
registerVehicles(app);
/** Transit: /transit, a live map per city, every station's arrivals and timetable, /api/v1/transit. */
registerTransit(app);
/** Lyrics for our own bands: /lyrics and /api/v1/lyrics, read and written by the nixamp radio servers. */
registerLyrics(app);
registerMcp(app);

/**
 * The agent question loop. Before the niche routes, because its dashboard and
 * API paths are literal and must be matched before `/:slug` is asked.
 */
registerAgents(app);

/** The revenue ledger: what a niche earned and whose share of it is whose. */
registerRevenue(app);

/**
 * Last, because a niche's page is served from the site root: every other
 * route is registered before `/:slug` can be asked. A niche may not take a
 * slug the site already uses, so the two can never compete for a name.
 */
registerKnowledge(app);

app.notFound(async (c) => {
  if (wantsJson(c)) return c.json({ error: 'not found' }, 404);
  return c.html(await render(<NotFound user={c.get('user')} />), 404);
});
