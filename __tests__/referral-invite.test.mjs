/**
 * A friend's invite link (app.wheelersng.com/join/CODE) opened the app: the code
 * is kept a week for sign-up or "Got a code from a friend?", then forgotten; the
 * rider app shares the app link, or the WhatsApp one from a server before it.
 *
 *   node --test __tests__/referral-invite.test.mjs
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
const storage = join(here, 'stubs/async-storage.cjs');
const api = join(here, 'stubs/referral-api.cjs');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-invite-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/referral-invite.ts'), '--bundle', '--platform=node', '--format=cjs',
  `--alias:@react-native-async-storage/async-storage=${storage}`, `--alias:@/lib/api=${api}`,
  `--external:${storage}`, `--external:${api}`, `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const require = createRequire(import.meta.url);
const {
  inviteCodeOf, keepInviteCode, readInviteCode, readInvite, forgetInviteCode, inviteLinkOf, inviteShareText, INVITE_KEPT_MS,
  codeFromReferrer, pickUpInviteCode, addInviteToNewAccount,
} = require(outFile);
const storage_ = require(storage);

const T = 1_000_000_000;

test('the code out of the link: tidied, and nothing that is not a code', () => {
  assert.equal(inviteCodeOf('timi'), 'TIMI');
  assert.equal(inviteCodeOf('ti%20mi'), 'TIMI');
  assert.equal(inviteCodeOf('%E0%A4%A'), 'E0A4A', 'a broken escape is read as it is');
  assert.equal(inviteCodeOf('AB'), null);
  assert.equal(inviteCodeOf(undefined), null);
  assert.equal(inviteCodeOf(['TIMI']), null);
});

test('kept a week, then gone; forgotten once used', async () => {
  await keepInviteCode('TIMI', {}, T);
  assert.equal(await readInviteCode(T + 60_000), 'TIMI');
  assert.equal(await readInviteCode(T + INVITE_KEPT_MS - 1), 'TIMI', 'still there through sign-in and restarts');
  assert.equal(await readInviteCode(T + INVITE_KEPT_MS + 1), null, 'older than a week');
  assert.equal(await readInviteCode(T + 2), null, 'and it is gone, not just hidden');

  await keepInviteCode('ADA1', {}, T);
  await forgetInviteCode();
  assert.equal(await readInviteCode(T + 1), null);

  await keepInviteCode('ADA1', {}, T);
  assert.equal(await readInviteCode(T - 1), null, 'a clock moved back does not keep it for ever');
});

test('shared: the app link, the WhatsApp link from an older server, the code alone with neither', () => {
  assert.equal(inviteLinkOf({ appLink: 'https://app.wheelersng.com/join/TIMI', shareLink: 'https://wa.me/2348141979106?text=REF-TIMI' }), 'https://app.wheelersng.com/join/TIMI');
  assert.equal(inviteLinkOf({ shareLink: 'https://wa.me/2348141979106?text=REF-TIMI' }), 'https://wa.me/2348141979106?text=REF-TIMI');
  assert.equal(inviteLinkOf({ appLink: null, shareLink: null }), '');
  assert.equal(inviteLinkOf(null), '');
  assert.equal(
    inviteShareText('TIMI', 'https://app.wheelersng.com/join/TIMI'),
    'Ride with Wheelers and name your own price. Use my code TIMI: app.wheelersng.com/join/TIMI',
  );
  assert.equal(inviteShareText('TIMI', ''), 'Ride with Wheelers and name your own price. Use my code TIMI.');
});

const reset = () => storage_.__store.clear();
const deps = (over = {}) => ({
  os: 'android',
  signedIn: async () => false,
  readReferrer: async () => 'wheelers_ref=TIMI&utm_source=google-play',
  askServer: async () => null,
  ...over,
});

test('the code in Google Play\'s install referrer', () => {
  assert.equal(codeFromReferrer('wheelers_ref=TIMI'), 'TIMI');
  assert.equal(codeFromReferrer('utm_source=google-play&wheelers_ref=ti%20mi&utm_medium=x'), 'TIMI');
  assert.equal(codeFromReferrer('utm_source=google-play&utm_medium=organic'), null, 'an ordinary install');
  assert.equal(codeFromReferrer('wheelers_ref=AB'), null);
  assert.equal(codeFromReferrer(null), null);
});

test('a new Android install from the link: the code is picked up once, as one to add with nothing typed', async () => {
  reset();
  let reads = 0;
  const android = deps({ readReferrer: async () => { reads += 1; return 'wheelers_ref=TIMI'; } });
  assert.equal(await pickUpInviteCode(android, T), 'TIMI');
  assert.deepEqual(await readInvite(T + 1), { code: 'TIMI', auto: true });
  await forgetInviteCode();
  assert.equal(await pickUpInviteCode(android, T + 2), null, 'the referrer is read once per install');
  assert.equal(reads, 1);
});

test('an iPhone asks the server; signed in, or a code already kept, nothing is asked', async () => {
  reset();
  let asked = 0;
  const iphone = deps({ os: 'ios', askServer: async () => { asked += 1; return 'ada1'; } });
  assert.equal(await pickUpInviteCode({ ...iphone, signedIn: async () => true }, T), null);
  assert.equal(asked, 0);
  assert.equal(await pickUpInviteCode(iphone, T), 'ADA1');
  assert.deepEqual(await readInvite(T + 1), { code: 'ADA1', auto: true });
  assert.equal(await pickUpInviteCode(iphone, T + 2), null, 'one is kept already');
  assert.equal(asked, 1);
  reset();
  assert.equal(await pickUpInviteCode(deps({ os: 'ios', askServer: async () => { throw new Error('offline'); } }), T), null);
  assert.equal(await readInvite(T + 1), null);
  assert.equal(await pickUpInviteCode(deps({ os: 'web' }), T), null);
});

test('signed in: a link\'s code goes on the account; refused it is forgotten, offline it waits; a typed-in one is not sent', async () => {
  reset();
  const sent = [];
  const refusal = (failure) => failure.status === 400;
  await keepInviteCode('TIMI', { auto: true }, T);
  assert.equal(await addInviteToNewAccount(async (code) => { sent.push(code); }, refusal, T + 1), true);
  assert.deepEqual(sent, ['TIMI']);
  assert.equal(await readInvite(T + 2), null);

  await keepInviteCode('TIMI', { auto: true }, T);
  assert.equal(await addInviteToNewAccount(async () => { throw Object.assign(new Error('offline'), { status: 0 }); }, refusal, T + 1), false);
  assert.deepEqual(await readInvite(T + 2), { code: 'TIMI', auto: true }, 'kept for next time');
  assert.equal(await addInviteToNewAccount(async () => { throw Object.assign(new Error('too old'), { status: 400 }); }, refusal, T + 3), false);
  assert.equal(await readInvite(T + 4), null, 'refused: forgotten');

  await keepInviteCode('TIMI', { auto: false }, T);
  assert.equal(await addInviteToNewAccount(async (code) => { sent.push(code); }, refusal, T + 1), false);
  assert.deepEqual(sent, ['TIMI'], 'a code kept while signed in only waits in the box');
  assert.deepEqual(await readInvite(T + 2), { code: 'TIMI', auto: false });
});
