// The studio: pictures, videos, voices, songs and edits, paid with credits. Shared by the gateway and the web app.

// One credit is one US cent. Credits never expire and there are no free ones.
export const CREDIT_AMOUNTS = [5, 10, 25, 50] as const;
export type CreditAmount = (typeof CREDIT_AMOUNTS)[number];
export const CREDITS_PER_DOLLAR = 100;
// The same packs in the iPhone app, by their App Store product ids.
export const APPLE_PRODUCTS: Record<CreditAmount, string> = {
  5: 'chat.libertino.credits.500', 10: 'chat.libertino.credits.1000', 25: 'chat.libertino.credits.2500', 50: 'chat.libertino.credits.5000',
};

// What a creation costs in credits: the model's own price times this, rounded up.
export const MARKUP = 1.8;
const CENTS_PER_DOLLAR = 100;
// Keeps 0.1 * 1.8 * 100 at 18 instead of 19: floating point leaves a crumb above the whole number.
const CRUMB = 1e-9;
export const creditsFor = (costUsd: number): number => Math.max(1, Math.ceil(costUsd * MARKUP * CENTS_PER_DOLLAR - CRUMB));

export const CREATION_KINDS = ['image', 'video', 'voice', 'song'] as const;
export type CreationKind = (typeof CREATION_KINDS)[number];
export type CreationStatus = 'working' | 'done' | 'failed';

// Files are kept this long, then deleted from the server.
export const KEEP_DAYS = 30;

export type Creation = {
  id: string;
  kind: CreationKind;
  // How it came to be: made by a model, cut together in the editor, or brought in by its owner.
  source: 'model' | 'editor' | 'upload';
  model: string | null;
  status: CreationStatus;
  credits: number;
  // Set when it failed and the credits went back.
  refunded: boolean;
  // Set once it is done. Anyone who has the link can open the file.
  url: string | null;
  mime: string | null;
  seconds: number | null;
  width: number | null;
  height: number | null;
  // Plain words to show when it failed.
  problem: string | null;
  createdAt: string;
  expiresAt: string;
};

export type StudioInfo = {
  // False until the server has its OpenRouter key.
  open: boolean;
  credits: number;
  card: boolean;
  crypto: boolean;
  // The address to paste into ChatGPT, Claude and other apps.
  connectUrl: string;
};

// One change to the balance. What was made is known until its creation is deleted.
export type CreditLine = {
  id: string;
  kind: 'purchase' | 'spend' | 'refund' | 'reversal';
  // Below zero when credits went out.
  credits: number;
  at: string;
  made: { kind: CreationKind; source: Creation['source']; model: string | null } | null;
  way: 'card' | 'crypto' | 'apple' | null;
};

export const USAGE_DAYS = 30;
// `used` holds what was spent over the last USAGE_DAYS, by the hour, so each person can see it in their own days. Things that
// failed and gave their credits back aren't in it.
export type CreditHistory = { lines: CreditLine[]; next: string | null; used: { at: string; credits: number }[] };

export type CreationList = { creations: Creation[]; next: string | null };

// What the phone app shows about a model, so it only offers choices the model has.
export type StudioModelInfo = {
  id: string;
  kind: CreationKind;
  name: string;
  maker: string;
  about: string;
  // Credits for the smallest ordinary request. Null for voices, which are priced by their words.
  from: number | null;
  keepsNothing: boolean;
  isDefault: boolean;
  resolutions: string[];
  aspects: string[];
  qualities: string[];
  seconds: number[];
  voices: string[];
  sound: boolean;
  // Pictures it can work from. A video starts from its one picture.
  maxPictures: number;
  needsPicture: boolean;
};
export type ModelList = { models: StudioModelInfo[] };

// What the phone app sends to make something, or to ask what it would cost.
export type MakeRequest =
  | { kind: 'image'; prompt: string; model?: string; aspect?: string; resolution?: string; quality?: string; pictures?: string[] }
  | { kind: 'video'; prompt: string; model?: string; aspect?: string; resolution?: string; seconds?: number; sound?: boolean; pictures?: string[] }
  | { kind: 'voice'; prompt: string; model?: string; voice?: string }
  | { kind: 'song'; prompt: string; model?: string };
// The app names each thing it makes, so asking again after a lost connection finds the first one and costs nothing more.
export type MakeBody = MakeRequest & { id?: string };
export type QuoteAnswer = { model: string | null; credits: number };
export type MakeAnswer = { creation: Creation; creditsLeft: number };
export const MAX_PROMPT: Record<CreationKind, number> = { image: 6000, video: 6000, voice: 10_000, song: 6000 };
