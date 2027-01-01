/**
 * iPhone precise location (modules/precise-location via lib/precise-location.ts): the phone's own popup, at most
 * once a run, silent on Android and on builds without the module. Native module is a fake driven by globalThis.__pl.
 *
 *   node --test __tests__/precise-location.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-precise-'));
const fake = (name, body) => { const f = join(dir, `${name}.cjs`); writeFileSync(f, body); return f; };
const expo = fake('expo', `exports.requireOptionalNativeModule = (name) => name === 'WheelersPreciseLocation' && globalThis.__pl.module ? {
  isPrecise: async () => { globalThis.__pl.checks++; if (globalThis.__pl.throws) throw new Error('boom'); return globalThis.__pl.precise; },
  requestPrecise: async (key) => { globalThis.__pl.asked.push(key); globalThis.__pl.precise = globalThis.__pl.answer; return globalThis.__pl.answer; },
} : null;`);
const rn = fake('react-native', `exports.Platform = { get OS() { return globalThis.__pl.os; } };`);
const out = join(dir, 'out.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/precise-location.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:expo=${expo}`, `--alias:react-native=${rn}`, `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
const require = createRequire(import.meta.url);
const load = (state) => {
  globalThis.__pl = { os: 'ios', module: true, precise: false, answer: true, throws: false, asked: [], checks: 0, ...state };
  delete require.cache[require.resolve(out)];
  return require(out);
};

test('iPhone, approximate: the popup once this run with the Info.plist key; a no is not asked again', async () => {
  const m = load({ answer: false });
  assert.equal(await m.askPreciseLocation(), false);
  assert.equal(await m.askPreciseLocation(), null);
  assert.deepEqual(globalThis.__pl.asked, ['ExactPickup']);
  const plist = JSON.parse(readFileSync(join(projectRoot, 'app.json'), 'utf8')).expo.ios.infoPlist;
  assert.ok(plist.NSLocationTemporaryUsageDescriptionDictionary[m.PRECISE_PURPOSE_KEY]);
});

test('iPhone: Allow gives true; already precise asks nothing', async () => {
  const m = load({ answer: true });
  assert.equal(await m.askPreciseLocation(), true);
  assert.equal(await m.askPreciseLocation(), true);
  assert.equal(globalThis.__pl.asked.length, 1);
  const p = load({ precise: true });
  assert.equal(await p.askPreciseLocation(), true);
  assert.equal(globalThis.__pl.asked.length, 0);
});

test('Android, older builds and a native error: nothing shown, nothing thrown', async () => {
  assert.equal(await load({ os: 'android' }).askPreciseLocation(), null);
  assert.equal(globalThis.__pl.checks, 0);
  assert.equal(await load({ module: false }).askPreciseLocation(), null);
  assert.equal(await load({ throws: true }).askPreciseLocation(), null);
  assert.equal(globalThis.__pl.asked.length, 0);
});
