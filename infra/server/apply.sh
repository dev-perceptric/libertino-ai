#!/usr/bin/env bash
# Sets up or updates Libertino on the OVH server. Runs as root, from deploy.sh, in a private temp folder that holds
# this file, the two compose files, the SQL migrations and secrets.env (API keys from GitHub secrets).
# Safe to run again: database secrets are made once and kept; API keys are replaced with what GitHub sends;
# each migration runs once.
#
#   /docker/sb-libertino  Postgres (plans, usage counts, safety counters)
#   /docker/libertino     web (libertino.chat), gateway (api.libertino.chat), valkey
#   libertino-backup      nightly database backup with a restore test (systemd timer)
#   libertino-watch       every-minute check of the site, emails through Resend (systemd timer)
#
# Logins go through Clerk; the gateway checks Clerk tokens against CLERK_ISSUER.
#
# Prints only names and statuses. Never a secret value.
set -euo pipefail

SRC=${1:?usage: apply.sh <folder with the release files>}
SB=/docker/sb-libertino
APP=/docker/libertino

log() { echo "apply: $*"; }

# shellcheck disable=SC1091
. "$SRC/secrets.env"
: "${DEEPINFRA_API_KEY:?DEEPINFRA_API_KEY is empty}"
: "${CLERK_ISSUER:?CLERK_ISSUER is empty}"

# Writes NAME=value into an env file, replacing an old line for NAME. Values here are hex or API keys: no newlines.
set_env() {
  local file=$1 name=$2 value=$3 tmp
  tmp=$(mktemp)
  grep -v "^${name}=" "$file" > "$tmp" 2>/dev/null || true
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  install -m 600 "$tmp" "$file"
  rm -f "$tmp"
}

b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

# An HS256 JWT signed with JWT_SECRET, the way Supabase makes its anon and service keys.
make_jwt() {
  local role=$1 now header payload sig
  now=$(date +%s)
  header=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
  payload=$(printf '{"role":"%s","iss":"supabase","iat":%s,"exp":%s}' "$role" "$now" "$((now + 10 * 365 * 24 * 3600))" | b64url)
  sig=$(printf '%s.%s' "$header" "$payload" | openssl dgst -sha256 -hmac "$JWT_SECRET" -binary | b64url)
  printf '%s.%s.%s' "$header" "$payload" "$sig"
}

# 0. TEMPORARY, runs once: delete what the Plane version and the scribe left on this server, each by its exact name.
# The chat's own database, volumes and backups are not touched.
wipe() { echo "wipe: $*"; }
[ "$(docker inspect -f '{{.State.Running}}' libertino-gateway-1)" = true ] || { wipe "the chat is not running; nothing was deleted"; exit 1; }
for v in pgdata redisdata rabbitmq_data uploads logs_api logs_worker logs_beat logs_migrator; do
  docker volume rm "libertino_$v" >/dev/null && wipe "volume libertino_$v deleted"
done
docker exec sb-libertino-db-1 psql -X -q -v ON_ERROR_STOP=1 -h localhost -U supabase_admin -d postgres \
  -c "begin; drop schema if exists scribe cascade; delete from libertino_meta.migrations where name in ('20261219000005_scribe_accounts.sql','20261219000006_scribe_note_counts.sql','20261219000007_scribe_billing.sql'); commit;" 2>&1 | grep -v NOTICE || true
wipe "scribe tables left: $(docker exec sb-libertino-db-1 psql -X -tA -h localhost -U supabase_admin -d postgres -c "select count(*) from pg_tables where schemaname = 'scribe'")"
rm -fv /var/backups/libertino/plane-2026122[1-5].sql.gz /var/backups/libertino/plane-final-20261225-031532.sql.gz \
  /var/backups/libertino/plane-final-20261225-031651.sql.gz /var/backups/libertino/plane-admin-login.txt \
  /var/backups/libertino/plane-docker-compose.yml /var/backups/libertino/plane-secrets.env \
  /var/backups/libertino/scribe-docker-compose.yml /var/backups/libertino/scribe-final-20261220-131816.sql.gz \
  /var/backups/libertino/scribe-libertino.env "$APP/secrets.env" "$APP/admin-login.txt" | sed 's/^/wipe: /'
systemctl disable --now libertino-plane-backup.timer >/dev/null 2>&1 || true
rm -fv /etc/systemd/system/libertino-plane-backup.service /etc/systemd/system/libertino-plane-backup.timer \
  /usr/local/sbin/libertino-plane-backup | sed 's/^/wipe: /'
