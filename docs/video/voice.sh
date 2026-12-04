#!/bin/bash
# Reads narration.json aloud with Piper, one WAV per line, into $OUT/voice,
# saying the words in pronunciations.json as spelled there. Line ids as
# arguments redo just those lines.
# PIPER_PY: a folder with piper-tts installed (pip install --target).
# VOICE: a Piper .onnx voice model.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${OUT:?set OUT to a work folder}" "${PIPER_PY:?}" "${VOICE:?}"
mkdir -p "$OUT/voice"
python3 - "$HERE/narration.json" "$HERE/pronunciations.json" "$@" <<'PY' | while IFS=$'\t' read -r id text; do
import json, re, sys
say = {k: v for k, v in json.load(open(sys.argv[2])).items() if k != "_"}
only = set(sys.argv[3:])
for l in json.load(open(sys.argv[1])):
    if only and l["id"] not in only:
        continue
    text = l["text"]
    for word, spoken in say.items():
        text = re.sub(rf"\b{re.escape(word)}\b", spoken, text)
    print(f"{l['id']}\t{text}")
PY
  echo "$text" | PYTHONPATH="$PIPER_PY" python3 -m piper -m "$VOICE" --length-scale "${PACE:-1.0}" --sentence-silence 0.35 -f "$OUT/voice/$id.wav" 2>/dev/null
  printf "%-10s %s s\n" "$id" "$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/voice/$id.wav")"
done
