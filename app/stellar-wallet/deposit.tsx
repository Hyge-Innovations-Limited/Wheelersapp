import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { RBack, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { AddressCard, useStellarWallet } from "@/components/stellar-wallet-bits";
import type { StellarCoin } from "@/lib/api";

const { colors } = rider;

/** Deposit: the person's own address (no memo), the same for every coin; free. */
export default function StellarDepositScreen() {
  const wallet = useStellarWallet();
  const { copied, copy } = useCopy();
  const [coin, setCoin] = useState<StellarCoin>("USDC");
  const account = wallet.data?.account ?? null;

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Deposit</RText>
      </View>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {(["USDC", "NGNC", "XLM"] as const).map((c) => (
          <Pressable accessibilityRole="tab" accessibilityState={{ selected: c === coin }} key={c} onPress={() => setCoin(c)} style={[styles.tab, c === coin ? styles.tabOn : null]}>
            <RText color={c === coin ? colors.ink : colors.muted} variant="smallBold">{c}</RText>
          </Pressable>
        ))}
      </View>
      {account ? (
        <>
          <View style={styles.qrBox}>
            <QRCodeStyled color={colors.ink} data={account.publicKey} padding={10} pieceSize={5} />
          </View>
          <AddressCard address={account.publicKey} copied={copied === "address"} onCopy={() => void copy(account.publicKey, "address")} />
          <RCard>
            <View style={[styles.line, styles.divider]}>
              <RText color={colors.muted} variant="small">Fee</RText>
              <RText variant="smallBold">Free</RText>
            </View>
            <View style={styles.line}>
              <RText color={colors.muted} variant="small">Arrives in</RText>
              <RText variant="smallBold">about 10 s</RText>
            </View>
          </RCard>
          <RText color={colors.orangeText} variant="small">
            {`Send only ${coin} on the Stellar network. Other coins or networks are lost.`}
          </RText>
        </>
      ) : null}
    </RScreen>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  tabs: { flexDirection: "row", backgroundColor: colors.line, borderRadius: 12, padding: 3 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 10 },
  tabOn: { backgroundColor: colors.card },
  qrBox: { alignSelf: "center", backgroundColor: colors.card, borderRadius: 16, padding: 6, borderWidth: 1, borderColor: colors.line },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10 },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
});
