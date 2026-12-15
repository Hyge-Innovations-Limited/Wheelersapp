import { useLocalSearchParams } from "expo-router";
import { RefreshControl, StyleSheet, View } from "react-native";

import { RBack, RPill, RScreen, RText, rider } from "@/components/rider/kit";
import { StellarWalletBody } from "@/components/stellar-wallet-body";
import { useStellarWallet } from "@/components/stellar-wallet-bits";

const { colors } = rider;

/** The Stellar wallet on its own screen (the driver's, from the Wallet tab). */
export default function StellarWalletScreen() {
  const { side } = useLocalSearchParams<{ side?: string }>();
  const wallet = useStellarWallet();
  return (
    <RScreen
      contentStyle={styles.container}
      refreshControl={<RefreshControl colors={[colors.orange]} onRefresh={() => void wallet.refresh()} refreshing={wallet.refreshing} tintColor={colors.orange} />}
      scroll>
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" style={styles.flex} variant="title">Stellar</RText>
        <RPill label="Mainnet" tone="green" />
      </View>
      <StellarWalletBody driver={side === "driver"} />
    </RScreen>
  );
}


const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
});
