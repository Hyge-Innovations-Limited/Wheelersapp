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
  assert.match(src, /orderNairaQuote\(\{ accessToken, quoteId: quote\.quoteId, walletAddress: keys\.stellar\.address \}\)/);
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
  assert.match(src, /To \{coin\} · Stellar/, 'the coin pill switches USDC and XLM');
  assert.match(src, /field\("Account number", shown\.accountNumber, "account"\)/);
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

// Timi, 21 Dec 2026 (v2): one all-in price held a minute; transfer; adding; done. A new wallet's XLM is swapped here.
test('v2: the held price, which screen an order shows, and what the rider gets', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(r.holdLeft('2026-12-21T12:00:48Z', now), 48);
  assert.equal(r.holdLeft('2026-12-21T11:59:00Z', now), 0);
  assert.equal(r.holdLeft('not a date', now), 0);
  assert.equal(r.clock(48), '0:48');
  assert.equal(r.clock(29 * 60 + 41), '29:41');
  const at = (step, finishState, expiresAt = '2026-12-21T12:30:00Z') => r.nairaPhase({ step, finishState, expiresAt }, now);
  assert.equal(at('pay'), 'pay');
  assert.equal(at('pay', 'NONE', '2026-12-21T11:00:00Z'), 'ended', 'unpaid past its time');
  assert.equal(at('received'), 'adding');
  assert.equal(at('sending'), 'adding');
  for (const f of ['NEEDED', 'SWAPPED', 'SHORT_SWAP']) assert.equal(at('done', f), 'adding', `${f}: this phone still has steps`);
  for (const f of ['DONE', 'SHORT', 'NONE', undefined]) assert.equal(at('done', f), 'done', String(f));
  for (const s of ['expired', 'failed', 'refunding', 'refunded']) assert.equal(at(s), 'ended');
  assert.deepEqual(r.nairaGets({ coin: 'XLM', amountUsdc: 37.3, amountCoin: 37.3, getCoin: 'USDC', getAmount: 10 }), { coin: 'USDC', amount: 10 }, 'a new wallet: what was shown, not the XLM that opened it');
  assert.deepEqual(r.nairaGets({ coin: 'USDC', amountUsdc: 6.43 }), { coin: 'USDC', amount: 6.43 }, 'older servers');
  assert.equal(r.shortAddress('GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN'), 'GA5Z…KZVN');
  for (const code of ['QUOTE_EXPIRED', 'RATE_CHANGED', 'FINISH_PENDING', 'FINISH_FAILED']) {
    assert.notEqual(r.nairaErrorText(Object.assign(new Error('x'), { status: 409, code })), r.NAIRA_TRY_AGAIN, code);
  }
});

test('v2 screen: one price with every fee in and a held-price clock; keys only in memory; the finish steps are only what the server names', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/naira.tsx'), 'utf8');
  assert.match(src, /All fees included/);
  assert.match(src, /All fees included · price held/);
  assert.match(src, /Keep Wheelers open for a moment\./);
  assert.match(src, /setSentFor\(o\.id\);\s*void token\(\)\.then\(\(t\) => setNairaAside\(t, o\.id, o\.expiresAt\)/, '"I\'ve sent it" sets the deposit aside');
  assert.match(src, /!\(isNairaAside\(s\.order\.id\) && nairaPhase\(s\.order, nowMs\) === "pay"\)/, 'set aside and unpaid: Add money starts fresh');
  assert.match(src, /await tellNairaAside\(accessToken\);\s*const make = /, 'a failed tell goes again before the next deposit');
  const aside = readFileSync(join(projectRoot, 'lib/naira-aside.ts'), 'utf8');
  assert.match(aside, /st\.order\?\.id === id \? \{ \.\.\.st, order: null \}/, 'the kept status forgets it at once');
  assert.match(aside, /type Entry = \{ until: number; told: boolean \};/, 'only order ids, an end time and whether the server knows are kept on the phone');
  assert.match(aside, /aside\[id\] = \{ until: [^}]+, told: false \};/);
  assert.match(src, /<RButton onPress=\{leave\} title="Got it" variant="dark" \/>/, 'Got it leaves; no waiting on the transfer');
  assert.doesNotMatch(src, />Fee<|"Fee"|margin|buffer/i, 'one price, no fee list');
  assert.match(src, /useEffect\(\(\) => \(\) => \{ keysRef\.current = null; \}, \[\]\)/, 'keys leave memory with the screen');
  const fin = readFileSync(join(projectRoot, 'lib/naira-finish.ts'), 'utf8');
  assert.match(fin, /to: plan\.to/, 'pays only where the server says');
  assert.match(fin, /plan\.leastUnits \? BigInt\(plan\.leastUnits\)/, 'never less than shown unless the server says so');
  assert.doesNotMatch(fin, /AsyncStorage|SecureStore|cache-store/);
  const home = readFileSync(join(projectRoot, 'components/crypto-wallet-body.tsx'), 'utf8');
  assert.match(home, /Finish adding your \$\{nairaGets\(finishing\)\.coin\}/);
});

