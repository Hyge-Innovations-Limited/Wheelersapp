import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Linking, Pressable, StyleSheet, View } from "react-native";

import { RBack, RButton, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { AddressCard, coinText, stellarColors, useStellarWallet } from "@/components/stellar-wallet-bits";
import { getStellarBuyOptions, type StellarBuyOption } from "@/lib/api";
import { useCachedQuery } from "@/lib/cached-query";

const { colors } = rider;

/**
 * Where to get coins. "Buy XLM" (want unset): the exchanges that send XLM on
 * Stellar, and the three steps. "Add USDC or NGNC" (want=coins): swap the XLM
 * here, or get USDC or NGNC from an exchange or LINK. The list is the
 * server's; each link opens the exchange's own site or app. Wheelers takes
 * no fee.
 */
export default function StellarBuyScreen() {
  const router = useRouter();
  const { want } = useLocalSearchParams<{ want?: string }>();
  const coinsMode = want === "coins";
  const wallet = useStellarWallet();
  const { copied, copy } = useCopy();
  const buy = useCachedQuery({ key: "stellar-wallet.buy", fetcher: (accessToken) => getStellarBuyOptions({ accessToken }), staleMs: 60 * 60_000 });
  const options = buy.data?.options ?? [];
  const account = wallet.data?.account ?? null;
  const prices = wallet.data?.prices ?? null;
  const xlmFree = Number(account?.balances.find((b) => b.coin === "XLM")?.spendable ?? 0);

  const row = (o: StellarBuyOption, subtitle: string) => (
    <Pressable accessibilityHint="Opens the exchange" accessibilityRole="link" key={o.id} onPress={() => void Linking.openURL(o.url)} style={({ pressed }) => (pressed ? styles.pressed : null)}>
      <RCard style={styles.option}>
        <View style={styles.mark}><RText variant="smallBold">{o.name.slice(0, 2)}</RText></View>
        <View style={styles.flex}>
          <RText variant="bodyBold">{o.name}</RText>
          <RText color={colors.muted} variant="small">{subtitle}</RText>
        </View>
        <Ionicons color={colors.muted} name="open-outline" size={18} />
      </RCard>
    </Pressable>
  );

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">{coinsMode ? "Add USDC or NGNC" : "Buy XLM"}</RText>
      </View>

      {coinsMode ? (
        <>
          {xlmFree > 0 ? (
            <Pressable accessibilityRole="button" onPress={() => router.replace({ pathname: "/stellar-wallet/swap", params: { from: "XLM" } } as never)}>
              <RCard style={[styles.option, styles.crypto]}>
                <Ionicons color={stellarColors.crypto} name="swap-horizontal" size={22} />
                <View style={styles.flex}>
                  <RText variant="bodyBold">Swap your XLM</RText>
                  <RText color={colors.muted} variant="small">Here, at market rate · 3 XLM stays</RText>
                </View>
                <RText variant="smallBold">{`${coinText(xlmFree, "XLM")} XLM`}</RText>
              </RCard>
            </Pressable>
          ) : null}
          {options.filter((o) => o.coins.includes("USDC")).map((o) => row(o, "USDC · network Stellar"))}
          {options.filter((o) => o.coins.includes("NGNC")).map((o) => row(o, "NGNC · pay in naira, sent to your address"))}
        </>
      ) : (
        <>
          <RText color={colors.muted} variant="small">Buy on an exchange, then withdraw it to your address.</RText>
          {options.filter((o) => o.coins.includes("XLM")).map((o) => row(o, o.naira ? "Pay in naira" : "XLM on Stellar"))}
          <RCard>
            <Step n={1} text={`Buy at least ${buy.data?.openWithXlm ?? 3} XLM`} />
            <Step n={2} text="Withdraw · network Stellar (XLM)" />
            <Step n={3} text="Paste your address, memo empty" last />
          </RCard>
        </>
      )}

      {account ? <AddressCard address={account.publicKey} copied={copied === "address"} onCopy={() => void copy(account.publicKey, "address")} /> : null}
      <RText color={colors.muted} style={styles.center} variant="small">
        {[prices ? `1 XLM ≈ ₦${Math.round(prices.usdPerXlm * prices.ngnPerUsd).toLocaleString("en-NG")}` : null, "Wheelers fee: none"].filter(Boolean).join(" · ")}
      </RText>
      <RText color={colors.orangeText} style={styles.center} variant="small">Send only on the Stellar network. Other networks are lost.</RText>
      {coinsMode ? null : <RButton onPress={() => router.back()} title="Done" variant="ghost" />}
    </RScreen>
  );
}

function Step({ n, text, last }: { n: number; text: string; last?: boolean }) {
  return (
    <View style={[styles.step, last ? null : styles.divider]}>
      <RText color={colors.muted} variant="smallBold">{n}</RText>
      <RText style={styles.flex} variant="small">{text}</RText>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  pressed: { opacity: 0.72 },
  option: { flexDirection: "row", alignItems: "center", gap: 12 },
  crypto: { borderColor: stellarColors.crypto, backgroundColor: stellarColors.cryptoSoft },
  mark: { width: 32, height: 32, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: colors.line },
  step: { flexDirection: "row", gap: 12, paddingVertical: 9 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
});
