/**
 * Pick on the map (Timi, 23 Dec 2026): FROM and TO each have a map button; the rider drags the map under a pin,
 * the spot is named, and the trip goes from that exact point, never a search for its name.
 *
 *   node --test __tests__/map-pin-picker.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const constantsStub = join(here, 'stubs/expo-constants.cjs');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-map-pin-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/google-places.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:expo-constants=${constantsStub}`, '--define:__DEV__=false', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const { exactPlaceFor, rememberExactPlace, resolvePlaceQuery } = createRequire(import.meta.url)(outFile);

let searches = 0;
globalThis.fetch = async () => {
  searches += 1;
  throw new Error('no search expected');
};

test('a pinned spot goes out as its own point, with no search', async () => {
  rememberExactPlace('Tejuosho Market, Yaba', { lat: 6.5071, lng: 3.3712 });
  assert.deepEqual(await resolvePlaceQuery('tejuosho market, yaba'), { lat: 6.5071, lng: 3.3712, address: 'Tejuosho Market, Yaba' });
  assert.equal(searches, 0);
});

test('the map opens on the field’s own spot, or nowhere known', () => {
  rememberExactPlace('Ikeja City Mall', { lat: 6.6143, lng: 3.358 });
  assert.deepEqual(exactPlaceFor('  ikeja city mall '), { lat: 6.6143, lng: 3.358 });
  assert.equal(exactPlaceFor('Somewhere never picked'), null);
  assert.equal(exactPlaceFor(''), null);
});

test('FROM, every stop and TO each have a map button that opens the picker, and the clear and remove buttons stay', () => {
  const screen = readFileSync(join(projectRoot, 'app/destination-search.tsx'), 'utf8');
  assert.match(screen, /accessibilityLabel="Pick pickup on the map"[\s\S]*?openPinFor\("pickup"\)/);
  assert.match(screen, /accessibilityLabel="Pick destination on the map"[\s\S]*?openPinFor\(destinationIndex\)/);
  assert.match(screen, /accessibilityLabel=\{`Pick stop \$\{index \+ 1\} on the map`\}[\s\S]*?openPinFor\(index\)/);
  assert.match(screen, /accessibilityLabel=\{`Remove stop \$\{index \+ 1\}`\}/);
  assert.match(screen, /accessibilityLabel="Clear pickup"/);
  assert.match(screen, /accessibilityLabel="Clear destination"/);
  assert.match(screen, /<MapPinPicker[\s\S]*?onConfirm=\{handlePinConfirm\}/);
  // The pin's point is kept under the name before the field fills.
  assert.match(screen, /rememberExactPlace\(value, \{ lat, lng \}\);\s*handleSuggestionPress\(value, target\);/);
});

test('a spot nothing can name is never called "Current location"', () => {
  const location = readFileSync(join(projectRoot, 'lib/location.tsx'), 'utf8');
  assert.match(location, /export async function nameForPoint[\s\S]*?Pinned spot \(/);
  const picker = readFileSync(join(projectRoot, 'components/rider/map-pin-picker.tsx'), 'utf8');
  // Confirm waits for a still map, a name and a spot inside Lagos.
  assert.match(picker, /const ready = !moving && !naming && !!label && inLagos;/);
});
