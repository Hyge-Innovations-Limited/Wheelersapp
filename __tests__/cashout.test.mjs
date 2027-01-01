/**
 * Crypto → naira on the phone (1 Jan 2027): the naira shown before the order, and when an order is too old to send to.
 *
 *   node --test __tests__/cashout.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-cashout-'));
const out = join(dir, 'cashout_rules.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/cashout-rules.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
const r = createRequire(import.meta.url)(out);

test('naira shown: the coin at the rate, rounded down; nothing without a rate or an amount', () => {
  assert.equal(r.nairaFor(10, 1465.42), 14654);
  assert.equal(r.nairaFor(0.01, 1465.42), 14, 'no minimum: tiny amounts still show');
  assert.equal(r.nairaFor(0, 1465.42), null);
  assert.equal(r.nairaFor(5, null), null);
  assert.equal(r.naira(14654.2), '₦14,654');
});

test('an order under 90 seconds from its end is not sent to', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  assert.equal(r.stillOpen('2027-01-01T12:09:00Z', now), true);
  assert.equal(r.stillOpen('2027-01-01T12:01:00Z', now), false);
  assert.equal(r.stillOpen('2027-01-01T11:59:00Z', now), false);
});
