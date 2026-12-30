import { decodeEntities, defineAdapter, slugify } from '@nichedb/core/adapter';

/**
 * Directories and launch sites, from SubmitFleet's catalog.
 *
 * SubmitFleet is the house service that submits products to directories. Its
 * crawler (fed by pit.world's pitbot, by the badges products wear and by lists
 * people hand in) reads each site's home page and submit page and keeps what
 * takes listings: where to submit, whether it is free, whether a free listing
 * depends on a badge, and whether a program can file the form.
 *
 * `/api/v1/directories` is the public read, keyless and CORS-open. `after` is a
 * keyset cursor and `since` limits the walk to rows changed at or after a time,
 * so the first walk takes everything and each later run only what moved. Once a
 * day it takes everything again: whether a form can be filed by a program is
 * learned apart from the row, and does not move its time.
 */

const BASE = 'https://submitfleet.pwa.pit.world/api/v1/directories';
const PAGE = 500;
const DEFAULT_PAGES = 20;
const FULL_MS = 86_400_000;

const clean = (s) =>
  decodeEntities(s ?? '')
    .replace(/\s+/g, ' ')
    .trim() || null;
const urlOrNull = (v) =>
  typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : null;
const dateOrNull = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

/** One directory, or null without an id, a name or an address. */
export function toItem(d) {
  const id = clean(d?.id);
  const title = clean(d?.name);
  const url = urlOrNull(d?.url);
  if (!id || !title || !url) return null;
  const categories = (Array.isArray(d.categories) ? d.categories : []).map(clean).filter(Boolean);
  const kind = d.kind === 'launch-site' ? 'launch-site' : 'directory';
  const price = ['free', 'paid'].includes(d.price) ? d.price : null;
  return {
    externalId: id,
    kind,
    title: title.slice(0, 300),
    summary: clean(d.description)?.slice(0, 600) ?? null,
    url,
    imageUrl: d.domain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d.domain)}&sz=64`
      : null,
    publishedAt: dateOrNull(d.first_seen_at),
    tags: [
      'submitfleet',
      price ? `price:${price}` : null,
      d.badge === 'required' || d.badge === 'offered' ? `badge:${d.badge}` : null,
      d.automatic === 'confirmed' ? 'automatic' : null,
      ...categories.map(slugify),
    ].filter(Boolean),
    data: {
      domain: clean(d.domain),
      website: url,
      submitUrl: urlOrNull(d.submit_url),
      price: price ?? 'unknown',
      priceNote: clean(d.price_note),
      badge: d.badge ?? 'none',
      automatic: d.automatic ?? 'unknown',
      form: d.form ?? null,
      categories,
      checkedAt: d.checked_at ?? null,
      updatedAt: d.updated_at ?? null,
      credit: 'SubmitFleet (submitfleet.pwa.pit.world)',
    },
  };
}

export const submitfleet = defineAdapter({
  name: 'submitfleet',
  title: 'SubmitFleet directories',
  collection: 'directories',
  description:
    'Every directory and launch site in the SubmitFleet catalog with its submit page, whether it is free, whether a free listing needs a badge on your site, and whether a program can file the form. Walked once through the keyless public API, then only what changed.',
  docs: 'https://submitfleet.pwa.pit.world/docs#discovery',
  kinds: ['directory', 'launch-site'],
  cadenceMinutes: 30,
  configFields: [
    {
      key: 'pages',
      label: 'Pages per run',
      type: 'number',
      required: false,
      help: 'Five hundred a page. A walk that needs more goes on in the next run.',
    },
  ],
  defaults: { pages: DEFAULT_PAGES },
  defaultSources: [
    {
      slug: 'submitfleet-directories',
      name: 'Directories: the SubmitFleet catalog',
      config: { pages: DEFAULT_PAGES },
    },
  ],
  async pull({ config, cursor, http, log, deadline }) {
    const pages = Math.min(Math.max(Number(config.pages) || DEFAULT_PAGES, 1), 200);
    // `after` is a walk cut short: it keeps the bounds it started with.
    const stale = Date.now() - Date.parse(cursor?.full ?? 0) > FULL_MS;
    const since = cursor?.after || !stale ? (cursor?.since ?? '') : '';
    // The time this walk began, not when it ends: a row changed meanwhile is read again, never missed.
    const started = cursor?.started ?? new Date().toISOString();
    let after = cursor?.after ?? '';
    const items = [];
    let done = false;
    for (let page = 0; page < pages && Date.now() < deadline; page++) {
      const u = new URL(BASE);
      u.searchParams.set('limit', String(PAGE));
      if (since) u.searchParams.set('since', since);
      if (after) u.searchParams.set('after', after);
      const doc = await http.json(u.toString(), { timeoutMs: 30_000 });
      const rows = Array.isArray(doc?.directories) ? doc.directories : [];
      for (const row of rows) {
        const item = toItem(row);
        if (item) items.push(item);
      }
      if (!doc?.next) {
        done = true;
        break;
      }
      after = doc.next;
    }
    log(`${items.length} directories${since ? ` changed since ${since}` : ''}`);
    return {
      items,
      cursor: done
        ? { since: started, full: since ? cursor?.full : started }
        : { since, started, after, ...(cursor?.full ? { full: cursor.full } : {}) },
      note: `${items.length} directories`,
    };
  },
});
