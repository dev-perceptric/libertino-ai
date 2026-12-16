import type { ChatSummary } from './vault';

export type ChatGroup = { label: string; items: ChatSummary[] };

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;

const startOfDay = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const labelFor = (updatedAt: number, today: number): string => {
  if (updatedAt >= today) return 'Today';
  if (updatedAt >= today - DAY_MS) return 'Yesterday';
  if (updatedAt >= today - WEEK_DAYS * DAY_MS) return 'Last 7 days';
  return 'Older';
};

const ORDER = ['Today', 'Yesterday', 'Last 7 days', 'Older'];

export const groupChats = (chats: ChatSummary[], now: number, query: string): ChatGroup[] => {
  const today = startOfDay(now);
  const q = query.trim().toLowerCase();
  const matching = chats.filter((c) => !q || c.title.toLowerCase().includes(q));
  return ORDER.map((label) => ({ label, items: matching.filter((c) => labelFor(c.updatedAt, today) === label) })).filter(
    (g) => g.items.length > 0,
  );
};
