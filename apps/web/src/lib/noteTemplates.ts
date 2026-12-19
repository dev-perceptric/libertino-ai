'use client';
import { useSyncExternalStore } from 'react';
import {
  MAX_SECTION_HINT,
  MAX_SECTION_TITLE,
  MAX_TEMPLATE_NAME,
  MAX_TEMPLATE_SECTIONS,
  NOTE_SECTIONS,
  NOTE_STYLES,
  type NoteStyle,
  type NoteTemplate,
} from '@libertino/contracts';

// The clinician's own note templates, kept in this browser. A template holds section names and writing tips,
// never patient details, and goes along with each note request that uses it.

const STORAGE_KEY = 'scribe.templates';
// Tells other parts of this tab that the list changed (the storage event only reaches other tabs).
const CHANGED = 'scribe-templates-changed';
const NONE: NoteTemplate[] = [];

const isTemplate = (value: unknown): value is NoteTemplate => {
  const item = value as NoteTemplate | null;
  return Boolean(item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.sections));
};

let cachedRaw: string | null = null;
let cachedList: NoteTemplate[] = NONE;

// Parsed once per change, so React sees the same array until the list really changes.
export const readTemplates = (): NoteTemplate[] => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === cachedRaw) return cachedList;
  cachedRaw = raw;
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    cachedList = Array.isArray(parsed) ? parsed.filter(isTemplate) : NONE;
  } catch {
    cachedList = NONE;
  }
  return cachedList;
};

const writeTemplates = (list: NoteTemplate[]) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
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

export const useTemplates = (): NoteTemplate[] => useSyncExternalStore(subscribe, readTemplates, () => NONE);

// Trims every field to the limits the gateway accepts and drops sections with no title.
export const cleanTemplate = (template: NoteTemplate): NoteTemplate => ({
  id: template.id,
  name: template.name.trim().slice(0, MAX_TEMPLATE_NAME) || 'My template',
  sections: template.sections
    .map((section) => ({ title: section.title.trim().slice(0, MAX_SECTION_TITLE), hint: section.hint.trim().slice(0, MAX_SECTION_HINT) }))
    .filter((section) => section.title)
    .slice(0, MAX_TEMPLATE_SECTIONS),
});

export const saveTemplate = (template: NoteTemplate) => {
  const clean = cleanTemplate(template);
  const list = readTemplates();
  const exists = list.some((item) => item.id === clean.id);
  writeTemplates(exists ? list.map((item) => (item.id === clean.id ? clean : item)) : [...list, clean]);
  return clean;
};

export const deleteTemplate = (id: string) => writeTemplates(readTemplates().filter((item) => item.id !== id));

// A new template, empty or copied from a built-in note style.
export const newTemplate = (from: NoteStyle | 'blank'): NoteTemplate => {
  if (from === 'blank') return { id: crypto.randomUUID(), name: '', sections: [{ title: '', hint: '' }] };
  const name = NOTE_STYLES.find((style) => style.id === from)?.name ?? 'Note';
  return { id: crypto.randomUUID(), name: `My ${name}`, sections: NOTE_SECTIONS[from].map((title) => ({ title, hint: '' })) };
};

// The visit page's note format: a built-in style or one of the clinician's templates, as one select value.
export type NoteFormat = { kind: 'style'; style: NoteStyle } | { kind: 'template'; id: string };
export const formatValue = (format: NoteFormat) => (format.kind === 'style' ? `style:${format.style}` : `template:${format.id}`);
export const formatFrom = (value: string, fallback: NoteStyle): NoteFormat => {
  const [kind, id = ''] = value.split(':');
  if (kind === 'template' && id) return { kind: 'template', id };
  const style = NOTE_STYLES.find((item) => item.id === id)?.id;
  return { kind: 'style', style: style ?? fallback };
};
