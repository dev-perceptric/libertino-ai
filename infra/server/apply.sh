#!/usr/bin/env bash
# Sets up or updates Libertino on the OVH server. Runs as root, from deploy.sh, in a private temp folder that holds
# this file, the two compose files, the SQL migrations and secrets.env (API keys from GitHub secrets).
# Safe to run again: database secrets are made once and kept; API keys are replaced with what GitHub sends;
# each migration runs once.
#
#   /docker/sb-libertino  Postgres + auth (login emails), db.libertino.chat/auth/v1
#   /docker/libertino     web (libertino.chat), gateway (api.libertino.chat), valkey
#
# Prints only names and statuses, plus the public anon key. Never a secret value.
set -euo pipefail

SRC=${1:?usage: apply.sh <folder with the release files>}
SB=/docker/sb-libertino
APP=/docker/libertino

log() { echo "apply: $*"; }

# shellcheck disable=SC1091
. "$SRC/secrets.env"
: "${DEEPINFRA_API_KEY:?DEEPINFRA_API_KEY is empty}"
: "${RESEND_API_KEY:?RESEND_API_KEY is empty}"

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
set_env "$SB/.env" RESEND_API_KEY "$RESEND_API_KEY"
# shellcheck disable=SC1091
. "$SB/.env"

# 3. Supabase up, and wait for auth: it creates the auth schema the migrations need.
log "starting sb-libertino"
docker compose --project-directory "$SB" -f "$SB/docker-compose.yml" up -d --remove-orphans
for _ in $(seq 1 60); do
  state=$(docker inspect -f '{{.State.Health.Status}}' sb-libertino-auth-1 2>/dev/null || echo missing)
  [ "$state" = healthy ] && break
  sleep 5
done
[ "$state" = healthy ] || { log "auth is not healthy after 5 minutes ($state)" >&2; docker logs --tail 30 sb-libertino-auth-1 2>&1 | grep -viE 'password|secret|key' >&2 || true; exit 1; }
log "auth is healthy"

psql_db() { docker exec -i sb-libertino-db-1 psql -X -q -v ON_ERROR_STOP=1 -h localhost -U supabase_admin -d postgres "$@"; }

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
  printf 'SUPABASE_JWT_SECRET=%s\n' "$JWT_SECRET"
  printf 'DEEPINFRA_API_KEY=%s\n' "$DEEPINFRA_API_KEY"
  printf 'ALLOWED_ORIGIN=https://libertino.chat\n'
  if [ -n "${OPENROUTER_API_KEY:-}" ]; then
    printf 'OPENROUTER_API_KEY=%s\n' "$OPENROUTER_API_KEY"
    printf 'FALLBACK_MODEL_FAST=%s\n' "${FALLBACK_MODEL_FAST:-}"
    printf 'FALLBACK_MODEL_SMART=%s\n' "${FALLBACK_MODEL_SMART:-}"
  fi
} > "$APP/.env.new"
install -m 600 "$APP/.env.new" "$APP/.env"
rm -f "$APP/.env.new"

# 6. The app. Before the first release there are no images yet; the database part is still done.
if docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" pull -q; then
  log "starting libertino"
  docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" up -d --remove-orphans
  docker compose --project-directory "$APP" -f "$APP/docker-compose.yml" ps --format '{{.Service}} {{.Status}}' | sed 's/^/apply: /'
else
  log "no Libertino images to pull yet; the app starts after the first release"
fi

# Public by design (it ships in the browser bundle). The web build needs it as NEXT_PUBLIC_SUPABASE_ANON_KEY.
# GitHub hides JWT-looking text in job logs, so it is printed with spaces in place of the dots.
log "anon key (dots shown as spaces): ${ANON_KEY//./ }"
log "done"
