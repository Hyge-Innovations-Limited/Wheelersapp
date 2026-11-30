/**
 * Bid again on a search that ended (30 Nov 2026): the Ended side's rules, the late flag on the bid, and the rider's card.
 *
 *   node --test __tests__/late-bids.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-late-bids-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export * as late from '${root}/lib/late-bids'; export * as reducer from '${root}/lib/driver-session-reducer'; export * as push from '${root}/lib/push-routing';`);
execFileSync('npx', ['esbuild', entry, '--bundle', '--platform=node', '--format=cjs', `--alias:@=${root}`, `--outfile=${dir}/bundle.cjs`], { cwd: root, stdio: 'pipe' });
const { late, reducer, push } = createRequire(import.meta.url)(`${dir}/bundle.cjs`);
const src = (f) => readFileSync(join(root, f), 'utf8');

const item = (over = {}) => ({
  rideId: 'r1', state: 'open', pickupArea: 'Yaba', destArea: 'Lekki Phase 1', riderOfferNgn: 4200, yourBidNgn: 5000, sent: false, endedAt: '2026-11-30T12:00:00.000Z', distanceKm: 1.4,
  offer: { riderId: 'u1', pickup: { lat: 6.5, lng: 3.37, address: 'Yaba' }, destination: { lat: 6.44, lng: 3.47, address: 'Lekki Phase 1' }, fareEstimateNgn: 4200, plannedDistanceKm: 18.2, plannedDurationSeconds: 2400, pricingVersion: 4, tripDetails: { passengers: 1, luggage: false, pet: false } },
  ...over,
});

test('read safely: an older server, junk, and a half item', () => {
  assert.deepEqual(late.parseEnded(undefined), { enabled: false, items: [] });
  assert.deepEqual(late.parseEnded({ enabled: true, items: [null, 4, { rideId: 'x', state: 'odd' }] }), { enabled: true, items: [] });
  const [r] = late.parseEnded({ enabled: true, items: [{ rideId: 'x', state: 'open', offer: { riderId: 'u' } }] }).items;
  assert.equal(r.offer, null);
  assert.equal(late.bidAgainButton(r, { onTrip: false, online: true }), null, 'nothing to bid with: no button');
  assert.deepEqual(late.parseEnded({ enabled: true, items: [item()] }).items[0], item());
  assert.equal(late.parseLate({}), null);
  assert.equal(late.parseLate({ late: { rideId: 'r', offers: [] } }), null);
});

test('one button, and why not now', () => {
  const ok = { onTrip: false, online: true };
  assert.deepEqual(late.bidAgainButton(item(), ok), { title: 'Bid again', disabled: false });
  assert.deepEqual(late.bidAgainButton(item({ yourBidNgn: null }), ok), { title: 'Bid', disabled: false });
  assert.deepEqual(late.bidAgainButton(item({ sent: true }), ok), { title: 'Change bid', disabled: false });
  assert.equal(late.bidAgainButton(item(), { onTrip: true, online: true }).title, 'Finish your trip first');
  assert.equal(late.bidAgainButton(item(), { onTrip: false, online: false }).title, 'Go online to bid');
  for (const state of ['taken', 'cancelled']) assert.equal(late.bidAgainButton(item({ state }), ok), null);
});

test('no clock: a request from last week is still open; the words say how long ago', () => {
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  assert.equal(late.bidAgainButton(item(), { onTrip: false, online: true }).disabled, false);
  assert.equal(late.endedAgo('2026-11-30T12:00:00.000Z', now), '7 days ago');
  assert.equal(late.endedAgo('2026-12-07T11:58:00.000Z', now), '2 min ago');
  assert.equal(late.endedAgo(null, now), '');
  assert.equal(late.endedPrices(item()), 'Rider ₦4,200 · You ₦5,000');
});

test('the Ended side: what can be bid on first; nothing that is on Live or put away', () => {
  const list = [item({ rideId: 'gone', state: 'taken', offer: null, endedAt: '2026-11-30T13:00:00.000Z' }), item({ rideId: 'a' }), item({ rideId: 'b', endedAt: '2026-11-30T12:30:00.000Z' }), item({ rideId: 'live' }), item({ rideId: 'x' })];
  assert.deepEqual(late.endedInOrder(list, new Set(['live']), new Set(['x'])).map((r) => r.rideId), ['b', 'a', 'gone']);
});

test('the bid: a late request says so, with areas and no clock; a taken one opens nothing', () => {
  const offer = late.lateRequest(item(), 1000);
  assert.equal(offer.late, true);
  assert.equal(offer.pickup.address, 'Yaba');
  assert.equal(offer.yourLastBidNgn, 5000);
  assert.equal(Date.parse(offer.expiresAt), 1000);
  assert.equal(late.lateRequest(item({ state: 'taken' }), 1000), null);
  assert.match(src('lib/driver-session.tsx'), /\.\.\.\(offer\.late \? \{ late: true \} : \{\}\)/);
});

test('a late bid waits on Live: the sweep, a reconnect and a re-sent request keep it; the ordinary rules are unchanged', () => {
  const { recordBid, pruneExpiredBids, hydrateBidRecords, defaultDriverSession, reduceDriverSession } = reducer;
  const now = Date.now();
  const s = recordBid(defaultDriverSession, late.lateRequest(item(), now), 4500);
  assert.equal(pruneExpiredBids(s, now + 20 * 60_000).pendingBids.r1.outcome, undefined, 'not ended by a clock it does not have');
  const rec = (over) => [{ rideId: 'r1', riderId: 'u1', status: 'PENDING', amountNgn: 4500, createdAt: new Date(now).toISOString(), resolvedAt: null, ride: { status: 'CANCELLED', pickupAddress: 'a', destAddress: 'b', riderOfferNgn: 4200, agreedFareNgn: null, fareEstimateNgn: 4200 }, ...over }];
  assert.ok(hydrateBidRecords(s, rec(), now).pendingBids.r1, 'a reconnect keeps it');
  assert.equal(hydrateBidRecords(s, rec({ status: 'CANCELLED' }), now).pendingBids.r1, undefined, 'the rider closed it');
  const plain = { ...s, pendingBids: { r1: { ...s.pendingBids.r1, offer: { ...s.pendingBids.r1.offer, late: undefined } } } };
  assert.equal(hydrateBidRecords(plain, rec(), now).pendingBids.r1, undefined, 'an ordinary bid on a cancelled search goes, as before');
  {
    const back = reduceDriverSession(s, 'ride:offer', { rideId: 'r1', riderId: 'u1', pickup: { lat: 1, lng: 1, address: '31 Herbert Macaulay Way' }, destination: { lat: 1, lng: 1, address: 'd' }, stops: [], fareEstimateNgn: 4200, riderOfferNgn: 4200, expiresAt: new Date(now + 60_000).toISOString() }, now);
    assert.equal(back.pendingBids.r1.offer.late, undefined, 'the search runs again: an ordinary bid from here');
    assert.equal(back.offers.length, 0);
  }
});

test('a late request open on screen is not in the queue and survives the sweep', () => {
  const now = Date.now();
  const s = { ...reducer.defaultDriverSession, currentOffer: late.lateRequest(item(), now), offers: [], missedOffers: [{ offer: late.lateRequest(item({ rideId: 'old' }), 0), missedAt: 0, reason: 'expired' }] };
  const next = reducer.pruneExpiredBids(s, now);
  assert.equal(next.missedOffers.length, 0, 'the sweep ran');
  assert.equal(next.currentOffer.rideId, 'r1');
  assert.match(src('app/driver/incoming-request.tsx'), /if \(lateRef\.current\) closeOffer\(\)/);
});

test('a late bid the server does not have comes off Live; one just sent, accepted or being paid for stays', () => {
  const now = Date.now();
  const bid = (over = {}) => ({ offer: { late: true }, sentAt: new Date(now - 30_000).toISOString(), ...over });
  const gone = (i, b) => late.refusedLateBids([item(i)], { r1: b }, now).length === 1;
  assert.ok(gone({ state: 'taken' }, bid()));
  assert.ok(gone({ state: 'open', sent: false }, bid()));
  assert.ok(!gone({ state: 'open', sent: true }, bid()));
  assert.ok(!gone({ state: 'taken' }, bid({ sentAt: new Date(now).toISOString() })));
  assert.ok(!gone({ state: 'taken' }, bid({ acceptedAt: 'x' })));
  assert.ok(!gone({ state: 'taken' }, bid({ payingAt: 'x' })));
  assert.ok(!gone({ state: 'taken' }, bid({ offer: {} })));
});

test('off, or an older server: no toggle, and the feed is as it was', () => {
  const active = src('app/driver/(tabs)/active.tsx');
  assert.match(active, /\{ended\.enabled \? \(\s*<View style=\{styles\.sides\}>/);
  assert.match(active, /onEnded=\{ended\.all\}/);
  assert.match(src('components/driver-request-feed.tsx'), /bid\.outcome && onEnded\.has\(bid\.offer\.rideId\)/);
  assert.match(src('lib/late-bids-api.ts'), /error\.status === 404\) return \{ enabled: false, items: \[\] \}/);
  assert.match(src('lib/late-bids-api.ts'), /error\.status === 404\) return null/);
});

test('the rider: the card on Home and where the search ended; the push opens Home; the driver app ignores it', () => {
  assert.match(src('app/rider/index.tsx'), /useLateOffer\(!liveRide\)/);
  assert.match(src('app/matching.tsx'), /useLateOffer\(timedOut\)/);
  const card = src('components/rider/late-offer-card.tsx');
  assert.match(card, /I don't need a ride/);
  assert.doesNotMatch(card, /Seen|Away\b/);
  const to = [];
  const deps = (isDriverApp) => ({ isDriverApp, navigate: (h) => to.push(h), requestOpenTripChat: () => true, requestCurrentCall() {}, liveCallSupported: false, focusDriverOffer() {} });
  push.routePush({ type: 'ride:late_offer', rideId: 'r1' }, deps(false));
  push.routePush({ type: 'ride:late_offer', rideId: 'r1' }, deps(true));
  push.routePush({ type: 'ride:late_reopened', rideId: 'r1' }, deps(true));
  assert.deepEqual(to, ['/rider', '/driver/(tabs)/active']);
  let heard = 0;
  const off = late.onLateOffer(() => { heard += 1; });
  late.lateOfferArrived(); off(); late.lateOfferArrived();
  assert.equal(heard, 1);
});
