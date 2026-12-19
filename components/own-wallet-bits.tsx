import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { RText, rider } from "@/components/rider/kit";
import type { OwnChain, OwnCoin } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { hasWords, isBackedUp } from "@/lib/own-wallet/vault";
import { signedIn } from "@/lib/own-wallet/wallet";

/** The own-key wallet's coin and chain marks, and what this phone holds. */

const LOOK: Record<OwnCoin, { mark: string; bg: string }> = {
  USDC: { mark: "$", bg: "#2775CA" },
  XLM: { mark: "✦", bg: "#111111" },
  SOL: { mark: "◎", bg: "#7B3FE4" },
  ETH: { mark: "Ξ", bg: "#627EEA" },
};
const CHAIN_LOOK: Record<OwnChain, { mark: string; bg: string }> = {
  stellar: { mark: "✦", bg: "#111111" },
  solana: { mark: "◎", bg: "#7B3FE4" },
  base: { mark: "B", bg: "#0052FF" },
};

export function OwnCoinDot({ coin, chain, size = 30 }: { coin: OwnCoin; chain?: OwnChain; size?: number }) {
  const look = LOOK[coin];
  const badge = chain && coin === "USDC" ? CHAIN_LOOK[chain] : null;
  return (
    <View style={{ width: size, height: size }}>
      <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: look.bg }]}>
        <Text maxFontSizeMultiplier={1} style={[styles.mark, { fontSize: Math.round(size * 0.42) }]}>{look.mark}</Text>
      </View>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: badge.bg, width: size * 0.46, height: size * 0.46, borderRadius: size * 0.23 }]}>
          <Text maxFontSizeMultiplier={1} style={[styles.mark, { fontSize: Math.round(size * 0.24) }]}>{badge.mark}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ChainDot({ chain, size = 22 }: { chain: OwnChain; size?: number }) {
  const look = CHAIN_LOOK[chain];
  return (
    <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: look.bg }]}>
      <Text maxFontSizeMultiplier={1} style={[styles.mark, { fontSize: Math.round(size * 0.5) }]}>{look.mark}</Text>
    </View>
  );
}

/** Whether this phone holds the wallet's words, and whether they were written down (checked by typing 3 back). */
export function usePhoneWords() {
  const { getAccessToken } = useAuth();
  const [state, setState] = useState<{ userId: string; words: boolean; backedUp: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const { userId } = await signedIn(getAccessToken);
      const [words, backedUp] = await Promise.all([hasWords(userId), isBackedUp(userId)]);
      setState({ userId, words, backedUp });
    } catch {
      setState(null);
    }
  }, [getAccessToken]);
  useEffect(() => {
    void load();
  }, [load]);
  return { phone: state, reloadPhone: load };
}

/** The 12 (or 24) words, numbered, two columns. Selectable is off: copying them to the clipboard is how they leak. */
export function WordsGrid({ words }: { words: string }) {
  const list = words.split(" ");
  return (
    <View style={styles.grid}>
      {list.map((w, i) => (
        <View key={`${i}-${w}`} style={styles.word}>
          <RText color={rider.colors.muted} style={styles.num} variant="small">{`${i + 1}`}</RText>
          <RText selectable={false} variant="bodyBold">{w}</RText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  word: { flexDirection: "row", alignItems: "center", gap: 8, width: "48%", paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: rider.colors.tint },
  num: { width: 20, fontVariant: ["tabular-nums"] },
  dot: { alignItems: "center", justifyContent: "center", flexShrink: 0 },
  mark: { color: "#FFFFFF", fontFamily: rider.fonts.bold },
  badge: { position: "absolute", right: -3, bottom: -3, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: rider.colors.card },
});
