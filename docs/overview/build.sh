#!/bin/bash
# Prints the overview deck to docs/Motion-Studio-overview.pdf with headless
# Chrome (or Chromium). Each slide is one 1280 x 720 page.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$HERE/../Motion-Studio-overview.pdf"
CHROME="${CHROME:-$(command -v google-chrome || command -v chromium || command -v chromium-browser || true)}"
[ -n "$CHROME" ] || { echo "Needs Chrome or Chromium (or set CHROME=/path/to/it)." >&2; exit 1; }
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --allow-file-access-from-files \
  --virtual-time-budget=5000 --print-to-pdf="$OUT" "file://$HERE/index.html" 2>/dev/null
echo "Wrote $(cd "$(dirname "$OUT")" && pwd)/$(basename "$OUT")"
