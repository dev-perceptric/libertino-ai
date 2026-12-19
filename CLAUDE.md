# Libertino

Private, open-minded AI chat for adults. Spec: `docs/superpowers/specs/2026-12-16-libertino-design.md`.

## Rules that must never break

- **Logging rule:** never log message text, reply text, request bodies, `Authorization` headers or IP addresses. Gateway log lines carry only `method`, `path`, `status`, `ms`, `code`, `msg`.
- **Privacy rule:** no database table, cache key or server file holds message text. Chats live only in the browser, encrypted.
- Provider requests never carry a user ID, email, IP or `user` field.
- OpenRouter requests always send `provider: { data_collection: "deny", zdr: true }`.
- The crisis layer can't be turned off by any setting or plan.

## Commands

- `pnpm install`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm test` (gateway tests need `TEST_DATABASE_URL` and `TEST_REDIS_URL`)

## Warm voice for everything people read

This covers articles, blog posts, landing pages, docs, help text, emails, social posts, release notes and any other prose for readers. Buttons, labels and short UI text keep this file's copy rules, and they stay kind and respectful too.

- Write like a friendly expert helping a smart beginner. Readers should feel welcome, respected and helped, and never lectured or rushed.
- Speak to the reader as "you" and use contractions (you're, it's, don't). Use plain 9th grade words, and explain any term a beginner might not know the first time it shows up.
- Mix short and longer sentences, so the writing flows and explains why. Where another rule here asks for short sentences, mix lengths in prose instead.
- Give every tip a reason in the same or next sentence: "Put easy questions first, so people build momentum before the harder ones." Never write two or more bare commands in a row.
- Offer advice gently with "try", "it helps to", "a good rule is" or "you'll usually want". Keep firm wording for steps that truly must happen.
- Keep linking words such as "so", "that way", "for example" and "here's why". Cut stiff ones such as "Furthermore" and "Moreover".
- Keep honest hedges ("usually", "often", "in most cases") when they're true.
- Say kindly when a step is tricky or slow, and describe mistakes with care ("It's easy to...", "A common slip is..."). Never scold, mock or talk down to the reader.
- Be fair to other companies and say what they do well.
- Open with what the reader will gain. End with one helpful next step and a friendly closing line.
- Avoid "not X, Y" and "X, not Y" patterns, groups of three used for rhythm, the word "quietly", hype words (delve, unlock, leverage, seamless, robust, game-changer, supercharge), chatbot lines ("Great question", "Let's dive in"), sarcasm, "obviously", "simply", ALL CAPS and stacked exclamation points.
- Before you finish, reread the piece as a new reader would. Rewrite any line that sounds cold, bossy or scolding, and check that every fact, number, link and heading is still there.
