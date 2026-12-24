// Per-section EQ presets (new in RAWR; not part of schollz's raw).
// Each preset is a short list of bands applied in order:
//   hp / lp: cut below / above f (12 dB per octave)
//   low / high: shelf of g dB below / above f
//   peak: bell of g dB at f with width q
import { biquad, run } from "./master.js";

const P = (id, label, bands) => ({ id, label, bands });
export const EQ_PRESETS = {
  drums: [
    P("punch", "Punch: tight lows, less boxiness", [{ t: "hp", f: 30 }, { t: "low", f: 80, g: 2 }, { t: "peak", f: 400, g: -3, q: 1 }, { t: "high", f: 6000, g: 2 }]),
    P("crisp", "Crisp: more snap and air", [{ t: "hp", f: 40 }, { t: "peak", f: 300, g: -2, q: 1 }, { t: "high", f: 8000, g: 3 }]),
    P("lofi", "Dark lo-fi", [{ t: "hp", f: 40 }, { t: "low", f: 100, g: 2 }, { t: "lp", f: 9000 }]),
  ],
  bass: [
    P("sub", "Clean sub: no mud, no fizz", [{ t: "hp", f: 25 }, { t: "peak", f: 250, g: -3, q: 1 }, { t: "lp", f: 3000 }]),
    P("warm", "Warm: more weight", [{ t: "hp", f: 25 }, { t: "low", f: 80, g: 2 }, { t: "lp", f: 2500 }]),
    P("reese", "Growl: push the mids", [{ t: "hp", f: 30 }, { t: "peak", f: 800, g: 3, q: 1 }, { t: "lp", f: 6000 }]),
  ],
  chords: [
    P("room", "Make room: leave space for bass and vocals", [{ t: "hp", f: 150 }, { t: "peak", f: 300, g: -2, q: 1 }, { t: "lp", f: 12000 }]),
    P("warm", "Warm", [{ t: "hp", f: 100 }, { t: "low", f: 200, g: 1.5 }, { t: "lp", f: 8000 }]),
    P("airy", "Airy", [{ t: "hp", f: 180 }, { t: "high", f: 7000, g: 3 }]),
  ],
  melody: [
    P("present", "Present: sits on top", [{ t: "hp", f: 150 }, { t: "peak", f: 2500, g: 2, q: 1 }, { t: "high", f: 8000, g: 1.5 }]),
    P("soft", "Soft", [{ t: "hp", f: 120 }, { t: "peak", f: 3000, g: -2, q: 1 }, { t: "lp", f: 9000 }]),
  ],
  strings: [
    P("lush", "Lush: clear and open", [{ t: "hp", f: 120 }, { t: "peak", f: 350, g: -2, q: 1 }, { t: "high", f: 7000, g: 2 }]),
    P("thin", "Thin tape", [{ t: "hp", f: 300 }, { t: "lp", f: 6000 }]),
  ],
  vocals: [
    P("clear", "Clear: cut mud, add presence", [{ t: "hp", f: 120 }, { t: "peak", f: 300, g: -3, q: 1 }, { t: "peak", f: 3000, g: 2, q: 1 }, { t: "high", f: 10000, g: 2 }]),
    P("radio", "Radio", [{ t: "hp", f: 400 }, { t: "lp", f: 4000 }]),
    P("dark", "Dark", [{ t: "hp", f: 100 }, { t: "lp", f: 7000 }]),
  ],
  fx: [
    P("bright", "Bright", [{ t: "hp", f: 200 }, { t: "high", f: 8000, g: 3 }]),
    P("dark", "Dark", [{ t: "lp", f: 6000 }]),
    P("phone", "Telephone", [{ t: "hp", f: 500 }, { t: "lp", f: 3500 }]),
  ],
};
export const EQ_DEFAULT = { drums: "punch", bass: "sub", chords: "room", melody: "present", strings: "lush", vocals: "clear", fx: "bright" };

// Apply a section's preset to a buffer. Unknown or "off" returns it untouched.
export function applyEq(buf, section, id) {
  const preset = (EQ_PRESETS[section] || []).find((p) => p.id === id);
  if (!preset) return buf;
  const sr = buf.sampleRate;
  const filters = [];
  for (const b of preset.bands) {
    if (b.t === "hp") { const f = biquad("hp", sr, b.f); filters.push(f, f); }
    else if (b.t === "lp") { const f = biquad("lp", sr, Math.min(b.f, sr * 0.45)); filters.push(f, f); }
    else if (b.t === "low") filters.push(biquad("lowshelf", sr, b.f, b.g));
    else if (b.t === "high") filters.push(biquad("highshelf", sr, b.f, b.g));
    else if (b.t === "peak") filters.push(biquad("peak", sr, b.f, b.g, b.q || 1));
  }
  return { sampleRate: sr, channels: buf.channels.map((c) => filters.reduce((x, f) => run(x, f), c)) };
}

// One-tap styles: an EQ preset for every section plus the mastering settings.
// `m` uses the mastering panel's controls (target in LUFS, "" = peak ceiling only).
export const STYLES = [
  { id: "type1", pump: { bass: 0.3, chords: 0.35, strings: 0.35, release: "medium" }, label: "Mastering type 1",
    eq: { drums: "punch", bass: "sub", chords: "room", melody: "present", strings: "lush", vocals: "clear", fx: "bright" },
    m: { low: 30, bass: 1, mid: 0, treble: 0, sub: { on: true, gain: 2, freq: 50, tight: 0.4 }, mb: [0.4, 0.3, 0.3], glue: 0.3, width: 1, mono: true, clip: 0.3, target: "-9" } },
  { id: "type2", pump: { bass: 0.2, chords: 0.2, strings: 0.2, release: "short" }, label: "Mastering type 2",
    eq: { drums: "crisp", bass: "reese", chords: "room", melody: "present", strings: "lush", vocals: "clear", fx: "bright" },
    m: { low: 30, bass: 0, mid: -1, treble: 2, sub: { on: false, gain: 2, freq: 50, tight: 0.5 }, mb: [0.3, 0.5, 0.6], glue: 0.5, width: 1.1, mono: true, clip: 0.5, target: "-9" } },
  { id: "type3", pump: { bass: 0.45, chords: 0.4, strings: 0.4, release: "short" }, label: "Mastering type 3",
    eq: { drums: "crisp", bass: "sub", chords: "room", melody: "present", strings: "lush", vocals: "clear", fx: "bright" },
    m: { low: 30, bass: 0.5, mid: 0, treble: 1, sub: { on: true, gain: 2.5, freq: 55, tight: 0.5 }, mb: [0.5, 0.4, 0.3], glue: 0.3, width: 1.2, mono: true, clip: 0.3, target: "-9" } },
  { id: "type4", pump: { bass: 0.35, chords: 0.3, strings: 0.3, release: "long" }, label: "Mastering type 4",
    eq: { drums: "punch", bass: "warm", chords: "warm", melody: "soft", strings: "lush", vocals: "clear", fx: "dark" },
    m: { low: 30, bass: 1.5, mid: 0, treble: 0, sub: { on: true, gain: 1.5, freq: 50, tight: 0.3 }, mb: [0.3, 0.25, 0.2], glue: 0.25, width: 1.1, mono: true, clip: 0.15, target: "-11" } },
];
