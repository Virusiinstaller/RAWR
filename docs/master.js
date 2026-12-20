// Mastering for the finished song (new in RAWR; not part of schollz's raw).
// Chain: low cut -> tone (bass / mid / treble / sub) -> multiband -> glue compressor -> stereo
// width (with optional mono bass) -> loudness target -> soft clip -> true-peak limiter.
import { loudness } from "./level.js";

// ---- biquads (RBJ cookbook) ----
export function biquad(type, sr, f0, gainDb = 0, Q = 0.7071) {
  const w = (2 * Math.PI * f0) / sr, cw = Math.cos(w), sw = Math.sin(w);
  const A = Math.pow(10, gainDb / 40), alpha = sw / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === "hp") {
    b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (type === "lp") {
    b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha;
  } else if (type === "peak") {
    b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A;
  } else {
    const k = 2 * Math.sqrt(A) * alpha;
    if (type === "lowshelf") {
      b0 = A * ((A + 1) - (A - 1) * cw + k); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - k);
      a0 = (A + 1) + (A - 1) * cw + k; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - k;
    } else { // highshelf
      b0 = A * ((A + 1) + (A - 1) * cw + k); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - k);
      a0 = (A + 1) - (A - 1) * cw + k; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - k;
    }
  }
  return { b: [b0 / a0, b1 / a0, b2 / a0], a: [a1 / a0, a2 / a0] };
}
export function run(x, c) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = c.b[0] * x[i] + c.b[1] * x1 + c.b[2] * x2 - c.a[0] * y1 - c.a[1] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const stereo = (buf) => (buf.channels.length >= 2 ? buf.channels : [buf.channels[0], buf.channels[0]]);
const peakOf = (chs) => { let p = 0; for (const c of chs) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > p) p = a; } return p; };

// ---- compressor: stereo-linked, soft knee. Returns the audio and how much it turned down. ----
function compress(chs, sr, { thresh, ratio, knee = 6, atkS = 0.02, relS = 0.15 }) {
  const atk = Math.exp(-1 / (atkS * sr)), rel = Math.exp(-1 / (relS * sr));
  const n = chs[0].length;
  const out = chs.map(() => new Float32Array(n));
  let gr = 0, sum = 0, max = 0; // gain reduction in dB (>= 0): now, total, highest
  for (let i = 0; i < n; i++) {
    let a = 0;
    for (const c of chs) { const v = Math.abs(c[i]); if (v > a) a = v; }
    const lvl = 20 * Math.log10(a + 1e-9);
    const over = lvl - thresh;
    let target;
    if (2 * over < -knee) target = 0;
    else if (2 * Math.abs(over) <= knee) target = (1 - 1 / ratio) * ((over + knee / 2) ** 2) / (2 * knee);
    else target = (1 - 1 / ratio) * over;
    const k = target > gr ? atk : rel;
    gr = k * gr + (1 - k) * target;
    sum += gr; if (gr > max) max = gr;
    const g = Math.pow(10, -gr / 20);
    chs.forEach((c, ch) => { out[ch][i] = c[i] * g; });
  }
  return { out, avg: sum / n, max };
}
// glue: one gentle compressor on the whole mix, amount 0..1
const glueComp = (chs, sr, amount) => compress(chs, sr, { thresh: -8 - 14 * amount, ratio: 1.5 + 2.5 * amount });

// ---- multiband: split into low / mid / high, compress each on its own, add them back ----
// The split is exact (the three bands add up to the input). The threshold of each band follows
// that band's own average level, so it works the same on quiet and loud songs; more amount means
// a lower threshold and a higher ratio. Each band has its own amount, and 0 leaves a band alone. The low band is slower so kick and sub punch get through.
const MB_SPLIT = [120, 2500];
const MB_BANDS = [{ atkS: 0.03, relS: 0.12 }, { atkS: 0.012, relS: 0.1 }, { atkS: 0.004, relS: 0.07 }];
function multiband(chs, sr, amounts) {
  const n = chs[0].length;
  const lp = biquad("lp", sr, MB_SPLIT[0]), hp = biquad("hp", sr, MB_SPLIT[1]);
  const low = chs.map((c) => run(run(c, lp), lp));
  const rest = chs.map((c, ch) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = c[i] - low[ch][i]; return y; });
  const high = rest.map((c) => run(run(c, hp), hp));
  const mid = rest.map((c, ch) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = c[i] - high[ch][i]; return y; });
  const bands = [low, mid, high];
  const outBands = [], stats = [];
  bands.forEach((b, bi) => {
    const amount = amounts[bi];
    if (!(amount > 0)) { outBands.push(b); stats.push(null); return; }
    let p = 0;
    for (const c of b) for (let i = 0; i < n; i += 4) p += c[i] * c[i];
    const rmsDb = 10 * Math.log10(p / (b.length * Math.ceil(n / 4)) + 1e-12);
    if (rmsDb < -70) { outBands.push(b); stats.push({ avg: 0, max: 0 }); return; }
    const r = compress(b, sr, { thresh: rmsDb + 4 - 3 * amount, ratio: 1.4 + 2.6 * amount, ...MB_BANDS[bi] });
    outBands.push(r.out); stats.push({ avg: r.avg, max: r.max });
  });
  const out = chs.map((_, ch) => { const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = outBands[0][ch][i] + outBands[1][ch][i] + outBands[2][ch][i]; return y; });
  return { out, stats };
}

