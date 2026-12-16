#!/usr/bin/env bash
# Nightly backup of the Libertino public schema (counts only, never message text).
# Keeps the newest 7 daily and 4 weekly copies. Cron: 0 3 * * * /opt/libertino/scripts/backup.sh
set -euo pipefail

: "${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL must be set}"
REMOTE="${BACKUP_REMOTE:-ovh-backup:libertino-backups}"
DAY="$(date -u +%F)"
FILE="${DAY}.dump.gz"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

pg_dump --schema=public --format=custom "$BACKUP_DATABASE_URL" | gzip > "$WORK/$FILE"
rclone copyto "$WORK/$FILE" "$REMOTE/daily/$FILE"

if [ "$(date -u +%u)" = "7" ]; then
  rclone copyto "$WORK/$FILE" "$REMOTE/weekly/$FILE"
fi

# Keep the newest N files in a folder. Names sort by date, so oldest come first.
prune() {
  local folder="$1" keep="$2"
  local files
  rclone mkdir "$REMOTE/$folder" # no-op on object storage; makes a first run safe
  files="$(rclone lsf --files-only "$REMOTE/$folder" | sort)"
  local count
  count="$(printf '%s\n' "$files" | grep -c . || true)"
  if [ "$count" -gt "$keep" ]; then
    printf '%s\n' "$files" | head -n "$((count - keep))" | while read -r old; do
      rclone deletefile "$REMOTE/$folder/$old"
    done
  fi
}

prune daily 7
prune weekly 4
echo "backup ok: $FILE"
