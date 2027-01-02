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
writeFileSync(join(dir, 'entry.ts'), `export * from ${JSON.stringify(join(projectRoot, 'lib/go-offline-confirm.ts'))};\nexport { noteAlwaysOn, noteGoOnlineTap, alwaysOnNow } from ${JSON.stringify(join(projectRoot, 'lib/always-online-rules.ts'))};\n`);
const entryOut = join(dir, 'confirm.cjs');
execFileSync('npx', ['esbuild', join(dir, 'entry.ts'), '--bundle', '--platform=node', '--format=cjs', `--alias:react-native=${stub}`, `--outfile=${entryOut}`], { cwd: projectRoot, stdio: 'pipe' });
const { confirmGoOffline, noteAlwaysOn, noteGoOnlineTap, alwaysOnNow } = createRequire(import.meta.url)(entryOut);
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

const OFF = { mode: 'off', enabled: false, offByDriverAt: null, pausedUntil: null, previouslyOnline: false, wakeNow: false };
const ON = { ...OFF, mode: 'on', enabled: true, goOnlineIsYes: true, goOfflineHours: 3 };

test('Always online on (Timi, 2 Jan 2027): Go Offline says when we bring them back, and goes offline', async () => {
  noteAlwaysOn(ON);
  try {
    const at = new Date(2027, 0, 2, 14, 40).getTime();
    const go = confirmGoOffline(at);
    const [title, body, buttons] = calls.at(-1);
    assert.equal(title, 'Go offline for 3 hours?');
    assert.equal(body, `We'll put you back online at ${new Date(at + 3 * 3600_000).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })}.`);
    assert.deepEqual(buttons.map((b) => b.text), ['Stay online', 'Go offline']);
    tap('Go offline');
    assert.equal(await go, true);
    noteAlwaysOn({ ...ON, goOfflineHours: 1 });
    void confirmGoOffline(at);
    assert.equal(calls.at(-1)[0], 'Go offline for 1 hour?');
    tap('Stay online');
  } finally {
    noteAlwaysOn(OFF);
  }
});

test('a Go Online tap is the Yes only when the server says so; Settings off or an older server: the plain question', async () => {
  noteAlwaysOn({ ...ON, enabled: false });
  assert.equal(alwaysOnNow(), false);
  noteGoOnlineTap();
  assert.equal(alwaysOnNow(), true);
  void confirmGoOffline();
  assert.equal(calls.at(-1)[0], 'Go offline for 3 hours?');
  tap('Stay online');

  noteAlwaysOn({ ...ON, enabled: false, goOnlineIsYes: false });
  noteGoOnlineTap();
  assert.equal(alwaysOnNow(), false);
  void confirmGoOffline();
  assert.equal(calls.at(-1)[0], 'Go offline?');
  tap('Stay online');

  // Older server: Yes but no hours sent.
  noteAlwaysOn({ ...OFF, mode: 'on', enabled: true });
  void confirmGoOffline();
  assert.equal(calls.at(-1)[0], 'Go offline?');
  tap('Stay online');
  noteAlwaysOn(OFF);
});
