/**
 * Our own place search in the app (lib/our-places.ts): our server first, Google only when ours cannot answer, and
 * never an empty box because of us. A pick of ours tells the server what was typed and where in the list.
 *
 *   node --test __tests__/our-places.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(here, '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-our-places-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/our-places.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const require = createRequire(import.meta.url);
const { createOurPlaces, OWN_ID_PREFIX } = require(outFile);

const MALL = { id: 'osm:1', name: 'Ikeja City Mall', area: 'Alausa, Lagos', address: 'Ikeja City Mall, Alausa, Lagos', kind: 'place', lat: 6.6154, lng: 3.3573 };
const YABA = { id: 'osm:2', name: 'Yaba', area: 'Lagos', address: 'Yaba, Lagos', kind: 'area', lat: 6.5095, lng: 3.3711 };

function server(answer) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.includes('/places/pick')) return { ok: true, status: 202, json: async () => ({ ok: true }) };
    const a = typeof answer === 'function' ? await answer(url, init) : answer;
    if (a instanceof Error) throw a;
    return { ok: (a.status ?? 200) < 400, status: a.status ?? 200, json: async () => a.body };
  };
  return { calls, fetch };
}
const make = (s, extra = {}) => createOurPlaces({ baseUrl: () => 'https://api.test/', token: async () => 'tok', fetch: s.fetch, newSession: () => 'sessAAAA1111', ...extra });
/** Every search says the app can show Google's (g=1) and carries its search session. */
const G = '&g=1&session=sessAAAA1111';
const settle = () => new Promise((r) => setTimeout(r, 0));

test('ours answers: our places, with their pins, signed in; picking one needs no lookup and is told to the server', async () => {
  const s = server({ body: { provider: 'own', places: [MALL, YABA] } });
  const ours = make(s);
  const found = await ours.search('  ikeja city ');
  assert.deepEqual(found.map((p) => [p.id, p.title, p.subtitle, p.address]), [
    [`${OWN_ID_PREFIX}osm:1`, 'Ikeja City Mall', 'Alausa, Lagos', 'Ikeja City Mall, Alausa, Lagos'],
    [`${OWN_ID_PREFIX}osm:2`, 'Yaba', 'Lagos', 'Yaba, Lagos'],
  ]);
  assert.equal(s.calls[0].url, `https://api.test/places/search?q=ikeja%20city${G}`);
  assert.equal(s.calls[0].init.headers.authorization, 'Bearer tok');
  // The screen books by the words shown: they find the pin.
  assert.deepEqual(ours.spotForLabel('Ikeja City Mall, Alausa, Lagos'), { lat: 6.6154, lng: 3.3573, address: 'Ikeja City Mall, Alausa, Lagos' });
  assert.deepEqual(ours.spotForId(`${OWN_ID_PREFIX}osm:2`), { lat: 6.5095, lng: 3.3711, address: 'Yaba, Lagos' });
  assert.equal(ours.spotForId('ChIJgoogle'), null, "Google's ids are not ours");
  ours.picked(`${OWN_ID_PREFIX}osm:2`);
  await settle();
  const pick = s.calls.find((c) => c.url.endsWith('/places/pick'));
  assert.deepEqual(JSON.parse(pick.init.body), { typed: 'ikeja city', placeId: 'osm:2', position: 1, lat: 6.5095, lng: 3.3711 });
  ours.picked(`${OWN_ID_PREFIX}osm:2`);
  await settle();
  assert.equal(s.calls.filter((c) => c.url.endsWith('/places/pick')).length, 1, 'one pick per search');
});

test('switch off on the server: Google, and ours is not asked again for 10 minutes', async () => {
  let t = 1_000_000;
  const s = server({ body: { provider: 'google' } });
  const ours = make(s, { now: () => t });
  assert.equal(await ours.search('ikeja'), null);
  assert.equal(await ours.search('ikeja city'), null);
  assert.equal(s.calls.length, 1, 'asked once');
  t += 10 * 60 * 1000 + 1;
  await ours.search('ikeja');
  assert.equal(s.calls.length, 2, 'asked again after 10 minutes');
});

test('ours is the default: down, refusing, slow, signed out or a bad answer is said, never sent to Google', async () => {
  for (const answer of [new Error('network'), { status: 500, body: {} }, { status: 429, body: {} }, { body: { nonsense: true } }]) {
    await assert.rejects(make(server(answer)).search('ikeja'), /could not search for places/, JSON.stringify(answer?.body ?? String(answer)));
  }
  await assert.rejects(make(server({ body: { provider: 'own', places: [MALL] } }), { token: async () => null }).search('ikeja'), /could not search/, 'no sign-in');
  assert.equal(await make(server({ body: { provider: 'own', places: [MALL] } }), { baseUrl: () => null }).search('ikeja'), null, 'a build with no server address: Google');
  assert.deepEqual(await make(server({ body: { provider: 'own', places: [MALL] } })).search('i'), [], 'one letter: nothing, not asked, not Google');
  const slow = server(() => new Promise((resolve) => setTimeout(() => resolve({ body: { provider: 'own', places: [MALL] } }), 5000)));
  const started = Date.now();
  // The stand-in ignores the abort, so the time limit is what answers.
  const quick = make({ fetch: (url, init) => Promise.race([slow.fetch(url, init), new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))]) }, { timeLimitMs: 2500 });
  await assert.rejects(quick.search('ikeja'), /could not search/);
  assert.ok(Date.now() - started < 3500, 'the time limit answered, and an aborted search is not tried again');
});

