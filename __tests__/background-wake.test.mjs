/**
 * Always online, Phase 2 (plan 2027-01-01, steps 9-10): the background wake. Native modules are fakes that the
 * test drives through globalThis.__wake; the file under test is the real lib/background-wake.ts.
 *
 *   node --test __tests__/background-wake.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-background-wake-'));
const fake = (name, body) => {
  const file = join(dir, `${name}.cjs`);
  writeFileSync(file, body);
  return file;
};
const w = () => 'globalThis.__wake';
const fakes = {
  expo: fake('expo', `exports.requireOptionalNativeModule = (name) => (name === 'ExpoBattery' && ${w()}.battery ? {} : name === 'WheelersRideOverlay' ? (${w()}.overlay ?? null) : null);`),
  location: fake('location', `
    exports.GeofencingEventType = { Enter: 1, Exit: 2 };
    exports.Accuracy = { Balanced: 3 };
    exports.getLastKnownPositionAsync = async () => ${w()}.fix;
    exports.getCurrentPositionAsync = async () => ${w()}.fix;
    exports.getBackgroundPermissionsAsync = async () => ({ granted: ${w()}.always });
    exports.hasStartedLocationUpdatesAsync = async () => ${w()}.heartbeat;
    exports.startGeofencingAsync = async (task, regions) => { ${w()}.geofence = { task, regions }; };
    exports.hasStartedGeofencingAsync = async () => ${w()}.geofence != null;
    exports.stopGeofencingAsync = async () => { ${w()}.geofence = null; };`),
  notifications: fake('notifications', `exports.registerTaskAsync = async (name) => { ${w()}.registered.push(name); };`),
  taskManager: fake('task-manager', `exports.defineTask = (name, run) => { ${w()}.tasks[name] = run; };`),
  reactNative: fake('react-native', `
    exports.AppState = { get currentState() { return ${w()}.appState; } };
    exports.Platform = { get OS() { return ${w()}.os; } };`),
  api: fake('api', `exports.apiRequest = async (method, path, options) => { ${w()}.calls.push({ method, path, body: options.body, token: options.accessToken }); return ${w()}.answer(method, path); };`),
  liveness: fake('liveness', `
    exports.DRIVER_LOCATION_TASK = 'wheelers-driver-location';
    exports.startDriverLivenessUpdates = async (token) => { ${w()}.heartbeatStarted = token; };`),
};

const bundle = (name) => {
  const out = join(dir, `${name}.cjs`.replace('.cjs', '-out.cjs'));
  execFileSync('npx', [
    'esbuild', join(projectRoot, 'lib/background-wake.ts'), '--bundle', '--platform=node', '--format=cjs',
    `--alias:expo=${fakes.expo}`, `--alias:expo-location=${fakes.location}`, `--alias:expo-notifications=${fakes.notifications}`,
    `--alias:expo-task-manager=${fakes.taskManager}`, `--alias:react-native=${fakes.reactNative}`,
    `--alias:@/lib/api=${fakes.api}`, `--alias:@/lib/background-location=${fakes.liveness}`,
    `--alias:@react-native-async-storage/async-storage=${join(projectRoot, '__tests__/stubs/async-storage.cjs')}`,
    `--outfile=${out}`,
  ], { cwd: projectRoot, stdio: 'pipe' });
  return out;
};
const phase2Out = bundle('phase2');
const oldOut = bundle('old');

const storage = () => (globalThis.__WHEELERS_TEST_ASYNC_STORAGE__ ??= new Map());
const TOKEN_KEY = 'wheelers.driver.wake.token';
const serverState = (over = {}) => ({ mode: 'on', enabled: true, offByDriverAt: null, pausedUntil: null, previouslyOnline: true, wakeNow: true, ...over });

function reset(over = {}) {
  storage().clear();
  globalThis.__wake = {
    battery: true, appState: 'background', os: 'android', fix: { coords: { latitude: 6.5, longitude: 3.35 } },
    always: true, heartbeat: false, geofence: null, registered: [], tasks: {}, calls: [], heartbeatStarted: null,
    state: serverState(),
    answer(method, path) { return method === 'GET' && path === '/drivers/me/auto-online' ? this.state : { accepted: true }; },
    ...over,
  };
}

function load(out) {
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve(out)];
  return require(out);
}

const androidWake = { notification: null, data: { dataString: JSON.stringify({ type: 'auto_online' }) } };

test('a build before Phase 2: nothing defined or registered, not background capable, arming does nothing', async () => {
  reset({ battery: false });
  const wake = load(oldOut);
  assert.equal(wake.phase2Build(), false);
  assert.deepEqual(Object.keys(globalThis.__wake.tasks), []);
  assert.deepEqual(globalThis.__wake.registered, []);
  assert.equal(await wake.wakeCapable(), false);
  await wake.armWake('tok');
  assert.equal(storage().has(TOKEN_KEY), false);
});

test('Phase 2: both tasks defined, the push task registered, background capable', async () => {
  reset();
  const wake = load(phase2Out);
  assert.deepEqual(Object.keys(globalThis.__wake.tasks).sort(), [wake.WAKE_GEOFENCE_TASK, wake.WAKE_PUSH_TASK].sort());
  assert.deepEqual(globalThis.__wake.registered, [wake.WAKE_PUSH_TASK]);
  assert.equal(await wake.wakeCapable(), true);
});

test('a silent push goes online with source auto, starts the heartbeat, remembers online', async () => {
  reset();
  const wake = load(phase2Out);
  await wake.armWake('tok-1');
  const heard = [];
  wake.onWokeOnline((spot) => heard.push(spot));
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: androidWake, error: null });
  const post = globalThis.__wake.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post, { method: 'POST', path: '/drivers/me/online', body: { lat: 6.5, lng: 3.35, source: 'auto' }, token: 'tok-1' });
  assert.equal(globalThis.__wake.heartbeatStarted, 'tok-1');
  assert.equal(JSON.parse(storage().get('wheelers.driver.onlineIntent')).lat, 6.5, 'opening the app carries on online');
  assert.deepEqual(heard, [{ lat: 6.5, lng: 3.35 }], 'a live app session follows');
});

test('no online when: app open, no token, already online, not wake hours, Go Offline tapped, paused, no Always location', async () => {
  const cases = [
    ['app open', { appState: 'active' }],
    ['no token', {}, { noToken: true }],
    ['heartbeat already running', { heartbeat: true }],
    ['outside wake hours / older server', { state: serverState({ wakeNow: false }) }],
    ['their Go Offline tap', { state: serverState({ offByDriverAt: '2027-01-01T09:00:00Z' }) }],
    ['paused', { state: serverState({ pausedUntil: new Date(Date.now() + 3_600_000).toISOString() }) }],
    ['said no', { state: serverState({ enabled: false }) }],
    ['location While using only', { always: false }],
    ['no fix', { fix: null }],
  ];
  for (const [name, over, opts = {}] of cases) {
    reset(over);
    const wake = load(phase2Out);
    if (!opts.noToken) storage().set(TOKEN_KEY, 'tok');
    await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: androidWake, error: null });
    assert.equal(globalThis.__wake.calls.some((c) => c.method === 'POST'), false, name);
    assert.equal(globalThis.__wake.heartbeatStarted, null, name);
  }
});

test('pushes that are not a wake do nothing: the Always online invite, a tap, another type, a broken payload', async () => {
  reset();
  const wake = load(phase2Out);
  storage().set(TOKEN_KEY, 'tok');
  const run = (data) => globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data, error: null });
  await run({ notification: {}, data: { dataString: JSON.stringify({ type: 'auto_online', open: 'always_online' }) } });
  await run({ actionIdentifier: 'default', notification: { request: { content: { data: { type: 'auto_online' } } } } });
  await run({ notification: null, data: { dataString: JSON.stringify({ type: 'ride_request' }) } });
  await run({ notification: null, data: { dataString: '{not json' } });
  await run(undefined);
  assert.equal(globalThis.__wake.calls.length, 0);
});

test('iPhone: arming watches a 600 m circle; leaving it wakes and moves the circle; turning off stops it', async () => {
  reset({ os: 'ios' });
  const wake = load(phase2Out);
  await wake.armWake('tok-ios');
  assert.equal(globalThis.__wake.geofence.task, wake.WAKE_GEOFENCE_TASK);
  assert.deepEqual(globalThis.__wake.geofence.regions, [{ identifier: 'wheelers-wake', latitude: 6.5, longitude: 3.35, radius: 600, notifyOnEnter: false, notifyOnExit: true }]);

  globalThis.__wake.fix = { coords: { latitude: 6.6, longitude: 3.4 } };
  await globalThis.__wake.tasks[wake.WAKE_GEOFENCE_TASK]({ data: { eventType: 1 }, error: null });
  assert.equal(globalThis.__wake.calls.length, 0, 'entering does nothing');
  await globalThis.__wake.tasks[wake.WAKE_GEOFENCE_TASK]({ data: { eventType: 2 }, error: null });
  assert.equal(globalThis.__wake.calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(globalThis.__wake.geofence.regions[0].latitude, 6.6);

  // Outside wake hours: not online, but the circle still moves with the phone.
  globalThis.__wake.state = serverState({ wakeNow: false });
  globalThis.__wake.calls = [];
  globalThis.__wake.heartbeat = false;
  globalThis.__wake.fix = { coords: { latitude: 6.7, longitude: 3.45 } };
  await globalThis.__wake.tasks[wake.WAKE_GEOFENCE_TASK]({ data: { eventType: 2 }, error: null });
  assert.equal(globalThis.__wake.calls.some((c) => c.method === 'POST'), false);
  assert.equal(globalThis.__wake.geofence.regions[0].latitude, 6.7);

  await wake.disarmWake();
  assert.equal(globalThis.__wake.geofence, null);
  assert.equal(storage().has(TOKEN_KEY), false);
});

test('Android never watches a circle; a push and a circle exit together go online once', async () => {
  reset();
  const wake = load(phase2Out);
  await wake.armWake('tok');
  assert.equal(globalThis.__wake.geofence, null);
  await Promise.all([wake.wakeOnline(), wake.wakeOnline()]);
  assert.equal(globalThis.__wake.calls.filter((c) => c.method === 'POST').length, 1);
});

test('a server error never throws out of the task', async () => {
  reset({ answer() { throw new Error('offline'); } });
  const wake = load(phase2Out);
  storage().set(TOKEN_KEY, 'tok');
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: androidWake, error: null });
  assert.equal(globalThis.__wake.heartbeatStarted, null);
});

test('ride popup push (app closed): the card goes up with price + pickup km big, shown and Ignore are reported, never a wake', async () => {
  const cards = [];
  let press = null;
  reset({
    overlay: {
      canShow: () => true,
      show: (card) => { cards.push(card); return true; },
      addListener: (_event, listener) => { press = listener; return { remove() {} }; },
    },
  });
  const wake = load(phase2Out);
  await wake.armWake('tok-9');
  const rideId = '7d0c9a4e-1b2c-4d3e-8f90-123456789abc';
  const popup = { type: 'ride_popup', popup: 'request', rideId, heading: 'New ride request', riderOfferNgn: '24200', pickupKm: '0.6', pickupEtaSec: '120', tripKm: '36', pickupAddress: 'Yaba', destinationAddress: 'Lekki', expiresAt: new Date(Date.now() + 40_000).toISOString() };
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: { notification: null, data: { dataString: JSON.stringify(popup) } }, error: null });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].fare, '₦24,200 · 0.6 km');
  assert.equal(cards[0].detail, '2 min away · 36 km trip');
  assert.equal(cards[0].acceptLabel, 'Accept ₦24,200');
  assert.ok(cards[0].showForMs > 30_000 && cards[0].showForMs <= 40_000);
  assert.equal(globalThis.__wake.calls.some((c) => c.path === '/drivers/me/online'), false, 'a popup never puts the driver online');
  await new Promise((r) => setTimeout(r, 10));
  press({ action: 'ignore', rideId });
  await new Promise((r) => setTimeout(r, 10));
  const seen = globalThis.__wake.calls.filter((c) => c.path === '/drivers/me/request-seen').map((c) => [c.body.how, c.token]);
  assert.deepEqual(seen, [['popup_shown', 'tok-9'], ['popup_ignored', 'tok-9']]);

  // The same ride again (the app's own offer, or a second push) does not ring twice; the app open shows nothing.
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: { data: popup }, error: null });
  assert.equal(cards.length, 1);
  globalThis.__wake.appState = 'active';
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: { data: { ...popup, rideId: rideId.replace('7d', '8e') } }, error: null });
  assert.equal(cards.length, 1);
});

test('ride popup: offline alert and nudge say Go online; a pickup 10 min or more away shows the km only', async () => {
  const cards = [];
  reset({ overlay: { canShow: () => true, show: (card) => { cards.push(card); return true; }, addListener: () => ({ remove() {} }) } });
  const wake = load(phase2Out);
  const popup = { type: 'ride_popup', popup: 'offline', rideId: '9a0c9a4e-1b2c-4d3e-8f90-123456789abc', riderOfferNgn: '5000', pickupKm: '7.4', pickupEtaSec: '900', tripKm: '12.2' };
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: { data: popup }, error: null });
  assert.equal(cards[0].acceptLabel, 'Go online');
  assert.equal(cards[0].heading, 'New ride near you');
  assert.equal(cards[0].fare, '₦5,000 · 7.4 km');
  assert.equal(cards[0].detail, '12 km trip');
  assert.equal(cards[0].showForMs, 60_000);
});

test('ride popup: not allowed over other apps, or no card in the build: nothing shown, nothing reported', async () => {
  reset({ overlay: { canShow: () => false, show: () => { throw new Error('must not show'); }, addListener: () => ({ remove() {} }) } });
  let wake = load(phase2Out);
  await wake.armWake('tok');
  const popup = { type: 'ride_popup', popup: 'request', rideId: 'aa0c9a4e-1b2c-4d3e-8f90-123456789abc', riderOfferNgn: '3000' };
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: { data: popup }, error: null });
  assert.equal(globalThis.__wake.calls.length, 0);
  reset();
  wake = load(phase2Out);
  await globalThis.__wake.tasks[wake.WAKE_PUSH_TASK]({ data: { data: popup }, error: null });
  assert.equal(globalThis.__wake.calls.length, 0);
});
