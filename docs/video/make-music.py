"""A quiet synth bed for the video, made from sine waves so it is ours to use.

    python3 make-music.py out.wav SECONDS FINALE_AT

A pad from the start, a plucked arpeggio and bass from the first app scene,
a brighter shimmer for the finale, and a held D chord to finish on.
Needs numpy only.
"""
import sys
import wave

import numpy as np

SR = 44100
out, total, finale = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
BPM = 90
BEAT = 60 / BPM
BAR = 4 * BEAT
N = int(total * SR)
rng = np.random.default_rng(7)


def hz(midi):
    return 440.0 * 2 ** ((midi - 69) / 12)


# D major: Dmaj9, Bm7, Gmaj7, Asus4, two bars each.
CHORDS = [
    (50, [62, 66, 69, 73, 76]),
    (47, [59, 62, 66, 69, 74]),
    (43, [59, 62, 66, 67, 71]),
    (45, [57, 62, 64, 69, 73]),
]
END_CHORD = (50, [62, 66, 69, 74, 78])
ARP_START = 9.0
END_AT = total - 7.0  # where the last chord comes in

L = np.zeros(N)
R = np.zeros(N)


def add(sig, start, pan=0.0, gain=1.0):
    i = int(start * SR)
    if i >= N:
        return
    sig = sig[: N - i] * gain
    L[i : i + len(sig)] += sig * np.cos((pan + 1) * np.pi / 4)
    R[i : i + len(sig)] += sig * np.sin((pan + 1) * np.pi / 4)


def envelope(n, attack, release):
    e = np.ones(n)
    a, r = int(attack * SR), int(release * SR)
    e[:a] = np.linspace(0, 1, a) ** 2
    e[n - r :] *= np.linspace(1, 0, r) ** 2
    return e


def pad_note(f, dur, bright=1.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for detune in (-0.12, 0.0, 0.11):
        ff = f * 2 ** (detune / 12)
        for h in range(1, 7):
            s += np.sin(2 * np.pi * ff * h * t + rng.uniform(0, 6.28)) / h ** (1.9 - 0.4 * bright)
    s *= 1 + 0.08 * np.sin(2 * np.pi * 0.23 * t)
    return s * envelope(n, 1.4, 1.8) / 9


def pluck(f, dur=0.9):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t) * np.exp(-t * 9)
    return s * np.exp(-t * 5.5) * envelope(n, 0.004, 0.05)


def bass(f, dur):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.sin(2 * np.pi * f * t) + 0.2 * np.sin(4 * np.pi * f * t)
    return s * envelope(n, 0.03, 0.25) * np.exp(-t * 0.9)


# Pad and bass, chord by chord.
t = 0.0
k = 0
while t < END_AT:
    root, notes = CHORDS[k % len(CHORDS)]
    dur = min(2 * BAR, END_AT - t) + 1.8
    bright = 1.0 if t >= finale else 0.6
    for j, m in enumerate(notes):
        add(pad_note(hz(m), dur, bright), t, pan=(j - 2) * 0.25, gain=0.16)
    if t >= ARP_START - 0.01:
        for b in range(0, 8, 2):
            if t + b * BEAT < END_AT:
                add(bass(hz(root), 2 * BEAT), t + b * BEAT, gain=0.32)
    # Arpeggio: eighth notes up and down the chord, an octave up, ping-ponged.
    if t + 2 * BAR > ARP_START:
        order = [0, 1, 2, 3, 4, 3, 2, 1]
        for e in range(16):
            at = t + e * BEAT / 2
            if ARP_START <= at < END_AT:
                m = notes[order[e % 8]] + 12
                g = 0.11 if at < finale else 0.14
                add(pluck(hz(m)), at, pan=-0.5 if e % 2 else 0.5, gain=g)
                add(pluck(hz(m)), at + 3 * BEAT / 4, pan=0.5 if e % 2 else -0.5, gain=g * 0.35)
    # The finale's shimmer: the chord two octaves up, softly.
    if t >= finale - 0.01:
        for j, m in enumerate(notes[1:4]):
            add(pad_note(hz(m + 24), dur, 0.3), t, pan=(j - 1) * 0.6, gain=0.05)
    t += 2 * BAR
    k += 1

# The last chord, held and let ring out.
root, notes = END_CHORD
for j, m in enumerate(notes):
    add(pad_note(hz(m), total - END_AT + 0.5, 1.0), END_AT, pan=(j - 2) * 0.25, gain=0.17)
    add(pad_note(hz(m + 12), total - END_AT + 0.5, 0.3), END_AT, pan=(2 - j) * 0.3, gain=0.05)
add(bass(hz(root - 12), 6.0), END_AT, gain=0.4)
add(pluck(hz(notes[-1] + 12), 4.0), END_AT, gain=0.15)

# Reverb: a decaying noise impulse, convolved by FFT.
ir_n = int(2.8 * SR)
ir_t = np.arange(ir_n) / SR
irs = [rng.standard_normal(ir_n) * np.exp(-ir_t * 2.4) for _ in range(2)]
for ir in irs:
    ir[: int(0.02 * SR)] = 0
size = 1 << int(np.ceil(np.log2(N + ir_n)))
wetL = np.fft.irfft(np.fft.rfft(L, size) * np.fft.rfft(irs[0], size), size)[:N]
wetR = np.fft.irfft(np.fft.rfft(R, size) * np.fft.rfft(irs[1], size), size)[:N]
wet_gain = 0.35 * np.max(np.abs(L)) / max(np.max(np.abs(wetL)), 1e-9)
L = L + wetL * wet_gain
R = R + wetR * wet_gain

# Fade in and out, then normalize to -1 dBFS.
fade = np.ones(N)
fade[: int(1.5 * SR)] = np.linspace(0, 1, int(1.5 * SR))
fade[N - int(4 * SR) :] *= np.linspace(1, 0, int(4 * SR)) ** 1.5
L *= fade
R *= fade
peak = max(np.max(np.abs(L)), np.max(np.abs(R)))
stereo = np.stack([L, R], axis=1) / peak * 0.89
with wave.open(out, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((stereo * 32767).astype("<i2").tobytes())
print(f"wrote {out}: {total:.1f} s")
