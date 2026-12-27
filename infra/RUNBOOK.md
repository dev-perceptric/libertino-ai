# Running Libertino

Libertino runs on the OVH server (149.56.19.140) next to the other apps, the same way MagpieReply does: Docker Compose projects in `/docker`, HTTPS through the shared Traefik (Let's Encrypt), images from `ghcr.io/dev-perceptric`.

| Project | Containers | Address |
|---|---|---|
| `/docker/sb-libertino` | `db` (Supabase Postgres 17) | private network only |
| `/docker/libertino` | `web` (Next.js), `gateway` (Hono), `valkey` (quota counters, no persistence) | `libertino.chat`, `app.libertino.chat`, `api.libertino.chat` |

`libertino.chat` is the homepage and legal pages, `app.libertino.chat` is sign-in and the chat; one `web` container serves both. `www.libertino.chat` redirects to `libertino.chat`. The gateway reaches Postgres as `db:5432` on the `sb-libertino` network, as the `libertino_gateway` role, which can only read plans and write counts. The `autodeploy` container pulls `:latest` images every 5 minutes and restarts what changed.

All of the server setup is in `infra/server/`:

- `apply.sh` sets up or updates both projects. It makes the database secrets once (in `/docker/sb-libertino/.env`, mode 600), writes `/docker/libertino/.env` from them and the API keys GitHub sends, runs each migration in `infra/supabase/migrations/` once, and starts everything. Running it again is safe.
- `backup.sh` is installed as `/usr/local/sbin/libertino-backup` and runs nightly (see Backups).
- `deploy.sh` is the only thing Libertino's GitHub key may run on the server (forced command). It reads the release files on stdin and runs `apply.sh` as root.

## GitHub settings

Secrets (Settings → Secrets and variables → Actions):

| Secret | What |
|---|---|
| `LIBERTINO_DEPLOY_KEY` | Private SSH key. Its public half is in `/home/ubuntu/.ssh/authorized_keys`, locked to `/home/ubuntu/libertino/deploy.sh` |
| `DEEPINFRA_API_KEY` | DeepInfra key with the `inference` scope only |
| `RESEND_API_KEY` | Resend key with sending access for `libertino.chat` |
| `TINFOIL_API_KEY` | Turns on sealed chat (tinfoil.sh). Once set, chat and voice run on Tinfoil only and the unsealed chat routes close. DeepInfra still makes pictures. Delete it and redeploy to go back |
| `OPENROUTER_API_KEY` | Optional backup. Empty means DeepInfra runs alone. When set, also set the variables `FALLBACK_MODEL_FAST` and `FALLBACK_MODEL_SMART` |
| `FAL_KEY` | Adds the studio's fal models: H3 Max Turbo, Kling 4.0 and HeyGen Video Agent. Needs `OPENROUTER_API_KEY` too. Empty leaves them out |
| `POST_FOR_ME_API_KEY` | Turns on social posting. Needs `OPENROUTER_API_KEY` too. In the Post for Me dashboard, make a Quickstart project, switch on Facebook, Instagram, YouTube, X (OAuth 2.0), Pinterest, LinkedIn, Threads and TikTok (Bluesky needs no switch; leave Instagram with Facebook Login, X OAuth 1.0 and TikTok Business off), and set its Project Redirect URL to `https://app.libertino.chat/studio`. The plans are sold through Stripe |
| `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` | Optional. OVH Object Storage S3 keys for off-server backup copies |
| `ALERT_EMAIL` | Secret or Variable. Where alerts go: site down, back up, backup late. Without it the checks run and only log |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card payments. Use a restricted key (see Payments). Card payments stay off until both are set |
| `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET` | Crypto payments. Crypto stays off until both are set |

Variables (same page, Variables tab), only with the backup keys: `BACKUP_S3_ENDPOINT` (for example `https://s3.bhs.io.cloud.ovh.net`), `BACKUP_S3_REGION` (for example `bhs`), `BACKUP_S3_BUCKET`.

Logins go through Clerk. The publishable key sits at the top of `deploy.yml` as `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (public by design). The deploy job reads the Clerk issuer from it and the gateway checks every token against that issuer.

## How a change goes live

1. Push a tag (`git tag v0.1.1 && git push origin v0.1.1`) or push to the `deploy/release` branch.
2. `.github/workflows/deploy.yml` builds `libertino-web` and `libertino-gateway`, tagged with the version and `latest`.
3. Its `deploy` job sends `infra/server/` and the migrations to the server and runs `apply.sh`.
4. It waits until `https://api.libertino.chat/healthz`, `https://libertino.chat` and `https://app.libertino.chat` answer.

A push to the `deploy/server` branch runs only step 3. Use it to change secrets or the server files without a new release.

Rollback: on the server, set an older tag in `/docker/libertino/docker-compose.yml` (for example `libertino-web:v0.1.0`) and run `docker compose up -d` in that folder. The next release puts `latest` back.

## First setup (done once)

1. Cloudflare: `libertino.chat`, `www`, `app`, `api` and `db` are A records to 149.56.19.140, set to DNS only (grey cloud), so Traefik can get Let's Encrypt certificates. SSL/TLS mode Full (strict).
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

Live provider check: push to the `deploy/check` branch. `.github/workflows/check-providers.yml` tests every chat model, the safety check (text and picture), the vision model, voice-to-text and the image models with test inputs, and prints pass or fail for each.

## Uptime

On the server, the `libertino-watch` timer runs every minute. It checks `api.libertino.chat/healthz`, `libertino.chat` and `app.libertino.chat/login` (three tries, 10 seconds apart) and emails `ALERT_EMAIL` through Resend when the site goes down, every hour while it stays down, and when it is back. It also emails once a day if the last good backup is more than 26 hours old. Its tests: `bash infra/server/watch.test.sh`.

```bash
journalctl -u libertino-watch --since -1h
```

As an outside check for a full server outage, `.github/workflows/uptime.yml` checks `api.libertino.chat/healthz`, `libertino.chat` and `app.libertino.chat/login` every 5 minutes, three tries 20 seconds apart. A failed run makes GitHub email the repo's watchers; with `ALERT_EMAIL` set, Resend also emails that address from `alerts@libertino.chat`.

## Backups

The database holds only plans, daily counts and safety counters, never chats.

- The `libertino-backup` systemd timer runs at 03:17 UTC. Each deploy also takes a backup before migrations.
- Dumps go to `/var/backups/libertino/daily` (7 kept) and `weekly` (Sunday copy, 4 kept), mode 600.
- Every backup is restored into a throwaway Postgres and each table's row count is compared with the live one. `last-ok` holds the time of the last good run.
- With the `BACKUP_S3_*` settings, the folder is copied to OVH Object Storage after each run.

Run one by hand, or see the last runs:

```bash
sudo /usr/local/sbin/libertino-backup
journalctl -u libertino-backup --since -3d
```

Restore a dump into the live database (stop the gateway first):

```bash
gunzip -c /var/backups/libertino/daily/<file>.sql.gz | docker exec -i sb-libertino-db-1 psql -h localhost -U supabase_admin -d postgres
```

## The old private chat

It is closed: app.libertino.chat leads to the studio, its gateway routes answer 410 `chat_closed`, and Pro can't be bought. To open it again, set `CHAT_OPEN=1` for the gateway and build the web image with `NEXT_PUBLIC_CHAT_OPEN=1`. The privacy, terms and rules pages no longer describe it, and it allows adult writing, which Stripe restricts.

## Payments

Pro (closed with the private chat) was $18 a month or $180 a year. Studio credits start at $5, Creator is $29 a month and Agency $59, both by card only. Card payments are Stripe subscriptions; crypto payments are one-off NOWPayments invoices for 31 or 366 days. Stripe and NOWPayments only ever see a random checkout ID. The prices live in `packages/contracts/src/billing.ts` and `social.ts`; there are no price IDs to set up in Stripe.

Stripe, once:

1. Developers → API keys → Create restricted key. Give it Write on Checkout Sessions, Customer portal, Customers, Products, Prices and Subscriptions. The last three are for the Creator and Agency plans. Save it as the `STRIPE_SECRET_KEY` secret.
2. Developers → Webhooks → Add endpoint: `https://api.libertino.chat/billing/stripe`, with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded`, `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`. Save its signing secret (`whsec_…`) as `STRIPE_WEBHOOK_SECRET`.
3. Settings → Billing → Customer portal: allow canceling, and save the page once. The "Manage subscription" button fails until it has been saved.

NOWPayments, once:

1. Store settings → API keys → create a key. Save it as `NOWPAYMENTS_API_KEY`.
2. Store settings → Instant payment notifications → generate the IPN secret. Save it as `NOWPAYMENTS_IPN_SECRET`. The callback URL is sent with each invoice (`https://api.libertino.chat/billing/nowpayments`), so nothing else is needed there.

Then push `deploy/server`. The deploy log prints `card payments: on` and `crypto payments: on`.

Give someone Pro by hand (a refund dispute, a friend):

```bash
docker exec -i sb-libertino-db-1 psql -h localhost -U supabase_admin -d postgres -c "insert into public.profiles (user_id, plan) values ('<clerk user id>', 'pro') on conflict (user_id) do update set plan = 'pro'"
```

## Launch gates (spec §12)

- [ ] "Libertino" DBA filed for Perceptric LLC.
- [ ] Terms state 18+, arbitration, class-action waiver, liability cap of fees paid in the last 12 months, and the content rules.
- [ ] A lawyer has reviewed the terms, privacy page and crisis plan. Remove the `LEGAL REVIEW REQUIRED` line from each file in `apps/web/content/legal/` only after that.
- [ ] Smoke test passes with production keys.
- [ ] One real card payment and one real crypto payment turn Pro on, and canceling in the portal keeps Pro until the period ends.

## Logging rule

Never log request bodies, message text, reply text, `Authorization` headers or IP addresses. Traefik on this server has no access log; keep it that way. Check after any change:

```bash
cd /docker/libertino && docker compose logs gateway | grep -iE 'authorization|bearer|remote_ip|client_ip|"messages"'
```

It must print nothing.
