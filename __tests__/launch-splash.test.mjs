/**
 * The launch splash, T2 (Timi, 30 Nov 2026): the W never moves, the line is shown once and never in two places, and
 * someone with a login on the phone is never sent to sign in because the phone is slow.
 *
 *   node --test __tests__/launch-splash.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-launch-')), 'launch.cjs');
execFileSync('npx', ['esbuild', join(root, 'lib/launch-splash.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: root, stdio: 'pipe' });
const { nativeSplashOf, slowLaunchStep, launchArrived, onLaunchArrived } = createRequire(import.meta.url)(outFile);
const read = (p) => readFileSync(join(root, p), 'utf8');

test("what each build's own splash shows", () => {
  const ios = (version) => nativeSplashOf({ os: 'ios', version });
  assert.equal(ios('1.0.8'), 'w');
  assert.equal(ios('1.0.9'), 'w-and-line');
  assert.equal(ios('1.0.10'), 'w-and-line');
  assert.equal(ios('1.1.0'), 'w-and-line');
  for (const version of ['1.0.8', '1.0.9', '1.0.10', null]) {
    assert.equal(nativeSplashOf({ os: 'android', version }), 'leave', 'Android keeps its own splash: nothing is drawn over it');
  }
});

test('a slow launch goes to sign in only with no login on the phone', () => {
  const step = (over) => slowLaunchStep({ decided: false, checkingDriver: false, hasToken: false, ...over });
  assert.equal(step({}), 'sign-in');
  assert.equal(step({ hasToken: true }), 'wait');
  assert.equal(step({ checkingDriver: true }), 'wait');
  assert.equal(step({ decided: true }), 'wait');
});

test('arriving is said once, and to one who asks after', () => {
  let heard = 0;
  onLaunchArrived(() => { heard += 1; });
  launchArrived();
  launchArrived();
  assert.equal(heard, 1);
  onLaunchArrived(() => { heard += 1; });
  assert.equal(heard, 2);
});

test('the app draws the same pictures at the size the binary has, so the W does not move', () => {
  const art = read('components/launch-splash.tsx');
  const splash = JSON.parse(read('app.json')).expo.plugins.find((p) => p[0] === 'expo-splash-screen')[1];
  assert.match(art, /require\("\.\.\/assets\/images\/splash-logo\.png"\)/);
  assert.match(art, /require\("\.\.\/assets\/images\/splash-ios-tagline\.png"\)/);
  assert.match(art, new RegExp(`logo: \\{ width: ${splash.imageWidth}, height: ${splash.imageWidth} \\}`));
  assert.match(art, new RegExp(`logoAndLine: \\{ width: ${splash.ios.imageWidth}, height: ${splash.ios.imageWidth} \\}`));
});

test('nothing on the splash can be tapped, and a cut-short sign-out is finished', () => {
  const splash = read('app/splash.tsx');
  assert.doesNotMatch(splash, /Pressable|onContinue/);
  assert.match(splash, /await clearStoredAuthState\(\);\s+await clearLogoutPending\(\);/);
});
