/**
 * The passkey crypto wallet (19 Dec 2026): what goes to the phone's passkey and back to the server,
 * amounts, today's limit, and the 24/48-hour waits as shown.
 *
 *   node --test __tests__/crypto-wallet.test.mjs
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-crypto-wallet-')), 'out.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/crypto-wallet-format.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const F = createRequire(import.meta.url)(outFile);

const prepared = {
  moveId: 'm1', kind: 'send', coin: 'USDC', amount: '5', to: 'G…', fee: 0,
  challenge: 'Y2hhbGxlbmdl', allowCredentials: ['cred-a', 'cred-b'], expiresAt: '2026-12-19T12:00:00Z',
};

test('base64url matches Node for every length', () => {
  for (let n = 0; n < 70; n++) {
    const bytes = new Uint8Array(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255));
    assert.equal(F.base64Url(bytes), Buffer.from(bytes).toString('base64url'), `length ${n}`);
  }
});

test("the passkey prompt gets the server's options as they are", () => {
  const options = { challenge: 'abc', rpId: 'wheelersng.com', allowCredentials: [{ id: 'x', type: 'public-key' }], userVerification: 'required' };
  assert.deepEqual(F.passkeyOptions({ ...prepared, options }, 'other.com'), options);
});

test('without server options: built from the challenge, user verification required', () => {
  const o = F.passkeyOptions(prepared, 'wheelersng.com');
  assert.equal(o.challenge, 'Y2hhbGxlbmdl');
  assert.equal(o.rpId, 'wheelersng.com');
  assert.equal(o.userVerification, 'required');
  assert.deepEqual(o.allowCredentials, [{ id: 'cred-a', type: 'public-key' }, { id: 'cred-b', type: 'public-key' }]);
});

test("the passkey's answer goes back field for field; missing parts are empty, never undefined", () => {
  const answer = { id: 'cred-a', rawId: 'cred-a', type: 'public-key', response: { authenticatorData: 'AD', clientDataJSON: 'CD', signature: 'SG', userHandle: 'U' } };
  assert.deepEqual(F.submitBody(prepared, answer), { moveId: 'm1', credentialId: 'cred-a', authenticatorData: 'AD', clientDataJSON: 'CD', signature: 'SG' });
  assert.deepEqual(F.submitBody(prepared, {}), { moveId: 'm1', credentialId: '', authenticatorData: '', clientDataJSON: '', signature: '' });
});

const now = Date.parse('2026-12-19T12:00:00Z');
const wallet = {
  coins: [{ coin: 'USDC', amount: '10', ngn: 14000 }, { coin: 'XLM', amount: '0', ngn: 0 }],
  history: [
    { kind: 'send', coin: 'USDC', amount: '3', status: 'SUCCESS', at: '2026-12-19T08:00:00Z' },
    { kind: 'send', coin: 'USDC', amount: '2', status: 'SUBMITTED', at: '2026-12-19T11:00:00Z' },
    { kind: 'send', coin: 'USDC', amount: '50', status: 'FAILED', at: '2026-12-19T11:30:00Z' },
    { kind: 'send', coin: 'USDC', amount: '7', status: 'SUCCESS', at: '2026-12-18T11:00:00Z' },
    { kind: 'send', coin: 'XLM', amount: '9', status: 'SUCCESS', at: '2026-12-19T11:00:00Z' },
    { kind: 'add-phone', coin: null, amount: null, status: 'SUCCESS', at: '2026-12-19T11:00:00Z' },
  ],
};

test("left today counts this coin's sends in the last 24 hours, not failed ones", () => {
  assert.equal(F.sentToday(wallet, 'USDC', now), 5);
  assert.equal(F.sentToday(wallet, 'XLM', now), 9);
});

test('naira per coin only when the wallet holds some and there is a price', () => {
  assert.equal(F.nairaPerCoin(wallet, 'USDC'), 1400);
  assert.equal(F.nairaPerCoin(wallet, 'XLM'), null);
  assert.equal(F.nairaPerCoin({ coins: [{ coin: 'USDC', amount: '5', ngn: null }] }, 'USDC'), null);
});

test('waits read as hours, then minutes', () => {
  assert.equal(F.inHours('2026-12-20T11:00:00Z', now), 'in 23 h');
  assert.equal(F.inHours('2026-12-19T12:40:00Z', now), 'in 40 min');
  assert.equal(F.inHours('2026-12-19T12:00:30Z', now), 'any moment');
  assert.equal(F.inHours(null, now), 'soon');
});

test('coin amounts: grouped, at most 4 places', () => {
  assert.equal(F.coinAmount('1234.56789'), '1,234.5679');
  assert.equal(F.coinAmount('5'), '5');
});

test('ride prices in USDC: same sum as the server, rounded up to the cent, two places shown', () => {
  assert.equal(F.usdcForNaira(6200, 1503.54, 1), 4.17);
  assert.equal(F.usdcForNaira(3300, 1503.54, 1), 2.22);
  assert.equal(F.usdcForNaira(1400, 1400, 1), 1.01, 'no floating-point extra cent');
  for (let ngn = 1500; ngn <= 30000; ngn += 50) {
    const usdc = F.usdcForNaira(ngn, 1503.54, 1);
    assert.ok(usdc * 1503.54 >= ngn * 1.01 - 1e-6, `${ngn} covers fare + fee`);
    assert.ok((usdc - 0.01) * 1503.54 < ngn * 1.01, `${ngn} not a cent more`);
  }
  assert.equal(F.usdcText(4.17), '4.17 USDC');
  assert.equal(F.usdcText(5), '5.00 USDC');
  assert.equal(F.usdcText(1234.5), '1,234.50 USDC');
});
