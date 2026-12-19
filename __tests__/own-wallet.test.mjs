/**
 * The own-key crypto wallet (19 Dec 2026): the words, the three addresses, and
 * the sends the phone signs, against values made by the reference libraries
 * (stellar-sdk, @solana/web3.js + spl-token, ethers) for the same keys. The
 * server's own checks were run on these same functions in a sandbox, and a
 * Stellar Testnet send built by them went through (19 Dec 2026).
 *
 *   node --test __tests__/own-wallet.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-own-wallet-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, ['keys', 'stellar', 'solana', 'base', 'proof', 'encode', 'amounts'].map((m) => `export * from ${JSON.stringify(join(projectRoot, 'lib/own-wallet', m))};`).join('\n'));
const outFile = join(dir, 'out.cjs');
execFileSync('npx', ['esbuild', entry, '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const require = createRequire(import.meta.url);
const W = require(outFile);
const F = require('./own-wallet.fixtures.json');
const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

test('the same words give the same addresses as Freighter (SEP-5), Phantom and MetaMask', async () => {
  const k = await W.keysFrom(ABOUT);
  assert.equal(k.stellar.address, F.stellar);
  assert.equal(k.solana.address, 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
  assert.equal(k.base.address, '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  const sep5 = await W.keysFrom('illness spike retreat truth genius clock brain pass fit cave bargain toe');
  assert.equal(sep5.stellar.address, 'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
  // Typed loosely: capitals and extra spaces are the same words.
  assert.equal((await W.keysFrom(`  ${ABOUT.toUpperCase().replace(/ /g, '   ')} `)).base.address, k.base.address);
});

test('words: 12 or 24 real words with a right checksum; new ones are 12 and differ', async () => {
  assert.equal(W.wordsOk(ABOUT), true);
  assert.equal(W.wordsOk(ABOUT.replace(/about$/, 'abandon')), false, 'wrong checksum');
  assert.equal(W.wordsOk('abandon '.repeat(23) + 'art'), true, '24 words (Freighter)');
  assert.equal(W.wordsOk('abandon '.repeat(14) + 'about'), false, '15 words');
  assert.equal(W.wordsOk(ABOUT.replace('about', 'aboutt')), false, 'not a word');
  const a = W.newWords();
  const b = W.newWords();
  assert.equal(a.split(' ').length, 12);
  assert.equal(W.wordsOk(a), true);
  assert.notEqual(a, b);
  await assert.rejects(W.keysFrom('one two three'), /not right/);
  const picked = W.wordsToCheck(12);
  assert.equal(new Set(picked).size, 3);
  assert.deepEqual(picked, [...picked].sort((x, y) => x - y));
  assert.ok(picked.every((n) => n >= 1 && n <= 12));
});

test('Stellar: the send and "switch on USDC" are byte for byte what stellar-sdk makes', async () => {
  const k = await W.keysFrom(ABOUT);
  const base = { source: k.stellar.address, sequence: '1234', fee: 100, network: 'test', maxTime: 1800000000 };
  const pay = W.signStellar({ ...base, op: { type: 'payment', to: 'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6', coin: 'USDC', units: 15_000_000n }, memo: { type: 'text', value: 'exchange 42' } }, k.stellar.secret, k.stellar.publicKey);
  assert.equal(pay.xdr, F.stellarXdr);
  assert.equal(W.hex(pay.hash), F.stellarHash);
  assert.equal(W.signStellar({ ...base, op: { type: 'enableUsdc' } }, k.stellar.secret, k.stellar.publicKey).xdr, F.stellarTrustXdr);
  assert.throws(() => W.signStellar({ ...base, op: { type: 'payment', to: 'GABC', coin: 'XLM', units: 1n } }, k.stellar.secret, k.stellar.publicKey), /not a Stellar address/);
  assert.throws(() => W.signStellar({ ...base, op: { type: 'payment', to: F.stellar, coin: 'XLM', units: 1n }, memo: { type: 'text', value: 'x'.repeat(29) } }, k.stellar.secret, k.stellar.publicKey), /too long/);
  assert.throws(() => W.signStellar({ ...base, op: { type: 'payment', to: F.stellar, coin: 'XLM', units: -1n } }, k.stellar.secret, k.stellar.publicKey), /out of range/);
});

test('Solana: the SOL send is byte for byte web3.js; the USDC send (opening their account) is pinned', async () => {
  const k = await W.keysFrom(ABOUT);
  const blockhash = 'EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k';
  assert.equal(W.signSolana({ coin: 'SOL', from: k.solana.address, to: F.solDest, units: 1_500_000n, blockhash }, k.solana.secret).tx, F.solanaSolTx);
  // Same instructions, accounts and flags as web3.js + spl-token (checked 19 Dec); only the account order differs, which the network allows.
  assert.equal(W.signSolana({ coin: 'USDC', from: k.solana.address, to: F.solDest, units: 2_000_000n, blockhash, network: 'test', recipientAccountExists: false }, k.solana.secret).tx, F.solanaUsdcTxOurs);
  assert.equal(W.usdcAccountOf(F.solDest, 'test'), F.solUsdcAccount, "someone's USDC account, as spl-token works it out");
});

test('Base: ETH and USDC sends and the signed message are byte for byte what ethers makes', async () => {
  const k = await W.keysFrom(ABOUT);
  const usdc = W.signBase({ network: 'test', coin: 'USDC', to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', units: 2_500_000n, nonce: 3n, gas: 80_000n, maxFeePerGas: 11_000_000n, maxPriorityFeePerGas: 1_000_000n }, k.base.privateKey);
  assert.equal(usdc.raw, F.baseUsdcRaw);
  assert.equal(W.signBase({ network: 'test', coin: 'ETH', to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', units: 10n ** 15n, nonce: 0n, gas: 21_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 0n }, k.base.privateKey).raw, F.baseEthRaw);
  assert.equal(W.signBaseMessage('Wheelers test', k.base.privateKey), F.baseMessageSig);
});

test('the proof text is the server\'s, word for word', async () => {
  assert.equal(W.proofMessage('solana', 'test', 'ADDR', 'CODE'), 'Wheelers wallet\nI own this Solana address. This does not move any coins.\nAddress: ADDR\nNetwork: test\nCode: CODE');
  const k = await W.keysFrom(ABOUT);
  const signed = W.proveAddresses(k, 'test', 'ab'.repeat(16));
  assert.deepEqual(signed.map((s) => s.chain), ['stellar', 'solana', 'base']);
  assert.match(signed[2].signature, /^0x[0-9a-f]{130}$/);
});

test('addresses typed in: each chain\'s own check', () => {
  assert.ok(W.stellarKey('GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6'));
  assert.equal(W.stellarKey('GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ7'), null, 'one letter off');
  assert.equal(W.stellarKey('CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'), null, 'a contract');
  assert.equal(W.baseAddress('0x9858effd232b4033e47d90003d41ec34ecaeda94'), '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  assert.equal(W.baseAddress('0x9858EfFD232B4033E47d90003D41EC34EcaEda95'), null, 'mixed case, wrong checksum');
  assert.equal(W.solanaAddress('HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk'), 'HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk');
  assert.equal(W.solanaAddress('0xHAgk'), null);
});

test('amounts: typed text to units and back; Max on the chain\'s own coin leaves the fee', () => {
  assert.equal(W.toUnits('1.25', 6), 1_250_000n);
  assert.equal(W.toUnits('1,000', 7), 10_000_000_000n);
  assert.equal(W.toUnits('0.0000001', 6), null, 'more places than the coin has');
  assert.equal(W.toUnits('1e3', 6), null);
  assert.equal(W.toUnits('', 6), null);
  assert.equal(W.fromUnits(1_250_000n, 6), '1.25');
  assert.equal(W.fromUnits(10n ** 18n, 18), '1');
  assert.equal(W.maxSendable('USDC', 'base', 5n, 0n, 100n), 5n, 'USDC: all of it (the fee is in ETH)');
  assert.equal(W.maxSendable('ETH', 'base', 1000n, 1000n, 100n), 900n);
  assert.equal(W.maxSendable('XLM', 'stellar', 30_000_000n, 5_000_000n, 100n), 4_999_900n, 'Stellar: only what is not locked, less the fee');
  assert.equal(W.maxSendable('SOL', 'solana', 50n, 50n, 100n), 0n);
  assert.equal(W.dollars(3), '$3');
  assert.equal(W.dollars(1.5), '$1.50');
});
