import { ADAPTERS, CRIME_CITIES, UK_CRIME_PLACES } from '@nichedb/adapters';
import { createNiche, upsertOpportunity } from '@nichedb/db/knowledge';
import * as q from '@nichedb/db/queries';
import { RETRY_MINUTES } from './retry.js';

/**
 * The three collections this deployment ships with, their default sources and
 * a few feeds worth following on day one. Idempotent: run on every boot.
 *
 * A source whose adapter needs a credential the deployment does not have is
 * still created, DISABLED, so the sources page shows what could be turned on
 * and what it needs.
 */
export const COLLECTIONS = [
  {
    slug: 'games',
    name: 'Games',
    description:
      'Video game releases and what is coming, from the Steam store and IGDB. Follow a genre, a platform or a store category.',
  },
  {
    slug: 'packages',
    name: 'Packages & models',
    description:
      'Every new version on npm, PyPI and crates.io, every model pushed to Hugging Face, every public dataset on Kaggle, every release on the GitHub repos you name.',
  },
  {
    slug: 'filings',
    name: 'Filings',
    description:
      'SEC EDGAR filings as they land (Form D raises, insider trades, 8-K events) and Federal Register documents.',
  },
  {
    slug: 'law',
    name: 'Courts & case law',
    description:
      'Court opinions as they are published, oral argument recordings, federal dockets, judges and their financial disclosures, and the courts themselves, from CourtListener (Free Law Project). The catalogue is walked from the quarterly bulk dumps, public domain; the newest rows arrive by feed within the hour and by the API a few times a day.',
  },
  {
    slug: 'music',
    name: 'Music',
    description:
      'Upcoming album and single releases from MusicBrainz, with cover art, videos and artist pages.',
  },
  {
    slug: 'books',
    name: 'Books',
    description:
      'New books as they are catalogued at Open Library, with covers, descriptions and subjects.',
  },
  {
    slug: 'tabletop',
    name: 'Tabletop',
    description:
      'Magic: The Gathering sets and the newest cards, with images, oracle text and prices.',
  },
  {
    slug: 'space',
    name: 'Space',
    description:
      'Every upcoming rocket launch worldwide: net time, provider, pad, mission and webcast.',
  },
  {
    slug: 'chess',
    name: 'Chess',
    description: 'Official tournaments relayed live on Lichess, one row per event and per round.',
  },
  {
    slug: 'alerts',
    name: 'Alerts',
    description:
      'Earthquakes and global disaster alerts, minutes after they are issued. Weather has a collection of its own.',
  },
  {
    slug: 'weather',
    name: 'Weather',
    description:
      'Weather as it is issued rather than forecast: every active US warning, watch and advisory from the National Weather Service, the tropical cyclones the National Hurricane Center is tracking advisory by advisory, geomagnetic storms from NOAA, and the wildfires, floods and severe storms NASA tracks worldwide.',
  },
  {
    slug: 'conflict',
    name: 'Conflict & unrest',
    description:
      'Armed conflict, political violence and unrest worldwide, placed on a map. The Uppsala Conflict Data Program (UCDP, CC BY 4.0) gives hand-coded lethal events with the two sides and best, low and high death counts, monthly and yearly; GDELT (free with citation) gives the last day of reported assaults, fights, mass violence and protests, each with its news link, nightly. Filter by area with lat, long and radius. Cyber attacks are not conflict here: they are on ThreatCrush.',
  },
  {
    slug: 'outages',
    name: 'Outages',
    description:
      'Incidents from the status pages of the platforms developers depend on, as they are posted and resolved.',
  },
  {
    slug: 'extensions',
    name: 'Extensions',
    description:
      'New Firefox add-ons and VS Code extensions, with icons, categories and repo stats. MCP servers have a collection of their own.',
  },
  {
    slug: 'health',
    name: 'Health',
    description:
      'FDA recalls and clinical trials as they are posted, with sponsor, phase and reason, and the US provider registry: every clinician and healthcare organization with an NPI \u2014 about eight million of them \u2014 with their specialty, licence state and city, from the monthly file CMS publishes in the public domain. Sole practitioners often register a home address, so individuals are carried at city and state without the street line.',
  },
  {
    slug: 'research',
    name: 'Research',
    description:
      'New preprints and DOIs with abstracts, authors, TL;DRs and citation counts; every dataset NIST publishes at data.nist.gov by last revision, with DOI, themes and authors; and the NIST security and privacy drafts (SP 800, FIPS, IR, AI) open for public comment, each with its closing date, marked closed in place when the period ends. All keyless; the NIST data is public domain.',
  },
  {
    slug: 'automotive',
    name: 'Automotive',
    description:
      'Every make, model and year sold in the US, and what is known about each one: safety recalls, what owners report going wrong, crash-test ratings, engines and mpg. Decode a VIN and get all of it for one car.',
  },
  {
    slug: 'markets',
    name: 'Markets',
    description:
      'Every market venue in the world from the ISO 10383 register, across 149 countries, and the events that move the ones we have data for: US dividends, splits, mergers and spin-offs, trading halts as they are declared, the market news wire, and the ECB’s daily euro reference rates.',
  },
  {
    slug: 'blockchain',
    name: 'Blockchain',
    description:
      'Free public blockchain data sources for payment and wallet applications: Bitcoin UTXOs and fees, multi-chain RPC, Cardano queries, XRP Ledger services and exchange prices. Every provider carries its official documentation, supported chains, endpoints and access limits. Public access is shared and rate-limited; the directory is not a transaction relay.',
  },
  {
    slug: 'crypto',
    name: 'Crypto',
    description:
      'The crypto universe as the market prices it: every asset CoinGecko ranks by market cap with its price, supply and all-time high, and every spot pair on the four US venues that matter, Kraken, Coinbase, Binance.US and Gemini, each with its 24-hour ticker: price, bid and ask, high, low, change and volume. One row per pair per venue, refreshed every five minutes, so the same coin can be read across venues side by side.',
  },
  {
    slug: 'crime',
    name: 'Crime',
    description:
      'Crime incident records, local police announcements, scanner directories and annual estimates. California police announcements use the publishing city’s reference point for geographic filters; their dates are publication times. Incident records retain their reported locations and times.',
  },
  {
    slug: 'public-money',
    name: 'Public money',
    description:
      'Who is getting paid by governments, and for what: every US federal contract, grant and loan, every above-threshold tender in the European Union, and UK procurement from both national portals. Three governments, one shape, so an award in Ohio and a tender in Estonia can be read side by side.',
  },
  {
    slug: 'housing',
    name: 'Housing',
    description:
      'What homes and commercial property cost, what they rent for and what is being built: every property sold in England and Wales with its address and price; US property sales from the public record in Connecticut, Allegheny County (Pittsburgh) and New York City, residential, commercial and industrial alike, each tagged with its use, state, city and ZIP and placed on the map where the record has coordinates; HUD Fair Market Rents for every US metropolitan area and county; harmonised house price indices across Europe, the weekly US mortgage rate, the building permits US cities issue months before ground is broken, and the US market by region and month since 2012. Recorded sales and statistics, not listings: the things actually on offer are in Listings.',
  },
  {
    slug: 'jobs',
    name: 'Jobs',
    description:
      'The labour market as governments measure it: the US jobs report series from the BLS, harmonised unemployment and employment rates across Europe, and the WARN notices employers must file before a mass layoff — the one public, named record of jobs actually being cut.',
  },
  {
    slug: 'ai-incidents',
    name: 'AI incidents',
    description:
      'What autonomous AI agents have actually been caught doing, and the harms AI systems have caused in the world, each entry linked to the primary source that evidenced it.',
  },
  {
    slug: 'news',
    name: 'News',
    description:
      'The story and the screen: wire copy read straight from newsroom RSS, worldwide coverage from GDELT in 65 languages, and the live news channels you can actually watch, each with its public stream. Every source is free and keyless.',
  },
  {
    slug: 'domains',
    name: 'Domains',
    description:
      'The domain name industry, counted daily from ICANN and IANA public data: how many names exist across the new gTLDs and which way each is moving, who operates every TLD and on whose backend, the sunrise and claims windows registries have filed, and the operators and registrars quietly changing hands. Aggregate figures only — zone data may be analysed but not redistributed.',
  },
  {
    slug: 'podcasts',
    name: 'Podcasts',
    description:
      'Podcast shows split the one way no podcast app will split them: by who serves the feed. On one side the shows on a commercial host, a network or a broadcaster — 94% of the medium. On the other the shows published from the maker’s own domain, which is where the independent 6% is, and which nothing else lists separately because nobody sells it.',
  },
  {
    slug: 'aviation',
    name: 'Aviation',
    description:
      'Why flights are late, what is flying, and what happens when it goes wrong. The traffic management initiatives the FAA has in force right now — ground stops, ground delay programs, airport closures — each written once more when it ends with how long it ran, which the FAA itself never publishes. Every SIGMET and AIRMET in the air over the country, and the decoded observation at the airport underneath. And every one of the 31,000 accidents the NTSB has investigated, each carrying the raw weather observation at the moment it happened — the same field, from the same service, that the hourly feed publishes today. All keyless.',
  },
  {
    slug: 'water',
    name: 'Water',
    description:
      'Too much water and too little: NOAA river and tide gauges at or above their action stages, with observed and forecast levels, vertical datums, flood thresholds, station notes and source attribution where published; coastal water levels against each tide station’s flood thresholds; and the US Drought Monitor’s weekly read on how much of each state is dry and how badly. NOAA’s NWPS gauge page reports that Flood Inundation Mapping services now cover nearly 100% of the U.S. (9/24 update). Water records link to the FIM services and technical resources, with map availability for each gauge where NOAA publishes it. Gauge readings and mapped inundation are different products, and neither assesses flood risk for an individual property, determines a FEMA flood zone or establishes insurance eligibility. The collection also follows every NOAA buoy’s wave height, period and direction, beside the National Weather Service’s surf-zone forecasts.',
  },
  {
    slug: 'consumer-finance',
    name: 'Consumer finance',
    description:
      'What Americans say their banks, lenders, credit bureaus and debt collectors are doing to them, and who those companies actually are. Around ten thousand complaints a day from the Consumer Financial Protection Bureau, a third of them carrying the consumer’s own account; every FDIC-insured institution with its charter, regulator and assets; and every merger, failure, conversion and branch opening or closing on the FDIC register — which is the only public record of which bank a complaint about a vanished bank now belongs to.',
  },
  {
    slug: 'deals',
    name: 'Deals',
    description:
      'What is on sale and which coupon codes work right now, from the deal communities and editorial deal desks that publish keyless feeds: the Slickdeals front page, popular list and coupon-code search, DealNews with the retailer, price and expiry as fields, Dealcatcher, Ben’s Bargains, and r/deals and r/coupons. Every row names its store under the same key across sources, and a code written in the post is lifted into a field, so a coupon site can list it without reading the thread.',
  },
  {
    slug: 'injuries',
    name: 'ER injuries',
    description:
      'What sends people to the emergency room, from the CPSC\u2019s National Electronic Injury Surveillance System: a sample of about a hundred US hospital emergency departments where every injury visit involving a product, a sport or a pastime is written down with the age, sex, body part, diagnosis, where it happened, whether the patient was admitted and a line of the triage narrative, and weighted to stand for the visits nationally. Read here two ways: every sampled visit since 2019, and per product per year the national estimate with its commonest diagnoses, body parts, ages and the change on the year before, flagged where the sample is too thin to publish. Public domain, published each spring for the year before. Follow trampolines, e-bikes, pickleball (coded as paddle ball) or the visits that ended in a death.',
  },
  {
    slug: 'prices',
    name: 'Prices',
    description:
      'What people paid for products by barcode, read off receipts and price tags they photographed at shops that are OpenStreetMap places, from Open Prices (prices.openfoodfacts.org, ODbL). Every price also joins the product graph at /products, beside the prices shops state online.',
  },
  {
    slug: 'coupons',
    name: 'Coupons',
    description:
      'The coupons c0upons.com took in on its own: codes people submitted on the site and the listings it reads from r/couponcodes every five minutes, each under its store key with the code, discount and expiry as fields and a link to the coupon page. What c0upons copied from the deals collection stays in deals and is not repeated here.',
  },
  {
    slug: 'sports',
    name: 'Sports',
    description:
      'Every fixture across 17 sports and 350 leagues: schedule, live score, line, venue and broadcast, with the leagues and teams behind them, and tennis by tournament. The data tipoffwatch.com is built on, kept here so every site and player can read it.',
  },
  {
    slug: 'screen',
    name: 'Screen',
    description:
      'Films, TV and anime: what is coming to cinemas, to rent, to a streaming service and to air, with posters, genres and IMDb ratings for 400,000 titles. The data genrewatch.com is built on.',
  },
  {
    slug: 'channels',
    name: 'Channels',
    description:
      'The whole iptv-org directory: 31,000 television channels worldwide with logo, country, language, category and network, and the public stream where one exists. What a player matches a playlist entry against.',
  },
  {
    slug: 'hosting',
    name: 'Hosting',
    description:
      'Who sells servers and at what price: the FindHost register of 185 web hosts described by attribute rather than score (data CC BY 4.0, credit FindHost, findhost.app), every VPS and bare metal plan Vultr, Linode, Scaleway and OVHcloud publish with vCPU, RAM, disk and monthly price in one shape, the catalogues of the small hosts read off the WHMCS, Blesta and WooCommerce order forms they run, and the deals and industry news LowEndBox files daily. Hetzner, DigitalOcean and UpCloud join when their read-only credential is set. Plans are stored as OpenServer offers, and a provider serving its own /.well-known/openserver.json is read in its own words. Every source permits the reading: an API, a licence, a feed, or a shop page visited once a day with robots.txt honoured.',
  },
  {
    slug: 'threats',
    name: 'Threats',
    description:
      'What ThreatCrush and other OpenThreat reporters identified in the open: findings in public repositories, attacks observed against the reporter’s own hosts, indicators worth blocking, advisories. Each row is read from the reporter’s own /.well-known/openthreat.json, in the reporter’s words, with the reporter named and the subject linked, and re-read hourly so a threat goes fixed, blocked or withdrawn in place. Never from a private scan: a reporter publishes only what was already visible to anyone who looked, a secret is published unlocated, and a paying user’s scan never appears. Beside them, every CVE the NVD publishes and revises, read every fifteen minutes with CVSS, CWE, affected products and CISA KEV dates (this product uses the NVD API but is not endorsed or certified by the NVD), and SURBL’s public reputation lists as a catalogue with the house domains checked against them by DNS every half hour, each row moving only when its standing does.',
  },
  {
    slug: 'phone',
    name: 'Phone numbers',
    description:
      'Where a phone number is from, who it was assigned to, and who reported it. Every North American area code and exchange from the reports NANPA publishes nightly (the carrier and OCN each block of numbers was assigned to, its rate centre and state, with landline or mobile guessed from the carrier\u2019s name, because a number ported since keeps its block), and every unwanted-call complaint people filed with the FCC that names the calling number. Look a number up at /phone, which joins these with the smshub.dev SMS blacklist and the businesses that publish the number. Nothing ties a number to a private person: complainants keep only their state, and an individual\u2019s phone is never kept.',
  },
  {
    slug: 'blacklists',
    name: 'Blacklists',
    description:
      'Numbers people flagged as spam or scams, published so anyone can block them too. The SMS list is every number smshub.dev users flagged after it texted them, one row per number with the spam and scam counts, how many people flagged it and when. A number nobody flags any more leaves the live list at nichedb.dev/blacklists/sms but keeps its row here as history. Who flagged a number, and which line it texted, are never published.',
  },
  {
    slug: 'vulns',
    name: 'Vulnerabilities',
    description:
      'One page per vulnerability with the five facts a defender needs, each with its source: what is affected and the first fixed version (OSV.dev: GitHub advisories, PyPA, Go, RustSec, OSS-Fuzz, the Linux kernel, Android), how bad it is (the NVD), whether it is exploited in the wild and by ransomware crews (CISA KEV), how likely exploitation is this month (FIRST EPSS, read live), whether a working exploit is public (Exploit-DB, Metasploit modules) or merely claimed (PoC-in-GitHub, unvetted), whether a scanner can find it (Nuclei templates), CISA\u2019s own SSVC reading (exploitation none, proof of concept or active; automatable; impact), and whether AI agents have been set to exploit it (the ExploitGym benchmark). Malicious packages from the OpenSSF, and the campaigns and agent flaws the package databases cannot hold, written up by nichedb.dev itself. Every record is served as OpenVuln, a valid OSV record. Never exploit code.',
  },
  {
    slug: 'webrings',
    name: 'Webrings',
    description:
      'Webrings, and who is in them: every ring an OpenWebring host serves at its own /.well-known/openwebring.json, read from the host and never scraped, with one row per ring and one per member. Each member carries its own word on who makes the site, human, AI or both, unverified and shown as unstated when it said nothing, and the status the host last found when it checked the member’s page for the ring’s links. The first host is rssamplifier.com, one ring per topic and a ring of the sites Profullstack publishes. Follow the human web, the machine web, or a subject, by ring.',
  },
  {
    slug: 'directory',
    name: 'Directory',
    description:
      'Companies, sites and self-published people the OutreachGraph crawler has read from the open web: a company by its domain with its industry and stack as topics, a site the crawler read, and a person only when they publish their own OpenProfile.md or a profile and a home page vouch for each other with rel=me. Read from outreachgraph.com’s keyless public directory, which withholds every email, phone, address, score, signal, campaign and workspace; nothing here came from a private table, and a person known only from a scraped handle is not listed.',
  },
  {
    slug: 'saas',
    name: 'SaaS',
    description:
      'Software products and listings from the house directories: every product on saasrow.com with its category, tags, pricing model, platforms, alternatives and the votes readers gave it.',
  },
  {
    slug: 'directories',
    name: 'Directories',
    description:
      'Where to list a product: every directory and launch site in the SubmitFleet catalog, each read by a crawler before it is listed. One row per site with its submit page, whether it is free, whether a free listing needs a badge on your own site, whether a program can file the form, and when it was last checked. Found by pit.world’s crawler, by the badges products wear and by lists people hand in; the crawl never stops. Follow the free ones, the ones that ask for a badge, the launch sites, or the ones that take a submission automatically.',
  },
  {
    slug: 'marketplace',
    name: 'Marketplace',
    description:
      'Asks and offers from the house marketplaces: what customers on d0rz.com and bl0ggers.com want done and what providers will do, each with its category, city and the budget or rate lifted out of the post.',
  },
  {
    slug: 'ai-media',
    name: 'AI media',
    description:
      'AI or not: photorealistic images and videos submitted to aiornot.vote and judged by people, the newest, the featured set and what is trending, each with its media file and categories.',
  },
  {
    slug: 'forums',
    name: 'Forums',
    description:
      'Posts from the house bulletin boards: every topic on tsbb.dev with its opening post, author and the forum it was posted in.',
  },
  {
    slug: 'sites',
    name: 'Sites',
    description:
      'One record per page, as OpenSite (logicsrc.com/opensite) reads it: the title, the line, the picture and the kind a careful reader would draw a card from, the canonical address it is keyed by, its author and feeds, and the og:, twitter: and JSON-LD tags verbatim so you can see what each chat app or social network saw. The house sites are walked from their sitemaps; any other address is read the moment somebody pastes it at /c/sites/add, and the page shows the card as X, Slack, iMessage, Discord, LinkedIn and WhatsApp would draw it.',
  },
  {
    slug: 'profiles',
    name: 'People',
    description:
      'One entry per person, assembled from every app that serves their OpenProfile.md (logicsrc.com/openprofile): podcasters from p0dcasters, the public profiles from OutreachGraph, and whoever else publishes the file. Two documents that share an account URL are one person; two that share only a name are two. A person who finds their entry claims it, takes a handle, and edits it from here, by API, CLI, MCP or the page, and nothing a pull brings in overwrites what they wrote. The Broadcast and Guest sections are what a host and a guest are matched on.',
  },
  {
    slug: 'dht',
    name: 'DHT',
    description:
      'Torrents as they appear on the BitTorrent DHT, observed by the bittorrented.com crawler and read from its own database: infohash, name, size, file count, the swarm as it stood when crawled and the content class the crawler gave it. Adult material is left out. Follow the newest, the seeded, or one class of content.',
  },
  {
    slug: 'algorithms',
    name: 'Algorithms',
    description:
      "A reference shelf of algorithms, data structures and methods, assembled from the open catalogues that carry them whole: every entry in NIST's Dictionary of Algorithms and Data Structures with its definition and the relations between entries (public domain); every algorithm and data structure Wikidata files, with who devised it, when, and its stated complexity (CC0); the Papers With Code methods and datasets catalogues as archived when the site closed, spam removed (CC BY-SA 4.0); Rosetta Code's programming tasks with the languages each is solved in (GFDL); and The Algorithms' implementations by language (MIT). Every row names its source and licence. Built for a knowledge base: follow one shelf as a feed, or read the collection by API, CLI or MCP.",
  },
  {
    slug: 'parts',
    name: 'Parts & appliances',
    description:
      'The appliances people need parts for, and what has been recalled. There is no free catalogue of appliance parts: part numbers, prices and what fits what is the thing the parts retailers sell, and nothing open replaces it. What is free is the layer underneath: every model certified under ENERGY STAR with its brand, model number, UPC and specification (EPA, public domain, rewritten daily), and every recall the CPSC announces with the model numbers and barcodes affected, the hazard and the remedy owed (public domain, about fifty a month). Follow a category, a brand, or recalls against the models you own.',
  },
  {
    slug: 'listings',
    name: 'Listings',
    description:
      'Things on offer, read from the file the seller serves on its own origin: a house for sale, an apartment to rent, a car. The reference directory for OpenListing (logicsrc.com/docs/openlisting), which exists because listing data is enclosed twice over \u2014 484 separate MLSs in US real estate, each behind its own licence and a broker, none of them redistributable. A listing counts only when served from the origin its id claims, and a closed one is kept, because knowing that something sold is the part every listing site loses.',
  },
  {
    slug: 'models',
    name: 'AI models & prices',
    description:
      'Every AI model you can call and what it costs, from models.dev (MIT, community maintained). One row per provider offering rather than per model, because the same model reaches you from a dozen providers at a dozen prices: the price per million tokens in and out, cache reads and writes, the context and output limits, what it takes in and gives back, and whether it reasons, calls tools, returns structured output or ships open weights. Alongside them the lab catalogue, one entry per model as its maker published it, and the providers themselves with the size of each catalogue. Follow the open-weight models, the free ones, or one provider.',
  },
  {
    slug: 'mcp',
    name: 'MCP servers',
    description:
      "Every Model Context Protocol server anyone has published, from six sources that each know something the others do not: the official registry knows what was published and with which packages, Docker knows what has been packaged and how often it is pulled, Smithery knows how often each is actually called, the big community lists know the servers that were never published anywhere, and GitHub knows what was tagged this morning. The same server is in most of them, so the collection deduplicates on URL and the first source to carry a server keeps it. Glama's directory runs last and fills in only what none of the others carry; those rows are Glama's licensed data and each one says so, with a link to its Glama listing.",
  },
  {
    slug: 'workflows',
    name: 'Agent workflows',
    description:
      'How people actually work with Claude and Claude Code: workflows published and voted on in the r/ClaudeWorkflows library, the guides and CLAUDE.md files the community keeps, settings bundles, agent loops and behaviour mods, and the repositories tagged for all of it. Rated where the source rates them, and deduplicated across the lists. The things you install rather than read have collections of their own: skills, subagents, commands, hooks and plugins.',
  },
  {
    slug: 'skills',
    name: 'Skills',
    description:
      'Agent skills you can drop into a project: the 890 claude-code-templates ships with their install counts, and the hand-picked ones from awesome-claude-code. One row per skill, with the command that installs it.',
  },
  {
    slug: 'agents',
    name: 'Subagents',
    description:
      'Subagents by the job they do, from the claude-code-templates catalogue and the community lists that name each one rather than the bundle it ships in. One row per subagent, with its category and the file that defines it.',
  },
  {
    slug: 'commands',
    name: 'Slash commands',
    description:
      'Slash commands the community ships, by category, with how many times each has been installed and the one line that installs it.',
  },
  {
    slug: 'plugins',
    name: 'Plugins',
    description:
      'Every plugin declared in a Claude Code marketplace manifest, the official one included: what it installs, who wrote it, its version and licence, and the command that adds the marketplace it comes from.',
  },
  {
    slug: 'hooks',
    name: 'Hooks',
    description:
      'Hooks: what runs before and after a tool call, a prompt or a session. The ones the community ships, with install counts.',
  },
  {
    slug: 'population',
    name: 'Population',
    description:
      'Who lives where, from the world down to the ZIP code. Every country from the World Bank (population and its series since 1990, growth, age structure, births, deaths, fertility, life expectancy, migration); every US state, city and ZIP code from the Census Bureau’s American Community Survey (age, income, home value, rent, ownership, poverty, education, unemployment, race and Hispanic origin); and the cities of every other country from GeoNames. All of it free and keyless. Browse it as a tree at /population.',
  },
  {
    slug: 'events',
    name: 'Concerts & festivals',
    description:
      'Who is playing where and when. About 126,000 concerts, festivals, stage shows, conventions and award ceremonies from MusicBrainz, each with its performers, venue, date, setlist and a link to its ticketing page where one is known; and every music festival on Wikidata with its website, place and genres. All CC0. No ticket prices: Ticketmaster, SeatGeek and StubHub do not license theirs for storage.',
  },
  {
    slug: 'radio',
    name: 'Radio stations',
    description:
      'Internet radio stations, about 67,000 of them (60,000 with a stream that plays) from the community directory at radio-browser.info: the stream URL, the homepage, country and language, genres, codec and bitrate, whether the stream passed its last check, votes and the last day\u2019s listens, and coordinates where known, so the collection answers near= and sort=distance. Free to use, swept daily. Follow a genre, a country, or only the streams that play.',
  },
  {
    slug: 'seedboxes',
    name: 'Seedboxes',
    description:
      'Seedbox providers and every plan they sell, from the ch4nnels.com seedbox register: each host read from its own pricing page, with datacenter countries, the apps a box ships (Plex, qBittorrent, rTorrent, the *arrs), features, payment, refund and trial, and per plan the price as quoted, the monthly price in EUR, EUR per TB, storage and disk kind, traffic (unmetered where the host says so), port speed and location. Unknowns stay unknown; a plan with no published price is tagged unpriced, never zero. Follow a country, an app, unmetered plans or 10 Gbps ports.',
  },
  {
    slug: 'iptv',
    name: 'IPTV services',
    description:
      'IPTV and live-TV services and every plan they sell, from the ch4nnels.com register: each service read from its own pricing page, with countries, channel and VOD counts, devices, max resolution, trial, EPG, catch-up, payment and apps, and per plan the price as quoted, length, monthly EUR and devices; plus the daily check of the service’s own pricing page (ok, drift, unverifiable, down). ArgonTV is the one ch4nnels resells, marked as such. Follow a country, a resolution, or the services whose page no longer shows the listed price.',
  },
  {
    slug: 'peptides',
    name: 'Peptides',
    description:
      'Research-peptide vendors and every listing they sell, from the search.peptides register. Each vendor with its independent lab score and pass/fail counts (Finnrick), payment methods, where it ships from, how you order, coupons, and a contact card read from its own site: emails, phones, websites, WhatsApp, Telegram and socials. Each listing with the peptide, size, price as quoted, USD, USD per mg and stock, flagged where the vendor passed a lab test for that peptide. Not affiliated with Finnrick or any vendor; for research use, not medical advice.',
  },
  {
    slug: 'weed',
    name: 'Weed',
    description:
      'Licensed cannabis dispensaries from the weedforcrypto.com directory, built from official regulator licence lists: US state cannabis boards, Canadian provincial registries, Uruguay\u2019s IRCCA pharmacies, Amsterdam coffeeshop permits and Thailand\u2019s DTAM shop licences. Each store with its licence number, type and status, address and coordinates (so near= and sort=distance work), medical or adult-use, licensed delivery, and whether it takes crypto through CoinPay. Re-synced from the regulators daily; a licence that drops off its list drops out. Follow a country, a state or province, delivery, or the stores that take crypto.',
  },
  {
    slug: 'launches',
    name: 'Launches',
    description:
      'Indie product launches from the built.indie launch board: every live product with its tagline and description, its own site, logo, card image and homepage screenshot, votes, categories, the maker, the stack it is built with (from OpenStack) and its plans (from OpenSaaS), and whether the product links back with a verified built.indie badge. Re-read hourly, so votes and the Featured slot stay current. Follow a category, verified launches, or Featured launches.',
  },
  {
    slug: 'aircraft',
    name: 'Aircraft',
    description:
      'Every aircraft on the US civil register, about 319,000, one row per N-number from the FAA\u2019s nightly Releasable Aircraft Database: maker, model, year, seats, engines, airworthiness class, registration status and expiry, and the Mode S hex its transponder broadcasts, so a live ADS-B sighting can be named. Look one up by N-number or hex at /airplanes, which adds where it is flying right now from the adsb.lol receiver network. Private owners\u2019 names and street addresses are left out. Public domain.',
  },
  {
    slug: 'satellites',
    name: 'Satellites',
    description:
      'Every catalogued object in Earth orbit since Sputnik, about 70,000: satellites, rocket stages and debris, with NORAD number, owner, country, maker, launch and reentry dates, mass and orbit, from Jonathan McDowell\u2019s General Catalog of Artificial Space Objects (CC-BY). Look one up at /satellites, which adds the latest orbital elements from SatNOGS and where it is over the Earth right now. Follow Starlink, geostationary satellites, debris or new launches.',
  },
  {
    slug: 'ships',
    name: 'Ships',
    description:
      'Ships and boats from AIS, worldwide: every vessel the aisstream.io receiver network hears, re-read every three hours, plus every vessel Finland\u2019s coastal network has heard in the northern Baltic (about 19,500, Digitraffic, CC BY 4.0). Each with name, MMSI, IMO, call sign, type, flag, size and stated destination, and its last position, speed and navigation status (so near= and sort=distance work). Look one up by name, MMSI or IMO at /ships.',
  },
  {
    slug: 'trains',
    name: 'Trains',
    description:
      'Trains running now and the stations they run between. Every Amtrak and VIA Rail run on the line (Amtraker), refreshed every ten minutes, and every Finnish passenger train today (Fintraffic, CC BY 4.0) every fifteen: one row per run with its route, where it is, its last and next stop, how late it is and every stop’s scheduled and actual time. Plus about 70,000 European stations from Trainline’s open list (ODbL), with UIC codes, coordinates and the operators that sell tickets to them. Look one up at /trains.',
  },
  {
    slug: 'transit',
    name: 'Transit',
    description:
      'Public transit in big cities: every line and station of the New York subway, the MBTA, BART, the Chicago L and London’s Underground, DLR, Overground and Elizabeth line, each station with the lines that serve it and, per line and direction, its first and last train, trips and busiest hour on weekdays and weekends. Live service alerts, written again when they clear. At /transit each city has a live map of its trains and buses (also Toronto TTC and Philadelphia SEPTA) and every station its next arrivals. Keyless agency feeds.',
  },
  {
    slug: 'places',
    name: 'Places',
    description:
      'Everyday places within walking distance of anywhere in the US: groceries, restaurants, cafes, bars, parks, schools, pharmacies, health care, banks, libraries, shops, gyms and cinemas, one row per OpenStreetMap node or area with its name, category, coordinates and address. Rebuilt weekly from the Geofabrik state extracts. Ask /api/v1/places/summary?lat=&long=&radius= for counts and the nearest of each kind around a point. © OpenStreetMap contributors, ODbL.',
  },
];

