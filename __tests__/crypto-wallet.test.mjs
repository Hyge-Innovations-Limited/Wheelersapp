/**
 * Ride prices in USDC (19 Dec 2026): the same sum as the server, shown with two places.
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
