import { Alert } from "react-native";

/**
 * The Stay online popups (Timi, 1 Jan 2027: small popups, one at a time, app look; design "Stay online popups").
 * Any code asks for one and waits for the answer; components/stay-online-popup.tsx, mounted once at the root,
 * draws it. With no host mounted (a test, an odd screen), a plain system alert asks instead.
 */
export type PopupIcon = "online" | "location" | "bell" | "battery" | "check" | "locationOff";

export type PopupSpec = {
  icon: PopupIcon;
  title: string;
  /** Left out: the title alone. */
  body?: string;
  primary: string;
  /** The quiet second button ("Not now"); left out where the popup must lead on (Apple, before its prompts). */
  secondary?: string;
  /** The dots on top: this popup's place in the setup. */
  step?: { at: number; of: number };
  /** The finished look (green tick). */
  done?: boolean;
};

type Host = (spec: PopupSpec) => Promise<boolean>;
let host: Host | null = null;

/** The root component registers here; returns the unregister. */
export function setPopupHost(next: Host | null): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

/** Shows one popup; true for the main button, false for the second one or a dismiss. */
export function showPopup(spec: PopupSpec): Promise<boolean> {
  if (host) return host(spec);
  return new Promise((resolve) => {
    const buttons: { text: string; style?: "cancel"; onPress: () => void }[] = [];
    if (spec.secondary) buttons.push({ text: spec.secondary, style: "cancel", onPress: () => resolve(false) });
    buttons.push({ text: spec.primary, onPress: () => resolve(true) });
    Alert.alert(spec.title, spec.body, buttons, { cancelable: Boolean(spec.secondary), onDismiss: () => resolve(false) });
  });
}
