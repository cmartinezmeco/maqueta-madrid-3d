#!/usr/bin/env bash
# Checks the whole project with one command: every test suite, the types and
# the web opened in a phone-sized browser. The suites run at the same time.
#
# Usage: tools/verify/verify.sh [--no-web]
#   --no-web  skip the browser check, which needs Google Chrome
set -uo pipefail
cd "$(dirname "$0")/../.."
python=${PYTHON:-}
if [ -z "$python" ]; then
  if [ -x .venv/bin/python ]; then python=.venv/bin/python; else python=python3; fi
fi
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
names=()
pids=()

run() { # name, command...
  local name=$1
  shift
  "$@" >"$logs/$name" 2>&1 &
  names+=("$name")
  pids+=($!)
}
node_suite() { (cd "$1" && npm test --silent && npm run --silent typecheck); }

run python "$python" -m pytest -q
run ingest-worker node_suite workers/ingest
run web-worker node_suite workers/web
run web node_suite web
run legacy-ingest node_suite ingest
run legacy-scene node_suite prototype/scene
[ "${1:-}" = "--no-web" ] || run phone node tools/verify/phone.mjs data/verify/phone.png

failed=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then
    summary=$(grep -hE '^ +Tests |[0-9]+ passed|^Phone' "$logs/${names[$i]}" | tail -1 | sed 's/\x1b\[[0-9;]*m//g; s/^ *//')
    printf 'ok    %-14s %s\n' "${names[$i]}" "$summary"
  else
    failed=1
    printf 'FAIL  %s\n' "${names[$i]}"
    tail -40 "$logs/${names[$i]}" | sed 's/^/      /'
  fi
done
[ $failed = 0 ] && echo "Everything passes." || echo "Something fails."
exit $failed
