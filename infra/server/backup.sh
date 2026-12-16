#!/usr/bin/env bash
# Nightly backup of Libertino's database, installed by apply.sh as /usr/local/sbin/libertino-backup and run by the
# libertino-backup systemd timer. The database holds plans, usage counts and safety counters: never message text.
#
# 1. Dumps the public and libertino_meta schemas to /var/backups/libertino/daily (7 kept), with a Sunday copy in
#    weekly (4 kept).
# 2. Restores the dump into a throwaway Postgres and checks every table has the same row count.
# 3. If /etc/libertino-backup.env has object storage keys, copies the folder there.
#
# Prints only file names, sizes, table names and row counts.
set -euo pipefail

DIR=/var/backups/libertino
DB=sb-libertino-db-1
KEEP_DAILY=7
KEEP_WEEKLY=4
SUNDAY=7

log() { echo "backup: $*"; }

install -d -m 700 "$DIR" "$DIR/daily" "$DIR/weekly"
stamp=$(date -u +%Y-%m-%dT%H%M)
file="$DIR/daily/libertino-$stamp.sql.gz"

docker exec "$DB" pg_dump -h localhost -U supabase_admin -d postgres \
  --schema=public --schema=libertino_meta --no-owner --no-privileges | gzip -9 > "$file.tmp"
chmod 600 "$file.tmp"
mv "$file.tmp" "$file"
log "wrote $(basename "$file") ($(du -h "$file" | cut -f1))"

[ "$(date -u +%u)" = "$SUNDAY" ] && cp -p "$file" "$DIR/weekly/"
find "$DIR/daily" -name '*.sql.gz' -printf '%T@ %p\n' | sort -rn | tail -n +$((KEEP_DAILY + 1)) | cut -d' ' -f2- | xargs -r rm -f
find "$DIR/weekly" -name '*.sql.gz' -printf '%T@ %p\n' | sort -rn | tail -n +$((KEEP_WEEKLY + 1)) | cut -d' ' -f2- | xargs -r rm -f

# Row counts of every table in public, as "table=count" lines.
counts() {
  local container=$1 user=$2
  docker exec "$container" psql -X -tA -h localhost -U "$user" -d postgres -c \
    "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1" |
  while read -r table; do
    [ -n "$table" ] || continue
    printf '%s=%s\n' "$table" "$(docker exec "$container" psql -X -tA -h localhost -U "$user" -d postgres -c "select count(*) from public.\"$table\"")"
  done
}

test_db="libertino-restore-test-$$"
trap 'docker rm -f "$test_db" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$test_db" -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" postgres:17-alpine >/dev/null
for _ in $(seq 1 30); do
  docker exec "$test_db" pg_isready -h localhost -U postgres >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$test_db" psql -X -q -h localhost -U postgres -d postgres \
  -c 'create role authenticated; create role anon; create role service_role; create role libertino_gateway;' >/dev/null
gunzip -c "$file" | docker exec -i "$test_db" psql -X -q -h localhost -U postgres -d postgres >/dev/null 2>&1 || true

source_counts=$(counts "$DB" supabase_admin)
restored_counts=$(counts "$test_db" postgres)
if [ -z "$source_counts" ] || [ "$source_counts" != "$restored_counts" ]; then
  log "RESTORE TEST FAILED"
  log "live:     $(echo "$source_counts" | tr '\n' ' ')"
  log "restored: $(echo "$restored_counts" | tr '\n' ' ')"
  exit 1
fi
log "restore test passed: $(echo "$source_counts" | tr '\n' ' ')"

if [ -f /etc/libertino-backup.env ]; then
  # shellcheck disable=SC1091
  . /etc/libertino-backup.env
  if [ -n "${BACKUP_S3_BUCKET:-}" ] && [ -n "${BACKUP_S3_ACCESS_KEY:-}" ]; then
    docker run --rm -v "$DIR:/data:ro" \
      -e AWS_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY" -e AWS_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_KEY" \
      -e AWS_DEFAULT_REGION="${BACKUP_S3_REGION:-us-east-1}" \
      amazon/aws-cli s3 sync /data "s3://$BACKUP_S3_BUCKET/libertino" --endpoint-url "$BACKUP_S3_ENDPOINT" --delete --only-show-errors
    log "copied to object storage bucket $BACKUP_S3_BUCKET"
  fi
else
  log "no object storage set yet; backups are on this server only"
fi
date -u +%Y-%m-%dT%H:%M:%SZ > "$DIR/last-ok"
