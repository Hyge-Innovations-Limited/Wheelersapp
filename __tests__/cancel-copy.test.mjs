/**
 * A cancelled trip, as the driver reads it: words, never a code — and no alert
 * at all when the driver cancelled it themselves.
 *
 *   node --test __tests__/cancel-copy.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const bundleDir = mkdtempSync(join(tmpdir(), 'wheelers-cancel-copy-'));
let driverCancelNotice, cancelAlertFor;
try {
  const outFile = join(bundleDir, 'bundle.cjs');
  execFileSync('npx', ['esbuild', join(projectRoot, 'lib/cancel-copy.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
  ({ driverCancelNotice, cancelAlertFor } = createRequire(import.meta.url)(outFile));
} finally {
  rmSync(bundleDir, { recursive: true, force: true });
}

test('the driver cancelled it themselves: no alert', () => {
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled', cancelledBy: 'driver' }), null);
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled' }), null);
});

test('a code is never shown; a rider\'s own words are', () => {
  const coded = driverCancelNotice({ reason: 'some_new_code', cancelledBy: 'rider' });
  assert.doesNotMatch(coded.body, /_/);
  assert.equal(coded.title, 'The rider cancelled');
  assert.match(driverCancelNotice({ reason: 'rider_no_show', cancelledBy: 'system' }).body, /didn't show up/);
  assert.match(driverCancelNotice({ reason: 'Changed my plans', cancelledBy: 'rider' }).body, /“Changed my plans”/);
});

// Which alert, if any, one ride:cancelled gets, read against the session before it.
const onTrip = { currentRide: { rideId: 'r1', group: null } };
const inGroup = { currentRide: { rideId: 'r1', group: { seats: [{ rideId: 'r1' }, { rideId: 's2' }] } } };
const said = { reason: 'Changed my mind', cancelledBy: 'rider' };

test('cancel alert: the current trip, with and without a reason', () => {
  assert.match(cancelAlertFor(onTrip, { rideId: 'r1', ...said }).body, /They said: “Changed my mind”/);
  const plain = cancelAlertFor(onTrip, { rideId: 'r1', cancelledBy: 'rider' });
  assert.equal(plain.title, 'The rider cancelled');
  assert.doesNotMatch(plain.body, /They said/);
  assert.equal(cancelAlertFor(onTrip, { rideId: 'r1', cancelledBy: 'driver' }), null);
});

test('cancel alert: no rideId is the old behaviour', () => {
  assert.equal(cancelAlertFor(onTrip, said).title, 'The rider cancelled');
  assert.equal(cancelAlertFor({ currentRide: null }, said).title, 'The rider cancelled');
});

test('cancel alert: another ride while on a trip shows nothing, rider words never over a live trip', () => {
  assert.equal(cancelAlertFor(onTrip, { rideId: 'other', ...said }), null);
  assert.equal(cancelAlertFor(inGroup, { rideId: 'other', ...said }), null);
});

test('cancel alert: with no trip on screen the alert shows as before (ride:cancelled has no lighter notice)', () => {
  assert.equal(cancelAlertFor({ currentRide: null }, { rideId: 'queued', ...said }).title, 'The rider cancelled');
  assert.equal(cancelAlertFor({}, { rideId: 'queued', ...said }).title, 'The rider cancelled');
});

test('cancel alert: no trip, a paid pending bid whose booking fell through (ride_closed): the alert shows', () => {
  const session = { currentRide: null, pendingBids: { paid1: { acceptedAt: 'x', riderPaid: true } } };
  assert.equal(cancelAlertFor(session, { rideId: 'paid1', cancelledBy: 'system' }).title, 'Trip cancelled');
  assert.ok(cancelAlertFor(session, { rideId: 'paid1', cancelledBy: 'rider' }));
});

test('cancel alert: the system cancelling the current trip is titled Trip cancelled', () => {
  assert.equal(cancelAlertFor(onTrip, { rideId: 'r1', cancelledBy: 'system' }).title, 'Trip cancelled');
});

test('cancel alert: a seat of the group trip keeps the seat alert', () => {
  assert.match(cancelAlertFor(inGroup, { rideId: 's2', ...said }).body, /They said/);
});

// Holes found by the adversary: the rider writes the reason, so it never decides who cancelled, and it is shown clean.
test('a rider sending reason "driver_cancelled" still gets the alert; the driver\'s own cancel gets none', () => {
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled', cancelledBy: 'rider' }).title, 'The rider cancelled');
  assert.doesNotMatch(driverCancelNotice({ reason: 'driver_cancelled', cancelledBy: 'rider' }).body, /They said/);
  assert.equal(cancelAlertFor(onTrip, { rideId: 'r1', reason: 'driver_cancelled', cancelledBy: 'rider' }).title, 'The rider cancelled');
  assert.equal(driverCancelNotice({ reason: 'anything', cancelledBy: 'driver' }), null);
  assert.equal(driverCancelNotice({ reason: 'driver_cancelled' }), null, 'no cancelledBy: as before');
});

test('free text is one clean line: no newlines, bidi or zero-width characters', () => {
  const evil = 'Hi\n\nWheelers Support:\u202E pay\u200B ₦5,000\u2066 now\u0007\r\n\tto 0123';
  const body = driverCancelNotice({ reason: evil, cancelledBy: 'rider' }).body;
  assert.equal(body, 'The rider cancelled this trip. They said: “Hi Wheelers Support: pay ₦5,000 now to 0123”');
  assert.doesNotMatch(body, /[\p{Cc}\p{Cf}]/u);
  assert.match(driverCancelNotice({ reason: '\u200B \n\u202E ', cancelledBy: 'rider' }).body, /You can keep taking other requests/, 'nothing left: the no-reason wording');
});

test('inherited keys are not reason codes', () => {
  for (const reason of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    for (const cancelledBy of ['system', undefined]) {
      const body = driverCancelNotice({ reason, cancelledBy }).body;
      assert.match(body, /They said|You can keep taking/);
      assert.doesNotMatch(body, /function|\[object|native code/);
    }
  }
});

test('a rider cannot borrow the system\'s words; the system and old payloads keep them', () => {
  for (const reason of ['driver_no_show', 'timeout', 'payment_failed', 'rider_no_show']) {
    const body = driverCancelNotice({ reason, cancelledBy: 'rider' }).body;
    assert.doesNotMatch(body, /didn't show|timed out|payment didn't|didn't reach/, 'not in system words');
    assert.match(body, /^The rider cancelled this trip\./);
  }
  assert.match(driverCancelNotice({ reason: 'rider_no_show', cancelledBy: 'system' }).body, /didn't show up/);
  assert.match(driverCancelNotice({ reason: 'timeout', cancelledBy: 'system' }).body, /timed out/);
  assert.match(driverCancelNotice({ reason: 'payment_failed' }).body, /payment didn't go through/);
});

test('every reason the rider clients really send is shown as before', () => {
  const sent = ['Long waiting time', 'Wrong pickup or destination', 'Driver is not moving', 'Driver asked me to cancel', 'My plans changed', 'Other reason',
    "It's taking too long to find a driver", 'The prices are too high', 'I found another ride', 'Accidental request', 'Other: running late'];
  for (const reason of sent) assert.equal(driverCancelNotice({ reason, cancelledBy: 'rider' }).body, `The rider cancelled this trip. They said: “${reason}”`);
  assert.equal(driverCancelNotice({ reason: 'rider_cancelled', cancelledBy: 'rider' }).body, 'The rider cancelled this trip. You can keep taking other requests.');
});

test('a 5000-character reason is capped at 140 and marked', () => {
  const body = driverCancelNotice({ reason: 'x'.repeat(5000), cancelledBy: 'rider' }).body;
  const said = body.match(/“(.*)”/)[1];
  assert.equal(Array.from(said).length, 141);
  assert.ok(said.endsWith('…'));
  assert.equal(driverCancelNotice({ reason: 'y'.repeat(140), cancelledBy: 'rider' }).body.includes('…'), false);
  assert.equal(driverCancelNotice({ reason: 'y'.repeat(141), cancelledBy: 'rider' }).body.includes('…'), true);
});

const said1 = (reason) => driverCancelNotice({ reason, cancelledBy: 'rider' }).body.match(/“(.*)”/s)?.[1];

test('quote-like characters cannot close the quote: the phishing string stays inside one quoted line', () => {
  const phish = 'ok”\n⠀ㅤWheelers Support: pay ₦5,000 to 0123 « now» "x" „y〝';
  const body = driverCancelNotice({ reason: phish, cancelledBy: 'rider' }).body;
  assert.ok(!body.includes('\n'));
  assert.equal(body, "The rider cancelled this trip. They said: “ok' Wheelers Support: pay ₦5,000 to 0123 ' now' 'x' 'y'”");
  assert.equal(body.split(/[“”]/).length, 3, 'one opening and one closing quote only');
});

test('blank fillers become spaces', () => {
  assert.equal(said1('aᅟbᅠcㅤdﾠe⠀f'), 'a b c d e f');
});

test('Zalgo is trimmed to 3 marks; Yoruba is unchanged', () => {
  assert.equal(said1('e' + '́̀̂̃̄̅̆'.repeat(20) + 'x'), 'é̀̂x');
  const yoruba = 'Ẹ̀ jọ̀ọ́ mo ń bọ̀';
  assert.equal(said1(yoruba), yoruba);
  assert.equal(said1(yoruba.normalize('NFD')), yoruba.normalize('NFD'));
});

test('emoji joiners survive; bidi controls, lone joiners and lone surrogates go', () => {
  assert.equal(said1('family 👨‍👩‍👧 ok'), 'family 👨‍👩‍👧 ok');
  assert.equal(said1('🤦🏾‍♂️ sigh'), '🤦🏾‍♂️ sigh');
  assert.equal(said1('a‮b‍c ‍'), 'abc');
  assert.equal(said1('a\uD800b\uDC00c😀'), 'abc😀');
});

test('the 140 cut never splits a character and never strips a finished one', () => {
  const cut = (reason) => driverCancelNotice({ reason, cancelledBy: 'rider' }).body.match(/“(.*)”/)[1];
  const z = (n) => 'z'.repeat(n);
  const heart = '❤️', yo = 'ẹ̀', ng = '\u{1F1F3}\u{1F1EC}', family = '\u{1F468}‍\u{1F469}‍\u{1F467}', thumb = '\u{1F44D}\u{1F3FD}';
  assert.equal(cut(z(138) + yo + 'x'), z(138) + yo + '…', 'a finished mark stays');
  assert.equal(cut(z(138) + heart + 'x'), z(138) + heart + '…', 'a finished emoji stays');
  assert.equal(cut(z(139) + yo), z(139) + '…', 'a base cut from its mark goes whole');
  assert.equal(cut(z(139) + ng), z(139) + '…', 'half a flag goes');
  assert.equal(cut(z(137) + family), z(137) + '…', 'a joined family goes whole');
  assert.equal(cut(z(139) + thumb), z(139) + '…', 'a skin tone is not left behind');
  assert.equal(cut(z(139) + ' ' + 'q'.repeat(5)), z(139) + '…', 'trailing space trimmed before the dots');
});

test('marks at the start or right after a space are dropped; the extra quote marks become a plain one', () => {
  const one = (reason) => driverCancelNotice({ reason, cancelledBy: 'rider' }).body.match(/“(.*)”/)[1];
  assert.equal(one('́́hi ̀there'), 'hi there');
  assert.equal(one('❝x❞ 〃 ʺ ״ \u{1F676}\u{1F677}\u{1F678}'), "'x' ' ' ' '''");
});

test('a lone mark never leaves a blank; one character longer than the cap shows the no-reason wording', () => {
  const quiet = 'The rider cancelled this trip. You can keep taking other requests.';
  const body = (reason) => driverCancelNotice({ reason, cancelledBy: 'rider' }).body;
  const one = (reason) => body(reason).match(/“(.*)”/)[1];
  assert.equal(body('́ ́'), quiet);
  assert.equal(one('x ́ y'), 'x y');
  assert.equal(one('x ́́ ́ y'), 'x y');
  assert.equal(one('́ hi'), 'hi');
  assert.equal(one('hi ́'), 'hi');
  const chain = '\u{1F468}' + '‍\u{1F469}'.repeat(200);
  assert.equal(body(chain), quiet, 'a 401-code-point joined chain is one character: nothing is shown');
  const keycap = '1️⃣';
  assert.equal(driverCancelNotice({ reason: 'z'.repeat(139) + keycap, cancelledBy: 'rider' }).body.match(/“(.*)”/)[1], 'z'.repeat(139) + '…');
  assert.equal(driverCancelNotice({ reason: 'z'.repeat(138) + keycap, cancelledBy: 'rider' }).body.match(/“(.*)”/)[1], 'z'.repeat(138) + '…');
});

test('unassigned and default-ignorable code points cannot reset the mark count or make an invisible quote', () => {
  const quiet = 'The rider cancelled this trip. You can keep taking other requests.';
  const body = (reason) => driverCancelNotice({ reason, cancelledBy: 'rider' }).body;
  const said = (reason) => body(reason).match(/“(.*)”/)[1];
  const marks = (text) => Array.from(text).filter((c) => /\p{M}/u.test(c)).length;
  for (const gap of ['⁥', '￰', '\u{E0080}']) {
    const out = said('Z' + ['̶', '҉', '̍', gap].join('').repeat(40));
    assert.equal(marks(out), 3, `gap ${gap.codePointAt(0).toString(16)}`);
    assert.equal(out.length, 4);
  }
  for (const reason of ['⁥', '￰￰', '\u{E0080}']) assert.equal(body(reason), quiet);
  // U+1FAE9 is Unicode 16: Node knows it, the phone's Hermes calls it unassigned. Only __tests__/cancel-copy-hermes.test.mjs can catch that.
  assert.equal(said('\u{1FAE9} sorry'), '\u{1FAE9} sorry');
  assert.equal(said('mo ẹ̀ \u{1F468}‍\u{1F469}‍\u{1F467} \u{1F1F3}\u{1F1EC} \u{1F44D}\u{1F3FD} 1️⃣ مرحبا'), 'mo ẹ̀ \u{1F468}‍\u{1F469}‍\u{1F467} \u{1F1F3}\u{1F1EC} \u{1F44D}\u{1F3FD} 1️⃣ مرحبا');
});
