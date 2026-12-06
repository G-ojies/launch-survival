import test from 'node:test';
import assert from 'node:assert/strict';
import { niceTicks, pct } from '../public/js/charts.js';

const labels = (max) => {
  const a = niceTicks(max);
  return a.ticks.map((v) => pct(v, a.decimals));
};

test('niceTicks: round steps, no skipped labels', () => {
  assert.deepEqual(labels(0.05), ['0%', '1%', '2%', '3%', '4%', '5%']);
  assert.deepEqual(labels(0.044), ['0%', '1%', '2%', '3%', '4%', '5%']);
  assert.deepEqual(labels(0.055), ['0%', '2%', '4%', '6%']);
  assert.deepEqual(labels(0.011), ['0.0%', '0.5%', '1.0%', '1.5%']);
  assert.deepEqual(labels(0.3), ['0%', '10%', '20%', '30%']);
  assert.deepEqual(labels(0.95), ['0%', '20%', '40%', '60%', '80%', '100%']);
});

test('niceTicks: max covers the data, ticks evenly spaced, labels unique', () => {
  for (let v = 0.01; v <= 1; v += 0.0037) {
    const a = niceTicks(v);
    assert.ok(a.max >= Math.min(1, v) - 1e-12, `max ${a.max} < ${v}`);
    assert.ok(a.ticks.length >= 2 && a.ticks.length <= 6);
    const ls = a.ticks.map((t) => pct(t, a.decimals));
    assert.equal(new Set(ls).size, ls.length, `duplicate labels for ${v}: ${ls}`);
    a.ticks.forEach((t, i) => assert.ok(Math.abs(t - i * a.step) < 1e-12));
  }
});
