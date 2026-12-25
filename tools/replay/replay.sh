#!/usr/bin/env bash
# Builds the web exactly as it is published and serves it with a recorded rush
# hour of Renfe instead of the live trains, to measure the frame rate (RNF-2).
# Everything stays in data/, which never goes to the repository nor to the site.
#
# Usage: tools/replay/replay.sh [start, UTC]
# Then open http://<this computer>:5173/?medir=fps. Every load starts again.
set -euo pipefail
cd "$(dirname "$0")/../.."
export REPLAY_START=${1:-2026-11-09T17:50:45Z} # the busiest minutes inside the model
export REPLAY_CAPTURE=$PWD/data/capture
export REPLAY_SITE=$PWD/data/replay/site
python=${PYTHON:-}
if [ -z "$python" ]; then
  if [ -x .venv/bin/python ]; then python=.venv/bin/python; else python=python3; fi
fi
(cd web && npm run build --silent)
rm -rf "$REPLAY_SITE"
mkdir -p "$REPLAY_SITE"
cp -r web/dist/. workers/web/static/. "$REPLAY_SITE"/
"$python" tools/replay/schedule.py --day "${REPLAY_START%%T*}" --out "$REPLAY_SITE/schedule"
cd web
exec npx vite preview --config replay.config.ts
