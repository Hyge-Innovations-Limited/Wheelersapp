// Updates installed for the user on opening (Timi, 25 Dec 2026: "we install it for them, like Chowdeck").
//
//   node --test __tests__/ota-updates.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-ota-'));
const stub = (name, body) => {
  const file = join(dir, `${name}.cjs`);
  writeFileSync(file, body);
  return file;
};
const stubs = {
  react: stub('react', 'module.exports = { useEffect() {}, useRef: (v) => ({ current: v }), useSyncExternalStore: (_s, get) => get() };'),
  'react-native': stub('rn', "module.exports = { Alert: { alert() {} }, AppState: { addEventListener: () => ({ remove() {} }) }, Image: { resolveAssetSource: () => ({ uri: 'file:///updates/splash-logo.png' }) }, Platform: { OS: 'android' } };"),
  'expo-router': stub('router', "module.exports = { usePathname: () => '/' };"),
  'expo-updates': stub('updates', 'module.exports = globalThis.__updates;'),
};
const outfile = join(dir, 'ota.cjs');
execFileSync(
  'npx',
  ['esbuild', join(projectRoot, 'lib/ota-updates.ts'), '--bundle', '--platform=node', '--format=cjs', ...Object.entries(stubs).map(([k, v]) => `--alias:${k}=${v}`), '--loader:.png=empty', `--outfile=${outfile}`],
  { cwd: projectRoot, stdio: 'pipe' },
);

const calls = [];
const updates = {
  isEnabled: true,
  available: true,
  isNew: true,
  fetchFails: false,
  checkForUpdateAsync: async () => ({ isAvailable: updates.available }),
  fetchUpdateAsync: async () => {
    calls.push('fetch');
    if (updates.fetchFails) throw new Error('offline');
    return { isNew: updates.isNew };
  },
  reloadAsync: async (options) => {
    calls.push('reload');
    updates.lastReload = options;
  },
  // The phone's own updater state (set per test below); present from the start so the bundle's import sees it.
  latestContext: undefined,
  addUpdatesStateChangeListener: undefined,
};
globalThis.__updates = updates;
const ota = createRequire(import.meta.url)(outfile);
const { checkAndInstall, reset, phase } = ota.__otaForTests;

const fresh = () => {
  reset();
  calls.length = 0;
  Object.assign(updates, { available: true, isNew: true, fetchFails: false });
};

test('a quiet opening downloads the update and restarts into it', async () => {
  fresh();
  await checkAndInstall(() => true);
  assert.deepEqual(calls, ['fetch', 'reload']);
  assert.equal(phase(), 'updating');
});

test('busy (a trip, a bid, another screen): downloaded quietly, Settings shows Restart to update', async () => {
  fresh();
  await checkAndInstall(() => false);
  assert.deepEqual(calls, ['fetch']);
  assert.equal(phase(), 'ready');
});

test('a trip starting during the download keeps the app as it is', async () => {
  fresh();
  let asked = 0;
  await checkAndInstall(() => ++asked === 1);
  assert.deepEqual(calls, ['fetch']);
  assert.equal(phase(), 'ready');
});

test('a ready update installs at the next quiet opening, never while busy', async () => {
  fresh();
  await checkAndInstall(() => false);
  await checkAndInstall(() => false);
  assert.deepEqual(calls, ['fetch']);
  await checkAndInstall(() => true);
  assert.deepEqual(calls, ['fetch', 'reload']);
});

test('no update, or offline: nothing shows', async () => {
  fresh();
  updates.available = false;
  await checkAndInstall(() => true);
  assert.deepEqual(calls, []);
  assert.equal(phase(), 'idle');
  updates.available = true;
  updates.fetchFails = true;
  await checkAndInstall(() => true);
  assert.equal(phase(), 'idle');
});

test('busy probes: any registered probe that says busy (or throws) holds the update', () => {
  fresh();
  assert.equal(ota.__otaForTests.anyBusy(), false);
  ota.setOtaBusyProbe('ride', () => false);
  assert.equal(ota.__otaForTests.anyBusy(), false);
  ota.setOtaBusyProbe('driver', () => true);
  assert.equal(ota.__otaForTests.anyBusy(), true);
  ota.setOtaBusyProbe('driver', () => {
    throw new Error('x');
  });
  assert.equal(ota.__otaForTests.anyBusy(), true);
  ota.setOtaBusyProbe('driver', null);
  assert.equal(ota.__otaForTests.anyBusy(), false);
});

