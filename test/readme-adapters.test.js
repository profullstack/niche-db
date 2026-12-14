/**
 * The README's adapter table is the one place a reader sees every adapter by
 * collection. It drifted once (issue #29: it said 29 adapters across 13
 * collections while the registry held 64 across 23), so the table is checked
 * against ADAPTERS here instead of trusting a number in the prose.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/test';
const { ADAPTERS } = await import('../packages/adapters/src/index.js');

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const start = readme.indexOf('| Collection | Adapters |');
const table = readme.slice(start, readme.indexOf('\n\n', start));
const rows = new Map(
  table
    .split('\n')
    .slice(2)
    .map((line) => {
      const cells = line.split('|').map((s) => s.trim());
      return [cells[1], cells[2]];
    }),
);

const byCollection = new Map();
for (const adapter of ADAPTERS) {
  if (!byCollection.has(adapter.collection)) byCollection.set(adapter.collection, []);
  byCollection.get(adapter.collection).push(adapter.name);
}

describe('README adapter table', () => {
  test('the table is where the test expects it', () => {
    expect(start).toBeGreaterThan(-1);
    expect(rows.size).toBeGreaterThan(0);
  });

  test('every collection with an adapter has a row', () => {
    const missing = [...byCollection.keys()].filter((c) => !rows.has(c));
    expect(missing).toEqual([]);
  });

  test('every adapter is named in its collection row', () => {
    const missing = [];
    for (const [collection, names] of byCollection) {
      const row = rows.get(collection) ?? '';
      for (const name of names)
        if (!row.includes(`\`${name}\``)) missing.push(`${collection}: ${name}`);
    }
    expect(missing).toEqual([]);
  });

  test('no row names a collection without adapters', () => {
    const stale = [...rows.keys()].filter((c) => !byCollection.has(c));
    expect(stale).toEqual([]);
  });
});
