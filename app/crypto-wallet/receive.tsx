import { Ionicons } from "@expo/vector-icons";
import { Share, StyleSheet, View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { RBack, RButton, RCard, RScreen, RText, rider } from "@/components/rider/kit";
import { useCopy } from "@/components/stellar-bits";
import { readyWallet, useCryptoWallet } from "@/lib/crypto-wallet";

const { colors } = rider;

/** The wallet's address and QR code, to receive USDC or XLM on Stellar. */
export default function CryptoReceiveScreen() {
  const wallet = readyWallet(useCryptoWallet().data);
  const { copied, copy } = useCopy();
  const address = wallet?.address ?? "";

  return (
    <RScreen contentStyle={styles.container} scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Receive</RText>
      </View>

      {wallet ? (
        <>
          <RCard style={styles.card}>
            <View style={styles.qrBox}>
              <QRCodeStyled color={colors.ink} data={address} padding={10} pieceSize={6} />
            </View>
            <RText color={colors.muted} variant="smallBold">Your wallet address</RText>
            <RText selectable style={styles.address} variant="bodyBold">{address}</RText>
            <View style={styles.actions}>
              <RButton
                accessibilityLabel={copied === "address" ? "Address copied" : "Copy address"}
                onPress={() => void copy(address, "address")}
                size="md"
                style={styles.flex}
                title={copied === "address" ? "Copied" : "Copy"}
                variant="dark"
              />
              <RButton onPress={() => void Share.share({ message: address }).catch(() => undefined)} size="md" style={styles.flex} title="Share" variant="ghost" />
            </View>
          </RCard>
          <View style={styles.warn}>
            <Ionicons color={colors.orangeText} name="warning-outline" size={20} />
            <RText style={styles.flex} variant="small">Send on Stellar only. Some exchanges can&apos;t send to an address starting with C.</RText>
          </View>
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
  card: { alignItems: "center", gap: 10, paddingVertical: 20 },
  qrBox: { backgroundColor: colors.card, borderRadius: 16, padding: 4 },
  address: { textAlign: "center", letterSpacing: 0.4, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: 10, alignSelf: "stretch", marginTop: 4 },
  warn: { flexDirection: "row", gap: 10, alignItems: "flex-start", backgroundColor: colors.orangeSoft, borderRadius: 16, padding: 14 },
});
