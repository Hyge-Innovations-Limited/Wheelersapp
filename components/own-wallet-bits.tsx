import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RText, rider } from "@/components/rider/kit";
import { nairaText, shortAddress } from "@/components/stellar-wallet-bits";
import type { OwnChain, OwnCoin, OwnSend } from "@/lib/api";
import { CHAIN_NAME, coinText, DECIMALS } from "@/lib/own-wallet/amounts";
import type { Asset, NetworkFilter } from "@/lib/own-wallet/assets";
import { useAuth } from "@/lib/auth";
import { hasWords, isBackedUp } from "@/lib/own-wallet/vault";
import { signedIn } from "@/lib/own-wallet/wallet";

/** The own-key wallet's coin and chain marks, and what this phone holds. */

const LOOK: Record<OwnCoin, { mark: string; bg: string }> = {
  USDC: { mark: "$", bg: "#2775CA" },
  XLM: { mark: "✦", bg: "#111111" },
  SOL: { mark: "◎", bg: "#7B3FE4" },
  ETH: { mark: "Ξ", bg: "#627EEA" },
};
const CHAIN_LOOK: Record<OwnChain, { mark: string; bg: string }> = {
  stellar: { mark: "✦", bg: "#111111" },
  solana: { mark: "◎", bg: "#7B3FE4" },
  base: { mark: "B", bg: "#0052FF" },
};

export function OwnCoinDot({ coin, chain, size = 30 }: { coin: OwnCoin; chain?: OwnChain; size?: number }) {
  const look = LOOK[coin];
  const badge = chain && coin === "USDC" ? CHAIN_LOOK[chain] : null;
  return (
    <View style={{ width: size, height: size }}>
      <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: look.bg }]}>
        <Text maxFontSizeMultiplier={1} style={[styles.mark, { fontSize: Math.round(size * 0.42) }]}>{look.mark}</Text>
      </View>
      {badge ? (
        <View style={[styles.badge, { backgroundColor: badge.bg, width: size * 0.46, height: size * 0.46, borderRadius: size * 0.23 }]}>
          <Text maxFontSizeMultiplier={1} style={[styles.mark, { fontSize: Math.round(size * 0.24) }]}>{badge.mark}</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ChainDot({ chain, size = 22 }: { chain: OwnChain; size?: number }) {
  const look = CHAIN_LOOK[chain];
  return (
    <View style={[styles.dot, { width: size, height: size, borderRadius: size / 2, backgroundColor: look.bg }]}>
      <Text maxFontSizeMultiplier={1} style={[styles.mark, { fontSize: Math.round(size * 0.5) }]}>{look.mark}</Text>
    </View>
  );
}

/** Whether this phone holds the wallet's words, and whether they were written down (checked by typing 3 back). */
export function usePhoneWords() {
  const { getAccessToken } = useAuth();
  const [state, setState] = useState<{ userId: string; words: boolean; backedUp: boolean } | null>(null);
  const load = useCallback(async () => {
    try {
      const { userId } = await signedIn(getAccessToken);
      const [words, backedUp] = await Promise.all([hasWords(userId), isBackedUp(userId)]);
      setState({ userId, words, backedUp });
    } catch {
      setState(null);
    }
  }, [getAccessToken]);
  useEffect(() => {
    void load();
  }, [load]);
  return { phone: state, reloadPhone: load };
}

/** The 12 (or 24) words, numbered, two columns. Selectable is off: copying them to the clipboard is how they leak. */
export function WordsGrid({ words }: { words: string }) {
  const list = words.split(" ");
  return (
    <View style={styles.grid}>
      {list.map((w, i) => (
        <View key={`${i}-${w}`} style={styles.word}>
          <RText color={rider.colors.muted} style={styles.num} variant="small">{`${i + 1}`}</RText>
          <RText selectable={false} variant="bodyBold">{w}</RText>
        </View>
      ))}
    </View>
  );
}

/* ── MetaMask-style pieces (Timi, 19 Dec 2026) ─────────────────────────── */

const { colors, fonts } = rider;

/** A round action under the balance: Send, Receive, Swap. */
export function ActionCircle({ icon, label, onPress, disabled, onInk }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; onInk?: boolean }) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [styles.action, disabled ? styles.dimmed : null, pressed ? styles.pressed : null]}>
      <View style={styles.actionDot}>
        <Ionicons color={colors.ink} name={icon} size={22} />
      </View>
      <Text maxFontSizeMultiplier={1.2} style={[styles.actionLabel, onInk ? { color: colors.cream } : null]}>{label}</Text>
    </Pressable>
  );
}

