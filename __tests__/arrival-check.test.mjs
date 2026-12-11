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
    pickup, now: () => AT + 2500,
    readFix: async () => (fix ? { fix } : null),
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
    readFix: async () => ({ fix: fixAt(300) }),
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
  assert.deepEqual(Object.keys(g).sort(), ['accuracyM', 'far', 'fixAgeMs', 'fixAt', 'lat', 'lng', 'mocked']);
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

test('no fix: sent with geo none (error), no warning', async () => {
  const r = await run(null);
  assert.equal(r.asked.length, 0);
  assert.deepEqual(r.sent, [{ none: 'error' }]);
  // a fix reader that throws is the same
  const sent = [];
  await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => { throw new Error('x'); }, send: async (g) => sent.push(g), ask: async () => 'go' });
  assert.deepEqual(sent, [{ none: 'error' }]);
});

test('no pickup known: sent without location, no warning', async () => {
  const r = await run(fixAt(5000), 'go', null);
  assert.deepEqual(r.sent, [undefined]);
  assert.equal(r.asked.length, 0);
});

test('a failing send is thrown to the caller', async () => {
  await assert.rejects(
    A.runArrivalCheck({ pickup: PICKUP, readFix: async () => ({ fix: fixAt(10) }), send: async () => { throw new Error('offline'); }, ask: async () => 'here' }),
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

test('fix reading: fresh wins; slow fresh falls back to a last fix under 15 s; older is none', async () => {
  const fresh = fixAt(0);
  const last = (age, acc = 50) => ({ ...fixAt(0), at: AT - age, accuracyM: acc });
  const now = () => AT;
  const never = () => new Promise(() => {});
  assert.deepEqual(await A.readArrivalFix({ getFresh: async () => fresh, getLast: async () => null, now }), { fix: fresh });
  const l = last(10_000);
  assert.deepEqual(await A.readArrivalFix({ getFresh: never, getLast: async () => l, now, waitMs: 20 }), { fix: l });
  assert.deepEqual(await A.readArrivalFix({ getFresh: never, getLast: async () => last(16_000), now, waitMs: 20 }), { none: 'timeout' });
  assert.deepEqual(await A.readArrivalFix({ getFresh: async () => { throw new Error('off'); }, getLast: async () => null, now }), { none: 'error' });
  assert.equal(A.FRESH_FIX_WAIT_MS, 8000);
});

test('fix reading: a last fix under 5 s old and within 30 m is taken at once, without waiting for the fresh one', async () => {
  const now = () => AT;
  const never = () => new Promise(() => {});
  const good = { ...fixAt(0), at: AT - 4000, accuracyM: 25 };
  assert.deepEqual(await A.readArrivalFix({ getFresh: never, getLast: async () => good, now, waitMs: 5000 }), { fix: good });
  // too old, too loose, or no accuracy: the fresh one is waited for
  for (const l of [{ ...good, at: AT - 6000 }, { ...good, accuracyM: 31 }, { ...good, accuracyM: null }]) {
    const fresh = fixAt(7);
    const slowFresh = () => new Promise((r) => setTimeout(() => r(fresh), 60));
    assert.deepEqual(await A.readArrivalFix({ getFresh: slowFresh, getLast: async () => l, now, waitMs: 2000 }), { fix: fresh });
  }
});

test('fix reading: the reason when there is none (denied, off, timeout, error)', async () => {
  const now = () => AT;
  const never = () => new Promise(() => {});
  const base = { getLast: async () => null, now, waitMs: 20 };
  assert.deepEqual(await A.readArrivalFix({ ...base, getFresh: never, whyNone: async () => 'denied' }), { none: 'denied' });
  assert.deepEqual(await A.readArrivalFix({ ...base, getFresh: never, whyNone: async () => 'off' }), { none: 'off' });
  assert.deepEqual(await A.readArrivalFix({ ...base, getFresh: never, whyNone: async () => null }), { none: 'timeout' });
  assert.deepEqual(await A.readArrivalFix({ ...base, getFresh: async () => { throw new Error('x'); }, whyNone: async () => null }), { none: 'error' });
  assert.deepEqual(await A.readArrivalFix({ ...base, getFresh: never, whyNone: async () => { throw new Error('x'); } }), { none: 'timeout' });
});

test('payload shapes: fix fields flat with fixAgeMs; no fix is geo:{none}; no pickup adds nothing', async () => {
  const r = await run(fixAt(300, { accuracyM: 12 }), 'here');
  assert.equal(r.sent[0].fixAgeMs, 2500);
  assert.deepEqual(A.geoPayload(r.sent[0]), r.sent[0]);
  assert.deepEqual(A.geoPayload({ none: 'denied' }), { geo: { none: 'denied' } });
  assert.deepEqual(A.geoPayload(undefined), {});
  const noPickup = await run(fixAt(5000), 'go', null);
  assert.deepEqual(noPickup.sent, [undefined]);
});

test('the ride is checked right before sending: a changed ride sends nothing', async () => {
  for (const [fix, choice] of [[fixAt(10), 'here'], [fixAt(300), 'here'], [null, 'here']]) {
    const sent = [];
    const ok = await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => (fix ? { fix } : null), send: async (g) => sent.push(g), ask: async () => choice, stillCurrent: () => false });
    assert.equal(ok, false);
    assert.equal(sent.length, 0);
  }
  // and no pickup too
  const sent = [];
  assert.equal(await A.runArrivalCheck({ pickup: null, readFix: async () => null, send: async (g) => sent.push(g), ask: async () => 'here', stillCurrent: () => false }), false);
  assert.equal(sent.length, 0);
  // the ride changes while the warning is open
  let live = true;
  const sent2 = [];
  const ok = await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => ({ fix: fixAt(300) }), send: async (g) => sent2.push(g), ask: async () => { live = false; return 'here'; }, stillCurrent: () => live });
  assert.equal(ok, false);
  assert.equal(sent2.length, 0);
});

