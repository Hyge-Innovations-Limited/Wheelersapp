/**
 * The name shown for where the phone is (lib/location.tsx): our server's name replaces the phone's (Apple's) when it
 * comes, even when the GPS has moved a few metres meanwhile (Timi, 10 Dec 2026: on Razak Balogun Street the app kept
 * Apple's "Ebun Street"; ours came a second or two later and was dropped because the fix had moved on).
 *
 *   node --test __tests__/spot-name.test.mjs
 *
 * Runs the real provider once with stand-ins for react, expo-location and the place lookups. LOCATION_SRC=<file>
 * runs another copy of lib/location.tsx (used to show the old code failing).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const require = createRequire(import.meta.url);
// The real path: the module cache is keyed by it (macOS puts the temp folder behind a symlink).
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wheelers-spot-name-')));

const stubs = {
  react: `const store = { values: [] }; globalThis.__spotState = store;
    module.exports = {
      useState(initial) { const i = store.values.length; store.values.push(typeof initial === 'function' ? initial() : initial);
        return [store.values[i], (next) => { store.values[i] = typeof next === 'function' ? next(store.values[i]) : next; }]; },
      useRef(initial) { return { current: initial }; },
      useCallback(fn) { return fn; },
      useMemo(fn) { return fn(); },
      useEffect(effect) { effect(); },
      createContext() { return { Provider: 'Provider' }; },
      useContext() { return null; },
    };`,
  'react/jsx-runtime': `module.exports = { jsx: () => null, jsxs: () => null, Fragment: 'Fragment' };`,
  'react-native': `module.exports = { Platform: { OS: 'ios' }, AppState: { addEventListener: () => ({ remove() {} }) } };`,
  '@react-native-async-storage/async-storage': `module.exports = { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} };`,
  'expo-location': `const p = globalThis.__phone; module.exports = {
      Accuracy: { High: 4, Highest: 6 },
      getForegroundPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
      getBackgroundPermissionsAsync: async () => ({ granted: false, canAskAgain: false }),
      getLastKnownPositionAsync: async () => null,
      getCurrentPositionAsync: () => (p.first ? Promise.resolve({ coords: p.first }) : new Promise(() => {})),
      watchPositionAsync: async (_o, cb) => { p.watch = cb; return { remove() {} }; },
      reverseGeocodeAsync: async (spot) => { p.phoneAsked.push(spot); return [{ street: 'Ebun Street', district: 'Lagos Mainland', city: 'Lagos' }]; },
    };`,
  '@/lib/dev-mock-location': `module.exports = { isMockLocationAvailable: () => false, loadMockLocationPreset: async () => null, saveMockLocationPreset: async () => {}, devFallbackFor: () => null };`,
  '@/lib/arrival-check': `module.exports = { readArrivalFix: async () => null, within: (work, fallback, ms) => Promise.race([work, new Promise((r) => setTimeout(() => r(fallback), ms))]) };`,
  '@/components/BackgroundLocationDisclosure': `module.exports = { BackgroundLocationDisclosure: () => null };`,
  '@/lib/google-places': `const p = globalThis.__phone; module.exports = {
      isPlusCode: () => false,
      ownPlacesOn: () => true,
      readableNameForSpot: (lat, lng) => new Promise((resolve) => p.oursAsked.push({ lat, lng, resolve })),
      rememberExactPlace: (label, spot) => p.pinned.push({ label, ...spot }),
      setPlaceSearchBias: () => {},
    };`,
};

const files = {};
for (const [name, body] of Object.entries(stubs)) {
  files[name] = join(dir, `${name.replace(/[^a-z0-9]+/gi, '_')}.cjs`);
  writeFileSync(files[name], body);
}
// A copy of the source with each import pointed at its stand-in (react/jsx-runtime is added by the bundler: aliased).
let source = readFileSync(process.env.LOCATION_SRC || join(projectRoot, 'lib/location.tsx'), 'utf8');
for (const [name, file] of Object.entries(files)) source = source.split(`from "${name}"`).join(`from ${JSON.stringify(file)}`);
const entry = join(dir, 'location.tsx');
writeFileSync(entry, source);
const outFile = join(dir, 'bundle.cjs');
execFileSync('npx', ['esbuild', entry, '--bundle', '--platform=node', '--format=cjs', '--jsx=automatic',
  `--alias:react/jsx-runtime=${files['react/jsx-runtime']}`, '--define:__DEV__=false', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Mounts the provider fresh, with the phone first at `first`; returns the phone and the shown spot. */
