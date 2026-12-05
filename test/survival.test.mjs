import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY,
  isAlive,
  statusAtAge,
  latestStatus,
  backfillAlive,
  wilson,
  observedCurve,
  cohortRows,
  headline,
  weeklyNote,
  pct,
} from '../lib/survival.js';
import { launchpadFromAccounts, agrees, PROGRAMS, LETSBONK_PLATFORM_CONFIG } from '../lib/launchpads.js';

const th = { reserve: 5000, trades: 10 };
const T0 = 1_764_000_000; // fixed launch time used in the fixtures

test('isAlive needs both reserve and trades', () => {
  assert.equal(isAlive([6000, 12, 0], th), true);
  assert.equal(isAlive([6000, 9, 0], th), false);
  assert.equal(isAlive([4999, 100, 1], th), false);
  assert.equal(isAlive(null, th), false); // no pool data = dead
});

test('statusAtAge picks the snapshot inside [N, N+1) days', () => {
  const tok = { m: 'A', lp: 'pump-fun', t: T0 };
  const snaps = [
    { at: T0 + 0.5 * DAY, obs: { A: [9000, 50, 0] } },
    { at: T0 + 1.2 * DAY, obs: { A: [100, 0, 0] } },
    { at: T0 + 7.9 * DAY, obs: { A: [9000, 50, 1] } },
  ];
  assert.equal(statusAtAge(tok, snaps, 0, th), true);
  assert.equal(statusAtAge(tok, snaps, 1, th), false);
  assert.equal(statusAtAge(tok, snaps, 7, th), true);
  assert.equal(statusAtAge(tok, snaps, 30, th), undefined); // not observed yet
  assert.equal(statusAtAge(tok, snaps, 2, th), undefined);
});

test('a token missing from a snapshot is not counted as dead', () => {
  const tok = { m: 'A', lp: 'pump-fun', t: T0 };
  const snaps = [{ at: T0 + 1.5 * DAY, obs: { B: [9000, 50, 0] } }];
  assert.equal(statusAtAge(tok, snaps, 1, th), undefined);
  assert.equal(latestStatus(tok, snaps, th), undefined);
});

test('migration keeps the same token: token-level reserve decides', () => {
  // graduated flag set, reserve now in the AMM pool, still counted alive
  const tok = { m: 'G', lp: 'pump-fun', t: T0 };
  const snaps = [{ at: T0 + 7.2 * DAY, obs: { G: [40000, 300, 1] } }];
  assert.equal(statusAtAge(tok, snaps, 7, th), true);
});

test('backfillAlive uses the volume threshold and skips open windows', () => {
  const bf = { A: { d1: 1500, d7: 20, d30: null } };
  const tok = { m: 'A', t: T0 };
  assert.equal(backfillAlive(tok, bf, 1), true);
  assert.equal(backfillAlive(tok, bf, 7), false);
  assert.equal(backfillAlive(tok, bf, 30), undefined);
  assert.equal(backfillAlive({ m: 'Z', t: T0 }, bf, 1), undefined);
});

test('wilson interval is sane', () => {
  const [lo, hi] = wilson(5, 100);
  assert.ok(lo > 0.015 && lo < 0.03, `lo ${lo}`);
  assert.ok(hi > 0.1 && hi < 0.12, `hi ${hi}`);
  assert.deepEqual(wilson(0, 0), [0, 0]);
  const [lo0] = wilson(0, 50);
  assert.equal(lo0, 0);
});

function fixture() {
  // 10 pump tokens launched on day 0, 4 alive at day 7; 10 bonk tokens, 1 alive.
  const tokens = [];
  const obs1 = {};
  const obs7 = {};
  for (let i = 0; i < 10; i++) {
    tokens.push({ m: `P${i}`, lp: 'pump-fun', t: T0 + i * 60 });
    tokens.push({ m: `B${i}`, lp: 'letsbonk-fun', t: T0 + i * 60 });
    obs1[`P${i}`] = i < 6 ? [8000, 40, 0] : [1200, 0, 0];
    obs1[`B${i}`] = i < 3 ? [8000, 40, 0] : null;
    obs7[`P${i}`] = i < 4 ? [8000, 40, i < 2 ? 1 : 0] : [1200, 0, 0];
    obs7[`B${i}`] = i < 1 ? [8000, 40, 0] : null;
  }
  const snapshots = [
    { at: T0 + 1.1 * DAY, obs: obs1 },
    { at: T0 + 7.1 * DAY, obs: obs7 },
  ];
  return { tokens, snapshots };
}

