# Generated music bed for the reels (default 120 BPM; reels use 90): kick, offbeat hats, a low pad,
# a whoosh into each cut and a riser into the end card.
import numpy as np, wave, sys
SR = 44100; BPM = float(sys.argv[4]) if len(sys.argv) > 4 else 120; BEAT = 60 / BPM; DUR = float(sys.argv[2]); CUTS = [float(x) for x in sys.argv[3].split(',')]
n = int(SR * DUR); t = np.arange(n) / SR; mix = np.zeros(n)
rng = np.random.default_rng(3)
def add(sig, at, gain):
    i = int(at * SR); j = min(n, i + len(sig)); mix[i:j] += sig[:j - i] * gain
# kick
kl = int(0.35 * SR); kt = np.arange(kl) / SR
kick = np.sin(2 * np.pi * (50 * kt + (110 / 18) * (1 - np.exp(-18 * kt)))) * np.exp(-7 * kt)
START, END = CUTS[0], CUTS[-1]
for b in np.arange(START, END, BEAT): add(kick, b, 0.9)
# hats
hl = int(0.06 * SR); hat = rng.standard_normal(hl) * np.exp(-60 * np.arange(hl) / SR); hat = np.diff(hat, prepend=0)
for b in np.arange(START + BEAT / 2, END, BEAT): add(hat, b, 0.18)
# pad: A minor → F → C → G, two beats... four beats each
chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [261.6, 329.6, 392], [196, 246.9, 293.7]]
for k, at in enumerate(np.arange(0, DUR, 4 * BEAT)):
    L = int(4 * BEAT * SR); tt = np.arange(L) / SR
    env = np.minimum(1, tt / 0.3) * np.minimum(1, (4 * BEAT - tt) / 0.3)
    sig = sum(np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt) for f in chords[k % 4]) * env
    add(sig, at, 0.07)
# bass on beats
for b in np.arange(START, END, BEAT):
    f = [55, 43.65, 65.4, 49][int((b // (4 * BEAT)) % 4)]
    L = int(0.4 * SR); tt = np.arange(L) / SR
    add(np.sin(2 * np.pi * f * tt) * np.exp(-5 * tt), b, 0.35)
# whoosh before each cut
for c in CUTS:
    L = int(0.35 * SR); tt = np.arange(L) / SR
    w = rng.standard_normal(L) * np.sin(np.pi * tt / 0.35) ** 2
    w = np.convolve(w, np.ones(12) / 12, mode='same')
    add(w, c - 0.3, 0.25)
# riser into the end card, then a final hit
L = int(2.0 * SR); tt = np.arange(L) / SR
add(np.sin(2 * np.pi * (200 * tt + 300 * tt ** 2)) * (tt / 2.0) ** 2, END - 2.0, 0.12)
add(kick, END, 1.0)
for f in [110, 220, 261.6, 329.6]:
    L = int(2.4 * SR); tt = np.arange(L) / SR
    add(np.sin(2 * np.pi * f * tt) * np.exp(-1.6 * tt), END, 0.12)
mix = np.tanh(mix * 1.2) * 0.8
fade = np.minimum(1, (DUR - t) / 0.4); mix *= fade
pcm = (np.stack([mix, mix], 1) * 32767).astype('<i2')
with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print('beat ok')
