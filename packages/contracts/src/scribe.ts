import type { BillingPeriod } from './billing.ts';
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

// Visits: the browser records in short parts, the gateway turns each part into text, then writes the note.
// Audio, transcripts and notes are never stored on the server.

export const SCRIBE_FREE_NOTES_PER_MONTH = 20;
// One recorded part. About 30 seconds of speech is well under this.
export const MAX_SEGMENT_BYTES = 5 * 1024 * 1024;
// About three hours of talk. Longer visits are cut from the start.
export const MAX_TRANSCRIPT_CHARS = 120_000;
// Anything the clinician types to add to the note (exam findings, vitals).
export const MAX_CLINICIAN_NOTES_CHARS = 8_000;

export type NoteRequest = {
  transcript: string;
  noteStyle: NoteStyle;
  specialty: Specialty;
  clinicianNotes?: string;
};

export type NoteEvent =
  | { type: 'text'; text: string }
  // limit is null on a paid plan: notes are unlimited.
  | { type: 'done'; used: number; limit: number | null }
  | { type: 'error'; code: 'provider_failed' };

export type ScribeUsage = { used: number; limit: number | null; resetsAt: string };

// Paid plans. Prices match the homepage. Team is priced per seat, and the person who buys it takes one seat.
export type PaidScribePlan = Exclude<ScribePlan, 'free'>;
export const PAID_SCRIBE_PLANS = ['pro', 'team'] as const satisfies readonly PaidScribePlan[];
export const SCRIBE_PRICE_CENTS: Record<PaidScribePlan, Record<BillingPeriod, number>> = {
  pro: { month: 5900, year: 56400 },
  team: { month: 6900, year: 66000 },
};
// Pro starts with a free week, once per account.
export const SCRIBE_TRIAL_DAYS = 7;
export const MIN_TEAM_SEATS = 2;
export const MAX_TEAM_SEATS = 50;

export type ScribeCheckoutRequest = { plan: PaidScribePlan; period: BillingPeriod; seats?: number };

export type ScribeBilling = {
  plan: ScribePlan;
  // owner: pays for the plan. member: has a seat on someone else's Team plan.
  role?: 'owner' | 'member';
  periodEnd?: string;
  renews?: boolean;
  trialing?: boolean;
  seats?: number;
  // A free week is still open to this account.
  trialOpen: boolean;
  // Card checkout is switched on.
  card: boolean;
};

export type TeamMember = { email: string; joined: boolean };
export type TeamInfo = { seats: number; members: TeamMember[] };
