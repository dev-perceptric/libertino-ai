#!/usr/bin/env bash
# Installs or updates Libertino (this Plane fork) on the OVH server. Run as root, from a folder that holds
# this script and docker-compose.yml. Running it again is safe.
#
# The first run also retires the old AI scribe that used to live at libertino.chat: it dumps the scribe's
# database to /var/backups/libertino, stops its containers (the volumes are kept), and turns off its
# backup and site-check timers.
set -euo pipefail
SRC=$(cd "$(dirname "$0")" && pwd)
APP=/docker/libertino
BACKUPS=/var/backups/libertino
COMPOSE=(docker compose -p libertino -f "$APP/docker-compose.yml")
log() { echo "== $*"; }

# The app's own address. It has to lead to this server before anything changes, or nobody could open the app.
APP_HOST=app.libertino.chat
address() { getent ahostsv4 "$1" | awk 'NR==1 {print $1}' || true; }
if [ -z "$(address "$APP_HOST")" ] || [ "$(address "$APP_HOST")" != "$(address libertino.chat)" ]; then
	echo "$APP_HOST doesn't lead to this server yet. Nothing was changed."
	echo "Add this DNS record in Cloudflare, wait a few minutes and run this again:"
	echo "  type A, name app, content $(address libertino.chat), proxy off (DNS only)"
	exit 1
fi

mkdir -p "$BACKUPS" && chmod 700 "$BACKUPS"

# 1. Pull the new images first, so nothing is stopped if a pull fails.
log "pulling images"
docker compose -p libertino-pull -f "$SRC/docker-compose.yml" --env-file /dev/null pull -q 2>&1 | grep -v 'variable is not set' || true
for s in proxy web space admin live api; do
	docker image inspect "ghcr.io/dev-perceptric/libertino-plane-$s:latest" >/dev/null
done

# 2. Retire the scribe: its site check and backup timers first (so no false alarm), then its containers.
for t in libertino-watch.timer libertino-backup.timer; do
	if systemctl is-enabled --quiet "$t" 2>/dev/null; then systemctl disable --now "$t"; log "turned off $t"; fi
done
if docker ps -a --format '{{.Names}}' | grep -qE '^(libertino-gateway-1|sb-libertino-db-1)$'; then
	if docker ps --format '{{.Names}}' | grep -qx sb-libertino-db-1; then
		f="$BACKUPS/scribe-final-$(date -u +%Y%m%d-%H%M%S).sql.gz"
		log "dumping the scribe database to $f"
		docker exec sb-libertino-db-1 pg_dumpall -U postgres | gzip > "$f"
		chmod 600 "$f"
	fi
	[ -f "$APP/.env" ] && cp -p "$APP/.env" "$BACKUPS/scribe-libertino.env"
	[ -f "$APP/docker-compose.yml" ] && cp -p "$APP/docker-compose.yml" "$BACKUPS/scribe-docker-compose.yml"
	log "stopping the scribe"
	docker rm -f libertino-gateway-1 libertino-web-1 libertino-valkey-1 2>/dev/null || true
	[ -f /docker/sb-libertino/docker-compose.yml ] && (cd /docker/sb-libertino && docker compose down)
	touch /docker/sb-libertino/.no-autodeploy
fi

# 3. Secrets: made once, kept in secrets.env. The Resend key carries over from the scribe for email.
mkdir -p "$APP"
cd "$APP"
umask 077
if [ ! -f secrets.env ]; then
	gen() { openssl rand -hex 32; }
	{
		echo "SECRET_KEY=$(gen)"
		echo "LIVE_SERVER_SECRET_KEY=$(gen)"
		echo "POSTGRES_PASSWORD=$(gen)"
		echo "RABBITMQ_PASSWORD=$(gen)"
		echo "AWS_ACCESS_KEY_ID=$(openssl rand -hex 10)"
		echo "AWS_SECRET_ACCESS_KEY=$(gen)"
	} > secrets.env
	resend=$(grep -h '^RESEND_API_KEY=' "$BACKUPS/scribe-libertino.env" 2>/dev/null | tail -1 | cut -d= -f2- || true)
	if [ -n "$resend" ]; then
		echo "RESEND_API_KEY=$resend" >> secrets.env
		echo "ENABLE_SMTP=1" >> secrets.env
	fi
	log "created secrets.env"
