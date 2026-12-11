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
  assert.match(arr, /arrival\.check\(\s*ride\.pickup,\s*async \(geo\) => \{/);
  assert.ok(arr.includes('onSubmit={(code) => startTrip(ride.rideId, code || undefined, { geo: startGeoRef.current })}'));
  assert.ok(arr.includes('await startTrip(ride.rideId, undefined, { startAnyway: true, geo: startGeoRef.current });'));
  assert.match(arr, /loading=\{arrival\.checking \|\| starting \|\| startingAnyway\}/);
  assert.match(nav, /loading=\{arrival\.checking\}/);
  assert.equal((arr.match(/await arrival\.closed\(\)/g) ?? []).length, 1);
  assert.equal((src('app/driver/group-trip.tsx').match(/await arrival\.closed\(\)/g) ?? []).length, 1);
  const g2 = src('app/driver/group-trip.tsx');
  assert.ok(g2.includes('{ geo: startGeoRef.current })'));
  assert.ok(g2.includes('() => { startGeoRef.current = undefined; },'));
  assert.doesNotMatch(g2, /startGeoRef\.current = undefined;\n\s*const sent/);
  assert.match(g2, /seatPickup\(group, seat\.rideId\),\s*async \(geo\) => \{/);
  assert.ok(g2.includes('groupSeat(\'start\', codeFor.rideId, code || undefined, { geo: startGeoRef.current })'));
  assert.equal((g2.match(/loadingTitle="Checking…"/g) ?? []).length, 2);
  assert.ok(src('app/driver/navigation.tsx').includes('loadingTitle="Checking…"'));
  assert.ok(arr.includes("loadingTitle={startingAnyway ? undefined : 'Checking…'}"));
  assert.ok(src('components/app-button.tsx').includes("loading ? (loadingTitle ?? 'Submitting…') : title"));
  assert.match(arr, /key=\{codeSheetKey\}/);
  assert.match(g2, /key=\{codeKey\}/);
  const w = src('components/ArrivalWarning.tsx');
  assert.match(arr, /\(\) => \{ startGeoRef\.current = undefined; \}/);
  assert.doesNotMatch(arr, /startGeoRef\.current = undefined;\n\s*const sent/);
  assert.match(w, /accessibilityViewIsModal/);
  assert.match(w, /accessibilityRole="header"/);
  assert.match(w, /accessible=\{false\} importantForAccessibility="no"/);
  assert.match(w, /onDismiss=\{onDismiss\}/);
  assert.match(src('lib/use-arrival-guard.tsx'), /waitForWarningClosed\(\{\s*warned,\s*platform: Platform\.OS/);
  const grp = src('app/driver/group-trip.tsx');
  assert.equal((grp.match(/seatPickup\(group/g) ?? []).length, 2);
});

test('fake GPS words: mocked at 0 m says so; far says the distance', async () => {
  assert.equal(A.warningText(0, true), 'Your GPS looks fake. Turn it off.');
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

test('one check at a time: a second tap returns false and never calls onBegin', async () => {
  const busy = { current: false };
  let begins = 0;
  let release;
  const first = A.guardedCheck(busy, () => { begins++; }, () => new Promise((r) => { release = () => r(true); }));
  const second = await A.guardedCheck(busy, () => { begins++; }, async () => true);
  assert.equal(second, false);
  assert.equal(begins, 1);
  release();
  assert.equal(await first, true);
  assert.equal(busy.current, false);
  // free again afterwards, and also after a throw
  await assert.rejects(A.guardedCheck(busy, undefined, async () => { throw new Error('x'); }), /x/);
  assert.equal(busy.current, false);
  assert.equal(await A.guardedCheck(busy, () => { begins++; }, async () => true), true);
  assert.equal(begins, 2);
});

test('close wait: platform timings', () => {
  assert.equal(A.closeWaitMs('ios'), 1500);
  assert.equal(A.closeWaitMs('android'), 400);
  assert.ok(A.closeWaitMs('ios') >= 1500);
});

const closer = (over = {}) => {
  const h = { dismiss: null, hidden: null };
  const p = A.waitForWarningClosed({
    warned: true, platform: 'android', waitMs: 30,
    onDismiss: (d) => { h.dismiss = d; },
    whenHidden: (start) => { h.hidden = start; },
    ...over,
  });
  return { h, p };
};
const settles = async (p, ms) => Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);

test('close wait: no warning shown resolves at once', async () => {
  let registered = false;
  await A.waitForWarningClosed({ warned: false, platform: 'ios', onDismiss: () => { registered = true; }, whenHidden: () => { registered = true; } });
  assert.equal(registered, false);
});

test('close wait: resolves on dismiss, even before the timer would start', async () => {
  const { h, p } = closer({ waitMs: 5000 });
  assert.equal(await settles(p, 20), false);
  h.dismiss();
  assert.equal(await settles(p, 50), true);
});

test('close wait: the timer counts only from when the warning is hidden', async () => {
  const { h, p } = closer({ waitMs: 40 });
  assert.equal(await settles(p, 120), false); // never hidden, never dismissed: still waiting
  h.hidden();
  assert.equal(await settles(p, 15), false);
  assert.equal(await settles(p, 200), true);
});

test('close wait: iOS waits the long safety, Android the short one', async () => {
  const ios = closer({ platform: 'ios', waitMs: undefined });
  ios.h.hidden();
  assert.equal(await settles(ios.p, 600), false); // android timing (400) would be done
  const and = closer({ platform: 'android', waitMs: undefined });
  and.h.hidden();
  assert.equal(await settles(and.p, 800), true);
});

test('non-finite fix coordinates are no fix', async () => {
  for (const bad of [{ lat: NaN, lng: 3.3 }, { lat: 6.6, lng: Infinity }]) {
    const r = await run({ ...fixAt(5000), ...bad }, 'go');
    assert.deepEqual(r.sent, [undefined]);
    assert.equal(r.asked.length, 0);
  }
});
