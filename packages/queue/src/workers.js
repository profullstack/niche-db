import { config } from '@nichedb/config';
import {
  ADAPTERS,
  enrichPending,
  refreshCollectionStats,
  runSource,
  scanFeeds,
} from '@nichedb/core';
import { generateDump } from '@nichedb/core/data-dumps';
import { syncTlds } from '@nichedb/core/tlds';
import { syncTraffic } from '@nichedb/core/traffic';
import { buildBigIndexesOnce } from '@nichedb/db/build-indexes';
import { cleanGinPendingLists } from '@nichedb/db/gin-maintenance';
import { rollupGoldilocks, rollupRead } from '@nichedb/db/goldilocks';
import * as q from '@nichedb/db/queries';
import { readRtBatch, seedRtTitles } from '@nichedb/db/rt-scores';
import { rollupTrendDays } from '@nichedb/db/trends';
import { sendEmail, sendPush } from '@nichedb/notify';
import { emitFeedItems, emitFollowItems, hooks, wants } from '@nichedb/notify/webhooks';
import { Worker } from 'bullmq';
import { connection, QUEUES, queues, streams } from './index.js';
import { scheduleDueRuns, staleMinutesByAdapter } from './ingest-scheduling.js';

const log = (...a) => console.log('[worker]', ...a);

/* -------------------------------------------------------------------- tick -- */

/** The longest a run may take: the deployment's deadline, or an adapter's own budget when larger. */
const longestRunMs = () =>
  Math.max(config.ingest.runDeadlineMs, ...ADAPTERS.map((a) => a.budgetMs ?? 0));

/**
 * Which sources are due? Deduplicate through the entire wait and execution,
 * and page past queued sources so new sources can enter a busy queue.
 */
async function runTick(job) {
  // One window per adapter, used by both: a run younger than it is in flight
  // and must not be enqueued again; one older than it was just marked
  // abandoned and may be. The longest budget is only the fallback now, for a
  // source whose adapter this build does not know.
  const runningMinutes = Math.ceil(longestRunMs() / 60_000) + 10;
  const minutesByAdapter = staleMinutesByAdapter(ADAPTERS, config.ingest.runDeadlineMs);
  await q.reapStaleRuns({ minutes: runningMinutes, minutesByAdapter });
  const result = await scheduleDueRuns({
    queue: queues.run,
    readDue: (args) => q.dueSources({ ...args, minutesByAdapter }),
    force: Boolean(job.data?.force),
    runningMinutes,
  });
  if (result.added) log(`tick: queued ${result.added} source(s); checked ${result.scanned}`);
  return { due: result.added };
}

/* -------------------------------------------------------------------- scan -- */

async function runScan() {
  const work = await scanFeeds({ log });
  for (const { feed, items } of work) {
    await queues.deliver.add(
      'deliver',
      { feedId: feed.id, itemIds: items.map((i) => Number(i.id)) },
      { jobId: `dl-${feed.id}-${items[items.length - 1].id}` },
    );
  }
  return { feeds: work.length };
}

/* ----------------------------------------------------------------- deliver -- */

/**
 * One feed, one batch of new items, every follower. Claim first, then send:
 * the worst case is a dropped digest, not a duplicate one.
 */
