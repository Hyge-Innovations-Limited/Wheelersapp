import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { rider, RText } from "@/components/rider/kit";
import { eventsLine, posters, type AppEvent } from "@/lib/events";

const { colors, fonts, radius } = rider;

/** On Ride home, under the saved places: the way in to Events. The screen leaves it out when there is no event. */
export function EventsCard({ events, onPress }: { events: AppEvent[]; onPress: () => void }) {
  const [failed, setFailed] = useState<string[]>([]);
  const thumbs = posters(events.filter((event) => !failed.includes(event.id)));
  return (
    <Pressable
      accessibilityLabel="Events in Lagos"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed ? styles.pressed : null]}>
      <View style={styles.words}>
        <RText style={styles.title}>Events</RText>
        <RText color={colors.muted} numberOfLines={1} variant="small">
          {eventsLine(events, Date.now())}
        </RText>
      </View>
      {thumbs.length > 0 ? (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.thumbs}>
          {thumbs.map((thumb, index) => (
            <Image
              contentFit="cover"
              key={thumb.id}
              onError={() => setFailed((ids) => (ids.includes(thumb.id) ? ids : [...ids, thumb.id]))}
              recyclingKey={thumb.id}
              source={{ uri: thumb.image }}
              style={[styles.thumb, index > 0 ? styles.thumbOver : null]}
            />
          ))}
        </View>
      ) : null}
      <Ionicons color={colors.ink} name="chevron-forward" size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 76,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pressed: { opacity: 0.72 },
  words: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontFamily: fonts.display, fontSize: 19, lineHeight: 23, letterSpacing: -0.2 },
  thumbs: { flexDirection: "row" },
  thumb: { width: 40, height: 52, borderRadius: 9, borderWidth: 2, borderColor: colors.card, backgroundColor: colors.tint },
  thumbOver: { marginLeft: -12 },
});
