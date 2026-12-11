/**
 * Waiting is free (Timi, 11 Dec 2026): the driver's arrived screen shows the timer only. No deal, no unpaid sheet,
 * and Start sends no canConfirmWaiting, against the new server (nothing agreed) and the old one (a price agreed).
 *
 *   node --test __tests__/waiting-free-driver.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const req = createRequire(import.meta.url);
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-wfree-')), 'out.cjs');
execFileSync('npx', ['esbuild', join(root, 'lib/waiting.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: root, stdio: 'pipe' });
const W = req(outFile);

const AT = Date.parse('2026-12-11T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const rates = [40, 50, 60, 70, 80, 90, 100];
const free = (waitedS) => ({ freeSeconds: 300, ngnPerMinute: 0, now: iso(AT + waitedS * 1000), arrivedAt: iso(AT), stoppedAt: null, minutes: null, feeNgn: null, paid: null,
  deal: { rates, baseFreeSeconds: 300, rateNgn: null, agreedAt: null, offer: null, offersLeft: 0 } });
const agreed = (waitedS) => ({ ...free(waitedS), freeSeconds: 480, ngnPerMinute: 70,
  deal: { rates, baseFreeSeconds: 300, rateNgn: 70, agreedAt: iso(AT + 305_000), offer: null, offersLeft: 3 } });

/** The source with comments (line and JSX) removed: what the screen really renders and wires. */
const live = (f) => readFileSync(join(root, f), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

test('the timer counts down, then up, on the new server (nothing agreed) and the old one (agreed)', () => {
  for (const block of [free, agreed]) {
    const info = W.parseWaiting(block(48), AT + 48_000);
    assert.ok(info, 'the block parses');
    assert.equal(W.minutesSeconds(W.waitingClock(info, AT + 48_000).freeLeftSeconds), block === agreed ? '7:12' : '4:12');
    const after = W.waitingClock(info, AT + 500_000);
    assert.equal(after.free, false);
    assert.equal(W.minutesSeconds(after.waitedSeconds), '8:20');
  }
});

test('a payload with no deal at all still parses and counts', () => {
  const { deal, ...bare } = free(10);
  const info = W.parseWaiting(bare, AT + 10_000);
  assert.ok(info);
  assert.equal(W.waitingClock(info, AT + 400_000).waitedSeconds, 400);
});

test('arrived and group screens: timer kept, no deal, no unpaid sheet, no cancel-link lost', () => {
  const a = live('app/driver/arrived.tsx');
  assert.doesNotMatch(a, /DriverWaitingDeal|WaitingUnpaidSheet|setUnpaid|startAnyway|answerWaiting/);
  assert.match(a, /<TripProgressBar fillColor=\{waitColor\} label=\{waitLabel\}/);
  assert.match(a, /`Waiting \$\{minutesSeconds\(wait\.waitedSeconds\)\}`/);
  assert.match(a, /Rider didn't show — cancel trip/);
  const g = live('app/driver/group-trip.tsx');
  assert.doesNotMatch(g, /DriverWaitingDeal|WaitingUnpaidSheet|setUnpaid|startAnyway|answerWaiting|onAnswerWaiting/);
  assert.match(g, /<TripProgressBar/);
  assert.match(g, /`Waiting \$\{minutesSeconds\(wait\.waitedSeconds\)\}`/);
});

test('session: no WAITING_UNPAID handler, and neither start send carries canConfirmWaiting or startAnyway', () => {
  const s = live('lib/driver-session.tsx');
  assert.doesNotMatch(s, /WAITING_UNPAID|canConfirmWaiting|kind: 'waiting'/);
  assert.doesNotMatch(s.slice(s.indexOf("sendEnvelope('ride:start'")), /startAnyway: true/);
  assert.match(s, /type === 'ride:waiting'/, 'the timer terms still update from ride:waiting');
});
