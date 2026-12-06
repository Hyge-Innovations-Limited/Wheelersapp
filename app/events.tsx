import { Image } from "expo-image";
import { Href, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, View } from "react-native";

import { RBack, RButton, rider, RScreen, RText } from "@/components/rider/kit";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { sendEventTap, type EventTap } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { eventDay, eventPrice, eventWhere, hasBothKinds, ofKind, rideDestination, type AppEvent, type EventKind } from "@/lib/events";
import { useEvents } from "@/lib/use-events";

const { colors, fonts, radius } = rider;

type Show = EventKind | "all";
const SHOWS: { show: Show; label: string }[] = [
  { show: "all", label: "All" },
  { show: "party", label: "Parties" },
  { show: "conference", label: "Conferences" },
];

/**
 * Events in Lagos (Timi, 5 Dec 2026): parties and conferences, the soonest first. Wheelers sells no ticket: Get
 * ticket opens the organiser's own page, with nothing asked first; Book a ride opens the booking with the venue
 * already in the To field.
 */
export default function EventsScreen() {
  const router = useRouter();
  const { events, loading, failed, refreshing, refresh } = useEvents();
  const [show, setShow] = useState<Show>("all");
  const [pulling, setPulling] = useState(false);
  const { getAccessToken } = useAuth();
  const filter = hasBothKinds(events);
  const list = ofKind(events, filter ? show : "all");

  /** Count the tap for the organiser. The tap itself never waits for this, and a count that fails is dropped. */
  function count(event: AppEvent, tap: EventTap) {
    void getAccessTokenWithRetry(getAccessToken)
      .then((token) => (token ? sendEventTap(token, event.id, tap) : undefined))
      .catch(() => undefined);
  }

  async function pull() {
    if (pulling) return;
    setPulling(true);
    try {
      await refresh();
    } finally {
      setPulling(false);
    }
  }

  return (
    <RScreen
      bounces
      contentStyle={styles.screen}
      refreshControl={<RefreshControl colors={[colors.orange]} onRefresh={() => void pull()} refreshing={pulling} tintColor={colors.orange} />}
      scroll>
      <StatusBar style="dark" />
      <RBack />
      <RText accessibilityRole="header" variant="display">
        Events
      </RText>

      {filter ? (
        <View style={styles.chips}>
          {SHOWS.map((item) => {
            const on = show === item.show;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                key={item.show}
                onPress={() => setShow(item.show)}
                style={({ pressed }) => [styles.chip, on ? styles.chipOn : null, pressed ? styles.pressed : null]}>
                <RText color={on ? colors.cream : colors.ink} style={styles.chipText}>
                  {item.label}
                </RText>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {list.length > 0 ? (
        list.map((event) => (
          <EventCard
            event={event}
            key={event.id}
            onRide={() => {
              count(event, "book_ride");
              router.push({ pathname: "/destination-search", params: { destination: rideDestination(event) } } as Href);
            }}
            onTicket={() => {
              count(event, "get_ticket");
              void WebBrowser.openBrowserAsync(event.ticketUrl).catch(() => undefined);
            }}
          />
        ))
      ) : loading || (failed && refreshing) ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.orange} />
        </View>
      ) : failed ? (
        <View style={styles.center}>
          <RText color={colors.muted}>This didn&apos;t load</RText>
          <RButton onPress={() => void refresh()} size="md" style={styles.retry} title="Try again" variant="ghost" />
        </View>
      ) : (
        <View style={styles.center}>
          <RText color={colors.muted}>No events right now.</RText>
        </View>
      )}
    </RScreen>
  );
}

function EventCard({ event, onRide, onTicket }: { event: AppEvent; onRide: () => void; onTicket: () => void }) {
  const [posterFailed, setPosterFailed] = useState(false);
  const day = eventDay(event.date);
  const price = event.price ? eventPrice(event.price) : null;
  return (
    <View style={styles.card}>
      <View style={styles.top}>
        <View style={styles.poster}>
          {event.image && !posterFailed ? (
            <Image
              accessibilityLabel={`Poster for ${event.name}`}
              contentFit="cover"
              onError={() => setPosterFailed(true)}
              recyclingKey={event.id}
              source={{ uri: event.image }}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <RText color={colors.cream} numberOfLines={4} style={styles.posterName}>
              {event.name}
            </RText>
          )}
          <View accessibilityLabel={`${day.weekday} ${day.day} ${day.month}`} accessible style={styles.day}>
            <RText color={colors.orangeText} style={styles.daySmall}>
              {day.weekday}
            </RText>
            <RText style={styles.dayFigure}>{day.day}</RText>
            <RText style={styles.daySmall}>{day.month}</RText>
          </View>
        </View>
        <View style={styles.facts}>
          {event.kind === "conference" ? (
            <View style={styles.tag}>
              <RText color={colors.orangeText} style={styles.tagText}>
                CONFERENCE
              </RText>
            </View>
          ) : null}
          <RText accessibilityRole="header" style={styles.name}>
            {event.name}
          </RText>
          {event.act ? (
            <RText color={colors.orangeText} variant="smallBold">
              {event.act}
            </RText>
          ) : null}
          <RText color={colors.muted} variant="small">
            {eventWhere(event)}
          </RText>
          {event.soldOut ? (
            <RText color={colors.muted} style={styles.price}>
              Sold out
            </RText>
          ) : price ? (
            <View style={styles.priceRow}>
              {price.lead ? (
                <RText color={colors.muted} style={styles.priceLead}>
                  {price.lead.toUpperCase()}
                </RText>
              ) : null}
              <RText style={styles.priceFigure}>{price.amount}</RText>
            </View>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        <RButton accessibilityLabel={`Get ticket for ${event.name}`} onPress={onTicket} size="md" style={styles.action} title="Get ticket" variant="dark" />
        <RButton accessibilityLabel={`Book a ride to ${event.venue}`} onPress={onRide} size="md" style={styles.action} title="Book a ride" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: 12, gap: 14 },
  pressed: { opacity: 0.72 },
  center: { alignItems: "center", gap: 12, paddingTop: 80 },
  retry: { alignSelf: "center", minWidth: 160 },

  chips: { flexDirection: "row", gap: 8 },
  chip: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 19 },

  card: { gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  top: { flexDirection: "row", gap: 12 },
  poster: {
    width: 104,
    minHeight: 136,
    borderRadius: radius.sm,
    backgroundColor: colors.ink,
    overflow: "hidden",
    justifyContent: "flex-end",
    padding: 8,
  },
  posterName: { fontFamily: fonts.display, fontSize: 13, lineHeight: 15, letterSpacing: -0.2 },
  day: {
    position: "absolute",
    left: 8,
    top: 8,
    minWidth: 38,
    alignItems: "center",
    paddingHorizontal: 6,
    paddingTop: 4,
    paddingBottom: 5,
    borderRadius: 10,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.line,
  },
  daySmall: { fontFamily: fonts.heavy, fontSize: 10, lineHeight: 12, letterSpacing: 0.8 },
  dayFigure: { fontFamily: fonts.display, fontSize: 19, lineHeight: 21 },

  facts: { flex: 1, minWidth: 0, gap: 3 },
  tag: { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.orangeSoft },
  tagText: { fontFamily: fonts.heavy, fontSize: 11, lineHeight: 14, letterSpacing: 0.7 },
  name: { fontFamily: fonts.displayBold, fontSize: 17, lineHeight: 20, letterSpacing: -0.2 },
  priceRow: { flexDirection: "row", alignItems: "baseline", gap: 6, marginTop: "auto", paddingTop: 8 },
  priceLead: { fontFamily: fonts.heavy, fontSize: 11, lineHeight: 14, letterSpacing: 0.9 },
  priceFigure: { fontFamily: fonts.display, fontSize: 21, lineHeight: 24, letterSpacing: -0.4, fontVariant: ["tabular-nums"] },
  price: { fontFamily: fonts.display, fontSize: 21, lineHeight: 24, letterSpacing: -0.4, marginTop: "auto", paddingTop: 8 },

  actions: { flexDirection: "row", gap: 10 },
  action: { flex: 1, paddingHorizontal: 8 },
});
