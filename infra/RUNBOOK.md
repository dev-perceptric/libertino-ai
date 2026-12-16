# Running Libertino

Libertino runs on the OVH server (149.56.19.140) next to the other apps, the same way MagpieReply does: Docker Compose projects in `/docker`, HTTPS through the shared Traefik (Let's Encrypt), images from `ghcr.io/dev-perceptric`.

| Project | Containers | Address |
|---|---|---|
| `/docker/sb-libertino` | `db` (Supabase Postgres 17), `auth` (old Supabase auth, unused since the move to Clerk) | `db.libertino.chat/auth/v1` |
| `/docker/libertino` | `web` (Next.js), `gateway` (Hono), `valkey` (quota counters, no persistence) | `libertino.chat`, `api.libertino.chat` |

`www.libertino.chat` redirects to `libertino.chat`. The gateway reaches Postgres as `db:5432` on the `sb-libertino` network, as the `libertino_gateway` role, which can only read plans and write counts. The `autodeploy` container pulls `:latest` images every 5 minutes and restarts what changed.

All of the server setup is in `infra/server/`:

- `apply.sh` sets up or updates both projects. It makes the database secrets once (in `/docker/sb-libertino/.env`, mode 600), writes `/docker/libertino/.env` from them and the API keys GitHub sends, runs each migration in `infra/supabase/migrations/` once, and starts everything. Running it again is safe.
- `deploy.sh` is the only thing Libertino's GitHub key may run on the server (forced command). It reads the release files on stdin and runs `apply.sh` as root.

## GitHub settings

Secrets (Settings → Secrets and variables → Actions):

| Secret | What |
|---|---|
| `LIBERTINO_DEPLOY_KEY` | Private SSH key. Its public half is in `/home/ubuntu/.ssh/authorized_keys`, locked to `/home/ubuntu/libertino/deploy.sh` |
| `DEEPINFRA_API_KEY` | DeepInfra key with the `inference` scope only |
| `RESEND_API_KEY` | Resend key with sending access for `libertino.chat` |
| `OPENROUTER_API_KEY` | Optional backup. Empty means DeepInfra runs alone. When set, also set the variables `FALLBACK_MODEL_FAST` and `FALLBACK_MODEL_SMART` |

Logins go through Clerk. The publishable key sits at the top of `deploy.yml` as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (public by design). The deploy job reads the Clerk issuer from it and the gateway checks every token against that issuer.

## How a change goes live

1. Push a tag (`git tag v0.1.1 && git push origin v0.1.1`) or push to the `deploy/release` branch.
2. `.github/workflows/deploy.yml` builds `libertino-web` and `libertino-gateway`, tagged with the version and `latest`.
3. Its `deploy` job sends `infra/server/` and the migrations to the server and runs `apply.sh`.
4. It waits until `https://api.libertino.chat/healthz` and `https://libertino.chat` answer.

A push to the `deploy/server` branch runs only step 3. Use it to change secrets or the server files without a new release.

Rollback: on the server, set an older tag in `/docker/libertino/docker-compose.yml` (for example `libertino-web:v0.1.0`) and run `docker compose up -d` in that folder. The next release puts `latest` back.

## First setup (done once)

1. Cloudflare: `libertino.chat`, `www`, `api` and `db` are A records to 149.56.19.140, set to DNS only (grey cloud), so Traefik can get Let's Encrypt certificates. SSL/TLS mode Full (strict).
2. Resend: `libertino.chat` verified. Add a DMARC record (`_dmarc` TXT `v=DMARC1; p=none;`).
3. Server: the `Libertino bootstrap` job in `perceptric/riselocale-app` (branch `claude/libertino-bootstrap`) installed `deploy.sh` and the key.
4. Clerk: copy the publishable key (Developer → API keys) into `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` at the top of `deploy.yml`.
5. Push the `deploy/release` branch.

## Everyday commands

On the server:

```bash
cd /docker/libertino && docker compose logs -f --tail 200 gateway web
```

```bash
docker exec -it sb-libertino-db-1 psql -h localhost -U supabase_admin -d postgres
```

Live provider check (guard and DeepInfra), with the production keys:

```bash
docker compose -f /docker/libertino/docker-compose.yml exec gateway node_modules/.bin/tsx scripts/smoke.ts
```

## Backups

Not set up yet. The database holds only accounts, plans and daily counts, never chats. Next step: a nightly `pg_dump` like `magpie-backup`, with an ntfy alert on failure.

## Launch gates (spec §12)

- [ ] "Libertino" DBA filed for Perceptric LLC.
- [ ] Terms state 18+, arbitration, class-action waiver, liability cap of fees paid in the last 12 months, and the content rules.
- [ ] A lawyer has reviewed the terms, privacy page and crisis plan. Remove the `LEGAL REVIEW REQUIRED` line from each file in `apps/web/content/legal/` only after that.
- [ ] Smoke test passes with production keys.

## Logging rule

Never log request bodies, message text, reply text, `Authorization` headers or IP addresses. Traefik on this server has no access log; keep it that way. Check after any change:

```bash
cd /docker/libertino && docker compose logs gateway | grep -iE 'authorization|bearer|remote_ip|client_ip|"messages"'
```

It must print nothing.
