"""Reads stdin aloud with Kokoro and writes a WAV.

    kokoro-say.py MODEL_DIR VOICE OUT.wav [SPEED]

MODEL_DIR holds kokoro-v1.0.onnx and voices-v1.0.bin. Voices starting with
b (bf_emma, ...) are British; the rest are read as American English.
Needs the kokoro-onnx package.
"""
import sys
import wave

import numpy as np
from kokoro_onnx import Kokoro

model_dir, voice, out = sys.argv[1:4]
speed = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
k = Kokoro(f"{model_dir}/kokoro-v1.0.onnx", f"{model_dir}/voices-v1.0.bin")
audio, sr = k.create(sys.stdin.read().strip(), voice=voice, speed=speed, lang="en-gb" if voice.startswith("b") else "en-us")
audio = np.clip(np.asarray(audio, dtype=np.float32), -1, 1)
with wave.open(out, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(sr)
    w.writeframes((audio * 32767).astype("<i2").tobytes())
