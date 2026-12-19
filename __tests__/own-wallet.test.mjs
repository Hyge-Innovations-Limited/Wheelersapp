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
writeFileSync(entry, ['keys', 'stellar', 'solana', 'base', 'proof', 'encode', 'amounts', 'assets'].map((m) => `export * from ${JSON.stringify(join(projectRoot, 'lib/own-wallet', m))};`).join('\n'));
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

test('swaps the phone signs match stellar-sdk and ethers byte for byte (Stellar path payment; Base approve + Uniswap)', async () => {
  const k = await W.keysFrom(ABOUT);
  const stellar = W.signStellar(
    { source: k.stellar.address, sequence: '1234', fee: 100, network: 'test', maxTime: 1800000000, op: { type: 'swap', send: 'XLM', units: 100_000_000n, least: 12_000_000n, path: [{ code: 'EURC', issuer: 'GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO' }] } },
    k.stellar.secret,
    k.stellar.publicKey,
  );
  assert.equal(stellar.xdr, F.stellarSwapXdr);

  const fees = { network: 'test', maxFeePerGas: 11_000_000n, maxPriorityFeePerGas: 1_000_000n };
  const approve = W.signBaseCall({ ...fees, to: W.USDC_TOKEN.test, value: 0n, data: W.approveData(W.SWAP_ROUTER.test, 2_000_000n), nonce: 3n, gas: 70_000n }, k.base.privateKey);
  assert.equal(approve.raw, F.baseApproveRaw);
  const data = W.multicallData(1800000000n, [
    W.exactInputSingleData({ tokenIn: W.USDC_TOKEN.test, tokenOut: W.WETH, poolFee: 500, recipient: W.ADDRESS_THIS, amountIn: 2_000_000n, least: 400_000_000_000_000n }),
    W.unwrapWethData(400_000_000_000_000n, k.base.address),
  ]);
  assert.equal(W.signBaseCall({ ...fees, to: W.SWAP_ROUTER.test, value: 0n, data, nonce: 4n, gas: 300_000n }, k.base.privateKey).raw, F.baseSwapRaw);
  // Sends still sign exactly as before (moved onto signBaseCall).
  assert.equal(W.signBase({ network: 'test', coin: 'USDC', to: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', units: 2_500_000n, nonce: 3n, gas: 80_000n, maxFeePerGas: 11_000_000n, maxPriorityFeePerGas: 1_000_000n }, k.base.privateKey).raw, F.baseUsdcRaw);
  // A swap with nothing to get back is never built.
  assert.throws(() => W.signStellar({ source: k.stellar.address, sequence: '1', fee: 100, network: 'test', maxTime: 1, op: { type: 'swap', send: 'XLM', units: 1n, least: 0n, path: [] } }, k.stellar.secret, k.stellar.publicKey));
});

test('a Jupiter swap is signed only when this wallet alone signs and pays for it', async () => {
  const k = await W.keysFrom(ABOUT);
  const me = W.fromBase58(k.solana.address);
  const other = new Uint8Array(32).fill(5);
  assert.notDeepEqual(other, me);
  const v0 = (payer, signers = 1) => Uint8Array.from([0x80, signers, 0, 1, 2, ...payer, ...new Uint8Array(32).fill(9), ...new Uint8Array(32).fill(7), 1, 1, 0, 1, 9, 1, ...new Uint8Array(32).fill(3), 1, 0, 1, 1]);
  const unsigned = (msg) => W.base64(Uint8Array.from([1, ...new Uint8Array(64), ...msg]));
  const out = W.signPrepared(unsigned(v0(me)), k.solana.address, k.solana.secret);
  const bytes = W.fromBase64(out.tx);
  assert.deepEqual(bytes.subarray(65), v0(me), 'the message is left exactly as it came');
  assert.equal(out.id, W.base58(bytes.subarray(1, 65)));
  assert.throws(() => W.signPrepared(unsigned(v0(other)), k.solana.address, k.solana.secret), /not one to sign/);
  assert.throws(() => W.signPrepared(unsigned(v0(me, 2)), k.solana.address, k.solana.secret), /not one to sign/);
});

test('coins, MetaMask style: USDC is one row across networks (7 and 6 places), biggest first, unread never shown as 0', () => {
  const chains = [
    { chain: 'stellar', read: true, exists: true, usdcReady: true, coins: [{ coin: 'USDC', decimals: 7, units: '15000000', ngn: 2250 }, { coin: 'XLM', decimals: 7, units: '25000000', ngn: 1500 }] },
    { chain: 'solana', read: true, exists: true, usdcReady: true, coins: [{ coin: 'USDC', decimals: 6, units: '250000', ngn: 375 }, { coin: 'SOL', decimals: 9, units: '0', ngn: 0 }] },
    { chain: 'base', read: true, exists: true, usdcReady: true, coins: [{ coin: 'USDC', decimals: 6, units: '3000000', ngn: 4500 }, { coin: 'ETH', decimals: 18, units: '1000000000000000', ngn: 6000 }] },
  ];
  const all = W.assetsOf(chains);
  assert.deepEqual(all.map((a) => [a.coin, a.amount, a.ngn]), [['USDC', '4.75', 7125], ['ETH', '0.001', 6000], ['XLM', '2.5', 1500], ['SOL', '0', 0]]);
  assert.equal(W.totalNgn(all), 14625);
  assert.deepEqual(W.assetsOf(chains, 'base').map((a) => [a.coin, a.amount]), [['ETH', '0.001'], ['USDC', '3']]);
  assert.equal(W.ngnPerCoin(chains, 'ETH'), 6000000);
  const unread = chains.map((c) => (c.chain === 'solana' ? { ...c, read: false } : c));
  const u = W.assetsOf(unread).find((a) => a.coin === 'USDC');
  assert.equal(u.amount, null);
  assert.equal(u.ngn, null);
  assert.equal(W.totalNgn(W.assetsOf(unread)), null);
  assert.equal(W.amountFor(1n, 18), '<0.000001');
  assert.equal(W.amountFor(1234567890000000000000n, 18), '1,234.56789');
  const moves = [{ coin: 'USDC', toCoin: 'ETH', chain: 'base', kind: 'swap' }, { coin: 'XLM', toCoin: null, chain: 'stellar', kind: 'send' }];
  assert.equal(W.movesFor(moves, 'ETH').length, 1, 'a swap into ETH shows on ETH');
  assert.equal(W.movesFor(moves, undefined, 'stellar').length, 1);
});

test('a fee beyond what a move ever costs is never signed, whatever the server says (Stellar 0.01 XLM; Base 1,000,000 gas at 5 gwei)', async () => {
  const k = await W.keysFrom(ABOUT);
  const stellar = (fee) => W.signStellar({ source: k.stellar.address, sequence: '1', fee, network: 'test', maxTime: 1, op: { type: 'enableUsdc' } }, k.stellar.secret, k.stellar.publicKey);
  assert.ok(stellar(100_000).xdr);
  for (const fee of [100_001, 10 ** 9, 99, 1.5, Number.NaN]) assert.throws(() => stellar(fee), /network fee is too high/);
  const base = (over) => W.signBaseCall({ network: 'test', to: W.SWAP_ROUTER.test, value: 0n, data: W.approveData(W.SWAP_ROUTER.test, 1n), nonce: 0n, gas: 300_000n, maxFeePerGas: 11_000_000n, maxPriorityFeePerGas: 1_000_000n, ...over }, k.base.privateKey);
  assert.ok(base({ gas: 1_000_000n, maxFeePerGas: 5_000_000_000n }).raw);
  for (const over of [{ gas: 1_000_001n }, { gas: 0n }, { maxFeePerGas: 5_000_000_001n }, { maxPriorityFeePerGas: 12_000_000n }, { maxPriorityFeePerGas: -1n }]) {
    assert.throws(() => base(over), /network fee is too high/);
  }
});
