// RAWR web: pure DSP helpers working on arrays of Float32Array channels.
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

// The gain that would bring the loudest sample to `peak`.
export function normalizeGain(buf, peak = 0.9) {
  let max = 0;
  for (const c of buf.channels) for (let i = 0; i < c.length; i++) max = Math.max(max, Math.abs(c[i]));
  return max === 0 ? 1 : peak / max;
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

// ---------------------------------------------------------------------------
// Effects ported from schollz/raw (sampswap.go and the SuperCollider synths in
// raw.sc). They are simple versions made with plain JavaScript.
// ---------------------------------------------------------------------------

function mapChannels(buf, fn) {
  return { sampleRate: buf.sampleRate, channels: buf.channels.map((c, ch) => fn(c, ch)) };
}

// Freeverb-style reverb. wet is 0 to 1; room sets the length of the tail.
export function reverb(buf, wet = 0.3, room = 0.84, damp = 0.2) {
  const sr = buf.sampleRate;
  const k = sr / 44100;
  const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const allpassTunings = [556, 441, 341, 225];
  const stereoSpread = 23;
  const len = length(buf);
  // mono input, like Freeverb
  const input = new Float32Array(len);
  for (const c of buf.channels) for (let i = 0; i < len; i++) input[i] += c[i] / buf.channels.length;

  const wetSignals = buf.channels.map((_, ch) => {
    const spread = ch % 2 ? stereoSpread : 0;
    const out = new Float32Array(len);
    for (const t of combTunings) {
      const size = Math.max(1, Math.round((t + spread) * k));
      const store = new Float32Array(size);
      let idx = 0, filt = 0;
      for (let i = 0; i < len; i++) {
        const x = input[i] * 0.015;
        const y = store[idx];
        filt = y * (1 - damp) + filt * damp;
        store[idx] = x + filt * room;
        if (++idx >= size) idx = 0;
        out[i] += y;
      }
    }
    for (const t of allpassTunings) {
      const size = Math.max(1, Math.round((t + spread) * k));
      const store = new Float32Array(size);
      let idx = 0;
      for (let i = 0; i < len; i++) {
        const y = store[idx];
        const x = out[i];
        store[idx] = x + y * 0.5;
        if (++idx >= size) idx = 0;
        out[i] = y - x;
      }
    }
    return out;
  });

  return mapChannels(buf, (c, ch) => {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) out[i] = c[i] * (1 - wet) + wetSignals[ch][i] * wet * 3;
    return out;
  });
}

// Slow a slice down (tape style): plays the first part of it, stretched.
export function slowdown(buf, factor = 2) {
  const len = length(buf);
  return fit(resample(buf, Math.round(len * factor)), len);
}

// Reverse reverb swell: reverb a piece, then play it backwards.
export function rereverb(buf) {
  return declick(reverse(reverb(buf, 0.95, 0.88, 0.2)), 64);
}

// Tape saturation with a gentle high-pass at 60 Hz and low-pass at 18 kHz.
export function tapedeck(buf, drive = 1.6) {
  const sr = buf.sampleRate;
  const norm = Math.tanh(drive);
  const aHp = Math.exp((-2 * Math.PI * 60) / sr);
  const aLp = 1 - Math.exp((-2 * Math.PI * 18000) / sr);
  return mapChannels(buf, (c) => {
    const out = new Float32Array(c.length);
    let lp = 0, hpIn = 0, hpOut = 0;
    for (let i = 0; i < c.length; i++) {
      const sat = Math.tanh(drive * c[i] * 0.7) / norm;
      lp += aLp * (sat - lp);
      hpOut = aHp * (hpOut + lp - hpIn);
      hpIn = lp;
      out[i] = hpOut;
    }
    return out;
  });
}

// Sidechain pump: the level ducks on every beat, like a kick drum is ducking it.
export function sidechain(buf, tempo, depth = 0.6) {
  const sr = buf.sampleRate;
  const beat = (60 / tempo) * sr;
  return mapChannels(buf, (c) => {
    const out = new Float32Array(c.length);
    for (let i = 0; i < c.length; i++) {
      const phase = (i % beat) / sr;
      const duck = depth * Math.exp(-phase / 0.15) * Math.min(1, phase / 0.005);
      out[i] = c[i] * (1 - duck);
    }
    return out;
  });
}

