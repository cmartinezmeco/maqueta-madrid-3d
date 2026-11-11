#!/usr/bin/env bash
# Build the static files of the site into dist/: the web (web/), the committed
# data in static/ (tiles, tracks, outline) and the schedule.
# The schedule keeps today's and yesterday's service days as published.
# Extra arguments go to tools/schedule/build.py (for example --gtfs path.zip).
set -euo pipefail
cd "$(dirname "$0")"
root=../..
python=${PYTHON:-}
if [ -z "$python" ]; then
  if [ -x "$root/.venv/bin/python" ]; then python=$root/.venv/bin/python; else python=python3; fi
fi
rm -rf dist
mkdir -p dist
(cd "$root/web" && npm run build)
cp -r "$root/web/dist/." dist/
cp -r static/. dist/  # data built once and kept in the repository, such as tracks.json
"$python" "$root/tools/schedule/build.py" --out dist/schedule \
  --published https://mapa.maquetamadrid3d.workers.dev/schedule "$@"
