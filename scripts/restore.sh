#!/bin/sh
# Restores a backup made by backup.sh into a RUNNING stack. Replaces current data. Usage: scripts/restore.sh backups/<timestamp>
set -eu
[ -d "${1:-}" ] || { echo "usage: $0 backups/<timestamp>"; exit 1; }
printf "This REPLACES the current database and lab files. Type 'restore' to continue: "
read -r ok; [ "$ok" = "restore" ] || exit 1
docker compose stop server web
docker compose exec -T db pg_restore -U carebridge -d carebridge --clean --if-exists --no-owner < "$1/db.dump"
docker compose run --rm --no-deps -T --entrypoint sh server -c 'rm -rf /data/files/* && tar -C /data -xf -' < "$1/files.tar"
docker compose start server web
echo "Restored from $1"