test('wiring: both messages carry the fields; every send point asks first; face gate untouched', () => {
  const s = src('lib/driver-session.tsx');
  assert.match(s, /sendEnvelope\('ride:arrived', \{ rideId, \.\.\.geoPayload\(geo\) \}\)/);
  assert.match(s, /sendEnvelope\('ride:arrived', \{ rideId: seat\.rideId, \.\.\.geoPayload\(options\?\.geo\) \}\)/);
  assert.equal((s.match(/\.\.\.geoPayload\(options\?\.geo\)/g) ?? []).length, 3); // start, group start, group arrive
  const nav = src('app/driver/navigation.tsx');
  assert.match(nav, /arrival\.check\(ride\.pickup, \(geo\) => arriveAtPickup\(ride\.rideId, geo\), \{\s*key: `arrive:\$\{ride\.rideId\}`,\s*stillCurrent:/);
  assert.ok(nav.indexOf("faceDue") < nav.indexOf('arrival.check'));
  assert.match(nav, /if \(faceDue\) \{\s*router\.push\('\/driver\/face-check' as Href\);\s*return;\s*\}/);
  const arr = src('app/driver/arrived.tsx');
  assert.match(arr, /arrival\.check\(\s*ride\.pickup,\s*async \(geo\) => \{/);
  assert.ok(arr.includes('onSubmit={(code) => startTrip(ride.rideId, code || undefined, { geo: startGeoRef.current })}'));
  assert.ok(arr.includes('() => startTrip(ride.rideId, undefined, { startAnyway: true, geo: startGeoRef.current })));'));
  assert.match(arr, /loading=\{arrival\.checking \|\| starting\}/);
  assert.match(nav, /loading=\{arrival\.checking\}/);
  assert.doesNotMatch(arr + src('app/driver/group-trip.tsx') + src('lib/use-arrival-guard.tsx'), /arrival\.closed|waitForWarningClosed|codeSheetKey|codeKey/);
  const g2 = src('app/driver/group-trip.tsx');
  assert.ok(g2.includes('geo: startGeoRef.current[seat.rideId]'));
  assert.ok(g2.includes('onBegin: () => { startGeoRef.current[seat.rideId] = undefined; }'));
  assert.ok(g2.includes('stillCurrent: seatStillOpen(seat.rideId)'));
  assert.ok(g2.includes('stillCurrent: seatStillOpen(next.seat.rideId)'));
  assert.doesNotMatch(g2, /startGeoRef\.current = /);
  assert.match(g2, /seatPickup\(group, seat\.rideId\),\s*async \(geo\) => \{/);
  assert.ok(g2.includes('groupSeat(\'start\', codeFor.rideId, code || undefined, { geo: startGeoRef.current[codeFor.rideId] })'));
  assert.equal((g2.match(/loadingTitle=\{checking \? 'Checking…' : undefined\}/g) ?? []).length, 1);
  assert.equal((g2.match(/loadingTitle=\{checking \? 'Checking…' : 'Starting…'\}/g) ?? []).length, 1);
  assert.match(g2, /checking=\{arrival\.checking\}/);
  assert.ok(src('app/driver/navigation.tsx').includes('loadingTitle="Checking…"'));
  assert.ok(arr.includes('loadingTitle="Starting…"'));
  assert.ok(src('components/app-button.tsx').includes("loading ? (loadingTitle ?? 'Submitting…') : title"));
  assert.match(arr, /if \(startingRef\.current\) return;\s*\n[^\n]*\n\s*startingRef\.current = true;/);
  assert.ok(nav.includes('stillCurrent: () => rideStillOpen(sessionRef.current, ride.rideId)'));
  assert.ok(arr.includes('stillCurrent: () => rideStillOpen(sessionRef.current, ride.rideId)'));
  assert.match(arr, /onBegin: \(\) => \{ startGeoRef\.current = undefined; \}/);
  assert.match(arr, /stillCurrent:/);
  const w = src('components/ArrivalWarning.tsx');
  assert.doesNotMatch(arr, /startGeoRef\.current = undefined;\n\s*const sent/);
  assert.match(w, /accessibilityViewIsModal/);
  assert.match(w, /accessibilityRole="header"/);
  assert.match(w, /accessible=\{false\} importantForAccessibility="no"/);
  assert.doesNotMatch(w, /<Modal/);
  assert.ok(w.includes('paddingBottom: theme.spacing.xl + insets.bottom'));
  assert.match(w, /BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{\s*if \(!locked\) onGo\(\);\s*return true;/);
  assert.ok(w.includes("loading={answered === 'here'} loadingTitle=\"Sending…\""));
  assert.ok(w.includes('<AppButton title="Go to pickup" onPress={onGo} disabled={locked} />'));
  assert.ok(w.includes('title="I\'m here"') || w.includes("title=\"I'm here\""));
  assert.ok(src('lib/use-arrival-guard.tsx').includes('setAnswered(choice)'));
  assert.match(src('lib/location.tsx'), /within\(Location\.getForegroundPermissionsAsync\(\), null, 2_000\)/);
  assert.match(src('lib/location.tsx'), /within\(Location\.hasServicesEnabledAsync\(\), true, 2_000\)/);
  assert.doesNotMatch(src('lib/arrival-check.ts'), /\n[ \t]+\n/);
  assert.match(w, /no-hide-descendants/);
  const guard = src('lib/use-arrival-guard.tsx');
  assert.match(guard, /if \(!focused\) answerRef\.current\?\.\('go'\)/);
  assert.match(guard, /useEffect\(\(\) => \(\) => answerRef\.current\?\.\('go'\), \[\]\)/);
  const sess = src('lib/driver-session.tsx');
  assert.ok(sess.includes("prev.currentRide?.rideId === rideId ? { ...prev, status: 'arrived' } : prev"));
  assert.equal((sess.match(/geoPayload\(/g) ?? []).length, 4);
  const loc = src('lib/location.tsx');
  assert.match(loc, /mayShowUserSettingsDialog: false/);
  assert.match(loc, /Number\.isFinite\(p\.timestamp\)/);
  const grp = src('app/driver/group-trip.tsx');
  assert.equal((grp.match(/seatPickup\(group/g) ?? []).length, 2);
});

test('fake GPS words: mocked at 0 m says so; far says the distance', async () => {
  assert.equal(A.warningText(0, true), 'Your GPS looks fake. Turn it off.');
  assert.equal(A.warningText(300, false), "You're 300 m from the pickup.");
  const asked = [];
  await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => ({ fix: fixAt(0, { mocked: true }) }), send: async () => {}, ask: async (d, m) => { asked.push([Math.round(d), m]); return 'go'; } });
  assert.deepEqual(asked, [[0, true]]);
  const far = [];
  await A.runArrivalCheck({ pickup: PICKUP, readFix: async () => ({ fix: fixAt(300) }), send: async () => {}, ask: async (d, m) => { far.push(m); return 'go'; } });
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

test('non-finite fix coordinates are no fix', async () => {
  for (const bad of [{ lat: NaN, lng: 3.3 }, { lat: 6.6, lng: Infinity }]) {
    const r = await run({ ...fixAt(5000), ...bad }, 'go');
    assert.deepEqual(r.sent, [{ none: 'error' }]);
    assert.equal(r.asked.length, 0);
  }
});

// ---- round 6: time limits ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
test('within: fast value, slow gives fallback, failure gives fallback, timer cleared', async () => {
  assert.equal(await A.within(Promise.resolve(7), 0, 50), 7);
  assert.equal(await A.within(sleep(200).then(() => 7), 0, 20), 0);
  assert.equal(await A.within(Promise.reject(new Error('x')), 5, 50), 5);
  // a fast one must not leave a pending timer (the test process would hang otherwise; checked by the suite ending)
  const t0 = Date.now();
  await A.within(Promise.resolve(1), 0, 5_000);
  assert.ok(Date.now() - t0 < 1_000);
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  const before = timers();
  await A.within(Promise.resolve(1), 0, 5_000);
  await A.sendWithin(Promise.resolve(1), 5_000);
  assert.equal(timers(), before, 'no timer left running');
});
test('sendWithin: value passes, slow throws a developer-shaped error, failure passes through', async () => {
  assert.equal(await A.sendWithin(Promise.resolve('ok'), 50), 'ok');
  await assert.rejects(A.sendWithin(sleep(200), 20), /websocket/);
  await assert.rejects(A.sendWithin(Promise.reject(new Error('boom')), 50), /boom/);
  assert.equal(A.ARRIVAL_SEND_LIMIT_MS, 15_000);
});
test('wiring: guard wraps send, stable handlers, a11y focus, no live region, button state, location uses within', () => {
  const g = src('lib/use-arrival-guard.tsx');
  assert.match(g, /return sendWithin\(sendOnce\(sentRef\.current/);
  assert.match(g, /const onGo = useCallback/);
  assert.match(g, /const onHere = useCallback/);
  const w = src('components/ArrivalWarning.tsx');
  assert.match(w, /sendAccessibilityEvent\(headerRef\.current, 'focus'\)/);
  assert.match(w, /clearTimeout\(timer\)/);
  assert.doesNotMatch(w, /accessibilityLiveRegion/);
  assert.doesNotMatch(w, /announceForAccessibility|Platform/);
  assert.match(src('components/app-button.tsx'), /accessibilityState=\{\{ disabled: !!isDisabled, busy: !!loading \}\}/);
  const l = src('lib/location.tsx');
  assert.match(l, /within\(Location\.getLastKnownPositionAsync\(\{ maxAge \}\), null, 3_000\)/);
  assert.doesNotMatch(l, /setTimeout\(\(\) => resolve\((null|fallback)\)/);
});

test('sendOnce: only a pending send is reused; a settled one never blocks a retry', async () => {
  const ref = new Map();
  let calls = 0;
  let release;
  const slow = () => { calls++; return new Promise((r) => { release = r; }); };
  const a = A.sendOnce(ref, 'arrive:r1', slow);
  const b = A.sendOnce(ref, 'arrive:r1', slow); // retap while pending
  assert.equal(calls, 1);
  release(); await Promise.all([a, b]);
  const fast = () => { calls++; return Promise.resolve(); };
  await A.sendOnce(ref, 'arrive:r1', fast); // already succeeded: sends again
  assert.equal(calls, 2);
  await A.sendOnce(ref, 'arrive:r2', fast); // other ride
  await A.sendOnce(ref, 'start:r2', fast); // other action
  assert.equal(calls, 4);
  const bad = () => { calls++; return Promise.reject(new Error('x')); };
  await assert.rejects(A.sendOnce(ref, 'arrive:r3', bad));
  await A.sendOnce(ref, 'arrive:r3', fast); // retry after failure sends fresh
  assert.equal(calls, 6);
  await A.sendOnce(ref, undefined, fast); await A.sendOnce(ref, undefined, fast); // no key: always sends
  assert.equal(calls, 8);
});
test('sendOnce: a different key while one is pending sends fresh', async () => {
  const ref = new Map();
  let calls = 0;
  const hang = () => { calls++; return new Promise(() => {}); };
  void A.sendOnce(ref, 'arrive:r1', hang);
  void A.sendOnce(ref, 'arrive:r2', hang);
  void A.sendOnce(ref, 'start:r2', hang);
  assert.equal(calls, 3);
});
test('sendOnce: trip-code start (no-op send), then a retap still stores the geo', async () => {
  const ref = new Map();
  const stored = [];
  const noop = (geo) => () => { stored.push(geo); return Promise.resolve(); }; // like arrived.tsx: store geo, send nothing
  await A.sendOnce(ref, 'start:r1', noop('g1'));
  await A.sendOnce(ref, 'start:r1', noop('g2'));
  assert.deepEqual(stored, ['g1', 'g2']);
});
test('sendOnce wiring: guard uses it, screens pass a key per action, ride and seat', () => {
  assert.match(src('lib/use-arrival-guard.tsx'), /sendWithin\(sendOnce\(sentRef\.current, options\?\.key, \(\) => send\(geo\)\)\)/);
  assert.match(src('app/driver/navigation.tsx'), /key: `arrive:\$\{ride\.rideId\}`/);
  assert.match(src('app/driver/arrived.tsx'), /key: `start:\$\{ride\.rideId\}`/);
  const gt = src('app/driver/group-trip.tsx');
  assert.match(gt, /key: `start:\$\{seat\.rideId\}`/);
  assert.match(gt, /key: `arrive:\$\{next\.seat\.rideId\}`/);
});

// ---- round 9
test('L2: sendOnce keeps one pending send per key, so group seats do not evict each other', () => {
  const pending = new Map();
  let calls = 0;
  const hang = () => { calls++; return new Promise(() => {}); };
  void A.sendOnce(pending, 'arrive:s1', hang);
  void A.sendOnce(pending, 'arrive:s2', hang);
  void A.sendOnce(pending, 'arrive:s1', hang); // s1 still reused after s2 went in
  void A.sendOnce(pending, 'arrive:s2', hang);
  assert.equal(calls, 2);
});
test('M1: rideStillOpen only needs the same ride, not finished, not on the trip', () => {
  const live = (rideId, status) => ({ currentRide: rideId ? { rideId } : null, status });
  for (const st of ['offered', 'online', 'navigating', 'arrived']) assert.equal(A.rideStillOpen(live('r1', st), 'r1'), true, st);
  for (const st of ['active', 'completed']) assert.equal(A.rideStillOpen(live('r1', st), 'r1'), false, st);
  assert.equal(A.rideStillOpen(live('r2', 'arrived'), 'r1'), false);
  assert.equal(A.rideStillOpen(live(null, 'arrived'), 'r1'), false);
});
test('M1: a stale ride calls onStale once and sends nothing; Go to pickup does not', async () => {
  let stale = 0;
  const sent = [];
  const base = { pickup: PICKUP, readFix: async () => ({ fix: fixAt(0) }), send: async (g) => { sent.push(g); }, ask: async () => 'here', now: () => AT + 1 };
  assert.equal(await A.runArrivalCheck({ ...base, stillCurrent: () => false, onStale: () => { stale++; } }), false);
  assert.equal(stale, 1);
  assert.equal(sent.length, 0);
  const far = { ...base, readFix: async () => ({ fix: fixAt(500) }) };
  assert.equal(await A.runArrivalCheck({ ...far, ask: async () => 'go', onStale: () => { stale++; } }), false);
  assert.equal(stale, 1, 'go is not stale');
  assert.equal(await A.runArrivalCheck({ ...far, ask: async () => 'here', stillCurrent: () => false, onStale: () => { stale++; } }), false);
  assert.equal(stale, 2, 'stale after the card too');
});
test('L4: a fresh fix with NaN coordinates does not win; the last-known fix is used', async () => {
  const now = () => AT;
  const nan = { ...fixAt(0), lat: NaN };
  const last = { ...fixAt(3), at: AT - 8_000 };
  assert.deepEqual(await A.readArrivalFix({ getFresh: async () => nan, getLast: async () => last, now }), { fix: last });
  assert.deepEqual(await A.readArrivalFix({ getFresh: async () => nan, getLast: async () => null, now, whyNone: async () => null }), { none: 'timeout' });
});
test('wiring round 9: L1 geo stored first, M2 unfocused never shows, H1 Start trip never locks on startingAnyway', () => {
  const g = src('lib/use-arrival-guard.tsx');
  assert.ok(g.indexOf('options?.onGeo?.(geo)') > -1 && g.indexOf('options?.onGeo?.(geo)') < g.indexOf('sendOnce(sentRef.current'));
  assert.match(g, /!focusedRef\.current \|\| !mountedRef\.current\s*\?\s*Promise\.resolve<ArrivalChoice>\('go'\)/);
  assert.match(g, /onStale: options\?\.onStale/);
  const w = src('components/ArrivalWarning.tsx');
  assert.match(w, /if \(!shown \|\| !focused\) return;/);
  assert.match(g, /mocked: shown\?\.mocked \?\? false,\s*focused,/);
  for (const f of ['app/driver/arrived.tsx', 'app/driver/navigation.tsx', 'app/driver/group-trip.tsx']) {
    const t = src(f);
    assert.match(t, /RIDE_CHANGED_MESSAGE/, f);
    assert.match(t, /syncActiveRide\(\)/, f);
    assert.doesNotMatch(t, /live\.status === 'navigating' \|\| live\.status === 'arrived'/, f);
  }
  for (const f of ['app/driver/arrived.tsx', 'app/driver/navigation.tsx']) {
    assert.match(src(f), /onStale: \(\) => \{\s*if \(soloStaleIsSilent\([^\n]*\) return;\s*Alert\.alert\(RIDE_CHANGED_MESSAGE\);\s*void syncActiveRide\(\);/, f);
  }
  const a = src('app/driver/arrived.tsx');
  assert.match(a, /onGeo: \(geo\) => \{ startGeoRef\.current = geo; \}/);
  assert.match(a, /loading=\{arrival\.checking \|\| starting\} loadingTitle="Starting…"/);
  assert.match(a, /onNo=\{\(\) => \{ setUnpaid\(null\); endAnyway\(\); \}\}/);
  assert.match(a, /setTimeout\(endAnyway, ARRIVAL_SEND_LIMIT_MS\)/);
  assert.match(a, /await sendWithin\(sendOnce\(anywayPendingRef\.current, `anyway:\$\{ride\.rideId\}`, \(\) => startTrip\(ride\.rideId, undefined, \{ startAnyway: true/);
  assert.match(a, /result\.kind === 'refused'\) endAnyway\(\)/);
  assert.match(a, /result\.kind === 'started'\) \{\s*setUnpaid\(null\);\s*endAnyway\(\)/);
  const gt = src('app/driver/group-trip.tsx');
  assert.match(gt, /onNo=\{\(\) => \{ setUnpaid\(null\); endAnyway\(\); \}\}/);
  assert.match(gt, /setTimeout\(endAnyway, ARRIVAL_SEND_LIMIT_MS\)/);
  assert.match(gt, /await sendWithin\(sendOnce\(anywayPendingRef\.current, `anyway:\$\{seat\.rideId\}`, \(\) => groupSeat\('start'/);
  assert.match(gt, /onGeo: \(geo\) => \{ startGeoRef\.current\[seat\.rideId\] = geo; \}/);
  assert.match(gt, /onStale: seatChanged/);
});

// ---- round 10
test('polish: the stale message words', () => {
  assert.equal(A.RIDE_CHANGED_MESSAGE, 'Ride changed. Check your screen.');
});
test('polish: staleIsSilent / soloStaleIsSilent stay quiet when the ride moved on by itself', () => {
  // start: silent once on the trip, completed, cancelled or gone; not silent while still waiting
  for (const st of ['active', 'completed', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']) assert.equal(A.staleIsSilent('start', true, st), true, st);
  for (const st of ['arrived', 'navigating', 'offered', 'ARRIVED', 'DRIVER_EN_ROUTE', undefined]) assert.equal(A.staleIsSilent('start', true, st), false, String(st));
  // arrive: silent once arrived or later
  for (const st of ['arrived', 'active', 'completed', 'ARRIVED', 'IN_PROGRESS', 'CANCELLED']) assert.equal(A.staleIsSilent('arrive', true, st), true, st);
  for (const st of ['navigating', 'offered', 'online', 'DRIVER_EN_ROUTE']) assert.equal(A.staleIsSilent('arrive', true, st), false, st);
  // no ride: silent
  assert.equal(A.staleIsSilent('arrive', false, 'navigating'), true);
  const live = (rideId, status) => ({ currentRide: rideId ? { rideId } : null, status });
  assert.equal(A.soloStaleIsSilent('start', live(null, 'online'), 'r1'), true);
  assert.equal(A.soloStaleIsSilent('start', live('r1', 'active'), 'r1'), true);
  assert.equal(A.soloStaleIsSilent('arrive', live('r1', 'arrived'), 'r1'), true);
  assert.equal(A.soloStaleIsSilent('arrive', live('r2', 'navigating'), 'r1'), false, 'another ride is told');
  assert.equal(A.soloStaleIsSilent('arrive', live('r2', 'active'), 'r1'), false, 'another ride is told');
  assert.equal(A.soloStaleIsSilent('arrive', live('r1', 'offered'), 'r1'), false);
});
test('polish: a slow Yes, start is one send: reused while pending, per ride/seat', () => {
  const pending = new Map();
  let calls = 0;
  const hang = () => { calls++; return new Promise(() => {}); };
  void A.sendOnce(pending, 'anyway:r1', hang);
  void A.sendOnce(pending, 'anyway:r1', hang); // retap after the 15 s free
  assert.equal(calls, 1);
  void A.sendOnce(pending, 'anyway:r2', hang); // another seat
  assert.equal(calls, 2);
});
test('polish wiring: screens use it, Starting words, mounted guard', () => {
  const a = src('app/driver/arrived.tsx');
  const gt = src('app/driver/group-trip.tsx');
  assert.match(a, /sendOnce\(anywayPendingRef\.current, `anyway:\$\{ride\.rideId\}`/);
  assert.match(gt, /sendOnce\(anywayPendingRef\.current, `anyway:\$\{seat\.rideId\}`/);
  assert.match(a, /if \(soloStaleIsSilent\('start', sessionRef\.current, ride\.rideId\)\) return;/);
  assert.match(src('app/driver/navigation.tsx'), /if \(soloStaleIsSilent\('arrive', sessionRef\.current, ride\.rideId\)\) return;/);
  assert.match(gt, /staleIsSilent\(action, Boolean\(live\), seat\?\.status\)/);
  assert.match(gt, /seatChanged\('start', seat\.rideId\)/);
  assert.match(gt, /seatChanged\('arrive', next\.seat\.rideId\)/);
  assert.match(gt, /loadingTitle=\{checking \? 'Checking…' : 'Starting…'\}/);
  const g = src('lib/use-arrival-guard.tsx');
  assert.match(g, /mountedRef\.current = false/);
  assert.match(g, /!focusedRef\.current \|\| !mountedRef\.current/);
});
