import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import {
  akashItems,
  saladItems,
  shadeformCountry,
  shadeformItems,
} from '../packages/adapters/src/gpu-clouds.js';

const fixture = (name) =>
  readFile(new URL(`../packages/adapters/test/fixtures/${name}`, import.meta.url), 'utf8');

describe('shadeform', () => {
  test('files rows under the cloud that runs them, skips clouds read directly', async () => {
    const body = JSON.parse(await fixture('shadeform-types.json'));
    const items = shadeformItems(body.instance_types);
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((i) => i.data.provider === 'lambda')).toBe(true);
    expect(items.some((i) => i.data.raw.cloud === 'verda')).toBe(false);
    for (const i of items) {
      expect(i.data.offer.kind).toBe('gpu');
      expect(i.data.offer.price.interval).toBe('hour');
      expect(i.data.offer.price.amount).toBeLessThan(100); // cents became dollars
      expect(i.data.offer.compute.gpu.count).toBeGreaterThan(0);
      expect(i.tags).toContain('via:shadeform');
    }
  });
  test('region names map to countries', () => {
    expect(shadeformCountry('US, Des Moines, IA')).toBe('US');
    expect(shadeformCountry('us-east-5')).toBe('US');
    expect(shadeformCountry('TYO3')).toBe('JP');
    expect(shadeformCountry('LON')).toBe('GB');
    expect(shadeformCountry('ca-east-1')).toBe('CA');
  });
});

describe('salad', () => {
  test('reads the embedded rate card, two tiers per class', async () => {
    const items = saladItems(await fixture('salad-pricing.html'));
    expect(items.length % 2).toBe(0);
    const high = items.find((i) => i.data.offer.id === 'rtx-5090-high');
    const low = items.find((i) => i.data.offer.id === 'rtx-5090-lowest');
    expect(high.data.offer.price.amount).toBeGreaterThan(low.data.offer.price.amount);
    expect(high.data.provider).toBe('salad');
    expect(high.data.offer.compute.gpu.vram_mb).toBe(32 * 1024);
  });
  test('a page without the card yields nothing', () => {
    expect(saladItems('<html>no card</html>')).toEqual([]);
  });
});

describe('akash', () => {
  test('one row per model at the cheapest price', async () => {
    const items = akashItems(JSON.parse(await fixture('akash-gpu-prices.json')));
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) {
      expect(i.data.provider).toBe('akash');
      expect(i.data.offer.price.amount).toBe(i.data.raw.price.min);
      expect(i.tags).toContain('starting-from');
    }
  });
});
