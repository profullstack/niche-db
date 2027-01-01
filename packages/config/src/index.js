/**
 * One place that reads the environment, so no other module ever touches process.env.
 *
 * Everything is read once at import. A missing *required* variable throws here, at
 * boot, rather than at the moment somebody clicks something.
 */

function req(name, fallback) {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required env var ${name}`);
  return v;
}
const opt = (name, fallback = '') => process.env[name] ?? fallback;
const num = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`env ${name} must be a number, got ${raw}`);
  return n;
};
const bool = (name, fallback) => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === '1' || raw.toLowerCase() === 'true';
};
const list = (name, fallback = '') =>
  opt(name, fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  env: opt('NODE_ENV', 'development'),
  isProd: opt('NODE_ENV', 'development') === 'production',

  /** Railway injects PORT. Never hardcode it. */
  port: num('PORT', 3000),

  /** Public origin. Passkey rpID is derived from this, so changing it invalidates
   *  every credential already registered. */
  siteUrl: opt('SITE_URL', 'http://localhost:3000').replace(/\/$/, ''),
  siteName: opt('SITE_NAME', 'NicheDB'),

  /** No fallback, deliberately: a service deployed without it should say so at boot. */
  databaseUrl: req('DATABASE_URL'),
  redisUrl: opt('REDIS_URL', 'redis://localhost:6379'),

  /** Which roles this process runs. One service runs "web,worker"; splitting them
   *  later is a variable change, not a code change. */
  roles: list('ROLES', 'web,worker'),

  /**
   * Who may do what.
   *
   * The first account ever created is an admin; so is any address listed here
   * the moment it signs in. Admins manage the system collections and sources.
   * Everyone signed in may create feeds. Adding a SOURCE -- something that
   * makes this deployment fetch from a third party on a schedule -- is admins
   * and Pro members unless OPEN_SOURCES lets everyone.
   */
  adminEmails: list('ADMIN_EMAILS').map((e) => e.toLowerCase()),
  openSources: bool('OPEN_SOURCES', false),

  /** Sent in the User-Agent to upstreams that ask who is calling (SEC does). */
  contactEmail: opt('CONTACT_EMAIL', ''),

  ingest: {
    /** How often the scheduler asks "is any source due". */
    tickSeconds: num('INGEST_TICK_SECONDS', 60),
    /** Sources fetched at once. Upstreams are rate limited individually inside adapters. */
    concurrency: num('INGEST_CONCURRENCY', 3),
    /**
     * Ceiling on one batch write of items. Not a tuning knob so much as a
     * fuse: a batch that cannot finish in this long has hit something
     * pathological, and a cancelled batch is retried while a wedged one pins
     * the xmin horizon and blocks every deploy behind it.
     */
    writeTimeoutMs: num('INGEST_WRITE_TIMEOUT_MS', 10 * 60_000),
    /** Wall-clock ceiling on one run; a run past this records what it has and stops. */
    runDeadlineMs: num('INGEST_RUN_DEADLINE_MS', 4 * 60_000),
    /** Detail lookups an adapter may spend per run (appdetails, package docs...). */
    budget: num('INGEST_DETAIL_BUDGET', 150),
    /** Sweep every enabled source on boot regardless of next_run_at. */
    onBoot: bool('INGEST_ON_BOOT', false),
    /**
     * Where bulk dumps land on disk (a multi-gigabyte tarball, the file it
     * inflates to). Empty means the OS temp dir, which is ephemeral; point it at
     * a mounted volume so a redeploy mid-walk does not re-download everything.
     */
    dataDir: opt('INGEST_DATA_DIR', ''),
  },

  enrich: {
    /** Enrichment runs after ingest: videos, Wikipedia, repo stats, company profiles. */
    enabled: bool('ENRICH', true),
    /** How often the worker looks for un-enriched items. */
    tickSeconds: num('ENRICH_TICK_SECONDS', 90),
    /** Items considered per tick. Each enricher also caps itself per run. */
    perRun: num('ENRICH_PER_RUN', 40),
    /** Of those, at most this many from any one collection, so a source that lands a thousand rows at once cannot starve the others. */
    perCollection: num('ENRICH_PER_COLLECTION', 8),
    /** Optional: the YouTube Data API key; without it the public results page is read. */
    youtubeKey: opt('YOUTUBE_API_KEY'),
    /** Optional: Semantic Scholar key for a higher rate. */
    s2Key: opt('S2_API_KEY'),
  },

  stats: {
    /** How often the worker looks for collections whose stored counts have gone stale. */
    tickSeconds: num('STATS_TICK_SECONDS', 300),
    /** A collection's counts are never recomputed before they are this old. */
    staleSeconds: num('STATS_STALE_SECONDS', 1800),
    /** Past that, a collection rests this many times as long as its last count took... */
    restFactor: num('STATS_REST_FACTOR', 400),
    /** ...but never longer than this. */
    maxStaleSeconds: num('STATS_MAX_STALE_SECONDS', 86_400),
    /** A pass takes on no new collection after this long. */
    budgetMs: num('STATS_BUDGET_MS', 8 * 60_000),
    /** One collection's counts are abandoned after this long, so a pass never wedges. */
    statementTimeoutMs: num('STATS_STATEMENT_TIMEOUT_MS', 900_000),
  },

  /**
   * GIN pending lists, merged on a schedule so no INSERT is handed the bill.
   * See packages/db/src/gin-maintenance.js: with fastupdate on, whichever
   * backend fills the pending list merges it, which is how an ingest insert
   * ends up stalled for hours on a 6.6 GB index.
   */
  maintenance: {
    /** How often the pending lists are merged. Little and often is the point. */
    ginTickSeconds: num('GIN_TICK_SECONDS', 120),
    /** One index's clean is abandoned after this long; the next tick resumes it. */
    ginStatementTimeoutMs: num('GIN_STATEMENT_TIMEOUT_MS', 5 * 60_000),
  },

  feeds: {
    /** How often followed feeds are checked for new items. */
    scanSeconds: num('FEED_SCAN_SECONDS', 60),
    /** Items per feed per scan; more than this collapses into one digest line. */
    perScan: num('FEED_ITEMS_PER_SCAN', 20),
    /** Free accounts may own this many feeds. Pro and admins are unlimited. */
    freeLimit: num('FEED_FREE_LIMIT', 10),
  },

  api: {
    /** Requests per hour by tier. Anonymous is by address, keyed is by key. */
    anonPerHour: num('API_ANON_PER_HOUR', 600),
    freePerHour: num('API_FREE_PER_HOUR', 6000),
    /** Premium sits between a free key and the operator tier. */
    premiumPerHour: num('API_PREMIUM_PER_HOUR', 30_000),
    proPerHour: num('API_PRO_PER_HOUR', 120_000),
    /** Requests one caller (key, pass or address) may have open at once; more are refused with 429. 0 = no cap. */
    maxInflight: num('API_MAX_INFLIGHT', 6),
  },

  adapters: {
    /** TMDB, for the screen collection's film calendar. Free, but a key. */
    tmdbApiKey: opt('TMDB_API_KEY'),
    /** TheTVDB v4, for the screen collection's series catalogue. Free below $50k a year; attribution required. */
    thetvdbApiKey: opt('THETVDB_API_KEY'),
    /**
     * Mapillary, for street-level imagery on anything with coordinates. Free,
     * but a token, and the imagery is CC BY-SA so the credit must be shown
     * with the picture. Unset means the enricher is simply off.
     */
    mapillaryToken: opt('MAPILLARY_TOKEN'),
    /**
     * ESPN answers a datacenter with 403, so on cloud egress the sports
     * sources go through a residential proxy. Optional: unset means direct.
     */
    sportsProxyUrl: opt('SPORTS_PROXY_URL'),
    /** Live Tennis API, which owns tennis: 100 requests a day on the free plan. */
    livetennisApiKey: opt('LIVETENNIS_API_KEY'),
    /**
     * TheSportsDB, for TV listings, the league and team catalogues and live
     * scores. The shared key '3' works but every list answers one row, there is
     * no live feed on it, and the catalogue walks fall back to guessing at ids;
     * a subscriber key lifts all three.
     */
    sportsdbApiKey: opt('SPORTSDB_API_KEY', '3'),
    igdbClientId: opt('IGDB_CLIENT_ID'),
    igdbClientSecret: opt('IGDB_CLIENT_SECRET'),
    githubToken: opt('GITHUB_TOKEN'),
    /** NVD CVE API: keyless at 5 requests per 30 s; a free key (nvd.nist.gov/developers/request-an-api-key) allows 50. */
    nvdApiKey: opt('NVD_API_KEY'),
    courtlistenerToken: opt('COURTLISTENER_TOKEN'),
    /** Glama's MCP directory API (glama.ai/settings/api-keys). Licensed: rows must credit Glama. */
    glamaApiKey: opt('GLAMA_API_KEY'),
    /** aisstream.io worldwide AIS WebSocket (key from aisstream.io/account, GitHub sign-in). */
    aisstreamApiKey: opt('AISSTREAM_API_KEY'),
    /**
     * Alpaca, for US corporate actions and the market news wire.
     *
     * `APCA_*` is the variable naming Alpaca's own SDKs use and that the rest
     * of the fleet already sets, so it is kept rather than renamed. A key is
     * read-only here: nothing in this deployment places an order, and the
     * market-data endpoints these adapters call cannot.
     *
     * Worth knowing before wiring one up: Alpaca is US-only. Its asset list is
     * about 14,300 US equities across NASDAQ, NYSE, ARCA, BATS, AMEX and OTC,
     * plus roughly seventy crypto pairs, and there is no non-US exchange in it
     * at all. The world's other venues are covered by the ISO 10383 register
     * (`iso-mic-exchanges`), which is a register and not a price feed.
     */
    alpacaKeyId: opt('APCA_API_KEY_ID'),
    alpacaSecretKey: opt('APCA_API_SECRET_KEY'),
    /**
     * Which tape the price history reads: `iex` (free, one venue) or `sip`
     * (the consolidated tape, a paid data plan). A source's own `feed` config
     * overrides it.
     */
    alpacaFeed: opt('APCA_FEED', 'iex'),
    /** CoinGecko demo key, optional; keyless works at ~30 requests a minute. Sent as x-cg-demo-api-key. */
    coingeckoApiKey: opt('COINGECKO_API_KEY'),
    /** Binance.US answers a datacenter with 403/451; a residential proxy for that one host. Optional. */
    cryptoProxyUrl: opt('CRYPTO_PROXY_URL'),
    /**
     * api.data.gov, for the FBI's crime estimates by state.
     *
     * One free key covers every federal API behind api.data.gov, so it is
     * named for the gateway rather than for the FBI: the next federal source
     * added here will want the same one.
     */
    dataGovApiKey: opt('DATA_GOV_API_KEY'),
    /**
     * The BLS registration key, which is free and optional.
     *
     * Everything works without it on the public v1 API; a key switches the
     * adapter to v2 and its much higher daily limits. Registering is a form
     * and an email address: https://data.bls.gov/registrationEngine/
     */
    blsApiKey: opt('BLS_API_KEY'),
    /**
     * The hosting collection's keyed catalogues. Each provider's plan list
     * answers 401 without a credential of its own, and each credential reads
     * nothing about the account: a read-only Hetzner project token, a
     * read-scope DigitalOcean personal access token, an UpCloud API
     * username and password. The sources stay paused until these are set.
     */
    hetznerApiToken: opt('HETZNER_API_TOKEN'),
    digitaloceanToken: opt('DIGITALOCEAN_TOKEN'),
    upcloudUsername: opt('UPCLOUD_USERNAME'),
    upcloudPassword: opt('UPCLOUD_PASSWORD'),
    /**
     * An Obscura MCP server (github.com/h4ckf0r0day/obscura, `obscura mcp
     * --http`) the storefront adapter renders a JavaScript-only shop through.
     * Optional: unset means plain fetch only, and a shop that needs a browser
     * is skipped with a note. It has no auth of its own, so point this at a
     * private address, never a public one.
     */
    obscuraMcpUrl: opt('OBSCURA_MCP_URL'),
    /**
     * bittorrented.com's Supabase, for the dht collection: the project URL and
     * the publishable (anon) key its own browser bundle ships, which is all
     * the browse function needs. Never the service role key.
     */
    bittorrentedSupabaseUrl: opt('BITTORRENTED_SUPABASE_URL'),
    bittorrentedSupabaseKey: opt('BITTORRENTED_SUPABASE_KEY'),
  },

  /**
   * Pro: the no-ads tier. A month at a time; no ads, no tracking, the high
   * API limit, unlimited feeds, own sources, and a crawl pass for the term so
   * the member's own agents walk through the paywall on their key.
   */
  membership: {
    priceCents: num('MEMBERSHIP_PRICE_CENTS', 12000),
    currency: opt('MEMBERSHIP_CURRENCY', 'USD'),
    termDays: num('MEMBERSHIP_TERM_DAYS', 30),
    get enabled() {
      return Boolean(config.coinpay.enabled);
    },
  },

  /**
   * Premium: the tier a person buys, at the house price of a dollar a day.
   *
   * A day is the unit everything else on this site is already priced in (a
   * crawl pass is a dollar a day, a vehicle lookup is a dollar a day), so the
   * month and the year are that same day rate with the discount for paying up
   * front made explicit: 30 days for $30, and a year for the price of ten
   * months. Every term is sold through CoinPay. The account-free x402 crawl
   * pass is a separate product and does not grant membership perks.
   */
  premium: {
    dayCents: num('PREMIUM_DAY_CENTS', 100),
    monthCents: num('PREMIUM_MONTH_CENTS', 3000),
    yearCents: num('PREMIUM_YEAR_CENTS', 30000),
    currency: opt('PREMIUM_CURRENCY', 'USD'),
    /** Credits granted on the first member visit each calendar month. */
    monthlyCredits: num('PREMIUM_MONTHLY_CREDITS', 1000),
    /** `CODE:percent[:YYYY-MM-DD]`, comma separated. Empty string runs no promo. */
    promoCodes: opt('PREMIUM_PROMO_CODES', '50OFF:50'),
    get enabled() {
      return Boolean(config.coinpay.enabled);
    },
  },

  /**
   * Invites (@profullstack/affiliates) and credit codes (@profullstack/redeem-credits).
   *
   * Invites are scarce on purpose: a few per account, each single-use. When the
   * person invited signs up through the emailed link (which proves the
   * mailbox, so it is a real account), both of them get `bonusDays` of Premium,
   * through the same memberships row a paid term writes.
   */
  invites: {
    quota: num('INVITE_QUOTA', 3),
    bonusDays: num('INVITE_BONUS_PREMIUM_DAYS', 7),
    ttlDays: num('INVITE_TTL_DAYS', 30),
  },

  dataDumps: {
    priceCents: num('DATA_DUMPS_MONTH_CENTS', 199900),
    termDays: 30,
    intervalMs: 60 * 60_000,
    retentionHours: num('DATA_DUMPS_RETENTION_HOURS', 24),
    endpoint: opt('DATA_DUMPS_S3_ENDPOINT'),
    bucket: opt('DATA_DUMPS_S3_BUCKET'),
    region: opt('DATA_DUMPS_S3_REGION', 'auto'),
    accessKeyId: opt('DATA_DUMPS_S3_ACCESS_KEY_ID'),
    secretAccessKey: opt('DATA_DUMPS_S3_SECRET_ACCESS_KEY'),
    get enabled() {
      return Boolean(this.endpoint && this.bucket && this.accessKeyId && this.secretAccessKey);
    },
  },

  payments: {
    blockchain: opt('COINPAY_BLOCKCHAIN', 'BTC'),
    payoutAddress: opt('COINPAY_PAYOUT_ADDRESS'),
  },

  coinpay: {
    /* Read on use rather than snapshotted at import, so tests can set them. */
    get apiKey() {
      return opt('COINPAY_API_KEY');
    },
    get businessId() {
      return opt('COINPAY_BUSINESS_ID');
    },
    get webhookSecret() {
      return opt('COINPAY_WEBHOOK_SECRET');
    },
    baseUrl: opt('COINPAY_BASE_URL', 'https://coinpayportal.com'),
    get enabled() {
      return Boolean(this.apiKey && this.businessId && this.webhookSecret);
    },
  },

  /** Selling crawl passes to training crawlers over x402. */
  x402: {
    get coinpayKey() {
      return opt('COINPAY_X402_KEY');
    },
    get payTo() {
      return opt('CRAWL_PAY_TO');
    },
    priceCents: num('CRAWL_PRICE_CENTS', 100),
    passMinutes: num('CRAWL_PASS_MINUTES', 1440),
    maxDays: num('CRAWL_MAX_DAYS', 30),
    /**
     * Loyalty: the more an agent has paid here, the less a day costs it.
     * "spent cents:percent off" pairs, ascending. The default takes a buyer
     * from $1 a day to 40¢ a day once it has spent $100.
     */
    loyalty: opt('CRAWL_LOYALTY', '1000:20,5000:40,10000:60'),
    floorCents: num('CRAWL_FLOOR_CENTS', 10),
    contact: opt('CRAWL_CONTACT'),
  },

  /**
   * The automotive lookups: VIN decode, the vehicle profile, mechanics and
   * parts. The feeds are free like every other collection — these are the
   * per-vehicle answers assembled live from four upstreams, and they are what
   * buyers have actually asked to pay for.
   *
   * A dollar a day is already the crawl-pass price, so a pass covers them.
   * `AUTOMOTIVE_MONTHLY_CENTS` is the month-at-a-time price quoted beside it.
   * Everyone gets a few an hour for nothing, so a person can try it.
   */
  /**
   * Top-level domains (/tlds): IANA's list diffed daily, registrar prices,
   * RDAP lookups. See packages/core/src/tlds.
   */
  tlds: {
    enabled: bool('TLDS', true),
    /** When the daily sync runs. IANA's list is regenerated early UTC. */
    cron: opt('TLDS_CRON', '20 8 * * *'),
    /** Registrars that serve their own OpenTLD file, comma separated. */
    openTldUrls: list('TLDS_OPENTLD_URLS'),
    /** Names a stranger may check over RDAP per hour; paid callers are not counted. */
    freeChecksPerHour: num('TLDS_FREE_CHECKS_PER_HOUR', 120),
    /** Names one check may ask about at once. */
    maxNamesPerCheck: num('TLDS_MAX_NAMES_PER_CHECK', 25),
  },

  /**
   * Bad traffic (/traffic): addresses our servers banned, published once a
   * reviewer approved them. See packages/core/src/traffic.
   */
  /**
   * /trending: each finished UTC day rolled up into trend_days, trend_terms and
   * trend_collections (packages/db/src/trends.js). Idempotent; the first run
   * fills the missing days, a fortnight back.
   */
  trends: {
    enabled: bool('TRENDS', true),
    /** Shortly after midnight UTC, once the day is finished. */
    cron: opt('TRENDS_CRON', '25 0 * * *'),
    /** Days back the rollup fills when they are missing. */
    backfillDays: num('TRENDS_BACKFILL_DAYS', 15),
  },
  /** /goldilocks: critic and audience scores paired up daily (packages/db/src/goldilocks.js). */
  goldilocks: {
    enabled: bool('GOLDILOCKS', true),
    cron: opt('GOLDILOCKS_CRON', '40 9 * * *'),
  },
  /**
   * Rotten Tomatoes scores for /goldilocks, read from each title's own page
   * there (packages/db/src/rt-scores.js). Its terms do not permit automated
   * reading: RT_SCORES=false stops it, and the scores fall back to Wikidata's
   * and IMDb's.
   */
  rtScores: {
    enabled: bool('RT_SCORES', true),
    /** Which titles have a page: Wikidata's ids, listed before the daily rollup. */
    seedCron: opt('RT_SCORES_SEED_CRON', '10 9 * * *'),
    /** A batch this often, of this many pages, this far apart: 720 pages an hour. */
    everySeconds: num('RT_SCORES_EVERY_SECONDS', 600),
    batch: num('RT_SCORES_BATCH', 120),
    gapMs: num('RT_SCORES_GAP_MS', 3000),
  },
  traffic: {
    /** ThreatCrush's ban-candidate feed; the token is shared with threatcrush.com. */
    feedUrl: opt('TRAFFIC_FEED_URL', 'https://threatcrush.com/api/v1/ban-candidates'),
    feedToken: opt('TRAFFIC_FEED_TOKEN', ''),
    /** Hourly, a few minutes past, after the fleet's daemons have synced. */
    cron: opt('TRAFFIC_CRON', '7 * * * *'),
    /** The newest approved addresses anyone may read without an account. */
    anonymousListLimit: num('TRAFFIC_ANON_LIST_LIMIT', 100),
    /** Single-address lookups a caller gets free per hour; signed-in and paid callers get more. */
    freeLookupsPerHour: num('TRAFFIC_FREE_LOOKUPS_PER_HOUR', 120),
    accountLookupsPerHour: num('TRAFFIC_ACCOUNT_LOOKUPS_PER_HOUR', 2000),
  },

  /**
   * /reputation's live DNS blocklist lookups (Spamhaus ZEN and DBL, SpamCop,
   * PSBL, Mailspike, URIBL, SURBL), asked of each list's own nameservers and
   * held an hour. REPUTATION_SPAMHAUS_DNSBL drops Spamhaus alone: its free
   * service excludes commercial use, so whether a paid deployment may keep it
   * on (or needs SPAMHAUS_DQS_KEY) is the operator's call.
   */
  reputation: {
    dnsbl: bool('REPUTATION_DNSBL', true),
    spamhausDnsbl: bool('REPUTATION_SPAMHAUS_DNSBL', true),
  },

  /**
   * The business standing report (/business): sanctions, registries and
   * domain reputation for one company. Metered like the VIN lookups and
   * covered by the same pass.
   */
  business: {
    freeLookupsPerHour: num('BUSINESS_FREE_LOOKUPS_PER_HOUR', 25),
    /**
     * Query Spamhaus, URIBL, SURBL and Google Safe Browsing. Off by default:
     * their free services exclude products that charge, so an operator turns
     * this on only with a licence (or a deployment that does not charge).
     */
    blocklists: bool('BUSINESS_BLOCKLISTS', false),
    /** A Spamhaus Data Query Service key; with it DBL and ZEN go to the licensed zones. */
    spamhausDqsKey: opt('SPAMHAUS_DQS_KEY') || null,
    /** OpenCorporates API token: state registry status. Unset, the report links the registries instead. */
    openCorporatesToken: opt('OPENCORPORATES_API_TOKEN') || null,
    /** api.sam.gov key: federal exclusions. Unset, the report links SAM.gov instead. */
    samApiKey: opt('SAM_API_KEY') || null,
    /** How long the downloaded OFAC lists are held before they are fetched again. */
    sanctionsTtlHours: num('BUSINESS_SANCTIONS_TTL_HOURS', 24),
  },

  automotive: {
    /* Generous enough that a person comparing a few cars never meets it, and
       only new decodes are counted at all. The meter is there for agents
       pulling thousands, not for someone shopping for a used car. */
    freeLookupsPerHour: num('AUTOMOTIVE_FREE_LOOKUPS_PER_HOUR', 25),
    dayCents: num('AUTOMOTIVE_DAY_CENTS', 100),
    monthlyCents: num('AUTOMOTIVE_MONTHLY_CENTS', 3000),
    /** Straight-line miles a mechanics search may cover. */
    maxRadiusMiles: num('AUTOMOTIVE_MAX_RADIUS_MILES', 50),
    /**
     * Affiliate tracking links for the parts vendors, as
     * `vendor=template,vendor=template`, where the template holds `{url}` and
     * the destination is url-encoded into it. Every network builds links that
     * way, so a new one needs no code — only the template it gave you. Empty
     * by default: until somebody is approved, every parts link is a plain one.
     */
    affiliateLinks: opt('AFFILIATE_LINKS'),
    /**
     * Amazon Associates. Not part of AFFILIATE_LINKS because Amazon does not
     * wrap a destination the way CJ, Rakuten and eBay do — the link is our own
     * amazon.com URL with `tag` on it, which is also what sh1pt's
     * `affiliate-amazon-associates` adapter does. `AMAZON_ASSOCIATE_TAG` is
     * the name the rest of the fleet already uses for it.
     *
     * The subtag is Amazon's own reporting dimension, so traffic from here is
     * separable in the Associates dashboard even while the tag is shared with
     * another property.
     */
    amazonTag: opt('AMAZON_ASSOCIATE_TAG'),
    amazonSubtag: opt('AMAZON_ASSOCIATE_SUBTAG', 'nichedb-vin'),
    /**
     * The vehicle history provider, if this deployment has bought one.
     *
     * Title brands, insurer total-loss records and the odometer readings taken
     * at each title transfer live in NMVTIS, the federal title database, and
     * NMVTIS is sold per report through providers approved by the Department
     * of Justice. There is no free feed of it and there is no scraping it.
     *
     * So this is a URL template with `{vin}` in it, exactly like the affiliate
     * templates above: whoever buys access pastes in the URL their provider
     * gave them and nothing here needs a code change for a provider we have
     * never heard of.
     *
     *   AUTOMOTIVE_HISTORY_URL="https://api.example.com/v2/report?key=K&vin={vin}"
     *   AUTOMOTIVE_HISTORY_HEADERS="authorization: Bearer sk-..."
     *   AUTOMOTIVE_HISTORY_PROVIDER="Example Vehicle History"
     *
     * Empty by default, and empty means the history section says plainly that
     * no title record was checked. It must never mean a clean title.
     */
    historyUrl: opt('AUTOMOTIVE_HISTORY_URL'),
    historyHeaders: opt('AUTOMOTIVE_HISTORY_HEADERS'),
    historyProvider: opt('AUTOMOTIVE_HISTORY_PROVIDER', 'the configured NMVTIS provider'),
    /** Days a bought report is reused before it is bought again. */
    historyTtlDays: num('AUTOMOTIVE_HISTORY_TTL_DAYS', 30),
    /**
     * The valuation provider, if this deployment has one.
     *
     * What a used car is worth is not published by anybody for nothing. Kelley
     * Blue Book, Edmunds, Black Book and J.D. Power license their figures, and
     * the listing sites that could be averaged forbid being read by a machine.
     * So this is a URL template like the history one, with `{vin}`, `{miles}`
     * and `{zip}` in it. A provider that prices trade-in separately gets asked
     * twice when the template also holds `{type}` (`retail`, then `tradein`).
     *
     *   MarketCheck Price (dealer retail, by ZIP):
     *   AUTOMOTIVE_VALUATION_URL="https://api.marketcheck.com/v2/predict/car/us/marketcheck_price?api_key=K&vin={vin}&miles={miles}&zip={zip}&dealer_type=franchise"
     *
     *   VinAudit Market Values (retail and trade-in, national):
     *   AUTOMOTIVE_VALUATION_URL="https://marketvalue.vinaudit.com/v2/marketvalue?key=K&format=json&vin={vin}&mileage={miles}&type={type}"
     *
     * Empty by default, and empty means the value section says no price was
     * looked up and where to get one. It never means a number we made up.
     */
    valuationUrl: opt('AUTOMOTIVE_VALUATION_URL'),
    valuationHeaders: opt('AUTOMOTIVE_VALUATION_HEADERS'),
    valuationProvider: opt('AUTOMOTIVE_VALUATION_PROVIDER', 'the configured valuation provider'),
    /** Days a fetched valuation is reused. Prices move weekly, not hourly. */
    valuationTtlDays: num('AUTOMOTIVE_VALUATION_TTL_DAYS', 7),
    /**
     * What private-party and trade-in are as a share of dealer retail, when
     * the provider prices only the dealer's lot. These are our arithmetic and
     * every payload that uses them says so and prints the number.
     */
    privatePartyRatio: num('AUTOMOTIVE_VALUE_PRIVATE_RATIO', 0.91),
    tradeInRatio: num('AUTOMOTIVE_VALUE_TRADEIN_RATIO', 0.82),
  },

  /** CrawlProof ads on the free tier: the publisher slot pages and feeds fill from. */
  ads: {
    get slot() {
      return opt('CRAWLPROOF_AD_SLOT');
    },
    get enabled() {
      return Boolean(this.slot);
    },
    /** Seconds a fetched feed ad is reused for, so a feed's fan-out is one impression. */
    feedTtlSeconds: num('ADS_FEED_TTL_SECONDS', 600),
  },

  push: {
    publicKey: opt('VAPID_PUBLIC_KEY'),
    privateKey: opt('VAPID_PRIVATE_KEY'),
    subject: opt('VAPID_SUBJECT', 'mailto:hello@example.com'),
    get enabled() {
      return Boolean(this.publicKey && this.privateKey);
    },
  },

  mail: {
    resendKey: opt('RESEND_API_KEY'),
    from: opt('MAIL_FROM', 'NicheDB <hello@example.com>'),
    get enabled() {
      return Boolean(this.resendKey);
    },
  },

  analytics: {
    get crawlproofSite() {
      return opt('CRAWLPROOF_SITE_ID');
    },
    get enabled() {
      return Boolean(this.crawlproofSite);
    },
  },

  cache: {
    ttlSeconds: num('CACHE_TTL', 60),
    enabled: bool('CACHE_ENABLED', true),
  },

  web: {
    /**
     * The longest a page or API read may hold a database connection. A search
     * the planner gets wrong is cancelled here and the route says so, instead
     * of one crawler hit holding the pool for the eighteen minutes it took on
     * 2026-09-22.
     */
    queryTimeoutMs: num('WEB_QUERY_TIMEOUT_MS', 20_000),
  },

  // Verification tokens for the partner program are HMACs under this. It has
  // no default: a guessable token would let anyone claim anyone's domain and
  // be paid for their work, and a weak fallback is how that ships by accident.
  partnerSecret: opt('PARTNER_VERIFY_SECRET', ''),

  // The agent question loop. The internal routes create scored work and move
  // somebody's revenue share, so they are signed rather than merely internal.
  // No default and no fallback: unset means the routes answer 503 and the
  // dashboard simply has no questions on it, which is a visible nothing rather
  // than an endpoint anyone who can reach the port may post to.
  chovy: {
    signingSecret: opt('CHOVY_SIGNING_SECRET', ''),
    // Where an answer is delivered back. Optional: the loop still records and
    // scores without it, the agent just has to come and read.
    webhookUrl: opt('CHOVY_WEBHOOK_URL', ''),
  },

  session: {
    cookie: 'ndb_session',
    ttlDays: num('SESSION_TTL_DAYS', 90),
  },
};

/** Asserted at boot by whichever process is about to depend on it. */
export function assertCoinpayMerchantKey() {
  const k = config.coinpay.apiKey;
  if (!k) return;
  if (!/^cp_(live|test)_[0-9a-f]{32}$/.test(k)) {
    throw new Error(
      'COINPAY_API_KEY is not a merchant API key. Expected cp_live_/cp_test_ + 32 hex.',
    );
  }
}
