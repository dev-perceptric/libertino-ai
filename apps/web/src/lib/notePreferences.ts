'use client';
import { useSyncExternalStore } from 'react';
import { MAX_PREFERENCE_CHARS, MAX_PREFERENCES } from '@libertino/contracts';

// The clinician's standing preferences for every note ("Write the plan as a numbered list"), kept in this
// browser and sent with each note. They come from Settings, from Edit with AI and from learning their edits.

const STORAGE_KEY = 'scribe.preferences';
// Tells other parts of this tab that the list changed (the storage event only reaches other tabs).
const CHANGED = 'scribe-preferences-changed';
const NONE: readonly string[] = [];

// One line, trimmed and capped.
export const cleanPreference = (text: string) => text.replaceAll('\n', ' ').replaceAll('\r', ' ').trim().slice(0, MAX_PREFERENCE_CHARS);

// The same preference typed twice, ignoring case and a final period, counts once.
const sameKey = (text: string) => text.toLowerCase().replace(/\.$/, '');

// Reads the stored list, dropping anything that isn't a short line of text.
export const parsePreferences = (raw: string | null): string[] => {
  try {
    const stored: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((item): item is string => typeof item === 'string')
      .map(cleanPreference)
      .filter(Boolean)
      .slice(0, MAX_PREFERENCES);
  } catch {
    return [];
  }
};

// Adds new preferences to the end, skipping ones already there, up to the limit.
export const withPreferences = (current: readonly string[], added: readonly string[]): string[] =>
  added
    .map(cleanPreference)
    .filter(Boolean)
    .reduce<string[]>((list, item) => (list.some((have) => sameKey(have) === sameKey(item)) ? list : [...list, item]), [...current])
    .slice(0, MAX_PREFERENCES);

let cachedRaw: string | null | undefined;
let cached: readonly string[] = NONE;

const read = (): readonly string[] => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parsePreferences(raw);
  }
  return cached;
};

export const savePreferences = (list: readonly string[]) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  window.dispatchEvent(new Event(CHANGED));
};

export const addPreferences = (added: readonly string[]) => savePreferences(withPreferences(read(), added));

const subscribe = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
};

export const usePreferences = (): readonly string[] => useSyncExternalStore(subscribe, read, () => NONE);
