#!/bin/sh
# Backs up the database and lab files into ./backups/<timestamp>/. Run from the repo root next to docker-compose.yml.
set -eu
dir="backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$dir"
docker compose exec -T db pg_dump -U carebridge -Fc carebridge > "$dir/db.dump"
docker compose exec -T server tar -C /data -cf - files > "$dir/files.tar"
echo "Backup written to $dir"
echo "Copy it OFF this machine (and encrypt it): it contains patient data."
