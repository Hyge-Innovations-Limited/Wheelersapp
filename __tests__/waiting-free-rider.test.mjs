/**
 * Waiting is free (Timi, 11 Dec 2026): the rider's trip screen keeps the timer card and shows no deal sheet, no fee,
 * against the new server (nothing agreed) and the old one (a price agreed, or no deal block at all).
 *
 *   node --test __tests__/waiting-free-rider.test.mjs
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-wfree-rider-')), 'out.cjs');
execFileSync('npx', ['esbuild', join(root, 'lib/waiting.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: root, stdio: 'pipe' });
const W = req(outFile);

const AT = Date.parse('2026-12-11T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const rates = [40, 50, 60, 70, 80, 90, 100];
const nothing = (s) => ({ freeSeconds: 300, ngnPerMinute: 0, now: iso(AT + s * 1000), arrivedAt: iso(AT), stoppedAt: null, minutes: null, feeNgn: null, paid: null,
  deal: { rates, baseFreeSeconds: 300, rateNgn: null, agreedAt: null, offer: null, offersLeft: 0 } });
const agreed = (s) => ({ ...nothing(s), freeSeconds: 480, ngnPerMinute: 70, deal: { rates, baseFreeSeconds: 300, rateNgn: 70, agreedAt: iso(AT + 305_000), offer: null, offersLeft: 3 } });
const noDeal = (s) => ({ freeSeconds: 300, ngnPerMinute: 70, now: iso(AT + s * 1000), arrivedAt: iso(AT), stoppedAt: null });

/** The card's own text: "Waiting time m:ss" after the free minutes, "Free waiting m:ss" before. */
const label = (block, s) => {
  const info = W.parseWaiting(block(s), AT + s * 1000);
  assert.ok(info, 'parses, so the card shows');
  const stage = W.waitingStage(info, AT + s * 1000);
  const c = W.waitingClock(info, AT + s * 1000);
  return stage === 'free'
    ? `Free waiting ${W.minutesSeconds(Math.max(0, (info.deal ? info.deal.baseFreeSeconds : info.freeSeconds) - c.waitedSeconds))}`
    : `Waiting time ${W.minutesSeconds(c.waitedSeconds)}`;
};

test('Waiting time m:ss for agreed, nothing-agreed and no-deal payloads', () => {
  for (const block of [nothing, agreed, noDeal]) {
    assert.equal(label(block, 500), 'Waiting time 8:20');
    assert.equal(label(block, 48), 'Free waiting 4:12');
  }
});

const live = (f) => readFileSync(join(root, f), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

test('the card: no gate, no deal sheet, no fee, no note', () => {
  const c = live('components/rider/waiting-card.tsx');
  assert.doesNotMatch(c, /WaitingDealSheet|RButton|naira|ngnPerMinute|feeNgn|chargedMinutes|onAnswer|Then agree|Keep driver waiting|Waiting price/);
  assert.doesNotMatch(c, /return null/, 'the card is never hidden by the old ngnPerMinute/deal gate');
  assert.match(c, /Free waiting<\/RText>/);
  assert.match(c, />Waiting time<\/RText>/);
  assert.match(c, /minutesSeconds\(clock\.waitedSeconds\)/);
  assert.match(c, /deal \? deal\.baseFreeSeconds : waiting\.freeSeconds/, 'the free total is the base free seconds of the deal');
  assert.doesNotMatch(c, /accessibilityLiveRegion/, 'the ticking card is not a live region');
  assert.match(c, /export function WaitingLine/);
});

test('the trip screen: card kept, no sheet, no auto-open, no answer wiring', () => {
  const a = live('app/rider/active-trip.tsx');
  assert.doesNotMatch(a, /WaitingDealSheet|waitingAskKey|sendWaiting|answerWaiting|setWaitSheet|waitSheet|onAnswer/);
  assert.match(a, /<WaitingCard waiting=\{currentRide\.waiting\} \/>/);
  assert.match(a, /<WaitingLine text=\{currentRide\.waitingLine\} \/>/);
  assert.match(a, /\/rider-cancel/, 'the cancel flow is still on the screen');
});
