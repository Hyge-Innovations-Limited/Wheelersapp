/**
 * The driver's money, as the server works it out (lib/ride-fees.ts mirrors
 * packages/config/src/pricing.ts). New pricing: ₦350/km on 10 km is a ₦3,500
 * trip fare; + 7.5% VAT + ₦350 service charge, rounded up to ₦50, is the ₦4,150
 * the rider sees; the driver is paid the trip fare less 5%, the ₦300
 * WhatsApp fee and the ₦30 levy (version 3). A ride agreed under an earlier
 * version keeps its own sums.
 *
 *   node --test __tests__/ride-fees.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const outFile = join(mkdtempSync(join(tmpdir(), 'wheelers-ride-fees-')), 'bundle.cjs');
execFileSync('npx', ['esbuild', join(projectRoot, 'lib/ride-fees.ts'), '--bundle', '--platform=node', '--format=cjs', `--outfile=${outFile}`], { cwd: projectRoot, stdio: 'pipe' });
const {
  rideFees, driverRatePerKmNgn, formatPerKmNgn, fareFromRatePerKmNgn, suggestedRateBids, bidChoices, bidsPerKm,
  bidCeilingFareNgn, pricingVersionOf, commissionPercentOf,
} = createRequire(import.meta.url)(outFile);

test('version 3, ₦350/km on 10 km: the rider sees ₦4,150, the driver gets the trip fare less 5%, the ₦300 WhatsApp fee and the levy', () => {
  assert.equal(fareFromRatePerKmNgn(350, 10), 4150);
  const f = rideFees(4150, 3);
  assert.equal(f.pricingVersion, 3);
  assert.equal(f.bookingFeeNgn, 350);
  assert.equal(f.tripFareNgn, 3534.88);
  assert.equal(f.vatNgn, 265.12);
  assert.equal(f.commissionNgn, 176.74);
  assert.equal(f.whatsappFeeNgn, 300);
  assert.equal(f.stateLevyNgn, 30);
  assert.equal(f.driverPayoutNgn, 3028.14, 'as the server settles it');
  const v2 = rideFees(4150, 2);
  assert.deepEqual([v2.commissionNgn, v2.whatsappFeeNgn, v2.driverPayoutNgn], [353.49, 0, 3151.39], 'a version 2 ride keeps 10% and no WhatsApp fee');
  assert.equal(fareFromRatePerKmNgn(300, 2), 2600, 'never under the minimum fare (₦2,600 from 10 Nov 2026)');
});

test('a ride agreed before the change: booking fee first, then 4% and 7.5% of the share, then the levy', () => {
  const f = rideFees(3500, 1);
  assert.equal(f.bookingFeeNgn, 375, 'the fee it was agreed with');
  assert.equal(f.driverShareNgn, 3125);
  assert.equal(f.commissionNgn, 125);
  assert.equal(f.vatNgn, 234.38);
  assert.equal(f.driverPayoutNgn, 2735.62);
  assert.equal(pricingVersionOf(undefined), 1, 'an older server says nothing: the old rules');
  assert.equal(pricingVersionOf(2), 2);
  assert.equal(pricingVersionOf(3), 3);
  assert.equal(pricingVersionOf('3'), 3);
  assert.equal(pricingVersionOf(4), 4);
  assert.equal(pricingVersionOf(5), 5);
  assert.equal(pricingVersionOf('5'), 5);
  assert.equal(pricingVersionOf(6), 6, 'the Ride bonus version');
  assert.equal(pricingVersionOf(7), 5, 'a newer version than this app knows is priced as version 5, never as version 1 or the bonus');
});

test('per km is the trip fare over the distance, and moves with the price', () => {
  assert.equal(driverRatePerKmNgn(4150, 10), 353.5);
  assert.equal(driverRatePerKmNgn(3500, 10, 1), 312.5);
  assert.equal(driverRatePerKmNgn(3500, null), null);
  assert.equal(formatPerKmNgn(312.5), '₦312.5');
  assert.equal(formatPerKmNgn(350), '₦350');
});

test('one-tap bids are rates above the rider\'s, each with the fare the rider would see, never past the ceiling', () => {
  const offer = { pricingVersion: 2, plannedDistanceKm: 10, maxOfferNgn: 5900, maxRatePerKmNgn: 511 };
  assert.equal(bidsPerKm(offer), true);
  const bids = bidChoices(4450, offer); // the rider's ₦4,450 is ₦381.4/km
  assert.deepEqual(bids.map((b) => b.ratePerKmNgn), [400, 415, 430]);
  assert.deepEqual(bids.map((b) => b.fareNgn), [4650, 4850, 5000]);
  for (const b of bids) assert.equal(fareFromRatePerKmNgn(b.ratePerKmNgn, 10), b.fareNgn);
  const nearTop = suggestedRateBids(5800, 10, 511);
  assert.ok(nearTop.every((b) => b.ratePerKmNgn <= 511 && b.fareNgn <= 5900));
  assert.equal(bidCeilingFareNgn(4450, offer), 5900);
  assert.equal(bidCeilingFareNgn(7000, offer), 7000, 'a rider who offers more than the ceiling can still be taken up on it');
});

test('an old ride, or one with no distance, is still bid on as a fare', () => {
  assert.equal(bidsPerKm({ pricingVersion: 1, plannedDistanceKm: 10 }), false);
  assert.equal(bidsPerKm({ pricingVersion: 2 }), false);
  assert.deepEqual(bidChoices(4000, { pricingVersion: 1, plannedDistanceKm: 10 }).map((b) => b.fareNgn), [4200, 4600, 5000]);
  assert.equal(bidCeilingFareNgn(4000, { pricingVersion: 1 }), null);
});

test('a tiny fare never costs the driver money, and the lines always add up to the fare', () => {
  for (const version of [1, 2, 3]) {
    for (const fare of [400, 700, 2500, 3300, 4150, 12350]) {
      const f = rideFees(fare, version);
      assert.ok(f.driverPayoutNgn >= 0);
      assert.equal(Math.round((f.bookingFeeNgn + f.commissionNgn + f.whatsappFeeNgn + f.vatNgn + f.stateLevyNgn + f.driverPayoutNgn) * 100) / 100, fare);
    }
  }
});

test('version 4 (from 3 Nov 2026): no booking fee; ₦3,300 − ₦300 WhatsApp fee = ₦3,000, then VAT 225, levy 30, 5% 150: ₦2,595, as the server settles it', () => {
  const f = rideFees(3300, 4);
  assert.equal(f.bookingFeeNgn, 0);
  assert.equal(f.whatsappFeeNgn, 300);
  assert.equal(f.tripFareNgn, 3000);
  assert.equal(f.vatNgn, 225);
  assert.equal(f.stateLevyNgn, 30);
  assert.equal(f.commissionNgn, 150);
  assert.equal(f.driverPayoutNgn, 2595);
  for (const fare of [3300, 4150, 7500, 12800]) {
    const g = rideFees(fare, 4);
    assert.equal(Math.round((g.driverPayoutNgn + g.whatsappFeeNgn + g.vatNgn + g.stateLevyNgn + g.commissionNgn) * 100), Math.round(fare * 100), `fare ${fare}`);
  }
  assert.equal(rideFees(7500, 4).driverPayoutNgn, 6270);
  assert.equal(rideFees(3300, 3).driverPayoutNgn, 2276.98, 'version 3 rides keep their maths');
  assert.equal(driverRatePerKmNgn(4150, 10, 4), driverRatePerKmNgn(4150, 10, 3), 'the rate per km does not move');
});

test('version 5 (from 8 Dec 2026): as version 4 with 3.5% commission; ₦3,300 − ₦300 = ₦3,000, then VAT 225, levy 30, 3.5% 105: ₦2,640, as the server settles it', () => {
  const f = rideFees(3300, 5);
  assert.equal(f.pricingVersion, 5);
  assert.equal(f.bookingFeeNgn, 0);
  assert.equal(f.whatsappFeeNgn, 300);
  assert.equal(f.tripFareNgn, 3000);
  assert.equal(f.vatNgn, 225);
  assert.equal(f.stateLevyNgn, 30);
  assert.equal(f.commissionNgn, 105);
  assert.equal(f.driverPayoutNgn, 2640);
  assert.equal(rideFees(10000, 5).driverPayoutNgn, 8603);
  assert.deepEqual(rideFees(3300), rideFees(3300, 5), 'a fare with no version named is today\'s');
  for (const fare of [0, 100, 320, 3300, 4150, 7500, 12800]) {
    const g = rideFees(fare, 5);
    const four = rideFees(fare, 4);
    assert.ok(g.driverPayoutNgn >= 0);
    assert.equal(Math.round((g.driverPayoutNgn + g.whatsappFeeNgn + g.vatNgn + g.stateLevyNgn + g.commissionNgn) * 100), Math.round(fare * 100), `fare ${fare}`);
    assert.equal(g.vatNgn, four.vatNgn, 'VAT does not move');
    assert.equal(g.whatsappFeeNgn, four.whatsappFeeNgn, 'the WhatsApp fee does not move');
  }
  assert.equal(driverRatePerKmNgn(4150, 10, 5), driverRatePerKmNgn(4150, 10, 4), 'the rate per km does not move');
});

test('rides agreed before version 5 keep their sums, and each version names its own commission', () => {
  assert.equal(rideFees(3300, 4).commissionNgn, 150, 'version 4 is still 5%');
  assert.equal(rideFees(3300, 4).driverPayoutNgn, 2595);
  assert.equal(rideFees(3300, 4).pricingVersion, 4);
  assert.equal(rideFees(3300, 3).driverPayoutNgn, 2276.98);
  assert.equal(commissionPercentOf(5), '3.5');
  assert.equal(commissionPercentOf(4), '5');
  assert.equal(commissionPercentOf(3), '5');
  assert.equal(commissionPercentOf(2), '10');
  assert.equal(commissionPercentOf(1), '4');
});

// Version 6, the Ride bonus (Timi, 15 Dec 2026): mirrors the server's calculateRideFees(fare, 6).
test('version 6: a ₦3,300 ride is 3,000 − 150 commission − 30 levy + 300 Ride bonus = ₦3,120, no VAT or WhatsApp fee', () => {
  const f = rideFees(3300, 6);
  assert.equal(f.tripFareNgn, 3000);
  assert.equal(f.commissionNgn, 150);
  assert.equal(f.stateLevyNgn, 30);
  assert.equal(f.rideBonusNgn, 300);
  assert.equal(f.vatNgn, 0);
  assert.equal(f.whatsappFeeNgn, 0);
  assert.equal(f.bookingFeeNgn, 0);
  assert.equal(f.driverPayoutNgn, 3120);
  assert.equal(commissionPercentOf(6), '5');
  for (const fare of [0, 10, 300, 2600, 4150, 8450, 47250]) {
    const g = rideFees(fare, 6);
    assert.ok(g.driverPayoutNgn >= 0, `never below zero at ${fare}`);
    assert.equal(Math.round((g.driverPayoutNgn + g.commissionNgn + g.stateLevyNgn) * 100) / 100, fare, `adds up at ${fare}`);
  }
  assert.equal(rideFees(3300, 5).driverPayoutNgn, 2640, 'version 5 does not move');
  assert.equal(rideFees(3300, 5).rideBonusNgn, 0);
});
