/**
 * Lists shown at once from the phone (Timi, 10 Dec 2026: "Loading your transactions" on a bad network is terrible):
 * a screen's last copy kept per user, read back after the app restarts, wiped at sign-out; and copies fetched ahead
 * at sign-in, only when missing or old, never twice at once, never in the way when the network fails.
 *
 *   node --test __tests__/kept-copy.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-kept-')), 'kept-copy.cjs');

// One bundle for both, so they share the same store in memory, as in the app.
execFileSync('npx', [
  'esbuild', '--bundle', '--platform=node', '--format=cjs', '--sourcefile=kept-entry.ts',
  `--alias:expo-secure-store=${join(here, 'stubs/secure-store.cjs')}`,
  `--alias:@react-native-async-storage/async-storage=${join(here, 'stubs/async-storage.cjs')}`,
  `--outfile=${outFile}`,
], {
  cwd: projectRoot,
  stdio: ['pipe', 'pipe', 'pipe'],
  input: "export * from './lib/kept-copy'; export { memory, clearCachedQueries } from './lib/cache-store';",
});

const req = createRequire(import.meta.url);
const kept = req(outFile);
const token = (sub) => `x.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.y`;
const as = (sub) => async () => token(sub);

test('a list kept for one person comes back for them, never for another, and is still there after the app restarts', async () => {
  assert.equal(await kept.readKept(as('ada'), 'feed.all'), null, 'nothing kept yet');
  await kept.keepCopy(as('ada'), 'feed.all', { posts: [{ id: 'p1' }], nextCursor: 'c2' });
  assert.deepEqual(await kept.readKept(as('ada'), 'feed.all'), { posts: [{ id: 'p1' }], nextCursor: 'c2' });
  assert.equal(await kept.readKept(as('bayo'), 'feed.all'), null, 'another person sees nothing of it');
  kept.memory.clear(); // the app closed and opened again
  assert.deepEqual(await kept.readKept(as('ada'), 'feed.all'), { posts: [{ id: 'p1' }], nextCursor: 'c2' }, 'read back from the phone');
  assert.equal(await kept.readKept(async () => null, 'feed.all'), null, 'signed out: nothing');
});

test('signing out wipes every kept list', async () => {
  await kept.keepCopy(as('ada'), 'support.chat', { messages: [1, 2] });
  await kept.clearCachedQueries();
  assert.equal(await kept.readKept(as('ada'), 'support.chat'), null);
});

test('fetched ahead: when nothing is kept, fetched and kept; a fresh copy is left alone; an old one is fetched again', async () => {
  let calls = 0;
  const copy = { key: 'wallet.transactions', fetcher: async () => { calls += 1; return [{ id: `t${calls}` }]; }, staleMs: 60_000 };
  await kept.prefetchCached(as('chidi'), copy);
  assert.equal(calls, 1);
  assert.deepEqual(await kept.readKept(as('chidi'), 'wallet.transactions'), [{ id: 't1' }], 'the wallet finds it at once');
  await kept.prefetchCached(as('chidi'), copy);
  assert.equal(calls, 1, 'fresh: not fetched again');
  kept.memory.clear();
  await kept.prefetchCached(as('chidi'), copy);
  assert.equal(calls, 1, 'fresh on the phone after a restart: not fetched again');
  await kept.prefetchCached(as('chidi'), { ...copy, staleMs: -1 });
  assert.equal(calls, 2, 'old: fetched again');
  assert.deepEqual(await kept.readKept(as('chidi'), 'wallet.transactions'), [{ id: 't2' }]);
});

test('fetched ahead: a bad network never throws and keeps the copy there was; two at once fetch once; signed out fetches nothing', async () => {
  await kept.keepCopy(as('dayo'), 'trips.past', [{ id: 'old' }]);
  const failing = { key: 'trips.past', fetcher: async () => { throw new Error('network'); }, staleMs: -1 };
  await kept.prefetchCached(as('dayo'), failing);
  assert.deepEqual(await kept.readKept(as('dayo'), 'trips.past'), [{ id: 'old' }], 'the kept copy stays');

  let calls = 0;
  let release;
  const slow = { key: 'wallet.overview', fetcher: () => { calls += 1; return new Promise((r) => { release = () => r({ balanceNgn: 22.13 }); }); }, staleMs: 60_000 };
  const first = kept.prefetchCached(as('eko'), slow);
  await new Promise((r) => setTimeout(r, 10));
  const second = kept.prefetchCached(as('eko'), slow);
  await new Promise((r) => setTimeout(r, 10));
  release();
  await Promise.all([first, second]);
  assert.equal(calls, 1, 'one fetch for two asks');

  let asked = 0;
  await kept.prefetchCached(async () => null, { key: 'wallet.overview', fetcher: async () => { asked += 1; return {}; }, staleMs: 0 });
  assert.equal(asked, 0);
});