test('observedCurve counts per age', () => {
  const { tokens, snapshots } = fixture();
  const pump = tokens.filter((t) => t.lp === 'pump-fun');
  const c = observedCurve(pump, snapshots, th, 8);
  assert.equal(c[1].n, 10);
  assert.equal(c[1].k, 6);
  assert.equal(c[7].k, 4);
  assert.equal(c[3].n, 0);
});

test('cohortRows and headline agree with hand counts', () => {
  const { tokens, snapshots } = fixture();
  const rows = cohortRows(tokens, snapshots, {}, th);
  assert.equal(rows.length, 2);
  const pump = rows.find((r) => r.lp === 'pump-fun');
  assert.equal(pump.n, 10);
  assert.equal(pump.observed[7].k, 4);
  assert.equal(pump.observed[7].n, 10);
  assert.equal(pump.observed[30].n, 0);
  assert.equal(pump.now.k, 4);
  assert.equal(pump.graduated, 2);
  const heads = headline(tokens, snapshots, {}, th);
  assert.equal(heads['letsbonk-fun'].observed[1].k, 3);
  assert.equal(heads['letsbonk-fun'].observed[7].p, 0.1);
  assert.equal(heads['pump-fun'].survivorsGraduated7.k, 2);
  assert.equal(heads['pump-fun'].survivorsGraduated7.n, 4);
});

test('weeklyNote is built only from the numbers', () => {
  const { tokens, snapshots } = fixture();
  const heads = headline(tokens, snapshots, {}, th);
  const note = weeklyNote(heads, { 'pump-fun': 'pump.fun', 'letsbonk-fun': 'LetsBonk' }, { minN: 5 });
  assert.match(note[0], /pump\.fun had the best 7-day survival: 4 of 10/);
  assert.match(note[1], /LetsBonk was lowest at 10\.0% \(1 of 10\)/);
  assert.match(note[1], /4\.0x/);
  assert.match(note.join(' '), /250 in every 1,000|in every 1,000/);
  const few = weeklyNote(heads, {}, { minN: 50 });
  assert.match(few[0], /Not enough 7-day observations/);
});

test('pct formats small values', () => {
  assert.equal(pct(0.0004), '<0.1%');
  assert.equal(pct(0.1234), '12.3%');
  assert.equal(pct(null), 'n/a');
});

test('launchpad detection from creation tx accounts', () => {
  assert.equal(launchpadFromAccounts(['x', PROGRAMS.pump]).family, 'pump.fun');
  const bonk = launchpadFromAccounts([PROGRAMS.launchlab, LETSBONK_PLATFORM_CONFIG]);
  assert.equal(bonk.letsbonk, true);
  assert.equal(agrees('letsbonk-fun', bonk), true);
  assert.equal(agrees('raydium-launchlab', bonk), false);
  assert.equal(agrees('raydium-launchlab', launchpadFromAccounts([PROGRAMS.launchlab])), true);
  assert.equal(agrees('bags-fm', launchpadFromAccounts([PROGRAMS.dbc])), true);
  assert.equal(launchpadFromAccounts(['nothing']), null);
});

test('binnedCurve counts each token once per bin', async () => {
  const { binnedCurve } = await import('../lib/survival.js');
  const tok = { m: 'A', lp: 'pump-fun', t: T0 };
  const snaps = [
    { at: T0 + 3.2 * DAY, obs: { A: [9000, 50, 0] } },
    { at: T0 + 4.2 * DAY, obs: { A: [10, 0, 0] } },
  ];
  const c = binnedCurve([tok], snaps, th, [[3, 5], [5, 7]]);
  assert.equal(c[0].n, 1);
  assert.equal(c[0].k, 1); // first snapshot in the bin wins
  assert.equal(c[1].n, 0);
});

test('late-found megafilter tokens are excluded, chain tokens never are', async () => {
  const { isLate, LATE_DAYS } = await import('../lib/summary.js');
  const t = 1_764_000_000;
  assert.equal(isLate({ src: 'megafilter', t, f: t + (LATE_DAYS - 1) * DAY }), false);
  assert.equal(isLate({ src: 'megafilter', t, f: t + (LATE_DAYS + 1) * DAY }), true);
  assert.equal(isLate({ src: 'chain', t, f: t + 30 * DAY }), false);
});
