// RAWR web: transitions between song parts.
//
// At the end of a part (or the start of the next) a track can get something to
// soften the change: a filter closing, a stutter build-up, a reverse swell, a
// tape stop, a mute gap, a reverb tail that spills into the next part, a riser,
// a build-up, a drop, or a late entry. These are new in RAWR and built from the same effects as
// the rest of the page.
import * as dsp from "./dsp.js";

export const KINDS = [
  // `only` lists the sections a transition suits; `not` lists the ones it does not.
  { key: "filter",   label: "Filter closes" },
  { key: "stutter",  label: "Stutter build-up", only: ["drums", "melody", "vocals"] },
  { key: "swell",    label: "Reverse swell", not: ["drums", "bass"] },
  { key: "tapestop", label: "Tape stop", only: ["drums", "melody", "vocals"] },
  { key: "mute",     label: "Mute gap" },
  { key: "tail",     label: "Reverb tail into next part", not: ["drums", "bass"] },
  { key: "riser",    label: "Riser", only: ["fx"] },
  { key: "stagger",  label: "Late entry in next part" },
  // newest kinds go last, so older seeds keep picking the same kinds
  { key: "buildup",  label: "Build-up (rising tension)", not: ["bass"] },
  { key: "drop",     label: "Drop (gap, then a heavy hit)" },
];

const copy = (b) => ({ sampleRate: b.sampleRate, channels: b.channels.map((c) => c.slice()) });
const len = (b) => b.channels[0].length;

function put(buf, start, win) {
  win.channels.forEach((c, ch) => buf.channels[ch].set(c, start));
}
function addInto(buf, start, sig, g = 1) {
  sig.channels.forEach((c, ch) => {
    const d = buf.channels[ch];
    for (let i = 0; i < c.length && start + i < d.length; i++) d[start + i] += c[i] * g;
  });
}
function silence(n, like) {
  return { sampleRate: like.sampleRate, channels: like.channels.map(() => new Float32Array(n)) };
}
function ramp(buf, fn) {
  const n = len(buf);
  return { sampleRate: buf.sampleRate, channels: buf.channels.map((c) => c.map((v, i) => v * fn(i / Math.max(1, n - 1)))) };
}

// ---- the window effects: each takes the last few beats and returns the same length ----

function filterClose(w) {
  return dsp.filterSweep(w, 18000, 250);
}

// Repeats get shorter and faster across the window: 2, 4, 8 then 16 repeats.
function stutterBuild(w) {
  const n = len(w);
  const q = Math.floor(n / 4);
  const parts = [];
  [2, 4, 8, 16].forEach((repeats, k) => {
    const from = k * q;
    const to = k === 3 ? n : from + q;
    parts.push(dsp.declick(dsp.stutter(dsp.slice(w, from, to), repeats), 48));
  });
  return dsp.concat(parts, w.sampleRate, w.channels.length);
}

// The part slides into a backwards reverb that swells towards the next part.
function reverseSwell(w) {
  const sw = dsp.rereverb(w);
  const n = len(w);
  const out = copy(w);
  out.channels.forEach((c, ch) => {
    for (let i = 0; i < n; i++) {
      const p = i / n;
      c[i] = c[i] * (1 - p) + sw.channels[ch][i] * p;
    }
  });
  return out;
}

// Real tape stop: the speed falls from 1 to 0 over the window, and it fades out.
function tapeStopOut(w) {
  const n = len(w);
  const out = copy(w);
  out.channels.forEach((c, ch) => {
    const src = w.channels[ch];
    let pos = 0;
    for (let i = 0; i < n; i++) {
      const p = i / n;
      const i0 = Math.min(Math.floor(pos), n - 1);
      const i1 = Math.min(i0 + 1, n - 1);
      const f = pos - Math.floor(pos);
      c[i] = (src[i0] * (1 - f) + src[i1] * f) * (1 - Math.pow(p, 4));
      pos += Math.cos((p * Math.PI) / 2);
    }
  });
  return out;
}

