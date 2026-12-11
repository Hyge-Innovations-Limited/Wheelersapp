/**
 * The ride:cancelled alert gate must not touch the other driver alerts: face_check:failed and group_done keep their own
 * alerts (they never go through cancelAlertFor), and a coded face-check cancel still reads as words.
 *
 *   node --test __tests__/cancel-alert-gate.test.mjs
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-cancel-gate-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/cancel-copy.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const { cancelAlertFor } = createRequire(import.meta.url)(outFile);
const src = readFileSync(join(projectRoot, 'lib/driver-session.tsx'), 'utf8');

const onTrip = { currentRide: { rideId: 'r1', group: null } };
const inGroup = { currentRide: { rideId: 'r1', group: { seats: [{ rideId: 'r1' }, { rideId: 's2' }] } } };

test('face check cancel shapes on the current trip: words, never the code', () => {
  const n = cancelAlertFor(onTrip, { rideId: 'r1', reason: 'face_check_failed', cancelledBy: 'system' });
  assert.equal(n.title, 'Trip cancelled');
  assert.doesNotMatch(n.body, /_/);
  assert.ok(cancelAlertFor(onTrip, { rideId: 'r1', reason: 'face_check_failed' }));
});

test('group_done shape (tripId, no rideId) as a cancel: not silenced, a seat of the trip still alerts', () => {
  assert.ok(cancelAlertFor(inGroup, { reason: 'group_done', cancelledBy: 'system' }));
  assert.ok(cancelAlertFor(inGroup, { rideId: 's2', cancelledBy: 'rider' }));
});

test('the gate is wired only to ride:cancelled; face_check:failed and group_done keep their own alerts', () => {
  const uses = src.match(/cancelAlertFor\(/g) ?? [];
  assert.equal(uses.length, 1);
  const cancelledBlock = src.slice(src.indexOf("if (type === 'ride:cancelled') {"));
  assert.ok(cancelledBlock.slice(0, 700).includes('cancelAlertFor('));
  assert.match(src, /if \(type === 'ride:face_check:failed'\) \{[\s\S]{0,250}Alert\.alert\('Face check', said\)/);
  assert.match(src, /if \(type === 'ride:group_done'\) \{[\s\S]{0,250}Alert\.alert\('Group ride over', 'Every rider left\.'\)/);
});

test('the gate reads the session before the message, and the driver\'s own cancel stays silent', () => {
  assert.match(src, /const sessionBeforeMessage = sessionRef\.current;\s*\n\s*setSession/);
  assert.match(src, /cancelAlertFor\(sessionBeforeMessage,/);
  assert.equal(cancelAlertFor(onTrip, { rideId: 'r1', reason: 'driver_cancelled', cancelledBy: 'driver' }), null);
});
