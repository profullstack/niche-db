/**
 * nichedb: the CLI, and an MCP server over stdio.
 *
 * Talks to a deployment's HTTP API, so it works against any NicheDB -- the
 * public one, or your own via `--api http://localhost:3000`. Zero dependencies
 * and one file, so it installs in a second and can be vendored anywhere.
 *
 * It is both a module and a program: the tests import {@link run} and the
 * `bin/` shim executes it.
 */

import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export const VERSION = '0.85.0';
const GEO_FLAGS = ['lat', 'long', 'radius', 'unit', 'bbox', 'sort', 'offset'];
const DEFAULT_API = process.env.NICHEDB_API ?? 'https://nichedb.dev';
const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'nichedb');
const CONFIG_FILE = join(CONFIG_DIR, 'config.json');

/**
 * Every command, in the order they are worth learning. Rendered into --help
 * and into the /docs/cli page, so the two cannot drift.
 */
export const COMMANDS = [
  {
    name: 'collections',
    usage: 'collections',
    summary: 'The collections (niches) and their counts.',
    options: ['--json'],
  },
  {
    name: 'sources',
    usage: 'sources [--collection <slug>]',
    summary: 'Sources with status, last run and item counts.',
    options: ['--collection <slug>', '--json'],
  },
  {
    name: 'submit',
    usage: 'submit <url> [--collection <slug>] [--note …] [--email …]',
    summary: 'Suggest a feed for the index. No key needed; an admin reviews it.',
    options: ['--collection <slug>', '--note <text>', '--email <address>', '--json'],
  },
  {
    name: 'source',
    usage: 'source <slug>',
    summary: 'One source, its recent runs and config.',
    options: ['--json'],
  },
  {
    name: 'source add',
    usage: 'source add <adapter> [--name …] [--collection …] [--config k=v …] [--every <min>]',
    summary: 'Add a source (key required; admin or Pro).',
    options: ['--name', '--collection', '--config k=v (repeatable)', '--every <minutes>', '--json'],
  },
  {
    name: 'source run',
    usage: 'source run <slug>',
    summary: 'Fetch a source now (key required).',
    options: [],
  },
  {
    name: 'source pause',
    usage: 'source pause|resume <slug>',
    summary: 'Pause or resume a source (key required).',
    options: [],
  },
  {
    name: 'source rm',
    usage: 'source rm <slug>',
    summary: 'Delete a source and its items (key required).',
    options: [],
  },
  {
    name: 'adapters',
    usage: 'adapters',
    summary: 'Every adapter and the config fields it takes.',
    options: ['--json'],
  },
  {
    name: 'feeds',
    usage: 'feeds [--collection <slug>]',
    summary: 'Public feeds, most followed first.',
    options: ['--collection <slug>', '--json'],
  },
  {
    name: 'items',
    usage: 'items <feed> [--limit n] [--before id]',
    summary: 'What a feed selects, newest first.',
    options: ['--limit <n>', '--before <id>', '--json', '--urls'],
  },
  {
    name: 'recent',
    usage:
      'recent [--collection …] [--source …] [--kind …] [--tags a,b] [--from …] [--to …] [--since …] [--sort id|published|updated|distance]',
    summary:
      'Newest items across a collection or source, or a window of them, or what changed since.',
    options: [
      '--collection',
      '--source',
      '--kind',
      '--tags a,b (every one must be on the item)',
      '--from / --to (ISO, on published_at)',
      '--since (ISO, on updated_at)',
      '--sort id|published|updated|distance',
      '--order asc|desc',
      '--lat / --long / --radius / --unit km|mi',
      '--bbox west,south,east,north',
      '--offset (distance pagination)',
      '--limit',
      '--json',
      '--urls',
    ],
  },
  {
    name: 'trending',
    usage: 'trending [--window <days>] [--limit n]',
    summary:
      'Collections growing fastest and subjects rising in item titles, this window against the last.',
    options: ['--window <days> (1-14, default 7)', '--limit <n> (1-200, default 50)', '--json'],
  },
  {
    name: 'goldilocks',
    usage: 'goldilocks [title] [--kind film|tv|game] [--sort …] [--limit n] [--sources] [--badge]',
    summary:
      'Critic and audience scores averaged, for films, TV shows and games, with every free critic score a title has.',
    options: [
      '--kind <film|tv|game>',
      '--sources (under each title: every critic score and the audience score, with who it is by, its date and where it was read; on by default when a title is given)',
      '--sort <score|worst|audience|critics|agree|newest>',
      '--limit <n> (1-200, default 50)',
      '--offset <n>',
      '--badge (print the HTML that shows each score on your own site)',
      '--json',
    ],
  },
  {
    name: 'match',
    usage: 'match <name> [--collection …] [--kind …] [--year …] [--date YYYY-MM-DD] [--tags a,b]',
    summary:
      'Which title, channel or fixture is this name? A release name or a playlist entry, cleaned and matched by similarity; a matchup ("NFL: Chiefs vs Bills") by its two teams, on --date or in the coming week.',
    options: [
      '--collection',
      '--kind',
      '--year',
      '--date',
      '--tags',
      '--limit',
      '--json',
      '--urls',
    ],
  },
  {
    name: 'upcoming',
    usage: 'upcoming [--collection <slug>] [--days n]',
    summary: 'Items dated in the future, soonest first.',
    options: ['--collection', '--days', '--limit', '--json'],
  },
  {
    name: 'search',
    usage: 'search <query> [--collection …] [--kind …]',
    summary: 'Full-text search.',
    options: ['--collection', '--kind', '--limit', '--json', '--urls'],
  },
  {
    name: 'item',
    usage: 'item <id>',
    summary: 'One item with its full data payload.',
    options: ['--json'],
  },
  {
    name: 'feed create',
    usage:
      'feed create --collection <slug> --name <name> [--sources a,b] [--kinds …] [--tags …] [--q …] [--upcoming] [--private]',
    summary: 'Save a query as a feed (key required).',
    options: [],
  },
  {
    name: 'feed rm',
    usage: 'feed rm <slug>',
    summary: 'Delete your feed (key required).',
    options: [],
  },
  {
    name: 'follow',
    usage:
      'follow <feed> [--channels email,webpush,webhook] [--webhook-url …] [--webhook-secret …]',
    summary: 'Follow a feed as the key owner.',
    options: [],
  },
  { name: 'unfollow', usage: 'unfollow <feed>', summary: 'Stop following.', options: [] },
  {
    name: 'following',
    usage: 'following',
    summary: 'The feeds your key follows.',
    options: ['--json'],
  },
  {
    name: 'webhooks',
    usage:
      'webhooks [list] | add <url> [--events a,b] [--description …] | rm|test|secret|rotate|enable|disable <id> | deliveries [<id>]',
    summary:
      'Account webhooks (key required): signed Standard Webhooks POSTs for feed.item.published, feed.followed and more.',
    options: ['--events', '--description', '--limit', '--json'],
  },
  {
    name: 'rss',
    usage: 'rss <feed>',
    summary: 'Print the RSS URL (or the feed itself with --fetch).',
    options: ['--fetch'],
  },
  {
    name: 'population',
    usage: 'population [<country> [<state> [<city>]]] | zip <zip> | find <name>',
    summary:
      'Population from the world to the ZIP code: an area, its measures and its largest children.',
    options: ['--level country|state|city|zip', '--limit', '--offset', '--json'],
  },
  {
    name: 'isbn',
    usage: 'isbn <isbn> [--zip <zip>] | isbn --title <t> [--author <a>] [--zip <zip>]',
    summary:
      'Where to buy a book: the edition, sellers new/used/ebook/library, and shops near a ZIP.',
    options: ['--title', '--author', '--zip', '--json'],
  },
  {
    name: 'tlds',
    usage: 'tlds [<query>] [--registrar <slug>] [--type <t>] [--max-renew <n>] [--trap] [--sort …]',
    summary:
      "Top-level domains with each one's cheapest register, renew and transfer price, renewal first.",
    options: [
      '--registrar <porkbun|dynadot|cloudflare|ovh>',
      '--type <generic|country-code|…>',
      '--max-renew <n>',
      '--max-register <n>',
      '--trap (renews at 2x the first year or more)',
      '--idn / --no-idn',
      '--status <delegated|removed|all>',
      '--sort <renew|register|transfer|ratio|tld|registrars|first_seen>',
      '--order <asc|desc>',
      '--limit',
      '--csv',
      '--json',
    ],
  },
  {
    name: 'tld',
    usage: 'tld <tld> | tld changes',
    summary:
      'One top-level domain: registry, RDAP server and every registrar price; or what changed in the root.',
    options: ['--json'],
  },
  {
    name: 'check',
    usage: 'check <name> [--tlds com,dev,io]',
    summary:
      'Is a domain name registered? Asks the registry over RDAP; a bare word is tried under each ending.',
    options: ['--tlds <list>', '--json'],
  },
  {
    name: 'phone',
    usage: 'phone <number with country code> [--caller-id] [--json]',
    summary:
      'A phone number: who it belongs to (caller ID name with --caller-id), where it is from, its carrier, landline or mobile, FCC complaints and the SMS blacklist.',
    options: ['--caller-id', '--json'],
  },
  {
    name: 'airplane',
    usage: 'airplane <N-number | hex | callsign | words> [--json]',
    summary:
      'An aircraft: its FAA registration (maker, model, year, status) and where it is flying right now (adsb.lol).',
    options: ['--json'],
  },
  {
    name: 'satellite',
    usage: 'satellite <NORAD number | designator | name> [--json]',
    summary:
      'A satellite, rocket stage or piece of debris: GCAT catalogue entry and where it is over the Earth right now.',
    options: ['--json'],
  },
  {
    name: 'train',
    usage: 'train <number | station | words> [--json]',
    summary:
      'A train run (Amtrak, VIA Rail, Finland): where it is, its next stop and how late; or a European station.',
    options: ['--json'],
  },
  {
    name: 'transit',
    usage: 'transit [<city> [<station id>]] [--json]',
    summary:
      'Public transit: the cities, a city’s lines and alerts, or a station’s next arrivals and timetable.',
    options: ['--json'],
  },
  {
    name: 'ship',
    usage: 'ship <MMSI | IMO | name> [--json]',
    summary: 'A ship or boat on open AIS: type, flag, size, destination and its live position.',
    options: ['--json'],
  },
  {
    name: 'business',
    usage: 'business <name> [--domain <d>] [--state <st>] [--number <n>] [--ein <ein>]',
    summary:
      "Is a business on anybody's list? OFAC sanctions, LEI and SEC registrations, state registry, federal exclusions and its domain's reputation, in one standing report.",
    options: [
      '--domain <domain>',
      '--state <two letters>',
      '--number <entity number>',
      '--ein <ein>',
      '--json',
    ],
  },
  {
    name: 'reputation',
    usage: 'reputation <ip-or-domain>',
    summary:
      'Is an IP or a domain on a blocklist? nichedb /traffic (human-reviewed bans), abuse.ch malware feeds, SURBL and live DNS blocklists (Spamhaus ZEN/DBL, SpamCop, PSBL, Mailspike, URIBL) in one answer; a domain is also checked on each address it resolves to. Exits 1 when listed.',
    options: ['--json'],
  },
  {
    name: 'traffic',
    usage: 'traffic [<ip>] [--days <n>] [--category <c>] [--txt|--rpz|--rbldnsd]',
    summary:
      'The human-reviewed /traffic IP blocklist: newest approvals, one address, or --txt for a fail2ban/nftables-ready list. Exits 1 when an address is listed.',
    options: [
      '--days <n>',
      '--category <c>',
      '--limit <n>',
      '--offset <n>',
      '--txt',
      '--rpz',
      '--rbldnsd',
      '--json',
    ],
  },
  {
    name: 'profiles',
    usage:
      'profiles [<query>] [--title …] [--company …] [--seniority …] [--tags …] [--linkedin <url>] [--since <iso>] [--mine]',
    summary:
      'People with an OpenProfile.md: search them (by text, or the job title, company and seniority they publish), find the one a LinkedIn URL belongs to, or list the ones your key owns.',
    options: [
      '--title <job title>',
      '--company <domain|url|name>',
      '--seniority <c-suite|vp|director|manager|senior|entry>',
      '--tags <title:…,company:…,seniority:…>',
      '--linkedin <url>',
      '--since <iso>',
      '--mine',
      '--limit',
      '--json',
      '--urls',
    ],
  },
  {
    name: 'profile',
    usage: 'profile <id|slug-id|handle>',
    summary: 'One person’s OpenProfile.md, as served. --json for the parsed view.',
    options: ['--json'],
  },
  {
    name: 'profile claim',
    usage: 'profile claim <ref> [--email <address>]',
    summary:
      'Claim a profile as yours (key required): proven by your email or a link back from your site.',
    options: ['--email (admins: claim it for someone)'],
  },
  {
    name: 'profile edit',
    usage:
      'profile edit <ref> [--file openprofile.md] [--emoji …] [--pronouns …] [--web …] [--handle …] [--public|--private]',
    summary:
      'Edit a profile you own (key required). Opens $EDITOR on the file when nothing else is given. --emoji, --pronouns and --web set those identity keys alone (--pronouns= clears).',
    options: [
      '--file <path>',
      '--emoji <emoji|:shortcode:>',
      '--pronouns <as written>',
      '--web <url>',
      '--handle <handle>',
      '--public',
      '--private',
      '--json',
    ],
  },
  {
    name: 'profile handle',
    usage: 'profile handle <ref> <handle>',
    summary: 'Take a handle: your URL becomes /c/profiles/<handle> (key required).',
    options: [],
  },
  {
    name: 'redeem',
    usage: 'redeem <code>',
    summary: 'Redeem a credit code for days of Premium (key required).',
    options: ['--json'],
  },
  {
    name: 'invites',
    usage: 'invites [create [--note …] | revoke <id>]',
    summary:
      'Your invites: how many are left, and each one. create makes one (its link is shown once); revoke withdraws an unused one (key required).',
    options: ['--note <who it is for>', '--json'],
  },
  {
    name: 'credits mint',
    usage: 'credits mint --days <n> [--label …] [--max <n>] [--expires <days>]',
    summary:
      'Admin: mint a code worth n days of Premium. The code is shown once. Also credits list|revoke <id>.',
    options: ['--days <n>', '--label <text>', '--max <redemptions>', '--expires <days>', '--json'],
  },
  {
    name: 'login',
    usage: 'login [--api <url>] [--key <ndb_…>]',
    summary: 'Store an API key for a deployment.',
    options: [],
  },
  { name: 'whoami', usage: 'whoami', summary: 'Who the stored key belongs to.', options: [] },
  {
    name: 'mcp',
    usage: 'mcp [--api <url>]',
    summary: 'Run as an MCP server over stdio (for Claude Code, Cursor, …).',
    options: [],
  },
];