// Silence for the last half of the window (all of it when the window is one beat).
function muteGap(w, beatLen) {
  const n = len(w);
  const silentFrom = n > beatLen * 1.5 ? Math.floor(n / 2) : 0;
  const fade = Math.min(Math.round(0.02 * w.sampleRate), n - silentFrom);
  const out = copy(w);
  out.channels.forEach((c) => {
    for (let i = silentFrom; i < n; i++) {
      const k = i - silentFrom;
      c[i] *= k < fade ? 1 - k / fade : 0;
    }
  });
  return out;
}

// A reversed, stretched piece of the sample, rising in pitch and brightness.
function riserOver(w, sample, rng) {
  const n = len(w);
  const maxLen = Math.min(len(sample), Math.round(w.sampleRate * 2));
  const start = Math.floor(rng() * Math.max(1, len(sample) - maxLen));
  const piece = dsp.slice(sample, start, start + maxLen);
  let r = dsp.reverse(dsp.resample(piece, n));
  r = dsp.filterSweep(r, 300, 18000);
  r = ramp(r, (p) => Math.pow(p, 1.5) * 0.8);
  const out = copy(w);
  out.channels.forEach((c, ch) => {
    for (let i = 0; i < n; i++) c[i] = c[i] * (1 - 0.4 * (i / n)) + r.channels[Math.min(ch, r.channels.length - 1)][i];
  });
  return out;
}

// Build-up: the part thins out as a high-pass opens, while a noise and pitch riser
// climbs underneath, so tension rises into the next part.
function buildUp(w, rng) {
  const n = len(w), sr = w.sampleRate;
  let pk = 0;
  for (const c of w.channels) for (let i = 0; i < n; i += 8) pk = Math.max(pk, Math.abs(c[i]));
  const lvl = Math.max(0.15, pk);
  const out = copy(w);
  const noise = {
    sampleRate: sr,
    channels: w.channels.map(() => Float32Array.from({ length: n }, () => rng() * 2 - 1)),
  };
  const nz = dsp.filterSweep(noise, 400, 12000);
  out.channels.forEach((c, ch) => {
    const src = w.channels[ch];
    const nzc = nz.channels[ch];
    let px = 0, y = 0, ph = 0;
    for (let i = 0; i < n; i++) {
      const p = i / Math.max(1, n - 1);
      const fc = 40 * Math.pow(60, p); // 40 Hz up to 2.4 kHz
      const a = 1 / (1 + (2 * Math.PI * fc) / sr);
      y = a * (y + src[i] - px); px = src[i];
      const mix = Math.pow(p, 1.5);
      ph += (2 * Math.PI * (200 * Math.pow(8, p))) / sr;
      const riser = nzc[i] * 0.35 * p * p * lvl + Math.sin(ph) * 0.12 * p * p * lvl;
      c[i] = src[i] * (1 - mix) + y * mix + riser;
    }
  });
  return out;
}

// Drop, part one: the last beat of the part cuts to silence just before the hit.
function preDrop(w, beatLen) {
  const n = len(w);
  const gap = Math.min(n, beatLen);
  const from = n - gap;
  const fade = Math.min(Math.round(0.012 * w.sampleRate), gap);
  const out = copy(w);
  out.channels.forEach((c) => {
    for (let i = from; i < n; i++) { const k = i - from; c[i] *= k < fade ? 1 - k / fade : 0; }
  });
  return out;
}

// Drop, part two: a sub boom that falls in pitch plus a short noise crash, laid on the
// first beat of the next part. `lvl` scales it to the track's own level.
function dropHit(sr, channels, lvl, rng) {
  const n = Math.round(1.2 * sr);
  const out = { sampleRate: sr, channels: [] };
  for (let ch = 0; ch < channels; ch++) {
    const c = new Float32Array(n);
    let ph = 0, hp = 0, px = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (2 * Math.PI * (42 + 90 * Math.exp(-t / 0.08))) / sr;
      const boom = Math.sin(ph) * Math.exp(-t / 0.4) * Math.min(1, t / 0.003);
      const x = rng() * 2 - 1;
      hp = 0.9 * (hp + x - px); px = x;
      c[i] = (boom * 0.75 + hp * Math.exp(-t / 0.35) * 0.22) * lvl;
    }
    out.channels.push(c);
  }
  return out;
}

