// REWIND web: pure DSP helpers working on arrays of Float32Array channels.
// A "buffer" here is { sampleRate, channels: [Float32Array, ...] }.

// Seeded random number generator (mulberry32) so a seed reproduces a song.
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function length(buf) {
  return buf.channels[0].length;
}

// Linear-interpolation resample of one channel to a new length.
function resampleChannel(data, newLen) {
  const out = new Float32Array(newLen);
  if (newLen === 0 || data.length === 0) return out;
  const ratio = (data.length - 1) / Math.max(1, newLen - 1);
  for (let i = 0; i < newLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, data.length - 1);
    const f = pos - i0;
    out[i] = data[i0] * (1 - f) + data[i1] * f;
  }
  return out;
}

// Stretch/shrink the whole buffer to exactly newLen samples
// (changes speed and pitch together, like a tape).
export function resample(buf, newLen) {
  return {
    sampleRate: buf.sampleRate,
    channels: buf.channels.map((c) => resampleChannel(c, newLen)),
  };
}

export function slice(buf, start, end) {
  return {
    sampleRate: buf.sampleRate,
    channels: buf.channels.map((c) => c.slice(start, end)),
  };
}

export function reverse(buf) {
  return {
    sampleRate: buf.sampleRate,
    channels: buf.channels.map((c) => c.slice().reverse()),
  };
}

// Pad with silence or trim so the buffer is exactly len samples.
export function fit(buf, len) {
  return {
    sampleRate: buf.sampleRate,
    channels: buf.channels.map((c) => {
      const out = new Float32Array(len);
      out.set(c.subarray(0, Math.min(len, c.length)));
      return out;
    }),
  };
}

// Short fade in/out to avoid clicks at slice edges.
export function declick(buf, fadeSamples = 64) {
  const out = {
    sampleRate: buf.sampleRate,
    channels: buf.channels.map((c) => c.slice()),
  };
  for (const c of out.channels) {
    const n = Math.min(fadeSamples, Math.floor(c.length / 2));
    for (let i = 0; i < n; i++) {
      const g = i / n;
      c[i] *= g;
      c[c.length - 1 - i] *= g;
    }
  }
  return out;
}

// Pitch shift by semitones (tape style), keeping the original length.
export function pitch(buf, semitones) {
  const len = length(buf);
  const factor = Math.pow(2, semitones / 12);
  const shifted = resample(buf, Math.max(1, Math.round(len / factor)));
  return fit(shifted, len);
}

// Repeat the first part of the slice to make a stutter.
// repeats: how many times the short piece plays across the slice.
export function stutter(buf, repeats = 4) {
  const len = length(buf);
  const pieceLen = Math.max(1, Math.floor(len / repeats));
  const piece = declick(slice(buf, 0, pieceLen), 32);
  const out = buf.channels.map(() => new Float32Array(len));
  for (let r = 0; r < repeats; r++) {
    piece.channels.forEach((c, ch) => out[ch].set(c, r * pieceLen));
  }
  return { sampleRate: buf.sampleRate, channels: out };
}

// Join buffers end to end.
export function concat(bufs, sampleRate, numChannels) {
  const total = bufs.reduce((n, b) => n + length(b), 0);
  const channels = [];
  for (let ch = 0; ch < numChannels; ch++) channels.push(new Float32Array(total));
  let pos = 0;
  for (const b of bufs) {
    for (let ch = 0; ch < numChannels; ch++) {
      channels[ch].set(b.channels[Math.min(ch, b.channels.length - 1)], pos);
    }
    pos += length(b);
  }
  return { sampleRate, channels };
}

// One-pole low-pass whose cutoff sweeps from fStart to fEnd over the buffer.
export function filterSweep(buf, fStart, fEnd) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const out = {
    sampleRate: sr,
    channels: buf.channels.map((c) => new Float32Array(c.length)),
  };
  buf.channels.forEach((c, ch) => {
    let y = 0;
    for (let i = 0; i < len; i++) {
      // exponential sweep in frequency
      const f = fStart * Math.pow(fEnd / fStart, i / Math.max(1, len - 1));
      const a = 1 - Math.exp((-2 * Math.PI * f) / sr);
      y += a * (c[i] - y);
      out.channels[ch][i] = y;
    }
  });
  return out;
}

export function normalize(buf, peak = 0.9) {
  let max = 0;
  for (const c of buf.channels) for (let i = 0; i < c.length; i++) max = Math.max(max, Math.abs(c[i]));
  if (max === 0) return buf;
  const g = peak / max;
  return {
    sampleRate: buf.sampleRate,
    channels: buf.channels.map((c) => c.map((v) => v * g)),
  };
}

// Encode as 16-bit PCM WAV; returns an ArrayBuffer.
export function encodeWav(buf) {
  const numCh = buf.channels.length;
  const len = length(buf);
  const bytes = 44 + len * numCh * 2;
  const ab = new ArrayBuffer(bytes);
  const v = new DataView(ab);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF");
  v.setUint32(4, bytes - 8, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, buf.sampleRate, true);
  v.setUint32(28, buf.sampleRate * numCh * 2, true);
  v.setUint16(32, numCh * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, len * numCh * 2, true);
  let o = 44;
  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = Math.max(-1, Math.min(1, buf.channels[ch][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return ab;
}

// Make every buffer stereo (mono is duplicated).
export function toStereo(buf) {
  const ch = buf.channels;
  return { sampleRate: buf.sampleRate, channels: [ch[0], ch[ch.length > 1 ? 1 : 0]] };
}

// Change the sample rate by resampling (keeps the same duration).
export function convertRate(buf, newRate) {
  if (buf.sampleRate === newRate) return buf;
  const newLen = Math.round(length(buf) * (newRate / buf.sampleRate));
  return { sampleRate: newRate, channels: buf.channels.map((c) => resampleChannel(c, newLen)) };
}

export function gain(buf, g) {
  return { sampleRate: buf.sampleRate, channels: buf.channels.map((c) => c.map((v) => v * g)) };
}

// Add buffers together (all must share sample rate and channel count).
export function mix(bufs) {
  const len = Math.max(...bufs.map(length));
  const numCh = bufs[0].channels.length;
  const channels = [];
  for (let ch = 0; ch < numCh; ch++) {
    const out = new Float32Array(len);
    for (const b of bufs) {
      const d = b.channels[ch];
      for (let i = 0; i < d.length; i++) out[i] += d[i];
    }
    channels.push(out);
  }
  return { sampleRate: bufs[0].sampleRate, channels };
}
