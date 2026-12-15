/**
 * Paying a ride from the rider's own Stellar wallet (mainnet, 15 Dec 2026): when the pay sheet
 * offers it, and which coin it starts on. Pure, so the screen and the tests agree.
 */

export type RideCoin = 'USDC' | 'NGNC';

interface WalletLike {
  enabled?: boolean;
  account?: { state?: string; balances?: { coin: string; spendable: string }[] } | null;
}

const spendable = (wallet: WalletLike | null | undefined, coin: RideCoin): number => {
  const b = wallet?.account?.balances?.find((x) => x.coin === coin);
  const n = b ? Number(b.spendable) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** "Pay with Stellar" shows only for an open wallet with some USDC or NGNC to spend. */
export function stellarRideOffered(wallet: WalletLike | null | undefined): boolean {
  if (!wallet?.enabled || wallet.account?.state !== 'open') return false;
  return spendable(wallet, 'USDC') > 0 || spendable(wallet, 'NGNC') > 0;
}

/** NGNC when it covers the fare (1:1, no price to move); otherwise USDC when there is some; otherwise NGNC. */
export function firstRideCoin(wallet: WalletLike | null | undefined, fareNgn: number): RideCoin {
  if (spendable(wallet, 'NGNC') >= fareNgn) return 'NGNC';
  if (spendable(wallet, 'USDC') > 0) return 'USDC';
  return 'NGNC';
}

/** The line under the amount: the fare, and the price it was worked out at. */
export function rideRateLine(coin: RideCoin, fareNgn: number, rateNgn: number): string {
  const fare = `₦${Math.round(fareNgn).toLocaleString('en-NG')}`;
  return coin === 'NGNC' ? `${fare} · 1 NGNC = ₦1` : `${fare} · $1 = ₦${Math.round(rateNgn).toLocaleString('en-NG')}`;
}
