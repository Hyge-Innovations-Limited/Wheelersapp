/**
 * Did the request reach the driver? (Timi, 2 Jan 2027.) The app reports a request card on screen and a tapped request
 * push, once per ride and kind, only with the app in front.
 *
 *   node --test __tests__/request-seen.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = join(mkdtempSync(join(tmpdir(), 'wheelers-request-seen-')), 'seen.cjs');
execFileSync('npx', ['esbuild', join(root, 'lib/request-seen.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:react-native=${join(root, '__tests__/stubs/react-native-appstate-active.cjs')}`,
  `--alias:@/lib/api=${join(root, '__tests__/stubs/request-seen-api.cjs')}`,
  `--outfile=${out}`], { cwd: root, stdio: 'pipe' });
const seen = createRequire(import.meta.url)(out);
const RIDE = '0b6f7a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const token = async () => 'token';
const flush = () => new Promise((r) => setTimeout(r, 10));

test.beforeEach(() => { globalThis.__apiCalls = []; globalThis.__appState = 'active'; seen.forgetRequestSeen(); });

test('each ride and kind is sent once; a bad id or no token sends nothing', async () => {
  seen.reportShown(token, [RIDE, RIDE]);
  seen.reportRequestSeen(token, RIDE, 'push_opened');
  seen.reportRequestSeen(token, RIDE, 'push_opened');
  seen.reportRequestSeen(token, 'not-a-ride', 'shown');
  await flush();
  assert.deepEqual(globalThis.__apiCalls, [
    { method: 'POST', path: '/drivers/me/request-seen', body: { rideId: RIDE, how: 'shown' } },
    { method: 'POST', path: '/drivers/me/request-seen', body: { rideId: RIDE, how: 'push_opened' } },
  ]);
  seen.forgetRequestSeen();
  globalThis.__apiCalls = [];
  seen.reportRequestSeen(async () => null, RIDE, 'shown');
  await flush();
  assert.equal(globalThis.__apiCalls.length, 0);
});

test('cards count as seen only with the app in front', async () => {
  globalThis.__appState = 'background';
  seen.reportShown(token, [RIDE]);
  await flush();
  assert.equal(globalThis.__apiCalls.length, 0);
});

test('the ride of a request push, in every shape Expo hands over; other pushes: none', () => {
  assert.equal(seen.requestPushRideId({ type: 'ride:request', rideId: RIDE }), RIDE);
  assert.equal(seen.requestPushRideId({ type: 'auto_online', open: 'driver_home', rideId: RIDE }), RIDE);
  assert.equal(seen.requestPushRideId({ dataString: JSON.stringify({ type: 'ride:request', rideId: RIDE }) }), RIDE);
  assert.equal(seen.requestPushRideId({ body: { type: 'ride:request', rideId: RIDE } }), RIDE);
  assert.equal(seen.requestPushRideId({ type: 'auto_online' }), null, 'the Always online invite has no ride');
  assert.equal(seen.requestPushRideId({ type: 'trip:chat', rideId: RIDE }), null);
  assert.equal(seen.requestPushRideId(undefined), null);
});
