import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from "react-native";
import type MapView from "react-native-maps";
import type { Region } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GoogleMapView } from "@/components/GoogleMapView";
import { RButton, rider, RText } from "@/components/rider/kit";
import { nameForPoint, useAppLocation } from "@/lib/location";
import { isInLagos, OUTSIDE_LAGOS_LINE } from "@/lib/service-area";

const { colors, fonts } = rider;

/** Lagos, where the map opens with no fix and no place to start from. */
const LAGOS = { lat: 6.5244, lng: 3.3792 };
const START_DELTA = { latitudeDelta: 0.008, longitudeDelta: 0.008 };
/** The name is asked once the map has been still this long. */
const NAME_AFTER_MS = 350;

export type PinTarget = "pickup" | "stop" | "destination";
export type PinnedPlace = { label: string; lat: number; lng: number };

/**
 * Pick a place on the map (Timi, 23 Dec 2026: "a map beside From and To, so they can point to the place, like
 * inDrive and Bolt"). The pin stays in the middle; the rider moves the map under it. The spot's name shows at the
 * top once the map is still, and Confirm hands back that exact point under its name: the trip uses the point.
 */
export function MapPinPicker({
  visible,
  target,
  start,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  target: PinTarget;
  /** Where the map opens: the field's place when it has one, else where the phone is, else Lagos. */
  start: { lat: number; lng: number } | null;
  onClose: () => void;
  onConfirm: (place: PinnedPlace) => void;
}) {
  const insets = useSafeAreaInsets();
  const { currentLocation } = useAppLocation();
  const mapRef = useRef<MapView | null>(null);
  const opening = start ?? (currentLocation ? { lat: currentLocation.lat, lng: currentLocation.lng } : LAGOS);
  const [centre, setCentre] = useState(opening);
  const [moving, setMoving] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const asked = useRef(0);

  // Each opening starts where it should, with nothing named yet.
  useEffect(() => {
    if (!visible) return;
    setCentre(opening);
    setLabel(null);
    setMoving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // The name of the spot under the pin, once the map is still; only the newest answer counts.
  useEffect(() => {
    if (!visible || moving) return;
    const ask = ++asked.current;
    setNaming(true);
    const timer = setTimeout(() => {
      void nameForPoint(centre.lat, centre.lng)
        .then((name) => { if (ask === asked.current) setLabel(name); })
        .catch(() => { if (ask === asked.current) setLabel(null); })
        .finally(() => { if (ask === asked.current) setNaming(false); });
    }, NAME_AFTER_MS);
    return () => clearTimeout(timer);
  }, [visible, moving, centre.lat, centre.lng]);

  const inLagos = isInLagos(centre.lat, centre.lng);
  const ready = !moving && !naming && !!label && inLagos;
  const pickup = target === "pickup";

  const goToMe = () => {
    if (!currentLocation) return;
    mapRef.current?.animateToRegion({ latitude: currentLocation.lat, longitude: currentLocation.lng, ...START_DELTA }, 400);
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen" visible={visible}>
      <View style={styles.screen}>
        {visible ? (
          <GoogleMapView
            initialRegion={{ latitude: opening.lat, longitude: opening.lng, ...START_DELTA }}
            onRegionChange={() => { if (!moving) setMoving(true); }}
            onRegionChangeComplete={(region: Region) => {
              setCentre({ lat: region.latitude, lng: region.longitude });
              setMoving(false);
            }}
            ref={mapRef}
            showsMyLocationButton={false}
            showsUserLocation
            style={StyleSheet.absoluteFill}
            toolbarEnabled={false}
          />
        ) : null}

        {/* The pin: its tip on the middle of the map, lifted while the map moves. */}
        <View pointerEvents="none" style={styles.pinLayer}>
          <View style={[styles.pin, moving ? styles.pinLifted : null]}>
            <Ionicons color={pickup ? colors.ink : colors.orange} name="location-sharp" size={46} />
          </View>
          <View style={styles.pinShadow} />
        </View>

        <View style={[styles.top, { paddingTop: insets.top + 10 }]}>
          <Pressable
            accessibilityLabel="Close the map"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [styles.round, pressed ? styles.pressed : null]}>
            <Ionicons color={colors.ink} name="arrow-back" size={22} />
          </Pressable>
          <View accessibilityLiveRegion="polite" style={styles.placeCard}>
            <RText color={colors.muted} variant="label">
              {pickup ? "PICKUP" : target === "stop" ? "STOP" : "DESTINATION"}
            </RText>
            {moving || naming ? (
              <View style={styles.finding}>
                <ActivityIndicator color={colors.orangeText} size="small" />
                <RText color={colors.muted} variant="small">Finding the place…</RText>
              </View>
            ) : (
              <RText numberOfLines={2} style={styles.placeName} variant="bodyBold">
                {label ?? "Move the map to the place"}
              </RText>
            )}
          </View>
        </View>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + 14 }]}>
          {currentLocation ? (
            <Pressable
              accessibilityLabel="Go to where I am"
              accessibilityRole="button"
              onPress={goToMe}
              style={({ pressed }) => [styles.round, styles.locate, pressed ? styles.pressed : null]}>
              <Ionicons color={colors.ink} name="locate" size={22} />
            </Pressable>
          ) : null}
          {!inLagos && !moving ? (
            <RText color={colors.danger} style={styles.outside} variant="small">
              {OUTSIDE_LAGOS_LINE}
            </RText>
          ) : null}
          <RButton
            disabled={!ready}
            onPress={() => { if (ready && label) onConfirm({ label, lat: centre.lat, lng: centre.lng }); }}
            title={pickup ? "Confirm pickup" : target === "stop" ? "Confirm stop" : "Confirm destination"}
          />
        </View>
      </View>
    </Modal>
  );
}

const PIN_SIZE = 46;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.card },
  pressed: { opacity: 0.72 },
  pinLayer: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  // The icon's tip is its bottom edge: lifted by its own height so the tip sits on the middle.
  pin: { marginBottom: PIN_SIZE, height: PIN_SIZE, width: PIN_SIZE, alignItems: "center", justifyContent: "center" },
  pinLifted: { transform: [{ translateY: -10 }] },
  pinShadow: {
    position: "absolute",
    width: 10,
    height: 4,
    borderRadius: 5,
    backgroundColor: "rgba(13,13,13,0.35)",
  },
  top: { position: "absolute", left: 0, right: 0, top: 0, paddingHorizontal: 16, flexDirection: "row", gap: 10, alignItems: "flex-start" },
  round: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  placeCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: colors.card,
    borderWidth: 2,
    borderColor: colors.ink,
    gap: 2,
  },
  placeName: { fontFamily: fonts.bold },
  finding: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, gap: 10 },
  locate: { alignSelf: "flex-end" },
  outside: { backgroundColor: colors.card, borderRadius: 12, padding: 10, overflow: "hidden" },
});
