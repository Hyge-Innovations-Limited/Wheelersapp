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
const make = (s, extra = {}) => createOurPlaces({ baseUrl: () => 'https://api.test/', token: async () => 'tok', fetch: s.fetch, ...extra });
const settle = () => new Promise((r) => setTimeout(r, 0));

test('ours answers: our places, with their pins, signed in; picking one needs no lookup and is told to the server', async () => {
  const s = server({ body: { provider: 'own', places: [MALL, YABA] } });
  const ours = make(s);
  const found = await ours.search('  ikeja city ');
  assert.deepEqual(found.map((p) => [p.id, p.title, p.subtitle, p.address]), [
    [`${OWN_ID_PREFIX}osm:1`, 'Ikeja City Mall', 'Alausa, Lagos', 'Ikeja City Mall, Alausa, Lagos'],
    [`${OWN_ID_PREFIX}osm:2`, 'Yaba', 'Lagos', 'Yaba, Lagos'],
  ]);
  assert.equal(s.calls[0].url, 'https://api.test/places/search?q=ikeja%20city');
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

test('ours down, refusing, slow, signed out or finding nothing: Google for this search, the box is never empty because of us', async () => {
  for (const answer of [new Error('network'), { status: 500, body: {} }, { status: 429, body: {} }, { body: { provider: 'own', places: [] } }, { body: { nonsense: true } },
    { body: { provider: 'own', places: [{ id: 1, name: '', lat: 'x' }] } }]) {
    assert.equal(await make(server(answer)).search('ikeja'), null, JSON.stringify(answer?.body ?? String(answer)));
  }
  assert.equal(await make(server({ body: { provider: 'own', places: [MALL] } }), { token: async () => null }).search('ikeja'), null, 'no sign-in');
  assert.equal(await make(server({ body: { provider: 'own', places: [MALL] } }), { baseUrl: () => null }).search('ikeja'), null, 'no server');
  assert.equal(await make(server({ body: { provider: 'own', places: [MALL] } })).search('i'), null, 'one letter: not asked');
  const slow = server(() => new Promise((resolve) => setTimeout(() => resolve({ body: { provider: 'own', places: [MALL] } }), 5000)));
  const started = Date.now();
  // The stand-in ignores the abort, so the time limit is what answers.
  const quick = make({ fetch: (url, init) => Promise.race([slow.fetch(url, init), new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))]) });
  assert.equal(await quick.search('ikeja'), null);
  assert.ok(Date.now() - started < 3500, 'the 2.5 s time limit answered');
});

test('ours found nothing and the rider picked Google: the server hears what was typed, with no place and no pin', async () => {
  const s = server({ body: { provider: 'own', places: [] } });
  const ours = make(s);
  assert.equal(await ours.search('chisco bus stop'), null);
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
