"use client";

import { useSyncExternalStore } from "react";

const ENCOURAGEMENT_KEY = "lujie-careerkit:encouragement-mode:v1";
const ENCOURAGEMENT_EVENT = "lujie-careerkit:encouragement-mode-change";
let fallback = false;

function subscribe(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(ENCOURAGEMENT_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(ENCOURAGEMENT_EVENT, onStoreChange);
  };
}

function read(): boolean {
  try {
    const stored = window.localStorage.getItem(ENCOURAGEMENT_KEY);
    return stored === null ? fallback : stored === "true";
  } catch {
    return fallback;
  }
}

export function writeEncouragementMode(enabled: boolean) {
  fallback = enabled;
  try {
    window.localStorage.setItem(ENCOURAGEMENT_KEY, String(enabled));
  } catch {
    // The preference stays active for this session when storage is unavailable.
  }
  window.dispatchEvent(new Event(ENCOURAGEMENT_EVENT));
}

export function useEncouragementMode(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