test('an empty answer is the answer; the server saying google, or an older server with no such route (404): Google for 10 minutes', async () => {
  let t = 5_000_000;
  let answer = { body: { provider: 'own', places: [] } };
  const s = server(() => answer);
  const ours = make(s, { now: () => t });
  assert.deepEqual(await ours.search('chisco bus stop'), [], 'nothing found: an empty list, not null');
  assert.equal(ours.isOn(), true);
  answer = { status: 404, body: {} };
  assert.equal(await ours.search('ikeja'), null, 'no such route: Google');
  assert.equal(ours.isOn(), false);
  const asked = s.calls.length;
  assert.equal(await ours.search('ikeja city'), null);
  assert.equal(s.calls.length, asked, 'not asked again within 10 minutes');
  t += 10 * 60 * 1000 + 1;
  answer = { body: { provider: 'own', places: [MALL] } };
  assert.equal((await ours.search('ikeja'))[0].title, 'Ikeja City Mall', 'after 10 minutes: ours again');
  answer = { body: { provider: 'google' } };
  assert.equal(await ours.search('ikeja'), null, 'the server says google: Google');
  assert.equal(ours.isOn(), false);
});

test('naming the rider\'s own spot: ours by default; null when it cannot say; Google only when the server says so', async () => {
  let answer = { body: { provider: 'own', label: 'Herbert Macaulay Way, Yaba' } };
  const s = server(() => answer);
  const ours = make(s);
  assert.equal(await ours.nameSpot(6.5095, 3.3711), 'Herbert Macaulay Way, Yaba');
  assert.match(s.calls.at(-1).url, /\/places\/reverse\?lat=6\.5095&lng=3\.3711$/);
  answer = { body: { provider: 'own', label: null } };
  assert.equal(await ours.nameSpot(6.5, 3.4), null, 'cannot say: null (the phone\'s own words or the coordinates are used), not Google');
  answer = new Error('network');
  assert.equal(await ours.nameSpot(6.5, 3.4), null, 'down: null, not Google');
  answer = { body: { provider: 'google' } };
  assert.equal(await ours.nameSpot(6.5, 3.4), undefined, 'the server says google: undefined, ask Google');
  assert.equal(await ours.nameSpot(6.5, 3.4), undefined, 'and for the next 10 minutes without asking');
});

test('ours found nothing and a place from elsewhere was picked: the server hears what was typed, with no place and no pin', async () => {
  const s = server({ body: { provider: 'own', places: [] } });
  const ours = make(s);
  assert.deepEqual(await ours.search('chisco bus stop'), []);
  ours.picked('ChIJgoogle');
  await settle();
  const pick = s.calls.find((c) => c.url.endsWith('/places/pick'));
  assert.deepEqual(JSON.parse(pick.init.body), { typed: 'chisco bus stop', placeId: null, position: null });
});

test('a Google pick after ours had answers, or a pick from an older search: nothing is told', async () => {
  const s = server({ body: { provider: 'own', places: [MALL] } });
  const ours = make(s);
  await ours.search('ikeja');
  ours.picked('ChIJgoogle');
  await ours.search('ikeja city');
  ours.picked(`${OWN_ID_PREFIX}osm:9`); // not in the last list: a recent place
  await settle();
  assert.equal(s.calls.filter((c) => c.url.endsWith('/places/pick')).length, 0);
});

test('a connection dropped on the way is tried once more before anything is said (Lagos to the server on weak LTE)', async () => {
  let asked = 0;
  const flaky = { fetch: async () => {
    asked += 1;
    if (asked === 1) throw new TypeError('Network request failed');
    return { ok: true, status: 200, json: async () => ({ provider: 'own', places: [MALL] }) };
  } };
  const found = await make(flaky).search('ikeja');
  assert.equal(found[0].title, 'Ikeja City Mall');
  assert.equal(asked, 2);
  let twice = 0;
  const down = { fetch: async () => { twice += 1; throw new TypeError('Network request failed'); } };
  await assert.rejects(make(down).search('ikeja'), /could not search/);
  assert.equal(twice, 2, 'tried twice, then said');
});

test('the time limit in the app is 8 s: a slow answer within it is shown, not "could not search"', async () => {
  const s = server(() => new Promise((resolve) => setTimeout(() => resolve({ body: { provider: 'own', places: [MALL] } }), 3000)));
  const found = await make(s).search('ikeja');
  assert.equal(found[0].title, 'Ikeja City Mall', 'a 3 s answer (Lagos, weak LTE) arrives');
});

