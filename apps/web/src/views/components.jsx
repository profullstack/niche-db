import { adapterByName } from '@nichedb/adapters';
import { Badges } from './enrichment.jsx';

/** Shared bits of markup. Small and dumb on purpose. */

const fmtTimeUtc = (d) =>
  new Date(d).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
export const fmtDayUtc = (d) =>
  new Date(d).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
const fmtMonthUtc = (d) =>
  new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const fmtYearUtc = (d) =>
  new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric' });

/**
 * Times are rendered in UTC on the server and localised in the browser. A row
 * whose clock time nobody announced never shows one.
 */
export const When = ({ item }) => {
  const at = item.published_at ?? item.first_seen_at;
  if (!at) return null;
  const iso = new Date(at).toISOString();
  if (item.published_at && !item.time_known) {
    const text =
      item.precision === 'year'
        ? fmtYearUtc(at)
        : item.precision === 'month'
          ? fmtMonthUtc(at)
          : fmtDayUtc(at);
    return (
      <time datetime={iso} class="undated" title="date only">
        {text}
      </time>
    );
  }
  return (
    <time datetime={iso} data-local>
      <span data-local-day>{fmtDayUtc(at)}</span> <span data-local-time>{fmtTimeUtc(at)}</span>
    </time>
  );
};

export const Relative = ({ at }) => {
  if (!at) return <span class="muted">never</span>;
  return (
    <time datetime={new Date(at).toISOString()} data-relative>
      {fmtDayUtc(at)}
    </time>
  );
};

export const Status = ({ source }) => {
  const cls = !source.enabled
    ? 'off'
    : source.last_error
      ? 'err'
      : source.last_ok_at
        ? 'ok'
        : 'idle';
  const label = !source.enabled
    ? 'paused'
    : source.last_error
      ? 'error'
      : source.last_ok_at
        ? 'ok'
        : 'waiting';
  return (
    <span class={`status ${cls}`} title={source.last_error ?? label}>
      <i /> {label}
    </span>
  );
};

export const Tags = ({ tags, collection, limit = 6 }) => {
  if (!tags?.length) return null;
  return (
    <span class="tags">
      {tags.slice(0, limit).map((t) => (
        <a
          key={t}
          class="tag"
          href={
            collection
              ? `/c/${collection}?tag=${encodeURIComponent(t)}`
              : `/search?q=${encodeURIComponent(t)}`
          }
        >
          {t}
        </a>
      ))}
    </span>
  );
};

// A 1x1 transparent GIF. An image that fails to load falls back to this and takes the blank
// class, so it holds its place as empty space rather than a broken-image icon.
const BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const ON_IMG_ERROR = `this.onerror=null;this.src='${BLANK_GIF}';this.classList.add('blank')`;

/**
 * The credit a licensed source requires beside each of its rows, from the
 * row's own `data.credit` ({ name, text, url, listing }). Glama's API Data
 * License is the case that made it: every page showing the data names Glama
 * with a followed link, and every server shown links to its Glama listing as
 * well as wherever else the row points. So no `rel` on either link.
 */
export const creditOf = (item) => {
  let d = item?.data;
  if (typeof d === 'string') {
    try {
      d = JSON.parse(d);
    } catch {
      return null;
    }
  }
  const c = d?.credit;
  return c && typeof c === 'object' && c.url && c.text ? c : null;
};

export const Credit = ({ item }) => {
  const c = creditOf(item);
  if (!c) return null;
  return (
    <span class="credit">
      {c.listing ? (
        <>
          {' · '}
          <a href={c.listing}>on {c.name ?? 'source'}</a>
        </>
      ) : null}
      {' · '}
      <a href={c.url}>{c.text}</a>
    </span>
  );
};

/** The same credit at source level, for an adapter that declares `attribution`. */
export const SourceCredit = ({ adapter }) => {
  const a = adapter ? adapterByName(adapter)?.attribution : null;
  if (!a?.url || !a?.text) return null;
  return (
    <span class="credit">
      {' · '}
      <a href={a.url}>{a.text}</a>
    </span>
  );
};

