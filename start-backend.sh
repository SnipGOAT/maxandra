#!/bin/sh
set -e
mkdir -p "$(dirname "${DATABASE_PATH:-/data/maxandra.sqlite}")"
cd /app/backend
exec node dist/main
