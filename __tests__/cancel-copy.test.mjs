/**
 * A cancelled trip, as the driver reads it: words, never a code — and no alert
 * at all when the driver cancelled it themselves.
 *
 *   node --test __tests__/cancel-copy.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-cancel-copy-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/cancel-copy.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const { driverCancelNotice, cancelAlertFor } = createRequire(import.meta.url)(outFile);

test('the driver cancelled it themselves: no alert', () => {
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled', cancelledBy: 'driver' }), null);
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled' }), null);
});

test('a code is never shown; a rider\'s own words are', () => {
  const coded = driverCancelNotice({ reason: 'some_new_code', cancelledBy: 'rider' });
  assert.doesNotMatch(coded.body, /_/);
  assert.equal(coded.title, 'The rider cancelled');
  assert.match(driverCancelNotice({ reason: 'rider_no_show', cancelledBy: 'system' }).body, /didn't show up/);
  assert.match(driverCancelNotice({ reason: 'Changed my plans', cancelledBy: 'rider' }).body, /“Changed my plans”/);
});

// Which alert, if any, one ride:cancelled gets, read against the session before it.
const onTrip = { currentRide: { rideId: 'r1', group: null } };
const inGroup = { currentRide: { rideId: 'r1', group: { seats: [{ rideId: 'r1' }, { rideId: 's2' }] } } };
const said = { reason: 'Changed my mind', cancelledBy: 'rider' };

test('cancel alert: the current trip, with and without a reason', () => {
  assert.match(cancelAlertFor(onTrip, { rideId: 'r1', ...said }).body, /They said: “Changed my mind”/);
  const plain = cancelAlertFor(onTrip, { rideId: 'r1', cancelledBy: 'rider' });
  assert.equal(plain.title, 'The rider cancelled');
  assert.doesNotMatch(plain.body, /They said/);
  assert.equal(cancelAlertFor(onTrip, { rideId: 'r1', cancelledBy: 'driver' }), null);
});

test('cancel alert: no rideId is the old behaviour', () => {
  assert.equal(cancelAlertFor(onTrip, said).title, 'The rider cancelled');
  assert.equal(cancelAlertFor({ currentRide: null }, said).title, 'The rider cancelled');
});

test('cancel alert: another ride while on a trip shows nothing, rider words never over a live trip', () => {
  assert.equal(cancelAlertFor(onTrip, { rideId: 'other', ...said }), null);
  assert.equal(cancelAlertFor(inGroup, { rideId: 'other', ...said }), null);
});

test('cancel alert: with no trip on screen the alert shows as before (ride:cancelled has no lighter notice)', () => {
  assert.equal(cancelAlertFor({ currentRide: null }, { rideId: 'queued', ...said }).title, 'The rider cancelled');
  assert.equal(cancelAlertFor({}, { rideId: 'queued', ...said }).title, 'The rider cancelled');
});

test('cancel alert: no trip, a paid pending bid whose booking fell through (ride_closed): the alert shows', () => {
  const session = { currentRide: null, pendingBids: { paid1: { acceptedAt: 'x', riderPaid: true } } };
  assert.equal(cancelAlertFor(session, { rideId: 'paid1', cancelledBy: 'system' }).title, 'Trip cancelled');
  assert.ok(cancelAlertFor(session, { rideId: 'paid1', cancelledBy: 'rider' }));
});

test('cancel alert: the system cancelling the current trip is titled Trip cancelled', () => {
  assert.equal(cancelAlertFor(onTrip, { rideId: 'r1', cancelledBy: 'system' }).title, 'Trip cancelled');
});

test('cancel alert: a seat of the group trip keeps the seat alert', () => {
  assert.match(cancelAlertFor(inGroup, { rideId: 's2', ...said }).body, /They said/);
});
