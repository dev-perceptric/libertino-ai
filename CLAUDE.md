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
