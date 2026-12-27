/**
 * A driver's way in starts with their number (Timi, 28 Dec 2026: "number first ... then they enter code"): signed
 * out, the driver side opens on Your phone number; the terms come before the code goes out; the code signs in a
 * known driver or keeps a proof for the account they pick next; the sign-up steps no longer ask for the number.
 *
 *   node --test __tests__/driver-number-first.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');

test('signed out, the driver side opens on the phone number, and signing out goes back there', () => {
  assert.match(read('lib/app-variant.ts'), /publicEntryRoute: VariantPublicRoute = isDriverApp\s*\?\s*"\/driver-phone"/);
  const settings = read('app/driver/(tabs)/settings.tsx');
  assert.equal(settings.split("router.replace('/driver-phone' as Href)").length - 1, 2, 'log out and delete account');
  assert.doesNotMatch(settings, /\/driver-auth/);
  const lock = read('lib/app-lock.tsx');
  for (const screen of ['/driver-phone', '/driver-code', '/driver-email']) assert.ok(lock.includes(`"${screen}"`), `${screen} needs no PIN`);
});

test('the phone screen: terms first, then a real code; the code screen signs in or keeps the proof', () => {
  const phone = read('app/driver-phone.tsx');
  assert.match(phone, /afterTerms\(\(\) => void send\(\)\)/, 'the terms come before the code goes out');
  assert.match(phone, /await sendDriverStartCode\(\{ phone \}\)/);
  assert.doesNotMatch(phone, /DESIGN ONLY/);
  const code = read('app/driver-code.tsx');
  assert.match(code, /await verifyDriverStartCode\(\{ phone, code: entered \}\)/);
  assert.match(code, /if \(result\.signedIn\) \{[\s\S]*?storeLocalAccessToken\(result\.accessToken\)[\s\S]*?resolvePostAuthRoute/);
  assert.match(code, /rememberPhoneProof\(result\.proof\);\s*router\.replace\(\{ pathname: "\/driver-email"/);
  assert.doesNotMatch(code, /DESIGN ONLY/);
  const email = read('app/driver-email.tsx');
  for (const action of ['onPress={apple}', 'onPress={google}', 'onPress={emailSignUp}']) assert.ok(email.includes(action), action);
  assert.doesNotMatch(email, /DESIGN ONLY/);
});

test('the sign-up steps no longer ask for the number; the welcome list does not mention it', () => {
  assert.doesNotMatch(read('app/driver/onboarding/welcome.tsx'), /phone number/i);
  assert.match(read('lib/kyc-steps.ts'), /KYC_STEPS: readonly KycStep\[\] = \["licence", "details", "selfie", "vehicle", "vehiclePhotos", "papers"\]/);
});

test('the phone lock sits over every driver screen, and the required screen has no way back', () => {
  const layout = read('app/driver/_layout.tsx');
  assert.match(layout, /useDriverPhoneLock\(Boolean\(session\.currentRide\)\)/);
  assert.match(layout, /<DriverPhoneLock \/>/);
  const screen = read('app/driver/verify-phone.tsx');
  assert.match(screen, /showBack=\{!locked\}/);
  assert.match(screen, /hardwareBackPress", \(\) => true/);
  assert.match(screen, /onVerified=\{notePhoneVerified\}/);
});
