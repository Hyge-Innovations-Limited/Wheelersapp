/**
 * Receive → Naira on the phone (21 Dec 2026): the sums the screen shows, the
 * NIN check, and that only our own words reach the rider.
 *
 *   node --test __tests__/naira-deposit.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-naira-'));
const out = join(dir, 'naira_rules.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/naira-rules.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
const r = createRequire(import.meta.url)(out);

test('NIN: 11 digits, spaces allowed while typing; anything else is not ready', () => {
  assert.equal(r.ninOk('12345678901'), true);
  assert.equal(r.ninOk('123 4567 8901'), true);
  for (const bad of ['', '1234567890', '123456789012', '1234567890a', '١٢٣٤٥٦٧٨٩٠١']) assert.equal(r.ninOk(bad), false, bad);
});

test('sums: naira typed → USDC rounded down, so what Linq asks is never more than typed', () => {
  const rate = 1546.15, fee = 50;
  assert.equal(r.usdcFor(10_000, rate, fee), 6.43);
  for (const ngn of [1_000, 5_050, 10_000, 33_333, 75_000]) {
    const usdc = r.usdcFor(ngn, rate, fee);
    assert.ok(r.ngnFor(usdc, rate, fee) <= ngn, `${ngn} → ${usdc} USDC asks ${r.ngnFor(usdc, rate, fee)}`);
  }
  assert.equal(r.usdcFor(50, rate, fee), 0, 'the fee alone buys nothing');
  assert.equal(r.usdcFor(10_000, null, fee), 0, 'no rate, no amount');
  assert.equal(r.usdcFor(Number.NaN, rate, fee), 0);
  assert.equal(r.ngnFor(0, rate, fee), 0);
  assert.equal(r.ngnFor(10, null, fee), 0);
});

test('errors: our own words for every known refusal; a server sentence or a crash never reaches the rider', () => {
  const api = (status, code, message) => Object.assign(new Error(message), { status, code });
  assert.equal(r.nairaErrorText(api(400, 'NIN_FAILED', 'Smile ID said: no match for 1234...')), "We couldn't confirm this NIN. Check it and try again.");
  assert.equal(r.nairaErrorText(api(409, 'ORDER_OPEN', 'x')), 'Finish your last deposit first.');
  assert.equal(r.nairaErrorText(api(400, 'OVER_LIMIT', 'x')), "That's more than you can add today.");
  assert.equal(r.nairaErrorText(api(502, 'UNAVAILABLE', 'linq 503 upstream')), "We couldn't reach our partner. Try again in a few minutes.");
  for (const leak of [
    api(500, undefined, 'PrismaClientKnownRequestError: Unique constraint failed'),
    api(400, 'SOMETHING_NEW', 'Linq: customerRef invalid'),
    api(400, 'toString', 'x'),
    new Error('Cannot read properties of undefined'),
    'a string',
    null,
    undefined,
  ]) assert.equal(r.nairaErrorText(leak), r.NAIRA_TRY_AGAIN, String(leak?.message ?? leak));
  assert.equal(r.nairaErrorText(api(401, undefined, 'Authorization bearer token is required')), 'Please sign in again.');
  assert.equal(r.nairaErrorText(api(429, undefined, 'x')), 'Too many tries. Try again later.');
  assert.equal(r.nairaErrorText(new TypeError('Network request failed')), r.NAIRA_OFFLINE);
  assert.equal(r.nairaErrorText(new Error('Please sign in again.')), 'Please sign in again.');
});

test('audit: Continue asks for Face ID and sends this phone\'s own address; a swapped wallet is refused in our words', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/naira.tsx'), 'utf8');
  assert.match(src, /unlock\(userId, "Confirm your wallet"\)/);
  assert.match(src, /createNairaOrder\(\{ accessToken, coin, amountNgn: ngn, walletAddress: keys\.stellar\.address \}\)/);
  assert.match(src, /"To your wallet"/);
  assert.match(r.nairaErrorText(Object.assign(new Error('x'), { status: 409, code: 'WALLET_MISMATCH' })), /isn't the one on your account/);
  assert.match(r.walletUnlockText('none'), /screen lock/);
  assert.match(r.walletUnlockText('missing'), /Update Wheelers/);
  assert.match(r.walletUnlockText(null), /Import your words/);
});

test('every order step has its words', () => {
  for (const step of ['pay', 'received', 'sending', 'done', 'expired', 'failed', 'refunding', 'refunded']) {
    assert.ok(r.ORDER_STEP_TEXT[step]?.title && r.ORDER_STEP_TEXT[step]?.sub, step);
  }
});

test('the NIN is never kept on the phone, and errors always go through our words', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/naira.tsx'), 'utf8');
  assert.doesNotMatch(src, /AsyncStorage|SecureStore|cache-store/, 'no storage on the Naira screen');
  assert.match(src, /setNin\(""\)/, 'cleared once sent');
  assert.doesNotMatch(src, /\.message\b/, 'no raw error text shown');
});

test('Receive: the Naira and Crypto boxes show only when the server says Naira is on', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/receive.tsx'), 'utf8');
  assert.match(src, /useNairaDeposit\(\)\.data\?\.enabled === true/);
  assert.match(src, /\/crypto-wallet\/naira/);
});


// Timi, 21 Dec 2026: pick USDC or XLM, type naira, see the account; no NIN and no "switch on USDC" wall here.
test('naira screen: coin picker, naira in, one Face ID switches USDC on and makes the order', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/naira.tsx'), 'utf8');
  assert.doesNotMatch(src, /s\.step === "usdc"\) return blocked/, 'no USDC wall');
  assert.doesNotMatch(src, /payment partner/i, 'no partner talk');
  assert.match(src, /enableStellarUsdcWith\(accessToken, keys, "main"\)/, 'the same keys switch USDC on');
  assert.equal((src.match(/unlock\(userId/g) || []).length, 1, 'one Face ID');
  assert.match(src, /accessibilityRole="radio"/);
  assert.match(src, /"Account number", shown\.accountNumber/);
  assert.equal(r.coinsFor(10_000, 463.85, 50), 21.45);
  assert.equal(r.coinsFor(15_511.5, 1546.15, 50), 10, 'never a cent short from float error');
  assert.deepEqual(r.orderStepText('done', 'XLM'), { title: 'XLM added', sub: "It's in your Stellar wallet." });
  assert.equal(r.orderStepText('pay', 'XLM').title, 'Transfer to this account');
  assert.match(r.nairaErrorText(Object.assign(new Error('x'), { status: 409, code: 'NEED_START' })), /1 XLM/);
});

test('Verify takes the NIN with the BVN, so adding naira never asks for it', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-verify.tsx'), 'utf8');
  assert.match(src, /label="NIN"/);
  assert.match(src, /details: \{ \.\.\.details, nin \}/);
  assert.match(src, /setNin\(""\)/, 'cleared once sent');
  const kOut = join(dir, 'kyc_rules.cjs');
  execFileSync('npx', ['esbuild', join(projectRoot, 'lib/crypto-kyc-rules.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${kOut}`], { cwd: projectRoot, stdio: 'pipe' });
  const k = createRequire(import.meta.url)(kOut);
  assert.equal(k.maskNin('123 456-78901x9'), '12345678901');
  assert.equal(k.ninDigitsOk('12345678901'), true);
  assert.equal(k.ninDigitsOk('1234567890'), false);
  assert.match(k.kycErrorText(Object.assign(new Error('x'), { status: 422, code: 'NIN_OTHER_NAME' })), /isn't in your name/);
});