/** One coin in the list: its mark, name, how much, and its naira. */
export function TokenRow({ asset, filter, onPress, last }: { asset: Asset; filter: NetworkFilter; onPress: () => void; last?: boolean }) {
  const onlyChain = filter !== "all" ? filter : asset.holdings.length === 1 ? asset.holdings[0].chain : undefined;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.tokenRow, last ? null : styles.divider, pressed ? styles.pressed : null]}>
      {asset.coin === "USDC" && !onlyChain ? <UsdcStack /> : <OwnCoinDot chain={asset.coin === "USDC" ? onlyChain : undefined} coin={asset.coin} size={40} />}
      <View style={styles.grow}>
        <RText numberOfLines={1} variant="bodyBold">{asset.name}</RText>
        <RText color={colors.muted} numberOfLines={1} variant="small">{`${asset.amount ?? "—"} ${asset.coin}`}</RText>
      </View>
      <RText style={styles.mono} variant="bodyBold">{nairaText(asset.ngn)}</RText>
    </Pressable>
  );
}

/** USDC across networks: its mark with the networks it sits on, small, behind. */
export function UsdcStack({ size = 40 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size }}>
      <OwnCoinDot coin="USDC" size={size} />
      <View style={[styles.stack, { right: -4, bottom: -4 }]}>
        {(["base", "solana", "stellar"] as OwnChain[]).map((c, i) => (
          <View key={c} style={{ marginLeft: i ? -6 : 0 }}>
            <ChainDot chain={c} size={14} />
          </View>
        ))}
      </View>
    </View>
  );
}

/** A send, a swap or a USDC switch-on in the activity list. Opens the network's explorer. */
export function MoveRow({ move, last }: { move: OwnSend; last?: boolean }) {
  const when = new Date(move.at).toLocaleDateString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const status = move.status === "SUBMITTED" ? "On its way" : move.status === "FAILED" ? "Did not go through" : null;
  const decimals = DECIMALS[move.chain]?.[move.coin] ?? 6;
  const swap = move.kind === "swap";
  const usdcOn = move.kind === "enable-usdc";
  const title = usdcOn ? "USDC switched on" : swap ? `Swapped ${move.coin} for ${move.toCoin ?? ""}` : `Sent ${move.coin} to ${shortAddress(move.to)}`;
  const toDecimals = move.toCoin ? (DECIMALS[move.chain]?.[move.toCoin] ?? 6) : 6;
  return (
    <Pressable
      accessibilityRole={move.link ? "link" : undefined}
      disabled={!move.link}
      onPress={() => move.link && void Linking.openURL(move.link)}
      style={({ pressed }) => [styles.moveRow, last ? null : styles.divider, pressed ? styles.pressed : null]}>
      <View style={styles.moveIcon}>
        <Ionicons color={colors.ink} name={usdcOn ? "toggle-outline" : swap ? "swap-horizontal" : "arrow-up"} size={17} />
      </View>
      <View style={styles.grow}>
        <RText numberOfLines={1} variant="bodyBold">{title}</RText>
        <RText color={move.status === "FAILED" ? colors.danger : colors.muted} numberOfLines={1} variant="small">{status ?? `${when} · ${CHAIN_NAME[move.chain]}`}</RText>
      </View>
      {usdcOn ? null : (
        <View style={styles.right}>
          <RText style={styles.mono} variant="smallBold">{`−${coinText(move.units, decimals)} ${move.coin}`}</RText>
          {swap && move.toUnits && move.toCoin ? (
            <RText color={colors.green} style={styles.mono} variant="small">{`+${coinText(move.toUnits, toDecimals)} ${move.toCoin}`}</RText>
          ) : null}
        </View>
      )}
    </Pressable>
  );
}

const FILTERS: { value: NetworkFilter; label: string }[] = [
  { value: "all", label: "All networks" },
  { value: "base", label: "Base" },
  { value: "solana", label: "Solana" },
  { value: "stellar", label: "Stellar" },
];
export const filterLabel = (f: NetworkFilter) => FILTERS.find((x) => x.value === f)!.label;

