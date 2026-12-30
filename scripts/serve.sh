#!/usr/bin/env bash
# Serve the static game on http://localhost:8080
cd "$(dirname "$0")/../web"
PORT="${1:-8080}"
exec python3 -m http.server "$PORT" --bind 127.0.0.1
