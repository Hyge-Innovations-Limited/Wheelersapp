/**
 * A driver who owes past the cash limit (Timi, 6 Dec 2026): a bid opens "Top up your wallet to continue" on the
 * screen in front, with no amount; the bid's own screen then shows nothing more.
 *
 *   node --test __tests__/top-up-gate.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-top-up-'));
const bundle = (file) => {
  const out = join(dir, `${file.replace(/\W/g, '_')}.cjs`);
  execFileSync('npx', ['esbuild', join(projectRoot, file), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(out);
};
const { askTopUp, hostTopUp, TopUpNeeded, isTopUpNeeded, TOP_UP_MESSAGE, DRIVER_OWES_CODE } = bundle('lib/top-up-gate.ts');
const { driverOwed } = bundle('lib/cash.ts');
const { reduceDriverSession, defaultDriverSession } = bundle('lib/driver-session-reducer.ts');
const read = (file) => readFileSync(join(projectRoot, file), 'utf8');

test('the words carry no amount, and the code is the server\'s', () => {
  assert.equal(TOP_UP_MESSAGE, 'Top up your wallet to continue');
  assert.doesNotMatch(TOP_UP_MESSAGE, /₦|\d/);
  assert.equal(DRIVER_OWES_CODE, 'DRIVER_OWES');
  assert.doesNotMatch(read('components/TopUpSheet.tsx'), /₦|owedNgn|depositNgn|formatNgn/, 'the sheet shows no amount');
});

test('the popup opens on the screen in front; with no screen able to draw it, the caller is told', () => {
  assert.equal(askTopUp(), false, 'no screen: the session falls back to a plain alert');
  const opened = [];
  const leaveHome = hostTopUp(() => opened.push('home'));
  assert.equal(askTopUp(), true);
  const leaveRequest = hostTopUp(() => opened.push('request'));   // the request opens over the home screen
  assert.equal(askTopUp(), true);
  leaveRequest();                                                 // and closes
  assert.equal(askTopUp(), true);
  leaveHome();
  leaveHome();                                                    // leaving twice is harmless
  assert.equal(askTopUp(), false);
  assert.deepEqual(opened, ['home', 'request', 'home']);
});

test('a bid stopped for the popup is told apart from any other failure, so its screen shows no second message', () => {
  const stopped = new TopUpNeeded();
  assert.equal(isTopUpNeeded(stopped), true);
  assert.equal(stopped.message, TOP_UP_MESSAGE);
  assert.equal(isTopUpNeeded(new Error('Not connected.')), false);
  assert.equal(isTopUpNeeded('Top up your wallet to continue'), false);
  assert.equal(isTopUpNeeded(null), false);
  // Every screen a bid is sent from stays quiet on it.
  for (const file of ['app/driver/incoming-request.tsx', 'app/driver/pending-bid.tsx', 'components/driver-request-feed.tsx']) {
    const src = read(file);
    const sends = (src.match(/await (acceptRide|bidOnSeat)\(/g) ?? []).length;
    const quiet = (src.match(/if \(isTopUpNeeded\(err\)\) return;/g) ?? []).length;
    assert.ok(sends > 0 && quiet === sends, `${file}: ${sends} bids sent, ${quiet} kept quiet`);
  }
});

test('who is stopped: only a driver the server says is past the limit', () => {
  const paused = (overview) => driverOwed(overview)?.paused === true;
  assert.equal(paused({ owedNgn: 1400, driverPaused: true, depositToDriveNgn: 1450 }), true);
  assert.equal(paused({ owedNgn: 900, driverPaused: false }), false, 'owing under the limit still bids');
  assert.equal(paused({ owedNgn: 0, driverPaused: false }), false);
  assert.equal(paused({ balanceNgn: 5000 }), false, 'an older server says nothing: nobody is stopped');
  assert.equal(paused(null), false);
  // Both ways of naming a price go through the gate, before anything is sent.
  const session = read('lib/driver-session.tsx');
  assert.equal((session.match(/if \(owesPastLimitRef\.current\) \{\s+showTopUp\(\);\s+throw new TopUpNeeded\(\);/g) ?? []).length, 2, 'acceptRide and bidOnSeat');
});

test('a bid the server took back (the driver went past the limit) stops waiting on the rider', () => {
  const offer = { rideId: 'r1', riderId: 'u1', pickup: { lat: 6.5, lng: 3.3, address: 'A' }, destination: { lat: 6.6, lng: 3.4, address: 'B' }, stops: [], fareEstimateNgn: 3000, riderOfferNgn: 3000, expiresAt: new Date(Date.now() + 600_000).toISOString() };
  const withBid = { ...defaultDriverSession, status: 'online', pendingBids: { r1: { offer, amountNgn: 3200, sentAt: new Date().toISOString() } } };
  const after = reduceDriverSession(withBid, 'ride:bid_withdrawn', { rideId: 'r1', reason: 'driver_owes' }, Date.now());
  assert.equal(after.pendingBids.r1.outcome, 'withdrawn');
});
