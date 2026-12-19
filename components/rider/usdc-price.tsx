import { StyleSheet, Text, type StyleProp, type TextStyle } from "react-native";

import { rider } from "@/components/rider/kit";
import { usdcForNaira, usdcText, useUsdcRate } from "@/lib/crypto-wallet";

/**
 * "≈ 4.17 USDC" under a ride price, for a rider whose crypto wallet is made
 * (19 Dec 2026): the naira price at this half hour's market rate, with the
 * partner's 1% fee. Nothing for everyone else, or when there is no rate.
 */
export function UsdcPrice({ ngn, style }: { ngn: number | null | undefined; style?: StyleProp<TextStyle> }) {
  const rate = useUsdcRate();
  if (!rate || !ngn || ngn <= 0) return null;
  const text = usdcText(usdcForNaira(ngn, rate.ngnPerUsd, rate.feePercent));
  return (
    <Text accessibilityLabel={`About ${text}`} maxFontSizeMultiplier={1.2} numberOfLines={1} style={[styles.text, style]}>
      {`≈ ${text}`}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { fontFamily: rider.fonts.semibold, fontSize: 13, lineHeight: 17, color: rider.colors.muted, fontVariant: ["tabular-nums"] },
});
