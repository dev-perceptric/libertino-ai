#!/usr/bin/env bash
# Every-minute check, installed by apply.sh as /usr/local/sbin/libertino-watch and run by the libertino-watch timer.
# Emails through Resend when libertino.chat, app.libertino.chat or api.libertino.chat stops answering, every hour while it stays down,
# and once when it is back. Also emails once a day if the nightly backup is late.
# Settings come from /etc/libertino-watch.env (RESEND_API_KEY, ALERT_EMAIL). With no ALERT_EMAIL it only logs.
# Prints and sends only addresses, states and times. Never a key.
set -uo pipefail

ENV_FILE=${WATCH_ENV_FILE:-/etc/libertino-watch.env}
STATE_DIR=${WATCH_STATE_DIR:-/var/lib/libertino-watch}
BACKUP_OK=${WATCH_BACKUP_OK:-/var/backups/libertino/last-ok}
RESEND_URL=${WATCH_RESEND_URL:-https://api.resend.com/emails}
URLS=${WATCH_URLS:-"https://api.libertino.chat/healthz https://libertino.chat https://app.libertino.chat/login"}
TRIES=3
TRY_DELAY=${WATCH_TRY_DELAY:-10}
REMIND_SECONDS=3600
BACKUP_LATE_SECONDS=$((26 * 3600))
NOW=${WATCH_NOW:-$(date -u +%s)}

RESEND_API_KEY=
ALERT_EMAIL=
# shellcheck disable=SC1090
[ -f "$ENV_FILE" ] && . "$ENV_FILE"
mkdir -p "$STATE_DIR"

log() { echo "watch: $*"; }

send() {
  local subject=$1 text=$2 body
  if [ -z "$ALERT_EMAIL" ] || [ -z "$RESEND_API_KEY" ]; then
    log "no ALERT_EMAIL set, not emailing: $subject"
    return 0
  fi
  body=$(SUBJECT="$subject" TEXT="$text" TO="$ALERT_EMAIL" python3 -c 'import json,os;print(json.dumps({"from":"Libertino alerts <alerts@libertino.chat>","to":[os.environ["TO"]],"subject":os.environ["SUBJECT"],"text":os.environ["TEXT"]}))')
  if curl -fsS --max-time 20 -X POST "$RESEND_URL" -H "Authorization: Bearer $RESEND_API_KEY" -H 'Content-Type: application/json' -d "$body" -o /dev/null; then
    log "emailed: $subject"
  else
    log "could not email: $subject"
  fi
}

# Echoes the first address that fails all tries, or nothing when every address answers.
first_down() {
  local url i
  for url in $URLS; do
    for i in $(seq 1 "$TRIES"); do
      curl -fsS --max-time 15 -o /dev/null "$url" 2>/dev/null && continue 2
      [ "$i" -lt "$TRIES" ] && sleep "$TRY_DELAY"
    done
    echo "$url"
    return
  done
}

minutes() { echo $(( ($1 + 59) / 60 )); }
when() { date -u -d "@$1" '+%Y-%m-%d %H:%M UTC'; }

down_file="$STATE_DIR/down-since"
remind_file="$STATE_DIR/last-reminder"
failing=$(first_down)

if [ -n "$failing" ]; then
  if [ ! -f "$down_file" ]; then
    echo "$NOW" > "$down_file"
    echo "$NOW" > "$remind_file"
    log "down: $failing"
    send "Libertino is down" "$failing did not answer $TRIES times in a row at $(when "$NOW")."
  elif [ $((NOW - $(cat "$remind_file"))) -ge "$REMIND_SECONDS" ]; then
    echo "$NOW" > "$remind_file"
    since=$(cat "$down_file")
    log "still down: $failing"
    send "Libertino is still down" "$failing has been down for $(minutes $((NOW - since))) minutes, since $(when "$since")."
  fi
elif [ -f "$down_file" ]; then
  since=$(cat "$down_file")
  rm -f "$down_file" "$remind_file"
  log "back up"
  send "Libertino is back up" "Libertino is answering again after $(minutes $((NOW - since))) minutes down, since $(when "$since")."
fi

# The nightly backup writes last-ok. Warn once a day when it is older than 26 hours.
late_file="$STATE_DIR/backup-late-sent"
if [ -f "$BACKUP_OK" ]; then
  last=$(date -u -d "$(cat "$BACKUP_OK")" +%s 2>/dev/null || echo 0)
  if [ $((NOW - last)) -ge "$BACKUP_LATE_SECONDS" ]; then
    if [ ! -f "$late_file" ] || [ $((NOW - $(cat "$late_file"))) -ge 86400 ]; then
      echo "$NOW" > "$late_file"
      log "backup late"
      send "Libertino backup is late" "The last good database backup was at $(when "$last"). Check: journalctl -u libertino-backup"
    fi
  else
    rm -f "$late_file"
  fi
fi
exit 0
