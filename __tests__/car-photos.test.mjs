/**
 * The car photos at sign-up: front, back and side keep their places; front and back are needed.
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
const { CAR_PHOTO_SLOTS, carPhotosReady, withCarPhoto, carPhotosToSend, hasAnyCarPhoto } = createRequire(import.meta.url)(outFile);

test('three places: front and back needed, the side optional', () => {
  assert.deepEqual(CAR_PHOTO_SLOTS.map((s) => [s.key, s.optional]), [['front', false], ['back', false], ['side', true]]);
});

test('ready only with front and back; the side alone or the front alone is not enough', () => {
  assert.equal(carPhotosReady([]), false);
  assert.equal(carPhotosReady(['f', '', '']), false);
  assert.equal(carPhotosReady(['', 'b', 's']), false);
  assert.equal(carPhotosReady(['f', 'b']), true);
  assert.equal(carPhotosReady(['f', 'b', '']), true);
  assert.equal(carPhotosReady(['f', 'b', 's']), true);
});

test('setting a place keeps the others where they are; clearing empties only that place; never more than three', () => {
  let photos = withCarPhoto([], 2, 'side');
  assert.deepEqual(photos, ['', '', 'side'], 'the side first leaves front and back empty');
  photos = withCarPhoto(photos, 0, 'front');
  photos = withCarPhoto(photos, 1, 'back');
  assert.deepEqual(photos, ['front', 'back', 'side']);
  assert.deepEqual(withCarPhoto(photos, 1, 'back2'), ['front', 'back2', 'side'], 'taken again');
  assert.deepEqual(withCarPhoto(photos, 2, null), ['front', 'back', ''], 'the side removed');
  assert.deepEqual(withCarPhoto(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 0, 'x'), ['x', 'b', 'c'], 'an old list of seven becomes three places');
  assert.deepEqual(withCarPhoto(photos, 5, 'nope'), ['front', 'back', 'side'], 'no fourth place');
});

test('sent front first, empty places left out', () => {
  assert.deepEqual(carPhotosToSend(['front', 'back', '']), ['front', 'back']);
  assert.deepEqual(carPhotosToSend(['front', 'back', 'side']), ['front', 'back', 'side']);
  assert.deepEqual(carPhotosToSend(['a', 'b', 'c', 'd']), ['a', 'b', 'c']);
  assert.equal(hasAnyCarPhoto(['', '', '']), false);
  assert.equal(hasAnyCarPhoto(['', 'b', '']), true);
});
