#!/bin/bash
# Sets up MongoDB (single-member replica set, access control on) on the database server.
# Run through AWS Systems Manager. Safe to run again: existing data, keys and users are kept.
set -euo pipefail
REGION=ap-south-1
PRIVATE_IP=10.61.1.20
DB_NAME=beyondsure_education

for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 5; done
secret() { aws secretsmanager get-secret-value --region "$REGION" --secret-id "$1" --query SecretString --output text | jq -r .password; }
ROOT_PW=$(secret beyondsure-education/mongodb-root)
APP_PW=$(secret beyondsure-education/mongodb-app)

# A little swap so a memory spike cannot stop the database.
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=1024 status=none && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

mkdir -p /data/db /data/keys
[ -f /data/keys/keyfile ] || openssl rand -base64 756 > /data/keys/keyfile
chmod 400 /data/keys/keyfile
chown 999:999 /data/keys/keyfile /data/db

if ! docker ps -a --format '{{.Names}}' | grep -qx mongo; then
  docker run -d --name mongo --restart always -p "$PRIVATE_IP:27017:27017" \
    -v /data/db:/data/db -v /data/keys:/keys:ro \
    -e MONGO_INITDB_ROOT_USERNAME=root -e MONGO_INITDB_ROOT_PASSWORD="$ROOT_PW" \
    --log-opt max-size=20m --log-opt max-file=5 \
    mongo:8.0 --replSet rs0 --keyFile /keys/keyfile --bind_ip_all --wiredTigerCacheSizeGB 0.6 >/dev/null
fi

mq() { docker exec mongo mongosh --quiet -u root -p "$ROOT_PW" --authenticationDatabase admin --eval "$1"; }
for _ in $(seq 1 60); do [ "$(mq 'db.adminCommand({ping:1}).ok' 2>/dev/null || true)" = "1" ] && break; sleep 3; done

mq "try { rs.status().ok } catch (e) { rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '$PRIVATE_IP:27017' }] }).ok }" >/dev/null
for _ in $(seq 1 40); do [ "$(mq 'db.hello().isWritablePrimary' 2>/dev/null || true)" = "true" ] && break; sleep 3; done

mq "
const admin = db.getSiblingDB('admin');
const roles = [{ role: 'readWrite', db: '$DB_NAME' }];
if (admin.getUser('bsapp')) admin.updateUser('bsapp', { pwd: '$APP_PW', roles });
else admin.createUser({ user: 'bsapp', pwd: '$APP_PW', roles });
print('Database ready: primary=' + db.hello().isWritablePrimary + ', app user present=' + !!admin.getUser('bsapp'));
"
