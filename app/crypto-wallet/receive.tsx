import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, Share, StyleSheet, View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { ChainDot } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import type { OwnChain } from "@/lib/api";
import { CHAIN_NAME, dollars } from "@/lib/own-wallet/amounts";
import { useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors } = rider;

/** What to send on each chain, before the first deposit ($3) and after. */
function notes(chain: OwnChain, started: boolean, min: number, usdcOn: boolean | null): string[] {
  const only = chain === "base" ? "Send on Base only, not Ethereum." : `Send on ${CHAIN_NAME[chain]} only.`;
  if (chain === "stellar") {
    if (!started) return [only, `First deposit: at least ${dollars(min)}, with about 2 XLM in it. Stellar opens your wallet with XLM.`];
    return usdcOn === false ? [only, "Switch on USDC in your wallet before sending USDC here."] : [only];
  }
  if (!started) return [only, `First deposit: at least ${dollars(min)}, with some ${chain === "solana" ? "SOL" : "ETH on Base"} in it for fees.`];
  return [only];
}

/** The address and QR code of each chain's wallet. */
export default function CryptoReceiveScreen() {
  const me = useOwnWallet().data;
  const wallet = me?.enabled ? me.wallet : null;
  const asked = useLocalSearchParams<{ chain?: string }>().chain;
  const [chain, setChain] = useState<OwnChain>(asked === "stellar" || asked === "solana" || asked === "base" ? asked : "base");
  const { copied, copy } = useCopy();
  const row = wallet?.chains.find((c) => c.chain === chain);
  const address = row?.address ?? "";

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Receive</RText>
      </View>

      {wallet && row && me?.enabled ? (
        <>
          <View accessibilityRole="tablist" style={styles.tabs}>
            {wallet.chains.map((c) => (
              <Pressable accessibilityRole="tab" accessibilityState={{ selected: c.chain === chain }} key={c.chain} onPress={() => setChain(c.chain)} style={[styles.tab, c.chain === chain ? styles.tabOn : null]}>
                <ChainDot chain={c.chain} size={18} />
                <RText color={c.chain === chain ? colors.ink : colors.muted} variant="smallBold">{CHAIN_NAME[c.chain]}</RText>
              </Pressable>
            ))}
          </View>
          <RCard style={styles.card}>
            <View style={styles.qrBox}>
              <QRCodeStyled color={colors.ink} data={address} padding={10} pieceSize={6} />
            </View>
            <RText color={colors.muted} variant="smallBold">{`Your ${CHAIN_NAME[chain]} address`}</RText>
            <RText selectable style={styles.address} variant="bodyBold">{address}</RText>
            <View style={styles.actions}>
              <RButton
                accessibilityLabel={copied === chain ? "Address copied" : "Copy address"}
                onPress={() => void copy(address, chain)}
                size="md"
                style={styles.flex}
                title={copied === chain ? "Copied" : "Copy"}
                variant="dark"
              />
              <RButton onPress={() => void Share.share({ message: address }).catch(() => undefined)} size="md" style={styles.flex} title="Share" variant="ghost" />
            </View>
          </RCard>
          {notes(chain, wallet.started, me.minFirstDepositUsd, row.usdcReady).map((n) => (
            <View key={n} style={styles.warn}>
              <Ionicons color={colors.orangeText} name="warning-outline" size={20} />
              <RText style={styles.flex} variant="small">{n}</RText>
            </View>
          ))}
        </>
      ) : (
        <RText color={colors.muted}>Your wallet is not ready yet.</RText>
      )}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  tabs: { flexDirection: "row", backgroundColor: colors.line, borderRadius: 12, padding: 3 },
  tab: { flex: 1, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", paddingVertical: 8, borderRadius: 10 },
  tabOn: { backgroundColor: colors.card },
  card: { alignItems: "center", gap: 10, paddingVertical: 20 },
  qrBox: { backgroundColor: colors.card, borderRadius: 16, padding: 4 },
  address: { textAlign: "center", letterSpacing: 0.4, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10, alignSelf: "stretch", marginTop: 4 },
  warn: { flexDirection: "row", gap: 10, alignItems: "flex-start", backgroundColor: colors.orangeSoft, borderRadius: 16, padding: 14 },
});
