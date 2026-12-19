// The scribe's account settings, shared by the gateway (which checks them) and the web app (which asks for them).

export const SPECIALTIES = [
  'Family medicine',
  'Internal medicine',
  'Pediatrics',
  'Psychiatry',
  'Psychology and therapy',
  'Urgent care',
  'Emergency medicine',
  'Physical therapy',
  'Cardiology',
  'Dermatology',
  'Obstetrics and gynecology',
  'Orthopedics',
  'Neurology',
  'Chiropractic',
  'Dentistry',
  'Veterinary',
  'Other',
] as const;
export type Specialty = (typeof SPECIALTIES)[number];

export const NOTE_STYLES = [
  { id: 'soap', name: 'SOAP', hint: 'Subjective, Objective, Assessment and Plan' },
  { id: 'hp', name: 'History and physical', hint: 'A full note for new patients' },
  { id: 'progress', name: 'Progress note', hint: 'A short follow-up note' },
  { id: 'dap', name: 'DAP', hint: 'Data, Assessment and Plan, for therapy' },
  { id: 'summary', name: 'Plain summary', hint: 'A few paragraphs, no headings' },
] as const;
export type NoteStyle = (typeof NOTE_STYLES)[number]['id'];

export const isSpecialty = (value: unknown): value is Specialty =>
  typeof value === 'string' && (SPECIALTIES as readonly string[]).includes(value);

export const isNoteStyle = (value: unknown): value is NoteStyle =>
  typeof value === 'string' && NOTE_STYLES.some((style) => style.id === value);

export const SCRIBE_PLANS = ['free', 'pro', 'team'] as const;
export type ScribePlan = (typeof SCRIBE_PLANS)[number];

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_NAME_LENGTH = 80;
