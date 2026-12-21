/**
 * The crypto identity check on the phone (21 Dec 2026): the same rules as
 * the server, which card the Crypto tab shows, and where its pushes open.
 *
 *   node --test __tests__/crypto-kyc.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-crypto-kyc-'));
const build = (file) => {
  const out = join(dir, `${file.replace(/\W/g, '_')}.cjs`);
  execFileSync('npx', ['esbuild', join(projectRoot, file), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return createRequire(import.meta.url)(out);
};
const rules = build('lib/crypto-kyc-rules.ts');
const { routePush } = build('lib/push-routing.ts');

const NOW = new Date(Date.UTC(2026, 11, 21));
const GOOD = { legalName: 'Babatunde Bakare', dob: '12/03/1994', address: '12 Herbert Macaulay Way, Yaba', state: 'Lagos' };

test('details: good ones pass; each wrong field says what to fix, as the server would', () => {
  assert.deepEqual(rules.checkDetails(GOOD, NOW), {});
  assert.match(rules.checkDetails({ ...GOOD, legalName: 'Tunde' }, NOW).legalName, /first and last/);
  assert.match(rules.checkDetails({ ...GOOD, legalName: 'Tunde 2Pac' }, NOW).legalName, /legal name/);
  assert.deepEqual(rules.checkDetails({ ...GOOD, legalName: "Ngozi O'Neil-Eze" }, NOW), {}, "' and - are fine");
  assert.match(rules.checkDetails({ ...GOOD, dob: '30/02/1994' }, NOW).dob, /date of birth/);
  assert.match(rules.checkDetails({ ...GOOD, dob: '12/03/94' }, NOW).dob, /date of birth/);
  assert.match(rules.checkDetails({ ...GOOD, address: 'Yaba' }, NOW).address, /home address/);
  assert.match(rules.checkDetails({ ...GOOD, state: 'Abuja' }, NOW).state, /state/, 'the list says FCT');
  assert.deepEqual(rules.checkDetails({ ...GOOD, state: 'FCT' }, NOW), {});
});

test('18 or older, counted to the day', () => {
  assert.equal(rules.ageOn('21/12/2008', NOW), 18, 'eighteen today');
  assert.deepEqual(rules.checkDetails({ ...GOOD, dob: '21/12/2008' }, NOW), {});
  assert.match(rules.checkDetails({ ...GOOD, dob: '22/12/2008' }, NOW).dob, /18 or older/, 'eighteen tomorrow');
});

test('BVN: digits only, 11 of them; nothing goes to the server until all is good and agreed', () => {
  assert.equal(rules.maskBvn('222 3334-4455 99'), '22233344455');
  assert.equal(rules.bvnOk('2223334445'), false);
  assert.equal(rules.bvnOk('22233344455'), true);
  assert.equal(rules.detailsToSend(GOOD, '22233344455', false, NOW), null, 'not agreed');
  assert.equal(rules.detailsToSend(GOOD, '2223334445', true, NOW), null, 'short BVN');
  assert.equal(rules.detailsToSend({ ...GOOD, state: '' }, '22233344455', true, NOW), null);
  assert.deepEqual(rules.detailsToSend({ ...GOOD, legalName: '  Babatunde   Bakare ' }, '22233344455', true, NOW), {
    legalName: 'Babatunde Bakare', dob: '1994-03-12', address: GOOD.address, state: 'Lagos', bvn: '22233344455', consent: true,
  });
});

test('the Crypto tab: a wallet already made is never locked; check off means Create as before', () => {
  const k = (status, extra = {}) => ({ enabled: true, status, needsEmail: false, ...extra });
  assert.equal(rules.cryptoGate(k('NONE'), true), 'create', 'has a wallet');
  assert.equal(rules.cryptoGate({ enabled: false }, false), 'create', 'check off');
  assert.equal(rules.cryptoGate(null, false), 'loading');
  assert.equal(rules.cryptoGate(k('NONE'), false), 'verify');
  assert.equal(rules.cryptoGate(k('PENDING'), false), 'checking');
  assert.equal(rules.cryptoGate(k('REVIEW'), false), 'checking');
  assert.equal(rules.cryptoGate(k('VERIFIED'), false), 'create');
  assert.equal(rules.cryptoGate(k('FAILED'), false), 'failed');
  assert.equal(rules.cryptoGate(k('REJECTED'), false), 'rejected');
});

test('a crypto check push opens the verify screen on the rider app, never on the driver app', () => {
  for (const type of ['crypto_kyc_verified', 'crypto_kyc_failed', 'crypto_kyc_rejected']) {
    const nav = [];
    const deps = (isDriverApp) => ({ isDriverApp, navigate: (h) => nav.push(h), requestOpenTripChat: () => false, requestCurrentCall: () => undefined, liveCallSupported: false, focusDriverOffer: () => undefined });
    routePush({ type }, deps(false));
    routePush({ type }, deps(true));
    assert.deepEqual(nav, ['/crypto-verify'], type);
  }
});

test('the BVN is never kept on the phone: the verify screen sends it once and clears it', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-verify.tsx'), 'utf8');
  assert.doesNotMatch(src, /AsyncStorage|SecureStore|cache-store|patchCached\([^)]*bvn/i, 'no storage of the BVN');
  assert.match(src, /setBvn\(""\)/, 'cleared once sent');
  assert.match(src, /openVerifyPage\(started\.sessionUrl\)/, 'Prembly opens in the in-app browser');
});

test('errors: our own words for every known refusal; a server sentence, a status line or a crash never reaches the rider', () => {
  const api = (status, code, message) => Object.assign(new Error(message), { status, code });
  assert.equal(rules.kycErrorText(api(409, 'IN_USE', 'anything the server says')), 'This BVN is already verified on another Wheelers account.');
  assert.equal(rules.kycErrorText(api(429, 'TOO_MANY', 'x')), 'No attempts left today. Try again tomorrow.');
  assert.equal(rules.kycErrorText(api(403, 'VERIFY_FIRST', 'x')), 'Verify your identity to create a crypto wallet.');
  for (const leak of [
    api(500, 'FAILED', "PrismaClientKnownRequestError: Unique constraint failed on the fields: (`bvnHash`)"),
    api(502, undefined, 'Prembly: {"detail":"Invalid API key"}'),
    api(404, undefined, 'Not found'),
    api(400, 'SOMETHING_NEW', 'A friendly-looking sentence the server wrote'),
    new TypeError("Cannot read properties of undefined (reading 'sessionUrl')"),
    'just a string',
    null,
  ]) assert.equal(rules.kycErrorText(leak), rules.KYC_TRY_AGAIN, String(leak?.message ?? leak));
  assert.equal(rules.kycErrorText(api(401, undefined, 'Authorization bearer token is required')), 'Please sign in again.');
  assert.equal(rules.kycErrorText(api(429, undefined, 'Too many tries. Try again later.')), 'Too many tries. Try again later.');
  assert.equal(rules.kycErrorText(new TypeError('Network request failed')), rules.KYC_OFFLINE);
  assert.equal(rules.kycErrorText(new Error('Please sign in again.')), 'Please sign in again.');
  assert.equal(rules.kycErrorField(api(400, 'AGE', 'x')), 'dob');
  assert.equal(rules.kycErrorField(api(400, 'IN_USE', 'x')), null);
});

test('why a check did not pass: failed is in our words by code; rejected is the line Timi or Ike wrote', () => {
  assert.equal(rules.notPassedText({ status: 'FAILED', reasonCode: 'IN_USE', reason: 'server text' }), 'This BVN is already verified on another Wheelers account.');
  assert.equal(rules.notPassedText({ status: 'FAILED', reasonCode: 'NO_MATCH', reason: null }), "Your selfie didn't match the photo on your BVN.");
  assert.equal(rules.notPassedText({ status: 'FAILED', reason: 'old server, no code' }), "Your selfie didn't match the photo on your BVN.");
  assert.equal(rules.notPassedText({ status: 'REJECTED', reason: 'Your name does not match your BVN.' }), 'Your name does not match your BVN.');
  assert.equal(rules.notPassedText({ status: 'REJECTED', reason: null }), 'Your details could not be confirmed.');
});

test('the verify screen and the Crypto tab only show our words', () => {
  const screen = readFileSync(join(projectRoot, 'app/crypto-verify.tsx'), 'utf8');
  const tab = readFileSync(join(projectRoot, 'components/crypto-wallet-body.tsx'), 'utf8');
  assert.doesNotMatch(screen, /toUserMessage|e\.message|\.reason\b(?!Code)/, 'no server text on the verify screen');
  assert.doesNotMatch(tab, /k\?\.reason|kyc\.data\?\.reason/, 'no server text on the tab');
});
