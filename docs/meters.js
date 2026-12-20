// Long-term spectrum of a finished mix, for the mastering panel: how much sound there is at
// each pitch, averaged over the whole song, in a few dozen bands from bass to treble.
const N = 4096;
const HANN = (() => { const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); return w; })();

function fft(re, im) { // in place, radix 2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export const SPEC_LOW = 25, SPEC_HIGH = 18000;
// -> Float32Array of `bands` levels in dB, evenly spaced on a log frequency scale
export function spectrum(buf, bands = 48) {
  const sr = buf.sampleRate, len = buf.channels[0].length, chs = buf.channels;
  const frames = Math.max(1, Math.floor((len - N) / N) + 1);
  const hop = Math.max(N, Math.floor(len / 300)); // at most about 300 frames
  const power = new Float64Array(N / 2);
  const re = new Float64Array(N), im = new Float64Array(N);
  let used = 0;
  for (let st = 0; st + N <= len && used < 400; st += hop) {
    for (let i = 0; i < N; i++) {
      let v = 0; for (const c of chs) v += c[st + i];
      re[i] = (v / chs.length) * HANN[i]; im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < N / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    used++;
  }
  const out = new Float32Array(bands);
  const binHz = sr / N;
  for (let b = 0; b < bands; b++) {
    const f0 = SPEC_LOW * Math.pow(SPEC_HIGH / SPEC_LOW, b / bands), f1 = SPEC_LOW * Math.pow(SPEC_HIGH / SPEC_LOW, (b + 1) / bands);
    const k0 = Math.floor(f0 / binHz), k1 = Math.max(k0 + 1, Math.ceil(f1 / binHz));
    let p = 0;
    for (let k = k0; k < k1 && k < N / 2; k++) p += power[k];
    out[b] = 10 * Math.log10(p / (Math.max(used, 1) * (k1 - k0)) + 1e-20);
  }
  return out;
}
