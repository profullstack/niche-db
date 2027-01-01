import { config } from '@nichedb/config';
import { sql } from '@nichedb/db';
import * as q from '@nichedb/db/queries';

/**
 * Collection statistics, off the request path.
 *
 * A collection page shows how many items, kinds and tags a collection holds.
 * Counting those live meant three scans of the collection per page view: a
 * count, a group by kind, and an unnest of every row's tags. On music (8.5M
 * rows) or books (6M) each took ten seconds, every crawler hit ran a fresh
 * copy because every paginated URL is its own cache key, and the copies sat
 * on the web pool's twelve connections while a two-millisecond item read
 * queued behind them until the client gave up. So the worker computes them
 * here, one collection at a time, and the pages read the stored row.
 *
 * A pass takes the collections whose row is oldest first, recomputes the ones
 * older than `staleMs`, and stops taking on new ones once `budgetMs` has gone
 * so a slow database never wedges the queue. Each collection's counts run in
 * one transaction under `statement_timeout`, so a collection that cannot be
 * counted in time is logged and skipped rather than held open; its previous
 * row stays. A collection with no row yet is counted live by the page, once,
 * until the first pass reaches it.
 *
 * How old a row may get depends on what it cost. Recounting everything every
 * half hour stopped being possible as the table grew: on 2027-01-01 one lap of
 * 175M rows took hours, so every row was always stale and the scans ran back to
 * back, 69 TB of reads in a week, enough to starve the other databases on the
 * host. So a collection rests for `restFactor` times as long as its last count
 * took (never less than `staleMs`, never more than `maxStaleMs`), which bounds
 * the share of time spent counting however large the collections become. A
 * collection that failed rests the same way, doubling each time, because the
 * failure stores no row: books timed out on every pass and, being the oldest,
 * was first in line for the next one.
 */

/** Failures per collection id, `{ count, until }`. A restart retries each once. */
const failures = new Map();

/** How long a row that took `ms` to count stays fresh. */
export function statsRestMs(ms, { staleMs, maxStaleMs, restFactor }) {
  return Math.max(staleMs, Math.min(maxStaleMs, Number(ms ?? 0) * restFactor));
}

export async function refreshCollectionStats({
  log = console.log,
  db = sql,
  staleMs = config.stats.staleSeconds * 1000,
  budgetMs = config.stats.budgetMs,
  statementTimeoutMs = config.stats.statementTimeoutMs,
  maxStaleMs = config.stats.maxStaleSeconds * 1000,
  restFactor = config.stats.restFactor,
  resting = failures,
  compute = computeCollectionStats,
  now = Date.now,
} = {}) {
  const started = now();
  const rows = await q.collectionsByStatsAge({ db });
  const rest = (ms) => statsRestMs(ms, { staleMs, maxStaleMs, restFactor });
  const due = rows.filter((r) => {
    if ((resting.get(String(r.id))?.until ?? 0) > now()) return false;
    return !r.computed_at || now() - new Date(r.computed_at).getTime() >= rest(r.ms);
  });
  let refreshed = 0;
  const failed = [];
  for (const c of due) {
    if (now() - started > budgetMs) break;
    const t0 = now();
    try {
      const stats = await compute(c.id, { db, statementTimeoutMs });
      await q.upsertCollectionStats({ collectionId: c.id, ...stats, ms: now() - t0 }, { db });
      resting.delete(String(c.id));
      refreshed += 1;
      log(
        `[stats] ${c.slug}: ${stats.items} items, ${stats.kinds.length} kinds, ${stats.tags.length} tags in ${now() - t0}ms`,
      );
    } catch (err) {
      failed.push(c.slug);
      const count = (resting.get(String(c.id))?.count ?? 0) + 1;
      const wait = Math.min(maxStaleMs, rest(now() - t0) * 2 ** (count - 1));
      resting.set(String(c.id), { count, until: now() + wait });
      log(
        `[stats] ${c.slug} failed after ${now() - t0}ms, next try in ${Math.round(wait / 60_000)} min: ${err.message}`,
      );
    }
  }
  return { due: due.length, refreshed, failed, skipped: due.length - refreshed - failed.length };
}

/**
 * One collection's counts, as the page shows them. Sequential inside one
 * transaction so `statement_timeout` bounds each statement; the test database
 * has no transactions and runs them plainly.
 */
export async function computeCollectionStats(
  collectionId,
  { db = sql, statementTimeoutMs = 0 } = {},
) {
  const run = async (tx) => {
    // The kinds add up to the item count, so the rows are not counted twice.
    const kinds = await q.kindsForCollection(collectionId, { db: tx });
    const stats = await q.collectionActivity(collectionId, { db: tx });
    const tags = await q.topTags(collectionId, { db: tx });
    return {
      items: kinds.reduce((sum, k) => sum + Number(k.n), 0),
      itemsToday: Number(stats.items_today),
      sources: Number(stats.sources),
      feeds: Number(stats.feeds),
      kinds: kinds.map((k) => ({ kind: k.kind, n: Number(k.n) })),
      tags: tags.map((t) => ({ tag: t.tag, n: Number(t.n) })),
    };
  };
  if (typeof db.begin === 'function' && statementTimeoutMs > 0) {
    return db.begin(async (tx) => {
      await tx.unsafe(`set local statement_timeout = ${Math.floor(statementTimeoutMs)}`);
      // Background work: one helper, not the server's default four, so a count
      // leaves the disk to the requests running beside it.
      await tx.unsafe('set local max_parallel_workers_per_gather = 1');
      return run(tx);
    });
  }
  return run(db);
}
