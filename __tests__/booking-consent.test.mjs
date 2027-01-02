/**
 * No booking without the Terms and Privacy Policy (Timi, 2 Jan 2027): Book and Schedule ask an account that has not
 * agreed to accept first; accepting carries on with the booking.
 *
 *   node --test __tests__/booking-consent.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-booking-consent-'));
const out = join(dir, 'booking-consent.cjs');
execFileSync('npx', [
  'esbuild', join(projectRoot, 'lib/booking-consent.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:react-native=${join(projectRoot, '__tests__/stubs/react-native-alert.cjs')}`,
  `--alias:@react-native-async-storage/async-storage=${join(projectRoot, '__tests__/stubs/async-storage.cjs')}`,
  `--alias:@/lib/api=${join(projectRoot, '__tests__/stubs/privacy-consent-api.cjs')}`,
  `--outfile=${out}`,
], { cwd: projectRoot, stdio: 'pipe' });
const consent = createRequire(import.meta.url)(out);
const calls = (globalThis.__alertCalls ??= []);
const token = async () => 'token';

test.beforeEach(() => { consent.forgetBookingConsent(); globalThis.__privacyConsentCalls = 0; });

test('declined or never answered: not allowed to book; agreed: allowed and remembered for the run', async () => {
  for (const answer of ['PENDING', 'DECLINED']) {
    globalThis.__privacyConsent = answer;
    assert.equal(await consent.accountAgreedToBook(token), false, answer);
  }
  globalThis.__privacyConsent = 'AGREED';
  assert.equal(await consent.accountAgreedToBook(token), true);
  globalThis.__privacyConsent = 'DECLINED';
  const before = globalThis.__privacyConsentCalls;
  assert.equal(await consent.accountAgreedToBook(token), true, 'an agreed account never goes back');
  assert.equal(globalThis.__privacyConsentCalls, before, 'asked once per run');
  consent.forgetBookingConsent(); // signed out
  assert.equal(await consent.accountAgreedToBook(token), false);
});

test('no token, or the server cannot be reached: allowed here, the server decides', async () => {
  globalThis.__privacyConsent = new Error('offline');
  assert.equal(await consent.accountAgreedToBook(token), true);
  globalThis.__privacyConsent = 'DECLINED';
  assert.equal(await consent.accountAgreedToBook(async () => null), true);
});

test('"Accept to book": Not now does nothing; Read and accept opens the rider terms and carries on after', async () => {
  let opened = null;
  let retried = 0;
  consent.askToAcceptBeforeBooking((who) => { opened = who; }, () => { retried += 1; });
  const [title, body, buttons] = calls.at(-1);
  assert.equal(title, 'Accept to book');
  assert.equal(body, 'Accept the Terms and Privacy Policy to book a ride.');
  assert.deepEqual(buttons.map((b) => b.text), ['Not now', 'Read and accept']);
  buttons[1].onPress();
  assert.equal(opened, 'rider');
  assert.equal(retried, 0, 'the booking waits for Accept');
});
