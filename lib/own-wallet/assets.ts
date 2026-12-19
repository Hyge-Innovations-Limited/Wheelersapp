import { CHAIN_NAME, DECIMALS, NATIVE, type Chain, type Coin } from "./amounts";

/**
 * The wallet as a list of coins, MetaMask style (Timi, 19 Dec 2026): USDC is
 * one row however many networks it sits on; tap it to see each network.
 * SOL, ETH and XLM each live on their own network. Plain functions (tests load them).
 */

export const COIN_NAME: Record<Coin, string> = { USDC: "USD Coin", XLM: "Stellar Lumens", SOL: "Solana", ETH: "Ether" };
/** The order coins are listed in when worth the same (USDC first: it is what rides are paid in). */
const ORDER: Coin[] = ["USDC", "SOL", "ETH", "XLM"];
/** The network each coin lives on; USDC lives on all three. */
export const HOME: Record<Exclude<Coin, "USDC">, Chain> = { XLM: "stellar", SOL: "solana", ETH: "base" };
export const chainsOf = (coin: Coin): Chain[] => (coin === "USDC" ? ["base", "solana", "stellar"] : [HOME[coin]]);

export type NetworkFilter = "all" | Chain;

type CoinRow = { coin: Coin; decimals: number; units: string | null; ngn: number | null };
type ChainRow = { chain: Chain; read: boolean; coins: CoinRow[]; usdcReady: boolean | null; exists: boolean | null };

export interface Holding {
  chain: Chain;
  /** Smallest units on that network; null: the network did not answer just now. */
  units: bigint | null;
  decimals: number;
  ngn: number | null;
  /** Stellar USDC needs switching on first. */
  usdcReady: boolean | null;
}

export interface Asset {
  coin: Coin;
  name: string;
  /** The amount for people ("4.75"), all networks together; null when one could not be read. */
  amount: string | null;
  ngn: number | null;
  holdings: Holding[];
}

/** Units on different networks (USDC has 7 places on Stellar, 6 elsewhere) added in the finest of them. */
function addUp(holdings: Holding[]): { units: bigint; decimals: number } | null {
  if (holdings.some((h) => h.units === null)) return null;
  const decimals = Math.max(...holdings.map((h) => h.decimals));
  return { decimals, units: holdings.reduce((s, h) => s + h.units! * 10n ** BigInt(decimals - h.decimals), 0n) };
}

export function amountFor(units: bigint, decimals: number, places = 6): string {
  const whole = units / 10n ** BigInt(decimals);
  const frac = (units % 10n ** BigInt(decimals)).toString().padStart(decimals, "0").slice(0, places).replace(/0+$/, "");
  if (!frac && whole === 0n && units > 0n) return `<0.${"0".repeat(places - 1)}1`; // a speck: never shown as 0, never as more than it is
  return `${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac ? `.${frac}` : ""}`;
}

/** The coins to list for a network (or all), biggest naira first; coins with nothing still listed (so Receive is one tap away). */
export function assetsOf(chains: ChainRow[], filter: NetworkFilter = "all"): Asset[] {
  const list: Asset[] = [];
  for (const coin of ORDER) {
    const holdings: Holding[] = chainsOf(coin)
      .filter((c) => filter === "all" || filter === c)
      .map((c) => {
        const row = chains.find((x) => x.chain === c);
        const k = row?.coins.find((x) => x.coin === coin);
        return {
          chain: c,
          units: row?.read && k?.units != null ? BigInt(k.units) : null,
          decimals: k?.decimals ?? DECIMALS[c][coin] ?? 6,
          ngn: row?.read ? (k?.ngn ?? null) : null,
          usdcReady: row?.usdcReady ?? null,
        };
      });
    if (!holdings.length) continue;
    const total = addUp(holdings);
    const ngn = holdings.every((h) => h.ngn !== null) ? holdings.reduce((s, h) => s + (h.ngn ?? 0), 0) : null;
    list.push({ coin, name: COIN_NAME[coin], amount: total ? amountFor(total.units, total.decimals) : null, ngn, holdings });
  }
  return list.sort((a, b) => (b.ngn ?? 0) - (a.ngn ?? 0) || ORDER.indexOf(a.coin) - ORDER.indexOf(b.coin));
}

/** The naira of what a filter shows (null when any part is not read). */
export function totalNgn(assets: Asset[]): number | null {
  return assets.every((a) => a.ngn !== null) ? assets.reduce((s, a) => s + (a.ngn ?? 0), 0) : null;
}

/** Naira for one whole coin, from what the wallet holds (null when it holds none to tell from). */
export function ngnPerCoin(chains: ChainRow[], coin: Coin): number | null {
  for (const c of chainsOf(coin)) {
    const k = chains.find((x) => x.chain === c)?.coins.find((x) => x.coin === coin);
    if (k?.units && k.ngn != null && BigInt(k.units) > 0n) return k.ngn / (Number(BigInt(k.units)) / 10 ** k.decimals);
  }
  return null;
}

/** The (coin, network) pairs a swap can start from: each network's own coin and USDC there. */
export const SWAP_PAIRS: { chain: Chain; from: Coin; to: Coin }[] = (["base", "solana", "stellar"] as Chain[]).flatMap((chain) => [
  { chain, from: "USDC" as Coin, to: NATIVE[chain] },
  { chain, from: NATIVE[chain], to: "USDC" as Coin },
]);

export const holdingLabel = (coin: Coin, chain: Chain) => (coin === "USDC" ? `USDC on ${CHAIN_NAME[chain]}` : coin);

/** Moves to show for a coin (and a network): sends of it, swaps from or into it. */
export function movesFor<M extends { coin: string; toCoin?: string | null; chain: string; kind: string }>(moves: M[], coin?: Coin, chain?: Chain): M[] {
  return moves.filter((m) => (!coin || m.coin === coin || m.toCoin === coin) && (!chain || m.chain === chain));
}
