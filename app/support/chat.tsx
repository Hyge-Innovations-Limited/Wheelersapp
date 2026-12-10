import { Ionicons } from "@expo/vector-icons";
import { keepCopy, readKept } from "@/lib/kept-copy";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BrandLogo } from "@/components/brand-logo";
import { useKeyboardHeight } from "@/hooks/use-keyboard";
import { RBack, RButton, RText, rider } from "@/components/rider/kit";
import { getAccessTokenWithRetry } from "@/lib/access-token";
import { useAuth } from "@/lib/auth";
import { toUserMessage } from "@/lib/error-messages";
import { useRideSession } from "@/lib/ride-session";
import {
  SUPPORT_MESSAGE_MAX,
  getSupportChat,
  mergeSupportMessages,
  messageTime,
  sendSupportMessage,
  type SupportConversation,
  type SupportMessage,
} from "@/lib/support-chat";

/** How often an open chat asks the server for new replies. */
const REFRESH_MS = 4000;
const QUICK_REPLIES = ["Driver is not moving", "Wrong route", "I feel unsafe", "Payment problem"];

/**
 * Chat with Wheelers support. Messages go to the support team's inbox in the
 * admin panel, along with the trip the person is on; replies show here.
 */
/** What the support chat keeps on the phone: the conversation and its messages. */
type SupportChatCopy = { conversation: SupportConversation | null; messages: SupportMessage[] };

