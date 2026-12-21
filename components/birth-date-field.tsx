import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RButton, RText, rider } from "@/components/rider/kit";
import { birthYears, daysIn, dobOf, dobWords, fitDay, MONTH_NAMES, partsOf, type BirthParts } from "@/lib/birth-date";

const { colors } = rider;
const ROW = 44;
const SHOWN = 5;

/**
 * Date of birth as a picker (Timi, 21 Dec 2026): tap the field, choose day, month and year, Done. Plain
 * React Native, no native date picker, so an update over the air is safe on every build. The value is
 * DD/MM/YYYY, as the typed field gave.
 */
export function BirthDateField({ value, onChange, error, label = "Date of birth" }: { value: string; onChange: (dob: string) => void; error?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const words = dobWords(value);
  return (
    <View style={styles.field}>
      <RText variant="smallBold">{label}</RText>
      <Pressable
        accessibilityLabel={`${label}, ${words || "not chosen"}`}
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={[styles.select, error ? styles.selectError : null]}>
        <RText color={words ? colors.ink : colors.muted} style={styles.flex}>{words || "Choose date"}</RText>
        <Ionicons color={colors.muted} name="calendar-outline" size={20} />
      </Pressable>
      {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
      {open ? <BirthDateSheet onClose={() => setOpen(false)} onDone={(dob) => { onChange(dob); setOpen(false); }} value={value} /> : null}
    </View>
  );
}

function BirthDateSheet({ value, onDone, onClose }: { value: string; onDone: (dob: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const [parts, setParts] = useState<BirthParts>(() => partsOf(value));
  const years = birthYears();
  const days = Array.from({ length: parts.month ? daysIn(parts.month, parts.year) : 31 }, (_, i) => i + 1);
  const months = MONTH_NAMES.map((_, i) => i + 1);
  const pick = (change: Partial<BirthParts>) => setParts((p) => fitDay({ ...p, ...change }));
  const chosen = dobOf(parts);
  // With no year yet, open the years around 30 years ago rather than at the youngest.
  const yearStart = parts.year ?? years[Math.min(years.length - 1, 12)]!;

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={() => undefined} style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <RText accessibilityRole="header" variant="heading">Date of birth</RText>
          <View style={styles.columns}>
            <Column items={days} label={(d) => String(d)} name="Day" onPick={(day) => pick({ day })} selected={parts.day} start={parts.day ?? 1} />
            <Column flex={1.3} items={months} label={(m) => MONTH_NAMES[m - 1]!} name="Month" onPick={(month) => pick({ month })} selected={parts.month} start={parts.month ?? 1} />
            <Column flex={1.3} items={years} label={(y) => String(y)} name="Year" onPick={(year) => pick({ year })} selected={parts.year} start={yearStart} />
          </View>
          <RButton disabled={!chosen} onPress={() => onDone(chosen)} title={chosen ? `Done · ${dobWords(chosen)}` : "Done"} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Column({ name, items, label, selected, start, onPick, flex = 1 }: { name: string; items: number[]; label: (n: number) => string; selected: number | null; start: number; onPick: (n: number) => void; flex?: number }) {
  const at = Math.max(0, items.indexOf(start));
  return (
    <View style={[styles.column, { flex }]}>
      <RText color={colors.muted} style={styles.columnHead} variant="smallBold">{name}</RText>
      <FlatList
        data={items}
        getItemLayout={(_, index) => ({ length: ROW, offset: ROW * index, index })}
        initialScrollIndex={Math.max(0, Math.min(at - 2, items.length - SHOWN))}
        keyExtractor={(n) => String(n)}
        renderItem={({ item }) => {
          const on = item === selected;
          return (
            <Pressable
              accessibilityLabel={`${name} ${label(item)}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onPick(item)}
              style={[styles.row, on ? styles.rowOn : null]}>
              <RText color={on ? colors.orange : colors.ink} variant={on ? "bodyBold" : "body"}>{label(item)}</RText>
            </Pressable>
          );
        }}
        showsVerticalScrollIndicator={false}
        style={styles.list}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  flex: { flex: 1, minWidth: 0 },
  select: { minHeight: 52, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.card, paddingHorizontal: 14, flexDirection: "row", alignItems: "center" },
  selectError: { borderColor: colors.danger },
  backdrop: { flex: 1, backgroundColor: "rgba(13,13,13,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, gap: 12 },
  columns: { flexDirection: "row", gap: 8 },
  column: { minWidth: 0, gap: 4 },
  columnHead: { textAlign: "center" },
  list: { height: ROW * SHOWN, borderRadius: 14, backgroundColor: colors.card },
  row: { height: ROW, alignItems: "center", justifyContent: "center", borderRadius: 10, marginHorizontal: 4 },
  rowOn: { backgroundColor: colors.orangeSoft },
});
