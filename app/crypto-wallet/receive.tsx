import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Share, StyleSheet, View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { ChainDot, OwnCoinDot } from "@/components/own-wallet-bits";
import { RBack, RButton, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import type { OwnChain, OwnCoin } from "@/lib/api";
import { CHAIN_NAME, dollars } from "@/lib/own-wallet/amounts";
import { useOwnWallet } from "@/lib/own-wallet/wallet";

const { colors } = rider;
const CHAINS: OwnChain[] = ["base", "solana", "stellar"];
/** The coins each network takes. */
const TAKES: Record<OwnChain, OwnCoin[]> = { base: ["USDC", "ETH"], solana: ["USDC", "SOL"], stellar: ["USDC", "XLM"] };
const isChain = (v?: string): v is OwnChain => v === "base" || v === "solana" || v === "stellar";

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

/**
 * Receive, one network at a time (Timi, 19 Dec 2026): pick the network first
 * (its own logo and the coins it takes), then only that address and QR.
 * Opened for one network (a coin that lives on one, or a network picked on
 * the wallet): straight to it.
 */
export default function CryptoReceiveScreen() {
  const router = useRouter();
  const me = useOwnWallet().data;
  const wallet = me?.enabled ? me.wallet : null;
  const asked = useLocalSearchParams<{ chain?: string }>().chain;
  const fixed = isChain(asked) ? asked : null;
  const [picked, setPicked] = useState<OwnChain | null>(null);
  const chain = fixed ?? picked;
  const { copied, copy } = useCopy();
  const row = chain ? wallet?.chains.find((c) => c.chain === chain) : undefined;
  const address = row?.address ?? "";

  // Back from an address picked here goes to the networks; otherwise out.
  const back = () => (picked && !fixed ? setPicked(null) : router.back());

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack onPress={back} />
        <RText accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title">{chain ? `Receive on ${CHAIN_NAME[chain]}` : "Receive"}</RText>
      </View>

      {!wallet || !me?.enabled ? (
        <RText color={colors.muted}>Your wallet is not ready yet.</RText>
      ) : !chain ? (
        <>
          <RText color={colors.muted} variant="bodyBold">Choose a network</RText>
          <RCard style={styles.list}>
            {CHAINS.filter((c) => wallet.chains.some((x) => x.chain === c)).map((c, i, all) => (
              <Pressable
                accessibilityLabel={`${CHAIN_NAME[c]}: ${TAKES[c].join(", ")}`}
                accessibilityRole="button"
                key={c}
                onPress={() => setPicked(c)}
                style={({ pressed }) => [styles.netRow, i < all.length - 1 ? styles.netLine : null, pressed ? styles.pressed : null]}
              >
                <ChainDot chain={c} size={40} />
                <View style={styles.flex}>
                  <RText variant="bodyBold">{CHAIN_NAME[c]}</RText>
                  <View style={styles.coins}>
                    {TAKES[c].map((k) => <OwnCoinDot coin={k} key={k} size={16} />)}
                    <RText color={colors.muted} variant="small">{TAKES[c].join(" · ")}</RText>
                  </View>
                </View>
                <Ionicons color={colors.muted} name="chevron-forward" size={18} />
              </Pressable>
            ))}
          </RCard>
        </>
      ) : row ? (
        <>
          <RCard style={styles.card}>
            <View style={styles.qrBox}>
              <QRCodeStyled color={colors.ink} data={address} padding={12} pieceSize={7} />
            </View>
            <View style={styles.takes}>
              {TAKES[chain].map((k) => <OwnCoinDot coin={k} key={k} size={22} />)}
              <RText color={colors.muted} variant="smallBold">{TAKES[chain].join(" · ")}</RText>
            </View>
            <Pressable
              accessibilityHint="Copies the address"
              accessibilityRole="button"
              onPress={() => void copy(address, chain)}
              style={({ pressed }) => [styles.addressBox, pressed ? styles.pressed : null]}
            >
              <RText selectable style={styles.address} variant="bodyBold">{address}</RText>
              <Ionicons color={colors.muted} name={copied === chain ? "checkmark" : "copy-outline"} size={18} />
            </Pressable>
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
  list: { paddingVertical: 4 },
  netRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 68, paddingVertical: 12 },
  netLine: { borderBottomWidth: 1, borderBottomColor: colors.line },
  coins: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 3 },
  pressed: { opacity: 0.72 },
  card: { alignItems: "center", gap: 14, paddingVertical: 22 },
  qrBox: { backgroundColor: "#FFFFFF", borderRadius: 20, padding: 6, borderWidth: 1, borderColor: colors.line },
  takes: { flexDirection: "row", alignItems: "center", gap: 6 },
  addressBox: { flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "stretch", backgroundColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  address: { flex: 1, minWidth: 0, letterSpacing: 0.3, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10, alignSelf: "stretch" },
  warn: { flexDirection: "row", gap: 10, alignItems: "flex-start", backgroundColor: colors.orangeSoft, borderRadius: 16, padding: 14 },
});
