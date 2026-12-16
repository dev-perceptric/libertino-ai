# Libertino runbook

How to put Libertino on the OVH server and keep it running. Do the steps in order. Each step ends with a check; don't move on until it passes.

Server layout: everything lives in `/opt/libertino`:

```
/opt/libertino/
  docker-compose.yml   # copied from infra/ by the deploy workflow
  Caddyfile            # copied from infra/ by the deploy workflow
  .env                 # filled from infra/.env.example, chmod 600
  certs/origin.pem     # Cloudflare Origin CA certificate
  certs/origin.key     # its private key, chmod 600
  scripts/backup.sh    # copied from infra/scripts/
```

## 1. Cloudflare

1. Add `libertino.chat` to Cloudflare and switch the nameservers at Namecheap to the two Cloudflare gives you.
2. DNS: `A libertino.chat`, `A api`, `A www`, all pointing to the OVH server IP, all **proxied** (orange cloud).
3. SSL/TLS → Origin Server → Create certificate for `libertino.chat` and `*.libertino.chat`. Save it as `/opt/libertino/certs/origin.pem` and the key as `/opt/libertino/certs/origin.key` (`chmod 600`).
4. SSL/TLS mode: **Full (strict)**. Turn on "Always Use HTTPS".
5. For `libertino.ai` (once bought): add it to Cloudflare and create a redirect rule sending `libertino.ai/*` to `https://libertino.chat/$1` (301).

**Check:** `dig +short libertino.chat` returns Cloudflare IPs, not the OVH IP. In the Cloudflare dashboard the SSL mode reads "Full (strict)".

## 2. OVH firewall and SSH

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
for ip in $(curl -s https://www.cloudflare.com/ips-v4) $(curl -s https://www.cloudflare.com/ips-v6); do
  ufw allow proto tcp from "$ip" to any port 80,443
done
ufw enable
```

In `/etc/ssh/sshd_config` set `PasswordAuthentication no` and `PermitRootLogin prohibit-password`, then `systemctl reload ssh`.

Docker publishes ports past ufw by default. Add the same Cloudflare-only rule to the `DOCKER-USER` chain, or bind Caddy's ports only after the ufw-docker fix is in place (see the `ufw-docker` project).

**Check:** from a machine outside OVH, `curl -m 10 -k https://<OVH IP>/` times out. `https://libertino.chat` still loads through Cloudflare. `ssh -o PubkeyAuthentication=no <user>@<host>` is refused.

## 3. Supabase (existing, self-hosted)

**Talk to whoever runs this Supabase instance first. Other Perceptric products may share it.**

1. Apply the migration:
   ```bash
   psql "$SUPABASE_ADMIN_URL" -f infra/supabase/migrations/20261216000001_libertino_core.sql
   ```
2. Let the gateway log in with its own role (pick a long random password):
   ```sql
   alter role libertino_gateway login password '…';
   ```
   Put `postgres://libertino_gateway:…@host.docker.internal:5432/postgres` in `DATABASE_URL` in `.env`.
3. Auth settings: Site URL `https://libertino.chat`; redirect URL `https://libertino.chat/**`.
4. SMTP: host `smtp.resend.com`, port `465`, user `resend`, password = a Resend API key, sender `no-reply@libertino.chat`. Verify the `libertino.chat` domain in Resend first (DNS records go in Cloudflare).
5. Confirm request-body logging is off in Kong and Logflare (or the analytics service your Supabase version uses).

**Check:** `psql "$DATABASE_URL" -c 'select count(*) from profiles'` works as `libertino_gateway`. Sign up with a test email on `https://libertino.chat/login`; the email arrives from `no-reply@libertino.chat` and a row appears in `profiles`. No chat text appears anywhere in Supabase logs.

## 4. OpenRouter fallback models

Look up the slugs for DeepSeek V4 Flash and DeepSeek V4 Pro on https://openrouter.ai/models and set `FALLBACK_MODEL_FAST` and `FALLBACK_MODEL_SMART` in `.env`.

**Check:** both slugs open a model page on openrouter.ai that lists at least one provider with zero data retention.

## 5. Smoke test with production keys

From a checkout with the production `.env` loaded:

```bash
set -a; . /opt/libertino/.env; set +a
pnpm --filter @libertino/gateway smoke
```

**Check:** all four lines say `PASS`. Don't launch until they do.

## 6. Deploy

Set these in GitHub → Settings → Secrets and variables → Actions:

- Secrets: `OVH_HOST`, `OVH_USER`, `OVH_SSH_KEY` (a deploy key allowed in the server's `authorized_keys`), `OVH_KNOWN_HOSTS` (output of `ssh-keyscan <OVH_HOST>`, checked against the server's own fingerprint).
- Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

The deploy user must be able to run `docker` and write to `/opt/libertino`. Log the server in to GHCR once: `docker login ghcr.io` with a token that can read packages.

Release by pushing a tag:

```bash
git tag v0.1.0 && git push origin v0.1.0
```

**Check:** the "Deploy" workflow is green, and `curl -fsS https://api.libertino.chat/healthz` prints `{"ok":true}`.

Rollback: on the server, `cd /opt/libertino && TAG=<previous tag> docker compose up -d`.

## 7. Backups

Configure an rclone remote named `ovh-backup` for OVH Object Storage (S3-compatible), with a bucket `libertino-backups`. Add `BACKUP_DATABASE_URL` (a read-only role is enough) to `.env`. Then add to root's crontab:

```
0 3 * * * set -a; . /opt/libertino/.env; set +a; /opt/libertino/scripts/backup.sh >> /var/log/libertino-backup.log 2>&1
```

**Check:** the next morning, `rclone lsf ovh-backup:libertino-backups/daily` lists one file for today.

Once a month, restore the newest backup into a scratch database and check the tables:

```bash
rclone cat ovh-backup:libertino-backups/daily/<date>.dump.gz | gunzip | pg_restore --dbname "$SCRATCH_DATABASE_URL" --no-owner
psql "$SCRATCH_DATABASE_URL" -c 'select count(*) from profiles'
```

## 8. Uptime Kuma

Add an HTTP monitor for `https://api.libertino.chat/healthz` every 60 seconds, expecting status 200, with email alerts.

**Check:** pause the gateway (`docker compose stop gateway`); an alert arrives within 2 minutes. Start it again.

## 9. Launch gates (spec §12)

- [ ] "Libertino" DBA filed for Perceptric LLC.
- [ ] Terms state 18+, arbitration, class-action waiver, liability cap of fees paid in the last 12 months, and the content rules.
- [ ] A lawyer has reviewed the terms, privacy page and crisis plan. Remove the `LEGAL REVIEW REQUIRED` line from each file in `apps/web/content/legal/` only after that.
- [ ] `libertino.chat` and `libertino.ai` bought.
- [ ] Smoke test (step 5) passes with production keys.

## Logging rule

Never add a `log` directive to the Caddyfile. Never log request bodies, message text, reply text, `Authorization` headers or IP addresses. Check after any change:

```bash
docker compose logs caddy gateway | grep -iE 'authorization|bearer|remote_ip|client_ip|"messages"'
```

It must print nothing.
