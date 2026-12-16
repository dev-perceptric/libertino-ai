#!/usr/bin/env bash
# Lives on the OVH server at /home/ubuntu/libertino/deploy.sh. GitHub Actions' Libertino key may run this and
# nothing else (forced command in /home/ubuntu/.ssh/authorized_keys):
#   command="/home/ubuntu/libertino/deploy.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAA... github-libertino-deploy
#
# It reads a .tar.gz on stdin (infra/server/apply.sh, the compose files, migrations and secrets.env), unpacks it
# into a private temp folder, runs apply.sh as root and deletes the folder.
set -euo pipefail

exec 9>/tmp/libertino-deploy.lock
flock -w 600 9 || { echo "deploy: another deploy is still running" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
chmod 700 "$WORK"
head -c 20000000 | tar -xz -C "$WORK"
sudo -n bash "$WORK/apply.sh" "$WORK"
