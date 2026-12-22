// RAWR web: pure DSP helpers working on arrays of Float32Array channels.
// A "buffer" here is { sampleRate, channels: [Float32Array, ...] }.

// Seeded random number generator (mulberry32) so a seed reproduces a song.
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  const next = function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.state = () => a | 0; // where the generator is now, so a later generator can carry on from here
  return next;
}
// A generator that carries on from a state taken with .state() (used to lock a part of a song).
export function makeRngAt(state) {
  // makeRng keeps its state private, so this builds one that starts exactly at `state`
  let a = state | 0;
  const next = function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.state = () => a | 0;
  return next;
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

// Change the length of a buffer without changing its pitch (WSOLA: overlap-add
// of short windows, each nudged to the spot that lines up best with the one
// before, so waves join without a flutter). Good for modest changes; very big
// stretches get a little smeared. Works in the same time for any channel count.
export function stretch(buf, newLen) {
  const len = length(buf);
  newLen = Math.max(1, Math.round(newLen));
  if (newLen === len || len < 64) return resample(buf, newLen);
  const sr = buf.sampleRate;
  let win = 2 * Math.round(0.02 * sr); // about 40 ms, even
  win = Math.min(win, 2 * Math.floor(len / 4));
  const hopS = win / 2;
  const ratio = newLen / len;
  const hopA = hopS / ratio;
  const tol = Math.max(8, Math.floor(win / 4));
  const hann = new Float32Array(win);
  for (let i = 0; i < win; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
  const mono = new Float32Array(len); // used only to pick alignments
  for (const c of buf.channels) for (let i = 0; i < len; i++) mono[i] += c[i];
  const frames = Math.ceil(newLen / hopS) + 1;
  const outCh = buf.channels.map(() => new Float32Array(frames * hopS + win));
  let prev = 0; // chosen input position of the previous frame
  for (let k = 0; k < frames; k++) {
    let pos = Math.round(k * hopA);
    if (k > 0) {
      // where the previous frame would have carried on to
      const want = prev + hopS;
      let best = pos, bestC = -Infinity;
      const lo = Math.max(0, pos - tol), hi = Math.min(len - win, pos + tol);
      for (let cand = lo; cand <= hi; cand += 2) {
        let c = 0;
        for (let i = 0; i < win; i += 4) {
          const a = want + i < len ? mono[want + i] : 0;
          c += a * mono[cand + i];
        }
        if (c > bestC) { bestC = c; best = cand; }
      }
      pos = best;
    }
    pos = Math.max(0, Math.min(pos, Math.max(0, len - win)));
    prev = pos;
    buf.channels.forEach((c, ch) => {
      const o = outCh[ch], base = k * hopS;
      for (let i = 0; i < win; i++) {
        const src = pos + i;
        const w = k === 0 && i < hopS ? 1 : hann[i]; // no fade-in at the very start
        if (src < len) o[base + i] += c[src] * w;
      }
    });
  }
  return { sampleRate: sr, channels: outCh.map((o) => { const r = new Float32Array(newLen); r.set(o.subarray(0, newLen)); return r; }) };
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
  if (shifted.channels[0].length >= len) return fit(shifted, len); // lower: the first part of the beat
  // Higher: the beat is now shorter, so repeat it to fill the time instead of leaving silence.
  const piece = declick(shifted, 32);
  const n = length(piece);
  const out = piece.channels.map(() => new Float32Array(len));
  for (let at = 0; at < len; at += n) {
    piece.channels.forEach((c, ch) => out[ch].set(c.subarray(0, Math.min(n, len - at)), at));
  }
  return { sampleRate: buf.sampleRate, channels: out };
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

// Finer chopping, the amen-break way: cut a beat into 4 or 8 tiny slices and
// play them in a new order. Each slot keeps its own slice about half the time;
// otherwise it takes a random slice (sometimes backwards), so the beat still
// feels like itself but gets rearranged. Length is unchanged.
export function chop(buf, rng, pieces = 4) {
  const len = length(buf);
  const n = Math.max(2, pieces);
  const size = Math.floor(len / n);
  const cuts = [];
  for (let i = 0; i < n; i++) cuts.push(declick(slice(buf, i * size, i === n - 1 ? len : (i + 1) * size), 24));
  const out = buf.channels.map(() => new Float32Array(len));
  for (let i = 0; i < n; i++) {
    let c = rng() < 0.5 ? cuts[i] : cuts[Math.floor(rng() * n)];
    if (rng() < 0.15) c = reverse(c);
    c.channels.forEach((ch, k) => out[k].set(ch.subarray(0, Math.min(ch.length, len - i * size)), i * size));
  }
  return { sampleRate: buf.sampleRate, channels: out };
}

// Snare roll: take the loudest short hit in the beat and repeat it faster and
// faster (an eighth-note feel speeding up to 32nds) while it gets louder.
// Length is unchanged.
export function roll(buf) {
  const len = length(buf);
  const hitLen = Math.max(32, Math.floor(len / 8));
  const step = Math.max(1, Math.floor(len / 32));
  let best = 0, bestE = -1;
  for (let st = 0; st + hitLen <= len; st += step) {
    let e = 0;
    for (const c of buf.channels) for (let i = st; i < st + hitLen; i += 4) e += c[i] * c[i];
    if (e > bestE) { bestE = e; best = st; }
  }
  const hit = slice(buf, best, best + hitLen);
  const times = [0, 0.25, 0.5, 0.625, 0.75, 0.8125, 0.875, 0.9375];
  const out = buf.channels.map(() => new Float32Array(len));
  times.forEach((t, k) => {
    const start = Math.floor(t * len);
    const next = k < times.length - 1 ? Math.floor(times[k + 1] * len) : len;
    const h = declick(slice(hit, 0, Math.min(hitLen, next - start)), 24);
    const g = 0.4 + 0.6 * (k / (times.length - 1));
    h.channels.forEach((c, ch) => { for (let i = 0; i < c.length; i++) out[ch][start + i] += c[i] * g; });
  });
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
// Effects. The idea of each one (stutter, reverse, tape saturation, ducking, filter
// sweeps and so on) comes from raw by Zack Scholl; the code is RAWR's own, written for
// plain JavaScript sample buffers.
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
// Tape wind-down: the speed falls smoothly from a little above normal to 1/factor
// (the average is exactly 1), so the whole beat is played in the same time,
// ending slow and low in pitch, instead of cutting off the second half.
export function slowdown(buf, factor = 2) {
  const len = length(buf);
  const r1 = 1 / factor, r0 = 2 - r1;
  const out = buf.channels.map(() => new Float32Array(len));
  buf.channels.forEach((c, ch) => {
    let pos = 0;
    for (let i = 0; i < len; i++) {
      const j = Math.floor(pos);
      if (j >= len - 1) { out[ch][i] = 0; continue; }
      const f = pos - j;
      out[ch][i] = c[j] * (1 - f) + c[j + 1] * f;
      pos += r0 + (r1 - r0) * (i / len);
    }
  });
  return declick({ sampleRate: buf.sampleRate, channels: out }, 32);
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

// Kick hits in a drum track: the low band (under about 150 Hz) is followed, and each time
// it rises through an adaptive threshold that counts as one hit. Returns times in seconds.
export function kickTriggers(buf, minGap = 0.06) {
  const sr = buf.sampleRate;
  const n = buf.channels[0].length;
  const hop = Math.max(1, Math.round(sr / 1000)); // 1 ms steps
  const a = 1 - Math.exp(-2 * Math.PI * 150 / sr);
  const env = new Float32Array(Math.ceil(n / hop));
  let l1 = 0, l2 = 0, e = 0;
  const ea = 1 - Math.exp(-1 / (0.005 * sr));
  for (let i = 0; i < n; i++) {
    let x = 0;
    for (const c of buf.channels) x += c[i];
    x /= buf.channels.length;
    l1 += a * (x - l1); l2 += a * (l1 - l2);
    e += ea * (Math.abs(l2) - e);
    if (i % hop === 0) env[i / hop] = e;
  }
  // threshold follows the loudest low-band level of the last couple of seconds
  const win = 2000, blocks = Math.ceil(env.length / win);
  const bmax = new Float32Array(blocks);
  for (let i = 0; i < env.length; i++) bmax[(i / win) | 0] = Math.max(bmax[(i / win) | 0], env[i]);
  const gMax = bmax.reduce((m, v) => Math.max(m, v), 0);
  const gap = Math.max(1, Math.round(minGap * 1000));
  const out = [];
  let armed = true, last = -gap;
  for (let i = 1; i < env.length; i++) {
    const b = (i / win) | 0;
    const peakLvl = Math.max(bmax[b], b > 0 ? bmax[b - 1] : 0);
    const thr = Math.max(0.35 * peakLvl, 0.2 * gMax, 1e-4);
    if (armed && env[i] >= thr && env[i - 1] < thr && i - last >= gap) {
      out.push(Math.max(0, (i - 3) * hop / sr)); // the rise starts a few ms before the crossing
      last = i; armed = false;
    } else if (!armed && env[i] < 0.6 * thr) armed = true;
  }
  return out;
}

// Duck a buffer at each trigger: a quick drop (about 3 ms) then a release that follows
// `release` (the time constant in seconds). depth 0-1 is how far it drops.
export function duckAt(buf, times, depth, release = 0.14) {
  const sr = buf.sampleRate;
  const n = buf.channels[0].length;
  const att = Math.max(1, Math.round(0.003 * sr));
  const span = Math.round(release * 5 * sr);
  const curve = new Float32Array(n);
  for (const t of times) {
    const s0 = Math.round(t * sr);
    for (let k = 0; k < att + span; k++) {
      const i = s0 + k;
      if (i >= n) break;
      const v = k < att ? k / att : Math.exp(-(k - att) / (release * sr));
      if (v > curve[i]) curve[i] = v;
    }
  }
  return mapChannels(buf, (c) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = c[i] * (1 - depth * curve[i]);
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

// ---------------------------------------------------------------------------
// More effects from raw.sc: bitcrush, toggle, togglefilter and the kick synth.
// ---------------------------------------------------------------------------

// How many events to run for a "times" setting (2.5 means 2, plus a 50% chance of a third).
function eventCount(times, rng) {
  return Math.floor(times) + (rng() < times - Math.floor(times) ? 1 : 0);
}

// Bitcrush: now and then the sound is crunched (lower sample rate, 8 bits, filtered)
// for a second or two, easing in and out. times = how many bursts in the track.
export function bitcrush(buf, rng, times = 1) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const events = eventCount(times, rng);
  if (!events) return buf;
  const holdRate = [3000, 4000, 6000, 8000][Math.floor(rng() * 4)];
  const step = sr / holdRate;
  const aLp = 1 - Math.exp((-2 * Math.PI * 2000) / sr);
  const aHp = Math.exp((-2 * Math.PI * 100) / sr);
  const crushed = buf.channels.map((c) => {
    const out = new Float32Array(len);
    let held = 0, lp1 = 0, lp2 = 0, hpIn = 0, hpOut = 0;
    for (let i = 0; i < len; i++) {
      if (i % Math.max(1, Math.round(step)) === 0) held = Math.round(c[i] * 127) / 127; // 8 bits
      lp1 += aLp * (held - lp1);
      lp2 += aLp * (lp1 - lp2);
      hpOut = aHp * (hpOut + lp2 - hpIn);
      hpIn = lp2;
      out[i] = hpOut * 1.5;
    }
    return out;
  });
  // how much crushed sound to blend in at each sample
  const amount = new Float32Array(len);
  for (let e = 0; e < events; e++) {
    const ts = [0.5, 0.75, 1, 1.25, 1.5, 1.75][Math.floor(rng() * 6)];
    const total = Math.min(len, Math.round(1.5 * ts * sr));
    const start = Math.floor(rng() * (len - total + 1));
    const att = [1.5, 2, 3, 4][Math.floor(rng() * 4)];
    const rel = [2, 3, 4, 6][Math.floor(rng() * 4)];
    for (let i = 0; i < total; i++) {
      const p = i / total;
      let env;
      if (p < 1 / 3) env = Math.pow(p * 3, 1 / att);
      else if (p < 2 / 3) env = 1;
      else env = Math.pow((1 - p) * 3, 1 / rel);
      if (env > amount[start + i]) amount[start + i] = env;
    }
  }
  return mapChannels(buf, (c, ch) => {
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) out[i] = c[i] * (1 - amount[i]) + crushed[ch][i] * amount[i];
    return out;
  });
}

// Toggle: random dropouts. The sound fades out, stays silent, and fades back in.
// Lasts 2 to 32 beats each, starting on a bar. times = how many in the track.
export function toggle(buf, tempo, rng, times = 1) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beat = (60 / tempo) * sr;
  const totalBars = Math.floor(len / (4 * beat));
  const events = eventCount(times, rng);
  if (!events || totalBars < 1) return buf;
  const gain = new Float32Array(len).fill(1);
  const lengths = [2, 4, 8, 12, 16, 24, 32];
  for (let e = 0; e < events; e++) {
    const L = Math.round(lengths[Math.floor(rng() * lengths.length)] * beat);
    const start = Math.round(Math.floor(rng() * totalBars) * 4 * beat);
    const fade = L / 12;
    for (let i = 0; i < L && start + i < len; i++) {
      const env = i < fade ? i / fade : i > L - fade ? (L - i) / fade : 1; // 1 = muted
      gain[start + i] = Math.min(gain[start + i], 1 - env);
    }
  }
  return mapChannels(buf, (c) => c.map((v, i) => v * gain[i]));
}

// Toggle filter: random low-pass dips. The sound goes dull (down to 100 Hz) for the
// middle third of a 16, 24 or 32 beat stretch, with a ramp in and out.
export function toggleFilter(buf, tempo, rng, times = 1) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beat = (60 / tempo) * sr;
  const totalBars = Math.floor(len / (4 * beat));
  const events = eventCount(times, rng);
  if (!events || totalBars < 1) return buf;
  const dip = new Float32Array(len); // 0 = open, 1 = fully dull
  const lengths = [16, 24, 32];
  for (let e = 0; e < events; e++) {
    const L = Math.round(lengths[Math.floor(rng() * lengths.length)] * beat);
    const start = Math.round(Math.floor(rng() * totalBars) * 4 * beat);
    for (let i = 0; i < L && start + i < len; i++) {
      const p = i / L;
      const env = p < 1 / 3 ? p * 3 : p < 2 / 3 ? 1 : (1 - p) * 3;
      if (env > dip[start + i]) dip[start + i] = env;
    }
  }
  return mapChannels(buf, (c) => {
    const out = new Float32Array(len);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < len; i++) {
      const f = 100 * Math.pow(200, 1 - dip[i]); // 100 Hz when dull, 20 kHz when open
      if (f >= 19900) { y1 = y2 = c[i]; out[i] = c[i]; continue; }
      const a = 1 - Math.exp((-2 * Math.PI * f) / sr);
      y1 += a * (c[i] - y1);
      y2 += a * (y1 - y2);
      out[i] = y2;
    }
    return out;
  });
}

// Synth kick: a sine that drops in pitch, with a short decay. hitsPerBar of 4 is
// four on the floor. The track ducks under each kick, like the sidechain in raw.sc.
export function kick(buf, tempo, rng, hitsPerBar = 4, duck = 0.5) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beat = (60 / tempo) * sr;
  const hits = Math.max(1, Math.min(8, Math.round(hitsPerBar)));
  const barLen = 4 * beat;
  const base = 440 * Math.pow(2, (28 - 69) / 12); // MIDI note 28, about 41 Hz, as in raw.sc
  const kickSig = new Float32Array(len);
  const gain = new Float32Array(len).fill(1);
  for (let bar = 0; (bar + 1) * barLen <= len + barLen / 2; bar++) {
    for (let h = 0; h < hits; h++) {
      const start = Math.round(bar * barLen + (h * barLen) / hits);
      if (start >= len) continue;
      const decay = 0.3 + rng() * 0.2;    // seconds
      const drop = 0.03 + rng() * 0.03;   // how fast the pitch falls
      const top = base * (3 + rng() * 2); // starting pitch
      const n = Math.min(len - start, Math.round(0.8 * sr));
      let phase = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const f = base + (top - base) * Math.exp(-t / drop);
        phase += (2 * Math.PI * f) / sr;
        const env = Math.exp(-t / decay) * Math.min(1, t / 0.003);
        kickSig[start + i] += Math.tanh(1.6 * Math.sin(phase)) * env * 0.7;
        const d = duck * Math.exp(-t / 0.14) * Math.min(1, t / 0.005);
        gain[start + i] = Math.min(gain[start + i], 1 - d);
      }
    }
  }
  return mapChannels(buf, (c) => c.map((v, i) => v * gain[i] + kickSig[i]));
}

