import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { StatusBar } from "expo-status-bar";
import { useEffect, useMemo, useState } from "react";
import { Alert, Pressable, RefreshControl, Share, StyleSheet, Text, View } from "react-native";
import QRCodeStyled from "react-native-qrcode-styled";

import { RBack, RButton, RCard, RInput, RLink, RScreen, RText, rider } from "@/components/rider/kit";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import {
  applyReferralCode,
  getReferralSummary,
  isBackendConfigured,
  setReferralCode,
  type ReferralFriend,
  type ReferralSummaryResponse,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCachedQuery } from "@/lib/cached-query";
import { toUserMessage } from "@/lib/error-messages";
import { rewardEarnedText, rideCreditLine } from "@/lib/referral-credit";
import { referralRefusal, tidyReferralCode } from "@/lib/referral-entry";
import { REFERRAL_TERMS_DRIVERS_URL, REFERRAL_TERMS_RIDERS_URL } from "@/lib/legal-links";
import { friendHasRidden, joinedCount, joinedOn, useReferralFriends } from "@/lib/referral-friends";
import { forgetInviteCode, inviteLinkOf, inviteShareText, readInviteCode } from "@/lib/referral-invite";

const { colors, fonts } = rider;
const tidyCode = tidyReferralCode;

type Filter = "all" | "rode" | "waiting";
const FILTERS: { id: Filter; title: string }[] = [
  { id: "all", title: "All" },
  { id: "rode", title: "Rode" },
  { id: "waiting", title: "Not yet" },
];
/** Friends shown at first, and how many more each "Show more" adds. */
const FIRST_SHOWN = 10;
const MORE_SHOWN = 20;

/**
 * Invite friends (Timi, 14 Dec 2026): the rider's own code with its link, which
 * opens the Wheelers app (app.wheelersng.com/join/CODE), not WhatsApp; then
 * everyone who joined with it, and whether they have ridden. A friend's code
 * goes in "Got a code from a friend?": first while the rider has no code of
 * their own, under the list once they have. A friend's first ride earns ₦500
 * ride credit while referral rewards are on (one line, terms on the website). Creating a
 * code asks first, because it is theirs for good: a friend's code typed into
 * the wrong box would otherwise become their own.
 */
