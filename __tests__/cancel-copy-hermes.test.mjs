/**
 * The reason cleaner on the phone's own engine. Node knows a newer Unicode than Hermes (RN 0.81: 15.1), so emoji from
 * Unicode 16/17 are "unassigned" there; only running Hermes can show they still survive.
 *
 *   node --test __tests__/cancel-copy-hermes.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const hermes = ['osx-bin', 'linux64-bin'].map((d) => join(root, 'node_modules/react-native/sdks/hermesc', d, 'hermes')).find((p) => existsSync(p));
// The repo's own TypeScript turns the source into plain JS; nothing is ever downloaded.
let ts = null;
try { ts = createRequire(join(root, 'package.json'))('typescript'); } catch { /* skipped below */ }
const missing = !hermes ? 'no Hermes binary (osx-bin or linux64-bin) is here' : !ts ? 'typescript is not installed here' : false;

test('on Hermes: new emoji survive, unassigned code points go, Yoruba is intact', { skip: missing ? `skipped: ${missing}` : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'wheelers-hermes-'));
  let out;
  try {
    const script = join(dir, 'probe.js');
    const lib = ts.transpileModule(readFileSync(join(root, 'lib/cancel-copy.ts'), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
    }).outputText;
    writeFileSync(script, `
      var exports = {};
      ${lib}
      var said = function (r) { return exports.driverCancelNotice({ reason: r, cancelledBy: 'rider' }).body; };
      print(JSON.stringify([
        said("I'm too tired \\u{1FAE9} sorry"), said('\\u{1FAE6} \\u{1FABE}'),
        said('a\\u2065b'), said('a\\uFFF0b'), said('a\\u{E0080}b'),
        said('\\u1EB9\\u0300 j\\u1ECD\\u0300\\u1ECD\\u0301 mo \\u0144 b\\u1ECD\\u0300'),
      ]));
    `);
    out = JSON.parse(execFileSync(hermes, [script], { encoding: 'utf8' }).trim());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const quoted = (t) => `The rider cancelled this trip. They said: “${t}”`;
  assert.equal(out[0], quoted("I'm too tired \u{1FAE9} sorry"));
  assert.equal(out[1], quoted('\u{1FAE6} \u{1FABE}'));
  assert.equal(out[2], quoted('ab'));
  assert.equal(out[3], quoted('ab'));
  assert.equal(out[4], quoted('ab'));
  assert.equal(out[5], quoted('ẹ̀ jọ̀ọ́ mo ń bọ̀'));
});
