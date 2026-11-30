/**
 * Every request has a time limit (Timi, 27 Nov 2026): on a weak network a request that never answers used to keep the
 * screen loading until the rider left the app. A read gets one more go; an action is never sent twice.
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
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-time-limit-')), 'time-limit.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/request-time-limit.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const { fetchJsonWithin, NoAnswerError, NO_ANSWER_MESSAGE, ACTION_NO_ANSWER_MESSAGE, READ_TIME_LIMIT_MS, ACTION_TIME_LIMIT_MS } = createRequire(import.meta.url)(outFile);

const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
/** A fetch that never answers until it is cut, as React Native's does on a stalled connection. */
const hanging = (_url, init) => new Promise((_, reject) => {
  init.signal.addEventListener('abort', () => reject(new Error('Aborted')));
});
const noSleep = async () => {};

test('the limits: 15 s for a read, 120 s for an action (an ID check may take 90 s)', () => {
  assert.equal(READ_TIME_LIMIT_MS, 15_000);
  assert.equal(ACTION_TIME_LIMIT_MS, 120_000);
});

test('an answer in time comes back with its body', async () => {
  const { response, payload } = await fetchJsonWithin(async () => ok({ fare: 3200 }), 'u', {}, { read: true, limitMs: 50, sleep: noSleep });
  assert.equal(response.status, 200);
  assert.deepEqual(payload, { fare: 3200 });
});

test('a read with no answer is cut and tried once more, which can bring the price', async () => {
  let calls = 0;
  const signals = [];
  const fetchFn = (url, init) => {
    calls += 1;
    signals.push(init.signal);
    return calls === 1 ? hanging(url, init) : Promise.resolve(ok({ fare: 3200 }));
  };
  const { payload } = await fetchJsonWithin(fetchFn, 'u', {}, { read: true, limitMs: 30, sleep: noSleep });
  assert.deepEqual(payload, { fare: 3200 });
  assert.equal(calls, 2);
  assert.equal(signals[0].aborted, true, 'the stuck connection is cut, not left open');
  assert.notEqual(signals[0], signals[1], 'the second go is a new request');
});

test('a read that gets no answer twice says the network is slow (never "Aborted")', async () => {
  let calls = 0;
  await assert.rejects(
    fetchJsonWithin((u, i) => { calls += 1; return hanging(u, i); }, 'u', {}, { read: true, limitMs: 20, sleep: noSleep }),
    (error) => error instanceof NoAnswerError && error.message === NO_ANSWER_MESSAGE,
  );
  assert.equal(calls, 2);
});

test('an action with no answer is never sent twice, and the person is told to check first, not to try again', async () => {
  let calls = 0;
  await assert.rejects(
    fetchJsonWithin((u, i) => { calls += 1; return hanging(u, i); }, 'u', { method: 'POST' }, { read: false, limitMs: 20, sleep: noSleep }),
    (error) => error instanceof NoAnswerError && error.message === ACTION_NO_ANSWER_MESSAGE && !/try again/i.test(error.message),
  );
  assert.equal(calls, 1);
});

test('a dropped connection on a read is tried once more; on an action it is not', async () => {
  let reads = 0;
  const { payload } = await fetchJsonWithin(async () => { reads += 1; if (reads === 1) throw new TypeError('Network request failed'); return ok({ a: 1 }); }, 'u', {}, { read: true, limitMs: 50, sleep: noSleep });
  assert.deepEqual(payload, { a: 1 });
  assert.equal(reads, 2);

  let actions = 0;
  await assert.rejects(
    fetchJsonWithin(async () => { actions += 1; throw new TypeError('Network request failed'); }, 'u', {}, { read: false, limitMs: 50, sleep: noSleep }),
    /Network request failed/,
  );
  assert.equal(actions, 1);
});

test('an error answer from the server is the answer: not tried again', async () => {
  let calls = 0;
  const { response, payload } = await fetchJsonWithin(async () => { calls += 1; return new Response(JSON.stringify({ error: 'Rides are only in Lagos.' }), { status: 400 }); }, 'u', {}, { read: true, limitMs: 50, sleep: noSleep });
  assert.equal(response.status, 400);
  assert.deepEqual(payload, { error: 'Rides are only in Lagos.' });
  assert.equal(calls, 1);
});

test('a body that never finishes is cut too', async () => {
  const stalledBody = async (_u, init) => ({
    status: 200,
    ok: true,
    json: () => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('Aborted')))),
  });
  await assert.rejects(fetchJsonWithin(stalledBody, 'u', {}, { read: false, limitMs: 20, sleep: noSleep }), NoAnswerError);
});

test('an empty answer (204) has a null body', async () => {
  const { response, payload } = await fetchJsonWithin(async () => new Response(null, { status: 204 }), 'u', {}, { read: false, limitMs: 50, sleep: noSleep });
  assert.equal(response.status, 204);
  assert.equal(payload, null);
});
