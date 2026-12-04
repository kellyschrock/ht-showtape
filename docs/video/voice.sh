#!/bin/bash
# Reads narration.json aloud, one WAV per line, into $OUT/voice, saying the
# words in pronunciations.json as spelled there. Line ids as arguments redo
# just those lines.
#
# VOICE=kokoro:af_heart (the default) uses Kokoro: KOKORO_PY is a folder with
#   kokoro-onnx installed (pip install --target), KOKORO_MODELS holds
#   kokoro-v1.0.onnx and voices-v1.0.bin.
# VOICE=/path/to/voice.onnx uses Piper: PIPER_PY has piper-tts installed.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${OUT:?set OUT to a work folder}"
VOICE="${VOICE:-kokoro:af_heart}"
case "$VOICE" in
  kokoro:*) : "${KOKORO_PY:?}" "${KOKORO_MODELS:?}" ;;
  *) : "${PIPER_PY:?}" ;;
esac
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
  if [[ "$VOICE" == kokoro:* ]]; then
    echo "$text" | PYTHONPATH="$KOKORO_PY" python3 "$HERE/kokoro-say.py" "$KOKORO_MODELS" "${VOICE#kokoro:}" "$OUT/voice/$id.wav" "${PACE:-1.0}" 2>/dev/null
  else
    echo "$text" | PYTHONPATH="$PIPER_PY" python3 -m piper -m "$VOICE" --length-scale "${PACE:-1.0}" --sentence-silence 0.35 -f "$OUT/voice/$id.wav" 2>/dev/null
  fi
  printf "%-10s %s s\n" "$id" "$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/voice/$id.wav")"
done
