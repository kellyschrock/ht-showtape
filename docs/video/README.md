# Motion Studio video

A 90-second, customer-facing video of Motion Studio: the real app, recorded
from the browser build, playing a show for **Orrery**, a made-up kinetic
sculpture of six gimballed rings with one servo each. The narration is
Kokoro TTS, voice Heart (Apache 2.0, runs locally); Piper voices work too.
The music is generated from sine waves by `make-music.py`.

Everything is rendered frame by frame, not screen-recorded. The app's clock
only moves between frames, so playback in the recording runs at exactly show
speed. The sculpture's rings take their angles from the app's own code
(`resolveShow`, `sampleChannel`, `slew`), so it moves as a real figure
would, speed limits included. In the split-screen scene, it follows the
recording's playhead frame for frame, through the scrubbing too.

| File | What it does |
|---|---|
| `narration.json` | The script, one line per scene |
| `timeline.mjs` | The cut: scene order, lengths, when each line starts, captions |
| `make-show.mjs` | Writes `orrery.showtape`, the demo show (it opens in the app too) |
| `capture-app.mjs` | Drives the app in headless Chrome: clicks, drags, playback |
| `sculpture/index.html` | The Three.js sculpture |
| `render-sculpture.mjs` | Renders the sculpture clips |
| `overlays/index.html`, `render-overlays.mjs` | Title, captions, end card |
| `voice.sh`, `kokoro-say.py` | Reads the script with Kokoro, or Piper |
| `pronunciations.json` | Respellings for words the voice says wrong |
| `compose.mjs` | Cuts it all together with ffmpeg |

## Building

Needs Node 22, ffmpeg, Chrome, and Python 3 with numpy. The tools are kept
out of the project's own dependencies:

```bash
W=~/video-work                         # anywhere
mkdir -p $W/tools $W/voices && cd $W/tools
npm init -y && npm i puppeteer-core three
python3 -m pip install --target $W/tools/kk kokoro-onnx
cd $W/voices && curl -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx \
  -LO https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin

TOOLS=$W/tools KOKORO_PY=$W/tools/kk KOKORO_MODELS=$W/voices OUT=$W/out docs/video/build.sh
```

`VOICE=kokoro:af_bella` picks another Kokoro voice. For Piper, install
`piper-tts` the same way and pass `VOICE=/path/to/voice.onnx PIPER_PY=...`.
Check a Piper voice's model card for its license first: they vary.

It takes about half an hour, mostly Chrome's software WebGL. Each step can
be run on its own, and `capture-app.mjs` and `render-sculpture.mjs` take
scene names to redo just those.

To change the words, edit `narration.json`, run `voice.sh`, and check
that each line still fits its scene in `timeline.mjs`.

## Pronunciation

The voice guesses how to say a word from its spelling, and brand names fool it:
it says "Hitec" as "HIGH-dick". `pronunciations.json` maps such words to a
spelling it says right ("High-tech"), and `voice.sh` swaps them in on the
way to the voice, so the script keeps the real spelling.

To check a spelling without listening, print the phonemes Piper would use
(Kokoro reads phonemes from the same espeak rules):

```bash
PYTHONPATH=$W/tools/py python3 -c "
from piper import PiperVoice
v = PiperVoice.load('$W/voices/en_US-ryan-high.onnx')
print(v.phonemize('Six High-tech servos.'))"
```

`./voice.sh open close` redoes just those lines.
