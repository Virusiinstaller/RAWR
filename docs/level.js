// Auto-level: measure each sample's loudness and work out a gain that brings
// every sample in a sound-source section to that section's typical level.
// Loudness follows ITU-R BS.1770 (K-weighting, 400 ms blocks, gating).
// New in RAWR; not part of schollz's raw.

// Biquad coefficients for a given sample rate (RBJ forms of the two
// BS.1770 stages: high shelf, then high-pass).
function kCoeffs(sr) {
  const shelf = (() => {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    return { b: [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0],
             a: [2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0] };
  })();
  const hp = (() => {
    const f0 = 38.13547087602444, Q = 0.5003270373238773;
    const K = Math.tan(Math.PI * f0 / sr), a0 = 1 + K / Q + K * K;
    return { b: [1, -2, 1], a: [2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0] };
  })();
  return [shelf, hp];
}

function filt(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b[0] * x[i] + c.b[1] * x1 + c.b[2] * x2 - c.a[0] * y1 - c.a[1] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

export function peak(buf) {
  let p = 0;
  for (const ch of buf.channels) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > p) p = a; }
  return p;
}

// Integrated loudness in LUFS (-Infinity when silent). Mono counts as dual mono.
export function loudness(buf) {
  const sr = buf.sampleRate;
  const [s1, s2] = kCoeffs(sr);
  const chans = buf.channels.map((ch) => filt(filt(ch, s1), s2));
  const n = chans[0].length;
  const win = Math.round(0.4 * sr), hop = Math.round(0.1 * sr);
  const mult = chans.length === 1 ? 2 : 1;
  const blocks = [];
  if (n < win) {
    let z = 0;
    for (const c of chans) { let s = 0; for (let i = 0; i < n; i++) s += c[i] * c[i]; z += s / Math.max(1, n); }
    blocks.push(z * mult);
  } else {
    for (let st = 0; st + win <= n; st += hop) {
      let z = 0;
      for (const c of chans) { let s = 0; for (let i = st; i < st + win; i++) s += c[i] * c[i]; z += s / win; }
      blocks.push(z * mult);
    }
  }
  const lk = (z) => -0.691 + 10 * Math.log10(z);
  let kept = blocks.filter((z) => z > 0 && lk(z) > -70);
  if (!kept.length) return -Infinity;
  const rel = lk(kept.reduce((a, b) => a + b, 0) / kept.length) - 10;
  kept = kept.filter((z) => lk(z) > rel);
  if (!kept.length) return -Infinity;
  return lk(kept.reduce((a, b) => a + b, 0) / kept.length);
}

const median = (v) => {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// items: [{ name, loudness, peak }] from one section.
// Returns Map name -> { gain, db }. With fewer than two audible samples
// there is nothing to match, so the gain stays 1.
export function levelGains(items, { maxBoostDb = 15, peakCeiling = 0.99 } = {}) {
  const out = new Map(items.map((it) => [it.name, { gain: 1, db: 0 }]));
  const ok = items.filter((it) => Number.isFinite(it.loudness) && it.peak > 0);
  if (ok.length < 2) return out;
  const target = median(ok.map((it) => it.loudness));
  for (const it of ok) {
    let db = Math.min(target - it.loudness, maxBoostDb);
    db = Math.min(db, 20 * Math.log10(peakCeiling / it.peak)); // never clip
    out.set(it.name, { gain: Math.pow(10, db / 20), db });
  }
  return out;
}
