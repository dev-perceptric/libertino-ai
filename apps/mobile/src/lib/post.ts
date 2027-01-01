import { type Creation, type Network, NETWORKS, type SocialAccount } from '@libertino/contracts';

// What a post needs before it can go out. The server checks the same things again.

export type Draft = { caption: string; accounts: string[]; creations: string[]; title: string; at: Date | null };

const NEEDS_MEDIA: readonly Network[] = ['instagram', 'tiktok', 'youtube', 'pinterest'];
const WITH_TITLE: readonly Network[] = ['youtube', 'pinterest', 'tiktok'];
export const X_LETTERS = 280;

const namesOf = (accounts: SocialAccount[]) => [...new Set(accounts.map((a) => NETWORKS[a.network]))].join(' and ');
export const placesOf = (draft: Draft, accounts: SocialAccount[]) => accounts.filter((a) => draft.accounts.includes(a.id));
export const takesTitle = (places: SocialAccount[]) => places.some((p) => WITH_TITLE.includes(p.network));
export const canPost = (c: Creation) => c.status === 'done' && c.url !== null && (c.kind === 'image' || c.kind === 'video');

// The first thing that's missing, in words. Null when it's ready to go.
export const missingFrom = (draft: Draft, accounts: SocialAccount[], media: Creation[]): string | null => {
  const places = placesOf(draft, accounts);
  if (places.length === 0) return 'Choose at least one account.';
  const bare = media.length === 0 ? places.filter((p) => NEEDS_MEDIA.includes(p.network)) : [];
  if (bare.length > 0) return `${namesOf(bare)} posts need a picture or a video.`;
  if (places.some((p) => p.network === 'youtube') && !media.some((c) => c.kind === 'video')) return 'YouTube posts need a video.';
  if (media.length === 0 && !draft.caption.trim()) return 'Write something, or add a picture or a video.';
  return null;
};

// Something people may want to know, which doesn't stop the post.
export const hintFor = (draft: Draft, accounts: SocialAccount[]): string | null =>
  placesOf(draft, accounts).some((p) => p.network === 'x') && draft.caption.length > X_LETTERS ? `X usually allows ${X_LETTERS} letters, so this may be too long there.` : null;