systemctl daemon-reload
sed -i '/^BETTER_AUTH_SECRET=/d' "$SB/.env"
for i in web space admin live api proxy; do
  docker image rm "ghcr.io/dev-perceptric/libertino-plane-$i:latest" >/dev/null && wipe "image libertino-plane-$i deleted"
done
wipe "left over: $( { docker volume ls -q; docker images --format '{{.Repository}}'; ls /var/backups/libertino /etc/systemd/system /usr/local/sbin "$APP"; } | grep -iE 'plane|scribe|^libertino_|secrets.env|admin-login' | tr '\n' ' ')"

# 1. Files.
install -d -m 755 "$SB" "$APP"
install -m 644 "$SRC/sb-libertino/docker-compose.yml" "$SB/docker-compose.yml"
install -m 644 "$SRC/libertino/docker-compose.yml" "$APP/docker-compose.yml"

# 2. Database secrets, made once.
if [ ! -f "$SB/.env" ]; then
  log "making new database secrets in $SB/.env"
  JWT_SECRET=$(openssl rand -hex 32)
  {
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'JWT_SECRET=%s\n' "$JWT_SECRET"
    printf 'ANON_KEY=%s\n' "$(make_jwt anon)"
    printf 'SERVICE_ROLE_KEY=%s\n' "$(make_jwt service_role)"
    printf 'GATEWAY_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  } > "$SB/.env.new"
  install -m 600 "$SB/.env.new" "$SB/.env"
  rm -f "$SB/.env.new"
fi
# shellcheck disable=SC1091
. "$SB/.env"

# 3. Postgres up. Logins moved to Clerk, so the old auth container is removed as an orphan here.
log "starting sb-libertino"
docker compose --project-directory "$SB" -f "$SB/docker-compose.yml" up -d --remove-orphans
for _ in $(seq 1 60); do
  state=$(docker inspect -f '{{.State.Health.Status}}' sb-libertino-db-1 2>/dev/null || echo missing)
  [ "$state" = healthy ] && break
  sleep 5
done
[ "$state" = healthy ] || { log "database is not healthy after 5 minutes ($state)" >&2; exit 1; }
log "database is healthy"

psql_db() { docker exec -i sb-libertino-db-1 psql -X -q -v ON_ERROR_STOP=1 -h localhost -U supabase_admin -d postgres "$@"; }

# 3b. Nightly backups: script, timer, and object storage keys when GitHub sends them.
install -m 755 "$SRC/backup.sh" /usr/local/sbin/libertino-backup
cat > /etc/systemd/system/libertino-backup.service <<'UNIT'
[Unit]
Description=Libertino database backup with a restore test
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/libertino-backup
UNIT
cat > /etc/systemd/system/libertino-backup.timer <<'UNIT'
[Unit]
Description=Nightly Libertino database backup

[Timer]
OnCalendar=*-*-* 03:17:00 UTC
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now libertino-backup.timer >/dev/null
log "backup timer: $(systemctl show -p NextElapseUSecRealtime --value libertino-backup.timer)"
if [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -n "${BACKUP_S3_ACCESS_KEY:-}" ]; then
  ( umask 077
    for name in BACKUP_S3_ENDPOINT BACKUP_S3_REGION BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY BACKUP_S3_SECRET_KEY; do
      printf '%s=%q\n' "$name" "${!name:-}"
    done > /etc/libertino-backup.env )
  log "object storage for backups: set"
else
  log "object storage for backups: not set yet"
fi

# 3c. Every-minute site check. ALERT_EMAIL comes from the GitHub secret of the same name.
install -m 755 "$SRC/watch.sh" /usr/local/sbin/libertino-watch
( umask 077
  printf 'RESEND_API_KEY=%q\n' "${RESEND_API_KEY:-}"
  printf 'ALERT_EMAIL=%q\n' "${ALERT_EMAIL:-}"
) > /etc/libertino-watch.env
cat > /etc/systemd/system/libertino-watch.service <<'UNIT'
[Unit]
Description=Libertino site check

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/libertino-watch
UNIT
cat > /etc/systemd/system/libertino-watch.timer <<'UNIT'
[Unit]
Description=Check Libertino every minute

[Timer]
OnCalendar=minutely
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now libertino-watch.timer >/dev/null
command -v python3 >/dev/null || log "WARNING: python3 is missing, so the site check cannot send email"
if [ -n "${ALERT_EMAIL:-}" ]; then log "site check: every minute, emails on"; else log "site check: every minute, emails off until ALERT_EMAIL is set"; fi

# A backup before any change, once the database has Libertino's tables. A failed backup does not stop the deploy.
has_tables=$(docker exec sb-libertino-db-1 psql -X -tA -h localhost -U supabase_admin -d postgres \
  -c "select count(*) from information_schema.tables where table_schema = 'libertino_meta'" 2>/dev/null || echo 0)
if [ "$has_tables" != 0 ]; then
  /usr/local/sbin/libertino-backup 2>&1 | sed 's/^/apply: /' || log "WARNING: backup failed, see above"
fi

# 4. Migrations, each once, in name order.
psql_db <<'SQL'
create schema if not exists libertino_meta;
create table if not exists libertino_meta.migrations (name text primary key, applied_at timestamptz not null default now());
SQL
for f in $(find "$SRC/migrations" -name '*.sql' | sort); do
  name=$(basename "$f")
  done_before=$(psql_db -tA -v name="$name" <<'SQL'
select count(*) from libertino_meta.migrations where name = :'name';
SQL
)
  if [ "$done_before" = 1 ]; then continue; fi
  log "migration $name"
  { echo 'begin;'; cat "$f"; printf "\ninsert into libertino_meta.migrations (name) values ('%s');\ncommit;\n" "$name"; } | psql_db
done

# The gateway's role logs in with its own password and sees only what the migrations grant it.
psql_db -v pw="$GATEWAY_DB_PASSWORD" <<'SQL'
alter role libertino_gateway with login password :'pw';
SQL

# 5. The app's .env, rewritten every time from the database secrets and GitHub's API keys.
{
  printf 'DATABASE_URL=postgres://libertino_gateway:%s@db:5432/postgres\n' "$GATEWAY_DB_PASSWORD"
  printf 'CLERK_ISSUER=%s\n' "$CLERK_ISSUER"
  printf 'DEEPINFRA_API_KEY=%s\n' "$DEEPINFRA_API_KEY"
  printf 'ALLOWED_ORIGIN=https://libertino.chat\n'
  if [ -n "${OPENROUTER_API_KEY:-}" ]; then
    printf 'OPENROUTER_API_KEY=%s\n' "$OPENROUTER_API_KEY"
    printf 'FALLBACK_MODEL_FAST=%s\n' "${FALLBACK_MODEL_FAST:-}"
    printf 'FALLBACK_MODEL_SMART=%s\n' "${FALLBACK_MODEL_SMART:-}"
  fi
  # Each way to pay turns on only when both of its keys are set.
  if [ -n "${STRIPE_SECRET_KEY:-}" ] && [ -n "${STRIPE_WEBHOOK_SECRET:-}" ]; then
    printf 'STRIPE_SECRET_KEY=%s\n' "$STRIPE_SECRET_KEY"
    printf 'STRIPE_WEBHOOK_SECRET=%s\n' "$STRIPE_WEBHOOK_SECRET"
  fi
  if [ -n "${NOWPAYMENTS_API_KEY:-}" ] && [ -n "${NOWPAYMENTS_IPN_SECRET:-}" ]; then
    printf 'NOWPAYMENTS_API_KEY=%s\n' "$NOWPAYMENTS_API_KEY"
    printf 'NOWPAYMENTS_IPN_SECRET=%s\n' "$NOWPAYMENTS_IPN_SECRET"
  fi
} > "$APP/.env.new"
install -m 600 "$APP/.env.new" "$APP/.env"
if grep -q '^STRIPE_SECRET_KEY=' "$APP/.env"; then log "card payments: on"; else log "card payments: off until both Stripe keys are set"; fi
if grep -q '^NOWPAYMENTS_API_KEY=' "$APP/.env"; then log "crypto payments: on"; else log "crypto payments: off until both NOWPayments keys are set"; fi
rm -f "$APP/.env.new"

# 6. The app. Before the first release there are no images yet; the database part is still done.
if docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" pull -q; then
  log "starting libertino"
  docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" up -d --remove-orphans
  docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" ps --format '{{.Service}} {{.Status}}' | sed 's/^/apply: /'
else
  log "no Libertino images to pull yet; the app starts after the first release"
fi

log "done"
