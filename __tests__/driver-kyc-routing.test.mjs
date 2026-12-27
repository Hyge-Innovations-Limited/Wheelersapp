/**
 * Where a driver goes: only a driver the SERVER has approved reaches the
 * dashboard. Reopening the app used to skip the check and let a driver who
 * had only typed their email walk into the dashboard. Run against the real
 * post-auth and driver-kyc modules, with the server's answer stubbed.
 *
 *   node --test __tests__/driver-kyc-routing.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-kyc-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `
export * from '${join(projectRoot, 'lib/post-auth.ts')}';
export * from '${join(projectRoot, 'lib/driver-kyc.ts')}';
export * from '${join(projectRoot, 'lib/driver-phone-proof.ts')}';
export { clearStoredAuthState } from '${join(projectRoot, 'lib/auth-state.ts')}';
`);
const outFile = join(dir, 'bundle.cjs');
execFileSync('npx', [
  'esbuild', entry, '--bundle', '--platform=node', '--format=cjs',
  `--alias:expo-secure-store=${join(here, 'stubs/secure-store.cjs')}`,
  `--alias:@/lib/access-token=${join(here, 'stubs/access-token.cjs')}`,
  `--alias:@/lib/api=${join(here, 'stubs/kyc-api.cjs')}`,
  `--alias:@/lib=${join(projectRoot, 'lib')}`,
  `--outfile=${outFile}`,
], { cwd: projectRoot, stdio: 'pipe' });

const req = createRequire(import.meta.url);
const { resolvePostAuthRoute, checkDriverKyc, clearStoredAuthState, knownDriverKyc, emitKycRequired, onKycRequired, kycLockTarget, kycLockCovers, noteDriverKyc, onDriverKycChange, rememberPhoneProof, forgetPhoneProof, onPhoneVerified, phoneLockTarget, PHONE_LOCK_ROUTE } = req(outFile);
const kyc = req(join(here, 'stubs/kyc-api.cjs')).__kyc;
const store = req(join(here, 'stubs/secure-store.cjs')).__store;

const driver = { role: 'DRIVER', onboardingComplete: true, onboardingRoute: '/driver/(tabs)/home' };
const rider = { role: 'RIDER', onboardingComplete: true, onboardingRoute: '/rider' };
const offline = new Error('Network request failed');

test.beforeEach(async () => { await clearStoredAuthState(); store.clear(); kyc.answer = null; kyc.calls = 0; kyc.claims = []; kyc.claimAnswer = null; forgetPhoneProof(); });

test('a driver who only signed up (KYC not started) goes to verification, never the dashboard', async () => {
  kyc.answer = 'PENDING';
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/onboarding/welcome');
});

test('a rejected driver lands on what to fix, not back at the start', async () => {
  kyc.answer = 'REJECTED';
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/onboarding/pending');
});

test('a driver in review waits on the pending screen; an approved one gets the dashboard', async () => {
  kyc.answer = 'SUBMITTED';
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/onboarding/pending');
  kyc.answer = 'APPROVED';
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/(tabs)/home');
});

test('with no signal, the last answer from the server decides; never known means verification', async () => {
  kyc.answer = offline;
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/onboarding/welcome', 'nothing known: not the dashboard');
  kyc.answer = 'APPROVED';
  await checkDriverKyc('token');
  kyc.answer = offline;
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/(tabs)/home', 'approved before: not locked out');
});

test('signing out forgets it, so the next driver on this phone is checked afresh', async () => {
  kyc.answer = 'APPROVED';
  await checkDriverKyc('token');
  assert.equal(knownDriverKyc(), 'APPROVED');
  await clearStoredAuthState();
  assert.equal(knownDriverKyc(), null);
  kyc.answer = offline;
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/onboarding/welcome');
});

test('the server refusing a driver for KYC tells the dashboard at once', async () => {
  kyc.answer = 'APPROVED';
  await checkDriverKyc('token');
  let told = 0;
  const off = onKycRequired(() => { told += 1; });
  emitKycRequired();
  off();
  assert.equal(told, 1);
  assert.equal(knownDriverKyc(), null, 'no longer taken as approved');
});

test('riders are not asked about KYC', async () => {
  kyc.answer = 'PENDING';
  assert.equal(await resolvePostAuthRoute(rider, 'token'), '/rider');
  assert.equal(kyc.calls, 0);
});

const at = (path) => path.split('/');

test('the lock: an unverified driver is forced back to verification from every driver screen', () => {
  for (const status of ['PENDING', 'REJECTED', null]) {
    const verification = status === 'REJECTED' ? '/driver/onboarding/pending' : '/driver/onboarding/welcome';
    for (const screen of ['driver/(tabs)/home', 'driver/(tabs)/wallet', 'driver/withdraw', 'driver/stellar', 'driver/navigation', 'driver/(tabs)/interstate']) {
      assert.equal(kycLockTarget(status, at(screen)), verification, `${status} on ${screen}`);
      assert.equal(kycLockCovers(status, at(screen)), true, 'hidden while moved');
    }
    for (const step of ['welcome', 'nin-upload', 'licence-upload', 'face-verification', 'vehicle-info', 'vehicle-photos']) {
      assert.equal(kycLockTarget(status, at(`driver/onboarding/${step}`)), null, `${status} may do ${step}`);
      assert.equal(kycLockCovers(status, at(`driver/onboarding/${step}`)), false);
    }
  }
});

test('the lock: documents in, the driver waits on "Under review" and cannot go anywhere else', () => {
  for (const screen of ['driver/(tabs)/home', 'driver/onboarding/welcome', 'driver/onboarding/nin-upload', 'driver/onboarding/vehicle-photos']) {
    assert.equal(kycLockTarget('SUBMITTED', at(screen)), '/driver/onboarding/pending', screen);
  }
  assert.equal(kycLockTarget('SUBMITTED', at('driver/onboarding/pending')), null, 'stays there');
  // While they wait they may send their papers: those three screens, nothing under or beside them.
  for (const screen of ['driver/docs', 'driver/doc-upload', 'driver/legal-details', 'driver/verify-phone']) {
    assert.equal(kycLockTarget('SUBMITTED', at(screen)), null, `${screen} is open to a driver under review`);
    assert.equal(kycLockCovers('SUBMITTED', at(screen)), false);
    if (screen === 'driver/doc-upload') continue;
    // The phone lock sends any driver without a proved number to Your phone number (Timi, 28 Dec 2026).
    if (screen === 'driver/verify-phone') {
      for (const status of ['PENDING', 'REJECTED', null]) {
        assert.equal(kycLockTarget(status, at(screen)), null, `${status}: may prove their number`);
        assert.equal(kycLockCovers(status, at(screen)), false);
      }
      assert.equal(kycLockCovers(undefined, at(screen)), true, 'covered until the status is known');
      continue;
    }
    assert.equal(kycLockTarget('REJECTED', at(screen)), '/driver/onboarding/pending', `${screen}: a rejected driver fixes verification first`);
    assert.equal(kycLockTarget(null, at(screen)), '/driver/onboarding/welcome', `${screen}: not before applying`);
    assert.equal(kycLockCovers(null, at(screen)), true);
  }
  // Signing up, the car papers step sends each paper through the upload screen.
  for (const status of ['PENDING', 'REJECTED', null]) {
    assert.equal(kycLockTarget(status, at('driver/doc-upload')), null, `${status} may send a paper`);
    assert.equal(kycLockCovers(status, at('driver/doc-upload')), false);
    assert.equal(kycLockTarget(status, at('driver/doc-upload/anything')), status === 'REJECTED' ? '/driver/onboarding/pending' : '/driver/onboarding/welcome');
  }
  assert.equal(kycLockCovers(undefined, at('driver/doc-upload')), true, 'not before the server answers');
  assert.equal(kycLockTarget('SUBMITTED', at('driver/docs/anything')), '/driver/onboarding/pending');
  assert.equal(kycLockTarget('SUBMITTED', at('driver/wallet')), '/driver/onboarding/pending', 'and still nothing else');
});

test('the lock: an approved driver goes anywhere; before the answer the dashboard stays hidden', () => {
  assert.equal(kycLockTarget('APPROVED', at('driver/(tabs)/home')), null);
  assert.equal(kycLockCovers('APPROVED', at('driver/(tabs)/home')), false);
  assert.equal(kycLockTarget(undefined, at('driver/(tabs)/home')), null, 'no move until the server answers');
  assert.equal(kycLockCovers(undefined, at('driver/(tabs)/home')), true, 'but nothing shows either');
});

test('approval seen by the pending screen reaches the lock', () => {
  const seen = [];
  const off = onDriverKycChange((status) => seen.push(status));
  noteDriverKyc('APPROVED');
  off();
  assert.deepEqual(seen, ['APPROVED']);
  assert.equal(knownDriverKyc(), 'APPROVED');
});

// ── Number first (Timi, 28 Dec 2026) ─────────────────────────────────────────

test('a number proved before sign-in goes on the account as the driver signs in, once', async () => {
  kyc.answer = 'PENDING';
  let told = 0;
  const off = onPhoneVerified(() => { told += 1; });
  rememberPhoneProof('proof-abc');
  assert.equal(await resolvePostAuthRoute(driver, 'token-1'), '/driver/onboarding/welcome');
  assert.deepEqual(kyc.claims, [{ accessToken: 'token-1', proof: 'proof-abc' }]);
  assert.equal(told, 1, 'the phone lock is told');
  await resolvePostAuthRoute(driver, 'token-1');
  assert.equal(kyc.claims.length, 1, 'a proof is used once');
  off();
});

test('a proof the server refuses does not stop the sign-in: the phone lock asks again', async () => {
  kyc.answer = 'APPROVED';
  kyc.claimAnswer = new Error('PROOF_EXPIRED');
  rememberPhoneProof('old-proof');
  assert.equal(await resolvePostAuthRoute(driver, 'token'), '/driver/(tabs)/home');
  assert.equal(kyc.claims.length, 1);
});

test('no proof, nothing claimed; riders never claim', async () => {
  kyc.answer = 'PENDING';
  await resolvePostAuthRoute(driver, 'token');
  rememberPhoneProof('p');
  await resolvePostAuthRoute(rider, 'token');
  assert.equal(kyc.claims.length, 0);
});

test('the phone lock: a driver with no proved number goes to Your phone number from every screen, never during a trip', () => {
  assert.equal(PHONE_LOCK_ROUTE, '/driver/verify-phone?required=1');
  for (const screen of ['driver/(tabs)/home', 'driver/(tabs)/wallet', 'driver/withdraw', 'driver/onboarding/welcome', 'driver/onboarding/pending', 'driver/docs']) {
    assert.equal(phoneLockTarget(true, false, at(screen)), PHONE_LOCK_ROUTE, screen);
    assert.equal(phoneLockTarget(false, false, at(screen)), null, `${screen}: proved, free`);
    assert.equal(phoneLockTarget(true, true, at(screen)), null, `${screen}: on a trip, the trip first`);
  }
  for (const screen of ['driver/verify-phone', 'driver/incoming-request', 'driver/pending-bid', 'driver/navigation', 'driver/arrived', 'driver/active-trip', 'driver/group-trip', 'driver/payout', 'driver/face-check']) {
    assert.equal(phoneLockTarget(true, false, at(screen)), null, `${screen} is left alone`);
  }
});
