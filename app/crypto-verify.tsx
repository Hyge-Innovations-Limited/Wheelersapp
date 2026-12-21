import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter, type Href } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BirthDateField } from "@/components/birth-date-field";
import { RBack, RButton, RCard, RInput, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { naira } from "@/constants/rider-theme";
import { useAuth } from "@/lib/auth";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { ApiError, refreshCryptoKyc, startCryptoKyc, type CryptoKycStatus } from "@/lib/api";
import { keepKyc, openVerifyPage, useCryptoKyc } from "@/lib/crypto-kyc";
import { bvnOk, checkDetails, detailsToSend, KYC_SIGN_IN, kycErrorField, kycErrorText, maskBvn, maskNin, NG_STATES, ninDigitsOk, notPassedText, type DetailsErrors } from "@/lib/crypto-kyc-rules";

const { colors } = rider;

/**
 * Verify to use crypto (21 Dec 2026), as the design canvas:
 *   1 of 3  Your details: the name from the profile (editable), date of birth, address, state
 *   2 of 3  Your BVN and NIN, and the consent box (the NIN is taken once here, 21 Dec 2026, so adding naira never asks)
 *   3 of 3  Prembly's selfie page, in the in-app browser
 * then Checking (the server asks Prembly; we ask the server), and Verified,
 * Try again or Rejected. The BVN is sent once, to our server, and never kept
 * on the phone.
 */

type Step = "details" | "bvn" | "checking" | "verified" | "failed" | "rejected";

const stepFor = (kyc: CryptoKycStatus | null): Step | null => {
  if (!kyc || !kyc.enabled) return null;
  switch (kyc.status) {
    case "VERIFIED": return "verified";
    case "PENDING":
    case "REVIEW": return "checking";
    case "FAILED": return "failed";
    case "REJECTED": return "rejected";
    default: return "details";
  }
};

export default function CryptoVerifyScreen() {
  const router = useRouter();
  const { getAccessToken } = useAuth();
  const query = useCryptoKyc();
  const kyc = query.data;
  const on = kyc?.enabled ? kyc : null;

  const [step, setStep] = useState<Step | null>(null);
  const [legalName, setLegalName] = useState("");
  const [dob, setDob] = useState("");
  const [address, setAddress] = useState("");
  const [state, setState] = useState("Lagos");
  const [bvn, setBvn] = useState("");
  const [nin, setNin] = useState("");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<DetailsErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [statesOpen, setStatesOpen] = useState(false);
  const sessionUrl = useRef<string | null>(null);
  const named = useRef(false);

  // First answer from the server: where to start, and the name from the profile.
  useEffect(() => {
    if (!on) return;
    if (!named.current) {
      named.current = true;
      setLegalName(on.prefill.legalName);
    }
    setStep((now) => now ?? stepFor(on));
  }, [on]);

  const back = () => (router.canGoBack() ? router.back() : router.replace("/rider/wallet" as Href));
  const token = async () => {
    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    if (!accessToken) throw new Error(KYC_SIGN_IN);
    return accessToken;
  };

  // Checking: ask the server now, whenever the rider comes back to the app, and every few seconds.
  const check = useCallback(async () => {
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) return;
      const next = await refreshCryptoKyc({ accessToken });
      keepKyc(next);
      const to = stepFor(next);
      // The session ran out unfinished (NONE): back to the start, with the details still filled in.
      if (to === "details") setError("The check wasn't finished. Start again.");
      if (to && to !== "checking") setStep(to);
    } catch {
      // Still checking; the next look will tell.
    }
  }, [getAccessToken]);

  useFocusEffect(
    useCallback(() => {
      if (step !== "checking") return undefined;
      void check();
      let looks = 0;
      const timer = setInterval(() => {
        looks += 1;
        // Every 15 seconds for 3 minutes, then every minute (a person may be reviewing it).
        if (looks <= 12 || looks % 4 === 0) void check();
      }, 15_000);
      const sub = AppState.addEventListener("change", (s) => { if (s === "active") void check(); });
      return () => { clearInterval(timer); sub.remove(); };
    }, [check, step]),
  );

  const continueDetails = () => {
    const found = checkDetails({ legalName, dob, address, state });
    setErrors(found);
    if (!Object.keys(found).length) { setError(null); setStep("bvn"); }
  };

  const start = async () => {
    const details = detailsToSend({ legalName, dob, address, state }, bvn, consent);
    if (!details || !ninDigitsOk(nin)) {
      const found = checkDetails({ legalName, dob, address, state });
      if (Object.keys(found).length) { setErrors(found); setStep("details"); return; }
      setError(!bvnOk(bvn) ? "Your BVN is 11 digits." : !ninDigitsOk(nin) ? "Your NIN is 11 digits." : "Tick the box to agree.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const accessToken = await token();
      const started = await startCryptoKyc({ accessToken, details: { ...details, nin } });
      sessionUrl.current = started.sessionUrl;
      setBvn("");
      setNin("");
      setStep("checking");
      await openVerifyPage(started.sessionUrl).catch(() => setError("The selfie page didn't open. Tap below to open it again."));
      void check();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined;
      const field = kycErrorField(e);
      if (code === "ALREADY") setStep("verified");
      else if (code === "IN_REVIEW") setStep("checking");
      else if (field) {
        setErrors({ [field]: kycErrorText(e) });
        setStep("details");
      } else setError(kycErrorText(e));
      void query.refresh();
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    if (!sessionUrl.current) return;
    setError(null);
    await openVerifyPage(sessionUrl.current).catch(() => setError("The selfie page didn't open. Try again."));
    void check();
  };

  if (!on || !step) {
    // Not read (no signal, the server busy): our own line and a way to try again, never a spinner for ever.
    const unread = !kyc && Boolean(query.error) && !query.refreshing;
    return (
      <RScreen contentStyle={styles.container}>
        <View style={styles.header}><RBack /></View>
        {kyc && !kyc.enabled ? (
          <RText color={colors.muted}>Crypto is not available yet.</RText>
        ) : unread ? (
          <>
            <RText color={colors.muted}>{kycErrorText(query.error)}</RText>
            <RButton onPress={() => void query.refresh()} title="Try again" variant="ghost" />
          </>
        ) : (
          <ActivityIndicator color={colors.orange} style={styles.loading} />
        )}
      </RScreen>
    );
  }

  if (on.needsEmail && (step === "details" || step === "bvn")) {
    return (
      <RScreen contentStyle={styles.container}>
        <View style={styles.header}><RBack /></View>
        <RText accessibilityRole="header" variant="title">Add your email first</RText>
        <RText color={colors.muted}>We use it to tell you when you&apos;re verified.</RText>
        <RButton
          onPress={() => router.push({ pathname: "/rider-email", params: { next: JSON.stringify({ pathname: "/crypto-verify" }) } } as never)}
          title="Add email"
        />
      </RScreen>
    );
  }

  if (step === "details") {
    return (
      <RScreen contentStyle={styles.container} scroll>
        <View style={styles.header}>
          <RBack />
          <View style={styles.flex} />
          <RText color={colors.muted} variant="smallBold">1 of 3</RText>
        </View>
        <RText accessibilityRole="header" variant="title">Your details</RText>
        <RText color={colors.muted}>They must match your BVN.</RText>
        <RInput
          autoCapitalize="words"
          autoComplete="name"
          error={errors.legalName}
          hint="From your profile. Change it if it's different on your bank account."
          label="Full legal name"
          onChangeText={(t) => { setLegalName(t); setErrors((e) => ({ ...e, legalName: undefined })); }}
          value={legalName}
        />
        <BirthDateField error={errors.dob} onChange={(d) => { setDob(d); setErrors((e) => ({ ...e, dob: undefined })); }} value={dob} />
        <RInput
          autoComplete="street-address"
          error={errors.address}
          label="Home address"
          onChangeText={(t) => { setAddress(t); setErrors((e) => ({ ...e, address: undefined })); }}
          value={address}
        />
        <View style={styles.field}>
          <RText variant="smallBold">State</RText>
          <Pressable
            accessibilityLabel={`State, ${state}`}
            accessibilityRole="button"
            onPress={() => setStatesOpen(true)}
            style={[styles.select, errors.state ? styles.selectError : null]}>
            <RText style={styles.flex}>{state}</RText>
            <Ionicons color={colors.muted} name="chevron-down" size={20} />
          </Pressable>
          {errors.state ? <RText color={colors.danger} variant="small">{errors.state}</RText> : null}
        </View>
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton onPress={continueDetails} title="Continue" />
        <StateSheet onClose={() => setStatesOpen(false)} onPick={(s) => { setState(s); setStatesOpen(false); setErrors((e) => ({ ...e, state: undefined })); }} open={statesOpen} value={state} />
      </RScreen>
    );
  }

  if (step === "bvn") {
    return (
      <RScreen contentStyle={styles.container} scroll>
        <View style={styles.header}>
          <RBack onPress={() => setStep("details")} />
          <View style={styles.flex} />
          <RText color={colors.muted} variant="smallBold">2 of 3</RText>
        </View>
        <RText accessibilityRole="header" variant="title">Your BVN and NIN</RText>
        <RText color={colors.muted}>Don&apos;t know your BVN? Dial *565*0# from your bank-registered number.</RText>
        <RInput
          autoComplete="off"
          keyboardType="number-pad"
          label="BVN"
          maxLength={11}
          onChangeText={(t) => { setBvn(maskBvn(t)); setError(null); }}
          secureTextEntry={false}
          textContentType="none"
          valid={bvnOk(bvn)}
          value={bvn}
        />
        <RInput
          autoComplete="off"
          keyboardType="number-pad"
          label="NIN"
          maxLength={11}
          onChangeText={(t) => { setNin(maskNin(t)); setError(null); }}
          placeholder="11 digits"
          textContentType="none"
          valid={ninDigitsOk(nin)}
          value={nin}
        />
        <RText color={colors.muted} variant="small">Don&apos;t know your NIN? Dial *346# from the number on it.</RText>
        <RCard style={styles.note} tone="soft">
          <Ionicons color={colors.green} name="shield-checkmark-outline" size={20} />
          <RText style={styles.flex} variant="small">Your BVN and NIN only confirm who you are. They can&apos;t be used to access your bank account.</RText>
        </RCard>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          onPress={() => { setConsent((c) => !c); setError(null); }}
          style={styles.consent}>
          <Ionicons color={consent ? colors.orange : colors.muted} name={consent ? "checkbox" : "square-outline"} size={24} />
          <RText style={styles.flex} variant="small">I agree to Wheelers verifying my BVN, NIN and selfie through our partner, Prembly.</RText>
        </Pressable>
        <RLink onPress={() => router.push({ pathname: "/legal", params: { doc: "terms" } } as never)} title="Terms" />
        {error ? <RText color={colors.danger} variant="small">{error}</RText> : null}
        <RButton disabled={!bvnOk(bvn) || !ninDigitsOk(nin) || !consent} loading={busy} onPress={() => void start()} title="Continue" />
        <RText color={colors.muted} style={styles.center} variant="small">Next, a quick selfie on Prembly&apos;s secure page.</RText>
      </RScreen>
    );
  }

  if (step === "checking") {
    const review = on.status === "REVIEW";
    return (
      <RScreen contentStyle={styles.container}>
        <View style={styles.middle}>
          <ActivityIndicator color={colors.orange} size="large" />
          <RText accessibilityRole="header" style={styles.center} variant="title">Verifying your details</RText>
          <RText color={colors.muted} style={styles.center}>This usually takes under 5 minutes. We&apos;ll notify you when it&apos;s done.</RText>
          <RCard style={styles.checks}>
            {([["BVN", true], ["Selfie", review], ["Security check", false]] as const).map(([label, done]) => (
              <View key={label} style={styles.checkRow}>
                <Ionicons color={done ? colors.green : colors.muted} name={done ? "checkmark-circle" : "ellipse-outline"} size={22} />
                <RText>{label}</RText>
              </View>
            ))}
          </RCard>
        </View>
        {error ? <RText color={colors.danger} style={styles.center} variant="small">{error}</RText> : null}
        {on.status === "PENDING" ? (
          sessionUrl.current
            ? <RLink onPress={() => void reopen()} title="Open the selfie page again" />
            : <RLink onPress={() => { setError(null); setStep(Object.keys(checkDetails({ legalName, dob, address, state })).length ? "details" : "bvn"); }} title="Didn't finish the selfie? Start again" />
        ) : null}
        <RButton onPress={back} title="Back to wallet" variant="ghost" />
      </RScreen>
    );
  }

  if (step === "verified") {
    return (
      <RScreen contentStyle={styles.container}>
        <View style={styles.middle}>
          <View style={styles.tick}><Ionicons color={colors.cream} name="checkmark" size={40} /></View>
          <RText accessibilityRole="header" style={styles.center} variant="title">You&apos;re verified</RText>
          <RText color={colors.muted} style={styles.center}>Next, create your crypto wallet.</RText>
          {on.dailyLimitNgn ? <RText style={styles.center} variant="smallBold">Daily limit: {naira(on.dailyLimitNgn)}</RText> : null}
        </View>
        <RButton onPress={() => router.replace("/crypto-wallet/create" as Href)} title="Create my wallet" />
        <RLink onPress={back} title="Not now" />
      </RScreen>
    );
  }

  if (step === "failed") {
    const left = on.attemptsLeft;
    return (
      <RScreen contentStyle={styles.container} scroll>
        <View style={styles.header}><RBack onPress={back} /></View>
        <RText accessibilityRole="header" variant="title">We couldn&apos;t verify you</RText>
        <RText color={colors.muted}>{notPassedText(on)}</RText>
        <RCard style={styles.tips}>
          <RText variant="bodyBold">Tips</RText>
          {["Face a window or bright light", "Remove glasses and hats", "Hold the phone at eye level"].map((t) => (
            <View key={t} style={styles.checkRow}>
              <Ionicons color={colors.orange} name="sunny-outline" size={18} />
              <RText variant="small">{t}</RText>
            </View>
          ))}
        </RCard>
        <RText color={left ? colors.muted : colors.danger} variant="smallBold">
          {left ? `${left} attempt${left === 1 ? "" : "s"} left today` : "No attempts left today. Try again tomorrow."}
        </RText>
        <RButton disabled={!left} onPress={() => { setError(null); setStep(Object.keys(checkDetails({ legalName, dob, address, state })).length ? "details" : "bvn"); }} title="Try again" />
        <RLink onPress={() => { setError(null); setStep("details"); }} title="Edit my details" />
      </RScreen>
    );
  }

  return (
    <RScreen contentStyle={styles.container}>
      <View style={styles.header}><RBack onPress={back} /></View>
      <RText accessibilityRole="header" variant="title">We couldn&apos;t verify you</RText>
      <RText color={colors.muted}>{notPassedText(on)}</RText>
      <RText color={colors.muted} variant="small">Questions? Contact support from your profile.</RText>
      <RButton onPress={back} title="Back to wallet" variant="ghost" />
    </RScreen>
  );
}

function StateSheet({ open, value, onPick, onClose }: { open: boolean; value: string; onPick: (s: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={open}>
      <Pressable accessibilityLabel="Close" onPress={onClose} style={styles.backdrop}>
        <Pressable onPress={() => undefined} style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]}>
          <RText accessibilityRole="header" variant="heading">State</RText>
          <FlatList
            data={NG_STATES as readonly string[]}
            initialScrollIndex={Math.max(0, (NG_STATES as readonly string[]).indexOf(value) - 3)}
            getItemLayout={(_, index) => ({ length: 52, offset: 52 * index, index })}
            keyExtractor={(s) => s}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected: item === value }}
                onPress={() => onPick(item)}
                style={styles.stateRow}>
                <RText style={styles.flex} variant={item === value ? "bodyBold" : "body"}>{item}</RText>
                {item === value ? <Ionicons color={colors.orange} name="checkmark" size={20} /> : null}
              </Pressable>
            )}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14, paddingTop: 12, paddingBottom: 32, flexGrow: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1, minWidth: 0 },
  loading: { marginTop: 48 },
  field: { gap: 6 },
  select: { minHeight: 52, borderWidth: 1, borderColor: colors.line, borderRadius: 14, backgroundColor: colors.card, paddingHorizontal: 14, flexDirection: "row", alignItems: "center" },
  selectError: { borderColor: colors.danger },
  note: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  consent: { flexDirection: "row", gap: 10, alignItems: "flex-start", paddingVertical: 4, minHeight: 44 },
  center: { textAlign: "center" },
  middle: { flex: 1, justifyContent: "center", alignItems: "stretch", gap: 12 },
  checks: { gap: 12, marginTop: 8 },
  checkRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  tips: { gap: 10 },
  tick: { alignSelf: "center", width: 72, height: 72, borderRadius: 36, backgroundColor: colors.green, alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(13,13,13,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.cream, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, gap: 8, maxHeight: "75%" },
  stateRow: { height: 52, flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
});
