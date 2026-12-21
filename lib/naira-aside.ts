import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";

import { markNairaSent, type NairaStatus } from "@/lib/api";
import { patchCached } from "@/lib/cached-query";
import { NAIRA_KEY } from "@/lib/naira-deposit";

/**
 * Deposits the rider tapped "I've sent it" on (Timi, 21 Dec 2026): Add money starts fresh next time, never the same
 * amount again. The server is told (it then lets a new deposit start); kept on the phone too, so a failed tell is sent
 * again before the next deposit and the old one never shows meanwhile. Naira that did go to it still lands.
 */
const KEY = "wheelers.naira.aside";
const KEEP_MS = 24 * 3600_000;
type Entry = { until: number; told: boolean };

let aside: Record<string, Entry> = {};
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function load(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const kept = raw ? (JSON.parse(raw) as Record<string, Entry>) : {};
      const t = Date.now();
      for (const [id, e] of Object.entries(kept)) if (e && e.until > t && !aside[id]) aside[id] = e;
      listeners.forEach((l) => l());
    })
    .catch(() => undefined);
  return loading;
}

function save(): void {
  const t = Date.now();
  aside = Object.fromEntries(Object.entries(aside).filter(([, e]) => e.until > t));
  void AsyncStorage.setItem(KEY, JSON.stringify(aside)).catch(() => undefined);
}

async function tell(accessToken: string, id: string): Promise<void> {
  try {
    await markNairaSent({ accessToken, id });
    if (aside[id]) aside[id].told = true;
    save();
  } catch {
    // sent again before the next deposit
  }
}

export function isNairaAside(id: string): boolean {
  const e = aside[id];
  return Boolean(e && e.until > Date.now());
}

/** Re-renders once the phone's list is read. */
export function useNairaAside(): void {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    void load();
    return () => {
      listeners.delete(l);
    };
  }, []);
}

/** "I've sent it": hidden from Add money at once, the server told. */
export async function setNairaAside(accessToken: string | null, id: string, expiresAt: string): Promise<void> {
  await load();
  const end = Date.parse(expiresAt);
  aside[id] = { until: (Number.isFinite(end) ? end : Date.now()) + KEEP_MS, told: false };
  save();
  patchCached(NAIRA_KEY, (data) => {
    const st = data as NairaStatus | null;
    return st && st.enabled && st.order?.id === id ? { ...st, order: null } : st;
  });
  if (accessToken) await tell(accessToken, id);
}

/** Before a new deposit: any tell that failed goes again. */
export async function tellNairaAside(accessToken: string): Promise<void> {
  await load();
  const t = Date.now();
  await Promise.all(Object.entries(aside).filter(([, e]) => !e.told && e.until > t).map(([id]) => tell(accessToken, id)));
}
