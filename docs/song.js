// RAWR web: builds a song from one loop, following the idea of song.go / sampswap.go.
import * as dsp from "./dsp.js";
import { applyTransitions } from "./transitions.js";
import { loudness, peak, levelGains } from "./level.js";
import { applyEq } from "./eq.js";
import { sliceLoop, swingHits, retimeLoop } from "./slicer.js";
import { detectKey, shiftFor, shiftKeepLength, pickSongKey, NOTE } from "./key.js";
import { planIntroOutro, applyIntro, applyOutro } from "./introoutro.js";

export const defaults = {
  tempo: 165,        // beats per minute
  bars: 16,          // length of the song, 4 beats per bar
  loopBars: 2,       // how many bars the sample loop is treated as
  seed: 1,
  probStutter: 0.15, // each of these is a 0-1 chance per beat
  probReverse: 0.1,
  probPitch: 0.05,
  probJump: 0,       // replace a beat with another beat from the loop
  probSlow: 0,       // slow a beat down, tape style
  probRereverb: 0,   // reversed reverb swell on a beat
  probChop: 0,       // cut a beat into 16ths or 32nds and reshuffle them
  probRoll: 0,       // snare roll: repeat a hit faster and louder across the beat
  sidechain: 0,      // 0-1, how much the level ducks on every beat
  filterIn: 0,       // beats for the low-pass to open at the start of a part
  filterOut: 0,      // beats for it to close at the end of a part
  keepPitch: false,  // fit loops to the tempo by time-stretching, so their pitch stays
  tapedeck: false,   // tape saturation
  oneWordDelay: false, // echoes fill the gaps
  reverb: 0,         // 0-1 reverb on the whole track
  bitcrush: 0,       // how many bitcrush bursts per track
  toggle: 0,         // how many random dropouts per track
  toggleFilter: 0,   // how many random filter dips per track
  kick: 0,           // synth kick hits per bar (0 = none)
  tapestop: 0,       // how many tape stops per track
  dubThrow: 0,       // how many dub delay throws per track
  saturation: 0,     // 0-1, warm overdrive
  limiter: 0,        // 0-1, how hard the track is limited
  filterSweep: true, // low-pass opens up across the song
  swing: 0,          // 0-1, how far off-beat drum hits lay back (1 = triplet feel)
};

// The same sample is often fitted to the same length for several parts, so remember the result.
const stretchMemo = new WeakMap();
function stretchCached(loop, len) {
  let m = stretchMemo.get(loop);
  if (!m) stretchMemo.set(loop, (m = new Map()));
  if (!m.has(len)) m.set(len, dsp.stretch(loop, len));
  return m.get(len);
}

// Render `o.bars` bars from one loop: retime, cut into beats, randomly edit.
// No sweep or normalizing here, so the result can be mixed with other tracks.
// A single hit (kick, snare, stab...) is not stretched over bars, which smears it. It is placed
// at its own length on a sixteenth-note grid instead, forming a short pattern that then goes
// through the same beat editing as any loop. Beat 1 always has a hit; the other steps are
// picked at random, more on the beat than off it, and busier for drums than for pads. The
// pattern depends only on the seed and the file, so a file used in several parts has the
// same pattern in each.
const ONE_SHOT_DENSITY = { drums: 0.3, bass: 0.18, chords: 0.12, melody: 0.16, strings: 0.08, vocals: 0.08, fx: 0.06 };
function hashStr(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; }
export function oneShotLoop(hit, o, trackName, key) {
  const sr = hit.sampleRate, numCh = hit.channels.length;
  const beatLen = Math.round((60 / o.tempo) * sr), bars = Math.max(1, Math.round(o.loopBars || 2));
  const stepLen = beatLen / 4, steps = bars * 16;
  const len = beatLen * bars * 4;
  // the hit without the silence before it, so it lands exactly on the grid
  const quiet = 0.001;
  let a = 0;
  while (a < hit.channels[0].length && !hit.channels.some((c) => Math.abs(c[a]) > quiet)) a++;
  const h = dsp.slice(hit, a, hit.channels[0].length);
  const prng = dsp.makeRng(o.seed * 7919 + hashStr(`${trackName}/${key}`));
  const density = ONE_SHOT_DENSITY[trackName] ?? 0.15;
  const out = hit.channels.map(() => new Float32Array(len));
  for (let st = 0; st < steps; st++) {
    const weight = st % 4 === 0 ? 2 : st % 2 === 0 ? 1 : 0.5;
    const on = st === 0 || prng() < density * weight;
    const accent = st === 0 ? 1 : 0.7 + 0.3 * prng();
    if (!on) continue;
    const at = Math.round(st * stepLen);
    h.channels.forEach((c, ch) => {
      const n = Math.min(c.length, len - at);
      for (let i = 0; i < n; i++) out[ch][at + i] += c[i] * accent;
    });
  }
  // let the last hit end cleanly at the end of the pattern
  const fade = Math.min(Math.round(0.01 * sr), len);
  out.forEach((c) => { for (let i = 0; i < fade; i++) c[len - 1 - i] *= i / fade; });
  return { sampleRate: sr, channels: out };
}

