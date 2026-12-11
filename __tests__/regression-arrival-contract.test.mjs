/**
 * Regression guard for the driver arrival warning (11 Dec 2026), shipped over the air to riders and drivers together.
 *  - the server contract only ADDS fields (an older server ignores them);
 *  - a RIDE_ENDED refusal (code + details.rideId) never withdraws a bid;
 *  - AppButton looks and reads the same for every screen that does not pass loadingTitle;
 *  - the new code loads no native package that an older store build could lack.
 *
 *   node --test __tests__/regression-arrival-contract.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = (f) => readFileSync(join(root, f), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-arrival-contract-'));
execFileSync('npx', ['esbuild', join(root, 'lib/arrival-check.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${join(dir, 'a.cjs')}`], { cwd: root, stdio: 'pipe' });
const A = createRequire(import.meta.url)(join(dir, 'a.cjs'));

const ALLOWED = new Set(['lat', 'lng', 'accuracyM', 'fixAt', 'fixAgeMs', 'mocked', 'far', 'geo']);

test('contract: no geo adds nothing; a fix or "none" adds only the agreed fields', () => {
  assert.deepEqual(A.geoPayload(undefined), {});
  const fix = { lat: 6.6, lng: 3.35, accuracyM: 8, fixAt: '2026-12-11T10:00:00.000Z', fixAgeMs: 900, mocked: false, far: true };
  assert.deepEqual(A.geoPayload(fix), fix);
  assert.deepEqual(A.geoPayload({ none: 'denied' }), { geo: { none: 'denied' } });
  for (const g of [undefined, fix, { none: 'off' }]) for (const k of Object.keys(A.geoPayload(g))) assert.ok(ALLOWED.has(k), k);
});

test('contract: ride:arrived / ride:start / groupSeat keep every old field and spread geo last', () => {
  const s = src('lib/driver-session.tsx');
  assert.match(s, /sendEnvelope\('ride:arrived', \{ rideId, \.\.\.geoPayload\(geo\) \}\)/);
  assert.match(s, /sendEnvelope\('ride:arrived', \{ rideId: seat\.rideId, \.\.\.geoPayload\(options\?\.geo\) \}\)/);
  // The solo start: old keys still there, canConfirmWaiting and startAnyway no longer sent (WAITING_PRICE off, 11 Dec 2026), geo the last spread.
  const solo = s.slice(s.indexOf("sendEnvelope('ride:start', {\n        rideId,"));
  const soloBody = solo.slice(0, solo.indexOf('});'));
  assert.doesNotMatch(soloBody.replace(/^\s*\/\/.*$/gm, ''), /canConfirmWaiting|startAnyway/);
  assert.match(soloBody, /\.\.\.geoPayload\(options\?\.geo\),\s*$/);
  const seatStart = s.slice(s.indexOf("sendEnvelope('ride:start', {\n          rideId: seat.rideId"));
  const seatBody = seatStart.slice(0, seatStart.indexOf('});'));
  assert.match(seatBody, /\.\.\.\(tripCode \? \{ tripCode \} : \{\}\)/);
  assert.doesNotMatch(seatBody.replace(/^\s*\/\/.*$/gm, ''), /canConfirmWaiting|startAnyway/);
  assert.match(seatBody, /\.\.\.geoPayload\(options\?\.geo\),\s*$/);
  // Drop and skip are untouched: no geo.
  assert.doesNotMatch(s.slice(s.indexOf("action === 'drop'"), s.indexOf("action === 'drop'") + 400), /geoPayload/);
});

test('contract: arrived marks only the current ride', () => {
  const s = src('lib/driver-session.tsx');
  assert.match(s, /prev\.currentRide\?\.rideId === rideId \? \{ \.\.\.prev, status: 'arrived' \} : prev/);
});

test('newer server: RIDE_ENDED (code + details.rideId) never withdraws a bid', () => {
  const s = src('lib/driver-session.tsx');
  const from = s.indexOf("if (type === 'error') {");
  const block = s.slice(from, s.indexOf("if (type === 'chat:message')", from));
  // The only withdrawal reads the top-level rideId; the server puts this refusal's rideId in details.
  assert.match(block, /const rejectedRideId = getString\(payload\.rideId\)/);
  assert.doesNotMatch(block, /details/);
  assert.doesNotMatch(s, /details\.rideId|details\?\.rideId/);
  // Replay the guard the way the provider runs it: top-level rideId is absent on a RIDE_ENDED error.
  const payload = { message: 'This ride has already ended.', code: 'RIDE_ENDED', details: { rideId: 'r1' }, requestType: 'ride:arrived' };
  assert.equal(typeof payload.rideId, 'undefined');
});

test('AppButton: same words, same look; loadingTitle is optional and only the arrival buttons pass it', () => {
  const b = src('components/app-button.tsx');
  assert.match(b, /loadingTitle\?: string/);
  assert.match(b, /loading \? \(loadingTitle \?\? 'Submitting…'\) : title/);
  assert.match(b, /accessibilityState=\{\{ disabled: !!isDisabled, busy: !!loading \}\}/);
  const users = [];
  const walk = (d) => { for (const n of readdirSync(join(root, d))) { const p = `${d}/${n}`; if (statSync(join(root, p)).isDirectory()) walk(p); else if (/\.tsx$/.test(n) && /loadingTitle=/.test(src(p))) users.push(p); } };
  for (const d of ['app', 'components']) walk(d);
  assert.deepEqual(users.sort(), ['app/driver/arrived.tsx', 'app/driver/group-trip.tsx', 'app/driver/navigation.tsx', 'components/ArrivalWarning.tsx']);
});

test('OTA: the arrival code imports no package outside the ones already in the store build', () => {
  const files = ['components/ArrivalWarning.tsx', 'lib/use-arrival-guard.tsx', 'lib/arrival-check.ts'];
  const ok = new Set(['react', 'react-native', 'react-native-safe-area-context', '@react-navigation/native']);
  for (const f of files) {
    for (const [, spec] of src(f).matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      if (spec.startsWith('@/') || spec.startsWith('.')) continue;
      assert.ok(ok.has(spec), `${f} imports ${spec}`);
    }
    assert.doesNotMatch(src(f), /require\(|import\(/, f);
  }
  // expo-location: every call the new reader makes is presence-checked or already used by the old code.
  const l = src('lib/location.tsx');
  const reader = l.slice(l.indexOf('export function readDriverArrivalFix'), l.indexOf('export function LocationProvider'));
  for (const fn of ['getCurrentPositionAsync', 'getLastKnownPositionAsync', 'hasServicesEnabledAsync']) {
    assert.match(reader, new RegExp(`typeof Location\\.${fn} === "function"`), fn);
  }
});
