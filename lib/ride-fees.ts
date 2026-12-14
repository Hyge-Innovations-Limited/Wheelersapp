/**
 * How a fare is built and what the driver is paid. Mirrors
 * packages/config/src/pricing.ts in the backend — keep them in step.
 *
 * Since 2026-10-21 (pricing version 3) the driver prices the trip per km:
 *
 *   trip fare         ₦350/km × 10 km           ₦3,500      (the driver's price)
 *   + VAT 7.5%                                   ₦262.50
 *   + service charge                             ₦350
 *   = the rider's fare, rounded up to ₦50        ₦4,150      (the one amount a rider sees)
 *
 *   the driver is paid: the trip fare inside that fare (₦3,534.88)
 *   − commission 5% ₦176.74 − WhatsApp fee ₦300 − Lagos levy ₦30  = ₦3,028.14
 *
 * Version 4 (from 2026-11-03): prices are built the same way (the rate per km
 * and the fare it makes do not move), but there is no booking fee in the
 * split: the ₦300 WhatsApp fee comes off the fare, and VAT 7.5%, the ₦30 levy
 * and 5% commission all come out of what is left:
 *
 *   ₦3,300 − ₦300 = ₦3,000 − VAT ₦225 − levy ₦30 − commission ₦150 = ₦2,595
 *
 * Version 5 (from 2026-12-08): as version 4, with 3.5% commission:
 *
 *   ₦3,300 − ₦300 = ₦3,000 − VAT ₦225 − levy ₦30 − commission ₦105 = ₦2,640
 *
 * Version 6 (Ride bonus, when the server switches it on; Timi, 15 Dec 2026):
 * the trip fare is the fare less ₦300; 5% commission and the ₦30 levy come
 * out of it; no VAT, no WhatsApp fee; the ₦300 is the driver's Ride bonus:
 *
 *   ₦3,300 − ₦300 = ₦3,000 − commission ₦150 − levy ₦30 + bonus ₦300 = ₦3,120
 *
 * Version 2 (10 to 21 Oct 2026): the same as 3 with 10% commission and no WhatsApp
 * fee. Version 1 (before): the booking fee came off the fare, then 4%
 * commission, 7.5% VAT and the levy all came off the driver's share.
 */
export type PricingVersion = 1 | 2 | 3 | 4 | 5 | 6;
/** Wheelers' service charge inside every fare. Rides agreed under version 1 carried ₦375. */
export const BOOKING_FEE_NGN = 350;
export const V1_BOOKING_FEE_NGN = 375;
const bookingFeeOf = (version: PricingVersion) => (version === 1 ? V1_BOOKING_FEE_NGN : BOOKING_FEE_NGN);
/** Version 5 (from 8 Dec 2026): 3.5% of the trip fare. */
export const COMMISSION_RATE = 0.035;
/** Versions 3 and 4 (21 Oct to 8 Dec 2026): 5% of the trip fare. */
export const V3_COMMISSION_RATE = 0.05;
export const V2_COMMISSION_RATE = 0.1;
export const V1_COMMISSION_RATE = 0.04;
/** Version 3: a flat ₦300 from the driver on every ride. */
export const WHATSAPP_FEE_NGN = 300;
/** Version 6: the ₦300 of every fare that is the driver's, the Ride bonus. */
export const RIDE_BONUS_NGN = 300;
const commissionRateOf = (version: PricingVersion) => (version === 1 ? V1_COMMISSION_RATE : version === 2 ? V2_COMMISSION_RATE : version === 3 || version === 4 || version === 6 ? V3_COMMISSION_RATE : COMMISSION_RATE);
/** The commission a ride of this version carries, as a label: "3.5", "5", "10" or "4". */
export const commissionPercentOf = (version: PricingVersion) => String(Math.round(commissionRateOf(version) * 1000) / 10);
export const VAT_RATE = 0.075;
export const STATE_LEVY_NGN = 30;
export const MIN_FARE_NGN = 2600;
export const FARE_ROUNDING_INCREMENT = 50;
/** Old names, for code not yet moved. */
export const PLATFORM_FEE_RATE = COMMISSION_RATE;
export const SERVICE_FEE_NGN = BOOKING_FEE_NGN;

