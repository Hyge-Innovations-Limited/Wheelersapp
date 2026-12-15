import { Ionicons } from "@expo/vector-icons";
import { Linking, StyleSheet, Text, View } from "react-native";

import { RCard, RLink, RText, rider } from "@/components/rider/kit";
import type { StellarCoin, StellarWalletMe, StellarWalletMove } from "@/lib/api";
import { useCachedQuery } from "@/lib/cached-query";
import { getStellarWallet } from "@/lib/api";

/** Shared by the Stellar wallet screens (mainnet): coin marks, amounts, what a move was. */

export const COIN_LOOK: Record<StellarCoin, { mark: string; bg: string; name: string }> = {
  USDC: { mark: "$", bg: "#2775CA", name: "Digital dollar" },
  NGNC: { mark: "₦", bg: "#008751", name: "Digital naira" },
  XLM: { mark: "✦", bg: "#111111", name: "For fees · 2 kept by Stellar" },
};

export function CoinDot({ coin, size = 30 }: { coin: StellarCoin; size?: number }) {
  const look = COIN_LOOK[coin];
  return (
    <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: look.bg }]}>
      <Text maxFontSizeMultiplier={1} style={[styles.dotText, { fontSize: Math.round(size * 0.42) }]}>{look.mark}</Text>
    </View>
  );
}

/** A coin amount for people: no trailing zeros, grouped, at most 7 places (4 for USDC and XLM, 2 for NGNC). */
export function coinText(amount: string | number, coin: StellarCoin): string {
  const places = coin === "NGNC" ? 2 : 4;
  return Number(amount).toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: places });
}

export function nairaText(amount: number | null | undefined): string {
  return amount == null ? "₦—" : `₦${Math.round(amount).toLocaleString("en-NG")}`;
}

export function shortAddress(key: string, keep = 4): string {
  return key.length > keep * 2 + 1 ? `${key.slice(0, keep)}…${key.slice(-keep)}` : key;
}

/** What a move was, from this person's side, with its sign. */
export function moveLine(m: StellarWalletMove): { title: string; amount: string; incoming: boolean; icon: keyof typeof Ionicons.glyphMap } {
  switch (m.kind) {
    case "DEPOSIT": return { title: "Deposit", amount: `+${coinText(m.amount, m.asset)} ${m.asset}`, incoming: true, icon: "arrow-down" };
    case "SWAP": return {
      title: `Swap ${m.asset} → ${m.toAsset ?? ""}`,
      amount: m.toAmount && m.toAsset ? `+${coinText(m.toAmount, m.toAsset)} ${m.toAsset}` : `−${coinText(m.amount, m.asset)} ${m.asset}`,
      incoming: true,
      icon: "swap-horizontal",
    };
    case "RIDE_PAY": return { title: "Ride", amount: `−${coinText(m.amount, m.asset)} ${m.asset}`, incoming: false, icon: "car" };
    case "RIDE_EARN": return { title: "Trip paid", amount: `+${coinText(m.amount, m.asset)} ${m.asset}`, incoming: true, icon: "car" };
    default: return { title: m.counterparty ? `Sent to ${shortAddress(m.counterparty)}` : "Sent", amount: `−${coinText(m.amount, m.asset)} ${m.asset}`, incoming: false, icon: "arrow-up" };
  }
}

export function moveStatus(m: StellarWalletMove): string | null {
  if (m.status === "FAILED") return "Did not go through. Nothing moved.";
  if (m.status === "SUBMITTED" || m.status === "PENDING") return "On its way";
  if (m.status === "HELD") return "Held for your ride";
  if (m.status === "RELEASED") return "Ride cancelled. Nothing moved.";
  return null;
}

/** The wallet, kept on the phone and fetched again quietly (lib/cached-query.ts). */
export function useStellarWallet(staleMs = 15_000) {
  return useCachedQuery<StellarWalletMe>({
    key: "stellar-wallet.me",
    fetcher: (accessToken) => getStellarWallet({ accessToken }),
    staleMs,
  });
}

export const stellarColors = { crypto: "#4338CA", cryptoSoft: "#EEF0FF", ink: rider.colors.ink };

const styles = StyleSheet.create({
  dot: { alignItems: "center", justifyContent: "center", flexShrink: 0 },
  dotText: { color: "#FFFFFF", fontFamily: rider.fonts.bold },
});

/** The person's own address, with Copy (and the explorer once the wallet is open). */
export function AddressCard({ address, copied, onCopy, explorerUrl }: { address: string; copied: boolean; onCopy: () => void; explorerUrl?: string }) {
  return (
    <RCard style={bitStyles.addressCard}>
      <RText variant="caption">Your Stellar address · no memo</RText>
      <View style={bitStyles.addressRow}>
        <RText selectable style={[bitStyles.flex, bitStyles.mono]} variant="bodyBold">{shortAddress(address, 8)}</RText>
        <RLink accessibilityLabel={copied ? "Address copied" : "Copy address"} color={rider.colors.orangeText} onPress={onCopy} title={copied ? "Copied" : "Copy"} />
      </View>
      {explorerUrl ? <RLink color={rider.colors.muted} onPress={() => void Linking.openURL(explorerUrl)} title="View on stellar.expert" /> : null}
    </RCard>
  );
}


const bitStyles = StyleSheet.create({
  addressCard: { gap: 6 },
  addressRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  mono: { fontVariant: ["tabular-nums"] },
});