export default function SupportChatScreen() {
  const params = useLocalSearchParams<{ topic?: string; rideId?: string }>();
  const topic = typeof params.topic === "string" && params.topic.trim() ? params.topic.trim() : null;
  const askedRideId = typeof params.rideId === "string" && params.rideId ? params.rideId : null;

  const insets = useSafeAreaInsets();
  const { getAccessToken } = useAuth();
  const { currentRide } = useRideSession();
  const rideId = askedRideId ?? currentRide?.rideId ?? null;

  const scrollRef = useRef<ScrollView>(null);
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState(topic ?? "");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Messages on screen (the kept copy or a fresh one): a failed load then shows no error over them.
  const shown = useRef(false);
  const tokenOf = useCallback(() => getAccessTokenWithRetry(getAccessToken), [getAccessToken]);

  const load = useCallback(
    async (quiet: boolean) => {
      // Opened again: the last copy of the chat at once (even on a bad network), the fresh one after it.
      if (!shown.current) {
        const copy = await readKept<SupportChatCopy>(tokenOf, "support.chat");
        if (copy && !shown.current) {
          setConversation(copy.conversation);
          setMessages(copy.messages);
          setLoading(false);
          shown.current = true;
        }
      }
      try {
        const accessToken = await tokenOf();
        if (!accessToken) throw new Error("Please sign in again.");
        const chat = await getSupportChat(accessToken);
        setConversation(chat.conversation);
        setMessages((onScreen) => mergeSupportMessages(quiet ? onScreen : [], chat.messages));
        shown.current = true;
        void keepCopy<SupportChatCopy>(tokenOf, "support.chat", { conversation: chat.conversation, messages: chat.messages });
        if (!quiet) setError(null);
      } catch (failure) {
        // A missed refresh keeps what is on screen; only a first load with nothing to show says so.
        if (!quiet && !shown.current) setError(toUserMessage(failure, "We could not load your chat. Please try again."));
      } finally {
        setLoading(false);
      }
    },
    [tokenOf],
  );

  useFocusEffect(
    useCallback(() => {
      void load(false);
      const timer = setInterval(() => void load(true), REFRESH_MS);
      return () => clearInterval(timer);
    }, [load]),
  );

  // Room for the keyboard, as on the trip chat: KeyboardAvoidingView does
  // nothing on Android with edge-to-edge, so the box ended up under the keys.
  // Some phones shrink the screen themselves when it opens; only the
  // shortfall is added.
  const keyboardHeight = useKeyboardHeight();
  const [viewHeight, setViewHeight] = useState(0);
  const baselineRef = useRef(0);
  useEffect(() => {
    if (keyboardHeight === 0 && viewHeight > 0) baselineRef.current = viewHeight;
  }, [keyboardHeight, viewHeight]);
  const onLayout = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    setViewHeight((current) => (Math.abs(current - height) > 1 ? height : current));
  };
  const alreadyShrunk = baselineRef.current > 0 ? Math.max(0, baselineRef.current - viewHeight) : 0;
  const bottomRoom = keyboardHeight > 0 ? Math.max(0, keyboardHeight - alreadyShrunk) : Math.max(insets.bottom, 12);

  // The newest message stays in sight: when one arrives, and when the keyboard opens.
  useEffect(() => {
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(timer);
  }, [messages.length, keyboardHeight]);

  async function send(text?: string) {
    const content = (text ?? draft).trim();
    if (!content || sending) return;
    setSending(true);
    setError(null);
    try {
      const accessToken = await getAccessTokenWithRetry(getAccessToken);
      if (!accessToken) throw new Error("Please sign in again.");
      const sent = await sendSupportMessage({ accessToken, content, rideId, topic });
      setConversation(sent.conversation);
      setMessages((shown) => mergeSupportMessages(shown, [sent.message]));
      if (text === undefined) setDraft("");
    } catch (failure) {
      setError(toUserMessage(failure, "Your message was not sent. Please try again."));
    } finally {
      setSending(false);
    }
  }

  const resolved = conversation?.status === "resolved";
  const agent = conversation?.agentName;

  return (
    <View onLayout={onLayout} style={[styles.screen, { paddingTop: insets.top + 8 }]}>
      <StatusBar style="dark" />

      <View style={styles.header}>
        <RBack />
        <BrandLogo size={44} />
        <View style={styles.headerText}>
          <RText variant="heading" style={styles.headerTitle}>
            Wheelers support
          </RText>
          <RText color={rider.colors.muted} variant="caption">
            {agent ? `${agent} is helping you` : "We reply as soon as we can"}
          </RText>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        ref={scrollRef}
        showsVerticalScrollIndicator={false}>
        {loading ? (
          <ActivityIndicator color={rider.colors.ink} style={styles.loader} />
        ) : messages.length === 0 ? (
          <View style={styles.empty}>
            <RText variant="heading">How can we help?</RText>
            <RText color={rider.colors.muted}>
              {rideId
                ? "Tell us what is happening. We can see the trip you are on."
                : "Tell us what happened and we will get back to you here."}
            </RText>
          </View>
        ) : (
          messages.map((message) =>
            message.from === "you" ? (
              <View key={message.id} style={styles.mine}>
                <Text style={styles.mineText}>{message.content}</Text>
                <Text style={styles.mineTime}>{messageTime(message.createdAt)}</Text>
              </View>
            ) : (
              <View key={message.id} style={styles.theirsWrap}>
                <Text style={styles.sender}>{message.senderName ?? "Support"} · Support</Text>
                <View style={styles.theirs}>
                  <Text style={styles.theirsText}>{message.content}</Text>
                  <Text style={styles.theirsTime}>{messageTime(message.createdAt)}</Text>
                </View>
              </View>
            ),
          )
        )}

        {resolved ? (
          <View style={styles.resolved}>
            <Ionicons color={rider.colors.green} name="checkmark-circle" size={18} />
            <Text style={styles.resolvedText}>
              This chat was marked resolved. Send a message to start a new one.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      {error ? (
        <View style={styles.errorRow}>
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {error}
          </Text>
          {messages.length === 0 && !loading ? (
            <RButton onPress={() => void load(false)} size="md" title="Try again" variant="ghost" />
          ) : null}
        </View>
      ) : null}

      {messages.length === 0 && !loading ? (
        <ScrollView
          contentContainerStyle={styles.chips}
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          style={styles.chipsRow}>
          {QUICK_REPLIES.map((reply) => (
            <Pressable
              accessibilityRole="button"
              disabled={sending}
              key={reply}
              onPress={() => void send(reply)}
              style={({ pressed }) => [styles.chip, pressed ? styles.pressed : null]}>
              <Text style={styles.chipText}>{reply}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      <View style={[styles.composer, { paddingBottom: keyboardHeight > 0 ? 10 + bottomRoom : bottomRoom }]}>
        <TextInput
          accessibilityLabel="Message"
          maxLength={SUPPORT_MESSAGE_MAX}
          multiline
          onChangeText={setDraft}
          placeholder="Type a message"
          placeholderTextColor="#8C837A"
          style={styles.input}
          value={draft}
        />
        <Pressable
          accessibilityLabel="Send"
          accessibilityRole="button"
          accessibilityState={{ disabled: !draft.trim() || sending }}
          disabled={!draft.trim() || sending}
          onPress={() => void send()}
          style={({ pressed }) => [
            styles.send,
            !draft.trim() || sending ? styles.sendOff : null,
            pressed ? styles.pressed : null,
          ]}>
          {sending ? (
            <ActivityIndicator color={rider.colors.ink} />
          ) : (
            <Ionicons color={rider.colors.ink} name="send" size={20} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const bubble = { maxWidth: "82%", paddingHorizontal: 14, paddingVertical: 10 } as const;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: rider.colors.cream },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: rider.colors.line,
  },
  headerText: { flex: 1, minWidth: 0 },
  headerTitle: { fontSize: 18, lineHeight: 22 },
  messages: { flexGrow: 1, paddingHorizontal: 20, paddingVertical: 14, gap: 10 },
  loader: { marginTop: 40 },
  empty: { gap: 6, paddingTop: 24 },
  mine: { ...bubble, alignSelf: "flex-end", borderRadius: 18, borderTopRightRadius: 4, backgroundColor: rider.colors.ink },
  mineText: { fontFamily: rider.fonts.regular, fontSize: 14, lineHeight: 20, color: rider.colors.cream },
  mineTime: { fontFamily: rider.fonts.medium, fontSize: 11, color: rider.colors.onInkMuted, alignSelf: "flex-end", marginTop: 2 },
  theirsWrap: { alignSelf: "flex-start", maxWidth: "82%", gap: 3 },
  sender: { fontFamily: rider.fonts.bold, fontSize: 12, color: rider.colors.muted },
  theirs: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderTopLeftRadius: 4,
    backgroundColor: rider.colors.card,
    borderWidth: 1,
    borderColor: rider.colors.line,
  },
  theirsText: { fontFamily: rider.fonts.regular, fontSize: 14, lineHeight: 20, color: rider.colors.ink },
  theirsTime: { fontFamily: rider.fonts.medium, fontSize: 11, color: rider.colors.muted, alignSelf: "flex-end", marginTop: 2 },
  resolved: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: rider.colors.greenSoft,
  },
  resolvedText: { flex: 1, fontFamily: rider.fonts.semibold, fontSize: 13, lineHeight: 18, color: rider.colors.green },
  errorRow: { paddingHorizontal: 20, paddingBottom: 8, gap: 8 },
  error: { fontFamily: rider.fonts.semibold, fontSize: 13, lineHeight: 18, color: rider.colors.danger },
  chipsRow: { flexGrow: 0 },
  chips: { paddingHorizontal: 20, paddingBottom: 8, gap: 8 },
  chip: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: rider.colors.ink,
    justifyContent: "center",
  },
  chipText: { fontFamily: rider.fonts.semibold, fontSize: 13, color: rider.colors.ink },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: rider.colors.line,
    backgroundColor: rider.colors.card,
  },
  input: {
    flex: 1,
    minHeight: 48,
    maxHeight: 120,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: rider.colors.ink,
    backgroundColor: rider.colors.cream,
    fontFamily: rider.fonts.regular,
    fontSize: 15,
    color: rider.colors.ink,
  },
  send: { width: 48, height: 48, borderRadius: 24, backgroundColor: rider.colors.orange, alignItems: "center", justifyContent: "center" },
  sendOff: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
});