/* --------------------------------------------------------------- args -- */

export function parseArgs(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2)).replace(/-([a-z])/g, (_, c) =>
        c.toUpperCase(),
      );
      let val = eq > 0 ? a.slice(eq + 1) : undefined;
      if (val === undefined) {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          val = next;
          i++;
        } else val = true;
      }
      if (key === 'config') {
        if (!flags.config) flags.config = [];
        flags.config.push(val);
      } else flags[key] = val;
    } else positional.push(a);
  }
  return { flags, positional };
}

/* ------------------------------------------------------------- config -- */

async function loadConfig() {
  try {
    return JSON.parse(await readFile(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
}

async function saveConfig(cfg) {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(CONFIG_FILE, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
}

/* ---------------------------------------------------------------- api -- */

export function makeClient({ api, key, fetchImpl = fetch }) {
  const base = String(api).replace(/\/$/, '');
  async function call(method, path, body) {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        'user-agent': `nichedb-cli/${VERSION}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    if (!res.ok) throw new Error(data?.error ?? `${res.status} from ${path}`);
    return data;
  }
  /** A body that is not JSON: a whole file, sent as its own media type. */
  async function send(method, path, text, contentType) {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        'user-agent': `nichedb-cli/${VERSION}`,
        'content-type': contentType,
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: text,
    });
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = { raw };
    }
    if (!res.ok) throw new Error(data?.error ?? `${res.status} from ${path}`);
    return data;
  }
  /** A document, not JSON: an openprofile.md as served. */
  async function text(path) {
    const res = await fetchImpl(`${base}${path}`, {
      headers: {
        accept: 'text/markdown, text/plain',
        'user-agent': `nichedb-cli/${VERSION}`,
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`${res.status} from ${path}`);
    return body;
  }
  return {
    base,
    key,
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b),
    put: (p, b) => call('PUT', p, b),
    del: (p) => call('DELETE', p),
    send,
    text,
  };
}

/* ------------------------------------------------------------- output -- */

const out = (s) => process.stdout.write(`${s}\n`);
const pad = (s, n) =>
  String(s ?? '')
    .padEnd(n)
    .slice(0, n);
const when = (d) => (d ? new Date(d).toISOString().slice(0, 16).replace('T', ' ') : '-');

/** `CTO, Example (example.com) [c-suite]` for a profile that publishes them; '' when it does not. */
export function professionalLine(p) {
  const company = p?.company
    ? [p.company.name, p.company.domain ? `(${p.company.domain})` : null].filter(Boolean).join(' ')
    : '';
  const head = [p?.title, company].filter(Boolean).join(', ');
  if (!head && !p?.seniority) return '';
  return [head, p?.seniority ? `[${p.seniority}]` : null].filter(Boolean).join(' ');
}

function printItems(items, { json, urls }) {
  if (json) return out(JSON.stringify(items, null, 2));
  if (urls) {
    for (const i of items) out(i.url ?? i.page);
    return;
  }
  for (const i of items) {
    out(
      `${i.id}  ${when(i.published_at ?? i.first_seen_at)}${i.time_known === false ? '~' : ' '} ${pad(i.kind, 8)} ${i.title}`,
    );
    if (i.url) out(`      ${i.url}`);
  }
  if (items.length === 0) out('(nothing)');
}

function help() {
  out(`nichedb ${VERSION} — sources in, feeds out.\n`);
  out('Usage: nichedb <command> [options]\n');
  for (const c of COMMANDS) out(`  ${pad(c.usage, 68)} ${c.summary}`);
  out(
    '\nGlobal: --api <url> (default from `nichedb login`, else NICHEDB_API), --key <ndb_…>, --json',
  );
}

const kv = (list) =>
  Object.fromEntries(
    (list ?? []).map((s) => {
      const i = String(s).indexOf('=');
      return i < 0 ? [s, true] : [s.slice(0, i), s.slice(i + 1)];
    }),
  );
const csv = (v) =>
  v === undefined || v === true
    ? undefined
    : String(v)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

/* ---------------------------------------------------------------- run -- */

export async function run(
  argv,
  { fetchImpl = fetch, stdin = process.stdin, stdout = process.stdout } = {},
) {
  const { flags, positional } = parseArgs(argv);
  const [cmd, ...rest] = positional;
  const cfg = await loadConfig();
  const api = flags.api ?? cfg.api ?? DEFAULT_API;
  const key = flags.key ?? cfg.keys?.[api] ?? process.env.NICHEDB_KEY ?? null;
  const client = makeClient({ api, key, fetchImpl });
  const json = Boolean(flags.json);

  if (!cmd || cmd === 'help' || flags.help) {
    help();
    return 0;
  }
  if (flags.version || cmd === 'version') {
    out(VERSION);
    return 0;
  }

  switch (cmd) {
    case 'login': {
      let k = flags.key;
      if (!k) {
        const rl = createInterface({ input: stdin, output: stdout });
        k = await new Promise((r) =>
          rl.question(`API key for ${api} (from ${api}/settings): `, (a) => {
            rl.close();
            r(a.trim());
          }),
        );
      }
      const me = await makeClient({ api, key: k, fetchImpl }).get('/api/v1/me');
      cfg.api = api;
      cfg.keys = { ...(cfg.keys ?? {}), [api]: k };
      await saveConfig(cfg);
      out(`Signed in to ${api} as ${me.email}${me.pro ? ' (Pro)' : ''}. Saved to ${CONFIG_FILE}.`);

      return 0;
    }
    case 'whoami': {
      const me = await client.get('/api/v1/me');
      out(
        json
          ? JSON.stringify(me, null, 2)
          : `${me.email} · ${me.role}${me.pro ? ' · Pro' : ''} · ${me.feeds} feeds · ${api}`,
      );

      return 0;
    }
    case 'collections': {
      const { collections } = await client.get('/api/v1/collections');
      if (json) {
        out(JSON.stringify(collections, null, 2));
        return 0;
      }
      for (const c of collections)
        out(
          `${pad(c.slug, 12)} ${pad(String(c.items), 9)} items  ${c.sources} sources  ${c.feeds} feeds  ${c.name}`,
        );
      return 0;
    }
    case 'adapters': {
      const { adapters } = await client.get('/api/v1/adapters');
      if (json) {
        out(JSON.stringify(adapters, null, 2));
        return 0;
      }
      for (const a of adapters) {
        out(`${pad(a.name, 18)} ${pad(a.collection, 10)} every ${a.cadenceMinutes}m  ${a.title}`);
        for (const f of a.configFields)
          out(
            `    --config ${f.key}=…  ${f.label}${f.required ? ' (required)' : ''}${f.options ? ` [${f.options.join('|')}]` : ''}`,
          );
        if (a.needsEnv?.length) out(`    needs on the server: ${a.needsEnv.join(', ')}`);
      }
      return 0;
    }
    case 'submit': {
      const [url] = rest;
      if (!url) {
        process.stderr.write(
          'usage: nichedb submit <url> [--collection <slug>] [--note …] [--email …]\n',
        );
        return 2;
      }
      const { submission, duplicate } = await client.post('/api/v1/submissions', {
        url,
        collection: flags.collection,
        note: flags.note,
        email: flags.email,
      });
      out(
        json
          ? JSON.stringify({ submission, duplicate }, null, 2)
          : duplicate
            ? `Already suggested and waiting for review: ${submission.feed_url}`
            : `Suggested ${submission.feed_url}. An admin will review it.`,
      );
      return 0;
    }
    case 'sources': {
      const qs = flags.collection ? `?collection=${encodeURIComponent(flags.collection)}` : '';
      const { sources } = await client.get(`/api/v1/sources${qs}`);
      if (json) {
        out(JSON.stringify(sources, null, 2));
        return 0;
      }
      for (const s of sources) {
        const st = !s.enabled
          ? 'paused'
          : s.last_error
            ? 'ERROR '
            : s.last_ok_at
              ? 'ok    '
              : 'wait  ';
        out(
          `${st} ${pad(s.slug, 28)} ${pad(String(s.item_count), 8)} every ${pad(`${s.cadence_minutes}m`, 5)} last ${when(s.last_ok_at)}  ${s.name}`,
        );
        if (s.last_error) out(`       ${s.last_error.slice(0, 100)}`);
      }
      return 0;
    }
    case 'source': {
      const [sub, arg] = rest;
      if (sub === 'add') {
        const body = {
          adapter: arg,
          name: flags.name,
          collection: flags.collection,
          config: kv(flags.config),
          cadence_minutes: flags.every ? Number(flags.every) : undefined,
        };
        for (const [k, v] of Object.entries(body.config))
          if (typeof v === 'string' && v.includes(','))
            body.config[k] = v.split(',').map((s) => s.trim());
        const { source } = await client.post('/api/v1/sources', body);
        out(
          json
            ? JSON.stringify(source, null, 2)
            : `Added ${source.slug} (${source.adapter}). First fetch is queued. ${api}/s/${source.slug}`,
        );

        return 0;
      }
      if (sub === 'run') {
        await client.post(`/api/v1/sources/${arg}/run`);
        out(`Queued ${arg}.`);
        return 0;
      }
      if (sub === 'pause' || sub === 'resume') {
        await client.patch(`/api/v1/sources/${arg}`, { enabled: sub === 'resume' });
        out(`${sub === 'pause' ? 'Paused' : 'Resumed'} ${arg}.`);
        return 0;
      }
      if (sub === 'rm') {
        await client.del(`/api/v1/sources/${arg}`);
        out(`Deleted ${arg}.`);
        return 0;
      }
      if (!sub) throw new Error('source <slug>, or source add|run|pause|resume|rm');
      const { source, runs } = await client.get(`/api/v1/sources/${sub}`);
      if (json) {
        out(JSON.stringify({ source, runs }, null, 2));
        return 0;
      }
      out(
        `${source.name} (${source.slug}) · ${source.adapter} · ${source.enabled ? 'enabled' : 'paused'} · every ${source.cadence_minutes}m · ${source.item_count} items`,
      );
      out(`config: ${JSON.stringify(source.config)}`);
      if (source.last_error) out(`last error: ${source.last_error}`);
      for (const r of runs)
        out(
          `  ${when(r.started_at)} ${pad(r.status, 7)} seen ${r.seen} new ${r.added} ${r.error ?? r.note ?? ''}`,
        );
      return 0;
    }
    case 'feeds': {
      const qs = flags.collection ? `?collection=${encodeURIComponent(flags.collection)}` : '';
      const { feeds } = await client.get(`/api/v1/feeds${qs}`);
      if (json) {
        out(JSON.stringify(feeds, null, 2));
        return 0;
      }
      for (const f of feeds)
        out(`${pad(f.slug, 30)} ${pad(f.collection, 10)} ${pad(String(f.followers), 5)} ${f.name}`);
      return 0;
    }
    case 'feed': {
      const [sub, arg] = rest;
      if (sub === 'create') {
        const { feed } = await client.post('/api/v1/feeds', {
          collection: flags.collection,
          name: flags.name,
          description: flags.description,
          sources: csv(flags.sources),
          kinds: csv(flags.kinds),
          tags: csv(flags.tags),
          q: flags.q,
          upcoming: Boolean(flags.upcoming),
          ...Object.fromEntries(
            GEO_FLAGS.filter((k) => flags[k] !== undefined).map((k) => [k, flags[k]]),
          ),
          public: !flags.private,
        });
        out(
          json
            ? JSON.stringify(feed, null, 2)
            : `Created ${feed.slug}: ${feed.page}\nRSS ${feed.rss}`,
        );

        return 0;
      }
      if (sub === 'rm') {
        await client.del(`/api/v1/feeds/${arg}`);
        out(`Deleted ${arg}.`);
        return 0;
      }
      throw new Error('feed create|rm');
    }
    case 'items': {
      const [slug] = rest;
      if (!slug) throw new Error('items <feed>');
      const qs = new URLSearchParams();
      for (const k of GEO_FLAGS) if (flags[k] !== undefined) qs.set(k, flags[k]);
      if (flags.limit) qs.set('limit', flags.limit);
      if (flags.before) qs.set('before', flags.before);
      const { items } = await client.get(`/api/v1/feeds/${slug}/items?${qs}`);
      printItems(items, { json, urls: flags.urls });
      return 0;
    }
    case 'recent': {
      const qs = new URLSearchParams();
      for (const k of GEO_FLAGS) if (flags[k] !== undefined) qs.set(k, flags[k]);
      for (const k of [
        'collection',
        'source',
        'kind',
        'tags',
        'from',
        'to',
        'since',
        'sort',
        'order',
        'limit',
        'before',
        'after',
      ])
        if (flags[k]) qs.set(k, flags[k]);
      const { items } = await client.get(`/api/v1/items?${qs}`);
      printItems(items, { json, urls: flags.urls });
      return 0;
    }
    case 'goldilocks': {
      // `--badge inception` reads the title as the flag's value; it is the title.
      if (typeof flags.badge === 'string') rest.unshift(flags.badge);
      if (typeof flags.sources === 'string') rest.unshift(flags.sources);
      const qs = new URLSearchParams();
      if (rest.length) qs.set('q', rest.join(' '));
      for (const k of ['kind', 'sort', 'limit', 'offset'])
        if (flags[k] !== undefined && flags[k] !== true) qs.set(k, flags[k]);
      const r = await client.get(`/api/v1/goldilocks?${qs}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      if (flags.badge) {
        // The snippet a site pastes to show a title's score (web: lib/goldilocks-badge.js).
        for (const s of r.scores) {
          const alt = `Goldilocks Score: ${s.title}`.replace(
            /[&<>"]/g,
            (ch) => `&#${ch.charCodeAt(0)};`,
          );
          out(
            `<a href="${api}/goldilocks/${s.id}"><img src="${s.badge}" alt="${alt}" height="20"></a>`,
          );
        }
        if (!r.scores.length) out('(no title with both scores)');
        return 0;
      }
      out(`${pad('Goldilocks', 12)}${pad('Critics', 9)}${pad('Audience', 10)}Title`);
      // Where each number is from: asked for, or one title looked up by name.
      const sources = Boolean(flags.sources) || rest.length > 0;
      const from = (s, noun) =>
        [
          // On its source's own scale ("5.1/10"), as the API gives it; an older API has only the percentage.
          s.display ?? `${s.score}%`,
          s.by,
          (s.reviews ?? s.ratings) ? `${s.reviews ?? s.ratings} ${noun}` : null,
          s.as_of ? `as of ${s.as_of}` : null,
          s.via ? `via ${s.via}` : null,
        ]
          .filter(Boolean)
          .join(', ');
      for (const s of r.scores) {
        out(
          `${pad(`${s.goldilocks}%`, 12)}${pad(`${s.critic.score}%`, 9)}${pad(`${s.audience.score}%`, 10)}${s.title}${s.year ? ` (${s.year})` : ''}`,
        );
        if (!sources) continue;
        for (const c of s.critics ?? [s.critic]) out(`    critics   ${from(c, 'reviews')}`);
        out(`    audience  ${from(s.audience, 'ratings')}`);
      }
      if (!r.scores.length) out('(no title with both scores)');
      return 0;
    }
    case 'trending': {
      const qs = new URLSearchParams();
      for (const k of ['window', 'limit'])
        if (flags[k] !== undefined && flags[k] !== true) qs.set(k, flags[k]);
      const r = await client.get(`/api/trending?${qs}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      out(
        `Trending: last ${r.window_days} day(s) vs the ${r.window_days} before${r.generated_at ? ` (rolled up ${r.generated_at})` : ''}`,
      );
      out('\nCollections growing fastest');
      for (const c of r.collections)
        out(
          `  ${pad(c.slug, 28)} ${pad(c.items, 10)} was ${pad(c.prior_items, 10)} ${c.change > 0 ? '+' : ''}${c.change}`,
        );
      if (!r.collections.length) out('  (nothing yet)');
      out('\nSubjects on the rise (sources)');
      for (const t of r.topics)
        out(
          `  ${pad(t.topic, 32)} ${pad(t.count, 6)} was ${pad(t.prior_count, 6)} score ${t.score}`,
        );
      if (!r.topics.length) out('  (nothing yet)');
      return 0;
    }
    case 'match': {
      const name = rest.join(' ');
      if (!name) throw new Error('match <name>');
      const qs = new URLSearchParams({ q: name });
      for (const k of GEO_FLAGS) if (flags[k] !== undefined) qs.set(k, flags[k]);
      for (const k of ['collection', 'kind', 'year', 'date', 'tags', 'limit'])
        if (flags[k]) qs.set(k, flags[k]);
      const answer = await client.get(`/api/v1/match?${qs}`);
      if (json) {
        console.log(JSON.stringify(answer, null, 2));
        return 0;
      }
      const p = answer.parsed;
      console.log(
        `read as: ${p.league ? `${p.league} ` : ''}${p.name}${p.year ? ` (${p.year})` : ''}${p.season ? ` S${p.season}` : ''}${p.episode ? `E${p.episode}` : ''}${p.date ? ` on ${p.date}` : ''} · ${p.kind}`,
      );
      printItems(
        answer.items.map((i) => ({ ...i, title: `${(i.score * 100).toFixed(0)}%  ${i.title}` })),
        { json: false, urls: flags.urls },
      );
      return 0;
    }
    case 'upcoming': {
      const qs = new URLSearchParams();
      for (const k of GEO_FLAGS) if (flags[k] !== undefined) qs.set(k, flags[k]);
      for (const k of ['collection', 'days', 'limit']) if (flags[k]) qs.set(k, flags[k]);
      const { items } = await client.get(`/api/v1/items/upcoming?${qs}`);
      printItems(items, { json, urls: flags.urls });
      return 0;
    }
    case 'search': {
      const term = rest.join(' ');
      if (!term) throw new Error('search <query>');
      const qs = new URLSearchParams({ q: term });
      for (const k of GEO_FLAGS) if (flags[k] !== undefined) qs.set(k, flags[k]);
      for (const k of ['collection', 'kind', 'limit']) if (flags[k]) qs.set(k, flags[k]);
      const { items } = await client.get(`/api/v1/search?${qs}`);
      printItems(items, { json, urls: flags.urls });
      return 0;
    }
    case 'item': {
      const { item } = await client.get(`/api/v1/items/${rest[0]}`);
      if (json) {
        out(JSON.stringify(item, null, 2));
        return 0;
      }
      out(
        `${item.title}\n${item.url ?? item.page}\n${item.kind} · ${item.collection}/${item.source} · ${when(item.published_at)}${item.time_known === false ? ' (date only)' : ''}`,
      );
      if (item.summary) out(`\n${item.summary}`);
      out(`\ntags: ${item.tags.join(', ')}\n${JSON.stringify(item.data, null, 2)}`);
      return 0;
    }
    case 'follow': {
      await client.post(`/api/v1/feeds/${rest[0]}/follow`, {
        channels: csv(flags.channels),
        webhook_url: flags.webhookUrl,
        webhook_secret: flags.webhookSecret,
      });
      out(`Following ${rest[0]}.`);
      return 0;
    }
    case 'unfollow': {
      await client.del(`/api/v1/feeds/${rest[0]}/follow`);
      out(`Unfollowed ${rest[0]}.`);
      return 0;
    }
    case 'following': {
      const { feeds } = await client.get('/api/v1/following');
      if (json) {
        out(JSON.stringify(feeds, null, 2));
        return 0;
      }
      for (const f of feeds) out(`${pad(f.slug, 30)} ${f.name}`);
      return 0;
    }
    case 'webhooks':
    case 'webhook': {
      const [sub = 'list', arg] = rest;
      const base = '/api/v1/webhooks';
      const id = () => {
        if (!arg) throw new Error(`webhooks ${sub} <id>`);
        return `${base}/${encodeURIComponent(arg)}`;
      };
      const show = (r, text) => out(json ? JSON.stringify(r, null, 2) : text);
      if (sub === 'list' || sub === 'ls') {
        const r = await client.get(base);
        if (json) {
          show(r);
          return 0;
        }
        for (const e of r.endpoints)
          out(
            `${pad(e.id, 28)} ${pad(e.enabled ? 'on' : 'off', 4)} ${pad(e.events.join(','), 24)} ${e.url}`,
          );
        if (r.endpoints.length === 0) out('(no webhooks)');
        out(`\nevents: ${r.event_types.join(', ')}`);
        return 0;
      }
      if (sub === 'add' || sub === 'create') {
        if (!arg) throw new Error('webhooks add <url> [--events a,b]');
        const r = await client.post(base, {
          url: arg,
          events: csv(flags.events),
          description: typeof flags.description === 'string' ? flags.description : '',
        });
        show(
          r,
          `${r.endpoint.id}  ${r.endpoint.url}\nsecret: ${r.secret}\n(also: nichedb webhooks secret ${r.endpoint.id})`,
        );
        return 0;
      }
      if (sub === 'rm' || sub === 'delete') {
        show(await client.del(id()), `Removed ${arg}.`);
        return 0;
      }
      if (sub === 'test') {
        const r = await client.post(`${id()}/test`, {});
        show(
          r,
          r.ok ? `Delivered (HTTP ${r.status}).` : `Failed: ${r.error ?? `HTTP ${r.status}`}`,
        );
        return r.ok ? 0 : 1;
      }
      if (sub === 'secret') {
        const r = await client.get(`${id()}/secret`);
        show(r, r.secret);
        return 0;
      }
      if (sub === 'rotate') {
        const r = await client.post(`${id()}/rotate`, {});
        show(r, `${r.secret}\n(the old secret has stopped working)`);
        return 0;
      }
      if (sub === 'enable' || sub === 'disable') {
        const r = await client.patch(id(), { enabled: sub === 'enable' });
        show(r, `${r.id} ${r.enabled ? 'on' : 'off'}`);
        return 0;
      }
      if (sub === 'deliveries') {
        const limit = flags.limit ? `?limit=${Number(flags.limit)}` : '';
        const r = await client.get(`${arg ? `${id()}/deliveries` : `${base}/deliveries`}${limit}`);
        if (json) {
          show(r);
          return 0;
        }
        for (const d of r.deliveries)
          out(
            `${pad(d.id, 28)} ${pad(d.status, 9)} ${pad(d.last_status ?? '-', 4)} ${pad(d.event_type, 22)} ${when(d.created_at)} ${d.last_error ?? ''}`,
          );
        if (r.deliveries.length === 0) out('(no deliveries)');
        return 0;
      }
      throw new Error('webhooks list|add|rm|test|secret|rotate|enable|disable|deliveries');
    }
    case 'rss': {
      const url = `${client.base}/f/${rest[0]}.rss`;
      if (!flags.fetch) {
        out(url);
        return 0;
      }
      const res = await fetchImpl(url);
      out(await res.text());
      return 0;
    }
    case 'isbn': {
      const qs = new URLSearchParams();
      if (rest[0]) qs.set('isbn', rest[0]);
      if (flags.title) qs.set('title', flags.title);
      if (flags.author) qs.set('author', flags.author);
      if (flags.zip) qs.set('zip', flags.zip);
      if (!qs.has('isbn') && !qs.has('title')) throw new Error('isbn <isbn> | isbn --title <t>');
      const b = await client.get(`/api/v1/books/buy?${qs}`);
      if (json) {
        out(JSON.stringify(b, null, 2));
        return 0;
      }
      const e = b.edition;
      out(`${b.title ?? '(unknown title)'}${b.author ? ` — ${b.author}` : ''}`);
      if (b.isbn)
        out(`  ISBN-13 ${b.isbn.isbn13}${b.isbn.isbn10 ? `  ISBN-10 ${b.isbn.isbn10}` : ''}`);
      if (e)
        out(
          `  ${[e.publishers?.[0], e.publishDate, e.pages ? `${e.pages} pages` : null].filter(Boolean).join(' · ')}`,
        );
      for (const kind of ['new', 'used', 'ebook', 'borrow']) {
        const links = b.online.filter((l) => l.kind === kind);
        if (!links.length) continue;
        out(`\n${kind}`);
        for (const l of links) out(`  ${pad(l.vendor, 22)} ${l.url}`);
      }
      if (b.inStore) {
        out(`\nin store near ${b.inStore.near ?? b.inStore.zip}`);
        for (const s of b.inStore.storeFinders) out(`  ${pad(s.vendor, 22)} ${s.url}`);
        for (const [label, list] of [
          ['bookshops', b.inStore.bookshops],
          ['libraries', b.inStore.libraries],
        ]) {
          out(`\n${label}`);
          for (const p of list)
            out(
              `  ${pad(`${p.miles ?? '?'} mi`, 8)} ${p.name}${p.address ? `, ${p.address}` : ''}${p.phone ? `  ${p.phone}` : ''}`,
            );
          if (!list.length) out('  (none mapped within 10 miles)');
        }
        if (b.inStore.error) out(`\n${b.inStore.error}`);
      }
      return 0;
    }
    case 'population': {
      const qs = new URLSearchParams();
      if (flags.level) qs.set('level', flags.level);
      if (flags.limit) qs.set('limit', flags.limit);
      if (flags.offset) qs.set('offset', flags.offset);
      const people = (n) =>
        n === null || n === undefined ? '—' : Math.round(n).toLocaleString('en-US');
      const [sub, ...args] = rest;

      if (sub === 'find') {
        const name = args.join(' ');
        if (!name) throw new Error('population find <name>');
        const { areas } = await client.get(
          `/api/v1/population/search?q=${encodeURIComponent(name)}`,
        );
        if (json) {
          out(JSON.stringify(areas, null, 2));
          return 0;
        }
        for (const a of areas)
          out(`${pad(a.key, 34)} ${pad(a.level, 8)} ${pad(people(a.population), 14)} ${a.title}`);
        if (areas.length === 0) out('(no place by that name)');
        return 0;
      }

      let path = '/api/v1/population';
      if (sub === 'zip') {
        if (!args[0]) throw new Error('population zip <zip>');
        path = `/api/v1/population/zip/${encodeURIComponent(String(args[0]).trim())}`;
      } else if (sub) {
        path = `/api/v1/population/${encodeURIComponent(rest.join('-').toLowerCase())}`;
      }
      const body = await client.get(`${path}${qs.size ? `?${qs}` : ''}`);
      if (json) {
        out(JSON.stringify(body, null, 2));
        return 0;
      }
      if (body.area) {
        const a = body.area;
        out(`${a.title}  (${a.key}, ${a.level})`);
        out(
          `  ${pad('population', 24)} ${people(a.population)}${a.year ? `  (${a.survey ?? a.year})` : ''}`,
        );
        for (const [k, v] of Object.entries(a.measures ?? {})) {
          if (typeof v === 'number') out(`  ${pad(k, 24)} ${v.toLocaleString('en-US')}`);
        }
        out(`  ${a.page}`);
      }
      const kids = body.children?.areas ?? body.countries ?? [];
      const total = body.children?.total ?? body.total ?? kids.length;
      if (kids.length) {
        out(
          `\n${body.children?.level ?? 'country'}: ${kids.length} of ${Number(total).toLocaleString('en-US')}`,
        );
        for (const k of kids) out(`  ${pad(k.key, 34)} ${pad(people(k.population), 14)} ${k.name}`);
      }
      return 0;
    }
    case 'tlds': {
      const qs = new URLSearchParams();
      const term = rest.join(' ');
      if (term) qs.set('q', term);
      for (const [flag, param] of [
        ['registrar', 'registrar'],
        ['type', 'type'],
        ['maxRenew', 'max_renew'],
        ['maxRegister', 'max_register'],
        ['status', 'status'],
        ['sort', 'sort'],
        ['order', 'order'],
        ['limit', 'limit'],
        ['offset', 'offset'],
        ['manager', 'manager'],
        ['band', 'band'],
      ])
        if (flags[flag] !== undefined && flags[flag] !== true) qs.set(param, flags[flag]);
      if (flags.trap) qs.set('trap', '1');
      if (flags.idn) qs.set('idn', '1');
      if (flags.noIdn) qs.set('idn', '0');
      if (flags.csv) {
        qs.set('format', 'csv');
        const res = await fetchImpl(`${api}/api/v1/tlds?${qs}`);
        out((await res.text()).trimEnd());
        return 0;
      }
      const r = await client.get(`/api/v1/tlds?${qs}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      const m = (p) =>
        p ? `${p.amount.toFixed(2)} ${p.currency === 'USD' ? '' : p.currency}`.trim() : '-';
      out(
        `${pad('TLD', 22)} ${pad('REGISTER', 10)} ${pad('RENEW', 10)} ${pad('x', 5)} ${pad('TRANSFER', 10)} ${pad('CHEAPEST RENEWAL AT', 22)} REGISTRY`,
      );
      for (const t of r.tlds) {
        out(
          `${pad(`.${t.unicode ?? t.tld}`, 22)} ${pad(m(t.best?.register), 10)} ${pad(m(t.best?.renew), 10)} ${pad(t.renewal_ratio ? `${t.renewal_ratio}x` : '', 5)} ${pad(m(t.best?.transfer), 10)} ${pad(t.best?.renew?.registrar_name ?? '', 22)} ${t.manager ?? ''}`,
        );
      }
      out(`(${r.tlds.length} of ${r.total}${r.compare_currency ? '; cheapest in USD' : ''})`);
      return 0;
    }
    case 'tld': {
      const [arg] = rest;
      if (!arg) throw new Error('tld <tld> | tld changes');
      if (arg === 'changes') {
        const r = await client.get('/api/v1/tlds/changes');
        if (json) {
          out(JSON.stringify(r.changes, null, 2));
          return 0;
        }
        for (const c of r.changes)
          out(
            `${when(c.at)}  ${pad(c.change, 8)} .${pad(c.unicode ?? c.tld, 24)} ${c.list_version ?? ''}`,
          );
        if (!r.changes.length) out('(no changes since tracking began)');
        return 0;
      }
      const t = await client.get(`/api/v1/tlds/${encodeURIComponent(arg.replace(/^\./, ''))}`);
      if (json) {
        out(JSON.stringify(t, null, 2));
        return 0;
      }
      out(`.${t.unicode ?? t.tld}${t.unicode ? ` (${t.tld})` : ''}  ${t.status}  ${t.type ?? ''}`);
      out(`registry  ${t.manager ?? '-'}`);
      out(`rdap      ${t.rdap ?? 'none published'}`);
      out('');
      out(
        `${pad('REGISTRAR', 24)} ${pad('CUR', 4)} ${pad('REGISTER', 10)} ${pad('RENEW', 10)} ${pad('TRANSFER', 10)} RESTORE`,
      );
      const f = (v) => (v === null || v === undefined ? '-' : Number(v).toFixed(2));
      for (const p of t.prices)
        out(
          `${pad(p.registrar_name, 24)} ${pad(p.currency, 4)} ${pad(f(p.register), 10)} ${pad(f(p.renew), 10)} ${pad(f(p.transfer), 10)} ${f(p.restore)}`,
        );
      if (!t.prices.length) out('(no registrar read here sells it)');
      out(`\n${t.page}`);
      return 0;
    }
    case 'check': {
      const name = rest.join(',');
      if (!name) throw new Error('check <name> [--tlds com,dev,io]');
      const qs = new URLSearchParams({ name });
      if (flags.tlds && flags.tlds !== true) qs.set('tlds', flags.tlds);
      const r = await client.get(`/api/v1/tlds/check?${qs}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      const word = {
        registered: 'taken',
        not_registered: 'not registered',
        unknown: 'unknown',
        invalid: 'invalid',
      };
      for (const x of r.results) {
        const detail =
          x.status === 'registered'
            ? `${x.registrar ?? ''}${x.expires ? `, expires ${String(x.expires).slice(0, 10)}` : ''}`
            : x.status === 'not_registered'
              ? x.cheapest?.register
                ? `from ${x.cheapest.register.amount.toFixed(2)} at ${x.cheapest.register.registrar_name}, renews ${x.cheapest.renew?.amount?.toFixed(2) ?? '?'}`
                : ''
              : (x.reason ?? '');
        out(`${pad(x.name, 32)} ${pad(word[x.status] ?? x.status, 15)} ${detail}`);
      }
      if (r.truncated) out('(only the first names were checked)');
      return 0;
    }
    case 'phone': {
      // `--caller-id +1202...` hands the number to the flag; take it back.
      const callerIdFlag = Boolean(flags.callerId);
      const number = [typeof flags.callerId === 'string' ? flags.callerId : '', ...rest]
        .join(' ')
        .trim();
      if (!number) throw new Error('phone <number with country code> [--caller-id]');
      const r = await client.get(`/api/v1/phone/${encodeURIComponent(number)}`);
      if (callerIdFlag && r.callerIdAvailable && !r.callerId) {
        const c = await client.get(`/api/v1/phone/${encodeURIComponent(number)}/caller-id`);
        r.callerId = c.callerId;
      }
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      const n = r.number;
      out(`${n.international}  ${n.country ?? '?'}  ${n.valid ? 'valid' : 'not valid'}`);
      if (r.callerId)
        out(
          `caller ID: ${r.callerId.name ?? '(no name)'}${r.callerId.lineType ? `, ${r.callerId.lineType}` : ''}${r.callerId.carrier ? `, ${r.callerId.carrier}` : ''}`,
        );
      for (const o of r.owners ?? [])
        out(
          `owner: ${o.name}${o.address ? `, ${o.address}` : ''}${o.website ? `  ${o.website}` : ''}`,
        );
      if (r.location)
        out(
          `location: ${[r.location.address ?? r.location.place, r.location.country].filter(Boolean).join(', ')}${r.location.timeZones?.length ? ` (${r.location.timeZones.join(', ')})` : ''}`,
        );
      if (r.areaCode) out(`area code ${n.npa}: ${r.areaCode.location ?? '?'}`);
      if (r.exchange)
        out(
          `exchange ${r.exchange.npaNxx}: ${r.exchange.rateCenter ?? '?'}, ${r.exchange.state ?? '?'}`,
        );
      if (r.carrier)
        out(
          `assigned to ${r.carrier.name}${r.carrier.ocn ? ` (OCN ${r.carrier.ocn})` : ''}, ${r.carrier.lineTypeGuess ?? '?'} (guess)`,
        );
      else if (n.type) out(`line type: ${n.type}`);
      const f = r.reports?.fcc;
      out(
        f?.count
          ? `FCC complaints: ${f.capped ? '200+' : f.count}, last ${String(f.last).slice(0, 10)}`
          : 'FCC complaints: none',
      );
      out(
        r.reports?.sms?.listed
          ? `SMS blacklist: listed (${r.reports.sms.reporters} reporters)`
          : 'SMS blacklist: not listed',
      );
      for (const b of r.businesses ?? []) out(`published by: ${b.name}  ${b.page}`);
      return 0;
    }
    case 'airplane':
    case 'satellite':
    case 'ship':
    case 'train': {
      const term = rest.join(' ').trim();
      if (!term) throw new Error(`${cmd} <id or name>`);
      const path = {
        airplane: 'airplanes',
        satellite: 'satellites',
        ship: 'ships',
        train: 'trains',
      }[cmd];
      const r = await client.get(`/api/v1/${path}/${encodeURIComponent(term)}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      if (r.matches) {
        if (!r.matches.length) out('no matches');
        for (const m of r.matches) out(`${m.title}  ${m.page}`);
        return 0;
      }
      if (r.record) out(r.record.summary);
      if (cmd === 'train' && r.live?.delay)
        out(`now: ${r.live.delay}${r.live.nextStop ? `, next ${r.live.nextStop.name}` : ''}`);
      const now = r.position ?? r.live?.[0] ?? (Array.isArray(r.live) ? null : r.live);
      if (now?.lat !== undefined && now?.lat !== null) {
        const extra = [
          now.altitudeKm !== undefined ? `${now.altitudeKm} km up` : null,
          now.altitudeFt !== undefined && now.altitudeFt !== null ? `${now.altitudeFt} ft` : null,
          now.groundSpeedKt ? `${now.groundSpeedKt} kt` : null,
          now.speedKn ? `${now.speedKn} kn` : null,
          now.navStatus ?? null,
        ].filter(Boolean);
        out(`now: ${now.lat}, ${now.lon}${extra.length ? ` (${extra.join(', ')})` : ''}`);
      } else {
        out('now: not seen live');
      }
      if (r.record?.url) out(r.record.url);
      return 0;
    }
    case 'transit': {
      const [city, station] = rest;
      const path = ['/api/v1/transit', city, station]
        .filter(Boolean)
        .map((p, i) => (i ? encodeURIComponent(p) : p))
        .join('/');
      const r = await client.get(path);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      if (r.cities)
        for (const c of r.cities) out(`${pad(c.slug, 14)} ${c.name}: ${c.system} (${c.live})`);
      else if (r.arrivals) {
        out(`${r.station.name}: ${r.station.lines.join(', ')}`);
        if (!r.arrivals.length) out('  no live arrivals');
        for (const a of r.arrivals.slice(0, 15))
          out(
            `  ${pad(String(a.inMinutes === 0 ? 'now' : `${a.inMinutes} min`), 8)} ${pad(a.line ?? a.route ?? '', 14)} ${a.toward ?? ''}`,
          );
      } else {
        out(`${r.name}: ${r.system}`);
        out(
          `  ${r.lines.length} lines, ${r.stations.length} stations, ${r.alerts.length} alerts in force`,
        );
        for (const a of r.alerts.slice(0, 10)) out(`  ! ${a.title}`);
      }
      return 0;
    }
    case 'business': {
      const qs = new URLSearchParams();
      const name = rest.join(' ');
      if (name) qs.set('name', name);
      for (const k of ['domain', 'state', 'number', 'ein'])
        if (flags[k] && flags[k] !== true) qs.set(k, String(flags[k]));
      if (![...qs.keys()].length)
        throw new Error('business <name> [--domain <d>] [--state <st>] [--number <n>]');
      const r = await client.get(`/api/v1/business?${qs}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      out(`standing: ${r.standing}`);
      for (const f of r.findings) out(`  ${pad(f.severity, 8)} ${f.text}`);
      if (r.notChecked.length) out(`  not checked: ${r.notChecked.join('; ')}`);
      const s = r.sections;
      out('');
      out(
        `${pad('sanctions', 16)} ${s.sanctions.status === 'checked' ? (s.sanctions.hits.length ? s.sanctions.hits.map((h) => `${h.match}: ${h.name}`).join('; ') : 'not listed') : s.sanctions.status}`,
      );
      out(
        `${pad('lei', 16)} ${s.gleif.status === 'checked' ? s.gleif.records.map((x) => `${x.name} (${x.registrationStatus})`).join('; ') || 'none' : s.gleif.status}`,
      );
      out(
        `${pad('sec', 16)} ${s.edgar.status === 'checked' ? s.edgar.filers.map((x) => `${x.name} CIK ${x.cik}`).join('; ') || 'never filed' : s.edgar.status}`,
      );
      out(
        `${pad('registry', 16)} ${s.opencorporates.status === 'checked' ? s.opencorporates.companies.map((x) => `${x.name} ${x.status}`).join('; ') || 'no record' : s.opencorporates.status}`,
      );
      out(
        `${pad('exclusions', 16)} ${s.sam.status === 'checked' ? s.sam.exclusions.map((x) => x.name).join('; ') || 'none' : s.sam.status}`,
      );
      if (s.domain.status !== 'skipped') {
        const reg = s.domain.registration;
        out(
          `${pad('domain', 16)} ${s.domain.domain}${reg ? ` ${reg.status}${reg.registrar ? ` at ${reg.registrar}` : ''}` : ''}`,
        );
        for (const l of s.domain.lists ?? [])
          out(
            `  ${pad(l.list, 22)} ${pad(l.subject, 22)} ${l.status}${l.reasons?.length ? ` ${l.reasons.map((x) => x.label).join(', ')}` : ''}`,
          );
        if (s.domain.status === 'unconfigured')
          out(
            `  reputation lists not checked here: ${s.domain.selfChecks.map((x) => x.url).join(' ')}`,
          );
      }
      out('');
      for (const l of r.lookUpYourself) out(`${pad(l.name, 44)} ${l.url}`);
      return 0;
    }
    case 'reputation': {
      const indicator = rest[0];
      if (!indicator) throw new Error('reputation <ip-or-domain>');
      const r = await client.get(`/api/v1/reputation/${encodeURIComponent(indicator)}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      out(`${r.query}: ${r.listed ? `LISTED, score ${r.score}/100` : 'not listed'}`);
      for (const reason of r.reasons) out(`  ${reason}`);
      for (const a of r.addresses ?? [])
        out(`  resolves to ${a.ip}: ${a.listed ? 'LISTED' : 'not listed'}`);
      if (r.unknown?.length) out(`  could not ask: ${r.unknown.join(', ')}`);
      if (r.note) out(`  ${r.note}`);
      out(`  checked: ${r.checked.map((c) => c.name).join('; ')}`);
      out(`  deeper: ${r.deeper.url}`);
      return r.listed ? 1 : 0;
    }
    case 'traffic': {
      const qs = new URLSearchParams();
      for (const k of ['days', 'category', 'limit', 'offset'])
        if (flags[k] && flags[k] !== true) qs.set(k, String(flags[k]));
      if (rest[0]) {
        const r = await client.get(`/api/v1/traffic/ip/${encodeURIComponent(rest[0])}`);
        if (json) out(JSON.stringify(r, null, 2));
        else if (!r.listed) out(`${r.ip}: not on /traffic`);
        else
          out(
            `${r.ip}: listed (${r.category}), ${r.servers} servers, ${r.blocks} bans, last seen ${String(r.last_seen).slice(0, 10)}`,
          );
        return r.listed ? 1 : 0;
      }
      const format = flags.rpz ? 'rpz' : flags.rbldnsd ? 'rbldnsd' : flags.txt ? 'txt' : null;
      if (format) {
        out(await client.text(`/traffic/blocklist.${format}${qs.size ? `?${qs}` : ''}`));
        return 0;
      }
      const r = await client.get(`/api/v1/traffic${qs.size ? `?${qs}` : ''}`);
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      for (const x of r.addresses ?? r.rows ?? [])
        out(
          `${pad(x.ip, 40)} ${pad(x.category ?? 'other', 12)} ${String(x.last_seen ?? '').slice(0, 10)}`,
        );
      return 0;
    }
    case 'profiles': {
      const term = rest.join(' ');
      const qs = new URLSearchParams();
      if (term) qs.set('q', term);
      if (flags.since) qs.set('since', flags.since);
      if (flags.limit) qs.set('limit', flags.limit);
      if (flags.mine) qs.set('mine', '1');
      for (const f of ['title', 'company', 'seniority', 'tags', 'linkedin'])
        if (typeof flags[f] === 'string' && flags[f]) qs.set(f, flags[f]);
      const { profiles } = await client.get(`/api/v1/profiles?${qs}`);
      if (json) {
        out(JSON.stringify(profiles, null, 2));
        return 0;
      }
      for (const p of profiles) {
        if (flags.urls) {
          out(p.page);
          continue;
        }
        const name = `${p.emoji ? `${p.emoji} ` : ''}${p.name}${p.pronouns ? ` (${p.pronouns})` : ''}`;
        out(`${pad(p.ref, 34)} ${pad(p.kind ?? '', 12)} ${name}${p.claimed ? ' (claimed)' : ''}`);
        const work = professionalLine(p);
        if (work) out(`      ${work}`);
        if (p.headline) out(`      ${p.headline}`);
      }
      if (profiles.length === 0) out('(nobody yet)');
      return 0;
    }
    case 'profile': {
      const [sub, arg, extra] = rest;
      if (sub === 'claim') {
        if (!arg) throw new Error('profile claim <ref> [--email …]');
        const r = await client.post(`/api/v1/profiles/${encodeURIComponent(arg)}/claim`, {
          email: flags.email,
        });
        out(
          json
            ? JSON.stringify(r, null, 2)
            : r.already
              ? `Already yours: ${r.profile.page}`
              : `Claimed by ${r.method}: ${r.profile.page}`,
        );
        return 0;
      }
      if (sub === 'handle') {
        if (!arg || !extra) throw new Error('profile handle <ref> <handle>');
        const { profile } = await client.put(`/api/v1/profiles/${encodeURIComponent(arg)}`, {
          handle: extra,
        });
        out(json ? JSON.stringify(profile, null, 2) : `Now at ${profile.page}`);
        return 0;
      }
      if (sub === 'edit') {
        if (!arg)
          throw new Error(
            'profile edit <ref> [--file …] [--emoji …] [--pronouns …] [--web …] [--handle …] [--public|--private]',
          );
        const ref = encodeURIComponent(arg);
        // Emoji, Pronouns and Web on their own; an empty value (--pronouns=) removes the key.
        const fields = {};
        for (const f of ['emoji', 'pronouns', 'web'])
          if (flags[f] !== undefined) fields[f] = flags[f] === true ? '' : String(flags[f]);
        let markdown = null;
        if (flags.file) markdown = await readFile(String(flags.file), 'utf8');
        else if (
          !flags.handle &&
          !flags.public &&
          !flags.private &&
          Object.keys(fields).length === 0
        ) {
          // No file and nothing else to set: the editor, on the file as served.
          const current = await client.text(`/api/v1/profiles/${ref}/openprofile.md`);
          const path = join(tmpdir(), `nichedb-profile-${Date.now()}.md`);
          await writeFile(path, current, { mode: 0o600 });
          const editor = process.env.VISUAL ?? process.env.EDITOR ?? 'vi';
          const r = spawnSync(editor, [path], {
            stdio: 'inherit',
            shell: process.platform === 'win32',
          });
          if (r.status !== 0) throw new Error(`${editor} exited ${r.status}; nothing saved.`);
          markdown = await readFile(path, 'utf8');
          if (markdown === current) {
            out('No change.');
            return 0;
          }
        }
        let answer = null;
        if (markdown !== null)
          answer = await client.send(
            'PUT',
            `/api/v1/profiles/${ref}`,
            markdown,
            'text/markdown; charset=utf-8',
          );
        const patch = { ...fields };
        if (flags.handle) patch.handle = String(flags.handle);
        if (flags.public) patch.public = true;
        if (flags.private) patch.public = false;
        if (Object.keys(patch).length) answer = await client.put(`/api/v1/profiles/${ref}`, patch);
        out(json ? JSON.stringify(answer.profile, null, 2) : `Saved: ${answer.profile.page}`);
        return 0;
      }
      if (!sub) throw new Error('profile <ref>, or profile claim|edit|handle');
      if (json) {
        const r = await client.get(`/api/v1/profiles/${encodeURIComponent(sub)}`);
        out(JSON.stringify(r.profile, null, 2));
        return 0;
      }
      out(await client.text(`/api/v1/profiles/${encodeURIComponent(sub)}/openprofile.md`));
      return 0;
    }
    case 'redeem': {
      const code = rest.join(' ').trim();
      if (!code) throw new Error('redeem <code>');
      const r = await client.post('/api/v1/credits/redeem', { code });
      out(json ? JSON.stringify(r, null, 2) : `Redeemed: ${r.days} days of Premium added.`);
      return 0;
    }
    case 'invites': {
      const [sub, arg] = rest;
      if (sub === 'create') {
        const r = await client.post('/api/v1/invites', { note: flags.note ?? '' });
        out(json ? JSON.stringify(r.invite, null, 2) : `${r.invite.url}\n(shown once)`);
        return 0;
      }
      if (sub === 'revoke') {
        if (!arg) throw new Error('invites revoke <id>');
        await client.post(`/api/v1/invites/${encodeURIComponent(arg)}/revoke`, {});
        out(`Withdrew ${arg}.`);
        return 0;
      }
      const r = await client.get('/api/v1/invites');
      if (json) {
        out(JSON.stringify(r, null, 2));
        return 0;
      }
      out(
        `${r.quota.left} of ${r.quota.total} invites left · ${r.bonus_days} days of Premium each when one is used`,
      );
      for (const i of r.invites) out(`${pad(i.id, 18)} ${pad(i.status, 8)} ${i.note}`);
      return 0;
    }
    case 'credits': {
      const [sub, arg] = rest;
      if (sub === 'mint') {
        const r = await client.post('/api/v1/admin/credits', {
          days: Number(flags.days),
          label: flags.label ?? '',
          max: flags.max ? Number(flags.max) : 1,
          expires_days: flags.expires ? Number(flags.expires) : null,
        });
        out(
          json
            ? JSON.stringify(r, null, 2)
            : `${r.code}\n${r.days} days of Premium · ${r.max_redemptions} use(s) · id ${r.id}`,
        );
        return 0;
      }
      if (sub === 'revoke') {
        if (!arg) throw new Error('credits revoke <id>');
        await client.post(`/api/v1/admin/credits/${encodeURIComponent(arg)}/revoke`, {});
        out(`Revoked ${arg}.`);
        return 0;
      }
      if (sub && sub !== 'list') throw new Error('credits mint|list|revoke <id>');
      const { codes } = await client.get('/api/v1/admin/credits');
      if (json) {
        out(JSON.stringify(codes, null, 2));
        return 0;
      }
      for (const c of codes)
        out(
          `${pad(c.id, 18)} ${pad(`${c.days}d`, 6)} ${pad(`${c.redemptions}/${c.max_redemptions}`, 8)} ${c.revoked_at ? 'revoked ' : ''}${c.label}`,
        );
      return 0;
    }
    case 'mcp':
      return serveMcp({ client, stdin, stdout });
    default:
      throw new Error(`Unknown command: ${cmd}. Try nichedb help.`);
  }
}

/* ---------------------------------------------------------------- mcp -- */

/**
 * MCP over stdio: newline-delimited JSON-RPC in, out. Every message is
 * forwarded to the deployment's HTTP endpoint with the stored key, so the
 * tool list and behaviour are exactly the server's -- nothing is duplicated
 * here. Notifications get no reply, as the protocol says.
 */
export async function serveMcp({
  client,
  stdin = process.stdin,
  stdout = process.stdout,
  fetchImpl = fetch,
}) {
  const rl = createInterface({ input: stdin, crlfDelay: Infinity });
  const send = (obj) => stdout.write(`${JSON.stringify(obj)}\n`);
  for await (const line of rl) {
    const text = line.trim();
    if (!text) continue;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    const isNotification = message && typeof message === 'object' && !('id' in message);
    try {
      const res = await fetchImpl(`${client.base}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': `nichedb-cli/${VERSION}`,
          ...(client.key ? { authorization: `Bearer ${client.key}` } : {}),
          ...(message?.params?._meta?.['io.modelcontextprotocol/protocolVersion']
            ? {
                'mcp-protocol-version':
                  message.params._meta['io.modelcontextprotocol/protocolVersion'],
                'mcp-method': message.method,
                ...(message.params?.name ? { 'mcp-name': message.params.name } : {}),
              }
            : {}),
        },
        body: JSON.stringify(message),
      });
      if (isNotification) continue;
      const body = await res.text();
      if (body) send(JSON.parse(body));
      else send({ jsonrpc: '2.0', id: message.id ?? null, result: {} });
    } catch (err) {
      if (!isNotification)
        send({
          jsonrpc: '2.0',
          id: message.id ?? null,
          error: { code: -32603, message: String(err?.message ?? err) },
        });
    }
  }
  return 0;
}
