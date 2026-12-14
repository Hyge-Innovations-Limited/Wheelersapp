import { naira } from "@/constants/rider-theme";
import type { ReferralRideCredit, ReferralRewardKind } from "@/lib/api";

/**
 * Referral credit, in words (Timi, 14 Dec 2026): ride credit (riders, for wallet
 * rides, each ₦500 ends 40 days after it is added) and fee credit (drivers, pays
 * Wheelers' fees first, never ends). Neither can be withdrawn.
 */

/** "14 Jan": when a credit ends. */
export const creditDay = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { day: "numeric", month: "short" });

/** "₦1,000 ride credit · ₦500 ends 14 Jan"; null with none left. */
export function rideCreditLine(totalNgn: number | null | undefined, credits: ReferralRideCredit[] | null | undefined): string | null {
  if (!totalNgn || totalNgn <= 0) return null;
  const first = credits?.[0];
  return first ? `${naira(totalNgn)} ride credit · ${naira(first.remainingNgn)} ends ${creditDay(first.endsAt)}` : `${naira(totalNgn)} ride credit`;
}

/** "₦500 ends 14 Jan · ₦500 ends 2 Feb": each part, soonest first (the wallet card). */
export function rideCreditEnds(credits: ReferralRideCredit[] | null | undefined): string | null {
  const parts = (credits ?? []).filter((credit) => credit.remainingNgn > 0);
  if (!parts.length) return null;
  return parts.slice(0, 3).map((credit) => `${naira(credit.remainingNgn)} ends ${creditDay(credit.endsAt)}`).join(" · ");
}

/** Ride credit that ends in the next 3 days (Home's banner): the soonest, with whole days left (0 = today). */
export function rideCreditEndingSoon(
  credits: ReferralRideCredit[] | null | undefined,
  now: Date = new Date(),
): { amountNgn: number; days: number } | null {
  const first = (credits ?? []).find((credit) => credit.remainingNgn > 0);
  if (!first) return null;
  const left = new Date(first.endsAt).getTime() - now.getTime();
  if (!(left > 0) || left > 3 * 86_400_000) return null;
  return { amountNgn: first.remainingNgn, days: Math.floor(left / 86_400_000) };
}

/** "₦500 ride credit ends in 3 days" / "… ends tomorrow" / "… ends today". */
export function endingSoonText(soon: { amountNgn: number; days: number }): string {
  const when = soon.days <= 0 ? "today" : soon.days === 1 ? "tomorrow" : `in ${soon.days} days`;
  return `${naira(soon.amountNgn)} ride credit ends ${when}`;
}

/** What an invitation earned, for the list: "+₦500", "Over the limit", or nothing. */
export function rewardEarnedText(reward: { kind: ReferralRewardKind; amountNgn: number; status: string } | null | undefined): string | null {
  if (!reward || reward.status !== "PAID") return null;
  if (reward.kind === "OVER_LIMIT") return "Over the limit";
  if (reward.kind === "NONE" || !(reward.amountNgn > 0)) return null;
  if (reward.kind === "DRIVER_CASH") return `${naira(reward.amountNgn)} cash`;
  if (reward.kind === "FEE_CREDIT") return `${naira(reward.amountNgn)} fee credit`;
  return `+${naira(reward.amountNgn)}`;
}

/** The pay sheet's three lines: what the credit takes off a wallet ride; null with no credit. */
export function payWithCredit(fareNgn: number, rideCreditNgn: number | null | undefined): { creditNgn: number; walletNgn: number } | null {
  const creditNgn = Math.min(Math.max(0, rideCreditNgn ?? 0), Math.max(0, fareNgn));
  return creditNgn > 0 ? { creditNgn, walletNgn: fareNgn - creditNgn } : null;
}

/** One line of credit history: "Ride credit +₦500 · Chidi", "Ride credit used", "Ride credit ended". */
export function creditEventTitle(event: { kind: "RIDE_CREDIT" | "FEE_CREDIT"; event: "added" | "used" | "ended"; friend: string | null }): string {
  const name = event.kind === "FEE_CREDIT" ? "Fee credit" : "Ride credit";
  if (event.event === "added") return event.friend ? `${name} · ${event.friend}` : name;
  return event.event === "used" ? `${name} used` : `${name} ended`;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "You've reached 25 this month. New ones count from 1 January." (the month after now, Lagos time). */
export function monthLimitText(limit: number, now: Date = new Date()): string {
  const lagos = new Date(now.getTime() + 60 * 60 * 1000);
  return `You've reached ${limit} this month. New ones count from 1 ${MONTH_NAMES[(lagos.getUTCMonth() + 1) % 12]}.`;
}
