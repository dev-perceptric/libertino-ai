import { expect, it } from 'vitest';
import { groupChats } from './chatGroups';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = new Date(2026, 11, 16, 15, 0).getTime();
const at = (ms: number, id: string, title = id) => ({ id, title, updatedAt: ms });

it('groups chats by day, newest first, and drops empty groups', () => {
  const chats = [at(now - HOUR, 'a'), at(now - DAY, 'b'), at(now - 3 * DAY, 'c'), at(now - 30 * DAY, 'd')];
  expect(groupChats(chats, now, '')).toEqual([
    { label: 'Today', items: [chats[0]] },
    { label: 'Yesterday', items: [chats[1]] },
    { label: 'Last 7 days', items: [chats[2]] },
    { label: 'Older', items: [chats[3]] },
  ]);
});

it('filters by title, ignoring case', () => {
  const chats = [at(now, 'a', 'Heist story'), at(now, 'b', 'Lease question')];
  expect(groupChats(chats, now, 'HEIST')).toEqual([{ label: 'Today', items: [chats[0]] }]);
});