// Timi, 21 Dec 2026: the price loads smoothly and every naira figure is to the kobo the bank transfer needs.
test('exact naira and a smooth price: kobo kept, what you get at once, a pulse while the price comes', () => {
  assert.equal(r.ngnExact(15820.73), '₦15,820.73');
  assert.equal(r.ngnExact(10240), '₦10,240');
  assert.equal(r.ngnExact(10240.5), '₦10,240.50');
  assert.equal(r.ngnExact(Number.NaN), '₦0');
  assert.equal(r.getFor(15461.5, 1546.15), 10);
  assert.equal(r.getFor(10000, 463.85), 21.55);
  assert.equal(r.getFor(10000, null), 0);
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/naira.tsx'), 'utf8');
  assert.doesNotMatch(src, /whole\(shown\.amountNgn\)|naira\(shown\.amountNgn\)/, 'never a rounded transfer amount');
  assert.match(src, /styles\.exactAmount\}>\{ngnExact\(shown\.amountNgn\)\}/);
  assert.match(src, /<Shimmer height=\{18\} width=\{96\} \/>/);
  assert.match(src, /Getting your price…/);
  assert.match(src, /isReduceMotionEnabled/);
  assert.match(src, /held\.key === key/, 'a held price counts only for what is on screen');
});

// Timi, 21 Dec 2026: Continue without waiting; Activity tracks it, a yellow turning ring that goes green when it lands.
test('deposit states in Activity: yellow while it moves, green once in, red when it did not go through', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const at = (step, extra = {}) => r.depositState({ step, expiresAt: '2026-12-21T12:30:00Z', finishState: 'NONE', route: 'DIRECT', ...extra }, now);
  assert.deepEqual(at('pay'), { tone: 'processing', label: 'Waiting for your transfer' });
  assert.equal(at('pay', { expiresAt: '2026-12-21T11:00:00Z' }).tone, 'failed');
  assert.deepEqual(at('received'), { tone: 'processing', label: 'Processing' });
  assert.equal(at('sending').tone, 'processing');
  assert.deepEqual(at('done'), { tone: 'done', label: 'Added' });
  assert.equal(at('done', { finishState: 'NEEDED' }).tone, 'done', 'a started wallet holds the coins already');
  assert.deepEqual(at('done', { route: 'OPEN', finishState: 'NEEDED' }), { tone: 'processing', label: 'Tap to finish' });
  assert.equal(at('done', { route: 'OPEN', finishState: 'SHORT' }).tone, 'done');
  assert.equal(at('refunding').tone, 'processing');
  assert.equal(at('refunded').tone, 'failed');
  assert.equal(at('failed').label, "Didn't go through");
  assert.equal(r.anyMoving([{ step: 'done', expiresAt: '', finishState: 'DONE', route: 'DIRECT' }], now), false);
  assert.equal(r.anyMoving([{ step: 'sending', expiresAt: '', finishState: 'NONE', route: 'DIRECT' }], now), true);
  const home = readFileSync(join(projectRoot, 'components/crypto-wallet-body.tsx'), 'utf8');
  assert.match(home, /<NairaDepositRow /);
  assert.match(home, /anyMoving\(deposits, nowMs\)/);
  assert.match(home, /openActivityNext\.current/);
  const ring = readFileSync(join(projectRoot, 'components/naira-activity.tsx'), 'utf8');
  assert.match(ring, /isReduceMotionEnabled/);
  assert.match(ring, /borderTopColor: "transparent"/, 'an open ring that turns');
});

// Timi, 21 Dec 2026 (Onboard as the pattern, our colours): our own keypad, Make a transfer, Transfer sent with the ₦500 invite.
test('add money, make a transfer, transfer sent: the structure', () => {
  const src = readFileSync(join(projectRoot, 'app/crypto-wallet/naira.tsx'), 'utf8');
  assert.match(src, /function Keypad/);
  assert.doesNotMatch(src, /<TextInput/, 'no phone keyboard on Add money');
  assert.match(src, /centeredHeader\("Add money"\)/);
  assert.match(src, /centeredHeader\("Make a transfer"\)/);
  assert.match(src, /Send this exact amount/);
  assert.match(src, /TRANSFER SENT/);
  assert.match(src, /referral\.data\?\.rewardsOn/, 'the invite card only when rewards are on');
  assert.match(src, /\/rider-referral/);
  assert.match(src, /key: "referral\.summary"/, 'the Invite screen\'s own cache');
  assert.doesNotMatch(src, /payment partner|Linq/i);
  const home = readFileSync(join(projectRoot, 'components/crypto-wallet-body.tsx'), 'utf8');
  assert.match(home, /o\.step !== "pay" && o\.step !== "expired"/, 'a tap alone never shows in Activity');
});
