/**
 * Google, last, through our server (Timi, 10 Dec 2026: "9 Tayo Joseph Street" was only in Google). The real search
 * and pick path the screens use (lib/google-places.ts over lib/our-places.ts): Google's suggestion is marked for the
 * "Google Maps" line, its pin comes from our server on pick, in the search's session, and booking waits for it.
 * The app's own Google key is never used for it.
 *
 *   node --test __tests__/google-pick.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-google-pick-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export * from ${JSON.stringify(join(projectRoot, 'lib/google-places.ts'))};\nexport { configureOurPlaces } from ${JSON.stringify(join(projectRoot, 'lib/our-places.ts'))};\n`);
const outFile = join(dir, 'bundle.cjs');
execFileSync('npx', ['esbuild', entry, '--bundle', '--platform=node', '--format=cjs',
  `--alias:expo-constants=${join(here, 'stubs/expo-constants.cjs')}`, '--define:__DEV__=false', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY = 'app-key-never-used-here';
const require = createRequire(import.meta.url);
const { configureOurPlaces, confirmGooglePick, fetchGooglePlaceSuggestions, rememberPickedPlace, resolvePlaceQuery, PICK_FAILED } = require(outFile);

const TAYO = { id: 'gChIJtayoJoseph9abc', name: '9 Tayo Joseph Street', area: 'Surulere, Lagos', address: '9 Tayo Joseph Street, Surulere, Lagos', kind: 'place', google: true };
const JOSEPH = { id: 'p00000000000000j1', name: '9 Joseph Street', area: 'Ikeja, Lagos', address: '9 Joseph Street, Ikeja, Lagos', kind: 'street', lat: 6.6, lng: 3.35 };
const calls = [];
const PINS = { gChIJtayoJoseph9abc: { lat: 6.4975, lng: 3.353 }, gChIJabeokutaKuto01: { lat: 7.15, lng: 3.35 } };
let n = 0;
const fetch = async (url) => {
  calls.push(url);
  if (/googleapis\.com/.test(url)) throw new Error('the app must not ask Google itself');
  if (url.includes('/places/place')) {
    const pin = PINS[new URL(url).searchParams.get('id')];
    return pin ? { ok: true, status: 200, json: async () => ({ place: pin }) } : { ok: false, status: 404, json: async () => ({}) };
  }
  if (url.includes('/places/pick')) return { ok: true, status: 202, json: async () => ({ ok: true }) };
  const q = new URL(url).searchParams.get('q');
  if (q.includes('nowhere')) return { ok: true, status: 200, json: async () => ({ provider: 'own', places: [{ ...TAYO, id: 'gChIJnowhereAtAll1', name: 'Nowhere', address: 'Nowhere, Lagos' }] }) };
  if (q.includes('kuto')) return { ok: true, status: 200, json: async () => ({ provider: 'own', places: [{ ...TAYO, id: 'gChIJabeokutaKuto01', name: 'Kuto', address: 'Kuto, Lagos' }] }) };
  return { ok: true, status: 200, json: async () => ({ provider: 'own', places: [TAYO, JOSEPH] }) };
};
configureOurPlaces({ baseUrl: () => 'https://api.test', token: async () => 'tok', fetch, newSession: () => `sessNUMBER${++n}` });
const settle = () => new Promise((r) => setTimeout(r, 0));

test('the list: Google\'s first and marked (the screens show "Google Maps"), ours unmarked', async () => {
  const list = await fetchGooglePlaceSuggestions('9 tayo joseph');
  assert.deepEqual(list.map((s) => [s.title, s.subtitle, s.fromGoogle === true]), [
    ['9 Tayo Joseph Street', 'Surulere, Lagos', true],
    ['9 Joseph Street', 'Ikeja, Lagos', false],
  ]);
});

test('picked: its pin from our server in the same session, and booking by the words shown waits for it', async () => {
  calls.length = 0;
  const [tayo] = await fetchGooglePlaceSuggestions('9 tayo joseph s');
  const label = `${tayo.title}, ${tayo.subtitle}`;
  rememberPickedPlace(label, tayo.id);
  const place = await resolvePlaceQuery(label);
  assert.deepEqual(place, { lat: 6.4975, lng: 3.353, address: label });
  const asked = calls.filter((u) => u.includes('/places/place'));
  assert.deepEqual(asked, [`https://api.test/places/place?id=gChIJtayoJoseph9abc&session=${calls[0].split('session=')[1]}`], 'once, in the search\'s session');
  await settle();
  const pick = calls.find((u) => u.includes('/places/pick'));
  assert.ok(pick, 'the pick is told (the server keeps only what was typed)');
  assert.equal(calls.filter((u) => /googleapis/.test(u)).length, 0);
});

test('typed and sent without picking: Google\'s first answer is resolved through our server; not found is said', async () => {
  calls.length = 0;
  const place = await resolvePlaceQuery('9 tayo joseph street');
  assert.deepEqual(place, { lat: 6.4975, lng: 3.353, address: '9 tayo joseph street' });
  await assert.rejects(resolvePlaceQuery('nowhere at all'), /could not find/, 'Google\'s pin not found: said, never a made-up spot');
  assert.equal(calls.filter((u) => /googleapis/.test(u)).length, 0);
});

test('outside Lagos: the pin is refused as everywhere', async () => {
  // Abeokuta: our server says 404 for it; if it ever did not, the app still refuses.
  await assert.rejects(resolvePlaceQuery('kuto'), /outside Lagos/);
});

test('a screen waits for a Google pick\'s pin before moving on: ready, not found, or outside Lagos, said at the tap', async () => {
  const [tayo] = await fetchGooglePlaceSuggestions('9 tayo joseph str');
  assert.equal(await confirmGooglePick(`${tayo.title}, ${tayo.subtitle}`, tayo.id), null, 'ready: the field may fill');
  const [nowhere] = await fetchGooglePlaceSuggestions('nowhere again');
  assert.equal(await confirmGooglePick(nowhere.address, nowhere.id), PICK_FAILED);
  assert.equal(PICK_FAILED, 'Could not look that up. Try again.', 'the ride page\'s words');
  const [kuto] = await fetchGooglePlaceSuggestions('kuto again');
  assert.match(await confirmGooglePick(kuto.address, kuto.id), /only in Lagos/);
});
