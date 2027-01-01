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
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-go-offline-'));
const stub = join(projectRoot, '__tests__/stubs/react-native-alert.cjs');
const bundle = (entry, name, extra = []) => {
  const out = join(dir, `${name}.cjs`);
  execFileSync('npx', ['esbuild', join(projectRoot, entry), '--bundle', '--platform=node', '--format=cjs', ...extra, `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(out);
};
const { confirmGoOffline } = bundle('lib/go-offline-confirm.ts', 'confirm', [`--alias:react-native=${stub}`]);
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
