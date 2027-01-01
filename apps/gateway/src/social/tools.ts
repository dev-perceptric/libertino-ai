import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { accountsIn, MAX_POST_ACCOUNTS, MAX_POST_CAPTION, MAX_POST_FILES, MAX_POST_TITLE, NETWORK_IDS, NETWORKS, postsIn, SOCIAL_PLANS, type Network, type SocialPost } from '@libertino/contracts';
import { z } from 'zod4';
import type { Social } from './social.js';

// What ChatGPT, Claude and the others can do with someone's social pages. Accounts are connected on the studio page,
// where the person is signed in themselves.

export const SOCIAL_INSTRUCTIONS = [
  'It can also post what was made to the person’s own social pages, which comes with the Creator and Agency plans. Call list_accounts to see their pages.',
  'Posts are public. Before post_to_social, always show the person the exact caption, which accounts it goes to and when, and wait for a clear yes to that post.',
  'For a scheduled post, use the person’s own time zone, and ask if you don’t know it. Fit the caption to each network: X allows about 280 letters, and Instagram and TikTok like a few hashtags.',
].join('\n');

const SHORT = 80;
const MAX_LISTED = 25;

const say = (text: string): CallToolResult => ({ content: [{ type: 'text', text }] });
const short = (words: string): string => (words.length > SHORT ? `${words.slice(0, SHORT)}…` : words).replace(/\s+/g, ' ');
const place = (p: { name: string; network: Network }): string => `${NETWORKS[p.network]} (${p.name})`;

const lineOf = (p: SocialPost): string => {
  const where = p.places.map((x) => `${place({ name: x.account, network: x.network })}${x.url ? ` ${x.url}` : x.problem ? ` didn’t work: ${x.problem}` : ''}`).join('; ');
  return `${p.id}: ${p.status}, ${p.at}. ${where}. “${short(p.caption)}”`;
};

type Answer = (work: () => Promise<CallToolResult>) => Promise<CallToolResult>;

export const registerSocial = (server: McpServer, social: Social, userId: string, answer: Answer): void => {
  const reads = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };

  server.registerTool('list_accounts', {
    title: 'See your social pages',
    description: 'Lists the social accounts that are connected, how many posts are left this month, and where to connect more.',
    inputSchema: z.object({}), annotations: reads,
  }, () => answer(async () => {
    const { plan, accounts, used } = await social.accounts(userId);
    if (!plan) return say(`Posting is part of the ${SOCIAL_PLANS.creator.name} and ${SOCIAL_PLANS.agency.name} plans, and this account doesn’t have one yet. Everything else in Libertino works without it.`);
    const list = accounts.map((a) => `${a.id}: ${place(a)}`).join('\n');
    return say(`${list || 'No accounts are connected yet.'}\n${accounts.length} of ${accountsIn(plan.id, plan.extra)} accounts and ${used} of ${postsIn(plan.id, plan.extra)} posts used this month. Accounts are connected and removed on the Social page of the person’s Libertino account.`);
  }));

  // Claude's directory wants descriptions to say only what a tool does. Asking before each post is in the instructions.
  server.registerTool('post_to_social', {
    title: 'Post to social pages',
    description: 'Posts pictures, videos or words to the person’s own social accounts, now or at a set time. Posts are public and can’t be taken back from here.',
    inputSchema: z.object({
      caption: z.string().max(MAX_POST_CAPTION).describe('The words of the post, exactly as the person approved them'),
      accounts: z.array(z.string()).min(1).max(MAX_POST_ACCOUNTS).describe('Ids of connected social accounts'),
      creations: z.array(z.string()).max(MAX_POST_FILES).optional().describe('Ids of the finished pictures or videos to post, in order. Instagram, TikTok, YouTube and Pinterest always need one.'),
      at: z.iso.datetime({ offset: true }).optional().describe('When to post, with the person’s time zone, such as 2027-01-05T09:00:00-05:00. Leave it out to post now.'),
      title: z.string().max(MAX_POST_TITLE).optional().describe('For YouTube, Pinterest and TikTok'),
      placement: z.enum(['timeline', 'reels', 'stories']).optional().describe('For Instagram and Facebook'),
      captions: z.partialRecord(z.enum(NETWORK_IDS as [Network, ...Network[]]), z.string().max(MAX_POST_CAPTION)).optional().describe('Another caption for one network, such as {"x": "A shorter one"}'),
    }),
    // A public post can’t be taken back from here, so apps should ask before each one.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, (a) => answer(async () => {
    const sent = await social.post(userId, a);
    const where = sent.places.map(place).join(', ');
    return say(sent.at ? `Scheduled for ${sent.at.toISOString()}: ${where}. Its id is ${sent.id}, and cancel_post can stop it before then.` : `On its way to ${where}. Its id is ${sent.id}. Look at list_posts in a minute for the links. Don’t post it again.`);
  }));

  server.registerTool('list_posts', {
    title: 'See your posts',
    description: 'Lists the newest posts made here: what is scheduled, what went out with its link, and what a network turned down and why.',
    inputSchema: z.object({ limit: z.number().int().min(1).max(MAX_LISTED).default(10) }), annotations: reads,
  }, ({ limit }) => answer(async () => {
    const posts = await social.posts(userId, limit);
    return say(posts.length > 0 ? posts.map(lineOf).join('\n') : 'Nothing has been posted from here yet.');
  }));

  server.registerTool('cancel_post', {
    title: 'Cancel a scheduled post',
    description: 'Stops a scheduled post before it goes out. A post that is already public can only be deleted on the network itself.',
    inputSchema: z.object({ id: z.string().describe('The id of a scheduled post') }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, ({ id }) => answer(async () => {
    await social.cancel(userId, id);
    return say('That post is cancelled and won’t go out.');
  }));

  server.registerTool('see_numbers', {
    title: 'See how posts are doing',
    description: 'Shows the newest posts of one connected account with the numbers its network shares, such as views, likes and comments. Some take up to two days to appear.',
    inputSchema: z.object({ account: z.string().describe('The id of a connected social account'), limit: z.number().int().min(1).max(MAX_LISTED).default(10) }), annotations: reads,
  }, ({ account, limit }) => answer(async () => {
    const posts = await social.numbers(userId, account, limit);
    const lines = posts.map((p) => `${p.at ?? ''} “${short(p.caption)}” ${p.url}\n  ${Object.entries(p.metrics).map(([name, n]) => `${name} ${n}`).join(', ') || 'no numbers yet'}`);
    return say(lines.join('\n') || 'There are no posts on that account yet.');
  }));
};
