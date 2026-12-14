#!/bin/sh
# Pull the latest version and rebuild/restart the stack (data is kept).
set -e
git pull --ff-only
docker compose up -d --build
echo "MABAT is up: open port 8080 (Codespaces: 'Ports' tab)."
