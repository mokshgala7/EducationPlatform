#!/bin/bash
# Installs or updates the API on the API server: latest main from GitHub, private files from the private
# S3 bucket, build, restart, and HTTPS through Caddy. Run through AWS Systems Manager:
#   api-deploy.sh <api-hostname> <private-bucket>
# Safe to run again; each run deploys the current main branch.
set -euo pipefail
HOST=$1
BUCKET=$2
REGION=ap-south-1
REPO=https://github.com/mokshgala7/EducationPlatform.git
ROOT=/opt/beyondsure
APP=$ROOT/app
ETC=$ROOT/etc
NODE_IMAGE=node:22-bookworm-slim

for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 5; done
mkdir -p "$ETC"
chmod 700 "$ETC"

if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Code
# The build runs as an unprivileged user that owns the checkout; let root keep updating it.
export HOME="${HOME:-/root}" # Systems Manager runs commands without HOME
git config --global --get-all safe.directory | grep -qx "$APP" || git config --global --add safe.directory "$APP"
# A private repository is read with a read-only deploy key kept on this server (public half added under the
# repository's Settings -> Deploy keys). Without the key the repository must be public.
if [ -f "$ETC/github-deploy-key" ]; then
  REPO=git@github.com:mokshgala7/EducationPlatform.git
  echo "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl" > "$ETC/github-known-hosts"
  export GIT_SSH_COMMAND="ssh -i $ETC/github-deploy-key -o IdentitiesOnly=yes -o UserKnownHostsFile=$ETC/github-known-hosts -o StrictHostKeyChecking=yes"
fi
[ -d "$APP/.git" ] || git clone --quiet "$REPO" "$APP"
git -C "$APP" remote set-url origin "$REPO"
git -C "$APP" fetch --quiet origin main
git -C "$APP" reset --hard --quiet origin/main
echo "Deploying $(git -C "$APP" log --oneline -1)"

# Private answer keys and scoring configuration (never in Git)
mkdir -p "$APP/backend/private"
aws s3 sync --quiet --region "$REGION" --delete "s3://$BUCKET/private/" "$APP/backend/private/"
chmod -R go-rwx "$APP/backend/private"

# Settings (written once; the export salt is kept between deploys)
[ -f "$ETC/pilot-salt" ] || openssl rand -hex 32 > "$ETC/pilot-salt"
APP_PW=$(aws secretsmanager get-secret-value --region "$REGION" --secret-id beyondsure-education/mongodb-app --query SecretString --output text | jq -r .password)
umask 077
cat > "$ETC/api.env" <<EOF
NODE_ENV=production
PORT=5000
API_HOST=127.0.0.1
TRUST_PROXY_HOPS=1
MONGODB_URI=mongodb://bsapp:${APP_PW}@10.61.1.20:27017/beyondsure_education?authSource=admin&replicaSet=rs0
FRONTEND_URL=https://education-platform-iota-inky.vercel.app
ELIGIBILITY_MODE=academic
ASSESSMENT_COHORT=bfsi-college-demo-1
MEMORY_POOL_EXHAUSTION=new_cycle
PROTOTYPE_DIRECT_STAGE_ACCESS=false
PROCTORING_LOG_RETENTION_DAYS=180
PILOT_EXPORT_SALT=$(cat "$ETC/pilot-salt")
EOF
umask 022

# Build as the unprivileged node user (uid 1000)
chown -R 1000:1000 "$APP"
docker run --rm --user 1000:1000 -e HOME=/tmp -v "$APP:/app" -w /app "$NODE_IMAGE" \
  sh -c "npm ci --include=dev --no-audit --no-fund --loglevel=error && npm run build -w shared >/dev/null && npm run build -w backend >/dev/null"

# Run (only on localhost; Caddy is the public entry)
docker rm -f education-api >/dev/null 2>&1 || true
docker run -d --name education-api --restart always --network host --user 1000:1000 \
  -v "$APP:/app:ro" -w /app --env-file "$ETC/api.env" \
  --log-opt max-size=20m --log-opt max-file=5 \
  "$NODE_IMAGE" node backend/dist/server.js >/dev/null

# HTTPS (free certificate from Let's Encrypt, renewed automatically)
cat > "$ETC/Caddyfile" <<EOF
$HOST {
	encode gzip
	reverse_proxy 127.0.0.1:5000
}
EOF
if docker ps -a --format '{{.Names}}' | grep -qx caddy; then
  docker restart caddy >/dev/null
else
  docker run -d --name caddy --restart always --network host \
    -v "$ETC/Caddyfile:/etc/caddy/Caddyfile:ro" -v caddy_data:/data -v caddy_config:/config \
    --log-opt max-size=10m --log-opt max-file=3 caddy:2 >/dev/null
fi

for _ in $(seq 1 40); do
  curl -fsS "http://127.0.0.1:5000/api/v1/health" >/dev/null 2>&1 && break
  sleep 3
done
echo "API local health: $(curl -fsS http://127.0.0.1:5000/api/v1/health || echo FAILED)"
docker logs --tail 5 education-api 2>&1 | grep -v -i "mongodb://" || true
