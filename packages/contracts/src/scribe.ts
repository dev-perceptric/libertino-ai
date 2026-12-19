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
  // The clinician's standing preferences for every note ("Write the plan as a numbered list").
  preferences?: string[];
  // A summary of this patient's earlier visits, for context only.
  background?: string;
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

// ---- Letters and forms ----

export const DOCUMENT_KINDS = [
  { id: 'work_note', name: 'Work note', hint: 'Time off work or limits on duties' },
  { id: 'school_note', name: 'School note', hint: 'Time off school, sports or gym' },
  { id: 'referral', name: 'Referral letter', hint: 'To a specialist or another clinic' },
  { id: 'instructions', name: 'Patient instructions', hint: 'After-visit summary in plain words' },
  { id: 'necessity', name: 'Letter of medical necessity', hint: 'For an insurer or an employer' },
  { id: 'custom', name: 'Other letter', hint: 'Describe what you need' },
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]['id'];
export const isDocumentKind = (value: unknown): value is DocumentKind => DOCUMENT_KINDS.some((kind) => kind.id === value);

// Patient instructions can be written in the patient's language.
export const HANDOUT_LANGUAGES = [
  'English',
  'Spanish',
  'Chinese (Simplified)',
  'Vietnamese',
  'Tagalog',
  'Arabic',
  'French',
  'Korean',
  'Russian',
  'Portuguese',
  'Haitian Creole',
  'Hindi',
] as const;
export type HandoutLanguage = (typeof HANDOUT_LANGUAGES)[number];
export const isHandoutLanguage = (value: unknown): value is HandoutLanguage => HANDOUT_LANGUAGES.some((language) => language === value);

export const MAX_DOCUMENT_INSTRUCTIONS = 1_000;
export const MAX_RECIPIENT_CHARS = 120;

export type DocumentRequest = {
  kind: DocumentKind;
  // The visit's note, as plain text.
  note: string;
  specialty: Specialty;
  recipient?: string;
  instructions?: string;
  language?: HandoutLanguage;
};

export type DocumentEvent = { type: 'text'; text: string } | { type: 'done' } | { type: 'error'; code: 'provider_failed' };

// Fillable PDF forms: the PDF stays in the browser. Only the names, types and choices of its fields are sent, and
// the gateway answers with a value for the fields the visit can fill.
export const MAX_FORM_FIELDS = 200;
export const MAX_FIELD_NAME_CHARS = 120;
export const MAX_FIELD_OPTIONS = 50;
export const MAX_FIELD_VALUE_CHARS = 2_000;
export const MAX_FORM_PDF_BYTES = 10 * 1024 * 1024;

export type FormField = { name: string; type: 'text' | 'checkbox' | 'choice'; options?: string[] };
export type FormFillRequest = { note: string; specialty: Specialty; fields: FormField[] };
export type FormFillResponse = { values: Record<string, string | boolean> };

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

// ---- Freed-style helpers: preferences, edits, pre-visit summaries and visit levels ----

// Standing preferences, saved in the browser and sent with every note.
export const MAX_PREFERENCES = 20;
export const MAX_PREFERENCE_CHARS = 200;
// A pre-visit summary sent along with a note.
export const MAX_BACKGROUND_CHARS = 4_000;

// "Edit with AI": a change asked for in plain words. The whole note comes back with the same sections.
export const MAX_EDIT_REQUEST_CHARS = 500;
export type NoteEditRequest = { note: string; sections: string[]; request: string; specialty: Specialty };

// "Learn from my edits": the note as written and as the clinician changed it. Up to 3 preferences come back.
export const MAX_LEARNED_PREFERENCES = 3;
export type LearnRequest = { before: string; after: string; specialty: Specialty };
export type LearnResponse = { preferences: string[] };

// Pre-visit summary: up to 3 earlier notes for the same patient, newest first.
export const MAX_PRIOR_NOTES = 3;
export type PriorNote = { date: string; note: string };
export type PrevisitRequest = { notes: PriorNote[]; specialty: Specialty; reason?: string };

// Office visit level (E/M). Short descriptions are Libertino's own wording.
export const EM_CODES = [
  { code: '99202', patient: 'new', level: 'Straightforward' },
  { code: '99203', patient: 'new', level: 'Low' },
  { code: '99204', patient: 'new', level: 'Moderate' },
  { code: '99205', patient: 'new', level: 'High' },
  { code: '99211', patient: 'established', level: 'Minimal' },
  { code: '99212', patient: 'established', level: 'Straightforward' },
  { code: '99213', patient: 'established', level: 'Low' },
  { code: '99214', patient: 'established', level: 'Moderate' },
  { code: '99215', patient: 'established', level: 'High' },
] as const;
export type EmCode = (typeof EM_CODES)[number]['code'];
export const isEmCode = (value: unknown): value is EmCode => EM_CODES.some((item) => item.code === value);
// "Established patient, moderate complexity"
export const emDescription = (code: EmCode): string => {
  const item = EM_CODES.find((entry) => entry.code === code);
  if (!item) return '';
  const who = item.patient === 'new' ? 'New patient' : 'Established patient';
  return item.code === '99211' ? `${who}, minimal visit` : `${who}, ${item.level.toLowerCase()} complexity`;
};
export type EmLevel = { code: EmCode; description: string; why?: string };
export type EmRequest = { note: string; specialty: Specialty; patient: 'new' | 'established' };
export type EmResponse = { em: EmLevel | null };