test('only home screens count as quiet', () => {
  for (const path of ['/rider', '/driver/home', '/driver/feed', '/rider/profile']) assert.ok(ota.QUIET_PATHS.has(path), path);
  for (const path of ['/rider/active-trip', '/driver/incoming-request', '/rider-add-money', '/rider-chat', '/matching']) assert.ok(!ota.QUIET_PATHS.has(path), path);
});

// A cold launch: the phone downloads by itself and holds any check of ours until it is done (Timi, 25 Dec 2026: no
// Updating screen after an OTA). The screen follows the phone's own download.
const native = { listeners: new Set() };
const emit = (context) => {
  updates.latestContext = context;
  for (const l of [...native.listeners]) l({ context });
};
const withNative = (context) => {
  native.listeners.clear();
  updates.latestContext = context;
  updates.addUpdatesStateChangeListener = (l) => {
    native.listeners.add(l);
    return { remove: () => native.listeners.delete(l) };
  };
};
const tick = () => new Promise((r) => setTimeout(r, 5));
const { followStartup } = ota.__otaForTests;

test('cold launch: the screen is up while the phone downloads, then the app restarts into it', async () => {
  fresh();
  withNative({ isStartupProcedureRunning: true, isChecking: true });
  const done = followStartup(() => true, 1000);
  await tick();
  assert.equal(phase(), 'idle', 'not while only checking');
  emit({ isStartupProcedureRunning: true, isDownloading: true, isUpdateAvailable: true });
  assert.equal(phase(), 'updating');
  emit({ isStartupProcedureRunning: true, isUpdatePending: true, isUpdateAvailable: true });
  await done;
  await tick();
  assert.deepEqual(calls, ['reload']);
  assert.equal(native.listeners.size, 0);
});

test('cold launch, nothing new: nothing shows, and no second check is queued behind it', async () => {
  fresh();
  withNative({ isStartupProcedureRunning: true, isChecking: true });
  const done = followStartup(() => true, 1000);
  emit({ isStartupProcedureRunning: false });
  await done;
  assert.equal(phase(), 'idle');
  assert.deepEqual(calls, []);
});

test('cold launch while busy: downloaded quietly, Restart to update in Settings', async () => {
  fresh();
  withNative({ isStartupProcedureRunning: true, isDownloading: true, isUpdateAvailable: true });
  const done = followStartup(() => false, 1000);
  assert.equal(phase(), 'idle');
  emit({ isStartupProcedureRunning: false, isUpdatePending: true });
  await done;
  assert.equal(phase(), 'ready');
  assert.deepEqual(calls, []);
});

test('cold launch, slow download: the screen goes at the limit and Settings gets it when done', async () => {
  fresh();
  withNative({ isStartupProcedureRunning: true, isDownloading: true });
  const done = followStartup(() => true, 20);
  assert.equal(phase(), 'updating');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(phase(), 'idle');
  emit({ isStartupProcedureRunning: false, isUpdatePending: true });
  await done;
  assert.equal(phase(), 'ready');
  assert.deepEqual(calls, []);
});

test('cold launch, already downloaded as the app opened: restarts into it when quiet', async () => {
  fresh();
  withNative({ isStartupProcedureRunning: false, isUpdatePending: true });
  await followStartup(() => true, 1000);
  assert.deepEqual(calls, ['reload']);
});

test('cold launch, phone not downloading: the usual check', async () => {
  fresh();
  withNative({ isStartupProcedureRunning: false });
  await followStartup(() => true, 1000);
  assert.deepEqual(calls, ['fetch', 'reload']);
  updates.latestContext = undefined;
  updates.addUpdatesStateChangeListener = undefined;
});

test('the restart shows the splash orange and the W, never the white default', async () => {
  fresh();
  await checkAndInstall(() => true);
  const screen = updates.lastReload?.reloadScreenOptions;
  assert.equal(screen.backgroundColor, '#FF7700');
  assert.deepEqual(screen.image, { url: 'file:///updates/splash-logo.png', width: 120, height: 120, scale: 1 }, 'Android: the W, as its splash');
  assert.equal(screen.spinner.enabled, false);
  assert.equal(screen.fade, true);
});

test('a phone whose restart refuses the screen options still restarts', async () => {
  fresh();
  const plain = updates.reloadAsync;
  updates.reloadAsync = async (options) => {
    if (options) throw new Error('older native');
    calls.push('reload');
  };
  await checkAndInstall(() => true);
  assert.deepEqual(calls, ['fetch', 'reload']);
  updates.reloadAsync = plain;
});