export interface RideFees {
  fareNgn: number;
  bookingFeeNgn: number;
  /** What the driver priced: rate per km × distance. Commission is a share of this. */
  tripFareNgn: number;
  /** Old name for the trip fare. */
  driverShareNgn: number;
  commissionNgn: number;
  /** Version 3: the flat ₦300 from the driver. Earlier versions: 0. */
  whatsappFeeNgn: number;
  /** Version 6: the ₦300 that is the driver's, shown as the Ride bonus. Other versions: 0. */
  rideBonusNgn: number;
  vatNgn: number;
  stateLevyNgn: number;
  driverPayoutNgn: number;
  pricingVersion: PricingVersion;
  /** Old names: the commission, and the booking fee. */
  platformFeeNgn: number;
  serviceFeeNgn: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The version a server payload says a price was made under. An older server
 * says nothing: version 1. A version newer than this app knows is priced as
 * version 5 (the last one with no Ride bonus), never as version 1.
 */
export function pricingVersionOf(value: unknown): PricingVersion {
  if (value === null || value === undefined || value === '') return 1;
  const n = Number(value);
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5 || n === 6) return n;
  return Number.isFinite(n) && n > 6 ? 5 : 1;
}

/** The fare a rider pays when the driver's rate is `ratePerKmNgn` over `distanceKm`. */
export function fareFromRatePerKmNgn(ratePerKmNgn: number, distanceKm: number): number {
  const tripFare = round2(Math.max(0, ratePerKmNgn * distanceKm));
  const raw = round2(tripFare * (1 + VAT_RATE) + BOOKING_FEE_NGN);
  return Math.max(MIN_FARE_NGN, Math.ceil(raw / FARE_ROUNDING_INCREMENT) * FARE_ROUNDING_INCREMENT);
}

/** The trip fare inside a fare. */
export function tripFareNgn(fareNgn: number, version: PricingVersion = 3): number {
  const afterFee = Math.max(0, round2(fareNgn - bookingFeeOf(version)));
  return version === 1 ? afterFee : round2(afterFee / (1 + VAT_RATE));
}

