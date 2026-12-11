/**
 * Regression: every real cancel reason in use today still reaches the driver word for word.
 * The lists are read from the backend sources and the rider app, so a changed list is seen here.
 *
 *   node --test __tests__/cancel-copy-live-reasons.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const GW = join(projectRoot, '..', 'Wheelers-Backend', 'apps', 'api-gateway');
const HAVE_BACKEND = existsSync(GW);
const NO_BACKEND = `the Wheelers-Backend repo is not next to this one (${GW}); backend-reading checks skipped`;
const bundleDir = mkdtempSync(join(tmpdir(), 'wheelers-cancel-live-'));
let driverCancelNotice, cancelAlertFor;
try {
  const outFile = join(bundleDir, 'bundle.cjs');
  execFileSync('npx', ['esbuild', join(projectRoot, 'lib/cancel-copy.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
  ({ driverCancelNotice, cancelAlertFor } = createRequire(import.meta.url)(outFile));
} finally {
  rmSync(bundleDir, { recursive: true, force: true });
}

const read = (p) => readFileSync(p, 'utf8');
/** The quoted strings inside the first `[ ... ]` or `{ ... }` after `marker`. */
function strings(src, marker, close) {
  const at = src.indexOf(marker);
  assert.ok(at >= 0, `${marker} not found`);
  const end = src.indexOf(close, at);
  const body = src.slice(at, end);
  const out = [];
  for (const m of body.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)) out.push((m[1] ?? m[2]).replace(/\\'/g, "'"));
  return out;
}

const ridePage = HAVE_BACKEND ? read(join(GW, 'src/http/ride-page.route.ts')) : '';
const RIDE = !HAVE_BACKEND ? [] : strings(ridePage, 'export const RIDE_CANCEL_REASONS = [', '] as const');
const SEARCH = !HAVE_BACKEND ? [] : strings(ridePage, 'export const SEARCH_CANCEL_REASONS = [', '] as const');
const BOT = !HAVE_BACKEND ? [] : strings(read(join(GW, 'src/whatsapp/parse.ts')), 'export const CANCELLATION_REASONS', '};').filter((s) => !/^\d$/.test(s) && !s.startsWith('string'));
const FORM = !HAVE_BACKEND ? [] : strings(read(join(GW, 'src/whatsapp-flows/offers-form-flow.ts')), 'const CANCEL_REASONS', '};').filter((s) => !/^\d$/.test(s) && !s.startsWith('string'));
const appSrc = read(join(projectRoot, 'app/rider-cancel.tsx'));
const APP = [...new Set([
  ...strings(appSrc, 'const REASONS_MATCHED = [', '];'),
  ...strings(appSrc, 'const REASONS_SEARCHING = [', '];'),
])];

const said = (words) => ({ title: 'The rider cancelled', body: `The rider cancelled this trip. They said: “${words}”` });
const quiet = { title: 'The rider cancelled', body: 'The rider cancelled this trip. You can keep taking other requests.' };

test('the lists were read from the sources and are not empty', { skip: !HAVE_BACKEND && NO_BACKEND }, () => {
  assert.deepEqual(RIDE, ['Long waiting time', 'Wrong pickup or destination', 'Driver is not moving', 'Driver asked me to cancel', 'My plans changed', 'Other reason']);
  assert.deepEqual(SEARCH, ["It's taking too long to find a driver", 'The prices are too high', 'Wrong pickup or destination', 'I found another ride', 'My plans changed', 'Other reason']);
  assert.deepEqual(BOT, ['Long waiting time', 'Wrong pickup or destination', 'Accidental request']);
  assert.deepEqual(FORM, BOT);
});

test('the rider app lists were read from app/rider-cancel.tsx', () => {
  assert.ok(APP.length >= 9, 'rider app sentences');
});

for (const [name, list] of [['ride page RIDE_CANCEL_REASONS', RIDE], ['ride page SEARCH_CANCEL_REASONS', SEARCH], ['bot CANCELLATION_REASONS', BOT], ['offers-form CANCEL_REASONS', FORM], ['rider app lists', APP]]) {
  test(`${name}: every sentence shows exactly as before`, { skip: !HAVE_BACKEND && name !== 'rider app lists' && NO_BACKEND }, () => {
    for (const reason of list) {
      assert.deepEqual(driverCancelNotice({ reason, cancelledBy: 'rider' }), said(reason), reason);
      assert.deepEqual(driverCancelNotice({ reason }), said(reason), `${reason} (no cancelledBy)`);
      assert.deepEqual(cancelAlertFor({ currentRide: { rideId: 'r1' } }, { rideId: 'r1', reason, cancelledBy: 'rider' }), said(reason), `${reason} (alert gate)`);
    }
  });
}

test('ride page "Other: their own words" and the app\'s own "Other" text show as typed', () => {
  assert.deepEqual(driverCancelNotice({ reason: 'Other: my phone died', cancelledBy: 'rider' }), said('Other: my phone died'));
  assert.deepEqual(driverCancelNotice({ reason: 'my phone died', cancelledBy: 'rider' }), said('my phone died'));
  const at140 = `Other: ${'x'.repeat(133)}`;
  assert.deepEqual(driverCancelNotice({ reason: at140, cancelledBy: 'rider' }), said(at140));
  assert.equal(Array.from(at140).length, 140, 'the rider app caps its own words at 140');
});

test('the app\'s own words keep punctuation, accents and emoji', () => {
  for (const reason of ["Don't need it, thanks!", 'Dem no dey come 😀', 'Mo ti yí ọkàn pa dà', 'It costs ₦5,000 — too much']) {
    assert.deepEqual(driverCancelNotice({ reason, cancelledBy: 'rider' }), said(reason));
  }
});

test('server codes from the rider: the no-reason wording', () => {
  for (const reason of ['rider_cancelled', 'rider_editing_route']) {
    assert.deepEqual(driverCancelNotice({ reason, cancelledBy: 'rider' }), quiet, reason);
    assert.deepEqual(cancelAlertFor({ currentRide: { rideId: 'r1' } }, { rideId: 'r1', reason, cancelledBy: 'rider' }), quiet, `${reason} via gate`);
  }
});

test('the server codes in the backend sources are still the ones tested', { skip: !HAVE_BACKEND && NO_BACKEND }, () => {
  assert.match(read(join(GW, 'src/whatsapp/stages/in-ride.ts')), /reason: 'rider_editing_route'/);
  assert.match(read(join(GW, 'src/whatsapp/stages/location-pin.ts')), /reason: 'rider_editing_route'/);
  assert.match(read(join(GW, 'src/kafka/consumer.ts')), /reason: 'rider_cancelled', cancelledBy: 'rider'/);
});

test('system cancels show their sentences', () => {
  const sys = (reason) => driverCancelNotice({ reason, cancelledBy: 'system' });
  assert.deepEqual(sys('The rider didn\'t show up.'), { title: 'Trip cancelled', body: 'They said: “The rider didn\'t show up.”' });
  assert.deepEqual(sys('rider_no_show'), { title: 'Trip cancelled', body: "The rider didn't show up." });
  assert.deepEqual(sys('payment_failed'), { title: 'Trip cancelled', body: "The rider's payment didn't go through." });
  assert.deepEqual(sys(undefined), { title: 'Trip cancelled', body: 'This trip was cancelled. You can keep taking other requests.' });
  assert.deepEqual(sys('some_new_code'), { title: 'Trip cancelled', body: 'This trip was cancelled. You can keep taking other requests.' });
});

test('driver cancels: no alert', () => {
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled', cancelledBy: 'driver' }), null);
  assert.equal(driverCancelNotice({ reason: 'anything', cancelledBy: 'driver' }), null);
  assert.equal(driverCancelNotice({ cancelledBy: 'driver' }), null);
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled' }), null);
});

test('old payloads with no cancelledBy: codes are mapped as before', () => {
  assert.deepEqual(driverCancelNotice({ reason: 'rider_no_show' }), { title: 'The rider cancelled', body: "The rider cancelled this trip. The rider didn't show up." });
  assert.equal(driverCancelNotice({ reason: 'driver_no_show' }).body, "The rider cancelled this trip. The trip was cancelled because you didn't reach the pickup.");
  assert.equal(driverCancelNotice({ reason: 'timeout' }).body, 'The rider cancelled this trip. The trip timed out.');
  assert.equal(driverCancelNotice({ reason: 'payment_failed' }).body, "The rider cancelled this trip. The rider's payment didn't go through.");
  assert.deepEqual(driverCancelNotice({ reason: 'rider_cancelled' }), quiet);
  assert.deepEqual(driverCancelNotice({ reason: 'rider_editing_route' }), quiet);
  assert.deepEqual(driverCancelNotice({}), quiet);
  assert.deepEqual(driverCancelNotice({ reason: '' }), quiet);
});

test('real Yoruba and Pidgin words, composed or with separate marks, show as typed', () => {
  const decomposed = 'ọ́ ti pari, ẹ ṣé'; // ọ́ and ẹ as base + marks (at most 2 marks)
  for (const reason of ['Mo ti yí ọkàn pa dà, ẹ ṣé', 'Abeg I no need am again, e don tey', 'Wahala dey, driver no dey move', 'Ẹ jọ̀wọ́, mo fẹ́ fagilé', decomposed]) {
    assert.deepEqual(driverCancelNotice({ reason, cancelledBy: 'rider' }), said(reason), reason);
  }
});

test('emoji sequences a rider types are kept whole (ZWJ family, skin tone, flag)', () => {
  for (const reason of ['Family emergency 👨‍👩‍👧', 'Sorry 🙏🏾 plans changed', 'Back to 🇳🇬 today']) {
    assert.deepEqual(driverCancelNotice({ reason, cancelledBy: 'rider' }), said(reason), reason);
  }
});

test('a rider\'s own words with quotes: the quote is a plain apostrophe, nothing else changes', () => {
  assert.deepEqual(driverCancelNotice({ reason: 'He said "come now" and I did not see him', cancelledBy: 'rider' }), said("He said 'come now' and I did not see him"));
  assert.deepEqual(driverCancelNotice({ reason: 'He said “come now”', cancelledBy: 'rider' }), said("He said 'come now'"));
  assert.deepEqual(driverCancelNotice({ reason: "Don't need it, it's late", cancelledBy: 'rider' }), said("Don't need it, it's late"));
});

test('ride page "Other: words" with the page\'s 200 characters of words is cut at 140 with an ellipsis (the 140 cap, on purpose)', () => {
  const long = `Other: ${'w'.repeat(200)}`;
  const body = driverCancelNotice({ reason: long, cancelledBy: 'rider' }).body;
  assert.equal(body, `The rider cancelled this trip. They said: “${'Other: ' + 'w'.repeat(133)}…”`);
});

test('a full 140-character rider app text shows whole', () => {
  const words = 'ab '.repeat(46) + 'ab'; // 140 characters
  assert.equal(Array.from(words).length, 140);
  assert.deepEqual(driverCancelNotice({ reason: words, cancelledBy: 'rider' }), said(words));
});

// Emoji Nigerian riders use, including recent ones (Unicode 13 to 15) that an old Unicode table may not know.
export const COMMON_EMOJI = ['🙏🏾', '😂', '🤣', '😭', '🙄', '🤦🏾‍♂️', '🇳🇬', '❤️', '👍🏽', '🥲', '🫠', '🫡', '🥹', '🫶🏾'];

test('common emoji riders use all survive, alone and inside a sentence', () => {
  for (const e of COMMON_EMOJI) {
    assert.deepEqual(driverCancelNotice({ reason: e, cancelledBy: 'rider' }), said(e), e);
    assert.deepEqual(driverCancelNotice({ reason: `Abeg ${e} I no need am`, cancelledBy: 'rider' }), said(`Abeg ${e} I no need am`), e);
  }
  const all = COMMON_EMOJI.join(' ');
  assert.deepEqual(driverCancelNotice({ reason: all, cancelledBy: 'rider' }), said(all));
});
