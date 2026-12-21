/**
 * The car photos at sign-up: front, back, side and the open boot keep their places; front, back and boot are needed.
 *
 *   node --test __tests__/car-photos.test.mjs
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-car-photos-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/car-photos.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const { CAR_PHOTO_SLOTS, CAR_PHOTO_ORDER, carPhotosReady, withCarPhoto, carPhotosToSend, carPhotoPlacesToSend, hasAnyCarPhoto } = createRequire(import.meta.url)(outFile);

test('four places: front, back and boot needed, the side optional; an old draft\'s side stays the side', () => {
  assert.deepEqual(CAR_PHOTO_SLOTS.map((s) => [s.key, s.optional]), [['front', false], ['back', false], ['side', true], ['boot', false]]);
  assert.deepEqual(CAR_PHOTO_ORDER.map((i) => CAR_PHOTO_SLOTS[i].key), ['front', 'back', 'boot', 'side'], 'shown needed first');
});

test('ready only with front, back and boot', () => {
  assert.equal(carPhotosReady([]), false);
  assert.equal(carPhotosReady(['f', 'b']), false, 'no boot');
  assert.equal(carPhotosReady(['f', 'b', 's']), false, 'a draft from before the boot');
  assert.equal(carPhotosReady(['', 'b', 's', 'o']), false);
  assert.equal(carPhotosReady(['f', 'b', '', 'o']), true);
  assert.equal(carPhotosReady(['f', 'b', 's', 'o']), true);
});

test('setting a place keeps the others where they are; clearing empties only that place; never more than four', () => {
  let photos = withCarPhoto([], 2, 'side');
  assert.deepEqual(photos, ['', '', 'side', ''], 'the side first leaves the others empty');
  photos = withCarPhoto(photos, 0, 'front');
  photos = withCarPhoto(photos, 1, 'back');
  photos = withCarPhoto(photos, 3, 'boot');
  assert.deepEqual(photos, ['front', 'back', 'side', 'boot']);
  assert.deepEqual(withCarPhoto(photos, 1, 'back2'), ['front', 'back2', 'side', 'boot'], 'taken again');
  assert.deepEqual(withCarPhoto(photos, 2, null), ['front', 'back', '', 'boot'], 'the side removed');
  assert.deepEqual(withCarPhoto(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 0, 'x'), ['x', 'b', 'c', 'd'], 'an old list of seven becomes four places');
  assert.deepEqual(withCarPhoto(photos, 5, 'nope'), ['front', 'back', 'side', 'boot'], 'no fifth place');
});

test('sent in place order, empty places left out, each with its place', () => {
  assert.deepEqual(carPhotosToSend(['front', 'back', '', 'boot']), ['front', 'back', 'boot']);
  assert.deepEqual(carPhotoPlacesToSend(['front', 'back', '', 'boot']), ['front', 'back', 'boot'], 'a skipped side does not shift the boot into its place');
  assert.deepEqual(carPhotosToSend(['f', 'b', 's', 'o']), ['f', 'b', 's', 'o']);
  assert.deepEqual(carPhotoPlacesToSend(['f', 'b', 's', 'o']), ['front', 'back', 'side', 'boot']);
  assert.deepEqual(carPhotosToSend(['a', 'b', 'c', 'd', 'e']), ['a', 'b', 'c', 'd']);
  assert.equal(carPhotosToSend(['a', '', 'c', 'd']).length, carPhotoPlacesToSend(['a', '', 'c', 'd']).length);
  assert.equal(hasAnyCarPhoto(['', '', '', '']), false);
  assert.equal(hasAnyCarPhoto(['', 'b', '', '']), true);
});