// ---- true peak: the highest level of the signal between the samples too ----
// Played back or converted to MP3, the waveform is rebuilt between the samples and can rise above
// the highest sample. We rebuild it 4x (windowed sinc) to find those peaks. Only spots where the
// neighbouring samples are already fairly high can hide one, so the rest are skipped for speed.
const TP_BEFORE = 5, TP_TAPS = 12;
const TP_PHASES = [1, 2, 3].map((p) => {
  const h = new Float64Array(TP_TAPS);
  let sum = 0;
  for (let j = 0; j < TP_TAPS; j++) {
    const x = j - TP_BEFORE - p / 4;
    h[j] = (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 6.5));
    sum += h[j];
  }
  for (let j = 0; j < TP_TAPS; j++) h[j] /= sum;
  return h;
});
// highest level between sample i and i + 1 of channel c
function betweenPeak(c, i) {
  const n = c.length;
  let best = 0;
  for (const h of TP_PHASES) {
    let v = 0;
    for (let j = 0; j < TP_TAPS; j++) { const k = i + j - TP_BEFORE; if (k >= 0 && k < n) v += c[k] * h[j]; }
    if (Math.abs(v) > best) best = Math.abs(v);
  }
  return best;
}
// the level the true peak reaches at sample i (the sample itself and the stretch after it)
function truePeakAt(chs, i, gate) {
  let a = 0, near = 0;
  for (const c of chs) {
    const v = Math.abs(c[i]); if (v > a) a = v;
    const w = Math.max(v, Math.abs(c[i + 1] || 0), Math.abs(c[i - 1] || 0)); if (w > near) near = w;
  }
  if (near > gate) for (const c of chs) { const b = betweenPeak(c, i); if (b > a) a = b; }
  return a;
}
export function truePeak(chs) {
  let p = 0;
  const n = chs[0].length;
  for (let i = 0; i < n; i++) { const a = truePeakAt(chs, i, 0.3); if (a > p) p = a; }
  return p;
}

// ---- soft clip: rounds off only the tallest peaks (fast drum hits) so the limiter has less to do.
// amount 0..1; the knee starts at 1 - amount / 2 of full scale and everything above it is
// curved smoothly towards full scale. Nothing below the knee is touched.
function softClip(chs, amount) {
  if (!(amount > 0)) return chs;
  const k = 1 - 0.5 * amount, span = 1 - k;
  return chs.map((c) => {
    const y = new Float32Array(c.length);
    for (let i = 0; i < c.length; i++) {
      const v = c[i], a = Math.abs(v);
      y[i] = a <= k ? v : Math.sign(v) * (k + span * Math.tanh((a - k) / span));
    }
    return y;
  });
}

// ---- true-peak ceiling limiter, ~2 ms look-ahead, 80 ms release ----
function brickwall(chs, sr, ceil) {
  const n = chs[0].length, N = Math.max(8, Math.round(0.002 * sr));
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = truePeakAt(chs, i, ceil * 0.5);
    g[i] = a > ceil ? ceil / a : 1;
  }
  const m = new Float32Array(n);
  const dq = []; let head = 0;
  for (let j = 0; j < n + N - 1; j++) {
    if (j < n) { while (dq.length > head && g[dq[dq.length - 1]] >= g[j]) dq.pop(); dq.push(j); }
    const centre = j - (N - 1);
    if (centre >= 0) { while (dq[head] < centre - (N - 1)) head++; m[centre] = g[dq[head]]; }
  }
  const rel = 1 - Math.exp(-1 / (0.08 * sr));
  let sum = 0, prev = 1;
  const out = chs.map(() => new Float32Array(n));
  let grSum = 0, grMax = 0;
  for (let i = 0; i < n; i++) {
    sum += m[i]; if (i >= N) sum -= m[i - N];
    const gs = sum / Math.min(N, i + 1);
    prev = Math.min(gs, prev + (1 - prev) * rel);
    const gr = -20 * Math.log10(prev);
    grSum += gr; if (gr > grMax) grMax = gr;
    chs.forEach((c, ch) => { out[ch][i] = c[i] * prev; });
  }
  return { out, avg: grSum / n, max: grMax };
}

