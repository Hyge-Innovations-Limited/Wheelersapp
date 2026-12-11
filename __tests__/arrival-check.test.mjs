/**
 * "I've arrived" / "Start trip" send the phone's position and warn first when far or fake (Timi, 11 Dec 2026).
 * Nobody is stopped: Go to pickup sends nothing, I'm here sends it with far:true.
 *
 *   node --test __tests__/arrival-check.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-arrival-'));
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/arrival-check.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${join(dir, 'a.cjs')}`], { cwd: projectRoot, stdio: 'pipe' });
const A = createRequire(import.meta.url)(join(dir, 'a.cjs'));
const src = (f) => readFileSync(join(projectRoot, f), 'utf8');

const PICKUP = { lat: 6.6018, lng: 3.3515 };
// metres north of the pickup (1 deg lat ~ 111.19 km)
const north = (m) => ({ lat: PICKUP.lat + m / 111_195, lng: PICKUP.lng });
const AT = Date.parse('2026-12-11T10:00:00.000Z');
const fixAt = (m, extra = {}) => ({ ...north(m), accuracyM: 5, at: AT, mocked: false, ...extra });

const run = async (fix, choice = 'here', pickup = PICKUP) => {
  const sent = [];
  const asked = [];
  const ok = await A.runArrivalCheck({
    pickup,
    readFix: async () => fix,
    send: async (geo) => { sent.push(geo); },
    ask: async (d) => { asked.push(d); return choice; },
  });
  return { ok, sent, asked };
};

test('threshold: 100 m + accuracy (at most 30)', () => {
  assert.equal(A.needsWarning(100, 0, false), false);
  assert.equal(A.needsWarning(101, 0, false), true);
  assert.equal(A.needsWarning(120, 20, false), false);
  assert.equal(A.needsWarning(121, 20, false), true);
  // accuracy counts only up to 30: 200 m accuracy does not widen it past 130
  assert.equal(A.needsWarning(130, 200, false), false);
  assert.equal(A.needsWarning(131, 200, false), true);
  assert.equal(A.needsWarning(131, null, false), true);
});

test('mocked always warns, even right at the pickup', async () => {
  assert.equal(A.needsWarning(0, 5, true), true);
  const r = await run(fixAt(0, { mocked: true }));
  assert.equal(r.asked.length, 1);
  assert.equal(r.sent[0].mocked, true);
  assert.equal(r.sent[0].far, true);
});

test('near: sent at once, no warning, far:false', async () => {
  const r = await run(fixAt(40));
  assert.equal(r.asked.length, 0);
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].far, false);
  assert.equal(r.ok, true);
});

test('far: warning first, nothing sent before the choice', async () => {
  let sentBeforeChoice = -1;
  const sent = [];
  await A.runArrivalCheck({
    pickup: PICKUP,
    readFix: async () => fixAt(300),
    send: async (g) => { sent.push(g); },
    ask: async () => { sentBeforeChoice = sent.length; return 'here'; },
  });
  assert.equal(sentBeforeChoice, 0);
  assert.equal(sent.length, 1);
});

test("I'm here sends far:true with the exact fields", async () => {
  const r = await run(fixAt(300, { accuracyM: 12 }), 'here');
  assert.equal(r.sent.length, 1);
  const g = r.sent[0];
  assert.deepEqual(Object.keys(g).sort(), ['accuracyM', 'far', 'fixAt', 'lat', 'lng', 'mocked']);
  assert.equal(g.far, true);
  assert.equal(g.accuracyM, 12);
  assert.equal(g.fixAt, '2026-12-11T10:00:00.000Z');
  assert.equal(g.mocked, false);
  assert.ok(Math.abs(r.asked[0] - 300) < 3);
  assert.equal(r.ok, true);
});

test('Go to pickup sends nothing', async () => {
  const r = await run(fixAt(300), 'go');
  assert.equal(r.sent.length, 0);
  assert.equal(r.ok, false);
});

test('no fix: sent without location fields, no warning', async () => {
  const r = await run(null);
  assert.equal(r.asked.length, 0);
  assert.deepEqual(r.sent, [undefined]);
  // a fix reader that throws is the same
  const sent = [];
  await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => { throw new Error('x'); }, send: async (g) => sent.push(g), ask: async () => 'go' });
  assert.deepEqual(sent, [undefined]);
});

test('no pickup known: sent without location, no warning', async () => {
  const r = await run(fixAt(5000), 'go', null);
  assert.deepEqual(r.sent, [undefined]);
  assert.equal(r.asked.length, 0);
});

test('a failing send is thrown to the caller', async () => {
  await assert.rejects(
    A.runArrivalCheck({ pickup: PICKUP, readFix: async () => fixAt(10), send: async () => { throw new Error('offline'); }, ask: async () => 'here' }),
    /offline/,
  );
});

test('group seat: measured against that seat\'s own pickup', async () => {
  const group = { stops: [
    { rideId: 'a', kind: 'pickup', lat: 6.6018, lng: 3.3515 },
    { rideId: 'a', kind: 'dropoff', lat: 6.5, lng: 3.3 },
    { rideId: 'b', kind: 'pickup', lat: 6.6118, lng: 3.3515 },
  ] };
  assert.deepEqual(A.seatPickup(group, 'b'), { lat: 6.6118, lng: 3.3515 });
  assert.deepEqual(A.seatPickup(group, 'a'), { lat: 6.6018, lng: 3.3515 });
  assert.equal(A.seatPickup(group, 'zzz'), null);
  assert.equal(A.seatPickup(undefined, 'a'), null);
  // standing at seat a's pickup: near for a, ~1.1 km (warning) for b
  const here = fixAt(0);
  assert.equal((await run(here, 'go', A.seatPickup(group, 'a'))).asked.length, 0);
  const b = await run(here, 'go', A.seatPickup(group, 'b'));
  assert.equal(b.asked.length, 1);
  assert.ok(b.asked[0] > 1000);
});

test('distance words', () => {
  assert.equal(A.formatDistance(300), '300 m');
  assert.equal(A.formatDistance(304), '300 m');
  assert.equal(A.formatDistance(130), '130 m');
  assert.equal(A.formatDistance(1200), '1.2 km');
  assert.equal(A.formatDistance(999.7), '1.0 km');
  assert.equal(A.warningText(300), "You're 300 m from the pickup.");
});

test('fix reading: fresh wins; slow fresh falls back to a last fix under 15 s; older is nothing', async () => {
  const fresh = fixAt(0);
  const last = (age) => ({ ...fixAt(0), at: AT - age });
  const now = () => AT;
  assert.equal(await A.readArrivalFix({ getFresh: async () => fresh, getLast: async () => null, now }), fresh);
  const never = () => new Promise(() => {});
  const l = last(10_000);
  assert.equal(await A.readArrivalFix({ getFresh: never, getLast: async () => l, now, waitMs: 20 }), l);
  assert.equal(await A.readArrivalFix({ getFresh: never, getLast: async () => last(16_000), now, waitMs: 20 }), null);
  assert.equal(await A.readArrivalFix({ getFresh: async () => { throw new Error('off'); }, getLast: async () => null, now }), null);
  assert.equal(A.FRESH_FIX_WAIT_MS, 8000);
});

test('wiring: both messages carry the fields; every send point asks first; face gate untouched', () => {
  const s = src('lib/driver-session.tsx');
  assert.match(s, /sendEnvelope\('ride:arrived', \{ rideId, \.\.\.\(geo \?\? \{\}\) \}\)/);
  assert.match(s, /sendEnvelope\('ride:arrived', \{ rideId: seat\.rideId, \.\.\.\(options\?\.geo \?\? \{\}\) \}\)/);
  assert.equal((s.match(/\.\.\.\(options\?\.geo \?\? \{\}\)/g) ?? []).length, 3); // start, group start, group arrive
  const nav = src('app/driver/navigation.tsx');
  assert.match(nav, /arrival\.check\(ride\.pickup, \(geo\) => arriveAtPickup\(ride\.rideId, geo\)\)/);
  assert.ok(nav.indexOf("faceDue") < nav.indexOf('arrival.check'));
  assert.match(nav, /if \(faceDue\) \{\s*router\.push\('\/driver\/face-check' as Href\);\s*return;\s*\}/);
  const arr = src('app/driver/arrived.tsx');
  assert.match(arr, /arrival\.check\(\s*ride\.pickup/);
  assert.ok(arr.includes('onSubmit={(code) => startTrip(ride.rideId, code || undefined, { geo: startGeoRef.current })}'));
  assert.ok(arr.includes('await startTrip(ride.rideId, undefined, { startAnyway: true, geo: startGeoRef.current });'));
  assert.match(arr, /loading=\{arrival\.checking \|\| startingAnyway\}/);
  assert.match(nav, /loading=\{arrival\.checking\}/);
  assert.equal((arr.match(/await arrival\.closed\(\)/g) ?? []).length, 1);
  assert.equal((src('app/driver/group-trip.tsx').match(/await arrival\.closed\(\)/g) ?? []).length, 1);
  assert.ok(src('app/driver/group-trip.tsx').includes('{ geo: startGeoRef.current })'));
  const w = src('components/ArrivalWarning.tsx');
  assert.match(arr, /\(\) => \{ startGeoRef\.current = undefined; \}/);
  assert.doesNotMatch(arr, /startGeoRef\.current = undefined;\n\s*const sent/);
  assert.match(w, /accessibilityViewIsModal/);
  assert.match(w, /accessibilityRole="header"/);
  assert.match(w, /accessible=\{false\} importantForAccessibility="no"/);
  assert.match(w, /onDismiss=\{onDismiss\}/);
  assert.match(src('lib/use-arrival-guard.tsx'), /CLOSE_FALLBACK_MS/);
  const grp = src('app/driver/group-trip.tsx');
  assert.equal((grp.match(/seatPickup\(group/g) ?? []).length, 2);
});

test('fake GPS words: mocked at 0 m says so; far says the distance', async () => {
  assert.equal(A.warningText(0, true), 'Your GPS looks fake.');
  assert.equal(A.warningText(300, false), "You're 300 m from the pickup.");
  const asked = [];
  await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => fixAt(0, { mocked: true }), send: async () => {}, ask: async (d, m) => { asked.push([Math.round(d), m]); return 'go'; } });
  assert.deepEqual(asked, [[0, true]]);
  const far = [];
  await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => fixAt(300), send: async () => {}, ask: async (d, m) => { far.push(m); return 'go'; } });
  assert.deepEqual(far, [false]);
});

test('a pickup at 0,0 (or not a number) is no pickup: no warning, no fields', async () => {
  for (const bad of [{ lat: 0, lng: 0 }, { lat: NaN, lng: 3 }, { lat: 6, lng: Infinity }]) {
    const r = await run(fixAt(5000), 'go', bad);
    assert.deepEqual(r.sent, [undefined]);
    assert.equal(r.asked.length, 0);
  }
  // a real pickup with one zero coordinate is still a pickup
  assert.equal((await run(fixAt(5000), 'go', { lat: 0, lng: 3.35 })).asked.length, 1);
});

test('NaN or Infinity accuracy counts as 0 in the threshold', () => {
  assert.equal(A.needsWarning(101, NaN, false), true);
  assert.equal(A.needsWarning(101, Infinity, false), true);
  assert.equal(A.needsWarning(100, NaN, false), false);
  assert.equal(A.needsWarning(120, 20, false), false);
});