/** The network pill: "All networks ▾". Opens a sheet to pick one. */
export function NetworkPill({ value, onChange, onInk }: { value: NetworkFilter; onChange: (f: NetworkFilter) => void; onInk?: boolean }) {
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  return (
    <>
      <Pressable accessibilityLabel={`Network: ${filterLabel(value)}`} accessibilityRole="button" onPress={() => setOpen(true)} style={[styles.pill, onInk ? styles.pillOnInk : null]}>
        {value === "all" ? <Ionicons color={onInk ? colors.cream : colors.ink} name="globe-outline" size={15} /> : <ChainDot chain={value} size={16} />}
        <Text maxFontSizeMultiplier={1.2} style={[styles.pillText, onInk ? { color: colors.cream } : null]}>{filterLabel(value)}</Text>
        <Ionicons color={onInk ? colors.cream : colors.ink} name="chevron-down" size={14} />
      </Pressable>
      <Modal animationType="slide" onRequestClose={() => setOpen(false)} transparent visible={open}>
        <Pressable accessibilityLabel="Close" onPress={() => setOpen(false)} style={styles.backdrop}>
          <Pressable onPress={() => undefined} style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
            <RText accessibilityRole="header" variant="heading">Networks</RText>
            {FILTERS.map((f, i) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: f.value === value }}
                key={f.value}
                onPress={() => {
                  onChange(f.value);
                  setOpen(false);
                }}
                style={({ pressed }) => [styles.sheetRow, i === FILTERS.length - 1 ? null : styles.divider, pressed ? styles.pressed : null]}>
                {f.value === "all" ? (
                  <View style={styles.allDot}><Ionicons color={colors.ink} name="globe-outline" size={18} /></View>
                ) : <ChainDot chain={f.value} size={30} />}
                <RText style={styles.grow} variant="bodyBold">{f.label}</RText>
                {f.value === value ? <Ionicons color={colors.orange} name="checkmark-circle" size={22} /> : null}
              </Pressable>
            ))}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** A sheet listing choices (a coin on a network) to pick from. */
export function PickSheet<T>({
  title,
  open,
  onClose,
  items,
  onPick,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  items: { key: string; value: T; coin: OwnCoin; chain?: OwnChain; label: string; sub?: string; right?: string; disabled?: boolean }[];
  onPick: (value: T) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={open}>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={() => undefined} style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <RText accessibilityRole="header" variant="heading">{title}</RText>
          {items.map((it, i) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: Boolean(it.disabled) }}
              disabled={it.disabled}
              key={it.key}
              onPress={() => {
                onPick(it.value);
                onClose();
              }}
              style={({ pressed }) => [styles.sheetRow, i === items.length - 1 ? null : styles.divider, it.disabled ? styles.dimmed : null, pressed ? styles.pressed : null]}>
              <OwnCoinDot chain={it.chain} coin={it.coin} size={34} />
              <View style={styles.grow}>
                <RText variant="bodyBold">{it.label}</RText>
                {it.sub ? <RText color={colors.muted} variant="small">{it.sub}</RText> : null}
              </View>
              {it.right ? <RText style={styles.mono} variant="smallBold">{it.right}</RText> : null}
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.72 },
  dimmed: { opacity: 0.4 },
  grow: { flex: 1, minWidth: 0 },
  right: { alignItems: "flex-end", flexShrink: 0 },
  mono: { fontVariant: ["tabular-nums"] },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.line },
  action: { alignItems: "center", gap: 6, minWidth: 64 },
  actionDot: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.orange, alignItems: "center", justifyContent: "center" },
  actionLabel: { fontFamily: fonts.bold, fontSize: 13, color: colors.ink },
  tokenRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingVertical: 10 },
  stack: { position: "absolute", flexDirection: "row", padding: 1.5, borderRadius: 10, backgroundColor: colors.card },
  moveRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingVertical: 9 },
  moveIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: colors.tint },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, height: 34, borderRadius: 17, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignSelf: "flex-start" },
  pillOnInk: { backgroundColor: "transparent", borderColor: colors.inkLine },
  pillText: { fontFamily: fonts.bold, fontSize: 13, color: colors.ink },
  backdrop: { flex: 1, backgroundColor: "rgba(13,13,13,0.5)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: rider.radius.sheet, borderTopRightRadius: rider.radius.sheet, paddingHorizontal: rider.gutter, paddingTop: 20, gap: 4 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingVertical: 8 },
  allDot: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.tint, alignItems: "center", justifyContent: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  word: { flexDirection: "row", alignItems: "center", gap: 8, width: "48%", paddingVertical: 10, paddingHorizontal: 12, borderRadius: 12, backgroundColor: rider.colors.tint },
  num: { width: 20, fontVariant: ["tabular-nums"] },
  dot: { alignItems: "center", justifyContent: "center", flexShrink: 0 },
  mark: { color: "#FFFFFF", fontFamily: rider.fonts.bold },
  badge: { position: "absolute", right: -3, bottom: -3, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: rider.colors.card },
});