// Low-pass that opens over the first inBeats and closes over the last outBeats.
export function filterInOut(buf, tempo, inBeats, outBeats) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beat = (60 / tempo) * sr;
  const inLen = Math.min(len, inBeats * beat);
  const outLen = Math.min(len, outBeats * beat);
  const cutoff = (i) => {
    let x = 1;
    if (inLen > 0 && i < inLen) x = Math.min(x, i / inLen);
    if (outLen > 0 && i > len - outLen) x = Math.min(x, (len - i) / outLen);
    return 100 * Math.pow(200, Math.max(0, x)); // 100 Hz to 20 kHz
  };
  return mapChannels(buf, (c) => {
    const out = new Float32Array(len);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const f = cutoff(i);
      if (f >= 19900) { y = c[i]; out[i] = y; continue; }
      y += (1 - Math.exp((-2 * Math.PI * f) / sr)) * (c[i] - y);
      out[i] = y;
    }
    return out;
  });
}

// Tape stop: now and then the tape slows a little and recovers, as in raw.sc.
// The song stays in time with other tracks. times = how many in the whole track.
export function tapestop(buf, tempo, rng, times = 1, depth = 0.0625) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beat = Math.round((60 / tempo) * sr);
  const totalBeats = Math.floor(len / beat);
  const lengths = [1, 2, 4, 8, 16];
  const out = { sampleRate: sr, channels: buf.channels.map((c) => c.slice()) };
  const events = Math.floor(times) + (rng() < times - Math.floor(times) ? 1 : 0);
  for (let e = 0; e < events; e++) {
    const beats = Math.min(lengths[Math.floor(rng() * lengths.length)], totalBeats);
    if (beats < 1) continue;
    const startBeat = Math.floor(rng() * (totalBeats - beats + 1));
    const start = startBeat * beat;
    const L = beats * beat;
    const fade = Math.min(Math.round(0.03 * sr), Math.floor(L / 4));
    buf.channels.forEach((src, ch) => {
      let pos = 0;
      for (let i = 0; i < L; i++) {
        const p = i / L;
        // eased rise over 4/9, hold 1/9, eased fall over 4/9 of the length
        let env;
        if (p < 4 / 9) env = Math.sin((p / (4 / 9)) * Math.PI / 2);
        else if (p < 5 / 9) env = 1;
        else env = Math.sin(((1 - p) / (4 / 9)) * Math.PI / 2);
        const idx = start + pos;
        const i0 = Math.floor(idx);
        const f = idx - i0;
        const a = src[Math.min(i0, len - 1)];
        const b = src[Math.min(i0 + 1, len - 1)];
        let v = a * (1 - f) + b * f;
        // blend back to the in-time audio at the end so there is no jump
        if (i > L - fade) {
          const t = (i - (L - fade)) / fade;
          v = v * (1 - t) + src[start + i] * t;
        }
        out.channels[ch][start + i] = v;
        pos += 1 - depth * env;
      }
    });
  }
  return out;
}

// One word delay: when the sound goes quiet, a two-beat echo of what came
// before fills the gap, panned left and right.
export function oneWordDelay(buf, tempo) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beatSec = 60 / tempo;
  const D = Math.max(1, Math.round(2 * beatSec * sr));
  const g = Math.pow(0.001, (2 * beatSec) / 5); // about 5 seconds to fade out
  const mono = new Float32Array(len);
  for (const c of buf.channels) for (let i = 0; i < len; i++) mono[i] += c[i] / buf.channels.length;
  // echo: first copy after D samples, then repeats that fade
  const echo = new Float32Array(len);
  for (let i = D; i < len; i++) echo[i] = (mono[i - D] + g * echo[i - D]);
  // gate: opens when the dry signal has been quiet for a sixteenth note
  const quietNeeded = Math.round((beatSec / 4) * sr);
  const lag = 1 - Math.exp(-1 / ((beatSec / 4) * sr));
  const gate = new Float32Array(len);
  let quiet = 0, gv = 0;
  for (let i = 0; i < len; i++) {
    const amp = Math.abs(mono[i]);
    quiet = amp < 0.01 ? quiet + 1 : 0;
    gv += ((quiet >= quietNeeded ? 1 : 0) - gv) * lag;
    gate[i] = gv;
  }
  const outCh = buf.channels.length;
  return mapChannels(buf, (c, ch) => {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const pan = Math.sin(2 * Math.PI * (tempo / 60) * (i / sr)); // -1 to 1
      const ang = ((pan + 1) * Math.PI) / 4;
      const side = outCh > 1 ? (ch === 0 ? Math.cos(ang) : Math.sin(ang)) * Math.SQRT2 : 1;
      out[i] = c[i] * (1 - gate[i]) + echo[i] * 0.5 * side * gate[i];
    }
    return out;
  });
}
