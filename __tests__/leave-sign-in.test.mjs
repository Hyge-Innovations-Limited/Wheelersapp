/**
 * Signed in (Timi, 23 Dec 2026): Back must never reach the sign-up or sign-in screens again, on the driver side
 * (Apple, Google, email, and the dashboard after approval) or the rider side (Apple, Google; the phone code already did).
 *
 *   node --test __tests__/leave-sign-in.test.mjs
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-leave-sign-in-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/leave-sign-in.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const { replaceClearingHistory } = createRequire(import.meta.url)(outFile);

// A stack like expo-router's: dismissAll goes back to the first screen, replace swaps the top one.
const stackRouter = (screens) => {
  const stack = [...screens];
  return {
    stack,
    canDismiss: () => stack.length > 1,
    dismissAll: () => stack.splice(1),
    replace: (href) => { stack[stack.length - 1] = href; },
  };
};

test('the sign-in screens behind are cleared: home is all that is left', () => {
  const router = stackRouter(['/', '/welcome', '/driver-auth', '/account-auth']);
  replaceClearingHistory(router, '/driver/(tabs)/home');
  assert.deepEqual(router.stack, ['/driver/(tabs)/home']);
});

test('nothing behind: a plain replace', () => {
  const router = stackRouter(['/splash']);
  replaceClearingHistory(router, '/rider');
  assert.deepEqual(router.stack, ['/rider']);
});

test('every sign-in ending uses it, driver and rider', () => {
  const uses = (file, n) => {
    const src = readFileSync(join(projectRoot, file), 'utf8');
    assert.equal(src.split('replaceClearingHistory(router,').length - 1, n, file);
  };
  uses('hooks/use-driver-sign-in.ts', 2);
  uses('app/driver-code.tsx', 1);
  uses('app/account-auth.tsx', 1);
  uses('app/rider-auth.tsx', 2);
  uses('app/driver/onboarding/pending.tsx', 2);
  // The rider's phone code clears it its own way.
  assert.match(readFileSync(join(projectRoot, 'lib/finish-rider-sign-in.ts'), 'utf8'), /if \(router\.canDismiss\(\)\) router\.dismissAll\(\);/);
});
