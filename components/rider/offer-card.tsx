import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { RAvatar } from "@/components/rider/kit";
import { CheckChips, ChecksSheet } from "@/components/rider/safety-sheets";
import { UsdcPrice } from "@/components/rider/usdc-price";
import { CHECK_WORDS } from "@/lib/rider-safety";
import { avatarCachePolicy, reputationLine } from "@/lib/driver-photo";
import { naira, rider } from "@/constants/rider-theme";
import type { RideOffer } from "@/lib/ride-offers";

const { colors, fonts } = rider;
/** Card outline on the cream page: 3:1 against white, softer than ink. */
const CARD_EDGE = "#9A9086";

/**
 * One driver's offer: who they are, what they drive, how far away they are,
 * their price, and how that price compares with the rider's own.
 */
export function OfferCard({
  offer,
  riderOfferNgn,
  featured,
  busy,
  onAccept,
  onDecline,
}: {
  offer: RideOffer;
  /** What the rider offered; the comparison line is left out without it. */
  riderOfferNgn?: number | null;
  /** The first offer on screen: an orange border and an orange Accept (the same white card otherwise). */
  featured?: boolean;
  /** An accept is on its way to the server; nothing can be pressed. */
  busy?: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const name = offer.driverName || "Driver";
  const minutes = offer.etaSeconds > 0 ? Math.max(1, Math.ceil(offer.etaSeconds / 60)) : null;
  const reputation = reputationLine(offer.driverRating, offer.driverRidesCompleted);
  const details = [
    offer.vehicleModel || null,
    minutes !== null ? `${minutes} min away` : null,
  ].filter(Boolean);
  // Only a driver who took the rider's own price is called out. No "₦800 above your offer":
  // a gap in naira makes every offer read as a loss.
  const comparison =
    typeof riderOfferNgn === "number" && Math.round(offer.counterOfferNgn) === Math.round(riderOfferNgn)
      ? "Accepted your price"
      : null;
  const price = naira(offer.counterOfferNgn);
  // Every card is the same white card with ink text; the first one is marked with orange.
  const quiet = colors.muted;
  const strong = colors.ink;
  // What was checked about this driver: ✓ chips; a tap lists each with its month.
  const checks = offer.checks ?? [];
  const [checksOpen, setChecksOpen] = useState(false);

  return (
    <View style={[styles.card, featured ? styles.cardFeatured : styles.cardPlain]}>
      <View style={styles.head}>
        <RAvatar cache={avatarCachePolicy(true)} name={name} photoKey={offer.driverPhotoKey} size={52} uri={offer.driverPhotoUrl} />
        <View style={styles.who}>
          <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[styles.name, { color: strong }]}>
            {name}
          </Text>
          {reputation ? (
            <Text maxFontSizeMultiplier={1.2} numberOfLines={1} style={[styles.details, { color: quiet }]}>
              {reputation}
            </Text>
          ) : null}
          {details.length > 0 ? (
            <Text maxFontSizeMultiplier={1.2} numberOfLines={2} style={[styles.details, { color: quiet }]}>
              {details.join(" · ")}
            </Text>
          ) : null}
        </View>
        <View style={styles.priceCol}>
          <Text
            maxFontSizeMultiplier={1.1}
            numberOfLines={1}
            style={[styles.price, { color: colors.ink }]}>
            {price}
          </Text>
          <UsdcPrice ngn={offer.counterOfferNgn} />
        </View>
      </View>

      {checks.length > 0 ? (
        <Pressable
          accessibilityHint="Shows what was checked"
          accessibilityLabel={`Checked: ${checks.map((c) => CHECK_WORDS[c.kind].chip).join(", ")}`}
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => setChecksOpen(true)}
          style={({ pressed }) => (pressed ? styles.pressed : null)}>
          <CheckChips checks={checks} />
        </Pressable>
      ) : null}
      <ChecksSheet checks={checksOpen ? checks : null} onClose={() => setChecksOpen(false)} />

      {comparison || offer.vehiclePlate ? (
        <View style={styles.meta}>
          {comparison ? (
            <Text maxFontSizeMultiplier={1.2} style={[styles.compare, { color: quiet }]}>
              {comparison}
            </Text>
          ) : (
            <View />
          )}
          {offer.vehiclePlate ? (
            <View style={[styles.plate, { borderColor: colors.ink }]}>
              <Text
                accessibilityLabel={`Plate number ${offer.vehiclePlate}`}
                maxFontSizeMultiplier={1.15}
                style={[styles.plateText, { color: strong }]}>
                {offer.vehiclePlate}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityLabel={`Decline the offer from ${name}`}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!busy }}
          disabled={busy}
          onPress={onDecline}
          style={({ pressed }) => [
            styles.button,
            styles.decline,
            { borderColor: colors.ink },
            busy ? styles.dimmed : null,
            pressed ? styles.pressed : null,
          ]}>
          <Text maxFontSizeMultiplier={1.15} style={[styles.declineText, { color: strong }]}>
            Decline
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel={`Accept ${price} from ${name}`}
          accessibilityRole="button"
          accessibilityState={{ disabled: !!busy }}
          disabled={busy}
          onPress={onAccept}
          style={({ pressed }) => [
            styles.button,
            styles.accept,
            { backgroundColor: featured ? colors.orange : colors.ink },
            busy ? styles.dimmed : null,
            pressed ? styles.pressed : null,
          ]}>
          <Text
            maxFontSizeMultiplier={1.15}
            numberOfLines={1}
            style={[styles.acceptText, { color: featured ? colors.ink : colors.cream }]}>
            Accept {price}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  priceCol: { alignItems: "flex-end", flexShrink: 0 },
  card: { padding: 14, borderRadius: rider.radius.xl, gap: 10 },
  // A border dark enough to stand off the cream page (3:1 on white); the first offer's is orange.
  cardFeatured: { backgroundColor: colors.card, borderWidth: 2, borderColor: colors.orange },
  cardPlain: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: CARD_EDGE },
  head: { flexDirection: "row", alignItems: "center", gap: 12 },
  who: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontFamily: fonts.bold, fontSize: 16 },
  details: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  price: { fontFamily: fonts.display, fontSize: 22, fontVariant: ["tabular-nums"] },
  meta: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  compare: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 13, fontVariant: ["tabular-nums"] },
  plate: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, borderWidth: 2 },
  plateText: { fontFamily: fonts.displayBold, fontSize: 13, letterSpacing: 0.5 },
  actions: { flexDirection: "row", gap: 10 },
  button: { height: 48, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  decline: { flex: 1, borderWidth: 2 },
  declineText: { fontFamily: fonts.bold, fontSize: 14 },
  accept: { flex: 2 },
  acceptText: { fontFamily: fonts.heavy, fontSize: 15, fontVariant: ["tabular-nums"] },
  dimmed: { opacity: 0.45 },
  pressed: { opacity: 0.72 },
});