// Dub delay throw: at a few random bar lines, the last beat is thrown into a
// tempo-synced echo (a dotted eighth, each repeat quieter and darker), and the
// dry sound ducks for a moment so the echoes can be heard. The rest of the
// track is untouched. Length is unchanged. `times` is how many throws.
export function dubThrow(buf, tempo, rng, times = 1) {
  const sr = buf.sampleRate;
  const len = length(buf);
  const beat = Math.round((60 / tempo) * sr);
  const bars = Math.floor(len / (4 * beat));
  const out = { sampleRate: sr, channels: buf.channels.map((c) => c.slice()) };
  if (bars < 2) return out;
  const used = new Set();
  const echoT = Math.round(beat * 0.75);
  const repeats = 5, fb = 0.62;
  for (let e = 0; e < Math.floor(times); e++) {
    // the throw happens at the end of bar `bar`, never on the first bar
    let bar = 1 + Math.floor(rng() * (bars - 1));
    for (let tries = 0; used.has(bar) && tries < bars; tries++) bar = 1 + ((bar) % (bars - 1));
    used.add(bar);
    const start = bar * 4 * beat - beat;        // the last beat of the previous bar
    const end = start + beat;
    const tail = Math.min(len - end, 3 * beat);
    const duckLen = Math.min(len - end, 2 * beat);
    buf.channels.forEach((src, ch) => {
      const o = out.channels[ch];
      // the thrown piece, softened at both edges
      const piece = new Float32Array(beat);
      for (let i = 0; i < beat; i++) {
        const w = Math.min(1, i / 64, (beat - 1 - i) / 64);
        piece[i] = src[start + i] * w;
      }
      let lp = 0;
      let gain = fb;
      let cur = piece;
      for (let r = 1; r <= repeats && gain > 0.02; r++) {
        // each repeat is a little darker
        const a = 1 - Math.exp((-2 * Math.PI * (5000 / r)) / sr);
        const next = new Float32Array(beat);
        lp = 0;
        for (let i = 0; i < beat; i++) { lp += a * (cur[i] - lp); next[i] = lp; }
        cur = next;
        const at = start + r * echoT;
        for (let i = 0; i < beat; i++) {
          const k = at + i;
          if (k >= len) break;
          o[k] += cur[i] * gain;
        }
        gain *= fb;
      }
      // duck the dry sound after the throw (short ramps)
      const ramp = Math.round(0.02 * sr);
      for (let i = 0; i < duckLen; i++) {
        const edge = Math.min(1, i / ramp, (duckLen - 1 - i) / ramp);
        const g = 1 - 0.75 * edge;
        o[end + i] = src[end + i] * g + (o[end + i] - src[end + i]);
      }
    });
  }
  return out;
}

