/**
 * Paying a ride from the Stellar wallet (15 Dec 2026): offered only for an open wallet with coins,
 * starting on NGNC when it covers the fare, and the price line under the amount.
 *
 *   node --test __tests__/stellar-ride-pay.test.mjs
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-stellar-ride-')), 'out.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/stellar-ride-pay.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const S = createRequire(import.meta.url)(outFile);
const C = createRequire(import.meta.url)((() => {
  const out = join(mkdtempSync(join(tmpdir(), 'wheelers-cash-s-')), 'out.cjs');
  execFileSync('npx', ['esbuild', join(projectRoot, 'lib/cash.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
  return out;
})());

const wallet = (state, usdc, ngnc) => ({ enabled: true, account: { state, balances: [{ coin: 'XLM', spendable: '5' }, { coin: 'USDC', spendable: usdc }, { coin: 'NGNC', spendable: ngnc }] } });

test('offered only for an open wallet with USDC or NGNC to spend', () => {
  assert.equal(S.stellarRideOffered(null), false);
  assert.equal(S.stellarRideOffered({ enabled: false }), false);
  assert.equal(S.stellarRideOffered(wallet('opening', '10', '0')), false);
  assert.equal(S.stellarRideOffered(wallet('open', '0', '0')), false, 'XLM alone does not pay rides');
  assert.equal(S.stellarRideOffered(wallet('open', '0', '500')), true);
  assert.equal(S.stellarRideOffered(wallet('open', '2.5', '0')), true);
});

test('NGNC first when it covers the fare, else USDC when there is some', () => {
  assert.equal(S.firstRideCoin(wallet('open', '10', '5000'), 3300), 'NGNC');
  assert.equal(S.firstRideCoin(wallet('open', '10', '1000'), 3300), 'USDC');
  assert.equal(S.firstRideCoin(wallet('open', '0', '1000'), 3300), 'NGNC');
});

test('the price line, and the accept says stellar', () => {
  assert.equal(S.rideRateLine('USDC', 3300, 1449.6), '₦3,300 · $1 = ₦1,450');
  assert.equal(S.rideRateLine('NGNC', 3300, 1), '₦3,300 · 1 NGNC = ₦1');
  assert.equal(C.acceptPaymentMethod('stellar'), 'stellar');
  assert.equal(C.acceptPaymentMethod('cash'), 'cash');
  assert.equal(C.acceptPaymentMethod('wallet'), 'wallet_balance');
  assert.equal(C.acceptPaymentMethod(undefined), 'wallet_balance');
});
