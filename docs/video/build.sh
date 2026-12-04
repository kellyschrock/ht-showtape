#!/bin/bash
# Builds the Motion Studio video from scratch. See README.md.
#   TOOLS=<folder with puppeteer-core and three>  PIPER_PY=<piper-tts folder>
#   VOICE=<piper .onnx voice>  OUT=<work folder>  ./build.sh [final.mp4]
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${TOOLS:?}" "${PIPER_PY:?}" "${VOICE:?}" "${OUT:?}"
export TOOLS OUT APP="${APP:-http://localhost:5199/}" PYTHONPATH="$PIPER_PY"
cd "$HERE"
node make-show.mjs
if ! curl -sf "$APP" >/dev/null; then
  (cd ../.. && exec npx vite --port 5199 --strictPort >"$OUT/vite.log" 2>&1) &
  VITE=$!; trap 'kill $VITE' EXIT
  until curl -sf "$APP" >/dev/null; do sleep 0.5; done
fi
./voice.sh
node capture-app.mjs
node render-sculpture.mjs
node render-overlays.mjs
node compose.mjs "${1:-$OUT/motion-studio.mp4}"
