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
  'react-native': stub('rn', 'module.exports = { Alert: { alert() {} }, AppState: { addEventListener: () => ({ remove() {} }) } };'),
  'expo-router': stub('router', "module.exports = { usePathname: () => '/' };"),
  'expo-updates': stub('updates', 'module.exports = globalThis.__updates;'),
};
const outfile = join(dir, 'ota.cjs');
execFileSync(
  'npx',
  ['esbuild', join(projectRoot, 'lib/ota-updates.ts'), '--bundle', '--platform=node', '--format=cjs', ...Object.entries(stubs).map(([k, v]) => `--alias:${k}=${v}`), `--outfile=${outfile}`],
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
  reloadAsync: async () => {
    calls.push('reload');
  },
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
