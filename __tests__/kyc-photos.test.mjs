/**
 * The application's photos go one per request (13 Dec 2026): a Samsung A03s
 * and an iPhone both showed "Your application was not sent" when every photo
 * went in one 20–50 MB request. Each photo is read, sent and let go; a photo
 * already sent is not sent again when Submit is tapped after a failure; a
 * server from before the photo route gets every photo in one request.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const projectRoot = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'wheelers-kyc-photos-'));
const bundle = (entry, name, externals = []) => {
  const outFile = join(outDir, name);
  execFileSync('npx', ['esbuild', join(projectRoot, entry), '--bundle', '--platform=node', '--format=cjs', ...externals.map((e) => `--external:${e}`), `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
  return outFile;
};
const require = createRequire(import.meta.url);
const { sendKycPhotos, sendKycApplication } = require(bundle('lib/kyc-photos.ts', 'kyc-photos.cjs'));
const { ACTION_NO_ANSWER_MESSAGE, NO_ANSWER_MESSAGE } = require(bundle('lib/request-time-limit.ts', 'time-limit.cjs'));

// lib/api.ts with the native modules stood in for, to see the exact requests it makes.
const nativeStubs = { 'expo-constants': { default: {} }, 'expo-secure-store': {}, 'expo-updates': {}, 'react-native': {} };
const apiFile = bundle('lib/api.ts', 'api.cjs', Object.keys(nativeStubs));
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request in nativeStubs ? nativeStubs[request] : realLoad.call(this, request, ...rest);
};
process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.wheelers.test';
const api = require(apiFile);
Module._load = realLoad;

/** A sender that records the order of reads and uploads, and how many photos were held at once. */
function recorder({ failOn, failWith } = {}) {
  const log = [];
  let held = 0;
  let mostHeld = 0;
  return {
    log,
    get mostHeld() { return mostHeld; },
    sender: {
      read: async (uri) => {
        held += 1;
        mostHeld = Math.max(mostHeld, held);
        log.push(`read ${uri}`);
        return `b64(${uri})`;
      },
      upload: async (part, image) => {
        log.push(`send ${part} ${image}`);
        held -= 1;
        if (failOn && image === `b64(${failOn})`) throw failWith ?? new Error('network');
        return `id:${part}:${image}`;
      },
    },
  };
}

class FakeApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
const answerOf = (error) => (error instanceof FakeApiError ? { status: error.status, code: error.code, message: error.message } : null);

test('every photo is sent on its own, one after the other, never two held at once', async () => {
  const r = recorder();
  const ids = await sendKycPhotos({ licence: 'lic', selfie: 'me', vehicle: ['c1', 'c2', 'c3'] }, 'driver-1', r.sender, new Map());
  assert.deepEqual(ids, {
    licencePhoto: 'id:licence:b64(lic)',
    selfiePhoto: 'id:selfie:b64(me)',
    vehiclePhotos: ['id:vehicle:b64(c1)', 'id:vehicle:b64(c2)', 'id:vehicle:b64(c3)'],
  });
  assert.equal(r.mostHeld, 1);
  assert.deepEqual(r.log, [
    'read lic', 'send licence b64(lic)', 'read me', 'send selfie b64(me)',
    'read c1', 'send vehicle b64(c1)', 'read c2', 'send vehicle b64(c2)', 'read c3', 'send vehicle b64(c3)',
  ]);
});

test('the application then carries only the ids, and the sent photos are forgotten once it went', async () => {
  const r = recorder();
  const sent = new Map();
  const bodies = [];
  await sendKycApplication({ licence: 'lic', selfie: 'me', vehicle: ['c1'] }, 'driver-1', { ...r.sender, answerOf, send: async (f) => { bodies.push(f); } }, sent);
  assert.deepEqual(bodies, [{ licencePhoto: 'id:licence:b64(lic)', selfiePhoto: 'id:selfie:b64(me)', vehiclePhotos: ['id:vehicle:b64(c1)'] }]);
  assert.equal(sent.size, 0);
});

