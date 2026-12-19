'use client';
import { useSyncExternalStore } from 'react';
import { isEhrPreset, presetFormat, type Bullet, type EhrFormat, type EhrPresetId, type HeadingStyle, type Spacing } from './ehrExport';

// How this clinician's notes are copied and exported: an EHR preset and its options, kept in this browser.

export type EhrSettings = { preset: EhrPresetId; format: EhrFormat };

const STORAGE_KEY = 'scribe.ehr';
// Tells other parts of this tab that the settings changed (the storage event only reaches other tabs).
const CHANGED = 'scribe-ehr-changed';

export const DEFAULT_EHR: EhrSettings = { preset: 'generic', format: presetFormat('generic') };

const HEADINGS: readonly HeadingStyle[] = ['caps', 'colon', 'plain'];
const SPACINGS: readonly Spacing[] = ['blank', 'tight'];
const BULLETS: readonly Bullet[] = ['-', '*'];

const pick = <T,>(allowed: readonly T[], value: unknown, fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);

// Reads stored settings, falling back field by field so an old or damaged value never breaks copying.
export const parseEhrSettings = (raw: string | null): EhrSettings => {
  try {
    const stored = JSON.parse(raw ?? 'null') as { preset?: unknown; format?: Partial<Record<keyof EhrFormat, unknown>> } | null;
    if (!stored || !isEhrPreset(stored.preset)) return DEFAULT_EHR;
    const base = presetFormat(stored.preset);
    const format = stored.format ?? {};
    return {
      preset: stored.preset,
      format: {
        heading: pick(HEADINGS, format.heading, base.heading),
        spacing: pick(SPACINGS, format.spacing, base.spacing),
        bullet: pick(BULLETS, format.bullet, base.bullet),
        plain: typeof format.plain === 'boolean' ? format.plain : base.plain,
        includeCodes: typeof format.includeCodes === 'boolean' ? format.includeCodes : base.includeCodes,
      },
    };
  } catch {
    return DEFAULT_EHR;
  }
};

let cachedRaw: string | null | undefined;
let cached: EhrSettings = DEFAULT_EHR;

const read = (): EhrSettings => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parseEhrSettings(raw);
  }
  return cached;
};

export const saveEhrSettings = (settings: EhrSettings) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  window.dispatchEvent(new Event(CHANGED));
};

const subscribe = (onChange: () => void) => {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
};

export const useEhrSettings = (): EhrSettings => useSyncExternalStore(subscribe, read, () => DEFAULT_EHR);
