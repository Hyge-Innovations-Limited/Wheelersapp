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
import { useNairaDeposit } from "@/lib/naira-deposit";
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
 *
 * With naira deposits on (Timi, 21 Dec 2026), two boxes come first: Naira
 * (bank transfer, becomes USDC) and Crypto (the networks above). Off: as before.
 */
export default function CryptoReceiveScreen() {
  const router = useRouter();
  const me = useOwnWallet().data;
  const wallet = me?.enabled ? me.wallet : null;
  const asked = useLocalSearchParams<{ chain?: string }>().chain;
  const fixed = isChain(asked) ? asked : null;
  const [picked, setPicked] = useState<OwnChain | null>(null);
  const [crypto, setCrypto] = useState(false);
  const nairaOn = useNairaDeposit().data?.enabled === true;
  const chain = fixed ?? picked;
  const { copied, copy } = useCopy();
  const row = chain ? wallet?.chains.find((c) => c.chain === chain) : undefined;
  const address = row?.address ?? "";

  // Back from an address picked here goes to the networks, then the two boxes; otherwise out.
  const back = () => (picked && !fixed ? setPicked(null) : crypto && !fixed ? setCrypto(false) : router.back());
  const choosing = nairaOn && !fixed && !crypto;

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack onPress={back} />
        <RText accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title">{chain ? `Receive on ${CHAIN_NAME[chain]}` : "Receive"}</RText>
      </View>

      {!wallet || !me?.enabled ? (
        <RText color={colors.muted}>Your wallet is not ready yet.</RText>
      ) : choosing ? (
        <View style={styles.ways}>
          <RText color={colors.muted} variant="bodyBold">How do you want to add money?</RText>
          <Pressable
            accessibilityHint="Pay naira by bank transfer and get USDC"
            accessibilityLabel="Naira, bank transfer, you get USDC"
            accessibilityRole="button"
            onPress={() => router.push("/crypto-wallet/naira" as never)}
            style={({ pressed }) => [styles.way, pressed ? styles.pressed : null]}
          >
            <View style={styles.nairaLogo}><RText style={styles.nairaSign}>₦</RText></View>
            <View style={styles.flex}>
              <RText variant="heading">Naira</RText>
              <RText color={colors.muted} variant="small">Bank transfer</RText>
              <View style={styles.getRow}>
                <RText color={colors.muted} variant="small">You get</RText>
                <OwnCoinDot coin="USDC" size={16} />
                <RText variant="smallBold">USDC</RText>
              </View>
            </View>
            <Ionicons color={colors.muted} name="chevron-forward" size={20} />
          </Pressable>
          <Pressable
            accessibilityHint="Get crypto from another wallet"
            accessibilityLabel="Crypto, from another wallet on Stellar, Solana or Base"
            accessibilityRole="button"
            onPress={() => setCrypto(true)}
            style={({ pressed }) => [styles.way, pressed ? styles.pressed : null]}
          >
            <View style={styles.chainStack}>
              <View style={[styles.stackDot, styles.stackA]}><ChainDot chain="stellar" size={30} /></View>
              <View style={[styles.stackDot, styles.stackB]}><ChainDot chain="solana" size={30} /></View>
              <View style={[styles.stackDot, styles.stackC]}><ChainDot chain="base" size={30} /></View>
            </View>
            <View style={styles.flex}>
              <RText variant="heading">Crypto</RText>
              <RText color={colors.muted} variant="small">From another wallet</RText>
              <View style={styles.getRow}>
                <RText color={colors.muted} variant="small">Stellar · Solana · Base</RText>
              </View>
            </View>
            <Ionicons color={colors.muted} name="chevron-forward" size={20} />
          </Pressable>
        </View>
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
  ways: { gap: 12 },
  way: { flexDirection: "row", alignItems: "center", gap: 16, backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 18, paddingVertical: 20, minHeight: 112 },
  nairaLogo: { width: 60, height: 60, borderRadius: 30, backgroundColor: "#008751", alignItems: "center", justifyContent: "center" },
  nairaSign: { color: "#FFFFFF", fontSize: 30, lineHeight: 36, fontWeight: "800" },
  chainStack: { width: 60, height: 60 },
  stackDot: { position: "absolute", borderRadius: 18, borderWidth: 3, borderColor: colors.card, backgroundColor: colors.card },
  stackA: { left: 0, top: 0 },
  stackB: { right: 0, top: 6 },
  stackC: { left: 12, bottom: 0 },
  getRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 6 },
  card: { alignItems: "center", gap: 14, paddingVertical: 22 },
  qrBox: { backgroundColor: "#FFFFFF", borderRadius: 20, padding: 6, borderWidth: 1, borderColor: colors.line },
  takes: { flexDirection: "row", alignItems: "center", gap: 6 },
  addressBox: { flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "stretch", backgroundColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  address: { flex: 1, minWidth: 0, letterSpacing: 0.3, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10, alignSelf: "stretch" },
  warn: { flexDirection: "row", gap: 10, alignItems: "flex-start", backgroundColor: colors.orangeSoft, borderRadius: 16, padding: 14 },
});
