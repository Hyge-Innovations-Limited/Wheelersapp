/**
 * Go Online needs "Display over other apps" on Android (Timi, 2 Jan 2027: block Go Online until it is allowed).
 *
 *   node --test __tests__/overlay-go-online.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-overlay-gate-'));
const g = 'globalThis.__gate';
const fake = (name, body) => { const f = join(dir, `${name}.cjs`); writeFileSync(f, body); return f; };
const expo = fake('expo', `exports.requireOptionalNativeModule = (name) => (name === 'WheelersRideOverlay' ? ${g}.overlay : null);`);
const rn = fake('react-native', `
  exports.Platform = { get OS() { return ${g}.os; } };
  exports.AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
  exports.Alert = { alert: (title, body, buttons, options) => { ${g}.alerts.push({ title, buttons: buttons.map((b) => b.text) }); ${g}.press(buttons, options); } };`);
const out = join(dir, 'overlay.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/ride-overlay.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:expo=${expo}`, `--alias:react-native=${rn}`,
  `--alias:@react-native-async-storage/async-storage=${join(projectRoot, '__tests__/stubs/async-storage.cjs')}`,
  `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });

function load(over) {
  const opened = [];
  globalThis.__gate = {
    os: 'android', alerts: [],
    overlay: { canShow: () => false, openSettings: () => opened.push(1) },
    press: (buttons) => buttons.find((b) => b.text === 'Open settings').onPress(),
    ...over,
  };
  const require = createRequire(import.meta.url);
  delete require.cache[require.resolve(out)];
  return { gate: require(out), opened };
}
const storage = () => (globalThis.__WHEELERS_TEST_ASYNC_STORAGE__ ??= new Map());

test('allowed, an iPhone, or a build with no card: Go Online goes on with no question', async () => {
  storage().clear();
  assert.equal(await load({ overlay: { canShow: () => true } }).gate.overlayAllowsGoOnline(), true);
  assert.equal(await load({ os: 'ios' }).gate.overlayAllowsGoOnline(), true);
  assert.equal(await load({ overlay: null }).gate.overlayAllowsGoOnline(), true);
  assert.equal(globalThis.__gate.alerts.length, 0);
});

test('off on Android: held, sent to settings; after two trips there and still off, "Go online without it" lets him through', async () => {
  storage().clear();
  const first = load();
  assert.equal(await first.gate.overlayAllowsGoOnline(), false);
  assert.deepEqual(globalThis.__gate.alerts[0].buttons, ['Not now', 'Open settings']);
  assert.equal(first.opened.length, 1);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await first.gate.overlayAllowsGoOnline(), false);
  await new Promise((r) => setTimeout(r, 5));
  const third = load({ press: (buttons) => buttons.find((b) => b.text === 'Go online without it').onPress() });
  assert.equal(await third.gate.overlayAllowsGoOnline(), true);
  assert.deepEqual(globalThis.__gate.alerts[0].buttons, ['Not now', 'Open settings', 'Go online without it']);
});

test('Not now keeps him offline', async () => {
  storage().clear();
  const { gate } = load({ press: (buttons) => buttons.find((b) => b.text === 'Not now').onPress() });
  assert.equal(await gate.overlayAllowsGoOnline(), false);
});
