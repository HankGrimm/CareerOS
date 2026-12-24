#!/usr/bin/env bash
set -euo pipefail

REPO=/home/hua/hgn/Lujie-Careerkit
DEPLOY_DIR=/home/hua/hgn/careeros-autodeploy
STATE_DIR=$DEPLOY_DIR/state
LOG=$DEPLOY_DIR/deploy.log
BACKUP_DIR=/home/hua/hgn/backups
LOCK=$STATE_DIR/deploy.lock
SHA_FILE=$STATE_DIR/last-sha
CONTAINER=lujie-careerkit-lujie-careerkit-1
IMAGE=lujie-careerkit:local
PREVIOUS_IMAGE=lujie-careerkit:previous

mkdir -p "$STATE_DIR" "$BACKUP_DIR"

# systemd --user does not inherit supplementary groups; re-exec with docker group via setuid sg
# Must happen BEFORE taking the flock, otherwise the child inherits the locked fd and self-locks.
if [ "${CAREEOS_DEPLOY_ELEVATED:-0}" != "1" ] && ! docker info >/dev/null 2>&1; then
  exec sg docker -c "$(printf 'CAREEOS_DEPLOY_ELEVATED=1 %q ' "$0" "$@")"
fi

exec 9>"$LOCK"
flock -n 9 || { echo "$(date -Is) another deploy in progress, skip" >> "$LOG"; exit 0; }

log() { echo "$(date -Is) $*" | tee -a "$LOG"; }

REMOTE_SHA=$(git -C "$REPO" ls-remote origin refs/heads/main | awk 'NR==1{print $1}')
if [ -z "$REMOTE_SHA" ]; then
  log "ERROR cannot resolve origin/main"
  exit 1
fi

CURRENT_SHA=$(git -C "$REPO" rev-parse HEAD)
LAST_SHA=$(cat "$SHA_FILE" 2>/dev/null || true)

if [ "${FORCE:-0}" != "1" ] && [ "$REMOTE_SHA" = "$CURRENT_SHA" ] && [ "$REMOTE_SHA" = "$LAST_SHA" ]; then
  exit 0
fi

log "==> deploy start remote=$REMOTE_SHA current=$CURRENT_SHA"

ts=$(date +%Y%m%d-%H%M%S)
if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  docker exec "$CONTAINER" sh -c 'cat /data/dev.db' > "$BACKUP_DIR/dev.db.bak-$ts"
  chmod 600 "$BACKUP_DIR/dev.db.bak-$ts"
  ls -1t "$BACKUP_DIR"/dev.db.bak-* 2>/dev/null | tail -n +11 | xargs -r rm -f
  log "database backed up -> $BACKUP_DIR/dev.db.bak-$ts"
  OLD_IMAGE=$(docker inspect -f '{{.Image}}' "$CONTAINER")
  docker tag "$OLD_IMAGE" "$PREVIOUS_IMAGE"
  log "previous image tagged -> $PREVIOUS_IMAGE"
fi

git -C "$REPO" fetch --prune origin >> "$LOG" 2>&1
git -C "$REPO" reset --hard "$REMOTE_SHA" >> "$LOG" 2>&1

if (cd "$REPO" && docker compose up -d --build >> "$LOG" 2>&1); then
  ok=0
  for _ in $(seq 1 30); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --noproxy '*' http://127.0.0.1:3000/login || true)
    if [ "$code" = "200" ]; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" = "1" ]; then
    echo "$REMOTE_SHA" > "$SHA_FILE"
    log "==> deploy SUCCESS $REMOTE_SHA"
    exit 0
  fi
  log "ERROR healthcheck failed (/login did not return 200)"
else
  log "ERROR docker compose build/start failed"
fi

log "==> rolling back to $CURRENT_SHA / $PREVIOUS_IMAGE"
if docker image inspect "$PREVIOUS_IMAGE" >/dev/null 2>&1; then
  docker tag "$PREVIOUS_IMAGE" "$IMAGE"
fi
git -C "$REPO" reset --hard "$CURRENT_SHA" >> "$LOG" 2>&1 || true
(cd "$REPO" && docker compose up -d --no-build >> "$LOG" 2>&1) || true
exit 1
