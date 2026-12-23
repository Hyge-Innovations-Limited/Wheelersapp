/**
 * Scheduled rides like normal rides (23 Dec 2026): the driver's card says "Scheduled ride · 9:30 AM", a booked
 * ride's pushes open where it waits (or the trip once live), and the search screen hears "booked".
 *
 *   node --test __tests__/scheduled-booked.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-scheduled-booked-'));
function load(file) {
  const out = join(dir, file.replace(/\W/g, '_') + '.cjs');
  execFileSync('npx', ['esbuild', join(projectRoot, file), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(out);
}
const { scheduledLabel, scheduledWhen } = load('lib/scheduled-label.ts');
const { routePush } = load('lib/push-routing.ts');
const { noteRideBooked, onRideBooked } = load('lib/ride-booked.ts');

// 23 Dec 2026, 07:00 UTC = 8:00 AM in Lagos.
const now = new Date('2026-12-23T07:00:00Z');

test('label: today, tomorrow, later, and none for a ride for now', () => {
  assert.equal(scheduledLabel({ scheduled: true, scheduledFor: '2026-12-23T08:30:00Z' }, now), 'Scheduled ride · 9:30 AM');
  assert.equal(scheduledLabel({ scheduled: true, scheduledFor: '2026-12-24T13:05:00Z' }, now), 'Scheduled ride · Tomorrow, 2:05 PM');
  assert.equal(scheduledLabel({ scheduled: true, scheduledFor: '2026-12-27T11:00:00Z' }, now), 'Scheduled ride · Sun 27 Dec, 12:00 PM');
  assert.equal(scheduledLabel({ scheduled: true }, now), 'Scheduled ride');
  assert.equal(scheduledLabel({ scheduled: false, scheduledFor: '2026-12-23T08:30:00Z' }, now), null);
  assert.equal(scheduledLabel({}, now), null);
  assert.equal(scheduledWhen('nonsense', now), null);
});

test('label: Lagos midnight edge (23:30 UTC is already the next day in Lagos)', () => {
  assert.equal(scheduledWhen('2026-12-23T23:30:00Z', now), 'Tomorrow, 12:30 AM');
});

function run(data, isDriverApp) {
  const nav = [];
  routePush(data, {
    isDriverApp,
    navigate: (h) => nav.push(h),
    requestOpenTripChat: () => false,
    requestCurrentCall: () => {},
    liveCallSupported: true,
    focusDriverOffer: () => {},
  });
  return nav;
}

test('booked pushes: driver Home / rider Upcoming; live reminder opens the trip', () => {
  assert.deepEqual(run({ type: 'ride:booked', rideId: 'r1' }, true), ['/driver/(tabs)/home']);
  assert.deepEqual(run({ type: 'ride:booked', rideId: 'r1' }, false), ['/rider/history?tab=scheduled']);
  assert.deepEqual(run({ type: 'ride:scheduled_reminder', rideId: 'r1', live: 'false' }, true), ['/driver/(tabs)/home']);
  assert.deepEqual(run({ type: 'ride:scheduled_reminder', rideId: 'r1', live: 'true' }, true), ['/driver/(tabs)/active']);
  assert.deepEqual(run({ type: 'ride:scheduled_reminder', rideId: 'r1', live: 'true' }, false), ['/rider/active-trip']);
  assert.deepEqual(run({ type: 'ride:booked_cancelled', rideId: 'r1' }, true), ['/driver/(tabs)/home']);
});

test('a scheduled ride:request push still opens Active (unchanged)', () => {
  assert.deepEqual(run({ type: 'ride:request', rideId: 'r1', scheduled: 'true' }, true), ['/driver/(tabs)/active']);
});

test('ride booked reaches the search screen once per listener, and stops after unsubscribe', () => {
  const seen = [];
  const off = onRideBooked((b) => seen.push(b));
  noteRideBooked({ rideId: 'r1', scheduledFor: '2026-12-23T08:30:00Z', driverName: 'Tunde' });
  noteRideBooked({ notARide: true });
  off();
  noteRideBooked({ rideId: 'r2' });
  assert.deepEqual(seen, [{ rideId: 'r1', scheduledFor: '2026-12-23T08:30:00Z', driverName: 'Tunde' }]);
});
