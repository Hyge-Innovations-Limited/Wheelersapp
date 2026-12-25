// Rides for later in the driver's normal feed (Timi, 25 Dec 2026), and the rider's push for an offer on one.
//
//   node --test __tests__/scheduled-listing.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-scheduled-listing-'));
const bundle = (entry, name) => {
  const outfile = join(dir, name);
  execFileSync('npx', ['esbuild', join(projectRoot, entry), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outfile}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(outfile);
};
const { mergeListedOffers, reduceDriverSession, hydrateBidRecords, ringDeadlineMs, defaultDriverSession } = bundle('lib/driver-session-reducer.ts', 'reducer.cjs');
const { routePush } = bundle('lib/push-routing.ts', 'push.cjs');

const NOW = Date.parse('2026-12-25T09:00:00.000Z');
const PICKUP = { lat: 6.6018, lng: 3.3515, address: '102 Opebi Rd, Ikeja' };
const DEST = { lat: 6.4969, lng: 3.3556, address: '15 Aiyetoro St, Surulere' };
const online = () => ({ ...defaultDriverSession, status: 'online' });
const listedCard = (rideId, extra = {}) => ({
  rideId,
  riderId: 'rider-1',
  pickup: PICKUP,
  destination: DEST,
  stops: [],
  fareEstimateNgn: 5200,
  riderOfferNgn: 6000,
  pricingVersion: 5,
  expiresAt: new Date(NOW + 3 * 3600_000).toISOString(),
  bidsCloseAt: new Date(NOW + 3 * 3600_000).toISOString(),
  scheduled: true,
  scheduledFor: new Date(NOW + 3 * 3600_000 + 15 * 60_000).toISOString(),
  listed: true,
  ...extra,
});

test('listed rides join the feed quietly: no ring, the screen not taken over, status unchanged', () => {
  const s = mergeListedOffers(online(), [listedCard('later-1')], NOW);
  assert.equal(s.offers.length, 1);
  assert.equal(s.offers[0].listed, true);
  assert.equal(s.offers[0].scheduled, true);
  assert.ok(ringDeadlineMs(s.offers[0]) <= NOW, 'never rings');
  assert.equal(s.currentOffer, null);
  assert.equal(s.status, 'online');
});

test('the same list again changes nothing; a ride no longer listed leaves; a live request is kept', () => {
  let s = reduceDriverSession(online(), 'ride:offer', { ...listedCard('live-1'), scheduled: false, listed: undefined }, NOW);
  s = mergeListedOffers(s, [listedCard('later-1'), listedCard('later-2')], NOW);
  assert.deepEqual(s.offers.map((o) => o.rideId).sort(), ['later-1', 'later-2', 'live-1']);
  assert.equal(mergeListedOffers(s, [listedCard('later-1'), listedCard('later-2')], NOW), s, 'identity-stable');
  s = mergeListedOffers(s, [listedCard('later-2')], NOW);
  assert.deepEqual(s.offers.map((o) => o.rideId).sort(), ['later-2', 'live-1']);
});

test('a live broadcast for a listed ride wins over its list card; a ride already bid on is not listed again', () => {
  let s = mergeListedOffers(online(), [listedCard('later-1')], NOW);
  s = reduceDriverSession(s, 'ride:offer', { ...listedCard('later-1'), listed: undefined }, NOW);
  assert.equal(s.offers.filter((o) => o.rideId === 'later-1').length, 1);
  assert.notEqual(s.offers.find((o) => o.rideId === 'later-1').listed, true, 'the live card');
  s = mergeListedOffers(s, [listedCard('later-1')], NOW);
  assert.notEqual(s.offers.find((o) => o.rideId === 'later-1').listed, true, 'still the live card');
  const bidOn = { ...online(), pendingBids: { 'later-9': { offer: listedCard('later-9'), amountNgn: 6500, sentAt: new Date(NOW).toISOString() } } };
  assert.equal(mergeListedOffers(bidOn, [listedCard('later-9')], NOW).offers.length, 0);
});

test('a bid on a ride for later comes back after hours, open until go-live; a ride for now: 30 min as before', () => {
  const pickup = new Date(NOW + 5 * 3600_000).toISOString();
  const rec = (rideId, ride) => ({
    rideId,
    amountNgn: 7000,
    status: 'PENDING',
    createdAt: new Date(NOW - 3 * 3600_000).toISOString(),
    resolvedAt: null,
    ride: { pickupAddress: PICKUP.address, destAddress: DEST.address, riderOfferNgn: 6000, agreedFareNgn: null, fareEstimateNgn: 5200, ...ride },
  });
  const s = hydrateBidRecords(online(), [rec('later', { scheduledFor: pickup }), rec('now', {})], NOW);
  const bid = s.pendingBids.later;
  assert.ok(bid, 'kept');
  assert.equal(bid.offer.scheduled, true);
  assert.equal(bid.offer.bidsCloseAt, new Date(Date.parse(pickup) - 15 * 60_000).toISOString());
  assert.equal(s.pendingBids.now, undefined, 'three hours old, for now: gone');
});

test("rider: a tapped offer on a ride for later opens that ride's Scheduled screen", () => {
  const went = [];
  const deps = { isDriverApp: false, navigate: (href) => went.push(href), requestOpenTripChat: () => false, requestCurrentCall: () => {}, liveCallSupported: false, focusDriverOffer: () => {} };
  routePush({ type: 'ride:scheduled_offer', rideId: 'r-9' }, deps);
  assert.deepEqual(went, ['/scheduled-ride?rideId=r-9']);
});