test('Submit tapped again after a failure sends only what had not gone yet', async () => {
  const sent = new Map();
  const first = recorder({ failOn: 'c2' });
  await assert.rejects(sendKycApplication({ licence: 'lic', selfie: 'me', vehicle: ['c1', 'c2'] }, 'driver-1', { ...first.sender, answerOf, send: async () => {} }, sent));
  const again = recorder();
  const bodies = [];
  await sendKycApplication({ licence: 'lic', selfie: 'me', vehicle: ['c1', 'c2'] }, 'driver-1', { ...again.sender, answerOf, send: async (f) => { bodies.push(f); } }, sent);
  assert.deepEqual(again.log, ['read c2', 'send vehicle b64(c2)']);
  assert.deepEqual(bodies[0].vehiclePhotos, ['id:vehicle:b64(c1)', 'id:vehicle:b64(c2)']);
});

test("a server from before the photo route (its own 404 Not found): every photo in one request, as before", async () => {
  const r = recorder({ failOn: 'lic', failWith: new FakeApiError('Not found', 404) });
  const bodies = [];
  await sendKycApplication({ licence: 'lic', selfie: 'me', vehicle: ['c1', 'c2'] }, 'd', { ...r.sender, answerOf, send: async (f) => { bodies.push(f); } }, new Map());
  assert.deepEqual(bodies, [{ licenceImage: 'b64(lic)', selfieImage: 'b64(me)', vehicleImages: ['b64(c1)', 'b64(c2)'] }]);
});

test('any other 404 (no driver record) is not a reason to read every photo at once: it is said as it is', async () => {
  const r = recorder({ failOn: 'lic', failWith: new FakeApiError('Driver record not found', 404) });
  let sentAnything = false;
  await assert.rejects(
    sendKycApplication({ licence: 'lic', vehicle: ['c1'] }, 'd', { ...r.sender, answerOf, send: async () => { sentAnything = true; } }, new Map()),
    /Driver record not found/,
  );
  assert.equal(sentAnything, false);
  assert.deepEqual(r.log, ['read lic', 'send licence b64(lic)']);
});

test('a photo with no answer says the network is slow, never "it may have gone through"', async () => {
  const r = recorder({ failOn: 'c1', failWith: new Error(ACTION_NO_ANSWER_MESSAGE) });
  await assert.rejects(
    sendKycApplication({ vehicle: ['c1'] }, 'd', { ...r.sender, answerOf, send: async () => {} }, new Map()),
    (error) => error.message === NO_ANSWER_MESSAGE,
  );
});

test('the server no longer takes a photo sent earlier (BAD_PHOTO): the next tap sends every photo again', async () => {
  const sent = new Map();
  const r = recorder();
  await assert.rejects(sendKycApplication({ selfie: 'me' }, 'd', {
    ...r.sender, answerOf, send: async () => { throw new FakeApiError('A photo did not arrive. Send it again.', 400, 'BAD_PHOTO'); },
  }, sent), /did not arrive/);
  assert.equal(sent.size, 0);

  // Any other refusal keeps what was sent.
  await assert.rejects(sendKycApplication({ selfie: 'me' }, 'd', {
    ...r.sender, answerOf, send: async () => { throw new FakeApiError('Check your name, then send again.', 400, 'BAD_NAME'); },
  }, sent));
  assert.equal(sent.size, 1);
});

test('fix mode: only the parts given are sent; another account, or the same file as another part, is sent afresh', async () => {
  const sent = new Map();
  const r = recorder();
  const ids = await sendKycPhotos({ selfie: 'me' }, 'driver-1', r.sender, sent);
  assert.deepEqual(ids, { selfiePhoto: 'id:selfie:b64(me)' });

  const other = recorder();
  await sendKycPhotos({ selfie: 'me' }, 'driver-2', other.sender, sent);
  assert.deepEqual(other.log, ['read me', 'send selfie b64(me)']);

  const asCar = recorder();
  await sendKycPhotos({ vehicle: ['me'] }, 'driver-1', asCar.sender, sent);
  assert.deepEqual(asCar.log, ['read me', 'send vehicle b64(me)']);
});

