#!/usr/bin/env node
/**
 * Build the weekly OpenStreetMap places extract that the `osm-places` adapter
 * loads. Run by .github/workflows/osm-places.yml on a GitHub runner, never on
 * the nichedb box: each state's PBF is downloaded from Geofabrik, cut to the
 * thirteen categories with `osmium tags-filter`, exported as GeoJSON lines,
 * reduced to one compact record per place and gzipped. The PBF is deleted
 * before the next state starts, so the runner never holds more than one.
 *
 *   node scripts/osm-places/build.js --out dist --states ca,ny   (or all)
 *        [--base https://github.com/profullstack/niche-db/releases/download/places-data]
 *        [--version 20261207]
 *
 * Writes into --out:
 *   places-<st>-<version>.ndjson.gz         every place in the state
 *   places-<st>-<version>.delta.ndjson.gz   changed or new records, plus {"id","removed":true}
 *                                           for ids gone since the previous build (when one exists)
 *   manifest.json                           states -> files, versions, counts
 *
 * The previous build is read from --base (the release the workflow uploads
 * to). A state that fails keeps its previous manifest entry, so one bad
 * download never empties a state. A place on a state border is in two
 * Geofabrik extracts (their polygons overlap); the first state walked keeps it.
 *
 * Needs osmium-tool and curl on PATH. Node built-ins only.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip, createGzip } from 'node:zlib';
import {
  ALL_STATES,
  GEOFABRIK_US,
  OSM_LICENCE,
  osmiumFilters,
  placeRecord,
} from '../../packages/core/src/places.js';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc),
      [],
    ),
);
const OUT = args.out ?? 'dist';
const BASE = (
  args.base ?? 'https://github.com/profullstack/niche-db/releases/download/places-data'
).replace(/\/$/, '');
const VERSION = args.version ?? new Date().toISOString().slice(0, 10).replace(/-/g, '');
const STATES =
  !args.states || args.states === 'all'
    ? ALL_STATES
    : args.states.split(',').map((s) => s.trim().toLowerCase());
const WORK = join(OUT, '.work');

const hash = (s) => createHash('sha1').update(s).digest('base64').slice(0, 16);

function run(cmd, argv) {
  const r = spawnSync(cmd, argv, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`${cmd} ${argv.slice(0, 3).join(' ')} exited ${r.status}`);
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.json();
}

/** id -> hash of the previous build's record line, or null when there is none. */
async function previous(file) {
  if (!file) return null;
  const path = join(WORK, `prev-${file}`);
  const r = spawnSync('curl', ['-fsSL', '-o', path, `${BASE}/${file}`]);
  if (r.status !== 0) return null;
  const out = new Map();
  const rl = createInterface({
    input: createReadStream(path).pipe(createGunzip()),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line) continue;
    const id = /^\{"id":"([nwra]\d+)"/.exec(line)?.[1];
    if (id) out.set(id, hash(line));
  }
  await rm(path, { force: true });
  return out;
}

/** Stream one state's places through osmium into the gzipped file. */
async function buildState(st, seen) {
  const name = GEOFABRIK_US[st];
  if (!name) throw new Error(`no Geofabrik extract for ${st}`);
  const pbf = join(WORK, `${st}.osm.pbf`);
  const cut = join(WORK, `${st}-places.osm.pbf`);
  run('curl', [
    '-fsSL',
    // Geofabrik sometimes refuses a runner's first connection outright (curl 7).
    '--retry',
    '8',
    '--retry-all-errors',
    '--retry-delay',
    '30',
    '--connect-timeout',
    '30',
    '-o',
    pbf,
    `https://download.geofabrik.de/north-america/us/${name}-latest.osm.pbf`,
  ]);
  const size = (await stat(pbf)).size;
  run('osmium', ['tags-filter', pbf, ...osmiumFilters(), '-o', cut, '--overwrite']);
  await rm(pbf, { force: true });

  const file = `places-${st}-${VERSION}.ndjson.gz`;
  const gz = createGzip({ level: 9 });
  const sink = createWriteStream(join(OUT, file));
  gz.pipe(sink);
  const lines = new Map();
  const counts = {};
  const child = spawn(
    'osmium',
    [
      'export',
      cut,
      '-f',
      'geojsonseq',
      '--add-unique-id=type_id',
      '--geometry-types=point,polygon',
      '--format-option',
      'print_record_separator=false',
      '-o',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const closed = new Promise((r) => child.on('close', r));
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  for await (const raw of rl) {
    const text = raw.replace(/^\x1e/, '').trim();
    if (!text) continue;
    let feature;
    try {
      feature = JSON.parse(text);
    } catch {
      continue;
    }
    const rec = placeRecord(feature, st);
    if (!rec || seen.has(rec.id)) continue;
    seen.add(rec.id);
    const line = JSON.stringify(rec);
    lines.set(rec.id, line);
    counts[rec.category] = (counts[rec.category] ?? 0) + 1;
    if (!gz.write(`${line}\n`)) await new Promise((r) => gz.once('drain', r));
  }
  const code = await closed;
  if (code !== 0) throw new Error(`osmium export exited ${code}`);
  await new Promise((r) => {
    sink.on('finish', r);
    gz.end();
  });
  await rm(cut, { force: true });
  return { file, lines, counts, pbfBytes: size };
}

async function writeGz(path, rows) {
  const gz = createGzip({ level: 9 });
  const sink = createWriteStream(path);
  gz.pipe(sink);
  for (const r of rows) if (!gz.write(`${r}\n`)) await new Promise((res) => gz.once('drain', res));
  await new Promise((res) => {
    sink.on('finish', res);
    gz.end();
  });
}

async function main() {
  await mkdir(WORK, { recursive: true });
  const prior = (await fetchJson(`${BASE}/manifest.json`)) ?? { states: {} };
  const manifest = {
    version: VERSION,
    generated: new Date().toISOString(),
    source: 'https://download.geofabrik.de/north-america/us.html',
    licence: OSM_LICENCE,
    states: { ...(prior.states ?? {}) },
  };
  const seen = new Set();
  const pending = [];
  const failed = [];
  for (const st of STATES) {
    const t0 = Date.now();
    try {
      const built = await buildState(st, seen);
      const prev = await previous(prior.states?.[st]?.full);
      pending.push({ st, built, prev });
      console.log(
        `${st}: ${built.lines.size} places from ${(built.pbfBytes / 1e6).toFixed(0)} MB in ${((Date.now() - t0) / 1000).toFixed(0)} s`,
      );
    } catch (err) {
      failed.push(st);
      console.error(`${st}: FAILED, keeping the previous build: ${err.message}`);
    }
  }
  // Deltas last: a place that left one state's extract may have joined another's.
  for (const { st, built, prev } of pending) {
    const entry = {
      version: VERSION,
      full: built.file,
      rows: built.lines.size,
      counts: built.counts,
      delta: null,
      base: null,
    };
    if (prev) {
      const rows = [];
      let changed = 0;
      let removed = 0;
      for (const [id, line] of built.lines)
        if (prev.get(id) !== hash(line)) {
          rows.push(line);
          changed++;
        }
      for (const id of prev.keys())
        if (!built.lines.has(id) && !seen.has(id)) {
          rows.push(JSON.stringify({ id, removed: true }));
          removed++;
        }
      const file = `places-${st}-${VERSION}.delta.ndjson.gz`;
      await writeGz(join(OUT, file), rows);
      Object.assign(entry, { delta: file, base: prior.states[st].version, changed, removed });
    }
    manifest.states[st] = entry;
  }
  await writeFile(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await rm(WORK, { recursive: true, force: true });
  const total = Object.values(manifest.states).reduce((s, e) => s + (e.rows ?? 0), 0);
  console.log(
    `manifest ${VERSION}: ${Object.keys(manifest.states).length} states, ${total} places`,
  );
  if (failed.length) {
    console.error(`failed: ${failed.join(', ')}`);
    if (failed.length === STATES.length) process.exit(1);
  }
}

await main();
