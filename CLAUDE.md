# Libertino

AI studio for pictures, videos, voices and songs, used from ChatGPT, Claude and other chats, with social posting. The private chat it started as is closed (`CHAT_OPEN`, `NEXT_PUBLIC_CHAT_OPEN`). Spec: `docs/superpowers/specs/2026-12-16-libertino-design.md`.

## Rules that must never break

- **Logging rule:** never log message text, reply text, request bodies, `Authorization` headers or IP addresses. Gateway log lines carry only `method`, `path`, `status`, `ms`, `code`, `msg`.
- **Privacy rule:** no database table, cache key or server file holds message text. Chats live only in the browser, encrypted.
- Provider requests never carry a user ID, email, IP or `user` field.
- OpenRouter requests always send `provider: { data_collection: "deny" }`, plus `zdr: true`. The one exception is a studio model with no zero-retention host (every video model today, and most picture models): it is sent without `zdr`, and the studio says which models keep nothing.
- fal requests (three video models OpenRouter doesn't have, `apps/gateway/src/studio/fal.ts`) always send `X-Fal-Store-IO: 0` and a one-hour file lifetime. fal has no zero-retention promise, so those models never say they keep nothing.
- Studio: finished pictures, videos and sounds are stored on the server for 30 days under unguessable names. The words that made them are never stored or logged, and `/files/<name>` is logged as `/files/*`.
- Post for Me sends social posts and holds the sign-ins to each network. It gets a random reference for a person, never a user ID or email. Its answers carry access tokens, so read only the named fields in `apps/gateway/src/social/poster.ts`, and never log or store an answer. Captions pass through and are not kept here.
- Credits change only inside one transaction with a line in `credit_entries`. Whatever fails gives its credits back.
- The crisis layer can't be turned off by any setting or plan.

## Commands

- `pnpm install`
- `pnpm typecheck`
- `pnpm lint`
- `pnpm test` (gateway tests need `TEST_DATABASE_URL` and `TEST_REDIS_URL`)