// Saturation: soft, warm overdrive. The sound is pushed into a tanh curve (at twice the sample rate,
// so the new harmonics do not fold back as harshness), brought back to the level it came in at,
// and blended with the original. amount 0 does nothing.
export function saturate(buf, amount = 0.3) {
  if (!(amount > 0)) return buf;
  const drive = 1 + 9 * amount;
  const wet = Math.min(1, 0.4 + amount);
  const norm = 1 / Math.tanh(drive);
  return mapChannels(buf, (c) => {
    const n = c.length, out = new Float32Array(n);
    let inE = 0, outE = 0, prev = 0;
    for (let i = 0; i < n; i++) {
      const x = c[i];
      // two points per sample: the midpoint between the last sample and this one, then this one
      const mid = Math.tanh(drive * 0.5 * (prev + x)) * norm;
      const cur = Math.tanh(drive * x) * norm;
      const y = 0.5 * (mid + cur);
      prev = x;
      out[i] = y;
      inE += x * x; outE += y * y;
    }
    const k = outE > 0 ? Math.min(4, Math.sqrt(inE / outE)) : 1; // match the original loudness
    for (let i = 0; i < n; i++) out[i] = c[i] * (1 - wet) + out[i] * k * wet;
    return out;
  });
}

// Limiter: pushes the level up by `amount` * 10 dB, then holds the peaks at a
// ceiling with a short look-ahead (about 2 ms) and a slower release, so the
// body of the sound gets denser without clipping. The result is scaled back to
// the original peak level, so only the density changes. amount 0 does nothing.
export function limiter(buf, amount = 0.3) {
  if (!(amount > 0)) return buf;
  const sr = buf.sampleRate;
  const len = length(buf);
  const N = Math.max(8, Math.round(0.002 * sr));
  const drive = Math.pow(10, (amount * 10) / 20);
  const ceil = 0.9;
  let inPeak = 0;
  const env = new Float32Array(len); // peak across channels, after drive
  buf.channels.forEach((c) => {
    for (let i = 0; i < len; i++) {
      const a = Math.abs(c[i]);
      if (a > inPeak) inPeak = a;
      const v = a * drive;
      if (v > env[i]) env[i] = v;
    }
  });
  if (inPeak === 0) return buf;
  const g = new Float32Array(len);
  for (let i = 0; i < len; i++) g[i] = env[i] > ceil ? ceil / env[i] : 1;
  // sliding minimum over [j-N+1, j+N-1], then a box average over the last N
  const m = new Float32Array(len);
  const dq = []; // indices with increasing g
  let head = 0;
  for (let j = 0; j < len + N - 1; j++) {
    if (j < len) {
      while (dq.length > head && g[dq[dq.length - 1]] >= g[j]) dq.pop();
      dq.push(j);
    }
    const centre = j - (N - 1);
    if (centre >= 0) {
      while (dq[head] < centre - (N - 1)) head++;
      m[centre] = g[dq[head]];
    }
  }
  const gs = new Float32Array(len);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += m[i];
    if (i >= N) sum -= m[i - N];
    gs[i] = sum / Math.min(N, i + 1);
  }
  // release: gain may only recover slowly
  const rel = 1 - Math.exp(-1 / (0.08 * sr));
  let prev = 1, outPeak = 0;
  const gf = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const rec = prev + (1 - prev) * rel;
    prev = Math.min(gs[i], rec);
    gf[i] = prev;
  }
  const out = buf.channels.map((c) => {
    const o = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      o[i] = c[i] * drive * gf[i];
      const a = Math.abs(o[i]);
      if (a > outPeak) outPeak = a;
    }
    return o;
  });
  const back = outPeak > 0 ? inPeak / outPeak : 1;
  out.forEach((o) => { for (let i = 0; i < len; i++) o[i] *= back; });
  return { sampleRate: sr, channels: out };
}
