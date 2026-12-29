/**
 * A photo no longer on the phone (Timi, 29 Dec 2026): Caleb tapped Submit for hours and saw only "Your application
 * was not sent"; nothing reached the server, his papers had. Cheap phones clear the app's photo cache, and every tap
 * failed reading the same gone file. Now Submit says which photo, opens its step, and the form forgets that photo.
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
const outDir = mkdtempSync(join(tmpdir(), 'wheelers-photo-gone-'));
const bundle = (entry, name, externals = []) => {
  const outFile = join(outDir, name);
  execFileSync('npx', ['esbuild', join(projectRoot, entry), '--bundle', '--platform=node', '--format=cjs', ...externals.map((e) => `--external:${e}`), `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
  return outFile;
};
const require = createRequire(import.meta.url);
const { sendKycApplication, PhotoGoneError } = require(bundle('lib/kyc-photos.ts', 'kyc-photos.cjs'));

// lib/driver-onboarding.tsx with the native modules stood in for.
const nativeStubs = {
  'expo-constants': { default: {} }, 'expo-secure-store': {}, 'expo-updates': {}, 'react-native': {},
  'expo-file-system': { File: class {} }, '@react-native-async-storage/async-storage': { default: {} },
};
const onboardingFile = bundle('lib/driver-onboarding.tsx', 'onboarding.cjs', Object.keys(nativeStubs));
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request in nativeStubs ? nativeStubs[request] : realLoad.call(this, request, ...rest);
};
process.env.EXPO_PUBLIC_API_BASE_URL = 'https://api.wheelers.test';
const { withoutGonePhoto } = require(onboardingFile);
Module._load = realLoad;

const GONE = 'file:///cache/ImagePicker/selfie.jpg';
const sender = ({ gone = [GONE], answers = {} } = {}) => {
  const calls = { read: [], upload: [], sent: 0 };
  return {
    calls,
    read: async (uri) => {
      calls.read.push(uri);
      if (gone.includes(uri)) throw new Error(`Call to function 'FileSystemFile.base64' has been rejected.\n→ Caused by: java.io.FileNotFoundException: ${uri}: open failed: ENOENT (No such file or directory)`);
      return 'aGVsbG8=';
    },
    exists: (uri) => !gone.includes(uri),
    upload: async (part) => { calls.upload.push(part); if (answers.upload) throw answers.upload; return `id-${part}-${calls.upload.length}`; },
    answerOf: (error) => error?.status ? { status: error.status, code: error.code, message: error.message } : null,
    send: async () => { calls.sent += 1; },
  };
};
const photos = { licence: 'file:///cache/licence.jpg', selfie: GONE, vehicle: ['file:///cache/front.jpg'] };

test('a photo whose file is gone: Submit fails saying which photo, nothing more is sent', async () => {
  const s = sender();
  await assert.rejects(sendKycApplication(photos, 'acct', s, new Map()), (error) => {
    assert.ok(error instanceof PhotoGoneError);
    assert.equal(error.part, 'selfie');
    assert.equal(error.uri, GONE);
    return true;
  });
  assert.deepEqual(s.calls.upload, ['licence'], 'the licence before it was sent; nothing after');
  assert.equal(s.calls.sent, 0, 'the application is not sent');
});

test('a car photo gone says vehicle; a licence gone says licence', async () => {
  const front = 'file:///cache/front.jpg';
  await assert.rejects(sendKycApplication(photos, 'acct', sender({ gone: [front] }), new Map()), (e) => e instanceof PhotoGoneError && e.part === 'vehicle');
  await assert.rejects(sendKycApplication(photos, 'acct', sender({ gone: [photos.licence] }), new Map()), (e) => e instanceof PhotoGoneError && e.part === 'licence');
});

test('a read that fails on a file still there is the same error as before, not "gone"', async () => {
  const s = sender();
  s.exists = () => true;
  await assert.rejects(sendKycApplication(photos, 'acct', s, new Map()), (e) => !(e instanceof PhotoGoneError) && /FileNotFoundException/.test(e.message));
  const noCheck = sender();
  delete noCheck.exists;
  await assert.rejects(sendKycApplication(photos, 'acct', noCheck, new Map()), (e) => !(e instanceof PhotoGoneError));
});

test('a photo already sent is not read again, so its file being gone does not stop Submit', async () => {
  const sent = new Map();
  const first = sender({ gone: [] });
  first.send = async () => { throw Object.assign(new Error('Try again'), { status: 503 }); };
  await assert.rejects(sendKycApplication(photos, 'acct', first, sent));
  const second = sender({ gone: [GONE] });
  await sendKycApplication(photos, 'acct', second, sent);
  assert.equal(second.calls.sent, 1);
  assert.deepEqual(second.calls.read, [], 'every photo was already sent');
});

test('a server from before the photo route (all in one request): a gone photo says which too', async () => {
  const s = sender();
  s.upload = async () => { throw Object.assign(new Error('Not found'), { status: 404 }); };
  // The licence read fails the photo route, then the one-request path reads every photo.
  await assert.rejects(sendKycApplication({ licence: photos.licence, selfie: GONE }, 'acct', s, new Map()), (e) => e instanceof PhotoGoneError && e.part === 'selfie');
});

test('the form forgets only the gone photo, so its step opens empty', () => {
  const data = {
    legalDetails: { legalName: 'Caleb Hary' }, phoneVerified: true, licenceUri: 'file:///l.jpg', licenceType: 'image',
    selfieUri: GONE, selfieCheck: { score: 0.9 }, vehiclePhotos: ['file:///f.jpg', GONE, 'file:///s.jpg', ''],
    vehicleInfo: { make: 'Toyota' }, fixSteps: null, vehicleDraft: null,
  };
  const noSelfie = withoutGonePhoto(data, { part: 'selfie', uri: GONE });
  assert.equal(noSelfie.selfieUri, null);
  assert.equal(noSelfie.selfieCheck, null);
  assert.equal(noSelfie.licenceUri, 'file:///l.jpg');
  assert.deepEqual(noSelfie.vehiclePhotos, data.vehiclePhotos);
  const noCar = withoutGonePhoto(data, { part: 'vehicle', uri: GONE });
  assert.deepEqual(noCar.vehiclePhotos, ['file:///f.jpg', '', 'file:///s.jpg', '']);
  assert.equal(noCar.selfieUri, GONE);
  assert.equal(withoutGonePhoto(data, { part: 'licence', uri: 'file:///other.jpg' }), data, 'a photo since replaced is kept');
});

test('Submit names the photo and opens its step; the onboarding passes the file check', () => {
  const step = readFileSync(join(projectRoot, 'lib/use-kyc-step.ts'), 'utf8');
  assert.match(step, /error instanceof PhotoGoneError/);
  assert.match(step, /Your selfie is no longer on this phone\. Take it again\./);
  assert.match(step, /Your licence is no longer on this phone\. Add it again\./);
  assert.match(step, /A car photo is no longer on this phone\. Take it again\./);
  assert.match(step, /router\.push\(KYC_STEP_ROUTES\[gone\.step\]/);
  assert.match(step, /vehicle: \{[^}]*step: "vehiclePhotos" \}/);
  const onboarding = readFileSync(join(projectRoot, 'lib/driver-onboarding.tsx'), 'utf8');
  assert.match(onboarding, /exists: fileExists,/);
  assert.match(onboarding, /if \(error instanceof PhotoGoneError\) setData\(\(prev\) => withoutGonePhoto\(prev, error\)\);/);
});
