import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, View } from 'react-native';

import { AppButton } from '@/components/app-button';
import { AppInput } from '@/components/app-input';
import { AppScreen } from '@/components/app-screen';
import { AppText, OnLight } from '@/components/app-text';
import { FlowHeader } from '@/components/flow-header';
import { getAccessTokenWithRetry } from '@/lib/access-token';
import {
  getVehicleChange, sendVehicleChange, uploadVehicleChangePaper, uploadVehicleChangePhoto,
  type DriverCar, type VehicleChangeResponse,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { CAR_PHOTO_ORDER, CAR_PHOTO_SLOTS } from '@/lib/car-photos';
import { dayToIso, isPast, isoToWords, issuedDateError, maskDay } from '@/lib/day-input';
import { MAX_PAPER_BYTES, papersError } from '@/lib/driver-papers';
import { theme } from '@/theme';

type Need = VehicleChangeResponse['needs'][number];
type Paper = Need['papers'][number];
type PaperPick = { type: string; uri: string; kind: 'image' | 'pdf'; expires: string; issued: string; number: string };

const DONE_GREEN = '#0B7A55';
const carWords = (c: DriverCar | null) => (c ? [c.vehicleMake, c.vehicleModel, c.vehicleYear, c.vehiclePlate].filter(Boolean).join(' ') : '');

/** A paper's dates as typed, checked as the server will; the first thing wrong, or null. */
function paperProblem(paper: Paper, pick: PaperPick): string | null {
  const expiresIso = paper.expires ? dayToIso(pick.expires) : null;
  if (paper.expires && !expiresIso) return `Enter the expiry date of the ${paper.label.toLowerCase()}.`;
  if (expiresIso && isPast(expiresIso)) return `That ${paper.label.toLowerCase()} has expired.`;
  if (paper.maxAgeMonths) {
    const issuedIso = dayToIso(pick.issued);
    if (!issuedIso) return `Enter the date the ${paper.label.toLowerCase()} was issued.`;
    const wrong = issuedDateError(pick.issued, issuedIso, paper.maxAgeMonths, expiresIso);
    if (wrong) return wrong;
  }
  return null;
}

/**
 * Change car (Timi, 21 Dec 2026): an approved driver with a new car sends its
 * details, camera photos (front, back, the open boot, a side if they like) and
 * its papers. We check them; the car on file stays until we approve. Sent back:
 * the reason shows here and it can be sent again.
 */
export default function ChangeCarScreen() {
  const { getAccessToken } = useAuth();
  const [view, setView] = useState<VehicleChangeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [plate, setPlate] = useState('');
  const [year, setYear] = useState('');
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [papers, setPapers] = useState<Record<string, PaperPick>>({});
  const [sending, setSending] = useState(false);

  const tokenOf = useCallback(async () => {
    const token = await getAccessTokenWithRetry(getAccessToken);
    if (!token) throw new Error('Please sign in again.');
    return token;
  }, [getAccessToken]);

  const load = useCallback(async () => {
    try {
      const next = await getVehicleChange({ accessToken: await tokenOf() });
      setView(next);
      setLoadError(null);
      // Sent back: start from what was sent, so only the fix is typed again.
      if (next.change?.status === 'REJECTED') {
        setMake((v) => v || next.change!.vehicleMake);
        setModel((v) => v || next.change!.vehicleModel);
        setPlate((v) => v || next.change!.vehiclePlate);
        setYear((v) => v || String(next.change!.vehicleYear));
      }
    } catch (e) {
      setLoadError(papersError(e, 'Could not load your car. Pull back and try again.'));
    }
  }, [tokenOf]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function snap(place: string) {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera access needed', 'Please allow camera access to take the car photos.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.5, allowsEditing: false });
    if (!result.canceled && result.assets[0]) setPhotos((all) => ({ ...all, [place]: result.assets[0]!.uri }));
  }

  function keepFile(need: Need, type: string, uri: string, kind: 'image' | 'pdf') {
    let size = 0;
    try { size = new File(uri).size ?? 0; } catch { size = 0; }
    if (size > MAX_PAPER_BYTES) {
      Alert.alert('That file is too big', 'Send one under 10 MB.');
      return;
    }
    setPapers((all) => ({ ...all, [need.key]: { type, uri, kind, expires: all[need.key]?.expires ?? '', issued: all[need.key]?.issued ?? '', number: all[need.key]?.number ?? '' } }));
  }

  function addPaper(need: Need, paper: Paper) {
    Alert.alert(paper.label, undefined, [
      { text: 'Take photo', onPress: () => void (async () => {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) { Alert.alert('Camera is off', 'Allow the camera, or choose from your gallery.'); return; }
        const r = await ImagePicker.launchCameraAsync({ quality: 0.7 });
        if (!r.canceled && r.assets[0]) keepFile(need, paper.type, r.assets[0].uri, 'image');
      })() },
      { text: 'From gallery', onPress: () => void (async () => {
        const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
        if (!r.canceled && r.assets[0]) keepFile(need, paper.type, r.assets[0].uri, 'image');
      })() },
      { text: 'PDF', onPress: () => void (async () => {
        const r = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
        if (!r.canceled && r.assets[0]) keepFile(need, paper.type, r.assets[0].uri, 'pdf');
      })() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  const setPick = (key: string, patch: Partial<PaperPick>) => setPapers((all) => (all[key] ? { ...all, [key]: { ...all[key]!, ...patch } } : all));
  const paperOf = (need: Need, pick: PaperPick | undefined) => (pick ? need.papers.find((p) => p.type === pick.type) ?? null : null);

  const photosReady = CAR_PHOTO_SLOTS.every((slot) => slot.optional || Boolean(photos[slot.key]));
  const papersReady = (view?.needs ?? []).every((need) => {
    const pick = papers[need.key];
    const paper = paperOf(need, pick);
    if (!pick || !paper) return !need.required;
    return paperProblem(paper, pick) === null;
  });
  const carReady = make.trim().length >= 2 && model.trim().length >= 1 && plate.trim().length >= 5 && /^\d{4}$/.test(year);
  const ready = carReady && photosReady && papersReady;

  async function send() {
    if (!view || !ready || sending) return;
    setSending(true);
    try {
      const accessToken = await tokenOf();
      // One file per request, so a phone with little memory never builds one huge request.
      const sentPhotos: Array<{ place: string; photo: string }> = [];
      for (const index of CAR_PHOTO_ORDER) {
        const place = CAR_PHOTO_SLOTS[index]!.key;
        const uri = photos[place];
        if (!uri) continue;
        const { photo } = await uploadVehicleChangePhoto({ accessToken, place, image: await new File(uri).base64() });
        sentPhotos.push({ place, photo });
      }
      const sentPapers: Array<{ type: string; paper: string; expiresOn?: string; issuedOn?: string; number?: string }> = [];
      for (const need of view.needs) {
        const pick = papers[need.key];
        const paper = paperOf(need, pick);
        if (!pick || !paper) continue;
        const { paper: id } = await uploadVehicleChangePaper({ accessToken, type: pick.type, file: await new File(pick.uri).base64() });
        const expiresOn = paper.expires ? dayToIso(pick.expires) : null;
        const issuedOn = paper.maxAgeMonths ? dayToIso(pick.issued) : null;
        sentPapers.push({
          type: pick.type, paper: id,
          ...(expiresOn ? { expiresOn } : {}),
          ...(issuedOn ? { issuedOn } : {}),
          ...(paper.numbered && pick.number.trim() ? { number: pick.number.trim() } : {}),
        });
      }
      await sendVehicleChange({
        accessToken,
        vehicleMake: make.trim(), vehicleModel: model.trim(), vehiclePlate: plate.trim().toUpperCase(), vehicleYear: Number(year),
        photos: sentPhotos, papers: sentPapers,
      });
      setPhotos({});
      setPapers({});
      await load();
    } catch (e) {
      Alert.alert('Not sent', papersError(e, 'Your new car was not sent. Please try again.'));
      void load();
    } finally {
      setSending(false);
    }
  }

  const change = view?.change ?? null;
  const waiting = change?.status === 'PENDING';

  return (
    <AppScreen scroll contentStyle={styles.container} keyboardOffset={theme.spacing.lg}>
      <FlowHeader title="Change car" subtitle={view?.current.vehiclePlate ? `Now: ${carWords(view.current)}` : undefined} showBack backHref="/driver/(tabs)/settings" />

      {!view && !loadError ? <ActivityIndicator color={theme.colors.orange} style={styles.loading} /> : null}
      {loadError ? <AppText variant="body" color={theme.colors.danger} style={styles.loading}>{loadError}</AppText> : null}

      {view && waiting ? (
        <View style={styles.note}>
          <OnLight>
          <Ionicons name="time-outline" size={22} color={theme.colors.orange} />
          <AppText variant="body" style={styles.flex}>Your new car ({carWords(change)}) is being checked. We will tell you.</AppText>
          </OnLight>
        </View>
      ) : null}

      {view && !waiting ? (
        <>
          {change?.status === 'REJECTED' ? (
            <View style={[styles.note, styles.noteBad]}>
              <OnLight>
              <Ionicons name="alert-circle" size={22} color={theme.colors.danger} />
              <AppText variant="body" style={styles.flex}>Sent back{change.reason ? `: ${change.reason}` : '.'} Fix it and send again.</AppText>
              </OnLight>
            </View>
          ) : null}

          <View style={styles.section}>
            <AppText variant="h3">New car</AppText>
            <AppInput label="Make" placeholder="e.g. Toyota" value={make} onChangeText={setMake} maxLength={40} autoCapitalize="words" />
            <AppInput label="Model" placeholder="e.g. Corolla" value={model} onChangeText={setModel} maxLength={40} autoCapitalize="words" />
            <AppInput label="Plate number" placeholder="e.g. LND 123 AB" value={plate} onChangeText={(t) => setPlate(t.toUpperCase())} maxLength={12} autoCapitalize="characters" />
            <AppInput label="Year" placeholder="e.g. 2012" value={year} onChangeText={(t) => setYear(t.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" maxLength={4} />
          </View>

          <View style={styles.section}>
            <AppText variant="h3">Photos</AppText>
            <View style={styles.photoGrid}>
              {CAR_PHOTO_ORDER.map((index) => {
                const slot = CAR_PHOTO_SLOTS[index]!;
                const uri = photos[slot.key];
                return (
                  <Pressable key={slot.key} onPress={() => void snap(slot.key)} accessibilityRole="button"
                    accessibilityLabel={`${slot.label} of the car${slot.optional ? ', optional' : ''}${uri ? ', done. Tap to take it again' : '. Take photo'}`}
                    style={({ pressed }) => [styles.photo, uri ? styles.photoDone : styles.photoEmpty, pressed ? styles.pressed : null]}>
                    <OnLight>
                    {uri ? <Image source={{ uri }} style={styles.photoImg} resizeMode="cover" /> : <Ionicons name="camera-outline" size={28} color={theme.colors.orange} />}
                    <AppText variant="label" numberOfLines={1} style={styles.photoLabel}>
                      {slot.label}{slot.hint && !uri ? ` (${slot.hint.toLowerCase()})` : ''}{slot.optional ? ', optional' : ''}
                    </AppText>
                    </OnLight>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.section}>
            <AppText variant="h3">Papers</AppText>
            {view.needs.map((need) => {
              const pick = papers[need.key];
              const paper = paperOf(need, pick);
              const problem = pick && paper ? paperProblem(paper, pick) : null;
              return (
                <View key={need.key} style={styles.paper}>
                  <View style={styles.paperHead}>
                    <AppText variant="bodyMedium" style={styles.flex}>{need.label}</AppText>
                    {!need.required ? <AppText variant="label" color={theme.colors.muted}>Optional</AppText> : null}
                    {pick ? <Ionicons name="checkmark-circle" size={20} color={DONE_GREEN} /> : null}
                  </View>
                  <View style={styles.chips}>
                    {need.papers.map((p) => (
                      <Pressable key={p.type} onPress={() => addPaper(need, p)} style={[styles.chip, pick?.type === p.type ? styles.chipOn : null]} accessibilityRole="button">
                        <AppText variant="bodySmall" numberOfLines={1}>{pick?.type === p.type ? `${p.label}: change` : `Add ${p.label.toLowerCase()}`}</AppText>
                      </Pressable>
                    ))}
                  </View>
                  {pick && paper?.expires ? (
                    <AppInput label="Expiry date" placeholder="DD/MM/YYYY" value={pick.expires} onChangeText={(t) => setPick(need.key, { expires: maskDay(t) })} keyboardType="number-pad" maxLength={10} />
                  ) : null}
                  {pick && paper?.maxAgeMonths ? (
                    <AppInput label="Date issued" hint={`Not over ${paper.maxAgeMonths} months old`} placeholder="DD/MM/YYYY" value={pick.issued} onChangeText={(t) => setPick(need.key, { issued: maskDay(t) })} keyboardType="number-pad" maxLength={10} />
                  ) : null}
                  {pick && paper?.numbered ? (
                    <AppInput label="Number on it (if it has one)" value={pick.number} onChangeText={(t) => setPick(need.key, { number: t })} autoCapitalize="characters" maxLength={60} />
                  ) : null}
                  {problem && (pick?.expires.length === 10 || pick?.issued.length === 10) ? <AppText variant="bodySmall" color={theme.colors.danger}>{problem}</AppText> : null}
                </View>
              );
            })}
          </View>

          {change?.status === 'APPROVED' && change.decidedAt ? (
            <AppText variant="bodySmall" color={theme.colors.muted}>Last change approved {isoToWords(change.decidedAt.slice(0, 10))}.</AppText>
          ) : null}

          <AppButton title={change?.status === 'REJECTED' ? 'Send again' : 'Send for checking'} onPress={() => void send()} disabled={!ready} loading={sending} />
        </>
      ) : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  container: { paddingTop: theme.spacing.xxxl, gap: theme.spacing.lg },
  loading: { marginTop: theme.spacing.xxl, textAlign: 'center' },
  flex: { flex: 1, minWidth: 0 },
  note: {
    flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, padding: theme.spacing.md,
    borderRadius: theme.radius.md, borderWidth: theme.borders.regular, borderColor: theme.colors.borderLight, backgroundColor: theme.colors.white,
  },
  noteBad: { borderColor: theme.colors.danger, backgroundColor: theme.colors.dangerLight },
  section: { gap: theme.spacing.md },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photo: { width: '48%', aspectRatio: 4 / 3, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: theme.colors.white },
  photoEmpty: { borderWidth: 2, borderStyle: 'dashed', borderColor: theme.colors.orange, backgroundColor: theme.colors.orangeLight },
  photoDone: { borderWidth: 2, borderColor: DONE_GREEN },
  photoImg: { ...StyleSheet.absoluteFillObject },
  photoLabel: { position: 'absolute', bottom: 6, left: 8, right: 8, textAlign: 'center', backgroundColor: 'rgba(255,255,255,0.85)', borderRadius: 8, paddingVertical: 2 },
  pressed: { opacity: 0.75 },
  paper: {
    gap: theme.spacing.sm, padding: theme.spacing.md, borderRadius: theme.radius.md,
    borderWidth: theme.borders.regular, borderColor: theme.colors.borderLight, backgroundColor: theme.colors.white,
  },
  paperHead: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: theme.colors.borderLight },
  chipOn: { borderColor: DONE_GREEN, backgroundColor: '#E8F5EF' },
});
