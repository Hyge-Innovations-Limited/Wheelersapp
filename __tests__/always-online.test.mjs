/**
 * Always online (plan 2027-01-01, steps 7-8): the rules the app follows. Server state read safely, when the
 * driver is put online with no tap, the Stay online rows, when the gate blocks, what the server is told,
 * and the push -> Home request channel.
 *
 *   node --test __tests__/always-online.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-always-online-'));
const bundle = (entry, name, extra = []) => {
  const out = join(dir, `${name}.cjs`);
  execFileSync('npx', ['esbuild', join(projectRoot, entry), '--bundle', '--platform=node', '--format=cjs', ...extra, `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(out);
};
const rules = bundle('lib/always-online-rules.ts', 'rules');
const intent = bundle('lib/driver-online-intent.ts', 'intent', [`--alias:@react-native-async-storage/async-storage=${join(projectRoot, '__tests__/stubs/async-storage.cjs')}`]);
// Routing and the channel in one bundle, so the test hears what routePush asks Home for.
writeFileSync(join(dir, 'routing-entry.ts'), `export * from ${JSON.stringify(join(projectRoot, 'lib/push-routing.ts'))};\nexport { onAlwaysOnlineRequest } from ${JSON.stringify(join(projectRoot, 'lib/always-online-rules.ts'))};\n`);
const routingOut = join(dir, 'routing.cjs');
execFileSync('npx', ['esbuild', join(dir, 'routing-entry.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${routingOut}`], { cwd: projectRoot, stdio: 'pipe' });
const routing = createRequire(import.meta.url)(routingOut);

const NOW = Date.parse('2027-01-02T10:00:00Z');
const state = (over = {}) => ({ ...rules.OFF_STATE, mode: 'on', enabled: true, ...over });

test('server state: an older server, junk or no answer reads as off', () => {
  assert.deepEqual(rules.parseAutoOnline(null), rules.OFF_STATE);
  assert.deepEqual(rules.parseAutoOnline({ error: 'Not found' }), rules.OFF_STATE);
  assert.equal(rules.parseAutoOnline({ mode: 'ON' }).mode, 'off');
  const read = rules.parseAutoOnline({ mode: 'shadow', enabled: true, offByDriverAt: 'nonsense', pausedUntil: '2027-01-02T12:00:00.000Z', previouslyOnline: true });
  assert.deepEqual(read, { mode: 'shadow', enabled: true, offByDriverAt: null, pausedUntil: '2027-01-02T12:00:00.000Z', previouslyOnline: true, wakeNow: false, goOnlineIsYes: false, goOfflineHours: null });
  // Go Online is the Yes and the Go Offline hours (Timi, 2 Jan 2027); anything odd reads as not said.
  assert.equal(rules.parseAutoOnline({ mode: 'on', goOnlineIsYes: true, goOfflineHours: 3 }).goOnlineIsYes, true);
  assert.equal(rules.parseAutoOnline({ mode: 'on', goOfflineHours: 3 }).goOfflineHours, 3);
  for (const junk of [0, -1, 25, '3', null]) assert.equal(rules.parseAutoOnline({ mode: 'on', goOfflineHours: junk }).goOfflineHours, null);
  assert.equal(rules.parseAutoOnline({ mode: 'on', wakeNow: true }).wakeNow, true);
  assert.equal(rules.parseAutoOnline({ mode: 'on', wakeNow: 'yes' }).wakeNow, false);
});

test('online with no tap: only mode on + Yes + no Go Offline tap + not paused', () => {
  assert.equal(rules.shouldAutoOnline(state(), NOW), true);
  assert.equal(rules.shouldAutoOnline(state({ mode: 'shadow' }), NOW), false);
  assert.equal(rules.shouldAutoOnline(state({ mode: 'off' }), NOW), false);
  assert.equal(rules.shouldAutoOnline(state({ enabled: false }), NOW), false);
  assert.equal(rules.shouldAutoOnline(state({ offByDriverAt: '2027-01-02T09:00:00Z' }), NOW), false, 'their Go Offline tap holds');
  assert.equal(rules.shouldAutoOnline(state({ pausedUntil: '2027-01-02T11:00:00Z' }), NOW), false);
  assert.equal(rules.shouldAutoOnline(state({ pausedUntil: '2027-01-02T09:59:00Z' }), NOW), true, 'a pause that ended');
});

test('background wake goes online only with everything above and inside wake hours (wakeNow)', () => {
  assert.equal(rules.shouldWakeOnline(state({ wakeNow: true }), NOW), true);
  assert.equal(rules.shouldWakeOnline(state({ wakeNow: false }), NOW), false, 'outside hours, or an older server');
  assert.equal(rules.shouldWakeOnline(state({ wakeNow: true, offByDriverAt: '2027-01-02T09:00:00Z' }), NOW), false);
  assert.equal(rules.shouldWakeOnline(state({ wakeNow: true, pausedUntil: '2027-01-02T11:00:00Z' }), NOW), false);
  assert.equal(rules.shouldWakeOnline(state({ wakeNow: true, mode: 'shadow' }), NOW), false);
});

test('wake pushes: every payload shape Expo hands the task; not the invite, not a tap, not other types', () => {
  const wake = JSON.stringify({ type: 'auto_online' });
  assert.equal(rules.isWakePush({ notification: null, data: { dataString: wake } }), true, 'Android dataString');
  assert.equal(rules.isWakePush({ notification: null, data: { body: wake } }), true, 'body as a string');
  assert.equal(rules.isWakePush({ notification: null, data: { body: { type: 'auto_online', open: 'driver_home' } } }), true, 'visible fallback');
  assert.equal(rules.isWakePush({ aps: { 'content-available': 1 }, body: { type: 'auto_online' } }), true, 'iPhone');
  assert.equal(rules.isWakePush({ notification: null, data: { type: 'auto_online' } }), true, 'data itself');
  assert.equal(rules.isWakePush({ notification: null, data: { dataString: JSON.stringify({ type: 'auto_online', open: 'always_online' }) } }), false, 'invite');
  assert.equal(rules.isWakePush({ actionIdentifier: 'x', notification: {} }), false, 'a tap');
  assert.equal(rules.isWakePush({ notification: null, data: { dataString: JSON.stringify({ type: 'ride_request' }) } }), false);
  assert.equal(rules.isWakePush({ notification: null, data: { dataString: '{' } }), false);
  assert.equal(rules.isWakePush(null), false);
});

test('the gate: shown in shadow and on, blocks only in on', () => {
  assert.equal(rules.gateShown(state({ mode: 'off' })), false);
  assert.equal(rules.gateShown(state({ mode: 'shadow' })), true);
  assert.equal(rules.gateBlocks(state({ mode: 'shadow' })), false);
  assert.equal(rules.gateBlocks(state({ mode: 'on' })), true);
});

const phone = (over = {}) => ({
  platform: 'android', osVersion: '14', brand: 'TECNO', appVersion: '1.0.9', locationAlways: true, locationPrecise: true,
  notifications: true, batteryUnrestricted: null, lowPowerMode: null, backgroundCapable: false, batteryConfirmed: true, ...over,
});

test('rows: Android has the battery step, iPhone none (no Background App Refresh step); every one must be green', () => {
  assert.deepEqual(rules.gateRows(phone(), true).map((r) => r.key), ['yes', 'location', 'notifications', 'battery']);
  assert.deepEqual(rules.gateRows(phone({ platform: 'ios' }), true).map((r) => r.key), ['yes', 'location', 'notifications']);
  assert.equal(rules.gateOpen(rules.gateRows(phone(), true)), true);
  assert.equal(rules.gateOpen(rules.gateRows(phone(), false)), false, 'no Yes');
  assert.equal(rules.gateOpen(rules.gateRows(phone({ locationPrecise: false }), true)), true, 'approximate location never blocks');
  assert.doesNotMatch(rules.locationSettingsPath('ios'), /Precise/);
  assert.doesNotMatch(rules.locationSettingsPath('android'), /precise/i);
  assert.equal(rules.gateOpen(rules.gateRows(phone({ locationAlways: false }), true)), false, 'while using only');
  assert.equal(rules.gateOpen(rules.gateRows(phone({ notifications: false }), true)), false);
  assert.equal(rules.gateOpen(rules.gateRows(phone({ batteryConfirmed: false }), true)), false);
  assert.equal(rules.gateOpen(rules.gateRows(phone({ platform: 'ios', batteryConfirmed: false }), true)), true, 'iPhone: no battery step');
});

test('Phase 2 battery read: Unrestricted turns green with no Done; a wrong read never locks out; Low Power Mode never blocks', () => {
  assert.equal(rules.gateOpen(rules.gateRows(phone({ batteryUnrestricted: true, batteryConfirmed: false }), true)), true);
  assert.equal(rules.gateOpen(rules.gateRows(phone({ batteryUnrestricted: false, batteryConfirmed: false }), true)), false);
  assert.equal(rules.gateOpen(rules.gateRows(phone({ batteryUnrestricted: false, batteryConfirmed: true }), true)), true, 'Done still passes');
  assert.equal(rules.gateOpen(rules.gateRows(phone({ platform: 'ios', lowPowerMode: true }), true)), true, 'a low phone still goes online');
  const sent = rules.readinessReport(phone({ batteryUnrestricted: false, batteryConfirmed: true, lowPowerMode: true, backgroundCapable: true }));
  assert.equal(sent.batteryUnrestricted, false, "the phone's answer, not the Done");
  assert.equal(sent.backgroundCapable, true);
  assert.equal('lowPowerMode' in sent, false, 'stays on the phone');
});

test('what the server is told: no local confirms; battery unknown (null) in this build; not background capable', () => {
  const sent = rules.readinessReport(phone());
  assert.deepEqual(Object.keys(sent).sort(), ['appVersion', 'backgroundCapable', 'batteryUnrestricted', 'brand', 'locationAlways', 'locationPrecise', 'notifications', 'osVersion', 'overlayAllowed', 'platform']);
  assert.equal(sent.overlayAllowed, null, 'no popup card on this build');
  assert.equal(rules.readinessReport(phone({ overlayAllowed: false })).overlayAllowed, false);
  assert.equal(sent.batteryUnrestricted, null);
  assert.equal(sent.backgroundCapable, false);
});

test('remembered online: 12 h for everyone, no limit for an Always online driver', () => {
  const raw = JSON.stringify({ lat: 6.5, lng: 3.3, at: NOW - 20 * 60 * 60_000 });
  assert.equal(intent.parseOnlineIntent(raw, NOW), null);
  assert.deepEqual(intent.parseOnlineIntent(raw, NOW, Number.POSITIVE_INFINITY), { lat: 6.5, lng: 3.3, at: NOW - 20 * 60 * 60_000 });
});

function run(data) {
  const nav = [];
  routing.routePush(data, {
    isDriverApp: true, navigate: (h) => nav.push(h), requestOpenTripChat: () => false, requestCurrentCall: () => {},
    liveCallSupported: false, focusDriverOffer: () => {},
  });
  return nav;
}

test('push: the invite opens the sheet, "Riders are searching" / "paused" go online as a tap; kept until Home listens', () => {
  const heard = [];
  assert.deepEqual(run({ type: 'auto_online', open: 'always_online' }), ['/driver/(tabs)/home']);
  const stop = routing.onAlwaysOnlineRequest((r) => heard.push(r));
  assert.deepEqual(heard, ['sheet'], 'a request made before Home opened is handed over');
  assert.deepEqual(run({ type: 'auto_online', open: 'driver_home' }), ['/driver/(tabs)/home']);
  assert.deepEqual(heard, ['sheet', 'go_online']);
  stop();
  // The channel itself.
  const got = [];
  rules.requestAlwaysOnline('go_online');
  const off = rules.onAlwaysOnlineRequest((r) => got.push(r));
  rules.requestAlwaysOnline('sheet');
  off();
  rules.requestAlwaysOnline('sheet');
  assert.deepEqual(got, ['go_online', 'sheet']);
});
