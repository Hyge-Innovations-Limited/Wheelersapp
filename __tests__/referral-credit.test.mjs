/**
 * Referral credit in words (14 Dec 2026): the ride credit line and its end
 * dates, Home's "ends in 3 days", what an invitation earned, the pay sheet's
 * three lines, and the monthly limit sentence.
 *
 *   node --test __tests__/referral-credit.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-credit-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/referral-credit.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:@=${projectRoot}`, `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const require = createRequire(import.meta.url);
const credit = require(outFile);

const now = new Date('2026-12-14T10:00:00Z');
const day = 86_400_000;
const ends = (days) => new Date(now.getTime() + days * day).toISOString();

test('the ride credit line names the soonest part and when it ends', () => {
  const line = credit.rideCreditLine(1000, [{ remainingNgn: 500, endsAt: ends(10) }, { remainingNgn: 500, endsAt: ends(30) }]);
  assert.match(line, /^₦1,000 ride credit · ₦500 ends \d{1,2} \w{3}/);
  assert.equal(credit.rideCreditLine(0, []), null);
  assert.equal(credit.rideCreditLine(undefined, undefined), null);
});

test('Home says so only within 3 days of the soonest end', () => {
  assert.equal(credit.rideCreditEndingSoon([{ remainingNgn: 500, endsAt: ends(4) }], now), null);
  assert.deepEqual(credit.rideCreditEndingSoon([{ remainingNgn: 500, endsAt: ends(2.5) }], now), { amountNgn: 500, days: 2 });
  assert.equal(credit.rideCreditEndingSoon([{ remainingNgn: 500, endsAt: ends(-1) }], now), null);
  assert.equal(credit.endingSoonText({ amountNgn: 500, days: 3 }), '₦500 ride credit ends in 3 days');
  assert.equal(credit.endingSoonText({ amountNgn: 500, days: 1 }), '₦500 ride credit ends tomorrow');
  assert.equal(credit.endingSoonText({ amountNgn: 500, days: 0 }), '₦500 ride credit ends today');
});

test('what an invitation earned', () => {
  assert.equal(credit.rewardEarnedText({ kind: 'RIDE_CREDIT', amountNgn: 500, status: 'PAID' }), '+₦500');
  assert.equal(credit.rewardEarnedText({ kind: 'DRIVER_CASH', amountNgn: 500, status: 'PAID' }), '₦500 cash');
  assert.equal(credit.rewardEarnedText({ kind: 'FEE_CREDIT', amountNgn: 500, status: 'PAID' }), '₦500 fee credit');
  assert.equal(credit.rewardEarnedText({ kind: 'OVER_LIMIT', amountNgn: 0, status: 'PAID' }), 'Over the limit');
  assert.equal(credit.rewardEarnedText({ kind: 'NONE', amountNgn: 0, status: 'PAID' }), null);
  assert.equal(credit.rewardEarnedText({ kind: 'DRIVER_CASH', amountNgn: 500, status: 'REVERSED' }), null);
  assert.equal(credit.rewardEarnedText(null), null);
});

test('the pay sheet: credit never more than the fare', () => {
  assert.deepEqual(credit.payWithCredit(2800, 1000), { creditNgn: 1000, walletNgn: 1800 });
  assert.deepEqual(credit.payWithCredit(400, 1000), { creditNgn: 400, walletNgn: 0 });
  assert.equal(credit.payWithCredit(2800, 0), null);
  assert.equal(credit.payWithCredit(2800, undefined), null);
});

test('the monthly limit names the next month, Lagos time', () => {
  assert.equal(credit.monthLimitText(25, new Date('2026-12-14T10:00:00Z')), "You've reached 25 this month. New ones count from 1 January.");
  // 23:30 UTC on 30 Nov is 00:30 on 1 Dec in Lagos: December's count, January next.
  assert.equal(credit.monthLimitText(25, new Date('2026-11-30T23:30:00Z')), "You've reached 25 this month. New ones count from 1 January.");
});

test('history lines', () => {
  assert.equal(credit.creditEventTitle({ kind: 'RIDE_CREDIT', event: 'added', friend: 'Chidi' }), 'Ride credit · Chidi');
  assert.equal(credit.creditEventTitle({ kind: 'RIDE_CREDIT', event: 'ended', friend: null }), 'Ride credit ended');
  assert.equal(credit.creditEventTitle({ kind: 'FEE_CREDIT', event: 'used', friend: null }), 'Fee credit used');
});