// The reverb that rings on after the window, to be mixed into the next part.
function reverbTail(w, extraSamples) {
  const padded = dsp.concat([w, silence(extraSamples, w)], w.sampleRate, w.channels.length);
  const wet = dsp.reverb(padded, 1, 0.88, 0.25);
  const tail = dsp.slice(wet, len(w), len(w) + extraSamples);
  return ramp(tail, (p) => 0.7 * Math.pow(1 - p, 1.5));
}

// First beats of the next part stay quiet, then the track comes in.
function lateEntry(w, quietSamples) {
  const out = copy(w);
  const fade = Math.min(Math.round(0.04 * w.sampleRate), len(w) - quietSamples);
  out.channels.forEach((c) => {
    for (let i = 0; i < quietSamples + fade && i < c.length; i++) {
      c[i] *= i < quietSamples ? 0 : (i - quietSamples) / fade;
    }
  });
  return out;
}

// ---- putting them in ----
//
// pieces:   audio of each part of one track (all the same channel count)
// letters:  the part letter of each piece
// bars:     bars in each piece
// samples:  the sample each piece was made from (used by the riser)
// kinds:    the kinds this track allows
// opts:     { tempo, seed, trackIndex, beats, chance, onlyChanges }
// Returns new pieces. Whether a change gets a transition is decided from the seed and the bar
// it falls on, so tracks that change at the same bar agree; each track picks its own kind.
export function applyTransitions(pieces, letters, bars, samples, kinds, opts) {
  const sr = pieces[0].sampleRate;
  const beatLen = Math.round((60 / opts.tempo) * sr);
  const out = pieces.map(copy);
  let bar = 0;
  for (let j = 0; j < pieces.length - 1; j++) {
    bar += bars[j];
    if (opts.onlyChanges && letters[j] === letters[j + 1]) continue;
    // one shared coin toss for this change
    if (dsp.makeRng(opts.seed * 7919 + bar * 104729 + 17)() >= opts.chance) continue;
    const allowed = KINDS.map((k) => k.key).filter((k) => kinds.includes(k));
    if (!allowed.length) continue;
    const rng = dsp.makeRng(opts.seed * 131 + opts.trackIndex * 7919 + bar * 104729 + 3);
    const kind = allowed[Math.floor(rng() * allowed.length)];

    const outBeats = Math.min(opts.beats, Math.floor(len(out[j]) / beatLen));
    const inBeats = Math.min(opts.beats, Math.floor(len(out[j + 1]) / beatLen));
    const n = outBeats * beatLen;
    const start = len(out[j]) - n;
    const win = dsp.slice(out[j], start, len(out[j]));

    if (kind === "stagger") {
      const quiet = Math.max(1, inBeats) * beatLen;
      const head = dsp.slice(out[j + 1], 0, Math.min(len(out[j + 1]), quiet + Math.round(0.04 * sr)));
      put(out[j + 1], 0, lateEntry(head, Math.min(quiet, len(head) - 1)));
      continue;
    }
    if (outBeats < 1) continue;

    let result = win;
    if (kind === "filter") result = filterClose(win);
    else if (kind === "stutter") result = stutterBuild(win);
    else if (kind === "swell") result = reverseSwell(win);
    else if (kind === "tapestop") result = tapeStopOut(win);
    else if (kind === "mute") result = muteGap(win, beatLen);
    else if (kind === "riser") result = riserOver(win, samples[j], rng);
    else if (kind === "buildup") result = buildUp(win, rng);
    else if (kind === "drop") {
      result = preDrop(win, beatLen);
      let pk = 0;
      const head = out[j + 1];
      for (const c of head.channels) for (let i = 0; i < Math.min(c.length, 2 * beatLen); i += 8) pk = Math.max(pk, Math.abs(c[i]));
      addInto(out[j + 1], 0, dropHit(sr, head.channels.length, Math.max(0.2, pk), rng));
    }

    // a mute gap or a plain tail: let the reverb of what was cut ring into the next part
    if (kind === "tail" || (kind === "mute" && kinds.includes("tail"))) {
      const extra = Math.min(2 * beatLen, len(out[j + 1]));
      addInto(out[j + 1], 0, reverbTail(win, extra));
    }
    put(out[j], start, result);
  }
  return out;
}