// Most collections are government and data-API rows that carry no picture at all, so a
// placeholder there is just a column of grey boxes. Reserve the slot only to keep a mixed list
// aligned; when nothing in the list has an image, drop it and let the text start at the edge.
/**
 * The one secondary link a feed publisher declared for an item (see relatedOf in
 * the newsfeed adapter), with its destination host always shown so a reader
 * knows where it goes before clicking. Anything but http(s) renders nothing.
 */
export const RelatedLink = ({ related }) => {
  let url;
  try {
    url = new URL(related?.url ?? '');
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return (
    <>
      {' · '}
      <a class="related-link" href={url.href} rel="noopener nofollow">
        {related.title ? `${related.title} (${url.host})` : url.host} ↗
      </a>
    </>
  );
};

export const ItemRow = ({ item, showSource = true, enrichers = null, reserveThumb = false }) => (
  <li class="item">
    {item.image_url ? (
      <img class="thumb" src={item.image_url} alt="" loading="lazy" onerror={ON_IMG_ERROR} />
    ) : reserveThumb ? (
      <span class="thumb blank" />
    ) : null}
    <div class="item-body">
      <a class="item-title" href={`/i/${item.id}`}>
        {item.title}
      </a>
      {item.summary ? <p class="item-summary">{item.summary.slice(0, 220)}</p> : null}
      <p class="item-meta">
        <When item={item} />
        {showSource ? (
          <>
            {' · '}
            <a href={`/s/${item.source_slug}`}>{item.source_name}</a>
          </>
        ) : null}
        {' · '}
        <span class="kind">{item.kind}</span>
        {item.distance_m != null ? (
          <span>
            {' '}
            · {(Number(item.distance_m) / 1000).toFixed(2)} km{' '}
            {item.kind === 'police-update'
              ? 'to publishing city reference point'
              : 'from point or coverage'}
          </span>
        ) : null}
        {item.kind === 'police-update' ? (
          <span> · city-level announcement · publication date</span>
        ) : null}
        {item.url ? (
          <>
            {' · '}
            <a href={item.url} rel="noopener nofollow">
              open ↗
            </a>
          </>
        ) : null}
        <RelatedLink related={item.data?.related} />
        <Credit item={item} />
      </p>
      <Tags tags={item.tags} collection={item.collection_slug} />
      <Badges
        enrichment={Object.fromEntries(
          Object.entries(item.enrichment ?? {}).filter(([k]) => !enrichers || enrichers.has(k)),
        )}
      />
    </div>
  </li>
);

export const ItemList = ({
  items,
  showSource = true,
  empty = 'Nothing here yet.',
  enrichers = null,
}) => {
  if (items.length === 0) return <p class="muted empty">{empty}</p>;
  const reserveThumb = items.some((i) => i.image_url);
  return (
    <ul class="items">
      {items.map((i) => (
        <ItemRow
          key={i.id}
          item={i}
          showSource={showSource}
          enrichers={enrichers}
          reserveThumb={reserveThumb}
        />
      ))}
    </ul>
  );
};

export const Pager = ({ items, base, offset = null }) => {
  if (items.length === 0 || (offset !== null && offset >= 10000)) return null;
  const last = items[items.length - 1];
  const sep = base.includes('?') ? '&' : '?';
  return (
    <p class="pager">
      <a
        class="ghost button"
        href={
          offset === null
            ? `${base}${sep}before=${last.id}`
            : `${base}${sep}offset=${offset + items.length}`
        }
      >
        {offset === null ? 'Older →' : 'Next →'}
      </a>
    </p>
  );
};

export const Notice = ({ notice, error }) => (
  <>
    {error ? (
      <p class="feedback error" role="alert">
        {error}
      </p>
    ) : null}
    {notice ? (
      <p class="feedback ok" role="status">
        {notice}
      </p>
    ) : null}
  </>
);

export const FeedCard = ({ feed }) => (
  <li class="card">
    <a class="card-title" href={`/f/${feed.slug}`}>
      {feed.name}
    </a>
    <p class="card-desc muted">
      {feed.collection_name}
      {feed.follower_count ? ` · ${feed.follower_count} following` : ''}
    </p>
    <p class="card-links small">
      <a href={`/f/${feed.slug}.rss`}>RSS</a> · <a href={`/f/${feed.slug}.json`}>JSON</a>
    </p>
  </li>
);

export const Num = ({ n }) => <span class="num">{Number(n ?? 0).toLocaleString('en-US')}</span>;
