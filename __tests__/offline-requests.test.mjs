// Offline drivers see the requests out there, to look at only (Timi, 25 Dec 2026).
//
//   node --test __tests__/offline-requests.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'wheelers-offline-'));
const stub = (name, body) => {
  const file = join(dir, `${name}.cjs`);
  writeFileSync(file, body);
  return file;
};
const stubs = {
  react: stub('react', 'module.exports = { useEffect() {}, useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] };'),
  'react-native': stub('rn', "module.exports = { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'ios' } };"),
  '@/lib/api': stub('api', 'class ApiError extends Error {}; module.exports = { ApiError, isBackendConfigured: () => true, postDriverOfflineRequests: async () => ({ items: [] }) };'),
  '@/lib/access-token': stub('token', 'module.exports = { getAccessTokenWithRetry: async () => "t" };'),
};
const outfile = join(dir, 'offline.cjs');
execFileSync(
  'npx',
  ['esbuild', join(projectRoot, 'lib/offline-requests.ts'), '--bundle', '--platform=node', '--format=cjs', ...Object.entries(stubs).map(([k, v]) => `--alias:${k}=${v}`), `--outfile=${outfile}`],
  { cwd: projectRoot, stdio: 'pipe' },
);
const { parseOfflineItems } = createRequire(import.meta.url)(outfile);

const NOW = Date.parse('2026-12-25T11:00:00.000Z');
const card = (rideId, extra = {}) => ({
  rideId,
  riderId: 'rider-1',
  pickup: { lat: 6.52, lng: 3.38, address: '15 Ayetoro St, Akoka' },
  destination: { lat: 6.6, lng: 3.35, address: '102 Opebi Rd, Ikeja' },
  stops: [],
  fareEstimateNgn: 5200,
  riderOfferNgn: 6000,
  pricingVersion: 5,
  expiresAt: new Date(NOW + 3 * 60_000).toISOString(),
  pickupDistanceKm: 2.4,
  viewOnly: true,
  ...extra,
});

test('the server cards become offers: open ones kept in order, closed or broken ones left out', () => {
  const later = card('later-1', { scheduled: true, scheduledFor: new Date(NOW + 5 * 3600_000).toISOString(), expiresAt: new Date(NOW + 4 * 3600_000).toISOString(), bidsCloseAt: new Date(NOW + 4 * 3600_000).toISOString(), listed: true });
  const offers = parseOfflineItems([card('now-1'), card('closed', { expiresAt: new Date(NOW - 1000).toISOString() }), { rideId: 'broken' }, later], NOW);
  assert.deepEqual(offers.map((o) => o.rideId), ['now-1', 'later-1']);
  assert.equal(offers[0].riderOfferNgn, 6000);
  assert.equal(offers[0].pickupDistanceKm, 2.4);
  assert.equal(offers[1].scheduled, true);
});

test('nothing usable: an empty list', () => {
  assert.deepEqual(parseOfflineItems(null, NOW), []);
  assert.deepEqual(parseOfflineItems({ items: [] }, NOW), []);
});

test('the driver\'s own offer still open on a card comes with it; none, or a broken amount: nothing (27 Dec 2026)', () => {
  const later = card('later-2', { scheduled: true, scheduledFor: new Date(NOW + 5 * 3600_000).toISOString(), expiresAt: new Date(NOW + 4 * 3600_000).toISOString(), listed: true, yourOfferNgn: 6100 });
  const [mine, plain, broken] = parseOfflineItems([later, card('now-2'), card('now-3', { yourOfferNgn: 'x' })], NOW);
  assert.equal(mine.yourOfferNgn, 6100);
  assert.equal(plain.yourOfferNgn, undefined);
  assert.equal(broken.yourOfferNgn, undefined);
});
