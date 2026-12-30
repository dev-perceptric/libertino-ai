# Listing Libertino in ChatGPT and Claude

Two addresses, one Libertino account:

| Address | What it has | Where it's used |
|---|---|---|
| `https://api.libertino.chat/mcp` | Every tool | ChatGPT, and Claude as a custom connector |
| `https://api.libertino.chat/mcp/social` | Editing, transcripts and posting. Nothing made with AI | Claude's connector directory |

## Sign-in (Clerk)

Apps find the sign-in through `/.well-known/oauth-protected-resource/mcp`, which names Clerk. **Publish CIMD support** was turned on in Clerk on December 30, 2026, and Claude signs in with it. If an app is turned away with `invalid_client`, look at **Client admission** on the same page.

1. Open Clerk's production instance, then **OAuth applications → Settings → Client onboarding**.
2. Turn on **Publish CIMD support**. ChatGPT supports it, and Clerk prefers it to DCR, which lets anyone create clients without a trail. Turn on **Publish DCR support** only if an app you need can't use CIMD.
3. Check it: `curl -s https://clerk.libertino.chat/.well-known/oauth-authorization-server` should now show `client_id_metadata_document_supported: true`.
4. Connect from ChatGPT and from Claude, and call `get_balance` in each.

If ChatGPT needs a fixed client instead: **OAuth applications → Add application**, name it ChatGPT, give it the scopes `openid profile offline_access`, and add the redirect address shown on the plugin's page at OpenAI. The client ID goes in the plugin. The secret goes only in OpenAI's dashboard, never in the ZIP or in this repository.

## Rules the connector keeps

- No prices for credits or plans, and no links to a checkout, in anything a tool says (OpenAI guideline 5.1).
- Every tool has a title and says `readOnlyHint`, `destructiveHint` and `openWorldHint`. `post_to_social` is destructive, because a public post can't be taken back.
- Tests in `apps/gateway/src/studio/connect.test.ts` and `apps/gateway/src/social/social.test.ts` hold both.

## Still open

- **Age.** OpenAI asks that plugins suit people aged 13 to 17, and our terms are 18+. Ask OpenAI before submitting. Don't change the terms for this without a lawyer.
- **Claude and AI media.** Anthropic's directory policy (4B) doesn't accept tools that make pictures, video or audio with AI unless it agrees in writing. So Claude's directory gets `/mcp/social`, which has none of those tools and never mentions them. A test in `connect.test.ts` holds the exact list. For the full connector, ask mcp-review@anthropic.com first.
- **Test account.** Reviewers need a password sign-in with no email code, with credits and a few finished creations in it.
- **Domain check.** OpenAI gives a token to serve as plain text at `/.well-known/openai-apps-challenge`. The gateway has no route for it yet.

## Words for ChatGPT's form

- **Name:** Libertino
- **Short (30 characters at most):** Make, edit and post media
- **One line:** Make pictures, videos, voices and songs in your chat, edit them together, and post them to your own social pages.
- **Description:** Libertino is a creative studio you use by asking. Say what you want, and it makes pictures, videos, voices and songs with more than 200 AI models. It can cut and join clips, add a voiceover, music and captions, and shape a video for each platform. With a posting plan, it can also publish or schedule the result on your own social pages, after you've approved the post. You need a Libertino account with credits. You see the price in credits when you ask, and if something fails to finish, its credits go back.
- **Website:** https://libertino.chat
- **Support:** https://libertino.chat/support
- **Privacy:** https://libertino.chat/privacy
- **Terms:** https://libertino.chat/terms
- **Example prompts:**
  1. Make a square picture of a ceramic mug on a wooden table in morning light.
  2. What would an 8-second video of waves at sunset cost? Don't make it yet.
  3. Join my last two clips, add soft piano music and captions, and make it vertical.

## Words for Claude's form

Submit at https://claude.ai/directory/manage → **Submit new** → **MCP connector**. A paid Claude plan is needed.

- **Server URL:** https://api.libertino.chat/mcp/social
- **Name:** Libertino – Social Posting & Video Editing
- **One line (200 at most):** Cut, join and caption your own videos, then post or schedule them to your social pages, right from your chat.
- **Description (2,000 at most):** Libertino helps you turn the pictures and videos you already have into finished social posts. Bring in a file with a link, then ask Claude to trim it, join clips, change the shape for each platform, or add a voiceover, music and captions. You can also get a written transcript with the time of each word. When it's ready, post it to your connected social pages now or schedule it for later. Claude shows you the caption, the accounts and the time first, and posts only after you say yes. You can list your posts, cancel a scheduled one, and see views, likes and comments where the network shares them. You need a Libertino account. Posting is part of the Creator and Agency plans. Editing is free once your account has credits or a plan, and transcripts and automatic captions use about one credit a minute.
- **Sign-in:** OAuth 2.0 with Clerk, Claude's own client (CIMD). Scopes: `openid profile offline_access`.
- **Data:** Files are kept for 30 days and can be deleted sooner. Captions of posts are passed on to the networks and not kept by us. Post for Me handles the sign-in to each network.
- **Website, support, privacy and terms:** the same as above.
- **Example prompts:**
  1. Bring in this video, cut it to the first 15 seconds, make it vertical and add captions: [link]
  2. Schedule my latest video to Instagram and TikTok for tomorrow at 9 am. Show me the caption first.
  3. How did my last five posts on Instagram do?

Before submitting:

1. Release this version, then add the address to Claude as a custom connector and run all 12 tools once.
2. Make a test account with a posting plan, some credits, a connected social page and a few finished files.
3. Take 3 to 5 PNG screenshots of the result card, at least 1000 pixels wide.
4. The documentation link is https://libertino.chat/help/claude, and the setup guide for admins is https://libertino.chat/help/claude#for-admins. The page is `apps/web/content/help/claude.md`.
5. Take the legal review note out of `apps/web/content/legal/privacy.md` once a lawyer has read the page.
