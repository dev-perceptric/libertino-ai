#!/usr/bin/env bash
# Runs on the OVH server: bash /opt/libertino/scripts/deploy.sh v0.1.0
# Writes the tag into .env, so every later `docker compose` command (logs, stop, rollback) works without TAG.
set -euo pipefail

TAG="${1:?usage: deploy.sh <tag>}"
DIR="${LIBERTINO_DIR:-/opt/libertino}"
DOCKER="${DOCKER:-docker}"
cd "$DIR"

if grep -q '^TAG=' .env; then
  sed -i "s/^TAG=.*/TAG=${TAG}/" .env
else
  printf 'TAG=%s\n' "$TAG" >> .env
fi

"$DOCKER" compose pull
"$DOCKER" compose up -d
"$DOCKER" compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile
echo "deployed ${TAG}"
