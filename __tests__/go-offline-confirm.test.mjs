/**
 * Go Offline asks first (Timi, 1 Jan 2027: drivers put online by Always online tapped Go Offline from habit,
 * which also stopped the wakes).
 *
 *   node --test __tests__/go-offline-confirm.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-go-offline-'));
const stub = join(projectRoot, '__tests__/stubs/react-native-alert.cjs');
// One bundle for both, so the test flips the same Always online flag the helper reads.
writeFileSync(join(dir, 'entry.ts'), `export * from ${JSON.stringify(join(projectRoot, 'lib/go-offline-confirm.ts'))};\nexport { noteAlwaysOn } from ${JSON.stringify(join(projectRoot, 'lib/always-online-rules.ts'))};\n`);
const entryOut = join(dir, 'confirm.cjs');
execFileSync('npx', ['esbuild', join(dir, 'entry.ts'), '--bundle', '--platform=node', '--format=cjs', `--alias:react-native=${stub}`, `--outfile=${entryOut}`], { cwd: projectRoot, stdio: 'pipe' });
const { confirmGoOffline, noteAlwaysOn } = createRequire(import.meta.url)(entryOut);
const calls = (globalThis.__alertCalls ??= []);

const tap = (label) => {
  const [, , buttons] = calls.at(-1);
  buttons.find((b) => b.text === label).onPress();
};

test('Go Offline asks, and only "Go offline" goes offline', async () => {
  const stay = confirmGoOffline();
  const [title, body, buttons] = calls.at(-1);
  assert.equal(title, 'Go offline?');
  assert.equal(body, "You won't get ride requests.");
  assert.deepEqual(buttons.map((b) => b.text), ['Stay online', 'Go offline']);
  tap('Stay online');
  assert.equal(await stay, false);

  const go = confirmGoOffline();
  tap('Go offline');
  assert.equal(await go, true);
});

test('closing the question (back button, tap outside) stays online', async () => {
  const closed = confirmGoOffline();
  calls.at(-1)[3].onDismiss();
  assert.equal(await closed, false);
});

test('Always online on: never offline; told so, with Settings', async () => {
  noteAlwaysOn(true);
  try {
    let opened = false;
    const ok = confirmGoOffline({ onSettings: () => { opened = true; } });
    const [title, body, buttons] = calls.at(-1);
    assert.equal(title, 'Always online is on');
    assert.match(body, /turn off Always online in Settings/);
    assert.deepEqual(buttons.map((b) => b.text), ['OK', 'Settings']);
    tap('Settings');
    assert.equal(await ok, false);
    assert.equal(opened, true);
    const dismissed = confirmGoOffline();
    tap('OK');
    assert.equal(await dismissed, false);
  } finally {
    noteAlwaysOn(false);
  }
});
