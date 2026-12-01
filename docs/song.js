// RAWR web: builds a song from one loop, following the idea of song.go / sampswap.go.
import * as dsp from "./dsp.js";

export const defaults = {
  tempo: 165,        // beats per minute
  bars: 16,          // length of the song, 4 beats per bar
  loopBars: 2,       // how many bars the sample loop is treated as
  seed: 1,
  probStutter: 0.15, // each of these is a 0-1 chance per beat
  probReverse: 0.1,
  probPitch: 0.05,
  filterSweep: true, // low-pass opens up across the song
};

// Render `o.bars` bars from one loop: retime, cut into beats, randomly edit.
// No sweep or normalizing here, so the result can be mixed with other tracks.
export function renderBeats(loop, o, rng) {
  const sr = loop.sampleRate;
  const numCh = loop.channels.length;

  // 1. Retime the loop so it lasts loopBars bars at the chosen tempo.
  const beatLen = Math.round((60 / o.tempo) * sr);
  const loopBeats = Math.max(1, Math.round(o.loopBars * 4));
  const fitted = dsp.resample(loop, beatLen * loopBeats);

  // 2. Cut the loop into one-beat slices.
  const slices = [];
  for (let b = 0; b < loopBeats; b++) {
    slices.push(dsp.slice(fitted, b * beatLen, (b + 1) * beatLen));
  }

  // 3. Walk through every beat and randomly edit slices.
  const totalBeats = Math.round(o.bars * 4);
  const pieces = [];
  for (let beat = 0; beat < totalBeats; beat++) {
    let s = slices[beat % loopBeats];
    if (rng() < o.probStutter) s = dsp.stutter(s, rng() < 0.5 ? 4 : 8);
    if (rng() < o.probReverse) s = dsp.reverse(s);
    if (rng() < o.probPitch) s = dsp.pitch(s, rng() < 0.5 ? 12 : -12);
    pieces.push(dsp.declick(s));
  }
  return dsp.concat(pieces, sr, numCh);
}

// Simple single-loop song (kept for tests and quick use).
export function generate(loop, opts) {
  const o = { ...defaults, ...opts };
  let song = renderBeats(loop, o, dsp.makeRng(o.seed));
  if (o.filterSweep) song = dsp.filterSweep(song, 200, 20000);
  return dsp.normalize(song);
}

// Full song from a config, like song.go's Generate.
//   cfg: { tempo, bars, seed, <default part settings>, tracks: [...] }
//   track: { name, structure: "AAB", gain (dB), filterSweep,
//            pool: ["a.wav", "b.wav"]   // samples to pick from, one per letter
//            settings: { probStutter, ... }   // applies to every part
//            sample: "a.wav"                  // or one fixed sample
//            parts: [{ name: "A", sample: "kick.wav", loopBars, probStutter, ... }] }
//   samples: Map of file name -> { sampleRate, channels }
// Each letter in a structure gets an equal share of the bars. A part named
// "other" (or, failing that, the first part) is used for letters with no part.
export function generateSong(cfg, samples) {
  const o = { ...defaults, ...cfg };
  if (!Array.isArray(cfg.tracks) || cfg.tracks.length === 0) throw new Error("Config has no tracks.");
  if (samples.size === 0) throw new Error("Load at least one sample first.");
  const sr = samples.values().next().value.sampleRate;
  const lookup = (name) => {
    const b = samples.get(name);
    if (!b) throw new Error(`Sample "${name}" is not loaded.`);
    return dsp.toStereo(dsp.convertRate(b, sr));
  };

  const trackBufs = cfg.tracks.map((track, ti) => {
    const letters = String(track.structure || "A").split("");
    const parts = track.parts || [];
    const byName = new Map(parts.map((p) => [p.name, p]));
    const fallback = byName.get("other") || parts[0] || {};
    const rng = dsp.makeRng(o.seed * 1000 + ti + 1);

    // A pool of samples: each distinct letter gets its own file, picked at
    // random without replacement (reused only if the pool is too small).
    // The same letter always gets the same file, like the original.
    const pool = Array.isArray(track.pool) ? [...track.pool] : [];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const fileFor = new Map();
    for (const letter of letters) {
      if (!fileFor.has(letter) && pool.length) fileFor.set(letter, pool[fileFor.size % pool.length]);
    }

    const pieces = [];
    letters.forEach((letter, j) => {
      const start = Math.round((o.bars * j) / letters.length);
      const next = j < letters.length - 1 ? Math.round((o.bars * (j + 1)) / letters.length) : o.bars;
      const bars = next - start;
      if (bars <= 0) return;
      const p = byName.get(letter) || fallback;
      const sampleName = p.sample || fileFor.get(letter) || track.sample;
      if (!sampleName) throw new Error(`Track "${track.name}" has no sample for part "${letter}".`);
      pieces.push(renderBeats(lookup(sampleName), { ...o, ...(track.settings || {}), ...stripNames(p), bars }, rng));
    });
    let buf = dsp.concat(pieces, sr, 2);
    if (track.filterSweep) buf = dsp.filterSweep(buf, 200, 20000);
    return dsp.gain(buf, Math.pow(10, (track.gain || 0) / 20));
  });

  return dsp.normalize(dsp.mix(trackBufs));
}

function stripNames(p) {
  const { name, sample, ...rest } = p;
  return rest;
}

// A random structure string such as "ABACDBE": 4 to 8 letters, new letters
// are introduced in order (A, B, C...) and earlier ones sometimes return.
export function randomStructure(rng = Math.random) {
  const n = 4 + Math.floor(rng() * 5);
  let used = 0;
  let out = "";
  for (let i = 0; i < n; i++) {
    if (used === 0 || rng() < 0.65) {
      out += String.fromCharCode(65 + used);
      used++;
    } else {
      out += String.fromCharCode(65 + Math.floor(rng() * used));
    }
  }
  return out;
}