export default function RiderReferralScreen() {
  const { getAccessToken } = useAuth();
  const { data: summary, loading, error, refresh } = useCachedQuery<ReferralSummaryResponse>({
    key: "referral.summary",
    fetcher: (accessToken) => getReferralSummary({ accessToken }),
    staleMs: 60_000,
    enabled: isBackendConfigured(),
  });
  const friends = useReferralFriends(true);

  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [shown, setShown] = useState(FIRST_SHOWN);

  // Adding a code someone gave you.
  const [friendCode, setFriendCode] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  // Choosing your own code: once. It is theirs for good, so links already shared keep working.
  const [wanted, setWanted] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const code = summary?.code ?? "";
  const link = inviteLinkOf(summary);
  const hasFriendCode = added || summary?.hasAppliedCode === true;
  // Loaded, and no code yet: they create one before there is anything to share.
  const creating = Boolean(summary) && !code;

  // Opened from a friend's invite link: their code waits in the box, ready to add.
  useEffect(() => {
    if (!summary) return;
    let live = true;
    void readInviteCode().then((invite) => {
      if (!live || !invite) return;
      if (summary.hasAppliedCode) {
        void forgetInviteCode();
        return;
      }
      setFriendCode((typed) => typed || invite);
      setAddOpen(true);
    });
    return () => {
      live = false;
    };
  }, [summary]);

  const joined = summary ? joinedCount(summary) : 0;
  const rode = summary?.qualifiedReferrals ?? 0;
  const items = useMemo(() => friends.data?.items ?? [], [friends.data]);
  const listed = useMemo(
    () => items.filter((friend) => (filter === "all" ? true : filter === "rode" ? friendHasRidden(friend) : !friendHasRidden(friend))),
    [items, filter],
  );

  async function token(): Promise<string> {
    const accessToken = await getAccessTokenWithRetry(getAccessToken);
    if (!accessToken) throw new Error("Please sign in again.");
    return accessToken;
  }

  async function pull() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([refresh(), friends.refresh()]);
    } finally {
      setRefreshing(false);
    }
  }

  async function copy(what: "code" | "link") {
    const text = what === "code" ? code : link;
    if (!text) return;
    await Clipboard.setStringAsync(text);
    setCopied(what);
    setTimeout(() => setCopied((current) => (current === what ? null : current)), 1600);
  }

  async function share() {
    if (!code) return;
    await Share.share({ message: inviteShareText(code, link) }).catch(() => undefined);
  }

  async function addFriendCode() {
    const entered = tidyCode(friendCode);
    if (entered.length < 4 || adding) return;
    setAdding(true);
    setAddError(null);
    try {
      await applyReferralCode({ accessToken: await token(), code: entered });
      setAdded(true);
      setFriendCode("");
      void forgetInviteCode();
      void refresh();
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : "";
      if (/already/i.test(reason)) {
        // One is on the account already: nothing to fix.
        setAdded(true);
        setFriendCode("");
        void forgetInviteCode();
        void refresh();
        return;
      }
      setAddError(referralRefusal(reason, entered) ?? toUserMessage(failure, "That code could not be added. Check it and try again."));
    } finally {
      setAdding(false);
    }
  }

  /** It cannot be changed afterwards: say so, and point a friend's code to the right box. */
  function confirmOwnCode() {
    const chosen = tidyCode(wanted);
    if (chosen.length < 4 || saving) return;
    Alert.alert(
      `Make ${chosen} your own code?`,
      `${chosen} will be your code for inviting friends. It can't be changed later.\n\nIf a friend gave you ${chosen}, add it under "Got a code from a friend?" instead.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Create my code", onPress: () => void saveOwnCode() },
      ],
    );
  }

  async function saveOwnCode() {
    const chosen = tidyCode(wanted);
    if (chosen.length < 4 || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await setReferralCode({ accessToken: await token(), code: chosen });
      await refresh();
      setWanted("");
    } catch (failure) {
      setSaveError(toUserMessage(failure, "That code could not be saved. Try another one."));
    } finally {
      setSaving(false);
    }
  }

  const friendCodeBox = (
    <RCard style={styles.block}>
      <RInput
        autoCapitalize="characters"
        autoCorrect={false}
        error={addError}
        label="Got a code from a friend or a driver?"
        maxLength={12}
        onChangeText={(value) => {
          setFriendCode(tidyCode(value));
          setAddError(null);
        }}
        onSubmitEditing={() => void addFriendCode()}
        placeholder="Enter their code"
        returnKeyType="done"
        valid={tidyCode(friendCode).length >= 4}
        value={friendCode}
      />
      <RButton
        disabled={tidyCode(friendCode).length < 4}
        loading={adding}
        onPress={() => void addFriendCode()}
        size="md"
        title="Add code"
        variant="dark"
      />
    </RCard>
  );

  return (
    <RScreen
      bounces
      contentStyle={styles.screen}
      refreshControl={
        <RefreshControl
          colors={[colors.orange]}
          onRefresh={() => void pull()}
          refreshing={refreshing}
          tintColor={colors.orange}
        />
      }
      scroll>
      <StatusBar style="dark" />
      <View style={styles.header}>
        <RBack />
        <RText accessibilityRole="header" variant="title">
          Invite friends
        </RText>
      </View>

      {/* Referral rewards (14 Dec 2026): one line, the full terms on the website. */}
      {summary?.rewardsOn ? <RewardLine summary={summary} /> : null}

      {/* No code of their own yet: a friend's code first, what most people come here for. */}
      {creating && !hasFriendCode ? friendCodeBox : null}

      {creating ? (
        <>
          <RCard style={styles.codeCard} tone="ink">
            <RText color={colors.orange} variant="heading">
              Create your code
            </RText>
            <RText color={colors.onInkMuted} variant="small">
              {"Your name or nickname. It can't be changed later."}
            </RText>
          </RCard>
          <RCard style={styles.block} tone="outline">
            <RInput
              autoCapitalize="characters"
              autoCorrect={false}
              error={saveError}
              hint="4 to 12 letters or numbers."
              label="Your code"
              maxLength={12}
              onChangeText={(value) => {
                setWanted(tidyCode(value));
                setSaveError(null);
              }}
              onSubmitEditing={confirmOwnCode}
              placeholder="TIMI"
              returnKeyType="done"
              valid={tidyCode(wanted).length >= 4}
              value={wanted}
            />
            <RButton
              disabled={tidyCode(wanted).length < 4}
              loading={saving}
              onPress={confirmOwnCode}
              size="md"
              title="Create my code"
              variant="dark"
            />
          </RCard>
        </>
      ) : (
        <RCard style={styles.codeCard} tone="ink">
          <RText color={colors.onInkMuted} variant="small">
            Your code
          </RText>
          <Text adjustsFontSizeToFit maxFontSizeMultiplier={1.1} numberOfLines={1} selectable style={styles.code}>
            {code || (loading ? "…" : "Not available")}
          </Text>
          {link ? (
            <Pressable accessibilityHint="Copies your link" accessibilityRole="button" hitSlop={4} onPress={() => void copy("link")}>
              <RText color={colors.onInkMuted} numberOfLines={1} variant="small">
                {copied === "link" ? "Link copied" : "Link: "}
                {copied === "link" ? null : (
                  <Text style={styles.linkText}>{link.replace(/^https?:\/\//, "")}</Text>
                )}
              </RText>
            </Pressable>
          ) : null}
          <View style={styles.row}>
            <RButton disabled={!code} onPress={() => void share()} size="md" style={styles.flex} title="Share" />
            <RButton
              disabled={!code}
              onPress={() => void copy("code")}
              size="md"
              style={styles.flex}
              title={copied === "code" ? "Copied" : "Copy code"}
              variant="onInk"
            />
          </View>
          {link ? (
            <RLink
              color={colors.onInkMuted}
              onPress={() => setShowQr((open) => !open)}
              style={styles.centerSelf}
              title={showQr ? "Hide QR code" : "Show QR code"}
            />
          ) : null}
        </RCard>
      )}

      {link && showQr ? (
        <RCard style={styles.qrCard}>
          <View
            accessibilityLabel={`QR code for your referral code ${code}`}
            accessibilityRole="image"
            style={styles.qrFrame}>
            <QRCodeStyled color={colors.ink} data={link} padding={12} pieceSize={5} style={styles.qr} />
          </View>
          <RText color={colors.muted} style={styles.center} variant="small">
            A friend scans this to open Wheelers with your code.
          </RText>
        </RCard>
      ) : null}

      <View style={styles.stats}>
        <Stat label="Joined" value={summary ? String(joined) : "…"} />
        <Stat label="Rode" tone="green" value={summary ? String(rode) : "…"} />
        <Stat label="Not yet" value={summary ? String(Math.max(0, joined - rode)) : "…"} />
      </View>
      {/* Ride credit left, with when the soonest ₦500 ends. */}
      {summary && rideCreditLine(summary.rideCreditNgn, summary.rideCredits) ? (
        <RText color={colors.muted} variant="small">
          {rideCreditLine(summary.rideCreditNgn, summary.rideCredits)}
        </RText>
      ) : null}

      <View style={styles.listHead}>
        <RText accessibilityRole="header" variant="bodyBold">
          People you invited
        </RText>
        {summary ? (
          <RText color={colors.muted} variant="small">
            {joined}
          </RText>
        ) : null}
      </View>

      {items.length > 0 ? (
        <View accessibilityRole="tablist" style={styles.tabs}>
          {FILTERS.map((option) => {
            const on = option.id === filter;
            return (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                hitSlop={4}
                key={option.id}
                onPress={() => {
                  setFilter(option.id);
                  setShown(FIRST_SHOWN);
                }}
                style={[styles.tab, on ? styles.tabOn : null]}>
                <Text maxFontSizeMultiplier={1.2} style={[styles.tabText, on ? styles.tabTextOn : null]}>
                  {option.title}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <RCard style={styles.list}>
        {items.length === 0 ? (
          friends.loading && !friends.data ? (
            <RText color={colors.muted} style={styles.empty} variant="small">
              …
            </RText>
          ) : friends.error && !friends.data ? (
            <View style={styles.emptyBox}>
              <RText color={colors.danger} variant="smallBold">
                {friends.error}
              </RText>
              <RButton onPress={() => void pull()} size="md" title="Try again" variant="ghost" />
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <RText variant="heading">No one yet</RText>
              <RText color={colors.muted} style={styles.center} variant="small">
                Share your code. Everyone who joins with it shows here.
              </RText>
            </View>
          )
        ) : listed.length === 0 ? (
          <RText color={colors.muted} style={styles.empty} variant="small">
            {filter === "rode" ? "No one has ridden yet." : "Everyone has ridden."}
          </RText>
        ) : (
          <>
            {listed.slice(0, shown).map((friend, index) => (
              <FriendRow friend={friend} key={friend.id} last={index === Math.min(shown, listed.length) - 1} />
            ))}
            {listed.length > shown ? (
              <RLink
                color={colors.orangeText}
                onPress={() => setShown((count) => count + MORE_SHOWN)}
                style={styles.centerSelf}
                title="Show more"
              />
            ) : null}
          </>
        )}
      </RCard>

      {/* Their own code made: a friend's code is a tap away, under the list. */}
      {!creating && summary && !hasFriendCode ? (
        addOpen ? (
          friendCodeBox
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setAddOpen(true)} style={styles.gotCode}>
            <RText style={styles.flex} variant="bodyBold">
              Got a code from a friend?
            </RText>
            <RText color={colors.orangeText} variant="bodyBold">
              Add
            </RText>
          </Pressable>
        )
      ) : null}

      {hasFriendCode ? (
        <View style={styles.doneRow}>
          <Ionicons color={colors.green} name="checkmark-circle" size={20} />
          <RText color={colors.muted} style={styles.flex} variant="small">
            A referral code is on your account.
          </RText>
        </View>
      ) : null}

      {error && !summary ? (
        <View style={styles.emptyBox}>
          <RText accessibilityLiveRegion="polite" color={colors.danger} variant="smallBold">
            {error}
          </RText>
          <RButton onPress={() => void pull()} size="md" title="Try again" variant="ghost" />
        </View>
      ) : null}
    </RScreen>
  );
}

function FriendRow({ friend, last }: { friend: ReferralFriend; last: boolean }) {
  const ridden = friendHasRidden(friend);
  const earned = rewardEarnedText(friend.reward);
  const initial = friend.referredUser.trim().charAt(0).toUpperCase() || "?";
  return (
    <View
      accessible
      accessibilityLabel={`${friend.referredUser}, joined ${joinedOn(friend)}, ${ridden ? "has ridden" : "not ridden yet"}`}
      style={[styles.friend, last ? null : styles.friendLine]}>
      <View style={styles.avatar}>
        <Text maxFontSizeMultiplier={1.1} style={styles.avatarText}>
          {initial}
        </Text>
      </View>
      <View style={styles.flex}>
        <RText numberOfLines={1} variant="bodyBold">
          {friend.referredUser}
        </RText>
        <RText color={colors.muted} variant="small">
          Joined {joinedOn(friend)}
        </RText>
      </View>
      {earned ? (
        <Text maxFontSizeMultiplier={1.15} style={styles.earned}>
          {earned}
        </Text>
      ) : null}
      <View style={[styles.pill, ridden ? styles.pillRode : styles.pillWaiting]}>
        <Text maxFontSizeMultiplier={1.15} style={[styles.pillText, { color: ridden ? colors.green : colors.muted }]}>
          {ridden ? "Rode" : "Not yet"}
        </Text>
      </View>
    </View>
  );
}

function RewardLine({ summary }: { summary: ReferralSummaryResponse }) {
  const words = summary.asDriver
    ? "Invite a driver for ₦500 cash, or a rider for ₦500 fee credit, after their first ride."
    : "Invite a friend and get ₦500 ride credit after their first ride.";
  const url = summary.termsUrl || (summary.asDriver ? REFERRAL_TERMS_DRIVERS_URL : REFERRAL_TERMS_RIDERS_URL);
  return (
    <Pressable
      accessibilityHint="Opens the referral terms"
      accessibilityRole="link"
      onPress={() => void WebBrowser.openBrowserAsync(url).catch(() => undefined)}>
      <RText color={colors.muted} variant="small">
        {words} <Text style={styles.terms}>Terms ›</Text>
      </RText>
    </Pressable>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "green" }) {
  return (
    <RCard style={styles.stat}>
      <Text
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.1}
        numberOfLines={1}
        style={[styles.statValue, tone === "green" ? styles.statValueGreen : null]}>
        {value}
      </Text>
      <RText color={colors.muted} variant="caption">
        {label}
      </RText>
    </RCard>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: 12, gap: 14 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  centerSelf: { alignSelf: "center" },
  row: { flexDirection: "row", gap: 10 },

  codeCard: { gap: 10, padding: 20 },
  code: {
    fontFamily: fonts.display,
    fontSize: 34,
    lineHeight: 39,
    letterSpacing: 2,
    color: colors.orange,
    fontVariant: ["tabular-nums"],
  },
  linkText: { fontFamily: fonts.semibold, color: colors.card },

  block: { gap: 12 },
  doneRow: { flexDirection: "row", alignItems: "center", gap: 8 },

  qrCard: { alignItems: "center", gap: 10 },
  qrFrame: { borderRadius: 16, borderWidth: 2, borderColor: colors.ink, backgroundColor: "#FFFFFF", overflow: "hidden" },
  qr: { backgroundColor: "#FFFFFF" },

  stats: { flexDirection: "row", gap: 8 },
  stat: { flex: 1, padding: 12, borderRadius: 16, gap: 2 },
  statValue: { fontFamily: fonts.display, fontSize: 21, lineHeight: 24, color: colors.ink, fontVariant: ["tabular-nums"] },
  statValueGreen: { color: colors.green },

  listHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingTop: 4 },
  tabs: { flexDirection: "row", gap: 8 },
  tab: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, backgroundColor: colors.tint },
  tabOn: { backgroundColor: colors.ink },
  tabText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.ink },
  tabTextOn: { color: colors.card },

  list: { paddingVertical: 4, gap: 0 },
  friend: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11 },
  friendLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  avatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.orangeSoft, alignItems: "center", justifyContent: "center" },
  avatarText: { fontFamily: fonts.bold, fontSize: 15, color: colors.orangeText },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillRode: { backgroundColor: colors.greenSoft },
  pillWaiting: { backgroundColor: colors.tint },
  pillText: { fontFamily: fonts.bold, fontSize: 12 },
  earned: { fontFamily: fonts.bold, fontSize: 12, color: colors.green, fontVariant: ["tabular-nums"] },
  terms: { fontFamily: fonts.bold, color: colors.orangeText },
  empty: { textAlign: "center", paddingVertical: 16 },
  emptyBox: { alignItems: "center", gap: 6, paddingVertical: 16 },

  gotCode: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.line,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
});