async function runDeliver(job) {
  const { feedId, itemIds } = job.data;
  const feed = await q.getFeedById(feedId);
  if (!feed) return { skipped: 'feed gone' };
  const items = (await Promise.all(itemIds.map((id) => q.getItem(id)))).filter(Boolean);
  if (items.length === 0) return { skipped: 'items gone' };

  const targets = await q.followerTargets(feedId);
  // Followers with an account webhook endpoint that wants feed items get them
  // too, as the 'hub' channel (claimed like any other, so a retry never doubles one).
  const hubUsers = new Set();
  for (const t of targets)
    if (await wants(hooks, t.user_id, 'feed.item.published').catch(() => false))
      hubUsers.add(t.user_id);
  const claims = [];
  for (const t of targets) {
    const channels = [...(t.channels ?? []), ...(hubUsers.has(t.user_id) ? ['hub'] : [])];
    for (const channel of channels) {
      if (channel === 'webpush' && (t.push_subscriptions?.length ?? 0) === 0) continue;
      if (channel === 'email' && !t.email) continue;
      if (channel === 'webhook' && !(t.webhook_url && t.webhook_secret)) continue;
      for (const it of items) {
        claims.push({ feed_id: feedId, user_id: t.user_id, item_id: Number(it.id), channel });
      }
    }
  }
  const won = await q.claimDeliveries(claims);
  if (won.length === 0) return { sent: 0, deduped: claims.length };

  // Group what each person won, per channel, into one message.
  const perUser = new Map();
  for (const c of won) {
    const key = `${c.user_id}|${c.channel}`;
    if (!perUser.has(key)) perUser.set(key, { userId: c.user_id, channel: c.channel, itemIds: [] });
    perUser.get(key).itemIds.push(Number(c.item_id));
  }
  const byUser = new Map(targets.map((t) => [t.user_id, t]));
  const byItem = new Map(items.map((i) => [Number(i.id), i]));

  let sent = 0;
  let failed = 0;
  for (const { userId, channel, itemIds: ids } of perUser.values()) {
    const target = byUser.get(userId);
    const batch = ids.map((id) => byItem.get(id)).filter(Boolean);
    try {
      if (channel === 'webpush') await sendPush(target, { feed, items: batch });
      else if (channel === 'email') await sendEmail(target, { feed, items: batch });
      else if (channel === 'webhook') await emitFollowItems(hooks, { target, feed, items: batch });
      else if (channel === 'hub') await emitFeedItems(hooks, { userId, feed, items: batch });
      sent++;
    } catch (err) {
      failed++;
      await q.markDeliveriesFailed({ feedId, userId, itemIds: ids, channel });
      log(`deliver ${feed.slug} -> ${channel} failed: ${err.message}`);
    }
  }
  log(`deliver ${feed.slug}: ${items.length} item(s), sent ${sent}, failed ${failed}`);
  return { sent, failed };
}

/*
 * Webhooks are not sent from here any more: emitFollowItems/emitFeedItems put
 * them in @profullstack/webhooks' outbox (webhook_deliveries), and its drainer
 * (hooks.start() below) sends and retries them with backoff over days. A
 * 'webhook' or 'hub' delivery row means "queued", and BullMQ never retries a
 * receiver's outage.
 */

/* -------------------------------------------------------------------- boot -- */

