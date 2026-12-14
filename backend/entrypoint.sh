#!/bin/sh
set -e
alembic upgrade head
if [ "${MABAT_AUTO_SEED:-false}" = "true" ]; then
  python -m app.seed --if-empty
fi
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers
