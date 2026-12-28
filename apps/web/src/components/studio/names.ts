import type { Creation, CreationKind } from '@libertino/contracts';

const NAMES: Record<CreationKind, string> = { image: 'Picture', video: 'Video', voice: 'Voice', song: 'Song' };

// What to call something that was made, edited or brought in.
export const nameOf = ({ kind, source }: Pick<Creation, 'kind' | 'source'>): string =>
  source === 'upload' ? `Your ${NAMES[kind].toLowerCase()}` : source === 'editor' ? `Edited ${NAMES[kind].toLowerCase()}` : NAMES[kind];

// "google/veo-3.1-lite" reads as "veo 3.1 lite".
export const modelName = (model: string | null | undefined): string | null => model?.split('/').at(-1)?.replaceAll('-', ' ') ?? null;