export function rideFees(fareNgn: number, version: PricingVersion = 5): RideFees {
  const fare = round2(fareNgn);
  if (version === 6) {
    // The ₦300 is the driver's (the Ride bonus); commission and the levy come from the rest (as on the server).
    const bonus6 = Math.min(RIDE_BONUS_NGN, Math.max(0, fare));
    const base6 = round2(fare - bonus6);
    let levy6 = STATE_LEVY_NGN;
    let commission6 = round2(base6 * commissionRateOf(6));
    let over6 = round2(commission6 + levy6 - fare);
    if (over6 > 0) { const cut = Math.min(levy6, over6); levy6 = round2(levy6 - cut); over6 = round2(over6 - cut); }
    if (over6 > 0) { const cut = Math.min(commission6, over6); commission6 = round2(commission6 - cut); }
    return {
      fareNgn: fare,
      bookingFeeNgn: 0,
      tripFareNgn: base6,
      driverShareNgn: base6,
      commissionNgn: commission6,
      whatsappFeeNgn: 0,
      rideBonusNgn: bonus6,
      vatNgn: 0,
      stateLevyNgn: levy6,
      driverPayoutNgn: Math.max(0, round2(base6 + bonus6 - commission6 - levy6)),
      pricingVersion: version,
      platformFeeNgn: commission6,
      serviceFeeNgn: 0,
    };
  }
  if (version === 4 || version === 5) {
    // No booking fee: the WhatsApp fee off the fare, then VAT, the levy and commission from the rest (as on the server).
    let whatsapp4 = Math.min(WHATSAPP_FEE_NGN, Math.max(0, fare));
    const base = round2(fare - whatsapp4);
    let vat4 = round2(base * VAT_RATE);
    let levy4 = STATE_LEVY_NGN;
    let commission4 = round2(base * commissionRateOf(version));
    let over4 = round2(vat4 + levy4 + commission4 - base);
    if (over4 > 0) { const cut = Math.min(levy4, over4); levy4 = round2(levy4 - cut); over4 = round2(over4 - cut); }
    if (over4 > 0) { const cut = Math.min(commission4, over4); commission4 = round2(commission4 - cut); over4 = round2(over4 - cut); }
    if (over4 > 0) { const cut = Math.min(vat4, over4); vat4 = round2(vat4 - cut); }
    whatsapp4 = round2(whatsapp4);
    return {
      fareNgn: fare,
      bookingFeeNgn: 0,
      tripFareNgn: base,
      driverShareNgn: base,
      commissionNgn: commission4,
      whatsappFeeNgn: whatsapp4,
      rideBonusNgn: 0,
      vatNgn: vat4,
      stateLevyNgn: levy4,
      driverPayoutNgn: Math.max(0, round2(base - vat4 - levy4 - commission4)),
      pricingVersion: version,
      platformFeeNgn: commission4,
      serviceFeeNgn: 0,
    };
  }
  const booking = Math.min(bookingFeeOf(version), Math.max(0, fare));
  const afterFee = round2(fare - booking);
  const share = version === 1 ? afterFee : round2(afterFee / (1 + VAT_RATE));
  let commission = round2(share * commissionRateOf(version));
  let vat = version === 1 ? round2(share * VAT_RATE) : round2(afterFee - share);
  let levy = STATE_LEVY_NGN;
  let whatsapp = version === 3 ? WHATSAPP_FEE_NGN : 0;
  // A fare too small to carry every line never makes the driver pay to work (as on the server):
  // the levy, then the WhatsApp fee, then the commission shrink.
  let over = round2(commission + whatsapp + levy + (version === 1 ? vat : 0) - share);
  if (over > 0) { const cut = Math.min(levy, over); levy = round2(levy - cut); over = round2(over - cut); }
  if (over > 0) { const cut = Math.min(whatsapp, over); whatsapp = round2(whatsapp - cut); over = round2(over - cut); }
  if (over > 0) { const cut = Math.min(commission, over); commission = round2(commission - cut); over = round2(over - cut); }
  if (over > 0 && version === 1) { const cut = Math.min(vat, over); vat = round2(vat - cut); }
  return {
    fareNgn: fare,
    bookingFeeNgn: booking,
    tripFareNgn: share,
    driverShareNgn: share,
    commissionNgn: commission,
    whatsappFeeNgn: whatsapp,
    rideBonusNgn: 0,
    vatNgn: vat,
    stateLevyNgn: levy,
    driverPayoutNgn: Math.max(0, round2(share - commission - whatsapp - levy - (version === 1 ? vat : 0))),
    pricingVersion: version,
    platformFeeNgn: commission,
    serviceFeeNgn: booking,
  };
}

/**
 * A fare as the driver's rate per km: the trip fare inside it ÷ distance, to
 * one decimal. It moves with every price (the rider's, a counter, each bid).
 * Null when the distance is unknown.
 */
export function driverRatePerKmNgn(
  priceNgn: number,
  distanceKm: number | null | undefined,
  version: PricingVersion = 3,
): number | null {
  if (!distanceKm || !Number.isFinite(distanceKm) || distanceKm <= 0 || !Number.isFinite(priceNgn)) return null;
  return Math.round((tripFareNgn(priceNgn, version) / distanceKm) * 10) / 10;
}

/** "₦312.5" or "₦350": one decimal only when there is one. */
export function formatPerKmNgn(value: number): string {
  const whole = Math.round(value) === value;
  return `₦${value.toLocaleString('en-NG', { minimumFractionDigits: whole ? 0 : 1, maximumFractionDigits: 1 })}`;
}

export interface RateBid {
  ratePerKmNgn: number;
  /** What the rider would pay at this rate. */
  fareNgn: number;
}

/**
 * Up to three rates to offer above the rider's price: the rider's own rate
 * rounded up to ₦5, then +₦15, +₦30 and +₦45 a km, never past the trip's
 * highest rate. Each comes with the fare the rider would see.
 */