export const DEFAULT_FEEDS = [
  {
    collection: 'places',
    slug: 'places-groceries',
    name: 'Groceries and food shops (OpenStreetMap)',
    query: { tags: ['category:grocery'] },
  },
  {
    collection: 'places',
    slug: 'places-parks',
    name: 'Parks and playgrounds (OpenStreetMap)',
    query: { tags: ['category:park'] },
  },
  {
    collection: 'transit',
    slug: 'transit-stops',
    name: 'Bus, tram, light rail and ferry stops',
    query: { kinds: ['transit-stop'] },
  },
  {
    collection: 'transit',
    slug: 'transit-alerts',
    name: 'Transit service alerts (all cities)',
    query: { kinds: ['service-alert'] },
  },
  {
    collection: 'transit',
    slug: 'nyc-subway-alerts',
    name: 'NYC subway alerts',
    query: { sources: ['transit-alerts-nyc'] },
  },
  {
    collection: 'transit',
    slug: 'london-tube-status',
    name: 'London Underground, DLR, Overground and Elizabeth line disruptions',
    query: { sources: ['transit-alerts-london'] },
  },
  {
    collection: 'transit',
    slug: 'transit-stations',
    name: 'Transit stations',
    query: { kinds: ['transit-station'] },
  },
  {
    collection: 'trains',
    slug: 'amtrak-trains',
    name: 'Amtrak and VIA Rail trains',
    query: { sources: ['amtraker-trains'] },
  },
  {
    collection: 'trains',
    slug: 'late-trains',
    name: 'Trains running more than 15 minutes late',
    query: { tags: ['late'] },
  },
  {
    collection: 'trains',
    slug: 'finland-trains',
    name: 'Finnish passenger trains',
    query: { sources: ['fintraffic-trains'] },
  },
  {
    collection: 'trains',
    slug: 'railway-stations',
    name: 'European railway stations',
    query: { kinds: ['station'] },
  },
  {
    collection: 'phone',
    slug: 'fcc-unwanted-calls',
    name: 'Unwanted-call complaints (FCC)',
    description:
      'Every unwanted-call complaint filed with the FCC that names the caller, newest first.',
    query: { sources: ['fcc-unwanted-calls'] },
  },
  {
    collection: 'phone',
    slug: 'fcc-robocalls',
    name: 'Robocall complaints (FCC)',
    query: { tags: ['call-prerecorded-voice'] },
  },
  {
    collection: 'phone',
    slug: 'nanp-exchanges',
    name: 'North American exchanges (NANPA)',
    description:
      'Every assigned NPA-NXX; after the first walk, new rows are newly assigned exchanges.',
    query: { sources: ['nanpa-numbering'], kinds: ['exchange'] },
  },
  {
    collection: 'aircraft',
    slug: 'faa-aircraft-register',
    name: 'US aircraft register (FAA)',
    description:
      'Every aircraft on the US civil register; after the first walk, new rows are newly registered aircraft.',
    query: { sources: ['faa-aircraft-registry'] },
  },
  {
    collection: 'aircraft',
    slug: 'faa-rotorcraft',
    name: 'Helicopters on the US register',
    query: { tags: ['rotorcraft'] },
  },
  {
    collection: 'aircraft',
    slug: 'faa-experimental-aircraft',
    name: 'Experimental and kit-built aircraft',
    query: { tags: ['cert-experimental', 'kit-built'] },
  },
  {
    collection: 'satellites',
    slug: 'space-objects',
    name: 'Every catalogued space object (GCAT)',
    query: { sources: ['gcat-satcat'] },
  },
  {
    collection: 'satellites',
    slug: 'satellites-payloads',
    name: 'Satellites (payloads only)',
    query: { kinds: ['satellite'] },
  },
  {
    collection: 'satellites',
    slug: 'starlink-satellites',
    name: 'Starlink satellites',
    query: { tags: ['family-starlink'] },
  },
  {
    collection: 'satellites',
    slug: 'geostationary-satellites',
    name: 'Geosynchronous satellites',
    query: { tags: ['orbit-geo'] },
  },
  {
    collection: 'satellites',
    slug: 'space-debris',
    name: 'Space debris',
    query: { tags: ['debris'] },
  },
  {
    collection: 'ships',
    slug: 'ships-baltic-ais',
    name: 'Ships and boats in the northern Baltic (AIS)',
    query: { sources: ['digitraffic-ais-vessels'] },
  },
  {
    collection: 'ships',
    slug: 'ships-worldwide-ais',
    name: 'Ships and boats worldwide (aisstream.io AIS)',
    query: { sources: ['aisstream-worldwide'] },
  },
  {
    collection: 'ships',
    slug: 'ships-passenger',
    name: 'Passenger ships and ferries',
    query: { tags: ['passenger'] },
  },
  {
    collection: 'ships',
    slug: 'ships-tankers',
    name: 'Tankers',
    query: { tags: ['tanker'] },
  },
  {
    collection: 'ships',
    slug: 'ships-cargo',
    name: 'Cargo ships',
    query: { tags: ['cargo'] },
  },
  {
    collection: 'iptv',
    slug: 'iptv-providers',
    name: 'IPTV services',
    description: 'Every IPTV and live-TV service in the register, one row each.',
    query: { kinds: ['provider'] },
  },
  {
    collection: 'iptv',
    slug: 'iptv-plans',
    name: 'IPTV plans',
    description: 'Every plan with price, length, monthly EUR and devices.',
    query: { kinds: ['plan'] },
  },
  {
    collection: 'iptv',
    slug: 'iptv-price-drift',
    name: 'IPTV services whose page no longer shows the listed price',
    query: { kinds: ['provider'], tags: ['price:drift'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-price-drift',
    name: 'Seedbox hosts whose page no longer shows the listed price',
    query: { kinds: ['provider'], tags: ['price:drift'] },
  },
  {
    collection: 'launches',
    slug: 'builtindie-launches',
    name: 'built.indie launches',
    description: 'Every product launched on built.indie, newest first.',
    query: { kinds: ['launch'] },
  },
  {
    collection: 'launches',
    slug: 'builtindie-verified',
    name: 'Verified built.indie launches',
    description: 'Launches whose site shows the built.indie badge, backlink checked.',
    query: { kinds: ['launch'], tags: ['verified'] },
  },
  {
    collection: 'launches',
    slug: 'builtindie-featured',
    name: 'Featured built.indie launches',
    query: { kinds: ['launch'], tags: ['featured'] },
  },
  {
    collection: 'launches',
    slug: 'builtindie-developer',
    name: 'Developer tools launched on built.indie',
    query: { kinds: ['launch'], tags: ['developer', 'developer-tools'] },
  },
  {
    collection: 'launches',
    slug: 'builtindie-ai',
    name: 'AI products launched on built.indie',
    query: { kinds: ['launch'], tags: ['ai'] },
  },
  {
    collection: 'peptides',
    slug: 'peptide-vendors',
    name: 'Peptide vendors',
    description: 'Every vendor in the register with its lab results and contact card.',
    query: { kinds: ['vendor'] },
  },
  {
    collection: 'peptides',
    slug: 'peptide-listings',
    name: 'Peptide listings',
    description: 'Every listing with price, USD per mg and stock.',
    query: { kinds: ['listing'] },
  },
  {
    collection: 'peptides',
    slug: 'peptide-vendors-lab-tested',
    name: 'Lab-tested peptide vendors',
    query: { kinds: ['vendor'], tags: ['lab-tested'] },
  },
  {
    collection: 'peptides',
    slug: 'peptide-vendors-email',
    name: 'Peptide vendors with an email',
    query: { kinds: ['vendor'], tags: ['contact:email'] },
  },
  {
    collection: 'peptides',
    slug: 'peptide-vendors-us',
    name: 'Peptide vendors shipping from the US',
    query: { kinds: ['vendor'], tags: ['ships-from:us'] },
  },
  {
    collection: 'peptides',
    slug: 'peptide-listings-passed',
    name: 'Listings from vendors that passed a test for that peptide',
    query: { kinds: ['listing'], tags: ['passed-test'] },
  },
  {
    collection: 'weed',
    slug: 'weed-dispensaries',
    name: 'Licensed dispensaries',
    description: 'Every licensed store in the directory, most recently changed first.',
    query: { kinds: ['dispensary'] },
  },
  {
    collection: 'weed',
    slug: 'weed-crypto',
    name: 'Dispensaries that take crypto',
    description: 'Stores that accept Bitcoin, Lightning or stablecoins, most through CoinPay.',
    query: { kinds: ['dispensary'], tags: ['crypto'] },
  },
  {
    collection: 'weed',
    slug: 'weed-delivery',
    name: 'Licensed cannabis delivery',
    query: { kinds: ['dispensary'], tags: ['delivery'] },
  },
  {
    collection: 'weed',
    slug: 'weed-medical',
    name: 'Medical dispensaries',
    query: { kinds: ['dispensary'], tags: ['medical'] },
  },
  {
    collection: 'weed',
    slug: 'weed-adult-use',
    name: 'Adult-use dispensaries',
    query: { kinds: ['dispensary'], tags: ['adult-use'] },
  },
  {
    collection: 'weed',
    slug: 'weed-us',
    name: 'Dispensaries in the United States',
    query: { kinds: ['dispensary'], tags: ['country:us'] },
  },
  {
    collection: 'weed',
    slug: 'weed-canada',
    name: 'Cannabis stores in Canada',
    query: { kinds: ['dispensary'], tags: ['country:ca'] },
  },
  {
    collection: 'weed',
    slug: 'weed-uruguay',
    name: 'Cannabis pharmacies in Uruguay',
    query: { kinds: ['dispensary'], tags: ['country:uy'] },
  },
  {
    collection: 'weed',
    slug: 'weed-thailand',
    name: 'Licensed cannabis shops in Thailand',
    query: { kinds: ['dispensary'], tags: ['country:th'] },
  },
  {
    collection: 'weed',
    slug: 'weed-netherlands',
    name: 'Amsterdam coffeeshops',
    query: { kinds: ['dispensary'], tags: ['country:nl'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-providers',
    name: 'Seedbox providers',
    description: 'Every seedbox host in the register, one row each.',
    query: { kinds: ['provider'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-plans',
    name: 'Seedbox plans',
    description: 'Every plan with price, storage, port, traffic and location.',
    query: { kinds: ['plan'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-unmetered',
    name: 'Unmetered seedbox plans',
    query: { kinds: ['plan'], tags: ['unmetered'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-10gbps',
    name: '10 Gbps seedbox plans',
    query: { kinds: ['plan'], tags: ['10gbps'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-dedicated',
    name: 'Dedicated seedboxes',
    query: { kinds: ['plan'], tags: ['type:dedicated'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-plex',
    name: 'Seedbox hosts with Plex',
    query: { kinds: ['provider'], tags: ['app:plex'] },
  },
  {
    collection: 'seedboxes',
    slug: 'seedbox-crypto',
    name: 'Seedbox hosts that take crypto',
    query: { kinds: ['provider'], tags: ['pay:crypto'] },
  },
  {
    collection: 'radio',
    slug: 'radio-stations',
    name: 'Every station',
    description: 'Every station in the directory, most recently changed first.',
    query: { kinds: ['station'] },
  },
  {
    collection: 'radio',
    slug: 'radio-online',
    name: 'Stations that play',
    description: 'Only the streams that passed the directory\u2019s last check.',
    query: { kinds: ['station'], tags: ['online'] },
  },
  {
    collection: 'radio',
    slug: 'radio-popular',
    name: 'Popular stations',
    description: 'A thousand votes or more, or a hundred listens in the last day.',
    query: { kinds: ['station'], tags: ['popular'] },
  },
  {
    collection: 'radio',
    slug: 'radio-on-the-map',
    name: 'Stations on the map',
    description: 'Stations with coordinates, for near= and sort=distance.',
    query: { kinds: ['station'], tags: ['geo'] },
  },
  {
    collection: 'radio',
    slug: 'radio-news',
    name: 'News and talk radio',
    query: { kinds: ['station'], tags: ['news', 'talk', 'talk & speech'] },
  },
  {
    collection: 'radio',
    slug: 'radio-jazz',
    name: 'Jazz radio',
    query: { kinds: ['station'], tags: ['jazz'] },
  },
  {
    collection: 'radio',
    slug: 'radio-classical',
    name: 'Classical radio',
    query: { kinds: ['station'], tags: ['classical'] },
  },
  {
    collection: 'radio',
    slug: 'radio-rock',
    name: 'Rock radio',
    query: { kinds: ['station'], tags: ['rock', 'classic rock', 'alternative rock'] },
  },
  {
    collection: 'radio',
    slug: 'radio-pop',
    name: 'Pop radio',
    query: { kinds: ['station'], tags: ['pop', 'hits', 'top 40'] },
  },
  {
    collection: 'radio',
    slug: 'radio-electronic',
    name: 'Electronic and dance radio',
    query: { kinds: ['station'], tags: ['electronic', 'dance', 'house', 'techno', 'trance'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-music',
    name: 'Country radio',
    query: { kinds: ['station'], tags: ['country'] },
  },
  {
    collection: 'radio',
    slug: 'radio-oldies',
    name: 'Oldies and decades',
    query: {
      kinds: ['station'],
      tags: ['oldies', '60s', '70s', '80s', '90s', 'decades', 'classic hits'],
    },
  },
  {
    collection: 'radio',
    slug: 'radio-christian',
    name: 'Christian radio',
    query: { kinds: ['station'], tags: ['christian', 'gospel'] },
  },
  {
    collection: 'radio',
    slug: 'radio-ambient',
    name: 'Ambient and chillout',
    query: { kinds: ['station'], tags: ['ambient', 'chillout', 'lounge'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-us',
    name: 'Radio: United States',
    query: { kinds: ['station'], tags: ['country:us'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-gb',
    name: 'Radio: United Kingdom',
    query: { kinds: ['station'], tags: ['country:gb'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-de',
    name: 'Radio: Germany',
    query: { kinds: ['station'], tags: ['country:de'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-fr',
    name: 'Radio: France',
    query: { kinds: ['station'], tags: ['country:fr'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-ca',
    name: 'Radio: Canada',
    query: { kinds: ['station'], tags: ['country:ca'] },
  },
  {
    collection: 'radio',
    slug: 'radio-country-au',
    name: 'Radio: Australia',
    query: { kinds: ['station'], tags: ['country:au'] },
  },
  {
    collection: 'listings',
    slug: 'for-sale',
    name: 'For sale',
    description: 'Everything offered for sale, from the seller\u2019s own file.',
    query: { kinds: ['listing'], tags: ['offer:sale'] },
  },
  {
    collection: 'listings',
    slug: 'to-rent',
    name: 'To rent',
    description: 'Everything offered to rent or lease.',
    query: { kinds: ['listing'], tags: ['offer:rent', 'offer:lease'] },
  },
  {
    collection: 'listings',
    slug: 'property-listings',
    name: 'Property',
    description: 'Houses, apartments, rooms and land, as published under the OpenProperty profile.',
    query: { kinds: ['listing'], tags: ['subject:property'] },
  },
  {
    collection: 'listings',
    slug: 'car-listings',
    name: 'Cars',
    description: 'Cars, motorcycles, trucks, vans and RVs, as published under the OpenCar profile.',
    query: { kinds: ['listing'], tags: ['subject:car'] },
  },
  {
    collection: 'listings',
    slug: 'sold-and-closed',
    name: 'Sold and closed',
    /* The outcome, which is the thing every listing site throws away. The
       spec asks sellers to keep a closed listing served for ninety days so a
       directory learns it sold rather than inferring it from a 404. */
    description: 'Listings the seller has marked closed, kept so the outcome is knowable.',
    query: { kinds: ['listing'], tags: ['closed'] },
  },
  {
    collection: 'housing',
    slug: 'housing-market',
    name: 'Housing market by region',
    description: 'Median prices, sales, inventory and days on market, monthly.',
    query: { kinds: ['housing-market'] },
  },
  {
    collection: 'population',
    slug: 'population-countries',
    name: 'Countries',
    description: 'Population and demography for every country.',
    query: { kinds: ['population-area'], tags: ['level-country'] },
  },
  /* A feed's tags are ANY-of, so "US states" cannot be level-state AND in-us;
     the US levels are cut by the source that writes them instead. The tree
     itself (AND semantics) is the /population pages and the population API. */
  {
    collection: 'population',
    slug: 'population-us',
    name: 'US states, cities and ZIP codes',
    description: 'Population, income, housing and work for every US state, city and ZIP code.',
    query: { kinds: ['population-area'], sources: ['census-acs'] },
  },
  {
    collection: 'population',
    slug: 'population-world-cities',
    name: 'Cities of the world',
    description: 'Every city of 15,000 or more outside the United States, by region.',
    query: { kinds: ['population-area'], sources: ['geonames-cities'] },
  },
  {
    collection: 'events',
    slug: 'upcoming-events',
    name: 'Coming up',
    description: 'Concerts, festivals and shows still to come, soonest first.',
    query: { kinds: ['event'], upcoming: true },
  },
  {
    collection: 'events',
    slug: 'upcoming-concerts',
    name: 'Upcoming concerts',
    description: 'Concerts still to come.',
    query: { kinds: ['event'], tags: ['type:concert'], upcoming: true },
  },
  {
    collection: 'events',
    slug: 'events-with-tickets',
    name: 'On sale',
    description: 'Upcoming events with a link to their ticketing page.',
    query: { kinds: ['event'], tags: ['tickets'], upcoming: true },
  },
  {
    collection: 'events',
    slug: 'music-festivals',
    name: 'Music festivals',
    description: 'Every music festival Wikidata knows, with its website, place and genres.',
    query: { kinds: ['festival'] },
  },
  {
    collection: 'events',
    slug: 'setlists',
    name: 'Setlists',
    description: 'Past events with a setlist, on MusicBrainz or setlist.fm.',
    query: { kinds: ['event'], tags: ['setlist'] },
  },
  {
    collection: 'housing',
    slug: 'housing-by-state',
    name: 'By state',
    description: 'State-level housing market figures.',
    query: { kinds: ['housing-market'], tags: ['state'] },
  },
  {
    collection: 'health',
    slug: 'providers',
    name: 'US healthcare providers',
    description:
      'Every clinician and healthcare organization holding an NPI, with specialty and location.',
    query: { kinds: ['provider'] },
  },
  {
    collection: 'health',
    slug: 'provider-organizations',
    name: 'Hospitals, pharmacies and clinics',
    description:
      'The organization half of the registry: hospitals, pharmacies, laboratories and agencies.',
    query: { kinds: ['provider'], tags: ['organization'] },
  },
  {
    collection: 'injuries',
    slug: 'injury-estimates',
    name: 'National injury estimates by product',
    query: { kinds: ['estimate'] },
  },
  {
    collection: 'injuries',
    slug: 'rising-injury-estimates',
    name: 'Injuries rising 25% or more on the year',
    query: { kinds: ['estimate'], tags: ['rising'] },
  },
  {
    collection: 'injuries',
    slug: 'er-visits',
    name: 'ER injury visits',
    query: { kinds: ['er-visit'] },
  },
  {
    collection: 'injuries',
    slug: 'er-visit-deaths',
    name: 'ER visits that ended in a death',
    query: { kinds: ['er-visit'], tags: ['fatal'] },
  },
  {
    collection: 'injuries',
    slug: 'er-visit-admissions',
    name: 'ER injury visits admitted to hospital',
    query: { kinds: ['er-visit'], tags: ['admitted'] },
  },
  {
    collection: 'injuries',
    slug: 'e-mobility-injuries',
    name: 'E-bike, e-scooter and hoverboard injuries',
    query: { tags: ['e-mobility'] },
  },
  {
    collection: 'injuries',
    slug: 'pickleball-injuries',
    name: 'Pickleball injuries',
    query: { tags: ['pickleball'] },
  },
  {
    collection: 'injuries',
    slug: 'racquet-sport-injuries',
    name: 'Pickleball, tennis and racquet sport injuries',
    query: { tags: ['racquet-sports'] },
  },
  {
    collection: 'injuries',
    slug: 'sports-venue-injuries',
    name: 'Injuries at sports venues',
    query: { kinds: ['er-visit'], tags: ['at-sports-venue'] },
  },
  {
    collection: 'injuries',
    slug: 'toddler-injuries',
    name: 'Injuries to children under five',
    query: { kinds: ['er-visit'], tags: ['age-0-4'] },
  },
  {
    collection: 'injuries',
    slug: 'older-adult-injuries',
    name: 'Injuries to adults 65 and over',
    query: { kinds: ['er-visit'], tags: ['age-65-plus'] },
  },
  {
    collection: 'parts',
    slug: 'appliance-recalls',
    name: 'Product recalls',
    query: { kinds: ['recall'] },
  },
  {
    collection: 'parts',
    slug: 'new-appliance-models',
    name: 'New appliance models',
    query: { kinds: ['appliance-model'] },
  },
  {
    collection: 'parts',
    slug: 'kitchen-appliances',
    name: 'Kitchen appliances',
    query: { kinds: ['appliance-model'], tags: ['kitchen'] },
  },
  {
    collection: 'parts',
    slug: 'laundry-appliances',
    name: 'Laundry appliances',
    query: { kinds: ['appliance-model'], tags: ['laundry'] },
  },
  {
    collection: 'parts',
    slug: 'hvac-equipment',
    name: 'HVAC & water heating',
    query: { kinds: ['appliance-model'], tags: ['hvac'] },
  },
  {
    collection: 'games',
    slug: 'new-on-steam',
    name: 'New on Steam',
    query: { sources: ['steam-new-releases'] },
  },
  {
    collection: 'games',
    slug: 'coming-soon-steam',
    name: 'Coming soon on Steam',
    query: { sources: ['steam-coming-soon'], upcoming: true },
  },
  {
    collection: 'games',
    slug: 'steam-top-sellers',
    name: 'Steam top sellers',
    query: { sources: ['steam-top-sellers'] },
  },
  {
    collection: 'packages',
    slug: 'npm-latest',
    name: 'npm: latest versions',
    query: { sources: ['npm'] },
  },
  {
    collection: 'packages',
    slug: 'pypi-latest',
    name: 'PyPI: latest releases',
    query: { sources: ['pypi'] },
  },
  {
    collection: 'packages',
    slug: 'crates-latest',
    name: 'crates.io: latest',
    query: { sources: ['crates'] },
  },
  {
    collection: 'packages',
    slug: 'huggingface-models',
    name: 'Hugging Face: new models',
    query: { sources: ['huggingface-models'] },
  },
  {
    collection: 'packages',
    slug: 'kaggle-datasets',
    name: 'Kaggle: datasets',
    description:
      'Public Kaggle datasets with licence, size, usability score, votes and downloads: what changed lately plus the most voted. Listings link back to Kaggle; no data is copied.',
    query: { sources: ['kaggle-datasets-updated', 'kaggle-datasets-top'] },
  },
  {
    collection: 'packages',
    slug: 'mcp-packages',
    name: 'MCP servers on npm and PyPI',
    query: { q: 'mcp', sources: ['npm', 'pypi'] },
  },
  {
    collection: 'packages',
    slug: 'nist-software-releases',
    name: 'NIST software releases',
    description:
      'New releases of the software NIST publishes on GitHub under usnistgov: OSCAL, FiPy, NEMO, JARVIS-Tools, the SP 800-90B entropy assessment and the rest.',
    query: { sources: ['github-releases-nist'] },
  },
  {
    collection: 'filings',
    slug: 'form-d-raises',
    name: 'Form D: who raised money',
    query: { sources: ['edgar-form-d'] },
  },
  {
    collection: 'filings',
    slug: 'insider-trades',
    name: 'Form 4: insider trades',
    query: { sources: ['edgar-form-4'] },
  },
  {
    collection: 'filings',
    slug: 'material-events',
    name: '8-K: material events',
    query: { sources: ['edgar-8k'] },
  },
  {
    collection: 'filings',
    slug: 'federal-register',
    name: 'Federal Register: newest documents',
    query: { sources: ['federal-register'] },
  },
  {
    collection: 'law',
    slug: 'court-opinions',
    name: 'Court opinions',
    description:
      'Every opinion, as it is published and from the catalogue: the case name, the court, the date filed and the syllabus where there is one.',
    query: { kinds: ['opinion'] },
  },
  {
    collection: 'law',
    slug: 'scotus-opinions',
    name: 'Supreme Court opinions',
    description:
      'Opinions of the Supreme Court of the United States, from its own feed as they are published and from the catalogue for every case in the Supreme Court Database.',
    // A feed query ANDs its clauses, so this is the tag alone: the SCOTUS
    // feed source tags every row with its court id, and the catalogue tags a
    // cluster `scotus` when the Supreme Court Database knows it.
    query: { kinds: ['opinion'], tags: ['scotus'] },
  },
  {
    collection: 'law',
    slug: 'precedential-opinions',
    name: 'Precedential opinions',
    description: 'Opinions marked precedential (published), which are the ones that bind.',
    query: { kinds: ['opinion'], tags: ['precedential'] },
  },
  {
    collection: 'law',
    slug: 'oral-arguments',
    name: 'Oral arguments',
    description: 'Oral argument recordings, each with its MP3 and duration.',
    query: { kinds: ['oral-argument'] },
  },
  {
    collection: 'law',
    slug: 'federal-dockets',
    name: 'Federal dockets',
    description:
      'Dockets from PACER as CourtListener sees them: case name, docket number, court, nature of suit, cause, dates filed and terminated.',
    query: { kinds: ['docket'] },
  },
  {
    collection: 'law',
    slug: 'federal-judges',
    name: 'Judges',
    description:
      'Judges and other people in the CourtListener people database, with their positions.',
    query: { kinds: ['judge'] },
  },
  {
    collection: 'law',
    slug: 'judicial-financial-disclosures',
    name: 'Judicial financial disclosures',
    description:
      'Financial disclosure reports federal judges file, one row per report, with the PDF.',
    query: { kinds: ['financial-disclosure'] },
  },
  {
    collection: 'law',
    slug: 'courts',
    name: 'Courts',
    description:
      'Every court CourtListener knows, with its jurisdiction, citation string and dates.',
    query: { kinds: ['court'] },
  },
  {
    collection: 'music',
    slug: 'new-albums',
    name: 'Upcoming albums',
    query: { tags: ['album'], upcoming: true },
  },
  {
    collection: 'music',
    slug: 'new-singles',
    name: 'Upcoming singles',
    query: { tags: ['single'], upcoming: true },
  },
  { collection: 'books', slug: 'new-books', name: 'New books', query: {} },
  {
    collection: 'tabletop',
    slug: 'mtg-set-calendar',
    name: 'Magic sets and release dates',
    query: { kinds: ['set'] },
  },
  {
    collection: 'tabletop',
    slug: 'mtg-mythics',
    name: 'Magic: new mythics and rares',
    query: { kinds: ['card'], tags: ['mythic', 'rare'] },
  },
  { collection: 'space', slug: 'launches', name: 'Rocket launches', query: { upcoming: true } },
  {
    collection: 'space',
    slug: 'spacex-launches',
    name: 'SpaceX launches',
    query: { tags: ['spacex'], upcoming: true },
  },
  { collection: 'chess', slug: 'chess-live', name: 'Chess: tournaments and rounds', query: {} },
  {
    collection: 'alerts',
    slug: 'big-earthquakes',
    name: 'Earthquakes M5+',
    query: { kinds: ['earthquake'], tags: ['moderate', 'strong', 'major'] },
  },
  {
    collection: 'alerts',
    slug: 'disasters',
    name: 'Global disasters',
    query: { kinds: ['disaster'] },
  },
  { collection: 'outages', slug: 'outages-all', name: 'Vendor incidents', query: {} },
  {
    collection: 'outages',
    slug: 'ai-outages',
    name: 'AI platform incidents',
    query: { tags: ['openai', 'claude'] },
  },
  {
    collection: 'extensions',
    slug: 'new-firefox-addons',
    name: 'New Firefox add-ons',
    query: { sources: ['firefox-new-extensions'] },
  },
  {
    collection: 'extensions',
    slug: 'new-vscode-extensions',
    name: 'New VS Code extensions',
    query: { sources: ['vscode-new-extensions'] },
  },
  {
    collection: 'mcp',
    slug: 'new-mcp-servers',
    name: 'New MCP servers',
    query: { kinds: ['mcp-server'] },
  },
  {
    collection: 'mcp',
    slug: 'mcp-remote-servers',
    name: 'Remote MCP servers',
    query: { tags: ['remote'] },
  },
  {
    collection: 'mcp',
    slug: 'mcp-packaged-servers',
    name: 'MCP servers packaged as images',
    query: { sources: ['docker-mcp-catalog'] },
  },
  {
    collection: 'workflows',
    slug: 'claude-workflows',
    name: 'Claude workflows',
    query: { kinds: ['workflow'] },
  },
  {
    collection: 'workflows',
    slug: 'workflow-library',
    name: 'The workflow library',
    query: { sources: ['reddit-claude-workflows'] },
  },
  {
    collection: 'skills',
    slug: 'new-skills',
    name: 'New skills',
    query: { kinds: ['skill'] },
  },
  {
    collection: 'agents',
    slug: 'new-subagents',
    name: 'New subagents',
    query: { kinds: ['agent'] },
  },
  {
    collection: 'commands',
    slug: 'new-slash-commands',
    name: 'New slash commands',
    query: { kinds: ['command'] },
  },
  {
    collection: 'plugins',
    slug: 'new-plugins',
    name: 'New plugins',
    query: { kinds: ['plugin'] },
  },
  {
    collection: 'hooks',
    slug: 'new-hooks',
    name: 'New hooks',
    query: { kinds: ['hook'] },
  },
  { collection: 'health', slug: 'fda-recalls', name: 'FDA recalls', query: { kinds: ['recall'] } },
  {
    collection: 'health',
    slug: 'trials-recruiting',
    name: 'Clinical trials now recruiting',
    query: { sources: ['clinical-trials-recruiting'] },
  },
  {
    collection: 'research',
    slug: 'ai-papers',
    name: 'New AI papers',
    query: { sources: ['arxiv-ai'] },
  },
  {
    collection: 'research',
    slug: 'security-papers',
    name: 'New security papers',
    query: { sources: ['arxiv-security'] },
  },
  {
    collection: 'algorithms',
    slug: 'algorithm-dictionary',
    name: 'NIST dictionary of algorithms and data structures',
    query: { sources: ['nist-dads'] },
  },
  {
    collection: 'algorithms',
    slug: 'algorithms-on-wikidata',
    name: 'Algorithms and data structures on Wikidata',
    query: { sources: ['wikidata-algorithms'] },
  },
  {
    collection: 'algorithms',
    slug: 'ml-methods',
    name: 'Machine-learning methods (Papers With Code archive)',
    query: { sources: ['pwc-methods'] },
  },
  {
    collection: 'algorithms',
    slug: 'ml-datasets',
    name: 'Machine-learning datasets (Papers With Code archive)',
    query: { sources: ['pwc-datasets'] },
  },
  {
    collection: 'algorithms',
    slug: 'rosetta-tasks',
    name: 'Rosetta Code programming tasks',
    query: { sources: ['rosetta-code'] },
  },
  {
    collection: 'algorithms',
    slug: 'algorithm-implementations',
    name: 'Algorithm implementations by language (The Algorithms)',
    query: { sources: ['thealgorithms'] },
  },
  {
    collection: 'models',
    slug: 'models-and-prices',
    name: 'Every model and what it costs',
    description:
      'One row per provider offering: the price per million tokens, the context window and what the model can do. Newest entry first.',
    query: { sources: ['models-dev-offerings'] },
  },
  {
    collection: 'models',
    slug: 'open-weight-models',
    name: 'Open-weight models',
    query: { kinds: ['model'], tags: ['open-weights'] },
  },
  {
    collection: 'models',
    slug: 'free-models',
    name: 'Models served free',
    description: 'Offerings whose provider publishes a price of zero in and out.',
    query: { kinds: ['model'], tags: ['free'] },
  },
  {
    collection: 'models',
    slug: 'tool-calling-models',
    name: 'Models that call tools',
    query: { kinds: ['model'], tags: ['tool-call'] },
  },
  {
    collection: 'models',
    slug: 'reasoning-models',
    name: 'Reasoning models',
    query: { kinds: ['model'], tags: ['reasoning'] },
  },
  {
    collection: 'models',
    slug: 'model-catalog',
    name: 'The lab catalogue',
    description: 'One entry per model as its maker published it, with a page of its own.',
    query: { kinds: ['catalog-model'] },
  },
  {
    collection: 'models',
    slug: 'model-providers',
    name: 'Providers',
    query: { kinds: ['provider'] },
  },
  {
    collection: 'research',
    slug: 'algorithm-papers',
    name: 'New algorithm papers (OpenAlex)',
    query: { sources: ['openalex-algorithms'] },
  },
  {
    collection: 'research',
    slug: 'nist-datasets',
    name: 'NIST datasets, by last revision',
    description:
      'Every dataset on the NIST Science Data Portal as it is published or revised: title, abstract, DOI, version, research themes and authors. Public domain.',
    query: { sources: ['nist-datasets'] },
  },
  {
    collection: 'research',
    slug: 'nist-drafts-open-for-comment',
    name: 'NIST security drafts open for comment',
    description:
      'The SP 800, FIPS, IR, white paper and AI drafts NIST is taking public comment on right now, with the date each closes. A draft leaves when its period ends.',
    query: { sources: ['nist-csrc-drafts'], tags: ['status:open'] },
  },
  {
    collection: 'packages',
    slug: 'go-tagged',
    name: 'Go: tagged module versions',
    query: { sources: ['go-modules'] },
  },
  {
    collection: 'automotive',
    slug: 'do-not-drive',
    name: 'Do not drive: the urgent recalls',
    description: 'Recalls where NHTSA’s advice is to stop driving the car or park it outside.',
    query: { kinds: ['recall'], tags: ['do-not-drive', 'park-outside'] },
  },
  {
    collection: 'automotive',
    slug: 'vehicle-recalls',
    name: 'Vehicle recalls',
    query: { kinds: ['recall'] },
  },
  {
    collection: 'automotive',
    slug: 'owner-complaints',
    name: 'What owners report going wrong',
    query: { kinds: ['complaint'] },
  },
  {
    collection: 'automotive',
    slug: 'crashes-and-fires',
    name: 'Complaints involving a crash or a fire',
    query: { kinds: ['complaint'], tags: ['crash', 'fire', 'injury', 'fatality'] },
  },
  {
    collection: 'automotive',
    slug: 'crash-test-ratings',
    name: 'Crash-test ratings',
    query: { kinds: ['safety-rating'] },
  },
  {
    collection: 'automotive',
    slug: 'vehicle-catalog',
    name: 'Makes, models and years',
    query: { kinds: ['model'] },
  },
  /*
   * The same automotive data indexed by the PART that failed rather than
   * by the vehicle it was bolted to.
   *
   * There is no free car-parts catalogue with year/make/model fitment --
   * ACES/VCdb and TecDoc are both subscription, and eBay's Browse API is
   * the only free source of real fitment, which this deployment cannot
   * use. What IS free and already flowing is NHTSA's component taxonomy,
   * which goes down to the individual fastener ('SUSPENSION:FRONT:
   * SPRINGS:LEAF SPRING ASSEMBLY:U-BOLT, LEAF SPRING TO AXLE').
   *
   * So these are feeds, not a new source: the adapter already slugifies
   * Component into tags, and nothing needs to be fetched again. Every tag
   * below was checked against the live API before being written down.
   *
   * Two of them look misspelt and are not. `slugify` drops "/" instead of
   * turning it into a hyphen, so a component containing one collapses into a
   * single run-on word: LATCHES/LOCKS/LINKAGES is `latcheslockslinkages` and
   * VISIBILITY/WIPER is `visibilitywiper`. The hyphenated spellings match
   * nothing. Changing slugify would be the real fix, but it would silently
   * re-tag every adapter in the deployment and orphan the tags already
   * written, so the feeds use what is actually in the data.
   */
  {
    collection: 'automotive',
    slug: 'parts-brakes',
    name: 'Brakes',
    description:
      'Braking recalls and complaints across every manufacturer: hydraulic, air and parking brakes.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: {
      kinds: ['recall', 'complaint'],
      tags: ['service-brakes-hydraulic', 'service-brakes-air', 'parking-brake'],
    },
  },
  {
    collection: 'automotive',
    slug: 'parts-airbags',
    name: 'Airbags and restraints',
    description: 'The restraint system: airbags, inflators, seat belts and child seats.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['air-bags', 'seat-belts', 'child-seat'] },
  },
  {
    collection: 'automotive',
    slug: 'parts-tires-and-wheels',
    name: 'Tires and wheels',
    description:
      'Tire and wheel recalls, including the tire-only campaigns that never name a vehicle.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['tires', 'wheels'] },
  },
  {
    collection: 'automotive',
    slug: 'parts-electrical',
    name: 'Electrical system',
    description:
      'Wiring, charging, control modules and lighting — the largest single component category.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['electrical-system', 'exterior-lighting'] },
  },
  {
    collection: 'automotive',
    slug: 'parts-fuel-system',
    name: 'Fuel system',
    description: 'Pumps, lines, tanks and injection, where a defect usually means a fire risk.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: {
      kinds: ['recall', 'complaint'],
      tags: ['fuel-system-gasoline', 'fuel-system-diesel', 'fuel-system-other'],
    },
  },
  {
    collection: 'automotive',
    slug: 'parts-engine-and-powertrain',
    name: 'Engine and powertrain',
    description: 'Engine, cooling, transmission, driveline and axles.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: {
      kinds: ['recall', 'complaint'],
      tags: ['engine', 'power-train', 'engine-and-engine-cooling'],
    },
  },
  {
    collection: 'automotive',
    slug: 'parts-steering-and-suspension',
    name: 'Steering and suspension',
    description: 'Steering gear, columns, springs, control arms and the fasteners holding them on.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['steering', 'suspension'] },
  },
  {
    collection: 'automotive',
    slug: 'parts-structure-and-body',
    name: 'Structure and body',
    description: 'Frame, body, latches and locks.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['structure', 'latcheslockslinkages'] },
  },
  {
    collection: 'automotive',
    slug: 'parts-visibility',
    name: 'Glass, mirrors and wipers',
    description: 'Windshields, mirrors, defrosters and wiper systems.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['visibilitywiper', 'visibility'] },
  },
  {
    collection: 'automotive',
    slug: 'parts-equipment',
    name: 'Equipment and aftermarket parts',
    description:
      'Recalls filed against a part rather than a vehicle: aftermarket equipment, cameras and accessories.',
    /* Recalls and complaints together: a recall is the manufacturer
       admitting it, a complaint is an owner noticing first. */
    query: { kinds: ['recall', 'complaint'], tags: ['equipment', 'back-over-prevention'] },
  },
  /* Markets. The first two are the worldwide half and the rest are US, which
     is the shape of what is actually given away: the register of the world's
     venues is public, and their prices are not. */
  {
    collection: 'markets',
    slug: 'world-exchanges',
    name: 'World exchanges',
    description:
      'Every operating market venue on earth from the ISO 10383 register, across 149 countries, with its operator, LEI, category and city.',
    query: { kinds: ['exchange'] },
  },
  {
    collection: 'markets',
    slug: 'exchange-changes',
    name: 'Exchanges opening, closing and renaming',
    description:
      'Market identifier codes newly registered, updated or expired. An expired code is an exchange that closed or merged.',
    query: { kinds: ['exchange'], tags: ['expired', 'updated'] },
  },
  {
    collection: 'markets',
    slug: 'fx-rates',
    name: 'Euro FX reference rates',
    query: { kinds: ['fx-rate'] },
  },
  {
    collection: 'blockchain',
    slug: 'blockchain',
    name: 'Free blockchain data sources',
    query: { kinds: ['api-provider'] },
  },
  {
    collection: 'blockchain',
    slug: 'blockchain-bitcoin',
    name: 'Free Bitcoin data sources',
    query: { kinds: ['api-provider'], tags: ['chain:btc'] },
  },
  {
    collection: 'blockchain',
    slug: 'blockchain-rpc',
    name: 'Free blockchain RPC services',
    query: { kinds: ['api-provider'], tags: ['feature:rpc'] },
  },
  {
    collection: 'crypto',
    slug: 'top-100',
    name: 'Top 100 by market cap',
    query: { kinds: ['asset'], tags: ['rank:top100'] },
  },
  {
    collection: 'crypto',
    slug: 'all-assets',
    name: 'Every asset by market cap',
    query: { kinds: ['asset'] },
  },
  {
    collection: 'crypto',
    slug: 'pairs-kraken',
    name: 'Kraken spot pairs',
    query: { kinds: ['pair'], tags: ['venue:kraken'] },
  },
  {
    collection: 'crypto',
    slug: 'pairs-coinbase',
    name: 'Coinbase spot pairs',
    query: { kinds: ['pair'], tags: ['venue:coinbase'] },
  },
  {
    collection: 'crypto',
    slug: 'pairs-binance-us',
    name: 'Binance.US spot pairs',
    query: { kinds: ['pair'], tags: ['venue:binance-us'] },
  },
  {
    collection: 'crypto',
    slug: 'pairs-gemini',
    name: 'Gemini spot pairs',
    query: { kinds: ['pair'], tags: ['venue:gemini'] },
  },
  {
    collection: 'crypto',
    slug: 'usd-pairs',
    name: 'Dollar-quoted pairs, every venue',
    query: { kinds: ['pair'], tags: ['stable-quote'] },
  },
  {
    collection: 'markets',
    slug: 'us-symbols',
    name: 'US symbols',
    description: 'Every tradable US equity and crypto asset Alpaca lists, refreshed daily.',
    query: { kinds: ['symbol'] },
  },
  {
    collection: 'markets',
    slug: 'price-history',
    name: 'Price history',
    description:
      'Four hundred daily bars for every active US equity, one item a symbol, refreshed after each session settles.',
    query: { kinds: ['history'] },
  },
  {
    collection: 'markets',
    slug: 'fundamentals',
    name: 'Fundamentals',
    description:
      'Revenue, income, EPS, assets, cash and shares from every SEC filer’s XBRL facts, one item a company, walked weekly.',
    query: { kinds: ['fundamentals'] },
  },
  {
    collection: 'markets',
    slug: 'us-dividends',
    name: 'US dividends',
    query: { kinds: ['dividend'] },
  },
  {
    collection: 'markets',
    slug: 'stock-splits',
    name: 'Stock splits',
    query: { kinds: ['split'] },
  },
  {
    collection: 'markets',
    slug: 'reverse-splits',
    name: 'Reverse splits',
    description:
      'A reverse split usually follows a long fall in the share price, and often precedes a delisting notice.',
    query: { kinds: ['split'], tags: ['reverse-split'] },
  },
  {
    collection: 'markets',
    slug: 'mergers-and-spinoffs',
    name: 'Mergers, acquisitions and spin-offs',
    query: { kinds: ['merger', 'spin-off'] },
  },
  {
    collection: 'markets',
    slug: 'delistings',
    name: 'Delistings and ticker changes',
    query: { kinds: ['delisting', 'name-change'] },
  },
  {
    collection: 'markets',
    slug: 'trading-halts',
    name: 'US trading halts',
    query: { kinds: ['halt'] },
  },
  {
    collection: 'markets',
    slug: 'regulatory-halts',
    name: 'SEC suspensions and listing-rule halts',
    description: 'The halts that are a regulator acting rather than a price moving quickly.',
    query: { kinds: ['halt'], tags: ['regulatory'] },
  },
  {
    collection: 'markets',
    slug: 'market-news',
    name: 'Market news',
    query: { kinds: ['market-news'] },
  },
  /* Crime. Cut three ways, because there are three questions people arrive
     with: what happened near me, what kind of thing is happening, and how does
     a whole place compare. The per-city feeds are generated from the adapter's
     own city list further down rather than written out twice. */
  {
    collection: 'crime',
    slug: 'police-updates-ca',
    name: 'California police updates',
    description:
      'Public police announcements from participating California cities over 50,000 residents, checked hourly. City-level locations and publication dates.',
    query: { kinds: ['police-update'], tags: ['ca'] },
  },
  {
    collection: 'crime',
    slug: 'crime-reports',
    name: 'Crime reports',
    description: 'Every incident-level report the collection ingests, newest first.',
    query: { kinds: ['crime-report'] },
  },
  {
    collection: 'crime',
    slug: 'violent-crime',
    name: 'Violent crime',
    query: { kinds: ['crime-report'], tags: ['homicide', 'assault', 'robbery', 'sex-offense'] },
  },
  {
    collection: 'crime',
    slug: 'homicides',
    name: 'Homicides',
    query: { kinds: ['crime-report'], tags: ['homicide'] },
  },
  {
    collection: 'crime',
    slug: 'burglary-and-theft',
    name: 'Burglary and theft',
    query: { kinds: ['crime-report'], tags: ['burglary', 'theft', 'vehicle-theft'] },
  },
  {
    collection: 'crime',
    slug: 'crime-uk',
    name: 'Crime in England, Wales and Northern Ireland',
    query: { kinds: ['crime-report'], tags: ['gb'] },
  },
  {
    collection: 'crime',
    slug: 'crime-by-state',
    name: 'US crime by state and year',
    description:
      'The FBI’s estimates, which are comparable between states in a way that summing city portals is not.',
    query: { kinds: ['crime-estimate'] },
  },
  /* Public money. Cut by what a reader is: a supplier looking for work wants
     tenders, a journalist wants awards, and both want the big ones. */
  {
    collection: 'public-money',
    slug: 'public-contracts',
    name: 'Public contracts awarded',
    description: 'Money committed: contracts and grants that have been awarded to somebody.',
    query: { kinds: ['contract-award', 'grant-award'] },
  },
  {
    collection: 'public-money',
    slug: 'open-tenders',
    name: 'Tenders open for bidding',
    description: 'Money about to be spent, and still open to bid on.',
    query: { kinds: ['tender'] },
  },
  {
    collection: 'public-money',
    slug: 'big-awards',
    name: 'The eight-figure awards',
    query: { tags: ['million-plus'] },
  },
  {
    collection: 'public-money',
    slug: 'us-federal-spending',
    name: 'US federal contracts and grants',
    query: { kinds: ['contract-award', 'grant-award', 'loan', 'direct-payment'], tags: ['us'] },
  },
  {
    collection: 'public-money',
    slug: 'eu-procurement',
    name: 'EU procurement',
    query: { tags: ['eu'] },
  },
  {
    collection: 'public-money',
    slug: 'uk-procurement',
    name: 'UK procurement',
    query: { tags: ['gb'] },
  },

  /* Housing. The events first, then the series: a sale and a permit are things
     that happened, and an index is a summary of many of them. */
  {
    collection: 'housing',
    slug: 'san-jose-homes',
    name: 'San Jose homes',
    description:
      'Homes found by the Ruuster saved search: 2+ bedrooms, 1+ bathrooms, 750+ square feet, 4,500+ square foot lots, built in 2000 or later. Listings retain their last observed status.',
    query: { sources: ['ruuster-san-jose-homes'], kinds: ['property-listing'] },
  },
  {
    collection: 'housing',
    slug: 'rental-listings',
    name: 'Homes and apartments for rent',
    description:
      'Rental listings with the monthly rent, beds, baths, photos and map position: California MLS lease listings, and the vacancies property managers publish on their own AppFolio and Buildium pages. A listing that leaves its source is kept, marked off market.',
    query: { kinds: ['property-listing'], tags: ['rental'] },
  },
  {
    collection: 'housing',
    slug: 'homes-for-sale',
    name: 'Homes for sale',
    description:
      'Active MLS listings of homes for sale in California metros, with price, photos, map position and the listing agent.',
    query: { kinds: ['property-listing'], tags: ['for-sale'] },
  },
  {
    collection: 'housing',
    slug: 'property-sales',
    name: 'Property sales',
    description:
      'Recorded property sales with the address and the price actually paid: England and Wales, and the US jurisdictions that publish theirs.',
    query: { kinds: ['property-sale'] },
  },
  {
    collection: 'housing',
    slug: 'us-property-sales',
    name: 'US property sales',
    description:
      'Recorded sales from US public records: Connecticut, Allegheny County (Pittsburgh) and New York City, with the address and the price paid.',
    query: { kinds: ['property-sale'], tags: ['us'] },
  },
  {
    collection: 'housing',
    slug: 'commercial-property-sales',
    name: 'Commercial property sales',
    description:
      'Recorded sales of commercial, industrial and mixed-use property: offices, shops, hotels, warehouses and factories.',
    query: { kinds: ['property-sale'], tags: ['use:commercial', 'use:industrial', 'use:mixed'] },
  },
  {
    collection: 'housing',
    slug: 'rents',
    name: 'Rents',
    description:
      'What a home rents for, by area and bedroom count: HUD Fair Market Rents for every US metropolitan area and county.',
    query: { kinds: ['housing-statistic'], tags: ['rent'] },
  },
  {
    collection: 'housing',
    slug: 'million-pound-homes',
    name: 'Homes sold for £1m and up',
    query: { kinds: ['property-sale'], tags: ['million-plus'] },
  },
  {
    collection: 'housing',
    slug: 'new-builds',
    name: 'New-build sales',
    query: { kinds: ['property-sale'], tags: ['new-build'] },
  },
  {
    collection: 'housing',
    slug: 'building-permits',
    name: 'Building permits',
    description: 'What is about to be built, months before ground is broken.',
    query: { kinds: ['building-permit'] },
  },
  {
    collection: 'housing',
    slug: 'new-construction',
    name: 'New construction permits',
    query: { kinds: ['building-permit'], tags: ['new-construction'] },
  },
  {
    collection: 'housing',
    slug: 'house-prices',
    name: 'House prices and mortgage rates',
    query: { kinds: ['housing-statistic'] },
  },
  {
    collection: 'housing',
    slug: 'mortgage-rates',
    name: 'US mortgage rates',
    query: { kinds: ['housing-statistic'], tags: ['mortgage'] },
  },

  /* Jobs. A statistic describes the market; a WARN notice names a company. */
  {
    collection: 'jobs',
    slug: 'jobs-report',
    name: 'The jobs numbers',
    description:
      'Unemployment, payrolls, openings, quits and earnings as the statistical agencies publish them.',
    query: { kinds: ['labour-statistic'] },
  },
  {
    collection: 'jobs',
    slug: 'us-jobs-report',
    name: 'US jobs report',
    query: { kinds: ['labour-statistic'], tags: ['bls'] },
  },
  {
    collection: 'jobs',
    slug: 'unemployment',
    name: 'Unemployment',
    query: { kinds: ['labour-statistic'], tags: ['unemployment', 'unemployment-rate'] },
  },
  {
    collection: 'jobs',
    slug: 'layoffs',
    name: 'Layoffs',
    description: 'WARN notices: the companies actually cutting jobs, named, counted and dated.',
    query: { kinds: ['layoff-notice'] },
  },
  {
    collection: 'jobs',
    slug: 'big-layoffs',
    name: 'Layoffs of 100 or more',
    query: { kinds: ['layoff-notice'], tags: ['hundred-plus'] },
  },

  /* Conflict & unrest. UCDP rows are lethal events with death counts; GDELT rows
     are the last day in the news. Source and feed slugs are unique database-wide. */
  {
    collection: 'conflict',
    slug: 'conflict-events',
    name: 'Armed conflict and unrest worldwide',
    description: 'Every UCDP and GDELT event in one feed, newest first.',
    query: { kinds: ['violence', 'unrest'] },
  },
  {
    collection: 'conflict',
    slug: 'conflict-fatal',
    name: 'Lethal conflict events (UCDP)',
    description:
      'Organized violence with at least one death, from the UCDP candidate and yearly datasets.',
    query: { tags: ['ucdp', 'fatal'] },
  },
  {
    collection: 'conflict',
    slug: 'conflict-last-day',
    name: 'Violence and unrest in the news (GDELT)',
    description:
      'Assaults, fights, mass violence and protests reported by two or more outlets in the last day.',
    query: { sources: ['gdelt-conflict'] },
  },
  {
    collection: 'conflict',
    slug: 'conflict-unrest',
    name: 'Protests and riots',
    query: { kinds: ['unrest'] },
  },

  /* Weather. `severe-weather-us` keeps its slug from when it lived under
     `alerts`, because it is a feed people may already be following and a feed
     URL is a promise. Migration 0010 moves the row rather than replacing it. */
  {
    collection: 'weather',
    slug: 'severe-weather-us',
    name: 'Severe weather (US)',
    description: 'Every active US warning, watch and advisory, minutes after the NWS issues it.',
    query: { kinds: ['alert'] },
  },
  {
    collection: 'weather',
    slug: 'tornadoes-and-thunderstorms',
    name: 'Tornadoes and severe thunderstorms',
    query: {
      kinds: ['alert'],
      tags: ['tornado-warning', 'tornado-watch', 'severe-thunderstorm-warning'],
    },
  },
  {
    collection: 'weather',
    slug: 'winter-storms',
    name: 'Winter storms and ice',
    query: {
      kinds: ['alert'],
      tags: ['winter-storm-warning', 'blizzard-warning', 'ice-storm-warning'],
    },
  },
  {
    collection: 'weather',
    slug: 'flooding',
    name: 'Flooding',
    query: { kinds: ['alert', 'flood'], tags: ['flash-flood-warning', 'flood-warning', 'flood'] },
  },
  {
    collection: 'weather',
    slug: 'hurricanes',
    name: 'Tropical cyclones',
    description:
      'Every advisory on every storm the National Hurricane Center is tracking, Atlantic and Pacific.',
    query: { kinds: ['cyclone'] },
  },
  {
    collection: 'weather',
    slug: 'major-hurricanes',
    name: 'Major hurricanes (category 3 and up)',
    query: { kinds: ['cyclone'], tags: ['major-hurricane'] },
  },
  {
    collection: 'weather',
    slug: 'space-weather',
    name: 'Space weather',
    description:
      'Geomagnetic storms, solar radiation storms and radio blackouts, with the NOAA scale and the stated impact on grids, GPS and HF radio.',
    query: { kinds: ['space-weather'] },
  },
  {
    collection: 'weather',
    slug: 'aurora-watch',
    name: 'Aurora watch',
    description: 'The G3 and stronger geomagnetic storms that drop the aurora into mid-latitudes.',
    query: { kinds: ['space-weather'], tags: ['aurora-likely'] },
  },
  {
    collection: 'weather',
    slug: 'wildfires',
    name: 'Wildfires worldwide',
    query: { kinds: ['wildfire'] },
  },
  {
    collection: 'weather',
    slug: 'natural-events',
    name: 'Natural events worldwide',
    description:
      'Storms, floods, drought, dust, snow and sea ice as NASA tracks them, each linked to the agency that reported it.',
    query: { kinds: ['storm', 'flood', 'drought', 'dust-and-haze', 'snow', 'sea-and-lake-ice'] },
  },
  {
    collection: 'ai-incidents',
    slug: 'rogue-agent-incidents',
    name: 'Rogue agent incidents',
    query: { kinds: ['incident'] },
  },
  {
    collection: 'ai-incidents',
    slug: 'ai-harms',
    name: 'AI harms as they are reported',
    query: { kinds: ['incident-report'] },
  },
  {
    collection: 'ai-incidents',
    slug: 'agent-research',
    name: 'Research on agents and multi-agent systems',
    query: { kinds: ['research'] },
  },
  {
    collection: 'news',
    slug: 'world-headlines',
    name: 'World headlines',
    query: { sources: ['news-world'] },
  },
  {
    collection: 'news',
    slug: 'nist-news',
    name: 'NIST news, events and blogs',
    description:
      'Everything NIST’s newsroom publishes, filed by the topic desk it came from: standards, metrology, physics, chemistry, materials, cybersecurity and IT, manufacturing, energy and environment, health, and the four NIST blogs.',
    query: { sources: ['nist-news'] },
  },
  {
    collection: 'news',
    slug: 'news-global-beats',
    name: 'Global beats: elections, economy, conflict, climate, health',
    query: { sources: ['news-global'] },
  },
  {
    collection: 'news',
    slug: 'live-news-channels',
    name: 'Live news channels you can watch',
    query: { kinds: ['channel'] },
  },
  // One per desk. The section is a tag on every story, so these are plain tag
  // queries rather than a second source per section.
  { collection: 'news', slug: 'news-us', name: 'US news', query: { tags: ['us'] } },
  { collection: 'news', slug: 'news-politics', name: 'Politics', query: { tags: ['politics'] } },
  { collection: 'news', slug: 'news-business', name: 'Business', query: { tags: ['business'] } },
  {
    collection: 'news',
    slug: 'news-technology',
    name: 'Technology',
    query: { tags: ['technology'] },
  },
  { collection: 'news', slug: 'news-sport', name: 'Sport', query: { tags: ['sport'] } },
  { collection: 'news', slug: 'news-climate', name: 'Climate', query: { tags: ['climate'] } },
  /*
   * Three desks the directory covers and no newsroom feed we list does, so they
   * have no address until the directory supplies one.
   */
  {
    collection: 'news',
    slug: 'news-entertainment',
    name: 'Entertainment',
    query: { tags: ['entertainment'] },
  },
  { collection: 'news', slug: 'news-food', name: 'Food', query: { tags: ['food'] } },
  { collection: 'news', slug: 'news-travel', name: 'Travel', query: { tags: ['travel'] } },
  /*
   * Not a desk any newsroom publishes: the small web is one writer per feed, so
   * it gets its own address rather than being mixed into a section a reader
   * opened expecting the wire.
   */
  {
    collection: 'news',
    slug: 'news-independent',
    name: 'The small web',
    query: { tags: ['independent'] },
  },
  {
    collection: 'domains',
    slug: 'new-tlds',
    name: 'New TLDs in the root zone',
    query: { kinds: ['delegation'] },
  },
  {
    collection: 'domains',
    slug: 'tld-launches',
    name: 'Sunrise and claims windows',
    query: { kinds: ['launch-phase'] },
  },
  {
    collection: 'domains',
    slug: 'tld-pipeline',
    name: 'Contracted and transitioning TLDs',
    query: { kinds: ['contracted', 'transition'] },
  },
  {
    collection: 'domains',
    slug: 'registry-changes',
    name: 'Registries and registrars changing hands',
    query: { kinds: ['registry-change'] },
  },
  {
    collection: 'domains',
    slug: 'growing-tlds',
    name: 'Fastest growing TLDs',
    query: { sources: ['fastest-growing-tlds'] },
  },
  {
    collection: 'domains',
    slug: 'declining-tlds',
    name: 'TLDs losing domains',
    query: { sources: ['shrinking-tlds'] },
  },
  {
    collection: 'domains',
    slug: 'domain-totals',
    name: 'How many domains exist',
    query: { kinds: ['domain-count'] },
  },
  {
    collection: 'domains',
    slug: 'brand-tlds',
    name: 'Brand TLDs',
    query: { kinds: ['tld'], tags: ['brand'] },
  },
  /*
   * The split itself is two feeds, because the split is the product. Everything
   * below them is a cut of the independent side: the commercial half is already
   * addressable in every podcast app there is, and a language feed over it would
   * be a worse Apple. The half worth slicing is the one nothing else lists.
   */
  {
    collection: 'podcasts',
    slug: 'self-hosted-podcasts',
    name: 'Self-hosted podcasts',
    query: { sources: ['podcasts-self-hosted'] },
  },
  {
    collection: 'podcasts',
    slug: 'commercially-hosted-podcasts',
    name: 'Podcasts on a commercial host',
    query: { sources: ['podcasts-commercial'] },
  },
  {
    collection: 'podcasts',
    slug: 'self-hosted-podcasts-en',
    name: 'Self-hosted podcasts in English',
    query: { sources: ['podcasts-self-hosted'], tags: ['lang:en'] },
  },
  {
    collection: 'podcasts',
    slug: 'self-hosted-podcasts-de',
    name: 'Self-hosted podcasts in German',
    query: { sources: ['podcasts-self-hosted'], tags: ['lang:de'] },
  },
  {
    collection: 'podcasts',
    slug: 'self-hosted-podcasts-es',
    name: 'Self-hosted podcasts in Spanish',
    query: { sources: ['podcasts-self-hosted'], tags: ['lang:es'] },
  },
  {
    collection: 'podcasts',
    slug: 'self-hosted-podcasts-fr',
    name: 'Self-hosted podcasts in French',
    query: { sources: ['podcasts-self-hosted'], tags: ['lang:fr'] },
  },
  /*
   * Aviation reads as one story per airport, so the feeds are cuts of the
   * cause rather than of the source: the delays, the weather that explains
   * them, and the airports where the weather is actually in the way.
   */
  {
    collection: 'aviation',
    slug: 'ground-stops-and-delays',
    name: 'Ground stops and delay programs',
    query: { kinds: ['ground-stop', 'ground-delay', 'airspace-flow', 'trajectory-options'] },
  },
  {
    collection: 'aviation',
    slug: 'weather-delays',
    name: 'Delays caused by weather',
    query: { sources: ['faa-nas-status'], tags: ['weather'] },
  },
  {
    collection: 'aviation',
    slug: 'airport-closures',
    name: 'Airport closures',
    query: { kinds: ['airport-closure'] },
  },
  {
    collection: 'aviation',
    slug: 'aviation-hazards',
    name: 'SIGMETs and AIRMETs in force',
    query: { kinds: ['aviation-hazard'] },
  },
  {
    collection: 'aviation',
    slug: 'airports-below-vfr',
    name: 'Airports below VFR',
    query: { kinds: ['observation'], tags: ['below-vfr'] },
  },
  {
    collection: 'aviation',
    slug: 'aviation-accidents',
    name: 'NTSB accidents and incidents',
    query: { kinds: ['accident'] },
  },
  {
    collection: 'aviation',
    slug: 'fatal-aviation-accidents',
    name: 'Fatal aviation accidents',
    query: { kinds: ['accident'], tags: ['fatal'] },
  },
  {
    collection: 'aviation',
    slug: 'accidents-in-instrument-conditions',
    name: 'Accidents in instrument conditions',
    query: { kinds: ['accident'], tags: ['instrument-conditions'] },
  },
  {
    collection: 'water',
    slug: 'rivers-in-flood',
    name: 'Rivers in flood',
    query: { kinds: ['river-gauge'], tags: ['flood:minor', 'flood:moderate', 'flood:major'] },
  },
  {
    collection: 'water',
    slug: 'coastal-gauges-in-flood',
    name: 'Coastal tide gauges at flood stage',
    description:
      'NOAA tide stations at or above their published flood category, with the observation datum and station-specific impact notes where available.',
    query: { kinds: ['coastal-gauge'], tags: ['flood:minor', 'flood:moderate', 'flood:major'] },
  },
  {
    collection: 'water',
    slug: 'major-flooding',
    name: 'Major and moderate flooding',
    query: { tags: ['significant-flooding'] },
  },
  {
    collection: 'water',
    slug: 'river-forecasts',
    name: 'Rivers forecast to flood',
    query: { kinds: ['river-forecast'] },
  },
  {
    collection: 'water',
    slug: 'coastal-flooding',
    name: 'Coastal flooding',
    query: { kinds: ['water-level'], tags: ['flooding'] },
  },
  {
    collection: 'water',
    slug: 'drought',
    name: 'Drought by state',
    query: { kinds: ['drought'] },
  },
  {
    collection: 'water',
    slug: 'extreme-drought',
    name: 'Extreme and exceptional drought',
    query: { tags: ['extreme-drought'] },
  },
  {
    collection: 'water',
    slug: 'surf-report',
    name: 'Surf report',
    query: { kinds: ['sea-state'], tags: ['waves'] },
  },
  {
    collection: 'water',
    slug: 'big-surf',
    name: 'Big surf',
    query: { tags: ['big-surf'] },
  },
  {
    collection: 'water',
    slug: 'groundswell',
    name: 'Long-period groundswell',
    query: { tags: ['groundswell'] },
  },
  {
    collection: 'water',
    slug: 'surf-forecasts',
    name: 'Surf zone forecasts',
    query: { kinds: ['surf-forecast'] },
  },
  {
    collection: 'water',
    slug: 'high-surf-advisories',
    name: 'High surf advisories and warnings',
    query: { tags: ['high-surf-advisory', 'high-surf-warning'] },
  },
  {
    collection: 'water',
    slug: 'rip-current-risk',
    name: 'High rip current risk',
    query: { tags: ['rip-current-risk:high'] },
  },
  {
    collection: 'water',
    slug: 'sea-temperature',
    name: 'Buoys and sea temperature',
    query: { kinds: ['sea-state', 'marine-observation'] },
  },
  {
    collection: 'aviation',
    slug: 'aircraft-emergencies',
    name: 'Aircraft declaring an emergency',
    query: { kinds: ['aircraft-emergency'] },
  },
  {
    collection: 'aviation',
    slug: 'military-aircraft',
    name: 'Military aircraft airborne',
    query: { kinds: ['aircraft-sighting'], tags: ['military'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'consumer-complaints',
    name: 'Consumer complaints',
    query: { kinds: ['complaint'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'complaints-in-their-own-words',
    name: 'Complaints in the consumer’s own words',
    query: { kinds: ['complaint'], tags: ['has-narrative'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'mortgage-complaints',
    name: 'Mortgage complaints',
    query: { kinds: ['complaint'], tags: ['mortgage'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'debt-collection-complaints',
    name: 'Debt collection complaints',
    query: { kinds: ['complaint'], tags: ['debt-collection'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'bank-mergers-and-failures',
    name: 'Bank mergers and failures',
    query: { kinds: ['structure-change'], tags: ['merger', 'establishment'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'branch-closings',
    name: 'Branches opening and closing',
    query: { kinds: ['structure-change'], tags: ['branch-closing', 'branch-opening'] },
  },
  {
    collection: 'deals',
    slug: 'coupon-codes',
    name: 'Coupon codes',
    description: 'Every deal across the sources that names a code a shopper can type at checkout.',
    query: { tags: ['coupon-code'] },
  },
  {
    collection: 'deals',
    slug: 'editors-picks',
    name: 'Editors’ picks',
    description:
      'The Slickdeals front page and the DealNews staff picks, which is what the deal desks themselves rate.',
    query: { tags: ['editors-pick'] },
  },
  {
    collection: 'deals',
    slug: 'amazon-deals',
    name: 'Amazon deals',
    query: { tags: ['amazon'] },
  },
  {
    collection: 'deals',
    slug: 'all-deals',
    name: 'All deals',
    description:
      'Every deal, sale, product and coupon across the five sources; Reddit posts are excluded unless they carry a code.',
    query: { kinds: ['deal', 'sale', 'product', 'coupon'] },
  },
  {
    collection: 'consumer-finance',
    slug: 'insured-banks',
    name: 'FDIC-insured banks',
    query: { kinds: ['institution'] },
  },
  // Sports: fixtures by state, the way the site's pages ask for them.
  {
    collection: 'sports',
    slug: 'live-now',
    name: 'Live now',
    query: { kinds: ['fixture'], tags: ['state:in'] },
  },
  {
    collection: 'sports',
    slug: 'upcoming-fixtures',
    name: 'Upcoming fixtures',
    query: { kinds: ['fixture'], tags: ['state:pre'], upcoming: true },
  },
  {
    collection: 'sports',
    slug: 'final-scores',
    name: 'Final scores',
    query: { kinds: ['fixture'], tags: ['state:post'] },
  },
  { collection: 'sports', slug: 'leagues', name: 'Leagues', query: { kinds: ['league'] } },
  {
    collection: 'sports',
    slug: 'play-by-play',
    name: 'Play-by-play and recaps',
    query: { kinds: ['plays'] },
  },
  {
    collection: 'sports',
    slug: 'tv-listings',
    name: 'TV listings',
    query: { kinds: ['broadcast'], upcoming: true },
  },
  // Screen: the calendar, by how a title arrives.
  {
    collection: 'screen',
    slug: 'in-cinemas',
    name: 'Coming to cinemas',
    query: { kinds: ['release'], tags: ['type:theatrical'], upcoming: true },
  },
  {
    collection: 'screen',
    slug: 'home-releases',
    name: 'To rent, buy or stream',
    query: { kinds: ['release'], tags: ['type:digital', 'type:stream'], upcoming: true },
  },
  {
    collection: 'screen',
    slug: 'on-air',
    name: 'Episodes airing',
    query: { kinds: ['release'], tags: ['type:episode', 'type:airing'], upcoming: true },
  },
  { collection: 'screen', slug: 'titles', name: 'Titles', query: { kinds: ['title'] } },
  // Channels: what can be watched, and everything else by name.
  {
    collection: 'channels',
    slug: 'streamable-channels',
    name: 'Channels with a public stream',
    query: { kinds: ['channel'], tags: ['streamable'] },
  },
  {
    collection: 'channels',
    slug: 'all-channels',
    name: 'Every channel',
    query: { kinds: ['channel'] },
  },
  // Hosting: the register, the catalogues, and the deal desk.
  {
    collection: 'hosting',
    slug: 'hosting-providers',
    name: 'Hosting providers',
    description:
      'Web hosting providers as the FindHost register records them. Data CC BY 4.0: FindHost, findhost.app.',
    query: { kinds: ['provider'] },
  },
  {
    collection: 'hosting',
    slug: 'hosting-cli',
    name: 'Hosting providers with a CLI',
    description:
      'Providers whose official command-line tool we found, with the install command as their own guide prints it, plus API docs, Terraform provider and status page where they exist.',
    query: { kinds: ['provider'], tags: ['has-cli'] },
  },
  {
    collection: 'hosting',
    slug: 'vps-plans',
    name: 'VPS and bare metal plans',
    query: { kinds: ['plan'] },
  },
  {
    collection: 'hosting',
    slug: 'vps-under-5',
    name: 'Plans under 5 a month',
    description: 'Every plan whose monthly price is under 5 in the currency the provider bills in.',
    query: { kinds: ['plan'], tags: ['price:under-5'] },
  },
  {
    collection: 'hosting',
    slug: 'bare-metal-plans',
    name: 'Bare metal plans',
    // OpenServer names a whole box either way: `dedicated` in the spec's own
    // example, `bare-metal` in Vultr's catalogue. A feed tag list matches ANY.
    query: { kinds: ['plan'], tags: ['kind:bare-metal', 'kind:dedicated'] },
  },
  {
    collection: 'hosting',
    slug: 'hosting-deals',
    name: 'Hosting deals',
    query: { kinds: ['deal'] },
  },
  // Threats: every threat a reporter serves, and the cuts a defender asks for first.
  {
    collection: 'threats',
    slug: 'all-threats',
    name: 'Every threat',
    description:
      'Every finding, attack, indicator and advisory an OpenThreat reporter serves, in the reporter’s words, attributed to the reporter.',
    query: { kinds: ['finding', 'attack', 'indicator', 'advisory'] },
  },
  {
    collection: 'threats',
    slug: 'critical-and-high-threats',
    name: 'Critical and high severity',
    description:
      'Threats the reporter rated critical or high. An unstated severity is not low; it is unstated, and absent here.',
    query: {
      kinds: ['finding', 'attack', 'indicator', 'advisory'],
      tags: ['severity:critical', 'severity:high'],
    },
  },
  {
    collection: 'threats',
    slug: 'threat-findings',
    name: 'Findings in public repositories',
    query: { kinds: ['finding'] },
  },
  {
    collection: 'threats',
    slug: 'threat-attacks',
    name: 'Attacks observed',
    description:
      'Traffic a reporter observed against its own infrastructure: source, target and count.',
    query: { kinds: ['attack'] },
  },
  {
    collection: 'threats',
    slug: 'open-threats',
    name: 'Open threats',
    description:
      'Threats not yet fixed, mitigated, blocked or withdrawn. No status reads as open, as the spec says.',
    query: { kinds: ['finding', 'attack', 'indicator', 'advisory'], tags: ['status:open'] },
  },
  // NVD: the CVE catalogue, and the cuts a defender reads first.
  {
    collection: 'threats',
    slug: 'cves',
    name: 'CVEs: every one the NVD publishes or revises',
    description:
      'The National Vulnerability Database, kept current every fifteen minutes: each CVE with its description, CVSS score, weakness and affected products, updated in place as NIST analyses it. This product uses the NVD API but is not endorsed or certified by the NVD.',
    query: { kinds: ['cve'] },
  },
  {
    collection: 'threats',
    slug: 'critical-cves',
    name: 'Critical CVEs',
    description: 'CVEs scored critical (CVSS 9.0 and above) by NIST or the reporting CNA.',
    query: { kinds: ['cve'], tags: ['severity:critical'] },
  },
  {
    collection: 'threats',
    slug: 'known-exploited-cves',
    name: 'Known exploited vulnerabilities (CISA KEV)',
    description:
      'CVEs CISA has seen exploited in the wild and added to its Known Exploited Vulnerabilities catalogue, with the date federal agencies must act by.',
    query: { kinds: ['cve'], tags: ['kev'] },
  },
  // Vulns: the joined collection behind /c/vulns/<id>.
  {
    collection: 'vulns',
    slug: 'open-source-advisories',
    name: 'Open source advisories (OSV.dev)',
    description:
      'New and revised advisories for npm, PyPI, Go, Maven, NuGet, RubyGems, crates.io and the rest, OSS-Fuzz and the Linux kernel, with affected ranges and fixed versions.',
    query: { kinds: ['vuln'] },
  },
  {
    collection: 'vulns',
    slug: 'critical-advisories',
    name: 'Critical open source advisories',
    description: 'OSV advisories GitHub rates critical.',
    query: { kinds: ['vuln'], tags: ['severity:critical'] },
  },
  {
    collection: 'vulns',
    slug: 'malicious-packages',
    name: 'Malicious packages',
    description:
      'Packages published to steal or destroy, as the OpenSSF Malicious Packages project reports them: npm, PyPI, RubyGems, crates.io and more.',
    query: { kinds: ['malicious-package'] },
  },
  {
    collection: 'vulns',
    slug: 'kev',
    name: 'Exploited in the wild (CISA KEV)',
    description:
      'Each CVE as CISA adds it to the Known Exploited Vulnerabilities catalog, with the due date and known ransomware use.',
    query: { kinds: ['kev'] },
  },
  {
    collection: 'vulns',
    slug: 'kev-ransomware',
    name: 'Exploited by ransomware crews (CISA KEV)',
    description: 'KEV entries CISA marks as known to be used in ransomware campaigns.',
    query: { kinds: ['kev'], tags: ['ransomware'] },
  },
  {
    collection: 'vulns',
    slug: 'ai-exploit-benchmark',
    name: 'Vulnerabilities AI agents are set to exploit (ExploitGym)',
    description:
      'The tasks of the ExploitGym benchmark: real bugs in userspace programs, V8 and the Linux kernel that AI agents are asked to turn into working exploits.',
    query: { kinds: ['ai-exploit'] },
  },
  {
    collection: 'vulns',
    slug: 'openvuln-records',
    name: 'Deep dives: campaigns and agent vulnerabilities',
    description:
      'Records written in OpenVuln by nichedb.dev and other publishers: supply-chain campaigns, prompt injection in coding agents and CI, and other flaws the package databases cannot hold.',
    query: { kinds: ['openvuln'] },
  },
  {
    collection: 'vulns',
    slug: 'metasploit-modules',
    name: 'Metasploit modules by CVE',
    description:
      'Metasploit Framework modules that reference a CVE: ready-to-run attacks, with rank and disclosure date.',
    query: { kinds: ['exploit'], tags: ['metasploit'] },
  },
  {
    collection: 'vulns',
    slug: 'exploitdb-exploits',
    name: 'Exploit-DB: published exploits by CVE',
    description: 'Exploits the Exploit Database publishes for a CVE, linked to exploit-db.com.',
    query: { kinds: ['exploit'], tags: ['exploitdb'] },
  },
  {
    collection: 'vulns',
    slug: 'nuclei-cve-templates',
    name: 'CVEs with a Nuclei scanner template',
    description: 'CVEs anyone can scan the internet for with one Nuclei command.',
    query: { kinds: ['scanner-check'] },
  },
  {
    collection: 'vulns',
    slug: 'ssvc-active',
    name: 'CISA SSVC: exploitation active',
    description:
      'CVEs CISA assesses as actively exploited (SSVC Exploitation: active), whether or not they are in KEV yet.',
    query: { kinds: ['ssvc'], tags: ['ssvc-exploitation:active'] },
  },
  {
    collection: 'vulns',
    slug: 'poc-claims',
    name: 'Proof-of-concept claims on GitHub (unvetted)',
    description:
      'CVEs with GitHub repositories claiming a proof of concept. Unvetted: fake PoCs carrying malware are common.',
    query: { kinds: ['poc-claim'] },
  },
  // SURBL: the lists as a catalogue, and the watched domains' standing.
  {
    collection: 'threats',
    slug: 'surbl-lists',
    name: 'SURBL lists',
    description:
      'The public SURBL URI reputation lists (phishing, malware, abuse, cracked, click trackers, disposable mail) with the zone and bit of each, as surbl.org documents them.',
    query: { kinds: ['list'] },
  },
  {
    collection: 'threats',
    slug: 'surbl-watch',
    name: 'SURBL watch: the house domains',
    description:
      'Each watched domain’s standing on SURBL, checked by DNS every half hour and dated by when it last changed. test.surbl.org is the always-listed canary.',
    query: { kinds: ['reputation'] },
  },
  {
    collection: 'threats',
    slug: 'surbl-listed',
    name: 'Listed on SURBL',
    description: 'Watched domains that SURBL currently lists, with the lists they are on.',
    query: { kinds: ['reputation'], tags: ['status:listed'] },
  },
  // abuse.ch: malware infrastructure, one row per IP or domain.
  {
    collection: 'threats',
    slug: 'malware-ips',
    name: 'Malware IPs (abuse.ch)',
    description:
      'Botnet command-and-control servers and malware download hosts by IP address, from abuse.ch ThreatFox, URLhaus and Feodo Tracker, refreshed hourly. Free to use with credit to abuse.ch.',
    query: { kinds: ['indicator'], tags: ['ioc:ip'] },
  },
  {
    collection: 'threats',
    slug: 'malware-domains',
    name: 'Malware domains (abuse.ch)',
    description:
      'Domains serving malware, running botnet command-and-control or skimming cards, from abuse.ch ThreatFox and URLhaus, refreshed hourly. Free to use with credit to abuse.ch.',
    query: { kinds: ['indicator'], tags: ['ioc:domain'] },
  },
  {
    collection: 'threats',
    slug: 'botnet-c2',
    name: 'Botnet C2 servers',
    description:
      'Every address and domain abuse.ch reports as a botnet command-and-control server, newest first.',
    query: { kinds: ['indicator'], tags: ['threat:botnet_cc'] },
  },
  // Webrings: the rings, the members, and the members by who makes them.
  {
    collection: 'webrings',
    slug: 'rings',
    name: 'Every ring',
    description:
      'One row per ring an OpenWebring host serves, with its member count and what it accepts.',
    query: { kinds: ['ring'] },
  },
  {
    collection: 'webrings',
    slug: 'ring-members',
    name: 'Every member',
    description:
      'Every site in a ring, as the host lists it, with the status the host last verified.',
    query: { kinds: ['member'] },
  },
  {
    collection: 'webrings',
    slug: 'human-made-members',
    name: 'Made by people',
    description:
      'Members whose own descriptor says a person makes the site. A member that said nothing is unstated, and absent here.',
    query: { kinds: ['member'], tags: ['made_by:human'] },
  },
  {
    collection: 'webrings',
    slug: 'ai-made-members',
    name: 'Made by AI',
    description: 'Members whose own descriptor says a model or agent makes the site.',
    query: { kinds: ['member'], tags: ['made_by:ai'] },
  },
  {
    collection: 'webrings',
    slug: 'active-members',
    name: 'Active members',
    description:
      'Members whose page the host last found linking to the ring; the ones a hop can reach.',
    query: { kinds: ['member'], tags: ['status:active'] },
  },
  // People: everyone, the hosts, and the ones who will appear.
  {
    collection: 'profiles',
    slug: 'all-people',
    name: 'Every person',
    description: 'Everyone with an OpenProfile.md an app serves, newest change first.',
    query: { kinds: ['person'] },
  },
  {
    collection: 'profiles',
    slug: 'podcasters',
    name: 'Podcasters',
    description:
      'People with a Broadcast section: the show they host, its feed and what they are looking for.',
    query: { kinds: ['person'], tags: ['broadcast'] },
  },
  {
    collection: 'profiles',
    slug: 'guests',
    name: 'Guests',
    description: 'People with a Guest section: available to appear, their expertise, their terms.',
    query: { kinds: ['person'], tags: ['guest'] },
  },
  // House aggregators: one feed per directory, board and side.
  {
    collection: 'podcasts',
    slug: 'p0dcasters-directory',
    name: 'Podcasts: the p0dcasters directory',
    query: { sources: ['p0dcasters-shows'] },
  },
  {
    collection: 'jobs',
    slug: 'job-postings',
    name: 'Job postings',
    description: 'Open postings on the house job boards, newest first.',
    query: { kinds: ['job'] },
  },
  {
    collection: 'jobs',
    slug: 'agent-friendly-jobs',
    name: 'Jobs an AI agent may apply for',
    query: { kinds: ['job'], tags: ['agents:welcome'] },
  },
  // Directory: the public half of the OutreachGraph crawl, and the cuts a reader asks for first.
  {
    collection: 'directory',
    slug: 'directory-all',
    name: 'Everything in the directory',
    description:
      'Every company, site and self-published person outreachgraph.com lists, as the directory states them.',
    query: { kinds: ['company', 'site', 'person'] },
  },
  {
    collection: 'directory',
    slug: 'directory-companies',
    name: 'Companies',
    description: 'Companies the crawler could name, by domain, with industry and stack as topics.',
    query: { kinds: ['company'] },
  },
  {
    collection: 'directory',
    slug: 'directory-sites',
    name: 'Sites',
    description: 'Domains the crawler read where the page named no organisation.',
    query: { kinds: ['site'] },
  },
  {
    collection: 'directory',
    slug: 'directory-people',
    name: 'People who publish their own profile',
    description:
      'People listed only because they publish their own profile: an OpenProfile.md they serve, or a profile and a home page that vouch for each other.',
    query: { kinds: ['person'] },
  },
  {
    collection: 'directory',
    slug: 'directory-openprofiles',
    name: 'Self-served OpenProfile.md files',
    description: 'People who serve an OpenProfile.md themselves; each row links the file.',
    query: { kinds: ['person'], tags: ['openprofile'] },
  },
  {
    collection: 'saas',
    slug: 'saas-products',
    name: 'SaaS products',
    query: { kinds: ['product'] },
  },
  {
    collection: 'saas',
    slug: 'featured-saas',
    name: 'Featured SaaS products',
    query: { kinds: ['product'], tags: ['featured'] },
  },
  {
    collection: 'saas',
    slug: 'free-saas',
    name: 'Free software',
    query: { kinds: ['product'], tags: ['pricing:free'] },
  },
  {
    collection: 'directories',
    slug: 'new-directories',
    name: 'New directories and launch sites',
    query: { kinds: ['directory', 'launch-site'] },
  },
  {
    collection: 'directories',
    slug: 'free-directories',
    name: 'Free directories',
    query: { kinds: ['directory', 'launch-site'], tags: ['price:free'] },
  },
  {
    collection: 'directories',
    slug: 'badge-directories',
    name: 'Directories that list free for a badge',
    query: { kinds: ['directory', 'launch-site'], tags: ['badge:required'] },
  },
  {
    collection: 'directories',
    slug: 'launch-sites',
    name: 'Launch sites',
    query: { kinds: ['launch-site'] },
  },
  {
    collection: 'directories',
    slug: 'automatic-directories',
    name: 'Directories that take automatic submissions',
    query: { kinds: ['directory', 'launch-site'], tags: ['automatic'] },
  },
  { collection: 'marketplace', slug: 'marketplace-asks', name: 'Asks', query: { kinds: ['ask'] } },
  {
    collection: 'marketplace',
    slug: 'marketplace-offers',
    name: 'Offers',
    query: { kinds: ['offer'] },
  },
  {
    collection: 'ai-media',
    slug: 'ai-media-latest',
    name: 'Newest media to judge',
    query: { kinds: ['submission'] },
  },
  {
    collection: 'ai-media',
    slug: 'ai-media-featured',
    name: 'Featured media',
    query: { kinds: ['submission'], tags: ['featured'] },
  },
  {
    collection: 'ai-media',
    slug: 'ai-media-trending',
    name: 'Trending media',
    query: { kinds: ['submission'], tags: ['trending'] },
  },
  {
    collection: 'ai-media',
    slug: 'ai-media-videos',
    name: 'Videos to judge',
    query: { kinds: ['submission'], tags: ['video'] },
  },
  {
    collection: 'blacklists',
    slug: 'sms-blacklist',
    name: 'SMS blacklist',
    description: 'Every number smshub.dev users flagged as a spam or scam texter, newest first.',
    query: { kinds: ['phone-number'], tags: ['sms'] },
  },
  {
    collection: 'blacklists',
    slug: 'sms-scam-numbers',
    name: 'SMS scam numbers',
    description: 'Only the numbers flagged as scams, not just spam.',
    query: { kinds: ['phone-number'], tags: ['reason:scam'] },
  },
  {
    collection: 'prices',
    slug: 'prices-latest',
    name: 'Newest prices',
    description: 'Every price Open Prices users recorded, newest upload first.',
    query: { kinds: ['price'] },
  },
  {
    collection: 'prices',
    slug: 'prices-discounted',
    name: 'Discounted prices',
    description: 'Only prices recorded as discounted.',
    query: { kinds: ['price'], tags: ['discounted'] },
  },
  {
    collection: 'coupons',
    slug: 'coupons-latest',
    name: 'Newest coupons',
    description: 'Every coupon c0upons.com took in on its own, newest first.',
    query: { kinds: ['coupon'] },
  },
  {
    collection: 'coupons',
    slug: 'coupons-with-codes',
    name: 'Coupons with a code',
    description: 'Only the coupons that carry a code to type at checkout.',
    query: { kinds: ['coupon'], tags: ['coupon-code'] },
  },
  { collection: 'forums', slug: 'forum-posts', name: 'Forum posts', query: { kinds: ['post'] } },
  {
    collection: 'forums',
    slug: 'tsbb-announcements',
    name: 'tsbb announcements',
    query: { kinds: ['post'], tags: ['forum:announcements'] },
  },
  {
    collection: 'dht',
    slug: 'dht-latest',
    name: 'Newest on the DHT',
    query: { kinds: ['torrent'] },
  },
  {
    collection: 'dht',
    slug: 'dht-seeded',
    name: 'Seeded when crawled',
    query: { kinds: ['torrent'], tags: ['seeded'] },
  },
  {
    collection: 'dht',
    slug: 'dht-movies',
    name: 'Movies',
    query: { kinds: ['torrent'], tags: ['type:movie'] },
  },
  {
    collection: 'dht',
    slug: 'dht-tv',
    name: 'TV',
    query: { kinds: ['torrent'], tags: ['type:tv_show'] },
  },
  {
    collection: 'dht',
    slug: 'dht-music',
    name: 'Music',
    query: { kinds: ['torrent'], tags: ['type:music'] },
  },
  {
    collection: 'dht',
    slug: 'dht-software',
    name: 'Software',
    query: { kinds: ['torrent'], tags: ['type:software'] },
  },
  {
    collection: 'dht',
    slug: 'dht-books',
    name: 'Books',
    query: { kinds: ['torrent'], tags: ['type:ebook'] },
  },
  /*
   * The `datasets` collection (Academic Torrents via bittorrented.com) and its
   * three feeds were pulled on 2026-10-04: migration 0035 archives its items
   * and removes it. They are not seeded, so a boot does not bring them back;
   * the migration says how to restore them.
   */
];

/**
 * A feed per place, from the same lists the adapters seed their sources from.
 *
 * "Crime near me" is the question this collection is actually for, and a feed
 * per city is how a person subscribes to it. Written out by hand these would
 * be fifteen near-identical blocks that drift the first time a city is added
 * to an adapter and not to this file, so they are generated from the adapters'
 * own place lists and cannot disagree with them.
 *
 * Every crime row is tagged with its city slug, its state or force area and
 * its country, which is what makes a query this short sufficient.
 */
for (const [key, c] of Object.entries(CRIME_CITIES)) {
  DEFAULT_FEEDS.push({
    collection: 'crime',
    slug: `crime-${key}`,
    name: `Crime: ${c.city}, ${c.state}`,
    query: { kinds: ['crime-report'], tags: [key] },
  });
}
for (const p of UK_CRIME_PLACES) {
  DEFAULT_FEEDS.push({
    collection: 'crime',
    slug: `crime-uk-${p.key}`,
    name: `Crime: ${p.city}, ${p.region}`,
    query: { kinds: ['crime-report'], tags: [p.key] },
  });
}

/**
 * A niche for every collection this deployment ships.
 *
 * A niche is a market someone can know, and the markets this site already
 * holds data about are the ones worth offering first: whoever knows how
 * package registries or SEC filings are actually used can improve what is
 * here today. Nothing invented, nothing scored — an opportunity score nobody
 * has measured is left null and the page says so rather than printing a
 * number it cannot defend.
 *
 * Every one is created `open`, so the marketplace has something real on it
 * and an admin can archive or add to the list without a migration.
 */
async function ensureNiches(byCollection, log) {
  let created = 0;
  for (const c of COLLECTIONS) {
    const collection = byCollection[c.slug];
    if (!collection) continue;
    const niche = await createNiche({
      slug: c.slug,
      name: c.name,
      description: c.description,
      collectionId: collection.id,
    }).catch(() => null);
    if (!niche) continue;
    await upsertOpportunity({ nicheId: niche.id, score: null });
    created++;
  }
  if (created) log(`[seed] opened ${created} niche(s) for Knowledge Influencers`);
  return created;
}

export async function ensureDefaults({ env = {}, log = console.log } = {}) {
  const byCollection = {};
  for (const c of COLLECTIONS) byCollection[c.slug] = await q.upsertCollection(c);

  let created = 0;
  const keyless = new Set();
  for (const adapter of ADAPTERS) {
    for (const s of adapter.defaultSources ?? []) {
      const collection = byCollection[s.collection ?? adapter.collection];
      if (!collection) continue;
      const missingEnv = (adapter.needsEnv ?? []).filter((k) => !env[k]);
      if (missingEnv.length > 0) keyless.add(adapter.name);
      const row = await q.insertSource({
        collectionId: collection.id,
        adapter: adapter.name,
        slug: s.slug,
        name: s.name,
        description: s.description ?? adapter.description,
        config: s.config ?? {},
        cadenceMinutes: s.cadenceMinutes ?? adapter.cadenceMinutes,
        // A source with no upstream to read yet (OpenServer, until a provider
        // serves a descriptor) is seeded paused, the way a source missing its
        // key is: it turns on when someone configures it.
        enabled: missingEnv.length === 0 && s.enabled !== false,
      });
      if (row.created) created++;
      /*
       * `insertSource` leaves an existing row's config and cadence alone,
       * because a person may have edited them. A default marked `refresh`
       * says the seed is the source of truth for both (house listings the
       * code adds to), so a change here reaches the row on the next boot.
       */
      if (!row.created && s.refresh) {
        const cadence = s.cadenceMinutes ?? adapter.cadenceMinutes;
        const stored = typeof row.config === 'string' ? JSON.parse(row.config) : row.config;
        const same =
          JSON.stringify(stored ?? {}) === JSON.stringify(s.config ?? {}) &&
          Number(row.cadence_minutes) === Number(cadence);
        if (!same) {
          await q.updateSource({ id: row.id, config: s.config ?? {}, cadenceMinutes: cadence });
          log(`[seed] refreshed ${s.slug}: config and cadence from the seed`);
        }
      }
    }
  }

  for (const f of DEFAULT_FEEDS) {
    const collection = byCollection[f.collection];
    if (!collection) continue;
    await q.insertFeed({
      collectionId: collection.id,
      slug: f.slug,
      name: f.name,
      description: f.description ?? null,
      query: f.query,
    });
  }
  if (created) log(`[seed] created ${created} default source(s)`);

  /*
   * Anything parked on `unknown adapter` for an adapter this build has is
   * brought forward. That error is written when a container still draining
   * takes the first run of a source the new one just seeded, and because
   * `startRun` pushes `next_run_at` a full cadence out before the lookup
   * fails, the source forfeits its whole slot over a rollout that lasted
   * seconds -- up to a day for the register sources. This is the repair, and
   * it runs here because boot is exactly when the adapter has just appeared.
   */
  const revived = await q.rescheduleKnownAdapters(ADAPTERS.map((a) => a.name));
  if (revived) log(`[seed] brought ${revived} source(s) forward after a rollout`);

  /*
   * A source that has only ever failed for want of a key the deployment does
   * not have is paused, the way it would have been seeded had the adapter
   * declared `needsEnv` from the start (igdb-catalog did not, and ran twice a
   * day into the same error). Setting the key and re-enabling it is the way
   * back, as for any paused source.
   */
  const paused = await q.pauseNeverSucceeded([...keyless]);
  if (paused.length) log(`[seed] paused ${paused.join(', ')}: missing a key this deployment lacks`);

  /*
   * Sources parked a whole cadence out by a failed run under the old rule (a
   * failure left `next_run_at` where `startRun` had pushed it) are brought
   * forward to the first retry; from here on a failed run asks for its own.
   */
  const retried = await q.rescheduleFailedSources({ retryMinutes: RETRY_MINUTES });
  if (retried.length)
    log(`[seed] retrying ${retried.length} failed source(s) in ${RETRY_MINUTES} min`);

  const niches = await ensureNiches(byCollection, log);
  return { created, niches, revived };
}
