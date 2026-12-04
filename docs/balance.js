// Auto-balance (new in RAWR; not part of schollz's raw).
// After a song is built, measure how loud each section is in every part and
// nudge each one (up to 3 dB, scaled by `strength`) towards a target balance
// for its role, so no part is buried or sticks out. Works on the stems, then
// mixes them again, so the part levels are consistent from part to part.
import * as dsp from "./dsp.js";
import { loudness } from "./level.js";

// How loud each role should sit in the mix, in dB relative to the drums
// (measured as the section's own loudness). The user's own section gains are
// kept: only the difference from the starting gain is added on top.
const OFFSET = { drums: 0, vocals: -2, bass: -1.5, melody: -4, chords: -5, strings: -6, fx: -7 };
const START_GAIN = { drums: 0, bass: -1.5 }; // every other section starts at -2.5
const startGain = (n) => (n in START_GAIN ? START_GAIN[n] : -2.5);
const LIMIT = 3; // dB, the most any section-part is moved

const median = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const label = (n) => n.charAt(0).toUpperCase() + n.slice(1);

// stems: [{ name, buffer }]; parts: { bars: [..], letters: [..], tempo, gains: { name: dB } }
// Returns { buffer, report: { lines, moved, max } }.
export function balance(stems, parts, strength = 0.7, refPeak = 0.9) {
  const sr = stems[0].buffer.sampleRate;
  const n = Math.max(...stems.map((s) => s.buffer.channels[0].length));
  const barLen = Math.round(((60 / parts.tempo) * 4) * sr);
  const starts = [0];
  for (const b of parts.bars) starts.push(Math.min(n, starts[starts.length - 1] + b * barLen));
  starts[starts.length - 1] = n; // the last part runs to the end
  const P = parts.bars.length;

  // loudness of every section in every part
  const L = stems.map((s) => Array.from({ length: P }, (_, p) => {
    const a = starts[p], z = Math.min(starts[p + 1], s.buffer.channels[0].length);
    if (z - a < 0.5 * sr) return -Infinity;
    return loudness({ sampleRate: sr, channels: s.buffer.channels.map((c) => c.subarray(a, z)) });
  }));
  const off = stems.map((s) => (OFFSET[s.name] ?? -4) + ((parts.gains || {})[s.name] ?? startGain(s.name)) - startGain(s.name));
  // anchor to the drums when there are some (so they stay put and the rest are moved to suit them),
  // otherwise to the median of everything
  const di = stems.findIndex((s) => s.name === "drums");
  const base = [];
  L.forEach((row, i) => { if (di < 0 || i === di) row.forEach((l) => { if (Number.isFinite(l)) base.push(l - off[i]); }); });
  if (!base.length) L.forEach((row, i) => row.forEach((l) => { if (Number.isFinite(l)) base.push(l - off[i]); }));
  if (!base.length) return { buffer: dsp.mix(stems.map((s) => s.buffer)), report: { lines: [], moved: 0, max: 0 } };
  const B = median(base);

  // correction in dB for every section-part
  const C = L.map((row, i) => row.map((l) => {
    if (!Number.isFinite(l)) return 0;
    const c = Math.max(-LIMIT, Math.min(LIMIT, B + off[i] - l)) * strength;
    return Math.abs(c) < 0.3 ? 0 : c;
  }));

  // gain curves with short ramps at the part joins, then mix
  const ramp = Math.round(0.05 * sr);
  const out = stems.map((s, i) => {
    const len = s.buffer.channels[0].length;
    const env = new Float32Array(len);
    for (let p = 0; p < P; p++) env.fill(Math.pow(10, C[i][p] / 20), starts[p], Math.min(starts[p + 1], len));
    for (let p = 0; p < P - 1; p++) {
      const g0 = Math.pow(10, C[i][p] / 20), g1 = Math.pow(10, C[i][p + 1] / 20);
      if (g0 === g1) continue;
      const lo = Math.max(0, starts[p + 1] - ramp), hi = Math.min(len, starts[p + 1] + ramp);
      for (let k = lo; k < hi; k++) env[k] = g0 + ((g1 - g0) * (k - lo)) / (hi - lo);
    }
    return { sampleRate: sr, channels: s.buffer.channels.map((c) => { const y = new Float32Array(len); for (let k = 0; k < len; k++) y[k] = c[k] * env[k]; return y; }) };
  });
  const mixed = dsp.mix(out);
  const g = dsp.normalizeGain(mixed, refPeak);
  const buffer = dsp.gain(mixed, g);

  // a short plain-language report
  const lines = [];
  let moved = 0, max = 0;
  for (let p = 0; p < P; p++) {
    const bits = [];
    stems.forEach((s, i) => {
      const c = C[i][p];
      if (c) { moved++; max = Math.max(max, Math.abs(c)); }
      if (Math.abs(c) >= 0.5) bits.push(`${label(s.name)} ${c > 0 ? "+" : ""}${c.toFixed(1)}`);
    });
    if (bits.length) lines.push(`Part ${p + 1}${parts.letters[p] ? ` (${parts.letters[p]})` : ""}: ${bits.join(", ")} dB`);
  }
  return { buffer, report: { lines, moved, max } };
}