export function suggestedRateBids(
  riderFareNgn: number,
  distanceKm: number | null | undefined,
  maxRatePerKmNgn?: number | null,
): RateBid[] {
  const riderRate = driverRatePerKmNgn(riderFareNgn, distanceKm, 3);
  if (riderRate === null || !distanceKm) return [];
  const base = Math.ceil(riderRate / 5) * 5;
  const out: RateBid[] = [];
  for (const step of [15, 30, 45]) {
    const rate = maxRatePerKmNgn ? Math.min(base + step, Math.floor(maxRatePerKmNgn)) : base + step;
    const fare = fareFromRatePerKmNgn(rate, distanceKm);
    if (fare > riderFareNgn && !out.some((bid) => bid.fareNgn === fare)) out.push({ ratePerKmNgn: rate, fareNgn: fare });
  }
  return out;
}

/** The parts of an offer that decide how a driver bids on it. */
export interface BidTerms {
  pricingVersion?: PricingVersion;
  plannedDistanceKm?: number | null;
  /** The highest fare a bid may come to, and the highest rate per km. */
  maxOfferNgn?: number | null;
  maxRatePerKmNgn?: number | null;
}

/** The driver types a rate per km (not a fare): pricing version 2 and later, on a trip whose distance is known. */
export function bidsPerKm(offer: BidTerms): boolean {
  return (offer.pricingVersion ?? 1) >= 2 && !!offer.plannedDistanceKm && Number.isFinite(offer.plannedDistanceKm) && offer.plannedDistanceKm > 0;
}

/**
 * The highest fare a bid may come to: the trip's ceiling, or the rider's own
 * price when they offered more than that. Null when the server set no ceiling.
 */
export function bidCeilingFareNgn(riderFareNgn: number, offer: BidTerms): number | null {
  if ((offer.pricingVersion ?? 1) < 2 || !offer.maxOfferNgn) return null;
  return Math.max(offer.maxOfferNgn, riderFareNgn);
}

export interface BidChoice {
  /** What the rider would pay: the amount a bid is sent as. */
  fareNgn: number;
  /** The driver's rate per km at that fare. Null when the distance is unknown. */
  ratePerKmNgn: number | null;
}

/** The one-tap bids above the rider's price. */
export function bidChoices(riderFareNgn: number, offer: BidTerms): BidChoice[] {
  if (bidsPerKm(offer)) return suggestedRateBids(riderFareNgn, offer.plannedDistanceKm, offer.maxRatePerKmNgn);
  const version = offer.pricingVersion ?? 1;
  const ceiling = bidCeilingFareNgn(riderFareNgn, offer);
  return suggestedBidsNgn(riderFareNgn)
    .filter((fareNgn) => ceiling === null || fareNgn <= ceiling)
    .map((fareNgn) => ({ fareNgn, ratePerKmNgn: driverRatePerKmNgn(fareNgn, offer.plannedDistanceKm, version) }));
}

/** How far one tap of +/- moves a rate: two down, two up. */
export const RATE_NUDGES_NGN = [-20, -10, 10, 20];

/** Three prices to offer above the rider's, like the cards riders know: +5%, +15%, +25%, rounded to ₦100. */
export function suggestedBidsNgn(riderOfferNgn: number): number[] {
  if (!Number.isFinite(riderOfferNgn) || riderOfferNgn <= 0) return [];
  const round100 = (n: number) => Math.round(n / 100) * 100;
  const out: number[] = [];
  for (const factor of [1.05, 1.15, 1.25]) {
    const amount = round100(riderOfferNgn * factor);
    if (amount > riderOfferNgn && !out.includes(amount)) out.push(amount);
  }
  return out;
}

/**
 * How far one tap of +/- moves a bid. A fixed ₦200 is a shrug on a ₦25,000 ride and a
 * leap on a ₦900 one, so the step follows the price: about 2% of it, snapped to a round
 * naira figure — ₦100 on small fares, ₦500 around ₦25,000, ₦1,000 above ₦50,000.
 */
export function bidStepNgn(priceNgn: number): number {
  if (!Number.isFinite(priceNgn) || priceNgn <= 0) return 100;
  const raw = priceNgn * 0.02;
  const steps = [100, 200, 500, 1000, 2000, 5000];
  for (const step of steps) if (raw <= step) return step;
  return steps[steps.length - 1];
}

/** The four nudges around a price: two down, two up, in that price's step. */
export function bidNudgesNgn(priceNgn: number): number[] {
  const step = bidStepNgn(priceNgn);
  return [-2 * step, -step, step, 2 * step];
}
