import { CREDITS_PER_DOLLAR, type Creation, type CreationKind, type CreditLine } from '@libertino/contracts';

export const KINDS: readonly CreationKind[] = ['image', 'video', 'voice', 'song'];
export const ICONS: Record<CreationKind, string> = { image: 'picture', video: 'play', voice: 'mic', song: 'spark' };
export const NAMES: Record<CreationKind, string> = { image: 'Picture', video: 'Video', voice: 'Voice', song: 'Song' };
export const MANY: Record<CreationKind, string> = { image: 'pictures', video: 'videos', voice: 'voices', song: 'songs' };
export const isKind = (value: unknown): value is CreationKind => KINDS.includes(value as CreationKind);

export const nameOf = ({ kind, source }: Pick<Creation, 'kind' | 'source'>): string =>
  source === 'upload' ? `Your ${NAMES[kind].toLowerCase()}` : source === 'editor' ? `Edited ${NAMES[kind].toLowerCase()}` : NAMES[kind];
// "google/veo-3.1-lite" reads as "veo 3.1 lite".
export const modelName = (model: string | null | undefined): string | null => model?.split('/').at(-1)?.replaceAll('-', ' ') ?? null;

export const count = (n: number): string => n.toLocaleString('en-US');
export const credits = (n: number): string => `${count(n)} ${n === 1 ? 'credit' : 'credits'}`;
export const dollars = (n: number): string => `$${(n / CREDITS_PER_DOLLAR).toFixed(2)}`;
export const day = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
export const moment = (at: string | Date): string => new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export const priceOf = (c: Creation): string => (c.refunded ? 'Credits returned' : c.credits > 0 ? credits(c.credits) : 'No credits used');
export const lineTitle = ({ kind, made }: CreditLine): string => {
  if (kind === 'purchase') return 'Credits added';
  if (kind === 'reversal') return 'Payment refunded';
  const what = made ? nameOf(made) : 'Something you made';
  return kind === 'refund' ? `${what}, credits returned` : what;
};
