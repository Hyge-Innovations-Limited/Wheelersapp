/**
 * The Stay online popups (Timi, 1 Jan 2027): the ask-and-wait channel, the plain-alert stand-in when no host is
 * mounted, and the words the location popup must keep (it stands in for Google Play's prominent disclosure).
 *
 *   node --test __tests__/stay-online-popup.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-stay-online-popup-'));
const rn = join(dir, 'rn.cjs');
writeFileSync(rn, 'exports.Alert = { alert: (...args) => globalThis.__alerts.push(args) };');
const out = join(dir, 'popup.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/stay-online-popup.ts'), '--bundle', '--platform=node', '--format=cjs', `--alias:react-native=${rn}`, `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
const popup = createRequire(import.meta.url)(out);

test('a mounted host draws the popup and its answer comes back; unmounting goes back to the stand-in', async () => {
  globalThis.__alerts = [];
  const seen = [];
  const off = popup.setPopupHost(async (spec) => { seen.push(spec.title); return spec.title === 'Stay online?'; });
  assert.equal(await popup.showPopup({ icon: 'online', title: 'Stay online?', body: 'b', primary: 'Yes', secondary: 'Not now' }), true);
  assert.equal(await popup.showPopup({ icon: 'bell', title: 'Other', body: 'b', primary: 'Continue' }), false);
  assert.deepEqual(seen, ['Stay online?', 'Other']);
  assert.equal(globalThis.__alerts.length, 0);
  off();
  const answer = popup.showPopup({ icon: 'bell', title: 'Plain', body: 'b', primary: 'Continue', secondary: 'Not now' });
  const [title, , buttons, options] = globalThis.__alerts[0];
  assert.equal(title, 'Plain');
  assert.deepEqual(buttons.map((b) => b.text), ['Not now', 'Continue']);
  assert.equal(options.cancelable, true);
  buttons[1].onPress();
  assert.equal(await answer, true);
});

test('stand-in with no second button cannot be dismissed (must lead on, like the iPhone pre-prompt)', async () => {
  globalThis.__alerts = [];
  const answer = popup.showPopup({ icon: 'bell', title: 'Turn on notifications', body: 'b', primary: 'Continue' });
  const [, , buttons, options] = globalThis.__alerts[0];
  assert.deepEqual(buttons.map((b) => b.text), ['Continue']);
  assert.equal(options.cancelable, false);
  buttons[0].onPress();
  assert.equal(await answer, true);
});

test('the location popup keeps the Play disclosure words (location, what for, with the app closed) without sounding like tracking; iPhone pre-prompts have no Not now', () => {
  const src = readFileSync(join(projectRoot, 'lib/use-stay-online-setup.ts'), 'utf8');
  const body = /LOCATION_POPUP_BODY = "([^"]+)"/.exec(src)?.[1] ?? '';
  assert.match(body, /location all the time/);
  assert.doesNotMatch(body, /collect|track|monitor/i, 'said as what the driver gets, not as being watched');
  assert.match(body, /even when the app is closed/);
  assert.match(body, /ride requests/);
  assert.match(src, /const beforePrompt = ios \? undefined : "Not now"/);
  assert.match(src, /requestBackgroundLocationAccess\(\{ force: true, disclosed: true \}\)/);
});
