// RAWR web: key detection and key matching.
//
// detectKey listens for which notes dominate a sample (a chroma profile built from the peaks
// of a spectrum) and compares it with the shape of every major and minor key.
// shiftFor says how many semitones move one key onto another; relative keys (such as A minor
// and C major, which share the same notes) count as the same key.
import * as dsp from "./dsp.js";

export const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const keyName = (k) => `${NOTE[k.tonic]} ${k.mode}`;
// how strongly each note belongs to a major or minor key (Krumhansl and Kessler's profiles)
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export const MIN_CONFIDENCE = 0.55;
export const MAX_SHIFT = 5;

function fft(re, im) { // in place, radix 2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const ang = (-2 * Math.PI) / size, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += size) {
      let cr = 1, ci = 0;
      for (let k = 0; k < size / 2; k++) {
        const a = i + k, b = a + size / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

const corr = (a, b) => {
  const n = a.length;
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
};

// Returns { tonic: 0-11 (0 = C), mode: "major"|"minor", confidence: 0-1, reliable, name }.
export function detectKey(buf) {
  const sr = buf.sampleRate, N = 16384, hop = N / 2;
  const x = new Float32Array(Math.min(buf.channels[0].length, Math.round(sr * 24)));
  for (const c of buf.channels) for (let i = 0; i < x.length; i++) x[i] += c[i] / buf.channels.length;
  const chroma = new Float64Array(12);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2);
  const lo = Math.floor((40 * N) / sr), hi = Math.min(N / 2 - 2, Math.ceil((2500 * N) / sr));
  for (let at = 0; at + N <= x.length; at += hop) {
    for (let i = 0; i < N; i++) { re[i] = x[at + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let max = 0;
    for (let k = lo - 1; k <= hi + 1; k++) { mag[k] = Math.hypot(re[k], im[k]); if (mag[k] > max) max = mag[k]; }
    if (max <= 0) continue;
    for (let k = lo; k <= hi; k++) {
      // only the tops of peaks count, so broadband noise (hats, snares) adds little
      if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > 0.05 * max) {
        const f = (k * sr) / N;
        const pc = ((Math.round(12 * Math.log2(f / 440) + 69) % 12) + 12) % 12;
        chroma[pc] += Math.log1p(20 * (mag[k] / max));
      }
    }
  }
  let best = { r: -2, tonic: 0, mode: "major" };
  for (let t = 0; t < 12; t++) {
    for (const [mode, prof] of [["major", MAJOR], ["minor", MINOR]]) {
      const rot = Array.from({ length: 12 }, (_, i) => prof[(i - t + 12) % 12]);
      const r = corr(Array.from(chroma), rot);
      if (r > best.r) best = { r, tonic: t, mode };
    }
  }
  const confidence = Math.max(0, best.r);
  const out = { tonic: best.tonic, mode: best.mode, confidence, reliable: confidence >= MIN_CONFIDENCE && chroma.some((v) => v > 0) };
  out.name = keyName(out);
  return out;
}

// The key's relative-minor root: A minor and C major both give A (9).
export const relMinor = (k) => (k.mode === "minor" ? k.tonic : (k.tonic + 9) % 12);

// Semitones (-5 to +5) that move key `from` onto key `to`, or null when that is too far.
export function shiftFor(from, to) {
  let d = (((relMinor(to) - relMinor(from)) % 12) + 12) % 12;
  if (d > 6) d -= 12;
  return Math.abs(d) > MAX_SHIFT ? null : d;
}

// Pitch a whole loop by `semitones` and keep its length (resample, then stretch back).
export function shiftKeepLength(buf, semitones) {
  if (!semitones) return buf;
  const len = buf.channels[0].length;
  const shifted = dsp.resample(buf, Math.max(1, Math.round(len / Math.pow(2, semitones / 12))));
  return dsp.stretch(shifted, len);
}

// The song's key: the most-voted key (weighted by confidence, bass counted double).
// `votes` is a list of { key, weight }. Returns a key or null.
export function pickSongKey(votes) {
  const score = new Map();
  for (const { key, weight } of votes) {
    if (!key || !key.reliable) continue;
    const id = relMinor(key);
    const e = score.get(id) || { total: 0, top: 0, key };
    e.total += weight * key.confidence;
    if (weight * key.confidence > e.top) { e.top = weight * key.confidence; e.key = key; }
    score.set(id, e);
  }
  let best = null;
  for (const e of score.values()) if (!best || e.total > best.total) best = e;
  return best ? { tonic: best.key.tonic, mode: best.key.mode, name: keyName(best.key) } : null;
}
