#!/usr/bin/env bash
# Build the Windows bundle with Docker only (the Codespace has Docker, not Node / pip):
#   ./deploy/windows/build.sh            -> deploy/windows/build/MABAT  and  deploy/windows/build/MABAT.zip
# Extra arguments go to build_bundle.py, e.g. --no-installers.
set -euo pipefail
cd "$(dirname "$0")/../.."
# MABAT_DOCKER_ARGS: extra `docker run` flags, e.g. a proxy and its CA behind a corporate network (optional)
X=(${MABAT_DOCKER_ARGS:-})
echo "== frontend (node:22)"
docker run --rm "${X[@]}" -v "$PWD/frontend:/src" -w /src node:22 sh -c "npm ci --no-audit --no-fund && npm run build"
echo "== bundle (python:3.12)"
docker run --rm "${X[@]}" -v "$PWD:/src" -w /src python:3.12 python deploy/windows/build_bundle.py --skip-frontend-build "$@"
echo "== zip (to download from the Codespace)"
docker run --rm -v "$PWD/deploy/windows/build:/b" -w /b python:3.12 sh -c \
  "rm -f MABAT.zip && python -m zipfile -c MABAT.zip MABAT && chown -R $(id -u):$(id -g) /b"
ls -lh deploy/windows/build/MABAT.zip