test('the rider\'s position goes with the search, rounded to about 100 m, so nearer places come first; none when unknown', async () => {
  const s = server({ body: { provider: 'own', places: [MALL] } });
  await make(s, { position: () => ({ lat: 6.496123456, lng: 3.360987654 }) }).search('aiyetoro');
  assert.equal(s.calls[0].url, `https://api.test/places/search?q=aiyetoro&lat=6.496&lng=3.361${G}`);
  await make(s, { position: () => null }).search('aiyetoro');
  assert.equal(s.calls[1].url, `https://api.test/places/search?q=aiyetoro${G}`);
});

// Google, last, through our server (Timi, 10 Dec 2026: "9 Tayo Joseph Street" was only in Google).
const TAYO = { id: 'gChIJtayoJoseph9abc', name: '9 Tayo Joseph Street', area: 'Surulere, Lagos', address: '9 Tayo Joseph Street, Surulere, Lagos', kind: 'place', google: true };
const JOSEPH = { id: 'p00000000000000j1', name: '9 Joseph Street', area: 'Ikeja, Lagos', address: '9 Joseph Street, Ikeja, Lagos', kind: 'street', lat: 6.6, lng: 3.35 };

test('Google\'s suggestion (no pin) is listed and marked; picking it asks our server for the pin in the same session, which then ends', async () => {
  let n = 0;
  const s = server((url) => url.includes('/places/place')
    ? { body: { place: { lat: 6.4975, lng: 3.353 } } }
    : { body: { provider: 'own', places: [TAYO, JOSEPH] } });
  const ours = make(s, { newSession: () => `sessNUMBER${++n}` });
  await ours.search('9 tayo');
  const found = await ours.search('9 tayo joseph');
  assert.match(s.calls[0].url, /&g=1&session=sessNUMBER1$/);
  assert.match(s.calls[1].url, /&g=1&session=sessNUMBER1$/, 'one session for the whole typing');
  assert.deepEqual(found.map((p) => [p.id, p.google === true]), [[`${OWN_ID_PREFIX}gChIJtayoJoseph9abc`, true], [`${OWN_ID_PREFIX}p00000000000000j1`, false]]);
  assert.equal('lat' in found[0], false, 'no pin until picked');
  assert.equal(ours.isGoogle(found[0].id), true);
  assert.equal(ours.isGoogle(found[1].id), false);
  assert.equal(ours.spotForId(found[0].id), null);

  const spot = await ours.resolve(found[0].id);
  assert.deepEqual(spot, { lat: 6.4975, lng: 3.353, address: '9 Tayo Joseph Street, Surulere, Lagos' });
  const place = s.calls.find((c) => c.url.includes('/places/place'));
  assert.equal(place.url, 'https://api.test/places/place?id=gChIJtayoJoseph9abc&session=sessNUMBER1');
  assert.equal(place.init.headers.authorization, 'Bearer tok');
  assert.deepEqual(ours.spotForLabel('9 Tayo Joseph Street, Surulere, Lagos'), spot, 'booking by the words shown finds the pin');
  await ours.search('another place');
  assert.match(s.calls.at(-1).url, /&session=sessNUMBER2$/, 'a new session after the pick');
  assert.equal(await ours.resolve(`${OWN_ID_PREFIX}p00000000000000j1`).then((x) => x.lat), 6.6, 'ours: its own pin, no lookup');
  assert.equal(s.calls.filter((c) => c.url.includes('/places/place')).length, 1);
});

test('a Google suggestion without a good id is dropped; its pin not found or the server down: null, never a made-up spot', async () => {
  const s = server((url) => url.includes('/places/place') ? { status: 404, body: { error: 'gone' } } : { body: { provider: 'own', places: [
    { ...TAYO, id: '../../etc' }, { ...TAYO, id: 'gChIJnowhereAtAll1', name: 'Nowhere' },
  ] } });
  const ours = make(s);
  const found = await ours.search('nowhere');
  assert.deepEqual(found.map((p) => p.title), ['Nowhere']);
  assert.equal(await ours.resolve(found[0].id), null);
  assert.equal(await ours.resolve(`${OWN_ID_PREFIX}gNeverShown123`), null, 'an id never shown is not asked about');
  assert.equal(s.calls.filter((c) => c.url.includes('/places/place')).length, 1);
});

test('a session lasts 3 minutes without a search, then a new one', async () => {
  let n = 0;
  let t = 1_000_000;
  const s = server({ body: { provider: 'own', places: [MALL] } });
  const ours = make(s, { newSession: () => `sessNUMBER${++n}`, now: () => t });
  await ours.search('ikeja');
  t += 2 * 60 * 1000;
  await ours.search('ikeja c');
  t += 3 * 60 * 1000 + 1;
  await ours.search('ikeja ci');
  assert.deepEqual(s.calls.map((c) => c.url.split('session=')[1]), ['sessNUMBER1', 'sessNUMBER1', 'sessNUMBER2']);
});
