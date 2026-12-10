/**
 * Regression guard for 5c21798 (Google's places through our server, last). With a server that never answers Google
 * (switch off, or an older server with no g=1 and no /places/place) the app behaves as before: our own places are
 * listed unmarked, their pins come with them, a pick and a typed booking need no second lookup, an old answer shape
 * still parses, and nothing is ever asked of Google or of /places/place.
 *
 *   node --test __tests__/regression-google-last.test.mjs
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
const dir = mkdtempSync(join(tmpdir(), 'wheelers-regression-google-last-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `export * from ${JSON.stringify(join(projectRoot, 'lib/google-places.ts'))};\nexport { configureOurPlaces, createOurPlaces } from ${JSON.stringify(join(projectRoot, 'lib/our-places.ts'))};\n`);
const outFile = join(dir, 'bundle.cjs');
execFileSync('npx', ['esbuild', entry, '--bundle', '--platform=node', '--format=cjs',
  `--alias:expo-constants=${join(here, 'stubs/expo-constants.cjs')}`, '--define:__DEV__=false', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY = 'app-key-never-used-here';
const require = createRequire(import.meta.url);
const { configureOurPlaces, createOurPlaces, fetchGooglePlaceSuggestions, rememberPickedPlace, resolvePlaceQuery } = require(outFile);

const MALL = { id: 'p00000000000000a1', name: 'Ikeja City Mall', area: 'Alausa, Lagos', address: 'Ikeja City Mall, Alausa, Lagos', kind: 'place', lat: 6.6154, lng: 3.3573 };
const YABA = { id: 'p00000000000000y1', name: 'Yaba Bus Stop', area: 'Yaba, Lagos', address: 'Yaba Bus Stop, Yaba, Lagos', kind: 'place', lat: 6.5095, lng: 3.3711 };
const calls = [];
// A server as at d87eb60 / switch off: ours only, no `google` key, /places/place is not a route there (404).
let answer = { provider: 'own', places: [MALL, YABA] };
const fetch = async (url) => {
  calls.push(url);
  if (/googleapis\.com/.test(url)) throw new Error('the app must not ask Google itself');
  if (url.includes('/places/place?')) return { ok: false, status: 404, json: async () => ({}) };
  if (url.includes('/places/pick')) return { ok: true, status: 202, json: async () => ({ ok: true }) };
  return { ok: true, status: 200, json: async () => answer };
};
configureOurPlaces({ baseUrl: () => 'https://api.test', token: async () => 'tok', fetch, newSession: () => 'sessREGRESS1' });
const settle = () => new Promise((r) => setTimeout(r, 0));
const placeCalls = () => calls.filter((u) => u.includes('/places/place?'));

test('new app, server with the switch off or older: ours listed unmarked, with pins, nothing asked but the search', async () => {
  calls.length = 0;
  const list = await fetchGooglePlaceSuggestions('ikeja city');
  assert.deepEqual(list.map((s) => [s.title, s.subtitle, s.address, s.fromGoogle === true]), [
    ['Ikeja City Mall', 'Alausa, Lagos', 'Ikeja City Mall, Alausa, Lagos', false],
    ['Yaba Bus Stop', 'Yaba, Lagos', 'Yaba Bus Stop, Yaba, Lagos', false],
  ]);
  assert.ok(list.every((s) => !('fromGoogle' in s) || s.fromGoogle !== true), 'no "Powered by Google" line would show');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/api\.test\/places\/search\?q=ikeja%20city/);
  assert.match(calls[0], /&g=1&session=sessREGRESS1$/, 'an older server just ignores these');
});

test('a pick of ours: its pin came with it; booking by the words needs no /places/place and no Google', async () => {
  const [mall] = await fetchGooglePlaceSuggestions('ikeja city mall');
  calls.length = 0;
  rememberPickedPlace(`${mall.title}, ${mall.subtitle}`, mall.id);
  const place = await resolvePlaceQuery(mall.address);
  assert.deepEqual([place.lat, place.lng], [MALL.lat, MALL.lng]);
  await settle();
  assert.equal(placeCalls().length, 0);
  assert.equal(calls.filter((u) => /googleapis/.test(u)).length, 0);
  assert.ok(calls.some((u) => u.includes('/places/pick')), 'the pick is still told to the server');
});

test('typed and sent without picking: ours first answer by its pin, no second lookup', async () => {
  calls.length = 0;
  const place = await resolvePlaceQuery('ikeja city mall');
  assert.deepEqual([place.lat, place.lng, place.address], [MALL.lat, MALL.lng, 'ikeja city mall']);
  assert.equal(placeCalls().length, 0);
});

test('an old server answer: entries without a pin or with bad fields are dropped, a stray google:false is ours', async () => {
  const s = createOurPlaces({ baseUrl: () => 'https://api.test', token: async () => 'tok', newSession: () => 'sessREGRESS2', fetch: async () => ({
    ok: true, status: 200, json: async () => ({ provider: 'own', places: [
      { id: 'p00000000000000a1', name: 'Has pin', area: 'Yaba, Lagos', address: 'Has pin, Yaba, Lagos', kind: 'place', lat: 6.5, lng: 3.37 },
      { id: 'p00000000000000a2', name: 'No pin', area: 'Yaba, Lagos', kind: 'place' },
      { id: 'p00000000000000a3', name: '', lat: 6.5, lng: 3.37 },
      { id: 'p00000000000000a4', name: 'Marked false', area: 'Yaba', lat: 6.5, lng: 3.37, google: false },
      { id: 'hack', name: 'Fake google', google: true },
      null,
    ] }) }) });
  const found = await s.search('yaba');
  assert.deepEqual(found.map((p) => p.title), ['Has pin', 'Marked false']);
  assert.ok(found.every((p) => typeof p.lat === 'number' && !p.google));
  assert.equal(s.isGoogle('own:hack'), false);
});

test('a server that answers provider google or an error still falls back as before (nothing new thrown)', async () => {
  const bad = createOurPlaces({ baseUrl: () => 'https://api.test', token: async () => 'tok', newSession: () => 'sessREGRESS3',
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ provider: 'google' }) }) });
  assert.equal(await bad.search('yaba').catch(() => 'threw').then((r) => (r === 'threw' ? 'threw' : 'ok')), 'ok');
  assert.equal(bad.isGoogle('own:anything'), false);
  assert.equal(await bad.resolve('own:anything'), null, 'nothing to resolve for an id never listed as Google');
});
