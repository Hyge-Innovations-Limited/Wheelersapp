/**
 * The driver's trip screens do not move on their own (Timi, 30 Nov 2026: "Heading to pickup" slid in over a copy of
 * itself). Run on the stack the app really uses: replacing the face scan left two trip screens, going back leaves one;
 * and a screen left underneath never moves the driver.
 *
 *   node --test __tests__/driver-trip-screens.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const { StackRouter, StackActions } = await import(pathToFileURL(join(root, 'node_modules/@react-navigation/routers/lib/module/index.js')));
const read = (p) => readFileSync(join(root, p), 'utf8');

function after(...actions) {
  const router = StackRouter({});
  const options = { routeNames: ['(tabs)', 'navigation', 'face-check'], routeParamList: {}, routeGetIdList: {} };
  return actions.reduce((s, a) => router.getStateForAction(s, a, options), router.getInitialState(options)).routes.map((r) => r.name);
}

test('the bug: replacing the scan leaves two trip screens; going back to the trip leaves one', () => {
  const opened = [StackActions.push('navigation'), StackActions.push('face-check')];
  assert.deepEqual(after(...opened, StackActions.replace('navigation')), ['(tabs)', 'navigation', 'navigation']);
  assert.deepEqual(after(...opened, StackActions.popTo('navigation')), ['(tabs)', 'navigation']);
  const face = read('app/driver/face-check.tsx');
  assert.match(face, /router\.dismissTo\('\/driver\/navigation'/);
  assert.doesNotMatch(face, /router\.(replace|push)\(/);
});

test('only the screen in front moves the driver: every effect that moves asks first', () => {
  const files = ['navigation', 'face-check', 'arrived', 'active-trip', 'group-trip', 'incoming-request', 'pending-bid'].map((f) => `app/driver/${f}.tsx`);
  for (const file of [...files, 'components/driver-trip-router.tsx']) {
    const source = read(file);
    let moving = 0;
    for (const [, body, deps] of source.matchAll(/useEffect\(\(\) => \{((?:(?!useEffect\()[\s\S])*?)\n  \}, \[([^\]]*)\]\);/g)) {
      if (!/router\.(replace|push|back|dismissTo)\(/.test(body)) continue;
      if (/routedKeyRef/.test(body)) continue; // DriverTripRouter itself: one, always mounted
      moving += 1;
      assert.match(body, /focused/, `${file}: an effect moves the driver without asking if it is in front`);
      assert.match(deps, /focused/, `${file}: and asks again when it comes to the front`);
    }
    assert.ok(moving > 0 || file.endsWith('face-check.tsx') || /useEffect\(\(\) => \{\n    if \(focused/.test(source), `${file}: found its moving effects`);
  }
});
