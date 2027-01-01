// Posting to social networks: the plans, and what the studio page needs to show them. Shared by the gateway and the web app.

export const NETWORKS = {
  instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', facebook: 'Facebook', x: 'X', threads: 'Threads', linkedin: 'LinkedIn', pinterest: 'Pinterest', bluesky: 'Bluesky',
} as const;
export type Network = keyof typeof NETWORKS;
export const NETWORK_IDS = Object.keys(NETWORKS) as Network[];

// Everyone starts on Basic, which costs nothing a month and pays with credits. These two add posting.
export const SOCIAL_PLANS = {
  creator: { name: 'Creator', dollars: 29, accounts: 5 },
  agency: { name: 'Agency', dollars: 59, accounts: 30 },
} as const;
export type SocialPlanId = keyof typeof SOCIAL_PLANS;
// The same plans in the iPhone app, by their App Store product ids. They renew every month.
export const APPLE_PLANS: Record<SocialPlanId, string> = { creator: 'chat.libertino.plans.creator', agency: 'chat.libertino.plans.agency' };

// Only Agency can add more accounts.
export const EXTRA_ACCOUNT_DOLLARS = 3;
export const MAX_EXTRA_ACCOUNTS = 170;
// Each account brings this many posts a month, shared by all of them. One post on three accounts counts as three.
export const POSTS_PER_ACCOUNT = 100;

export const accountsIn = (plan: SocialPlanId, extra: number): number => SOCIAL_PLANS[plan].accounts + extra;
export const postsIn = (plan: SocialPlanId, extra: number): number => accountsIn(plan, extra) * POSTS_PER_ACCOUNT;
export const dollarsFor = (plan: SocialPlanId, extra: number): number => SOCIAL_PLANS[plan].dollars + extra * EXTRA_ACCOUNT_DOLLARS;

export type SocialAccount = { id: string; network: Network; name: string };

export type SocialPost = {
  id: string;
  status: 'scheduled' | 'going out' | 'finished';
  caption: string;
  at: string;
  // Where it goes, and how it went once it has gone out.
  places: { account: string; network: Network; url: string | null; problem: string | null }[];
};

export type SocialInfo = {
  // False until the server has its Post for Me key.
  open: boolean;
  card: boolean;
  // `by` is where it was bought, which is also the only place it can be changed.
  plan: { id: SocialPlanId; extra: number; periodEnd: string; renews: boolean; by: 'card' | 'apple' } | null;
  postsUsed: number;
  // Null when Post for Me couldn't be reached.
  accounts: SocialAccount[] | null;
  upcoming: SocialPost[];
};

// The posts of one stretch of the calendar. `more` when there were too many to show them all.
export type SocialPosts = { posts: SocialPost[]; more: boolean };

export type SocialPlanRequest = { plan: SocialPlanId; extra: number };
// A new plan leads to a payment page. Changing a plan someone already has answers with no address.
export type SocialPlanResponse = { url: string | null };
// Starts a plan in the iPhone app. Apple keeps the id it answers with the payment.
export type ApplePlanRequest = { plan: SocialPlanId };
// `yours` is false when the payment belongs to another Libertino account.
export type AppleReceiptAnswer = { credits: number; yours: boolean };
export type ConnectRequest = { network: Network; bluesky?: { handle: string; appPassword: string } };

export const MAX_POST_CAPTION = 5000;
export const MAX_POST_ACCOUNTS = 30;
export const MAX_POST_FILES = 10;
export const MAX_POST_TITLE = 100;
// What the app sends to post something. Sending the same `id` again never posts twice.
export type SocialPostRequest = { id: string; caption: string; accounts: string[]; creations: string[]; title?: string; at?: string };
export type SocialPostAnswer = { id: string };
// New words or another time for a post that is still waiting. Its accounts and files stay the same.
export type SocialPostChange = { caption: string; at: string };
