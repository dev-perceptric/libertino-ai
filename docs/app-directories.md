# Listing Libertino in ChatGPT and Claude

Connector address: `https://api.libertino.chat/mcp`

## Sign-in (Clerk)

Apps find the sign-in through `/.well-known/oauth-protected-resource/mcp`, which names Clerk. On December 30, 2026, Clerk published neither `registration_endpoint` nor `client_id_metadata_document_supported`, so an app that signs itself up has no way in.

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
- **Claude and AI media.** Anthropic's directory policy (4B) doesn't accept tools that make pictures, video or audio with AI unless it agrees in writing. Ask mcp-review@anthropic.com first.
- **Test account.** Reviewers need a password sign-in with no email code, with credits and a few finished creations in it.
- **Domain check.** OpenAI gives a token to serve as plain text at `/.well-known/openai-apps-challenge`. The gateway has no route for it yet.

## Words for the forms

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
