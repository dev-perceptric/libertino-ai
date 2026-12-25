#!/usr/bin/env bash
# Runs watch.sh against a fake curl: no network, no real email. Usage: bash infra/server/watch.test.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/state"

cat > "$T/bin/curl" <<'FAKE'
#!/usr/bin/env bash
url=""; data=""
while [ $# -gt 0 ]; do
  case $1 in
    -d) data=$2; shift 2 ;;
    -H|-o|-X|--max-time) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
if [ "$url" = "https://fake-resend/emails" ]; then printf '%s\n' "$data" >> "$MAIL_LOG"; exit 0; fi
case " $FAKE_DOWN " in *" $url "*) exit 22 ;; esac
exit 0
FAKE
chmod +x "$T/bin/curl"
printf 'RESEND_API_KEY=test-key\nALERT_EMAIL=owner@example.com\n' > "$T/env"

export PATH="$T/bin:$PATH" MAIL_LOG="$T/mail" WATCH_ENV_FILE="$T/env" WATCH_STATE_DIR="$T/state" \
  WATCH_RESEND_URL=https://fake-resend/emails WATCH_URLS="https://api.test/healthz https://web.test/login" \
  WATCH_TRY_DELAY=0 WATCH_BACKUP_OK="$T/last-ok"
: > "$MAIL_LOG"
date -u -d @1000000 +%Y-%m-%dT%H:%M:%SZ > "$T/last-ok"

fails=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected [$3] got [$2]"; fails=1; fi
}
mails() { wc -l < "$MAIL_LOG" | tr -d ' '; }
last_subject() { tail -1 "$MAIL_LOG" | python3 -c 'import json,sys;print(json.load(sys.stdin)["subject"])'; }
run() { WATCH_NOW=$1 FAKE_DOWN=${2:-} bash "$HERE/watch.sh" > /dev/null; }

run 1000060
check "all up sends nothing" "$(mails)" 0
run 1000120 "https://web.test/login"
check "first failure emails" "$(mails)" 1
check "down subject" "$(last_subject)" "Libertino is down"
check "the email names the address" "$(tail -1 "$MAIL_LOG" | grep -c 'https://web.test/login')" 1
check "the key is not in the email" "$(grep -c test-key "$MAIL_LOG" || true)" 0
run 1000180 "https://web.test/login"
check "no repeat a minute later" "$(mails)" 1
run 1003720 "https://web.test/login"
check "hourly reminder" "$(last_subject)" "Libertino is still down"
run 1003780
check "back up emails once" "$(last_subject)" "Libertino is back up"
check "back up names the minutes" "$(tail -1 "$MAIL_LOG" | grep -c '61 minutes')" 1
before=$(mails)
run 1003840
check "up again sends nothing" "$(mails)" "$before"
run $((1000000 + 27 * 3600))
check "late backup emails" "$(last_subject)" "Libertino backup is late"
before=$(mails)
run $((1000000 + 28 * 3600))
check "late backup emails once a day" "$(mails)" "$before"
rm -f "$T/env"; : > "$MAIL_LOG"; rm -f "$T/state"/*
run 1000120 "https://api.test/healthz"
check "no ALERT_EMAIL: logs only" "$(mails)" 0
exit "$fails"
