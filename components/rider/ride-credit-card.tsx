import { StyleSheet, View } from "react-native";

import { RCard, RText, rider } from "@/components/rider/kit";
import { HIDDEN_BALANCE } from "@/lib/balance-hidden";
import { money, transactionWhen } from "@/components/rider/wallet-format";
import { getReferralCreditHistory, isBackendConfigured, type ReferralCreditEvent, type WalletOverviewResponse } from "@/lib/api";
import { useCachedQuery } from "@/lib/cached-query";
import { creditEventTitle, rideCreditEnds } from "@/lib/referral-credit";

const { colors } = rider;
const HISTORY_SHOWN = 3;

/**
 * Ride credit (Timi, 14 Dec 2026), under the wallet balance: what is left, when
 * each part ends, and the last few times it was added, used or ended. Shown only
 * while there is some, or there was.
 */
export function RideCreditCard({ overview, hidden }: { overview: WalletOverviewResponse | null; hidden: boolean }) {
  const history = useCachedQuery<{ items: ReferralCreditEvent[] }>({
    // Under "wallet": fetched again whenever the wallet changes.
    key: "wallet.ride-credit-history",
    fetcher: (accessToken) => getReferralCreditHistory({ accessToken }),
    staleMs: 10 * 60_000,
    enabled: isBackendConfigured() && overview?.rideCreditNgn !== undefined,
  });
  const totalNgn = overview?.rideCreditNgn ?? 0;
  const events = (history.data?.items ?? []).filter((event) => event.kind === "RIDE_CREDIT").slice(0, HISTORY_SHOWN);
  if (totalNgn <= 0 && events.length === 0) return null;
  const ends = rideCreditEnds(overview?.rideCredits);

  return (
    <RCard style={styles.card} tone="outline">
      <View style={styles.head}>
        <RText variant="bodyBold">Ride credit</RText>
        <RText style={styles.figure} variant="bodyBold">
          {hidden ? HIDDEN_BALANCE : money(totalNgn)}
        </RText>
      </View>
      {ends && !hidden ? (
        <RText color={colors.muted} variant="small">
          {ends}
        </RText>
      ) : null}
      <RText color={colors.muted} variant="small">
        {"For wallet rides. Can't be withdrawn."}
      </RText>
      {events.length > 0 && !hidden ? (
        <View style={styles.history}>
          {events.map((event, index) => (
            <View key={`${event.event}:${event.at}:${index}`} style={styles.row}>
              <View style={styles.flex}>
                <RText numberOfLines={1} variant="small">
                  {creditEventTitle(event)}
                </RText>
                <RText color={colors.muted} variant="caption">
                  {transactionWhen(event.at)}
                </RText>
              </View>
              <RText color={event.event === "added" ? colors.green : colors.muted} style={styles.figure} variant="smallBold">
                {`${event.event === "added" ? "+" : "−"} ${money(event.amountNgn)}`}
              </RText>
            </View>
          ))}
        </View>
      ) : null}
    </RCard>
  );
}

const styles = StyleSheet.create({
  card: { gap: 6 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  figure: { fontVariant: ["tabular-nums"] },
  history: { marginTop: 6, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
});