fi
cp secrets.env .env
cp "$SRC/docker-compose.yml" docker-compose.yml
chmod 644 docker-compose.yml

# 4. Start Plane.
log "starting Libertino"
"${COMPOSE[@]}" up -d --remove-orphans

log "waiting for the API"
for i in $(seq 1 90); do
	if "${COMPOSE[@]}" exec -T proxy wget -qO- http://api:8000/api/instances/ >/dev/null 2>&1; then echo "API is up"; break; fi
	[ "$i" = 90 ] && { "${COMPOSE[@]}" ps; "${COMPOSE[@]}" logs --tail 80 migrator api; exit 1; }
	sleep 5
done

# 5. The app moves to its own address once that has a certificate. Until then libertino.chat keeps both.
if ! grep -q '^APP_HOST=' secrets.env; then
	log "waiting for the certificate of $APP_HOST"
	for i in $(seq 1 36); do
		if curl -fsS -m 10 -o /dev/null "https://$APP_HOST/api/instances/" 2>/dev/null; then break; fi
		[ "$i" = 36 ] && { echo "No certificate after 3 minutes. The app still works at libertino.chat. Run this again later."; exit 1; }
		sleep 5
	done
	echo "APP_HOST=$APP_HOST" >> secrets.env
	cp secrets.env .env
	"${COMPOSE[@]}" up -d --remove-orphans
	for i in $(seq 1 60); do
		if curl -fsS -m 10 -o /dev/null "https://$APP_HOST/api/instances/" 2>/dev/null; then log "the app is at https://$APP_HOST"; break; fi
		[ "$i" = 60 ] && { "${COMPOSE[@]}" ps; "${COMPOSE[@]}" logs --tail 80 proxy api; exit 1; }
		sleep 5
	done
fi

# 6. First admin, made here so nobody else can claim /god-mode. The login is kept in admin-login.txt (mode 600).
if [ ! -f admin-login.txt ]; then
	pw="Lb-$(openssl rand -hex 12)"
	out=$("${COMPOSE[@]}" exec -T -e ADMIN_PW="$pw" api python manage.py shell -c '
import os, uuid
from django.contrib.auth.hashers import make_password
from django.utils import timezone
from plane.db.models import User, Profile
from plane.license.models import Instance, InstanceAdmin
instance = Instance.objects.first()
if InstanceAdmin.objects.exists():
    print("ADMIN_EXISTS")
else:
    user = User.objects.create(first_name="Libertino", last_name="Admin", email="admin@libertino.chat",
        username=uuid.uuid4().hex, password=make_password(os.environ["ADMIN_PW"]), is_password_autoset=False,
        is_active=True, last_active=timezone.now())
    Profile.objects.get_or_create(user=user, defaults={"company_name": "Libertino"})
    InstanceAdmin.objects.create(user=user, instance=instance)
    instance.is_setup_done = True
    instance.instance_name = "Libertino"
    instance.is_telemetry_enabled = False
    instance.save()
    print("ADMIN_CREATED")
')
	echo "$out" | tail -1
	if echo "$out" | grep -q ADMIN_CREATED; then
		printf 'email=admin@libertino.chat\npassword=%s\n' "$pw" > admin-login.txt
	fi
	# The API caches /api/instances/, so clear it or the app keeps saying setup isn't done.
	"${COMPOSE[@]}" exec -T api python manage.py clear_cache >/dev/null
fi

# 7. Nightly database backup, 14 days kept.
cat > /usr/local/sbin/libertino-plane-backup <<'SH'
#!/usr/bin/env bash
set -euo pipefail
d=/var/backups/libertino
umask 077
docker exec libertino-plane-db-1 pg_dump -U plane -d plane | gzip > "$d/plane-$(date -u +%Y%m%d).sql.gz"
find "$d" -name 'plane-*.sql.gz' -mtime +14 -delete
SH
chmod 755 /usr/local/sbin/libertino-plane-backup
cat > /etc/systemd/system/libertino-plane-backup.service <<'UNIT'
[Unit]
Description=Back up Libertino's Plane database
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/libertino-plane-backup
UNIT
cat > /etc/systemd/system/libertino-plane-backup.timer <<'UNIT'
[Unit]
Description=Nightly Libertino database backup
[Timer]
OnCalendar=*-*-* 03:17:00
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now libertino-plane-backup.timer >/dev/null

"${COMPOSE[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