async function mount(first) {
  globalThis.__phone = { first, watch: null, phoneAsked: [], oursAsked: [], pinned: [] };
  delete require.cache[outFile];
  const { LocationProvider } = require(outFile);
  LocationProvider({ children: null });
  for (let i = 0; i < 5; i += 1) await settle();
  const phone = globalThis.__phone;
  const shown = () => globalThis.__spotState.values.find((v) => v && typeof v === 'object' && 'lat' in v && 'address' in v);
  return { phone, shown };
}

// On Rasaq Balogun Street, Surulere (our places data), and the same street 10 m on.
const RAZAK = { latitude: 6.494467, longitude: 3.361115, accuracy: 8 };
const TEN_M_ON = { latitude: 6.494557, longitude: 3.361115, accuracy: 8 };
const OURS = 'Rasaq Balogun Street, Iganmu';

test('our name replaces the phone\'s when it comes, though the GPS moved 10 m meanwhile', async () => {
  const { phone, shown } = await mount(RAZAK);
  assert.match(shown().address, /Ebun Street/, 'the phone\'s name first, at once');
  assert.equal(phone.oursAsked.length, 1);

  phone.watch({ coords: TEN_M_ON });
  await settle();
  assert.equal(phone.oursAsked.length, 1, 'a fix 10 m on reuses the name and asks nobody');

  phone.oursAsked[0].resolve(OURS);
  await settle();
  assert.equal(shown().address, OURS);
  assert.equal(shown().lat, TEN_M_ON.latitude, 'on where the phone is now');
  const pin = phone.pinned.at(-1);
  assert.deepEqual([pin.label, pin.lat, pin.lng], [OURS, TEN_M_ON.latitude, TEN_M_ON.longitude], 'the pickup point under our name is the newest fix');

  phone.watch({ coords: RAZAK });
  await settle();
  assert.equal(shown().address, OURS, 'and it stays ours on the next fix');
});

test('our name for a spot left far behind is not put on the new one', async () => {
  const { phone, shown } = await mount(RAZAK);
  const far = { latitude: RAZAK.latitude + 0.002, longitude: RAZAK.longitude, accuracy: 8 }; // about 220 m
  phone.watch({ coords: far });
  await settle();
  assert.equal(phone.oursAsked.length, 2, 'a real move asks again');
  phone.oursAsked[0].resolve(OURS);
  await settle();
  assert.equal(shown().lat, far.latitude);
  assert.notEqual(shown().address, OURS);
  phone.oursAsked[1].resolve('Bode Thomas Street, Surulere');
  await settle();
  assert.equal(shown().address, 'Bode Thomas Street, Surulere');
});

test('with the phone standing still, our name simply replaces the phone\'s', async () => {
  const { phone, shown } = await mount(RAZAK);
  phone.oursAsked[0].resolve(OURS);
  await settle();
  assert.equal(shown().address, OURS);
  assert.equal(shown().lat, RAZAK.latitude);
});

test('when our server cannot name it, the phone\'s name stays', async () => {
  const { phone, shown } = await mount(RAZAK);
  phone.oursAsked[0].resolve(null);
  await settle();
  assert.match(shown().address, /Ebun Street/);
});

// A driver's phone with location on whose one-off read never answers (Timi, 27 Dec 2026: "Location unavailable" on
// Go Online): the watch must still start, so the first fix it sends is the driver's spot.
test('a one-off read that never answers does not stop the watch: its first fix is the spot', async () => {
  const { phone, shown } = await mount(null);
  assert.equal(typeof phone.watch, 'function', 'the watch started without waiting on the read');
  phone.watch({ coords: RAZAK });
  await settle();
  assert.equal(shown().lat, RAZAK.latitude);
});