export function startWorkers() {
  const workers = [
    new Worker(QUEUES.tick, runTick, { connection, streams, concurrency: 1 }),
    new Worker(QUEUES.run, (job) => runSource(job.data.sourceId, { log }), {
      connection,
      streams,
      concurrency: config.ingest.concurrency,
      lockDuration: longestRunMs() + 60_000,
    }),
    new Worker(QUEUES.scan, runScan, { connection, streams, concurrency: 1 }),
    new Worker(QUEUES.deliver, runDeliver, { connection, streams, concurrency: 8 }),
    // One at a time: the enrichers talk to rate-limited third parties and
    // pace themselves inside a run; two runs at once would double that rate.
    new Worker(QUEUES.enrich, () => enrichPending({ log }), {
      connection,
      streams,
      concurrency: 1,
      lockDuration: 10 * 60_000,
    }),
    // One at a time: each collection's recount is a scan of that collection.
    new Worker(QUEUES.stats, () => refreshCollectionStats({ log }), {
      connection,
      streams,
      concurrency: 1,
      lockDuration: config.stats.budgetMs + config.stats.statementTimeoutMs + 60_000,
    }),
    /*
     * One at a time: merging a GIN pending list is I/O, and two at once would
     * compete with the ingest this exists to keep out of trouble.
     */
    new Worker(
      QUEUES.maintain,
      async () => {
        /*
         * The index builder runs on this tick as well as at boot. Its drop and
         * its build both hold short locks under a lock_timeout, so on a busy
         * table either can lose the race and give up -- which is the correct
         * behaviour and also means one attempt per deploy is not enough.
         * Production, 2026-09-24: `canceling statement due to lock timeout`,
         * and the index then waited for the next deploy to try again. It is
         * cheap to repeat: a valid index costs one catalog query.
         */
        // Started, never awaited: a build runs for as long as it runs, and the
        // tick must not hold its queue lock open for it.
        buildBigIndexesOnce({ log }).catch((err) => log(`[indexes] ${err?.message ?? err}`));
        return cleanGinPendingLists({ log, timeoutMs: config.maintenance.ginStatementTimeoutMs });
      },
      {
        connection,
        streams,
        concurrency: 1,
        lockDuration: config.maintenance.ginStatementTimeoutMs + 60_000,
      },
    ),
  ];
  if (config.tlds.enabled)
    workers.push(
      new Worker(QUEUES.tlds, async () => log('[tlds]', JSON.stringify(await syncTlds({ log }))), {
        connection,
        streams,
        concurrency: 1,
        lockDuration: 20 * 60_000,
      }),
    );
  if (config.trends.enabled)
    workers.push(
      new Worker(
        QUEUES.trends,
        async () => {
          const done = await rollupTrendDays({ days: config.trends.backfillDays, log });
          return { rolled: done.length };
        },
        { connection, streams, concurrency: 1, lockDuration: 60 * 60_000 },
      ),
    );
  if (config.goldilocks.enabled)
    workers.push(
      new Worker(QUEUES.goldilocks, async () => rollupGoldilocks({ log }), {
        connection,
        streams,
        concurrency: 1,
        lockDuration: 60 * 60_000,
      }),
    );
  if (config.rtScores.enabled)
    workers.push(
      // One at a time: a batch is a slow walk of one site, and two would halve the pause between pages.
      new Worker(
        QUEUES.rt,
        async (job) => {
          if (job.name === 'seed') return seedRtTitles({ log });
          const { ids, ...read } = await readRtBatch({
            limit: config.rtScores.batch,
            gapMs: config.rtScores.gapMs,
            log,
          });
          // The titles just read show their Rotten Tomatoes numbers now, not after the daily pass.
          return { ...read, ...(await rollupRead({ ids })) };
        },
        { connection, streams, concurrency: 1, lockDuration: 30 * 60_000 },
      ),
    );
  if (config.traffic.feedToken)
    workers.push(
      new Worker(
        QUEUES.traffic,
        async () => log('[traffic]', JSON.stringify(await syncTraffic({ log }))),
        {
          connection,
          streams,
          concurrency: 1,
          lockDuration: 10 * 60_000,
        },
      ),
    );
  if (config.dataDumps.enabled)
    workers.push(
      new Worker(QUEUES.dumps, () => generateDump({ log }), {
        connection,
        streams,
        concurrency: 1,
        lockDuration: 60 * 60_000,
      }),
    );
  for (const w of workers) {
    w.on('failed', (job, err) =>
      console.error(`[worker] ${w.name} job ${job?.id} failed:`, err?.message),
    );
    // A Worker is an EventEmitter: an 'error' with no listener is thrown, and
    // a thrown error ends the process. Log it; BullMQ carries on by itself.
    w.on('error', (err) => console.error(`[worker] ${w.name} error:`, err?.message ?? err));
  }
  log(`started ${workers.length} workers`);
  /*
   * Webhook deliveries (webhook_deliveries): whatever waited through the
   * restart goes out now, then every 5 s. Once per worker process, never per
   * request; several processes can drain together (claims SKIP LOCKED).
   * Returned with the workers so shutdown stops it with them.
   */
  hooks.start();
  return [...workers, { name: 'webhooks', close: async () => hooks.stop() }];
}
