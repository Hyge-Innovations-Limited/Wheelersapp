/**
 * Gen-Z Fest driver campaign: pure popup gate and quest formatting, the push
 * route into the real Quests screen, and safety rules in the Home/Quests UI.
 *
 *   node --test __tests__/campaign.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = join(mkdtempSync(join(tmpdir(), 'wheelers-campaign-')), 'campaign.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/campaign.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${out}`], { cwd: projectRoot, stdio: 'pipe' });
const campaign = createRequire(import.meta.url)(out);
const src = (f) => readFileSync(join(projectRoot, f), 'utf8');

const SAFE = {
  serverShouldShow: true,
  locallyDismissed: false,
  appActive: true,
  hasActiveRide: false,
  hasOffers: false,
  onHome: true,
};

test('popup shows only on a quiet, foreground Home screen', () => {
  assert.equal(campaign.canShowCampaignPopup(SAFE), true);

  // Never over an active ride.
  assert.equal(campaign.canShowCampaignPopup({ ...SAFE, hasActiveRide: true }), false);
  // Never over a request or bid card.
  assert.equal(campaign.canShowCampaignPopup({ ...SAFE, hasOffers: true }), false);
  // Not in the background or on another route.
  assert.equal(campaign.canShowCampaignPopup({ ...SAFE, appActive: false }), false);
  assert.equal(campaign.canShowCampaignPopup({ ...SAFE, onHome: false }), false);
  // Dismissed locally or on the server: never again.
  assert.equal(campaign.canShowCampaignPopup({ ...SAFE, locallyDismissed: true }), false);
  assert.equal(campaign.canShowCampaignPopup({ ...SAFE, serverShouldShow: false }), false);
});

test('dismissal storage is scoped per campaign slug', () => {
  assert.equal(campaign.campaignPopupStorageKey('gen-z-fest'), 'wheelers:campaign-popup-dismissed:gen-z-fest');
  assert.notEqual(campaign.campaignPopupStorageKey('gen-z-fest'), campaign.campaignPopupStorageKey('other'));
});

test('quest display helpers', () => {
  assert.equal(campaign.formatCampaignHours(0), '0m');
  assert.equal(campaign.formatCampaignHours(3540), '59m');
  assert.equal(campaign.formatCampaignHours(6 * 3600), '6h 0m');
  assert.equal(campaign.formatCampaignHours(6 * 3600 + 25 * 60), '6h 25m');
  assert.equal(campaign.formatCampaignNaira(3000), '₦3,000');
  assert.equal(campaign.questProgressPercent(4, 7), 57);
  assert.equal(campaign.questProgressPercent(8, 7), 100);
  assert.equal(campaign.questProgressPercent(0, 0), 0);
  assert.equal(campaign.questDayState('2026-12-27', '2026-12-27', false), 'today');
  assert.equal(campaign.questDayState('2026-12-26', '2026-12-27', false), 'missed');
  assert.equal(campaign.questDayState('2026-12-28', '2026-12-27', false), 'upcoming');
  assert.equal(campaign.questDayState('2026-12-26', '2026-12-27', true), 'qualified');
  assert.match(campaign.formatCampaignDay('2026-12-27'), /Dec/);
});

test('a tapped campaign push opens the real Quests screen (not the popup or Active)', async () => {
  const routingOut = join(mkdtempSync(join(tmpdir(), 'wheelers-campaign-route-')), 'routing.cjs');
  execFileSync('npx', ['esbuild', join(projectRoot, 'lib/push-routing.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${routingOut}`], { cwd: projectRoot, stdio: 'pipe' });
  const routing = createRequire(import.meta.url)(routingOut);
  const nav = [];
  routing.routePush(
    { type: 'campaign', slug: 'gen-z-fest', campaignId: 'c1' },
    { isDriverApp: true, navigate: (href) => nav.push(href), requestOpenTripChat: () => false, requestCurrentCall: () => {}, liveCallSupported: false, focusDriverOffer: () => {} },
  );
  assert.deepEqual(nav, ['/driver/(tabs)/quests']);
});

test('home mounts the promo gate and the gate never mounts over a ride', () => {
  const home = src('app/driver/(tabs)/home.tsx');
  assert.match(home, /<CampaignPromoGate\s*\/>/);
  const gate = src('components/campaign-promo-gate.tsx');
  assert.match(gate, /canShowCampaignPopup/);
  assert.match(gate, /hasActiveRide/);
  assert.match(gate, /hasOffers/);
  assert.match(gate, /AsyncStorage\.setItem/);
  assert.match(gate, /dismissCampaignPopup/);
  assert.match(gate, /visible=\{open && shouldShow && !hasActiveRide\}/);
  // Popup is only on Home: no trip screen mounts it.
  for (const f of ['app/driver/navigation.tsx', 'app/driver/active-trip.tsx', 'app/driver/arrived.tsx']) {
    assert.ok(!src(f).includes('CampaignPromoGate'), `${f} must not mount the promo gate`);
  }
});

test('the Quests placeholder is replaced by the real quest screen', () => {
  const quests = src('app/driver/(tabs)/quests.tsx');
  assert.ok(!quests.includes('Coming soon'));
  assert.match(quests, /getDriverQuests/);
  assert.match(quests, /campaign\.questTitle/);
  assert.match(quests, /progress\.daysQualified/);
  assert.match(quests, /reward\.status/);
  assert.match(quests, /refreshControl/);
  // Server is the source of truth: the app only reads /drivers/me/quests.
  assert.ok(!quests.includes('DriverShift'));
});

test('popup copy is rendered from server config, with the exact required labels', () => {
  const popup = src('components/campaign-promo-popup.tsx');
  for (const field of ['popup.eyebrow', 'popup.headline', 'popup.body', 'popup.subline', 'popup.rewardText', 'popup.questText', 'popup.ctaLabel', 'popup.dismissLabel']) {
    assert.ok(popup.includes(`{${field}}`), `popup renders ${field}`);
  }
  const api = src('lib/api.ts');
  assert.match(api, /\/drivers\/me\/quests/);
  assert.match(api, /popup-dismiss/);
});

// The online quest (Timi, 29 Dec 2026): popup on every open, fee credit words.
test('every-open quest: a new open is the app back after 5 minutes away; a quick switch is not', () => {
  assert.equal(campaign.isNewAppOpen(null), false);
  assert.equal(campaign.isNewAppOpen(20_000), false);
  assert.equal(campaign.isNewAppOpen(5 * 60_000 - 1), false);
  assert.equal(campaign.isNewAppOpen(5 * 60_000), true);
  assert.equal(campaign.isNewAppOpen(3 * 3_600_000), true);
});

test('popup pick: every-open ignores the phone\'s stored dismissal; a put-away once-only promo no longer hides the next quest', () => {
  const genz = { campaign: { slug: 'gen-z-fest' }, popup: { shouldShow: true } };
  const online = { campaign: { slug: 'online-quest' }, popup: { shouldShow: true, everyOpen: true } };
  const stored = new Set(['gen-z-fest', 'online-quest']);
  assert.equal(campaign.pickCampaignPopup([genz, online], (s) => stored.has(s)), online);
  assert.equal(campaign.pickCampaignPopup([genz, online], () => false), genz);
  assert.equal(campaign.pickCampaignPopup([{ ...online, popup: { shouldShow: false, everyOpen: true } }], () => false), null);
  assert.equal(campaign.pickCampaignPopup([genz], (s) => stored.has(s)), null);
});

test('quest card words: fee credit never says wallet; Gen-Z wording unchanged', () => {
  const fee = campaign.questRewardWords({ kind: 'FEE_CREDIT', amountNgn: 3000, requiredDays: 7, requiredHours: 6, windowDays: 14 });
  assert.equal(fee.label, 'Your fee credit');
  assert.equal(fee.rule, '6h/day on any 7 of 14 days');
  assert.equal(fee.paid('Tue, Jan 5'), '₦3,000 fee credit added on Tue, Jan 5. It pays your Wheelers fees.');
  assert.equal(fee.processing, 'You qualified! Your ₦3,000 fee credit is on its way.');
  for (const text of [fee.label, fee.rule, fee.paid(null), fee.processing, fee.locked]) assert.doesNotMatch(text, /wallet/i);
  const genz = campaign.questRewardWords({ amountNgn: 3000, requiredDays: 7, requiredHours: 6, windowDays: 7 });
  assert.equal(genz.label, 'Your bonus');
  assert.equal(genz.rule, '6h/day for 7 days');
  assert.equal(genz.paid('Sat, Dec 27'), '₦3,000 was credited to your wallet on Sat, Dec 27.');
  assert.equal(genz.processing, 'You qualified! Your ₦3,000 bonus is being credited to your wallet.');
  assert.equal(genz.locked, 'Complete all 7 days to unlock your ₦3,000 bonus automatically. Online time is counted by Wheelers while you are online and ready for rides.');
});

test('the gate keeps no phone dismissal for every-open quests and clears its in-memory one on a new open', () => {
  const gate = src('components/campaign-promo-gate.tsx');
  assert.match(gate, /if \(!quest\.popup\.everyOpen\) \{\s*setLocalDismissed\(true\);\s*void AsyncStorage\.setItem/);
  assert.match(gate, /if \(isNewAppOpen\(awayMs\)\) setDismissedSlug\(null\);/);
  assert.match(gate, /pickCampaignPopup\(showable/);
});