test('a photo that cannot be read stops the sending there, and nothing after it is sent', async () => {
  const log = [];
  const sender = {
    read: async (uri) => { if (uri === 'gone') throw new Error('no such file'); return uri; },
    upload: async (part, image) => { log.push(`${part} ${image}`); return image; },
    answerOf,
    send: async () => { log.push('application'); },
  };
  await assert.rejects(sendKycApplication({ licence: 'lic', selfie: 'gone', vehicle: ['c1'] }, 'd', sender, new Map()), /no such file/);
  assert.deepEqual(log, ['licence lic']);
});

/** The requests lib/api.ts makes, with a stand-in for fetch. */
async function requestsOf(run) {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ photo: 'id-1', status: 'SUBMITTED', resubmitted: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
  return calls;
}

test('the exact requests: one photo, then Submit and Send for review with the ids the server reads', async () => {
  const calls = await requestsOf(async () => {
    await api.uploadDriverKycPhoto({ accessToken: 't', part: 'vehicle', image: 'AAAA' });
    await api.submitDriverKyc({
      accessToken: 't', photos: { licencePhoto: 'L', selfiePhoto: 'S', vehiclePhotos: ['V1', 'V2'] }, selfieCheck: 'passed',
      vehicleMake: 'Toyota', vehicleModel: 'Camry', vehiclePlate: 'LAG1', vehicleYear: 2019,
      legalName: 'Ada Obi', licenceNumber: 'ABC123456', licenceExpiresOn: '2027-01-01',
    });
    await api.resubmitDriverKyc({ accessToken: 't', selfiePhoto: 'S2', selfieCheck: 'skipped' });
  });
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [
    ['POST', 'https://api.wheelers.test/drivers/kyc/photo'],
    ['POST', 'https://api.wheelers.test/drivers/kyc/submit'],
    ['POST', 'https://api.wheelers.test/drivers/kyc/resubmit'],
  ]);
  assert.deepEqual(calls[0].body, { part: 'vehicle', image: 'AAAA' });
  assert.equal(calls[1].body.licencePhoto, 'L');
  assert.equal(calls[1].body.selfiePhoto, 'S');
  assert.deepEqual(calls[1].body.vehiclePhotos, ['V1', 'V2']);
  assert.equal(calls[1].body.selfieCheck, 'passed');
  assert.equal(calls[1].body.legalName, 'Ada Obi');
  assert.equal('licenceImage' in calls[1].body, false);
  assert.deepEqual(calls[2].body, { selfiePhoto: 'S2', selfieCheck: 'skipped' });
});

test('the exact request to a server from before the photo route: the photos themselves, as before', async () => {
  const calls = await requestsOf(() => api.submitDriverKyc({
    accessToken: 't', photos: { licenceImage: 'LB', selfieImage: 'SB', vehicleImages: ['VB'] },
    vehicleMake: 'Toyota', vehicleModel: 'Camry', vehiclePlate: 'LAG1', vehicleYear: 2019,
    legalName: 'Ada Obi', licenceNumber: 'ABC123456', licenceExpiresOn: '2027-01-01',
  }));
  assert.equal(calls[0].body.licenceImage, 'LB');
  assert.equal(calls[0].body.selfieImage, 'SB');
  assert.deepEqual(calls[0].body.vehicleImages, ['VB']);
  assert.equal('licencePhoto' in calls[0].body, false);
});

test('sign-up uses the sending above, and takes smaller photos', () => {
  const provider = readFileSync(join(projectRoot, 'lib/driver-onboarding.tsx'), 'utf8');
  assert.match(provider, /await sendKycApplication\(photos/);
  assert.doesNotMatch(provider, /Promise\.all\(data\.vehiclePhotos\.map\(uriToBase64\)\)/);
  for (const screen of ['vehicle-photos.tsx', 'licence-upload.tsx', 'face-verification.tsx']) {
    const source = readFileSync(join(projectRoot, 'app/driver/onboarding', screen), 'utf8');
    assert.doesNotMatch(source, /quality: 0\.7/, screen);
    assert.match(source, /quality: 0\.5/, screen);
  }
});
