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
const { inviteCodeOf, keepInviteCode, readInviteCode, forgetInviteCode, inviteLinkOf, inviteShareText, INVITE_KEPT_MS } = require(outFile);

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
  await keepInviteCode('TIMI', T);
  assert.equal(await readInviteCode(T + 60_000), 'TIMI');
  assert.equal(await readInviteCode(T + INVITE_KEPT_MS - 1), 'TIMI', 'still there through sign-in and restarts');
  assert.equal(await readInviteCode(T + INVITE_KEPT_MS + 1), null, 'older than a week');
  assert.equal(await readInviteCode(T + 2), null, 'and it is gone, not just hidden');

  await keepInviteCode('ADA1', T);
  await forgetInviteCode();
  assert.equal(await readInviteCode(T + 1), null);

  await keepInviteCode('ADA1', T);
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