// The loop retimed to last loopBars bars at the song tempo (the same fit renderBeats uses).
export function fitToBars(loop, o) {
  const beatLen = Math.round((60 / o.tempo) * loop.sampleRate);
  const target = beatLen * Math.max(1, Math.round(o.loopBars * 4));
  if (loop.channels[0].length === target) return loop;
  return o.keepPitch ? stretchCached(loop, target) : dsp.resample(loop, target);
}

export function renderBeats(loop, o, rng) {
  const sr = loop.sampleRate;
  const numCh = loop.channels.length;

  // 1. Retime the loop so it lasts loopBars bars at the chosen tempo.
  const beatLen = Math.round((60 / o.tempo) * sr);
  const loopBeats = Math.max(1, Math.round(o.loopBars * 4));
  // keepPitch: stretch in time (pitch stays); otherwise resample like the original (pitch follows speed)
  const target = beatLen * loopBeats;
  const fitted = loop.channels[0].length === target ? loop : o.keepPitch ? stretchCached(loop, beatLen * loopBeats) : dsp.resample(loop, beatLen * loopBeats);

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
    if (rng() < o.probJump) s = slices[Math.floor(rng() * loopBeats)];
    if (rng() < o.probSlow) s = dsp.slowdown(s, rng() < 0.5 ? 1.5 : 2);
    if (rng() < o.probRereverb) s = dsp.rereverb(s);
    // newer effects only draw random numbers when switched on, so older seeds stay the same
    if (o.probChop > 0 && rng() < o.probChop) s = dsp.chop(s, rng, rng() < 0.5 ? 4 : 8);
    if (o.probRoll > 0 && rng() < o.probRoll) s = dsp.roll(s);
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
//   cfg: { tempo, bars, seed, partBars, <default part settings>, tracks: [...] }
//   cfg.transitions: { enabled, beats, chance, onlyChanges }; track.transitions: ["filter", "mute", ...]
//   track: { name, structure: "AAB", gain (dB), filterSweep,
//            pool: ["a.wav", "b.wav"]   // samples to pick from, one per letter
//            settings: { probStutter, ... }   // applies to every part
//            sample: "a.wav"                  // or one fixed sample
//            parts: [{ name: "A", sample: "kick.wav", loopBars, probStutter, ... }] }
//   samples: Map of file name -> { sampleRate, channels }
// Each part gets partBars[i] bars if given (and the count matches), else an equal share of the bars. A part named
// "other" (or, failing that, the first part) is used for letters with no part.
export async function generateSong(cfg, samples, onProgress) {
  const o = { ...defaults, ...cfg };
  if (!Array.isArray(cfg.tracks) || cfg.tracks.length === 0) throw new Error("Config has no tracks.");
  if (samples.size === 0) throw new Error("Load at least one sample first.");
  if (!(Number(o.tempo) >= 20 && Number(o.tempo) <= 400)) throw new Error(`Tempo must be a number between 40 and 300 BPM (it is ${o.tempo}).`);
  const sr = samples.values().next().value.sampleRate;
  // Progress: one unit for each part of each track, one for each track's finishing effects,
  // and one each for the start and the final mix, so the bar moves smoothly.
  const totalUnits = 2 + cfg.tracks.reduce((n, t) => n + String(t.structure || "A").length + 1, 0);
  let doneUnits = 0;
  const tick = async (message, units = 1) => {
    doneUnits += units;
    if (onProgress) {
      onProgress(message, Math.min(1, doneUnits / totalUnits));
      await new Promise((r) => setTimeout(r, 0)); // let the page redraw
    }
  };
  await tick("Preparing…");
  // Auto-level: match every sample to its section's median loudness.
  const levelOf = new Map();
  if (cfg.autoLevel !== false) {
    for (const track of cfg.tracks) {
      const items = [];
      for (const name of Array.isArray(track.pool) ? track.pool : []) {
        const b = samples.get(name);
        if (!b) continue;
        if (b.loudness === undefined) { b.loudness = loudness(b); b.peak = peak(b); }
        items.push({ name, loudness: b.loudness, peak: b.peak });
      }
      for (const [n, v] of levelGains(items)) levelOf.set(n, v.gain);
    }
  }
  const lookup = (name) => {
    const b = samples.get(name);
    if (!b) throw new Error(`Sample "${name}" is not loaded.`);
    let out = dsp.toStereo(dsp.convertRate(b, sr));
    const g = levelOf.get(name);
    if (g && g !== 1) out = dsp.gain(out, g);
    return { ...out, detectedBars: b.detectedBars };
  };

  // partBars: bars for each part (position) of the structure, e.g. [8, 16, 8, ...]
  const partBars = Array.isArray(cfg.partBars) && cfg.partBars.length
    ? cfg.partBars.map((n) => Math.max(1, Math.round(n)))
    : null;
  const total = partBars ? partBars.reduce((a, b) => a + b, 0) : o.bars;

  // intro and outro: when each track comes in during the first part and leaves during the last
  // ---- feel: normal, half-time or double-time for each part (drums and bass follow it) ----
  const nParts = partBars ? partBars.length : 1;
  const feelOf = (j, seed) => {
    const f = (Array.isArray(cfg.partFeel) && cfg.partFeel[j]) || "normal";
    if (f !== "normal" || !cfg.feelRandom) return f;
    const r = dsp.makeRng(seed * 104729 + j * 31 + 7)(); // the seed picks a few parts when "Surprise me" is on
    return r < 0.18 ? "half" : r < 0.26 ? "double" : "normal";
  };
  // "Surprise me" always changes at least one part: if the seed's draw leaves every free part normal,
  // the seed also picks one free part to turn into half-time (or, less often, double-time)
  const surpriseFor = (seed) => {
    const out = Array.from({ length: nParts }, (_, j) => feelOf(j, seed));
    if (cfg.feelRandom && !out.some((f, j) => f !== "normal" && !(cfg.partFeel && cfg.partFeel[j] && cfg.partFeel[j] !== "normal"))) {
      const free = out.map((_, j) => j).filter((j) => !(cfg.partFeel && cfg.partFeel[j] && cfg.partFeel[j] !== "normal"));
      if (free.length) {
        const r = dsp.makeRng(seed * 7727 + 11);
        out[free[Math.floor(r() * free.length)]] = r() < 0.75 ? "half" : "double";
      }
    }
    return out;
  };
  const surprise = surpriseFor(o.seed);
  const feelFor = (j, seed) => (cfg.feelRandom && seed === o.seed && surprise[j]) || feelOf(j, seed);

  // ---- key matching: every pitched sound is moved (at most 5 semitones) into one song key ----
  const PITCHED = new Set(["bass", "chords", "melody", "strings", "vocals", "fx"]);
  const fitMemo = new Map(), keyMemo = new Map(), shiftMemo = new Map();
  const loopBarsOf = (track, sample) => (track.settings || {}).loopBars ?? (cfg.autoBars === false ? undefined : sample.detectedBars) ?? o.loopBars;
  const fittedOf = (name, sample, po) => {
    const id = `${name}|${po.loopBars}|${po.keepPitch}`;
    if (!fitMemo.has(id)) fitMemo.set(id, fitToBars(sample, po));
    return fitMemo.get(id);
  };
  const keyOf = (name, sample, po) => {
    const id = `${name}|${po.loopBars}|${po.keepPitch}`;
    if (!keyMemo.has(id)) keyMemo.set(id, detectKey(fittedOf(name, sample, po)));
    return keyMemo.get(id);
  };
  let songKey = null;
  const keyShifts = {};
  const keyMode = cfg.songKey || "auto";
  if (keyMode !== "off") {
    if (keyMode !== "auto") {
      const [t, mode] = String(keyMode).split(":");
      songKey = { tonic: Number(t), mode: mode === "minor" ? "minor" : "major" };
      songKey.name = `${NOTE[songKey.tonic]} ${songKey.mode}`;
    } else {
      const votes = [];
      for (const track of cfg.tracks) {
        if (!PITCHED.has(track.name) || (track.settings || {}).matchKey === false) continue;
        for (const name of Array.isArray(track.pool) ? track.pool : []) {
          if (!samples.has(name)) continue;
          const smp = lookup(name);
          if (smp.oneShot) continue;
          const po = { ...o, ...(track.settings || {}), loopBars: loopBarsOf(track, smp) };
          votes.push({ key: keyOf(name, smp, po), weight: track.name === "bass" ? 2 : 1 });
        }
      }
      songKey = pickSongKey(votes);
    }
  }

  const io = cfg.introOutro !== false ? planIntroOutro(cfg.tracks, o.seed) : null;

  const trackBufs = [];
  const lockInfo = {}; // for the sample table's locks: the random state each part started from
  // Drum track (if any): the other sounds duck under its kicks. Tracks that duck wait for it.
  const drumTrack = cfg.tracks.findIndex((t) => t.name === "drums" && (t.pool || []).length);
  const drumIdx = new Set();
  if (drumTrack >= 0) cfg.tracks.forEach((t, i) => { if (i !== drumTrack && ((t.settings || {}).sidechain || 0) > 0) drumIdx.add(i); });
  for (const [ti, track] of cfg.tracks.entries()) {
    const buildMsg = (j) => `Building ${track.name} (${ti + 1} of ${cfg.tracks.length}), part ${j} of ${String(track.structure || "A").length}…`;
    const letters = String(track.structure || "A").split("");
    const parts = track.parts || [];
    const byName = new Map(parts.map((p) => [p.name, p]));
    const fallback = byName.get("other") || parts[0] || {};
    const rng = dsp.makeRng(o.seed * 1000 + ti + 1);
    // Locks from the sample table: a locked part keeps the random numbers it was built with
    // (its generator state, and the seed it was built under), so it comes out the same again.
    const lockT = track.lock || null;
    const lockOf = (j) => (lockT && lockT.parts && lockT.parts[j]) || null;
    const partSeeds = [], partLocked = [];
    const info = (lockInfo[track.name] = { parts: [], end: null });

    // A pool of samples: each distinct letter gets its own file, picked at
    // random without replacement (reused only if the pool is too small).
    // The same letter always gets the same file, like the original.
    // The sample table can override this with one choice per part (null = silent).
    const auto = pickSamples(track, rng);
    const planned = Array.isArray(track.assign) && track.assign.length === letters.length ? track.assign : null;

    let pieces = [];
    const pieceLetters = [], pieceBars = [], pieceSamples = [];
    for (const [j, letter] of letters.entries()) {
      await tick(buildMsg(j + 1));
      // Each part has its own length when cfg.partBars fits this structure;
      // otherwise the bars are shared equally, as in schollz's song.go.
      const start = Math.round((total * j) / letters.length);
      const next = j < letters.length - 1 ? Math.round((total * (j + 1)) / letters.length) : total;
      const bars = partBars && partBars.length === letters.length ? partBars[j] : next - start;
      if (bars <= 0) continue;
      const p = byName.get(letter) || fallback;
      const muted = !!planned && planned[j] === null;
      const sampleName = p.sample || (planned ? planned[j] : null) || auto[j] || track.sample;
      if (!sampleName) throw new Error(`Track "${track.name}" has no sample for part "${letter}".`);
      const lk = lockOf(j);
      const cs = lk ? lk.seed : o.seed; // the seed this part is built under
      const prng = lk ? dsp.makeRngAt(lk.rng) : rng;
      info.parts[j] = { seed: cs, rng: lk ? lk.rng : rng.state(), sample: sampleName };
      partSeeds[j] = cs; partLocked[j] = !!lk;
      const po = { ...o, ...(track.settings || {}), ...stripNames(p), bars, seed: cs };
      const sample = lookup(sampleName);
      // sample length in bars: typed for the section or part, else detected, else the default
      const typed = p.loopBars ?? (track.settings || {}).loopBars;
      po.loopBars = typed ?? (cfg.autoBars === false ? undefined : sample.detectedBars) ?? o.loopBars;
      // a single hit is placed on the grid at its own length rather than stretched over bars
      const asLoop = sample.oneShot && typed == null && cfg.autoBars !== false && (track.settings || {}).oneShots !== false
        ? oneShotLoop(sample, { ...po, loopBars: o.loopBars }, track.name, sampleName) : null;
      if (asLoop) po.loopBars = o.loopBars;
      // break slicing: cut the drum loop at its hits and rearrange them (the pattern is the same
      // wherever the same file is used, and uses its own random stream, so other seeds are untouched)
      const sliced = !asLoop && po.slice && track.name === "drums" && !sample.oneShot
        ? sliceLoop(fitToBars(sample, po), po.tempo, cs * 7919 + hashStr(`${track.name}/${sampleName}`)) : null;
      let keyed = null;
      if (songKey && PITCHED.has(track.name) && po.matchKey !== false && !asLoop && !sample.oneShot) {
        const k = keyOf(sampleName, sample, po);
        const sh = k.reliable ? shiftFor(k, songKey) : null;
        (keyShifts[track.name] = keyShifts[track.name] || []).push(sh);
        if (sh) {
          const id = `${sampleName}|${po.loopBars}|${po.keepPitch}|${sh}`;
          if (!shiftMemo.has(id)) shiftMemo.set(id, shiftKeepLength(fittedOf(sampleName, sample, po), sh));
          keyed = shiftMemo.get(id);
        }
      }
      let src = asLoop || sliced || keyed || sample;
      let poR = po;
      const feel = feelFor(j, cs);
      if (feel !== "normal" && po.followFeel !== false && (track.name === "drums" || track.name === "bass")) {
        const factor = feel === "half" ? 2 : 0.5;
        const fitted = asLoop || sliced || keyed || fitToBars(sample, po);
        src = track.name === "drums" ? retimeLoop(fitted, po.tempo, factor)
          : dsp.stretch(fitted, Math.round(fitted.channels[0].length * factor));
        poR = { ...po, loopBars: po.loopBars * factor };
      }
      let piece = renderBeats(src, poR, prng);
      if (po.swing > 0 && track.name === "drums") piece = swingHits(piece, po.tempo, po.swing);
      // part effects, in the order of sampswap.go
      // with a drum track, the pump follows its real kicks later; the beat grid is the fallback
      if (po.sidechain > 0 && !drumIdx.has(ti)) piece = dsp.sidechain(piece, po.tempo, po.sidechain);
      if (po.filterIn > 0 || po.filterOut > 0) piece = dsp.filterInOut(piece, po.tempo, po.filterIn, po.filterOut);
      if (po.tapedeck) piece = dsp.tapedeck(piece);
      if (muted) piece.channels.forEach((c) => c.fill(0));
      pieces.push(piece);
      pieceLetters.push(letter); pieceBars.push(bars); pieceSamples.push(sample);
    }
    await tick(`Finishing ${track.name} (${ti + 1} of ${cfg.tracks.length})…`);
    // transitions between parts: smooth every join, then add effects at some of them
    const tr = cfg.transitions;
    if (tr && tr.enabled && Array.isArray(track.transitions) && track.transitions.length && pieces.length > 1) {
      pieces = applyTransitions(pieces, pieceLetters, pieceBars, pieceSamples, track.transitions, {
        tempo: o.tempo, seed: o.seed, seeds: partSeeds, locked: partLocked, trackIndex: ti, name: track.name,
        beats: tr.beats || 4, chance: tr.chance ?? 0.6, onlyChanges: tr.onlyChanges !== false,
      });
    }
    if (pieces.length > 1) pieces = pieces.map((p) => dsp.declick(p, Math.round(0.008 * sr)));
    const introLen = pieces.length ? pieces[0].channels[0].length : 0;
    const outroLen = pieces.length ? pieces[pieces.length - 1].channels[0].length : 0;
    let buf = dsp.concat(pieces, sr, 2);
    // track effects, in the order of song.go (then reverb)
    const to = { ...o, ...(track.settings || {}) };
    // when every part is locked and the row's end state is known, the whole sound is frozen
    const frozen = !!(lockT && lockT.end != null && letters.every((_, j) => lockOf(j) || j >= partSeeds.length));
    const erng = frozen ? dsp.makeRngAt(lockT.end) : rng;
    info.end = erng.state();
    if (to.oneWordDelay) buf = dsp.oneWordDelay(buf, o.tempo);
    if (to.toggle > 0) buf = dsp.toggle(buf, o.tempo, erng, to.toggle);
    if (to.toggleFilter > 0) buf = dsp.toggleFilter(buf, o.tempo, erng, to.toggleFilter);
    if (to.tapestop > 0) buf = dsp.tapestop(buf, o.tempo, erng, to.tapestop);
    if (to.bitcrush > 0) buf = dsp.bitcrush(buf, erng, to.bitcrush);
    if (to.reverb > 0) buf = dsp.reverb(buf, to.reverb);
    if (to.kick > 0) buf = dsp.kick(buf, o.tempo, erng, to.kick);
    // the two newest effects draw random numbers last, so they never shift older seeds
    if (to.dubThrow > 0) buf = dsp.dubThrow(buf, o.tempo, erng, to.dubThrow);
    if (track.filterSweep) buf = dsp.filterSweep(buf, 200, 20000);
    if (to.eq && to.eq !== "off") buf = applyEq(buf, track.name, to.eq);
    if (to.saturation > 0) buf = dsp.saturate(buf, to.saturation);
    if (to.limiter > 0) buf = dsp.limiter(buf, to.limiter);
    if (io && pieces.length > 1) {
      // a sound that is not in the intro / outro is silent for the whole first / last part
      if (track.inIntro === false) buf.channels.forEach((c) => c.fill(0, 0, introLen));
      else buf = applyIntro(buf, introLen, io.enter[ti], o.tempo, io.introCut);
      if (track.inOutro === false) buf.channels.forEach((c) => c.fill(0, Math.max(0, c.length - outroLen)));
      else buf = applyOutro(buf, outroLen, io.exit[ti], o.tempo, io.outroCut, io.outroFadeBeats);
    }
    trackBufs.push(dsp.gain(buf, Math.pow(10, (track.gain || 0) / 20)));
  }

  // Sidechain pump: duck under the drums' real kicks (silent where the drums are silent)
  if (drumIdx.size) {
    await tick("Pumping under the kicks…");
    const hits = dsp.kickTriggers(trackBufs[drumTrack]);
    const REL = { short: 0.07, medium: 0.14, long: 0.24 };
    for (const ti of drumIdx) {
      const st = cfg.tracks[ti].settings || {};
      trackBufs[ti] = hits.length
        ? dsp.duckAt(trackBufs[ti], hits, Math.min(1, st.sidechain), REL[st.pumpRelease] || REL.medium)
        : dsp.sidechain(trackBufs[ti], o.tempo, st.sidechain);
    }
  }

  await tick("Mixing…");
  const mixed = dsp.mix(trackBufs);
  // Scale the stems by the same amount as the mix, so the stems add up to it.
  const g = dsp.normalizeGain(mixed);
  const song = dsp.gain(mixed, g);
  song.keyInfo = { key: songKey, shifts: keyShifts };
  song.lockInfo = lockInfo;
  song.feelInfo = surprise;
  song.stems = trackBufs.map((b, i) => ({ name: cfg.tracks[i].name, buffer: dsp.gain(b, g) }));
  return song;
}

// The sample picked for each part of a track, in order, using the track's own random stream.
function pickSamples(track, rng) {
  const letters = String(track.structure || "A").split("");
  const pool = Array.isArray(track.pool) ? [...track.pool] : [];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const fileFor = new Map();
  for (const letter of letters) {
    if (!fileFor.has(letter) && pool.length) fileFor.set(letter, pool[fileFor.size % pool.length]);
  }
  return letters.map((l) => fileFor.get(l) || track.sample || null);
}

// What Generate would pick for every track with this config: { trackName: [sample per part] }.
export function planSamples(cfg) {
  const out = {};
  cfg.tracks.forEach((t, ti) => {
    out[t.name] = pickSamples(t, dsp.makeRng((cfg.seed ?? defaults.seed) * 1000 + ti + 1));
  });
  return out;
}

function stripNames(p) {
  const { name, sample, ...rest } = p;
  return rest;
}
