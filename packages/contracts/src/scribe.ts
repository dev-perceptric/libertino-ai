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

// The sections each built-in note style is written in, in order. The web app splits the note on these headings.
export const NOTE_SECTIONS: Record<NoteStyle, readonly string[]> = {
  soap: ['Subjective', 'Objective', 'Assessment', 'Plan'],
  hp: [
    'Chief complaint',
    'History of present illness',
    'Past medical history',
    'Medications',
    'Allergies',
    'Social history',
    'Family history',
    'Review of systems',
    'Physical exam',
    'Assessment',
    'Plan',
  ],
  progress: ['Interval history', 'Exam', 'Assessment', 'Plan'],
  dap: ['Data', 'Assessment', 'Plan'],
  summary: ['Summary'],
};

// Templates: the clinician's own note layout. Saved in their browser, sent along with each note request.
export const MAX_TEMPLATE_NAME = 60;
export const MAX_TEMPLATE_SECTIONS = 20;
export const MAX_SECTION_TITLE = 60;
export const MAX_SECTION_HINT = 300;

// hint: how this section should be written, in the clinician's words ("bullets", "include ROS negatives").
export type TemplateSection = { title: string; hint: string };
export type NoteTemplate = { id: string; name: string; sections: TemplateSection[] };

export type NoteRequest = {
  transcript: string;
  noteStyle: NoteStyle;
  specialty: Specialty;
  clinicianNotes?: string;
  // When set, the note follows these sections instead of the note style's.
  template?: { name: string; sections: TemplateSection[] };
};

// ICD-10-CM codes. Every code the gateway returns is on the CMS list of billable codes for this year.
export const MAX_SUGGESTED_CODES = 8;
export const MAX_CODE_SEARCH_RESULTS = 20;
// The note text sent to /scribe/codes. A long H&P is well under this.
export const MAX_CODES_NOTE_CHARS = 40_000;

// code is written with its dot, like "J02.9". why: the part of the note that supports it (suggestions only).
export type IcdCode = { code: string; description: string; why?: string };
export type CodesRequest = { note: string; specialty: Specialty };
export type CodesResponse = { codes: IcdCode[] };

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