// opts: { lowCut (Hz, 0 = off), bass, mid, treble (dB), sub ({ on, gain dB, freq Hz, q } bell), glue (0-1), multiband ([low, mid, high], each 0-1), width (0-2),
//         monoBass (bool), clip (0-1 soft clip), target (LUFS, null = just peak-normalise), ceiling (dB) }
// Returns { buffer, info: { before, after (LUFS), peakDb (true peak, dBTP), meters } }; meters has how much each stage
// turned the sound down in dB ({ avg, max }), or null for a stage that was off.
export function master(buf, opts = {}) {
  const sr = buf.sampleRate;
  const o = { lowCut: 30, bass: 0, mid: 0, treble: 0, sub: null, glue: 0, multiband: [0, 0, 0], width: 1, monoBass: false, clip: 0, target: null, ceiling: -1, ...opts };
  let chs = stereo(buf).map((c) => c.slice());
  const before = loudness({ sampleRate: sr, channels: chs });

  if (o.lowCut > 0) { const f = biquad("hp", sr, o.lowCut); chs = chs.map((c) => run(run(c, f), f)); }
  const stages = [];
  if (o.bass) stages.push(biquad("lowshelf", sr, 100, o.bass));
  if (o.mid) stages.push(biquad("peak", sr, 1000, o.mid, 0.7));
  if (o.treble) stages.push(biquad("highshelf", sr, 8000, o.treble));
  if (o.sub && o.sub.on && o.sub.gain) stages.push(biquad("peak", sr, o.sub.freq, o.sub.gain, o.sub.q)); // sub bell
  for (const st of stages) chs = chs.map((c) => run(c, st));

  const meters = { low: null, mid: null, high: null, glue: null, limiter: null };
  const mb = Array.isArray(o.multiband) ? o.multiband : [o.multiband, o.multiband, o.multiband]; // one amount per band
  if (mb.some((v) => v > 0)) {
    const r = multiband(chs, sr, mb);
    chs = r.out; [meters.low, meters.mid, meters.high] = r.stats;
  }
  if (o.glue > 0) { const r = glueComp(chs, sr, o.glue); chs = r.out; meters.glue = { avg: r.avg, max: r.max }; }

  if (o.width !== 1 || o.monoBass) {
    const n = chs[0].length, M = new Float32Array(n), S = new Float32Array(n);
    for (let i = 0; i < n; i++) { M[i] = (chs[0][i] + chs[1][i]) / 2; S[i] = (chs[0][i] - chs[1][i]) / 2; }
    let side = S;
    if (o.monoBass) { const f = biquad("hp", sr, 120); side = run(run(S, f), f); }
    const L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n; i++) { L[i] = M[i] + side[i] * o.width; R[i] = M[i] - side[i] * o.width; }
    chs = [L, R];
  }

  const ceil = Math.pow(10, o.ceiling / 20);
  const scale = (g) => chs.map((c) => { const y = new Float32Array(c.length); for (let i = 0; i < y.length; i++) y[i] = c[i] * g; return y; });
  let out;
  if (o.target === null || o.target === undefined) {
    const p = truePeak(chs);
    out = p > 0 ? softClip(scale(ceil / p), o.clip) : chs;
  } else {
    // push up to the target loudness, limiting at the ceiling; correct a few times because limiting costs level
    const l0 = loudness({ sampleRate: sr, channels: chs });
    if (!Number.isFinite(l0)) out = chs;
    else {
      let gDb = Math.min(o.target - l0, 24);
      for (let it = 0; it < 4; it++) {
        const r = brickwall(softClip(scale(Math.pow(10, gDb / 20)), o.clip), sr, ceil);
        out = r.out; meters.limiter = { avg: r.avg, max: r.max };
        const l = loudness({ sampleRate: sr, channels: out });
        if (!Number.isFinite(l) || Math.abs(l - o.target) < 0.3) break;
        gDb = Math.min(gDb + (o.target - l), 24);
      }
    }
  }
  // the limiter's smoothing can let a rare peak a hair over; trim the whole song by that hair
  let tp = truePeak(out);
  if (tp > ceil * 1.001) { const g = ceil / tp; out = out.map((c) => { const y = new Float32Array(c.length); for (let i = 0; i < y.length; i++) y[i] = c[i] * g; return y; }); tp = ceil; }
  const buffer = { sampleRate: sr, channels: out };
  return { buffer, info: { before, after: loudness(buffer), peakDb: 20 * Math.log10(tp || 1e-9), meters } };
}
