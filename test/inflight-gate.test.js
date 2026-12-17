import { expect, test } from 'bun:test';
import { createInflightGate } from '../apps/web/src/lib/inflight-gate.js';

test('a caller gets at most `max` slots, and a release frees one', () => {
  const gate = createInflightGate(2);
  const a = gate.enter('key:1');
  const b = gate.enter('key:1');
  expect(typeof a).toBe('function');
  expect(typeof b).toBe('function');
  expect(gate.enter('key:1')).toBeNull();
  expect(gate.count('key:1')).toBe(2);
  a();
  expect(gate.count('key:1')).toBe(1);
  expect(typeof gate.enter('key:1')).toBe('function');
});

test('callers do not share slots', () => {
  const gate = createInflightGate(1);
  expect(typeof gate.enter('key:1')).toBe('function');
  expect(typeof gate.enter('ip:10.0.0.1')).toBe('function');
  expect(gate.enter('key:1')).toBeNull();
});

test('releasing twice frees one slot, and an idle caller is forgotten', () => {
  const gate = createInflightGate(2);
  const a = gate.enter('k');
  const b = gate.enter('k');
  a();
  a();
  expect(gate.count('k')).toBe(1);
  b();
  expect(gate.count('k')).toBe(0);
});

test('a cap of 0 means no cap', () => {
  const gate = createInflightGate(0);
  for (let i = 0; i < 50; i++) expect(typeof gate.enter('k')).toBe('function');
});
