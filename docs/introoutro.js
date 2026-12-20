// Song intro and outro (new in RAWR; not part of schollz's raw).
// The first part of a song brings the sound sources in one by one, each
// opening up from a dull filter; the last part takes them away one by one,
// each closing down and fading, so the song starts and ends gradually.
import * as dsp from "./dsp.js";

// Ways the intro can build and the outro can unwind. The seed picks one of each, so songs
// open and close in different ways, but every style still brings sounds in gradually
// (the first starts at the very beginning) and takes them out gradually (the last ends at
// the very end). Values are when each section comes in (fraction of the intro) or goes out
// (fraction of the outro).
const IN_STYLES = [
  { name: "atmosphere", t: { fx: 0, strings: 0, chords: 0.1, melody: 0.3, vocals: 0.4, drums: 0.5, bass: 0.7 } },
  { name: "beat", t: { drums: 0, bass: 0.25, fx: 0.3, chords: 0.45, strings: 0.55, melody: 0.7, vocals: 0.8 } },
  { name: "low", t: { bass: 0, drums: 0.2, chords: 0.35, fx: 0.45, strings: 0.55, melody: 0.7, vocals: 0.8 } },
  { name: "melodic", t: { chords: 0, strings: 0.05, melody: 0.2, fx: 0.3, vocals: 0.45, drums: 0.6, bass: 0.75 } },
  { name: "vocal", t: { vocals: 0, fx: 0.05, strings: 0.2, chords: 0.35, drums: 0.55, bass: 0.7, melody: 0.8 } },
];
const OUT_STYLES = [
  { name: "unwind", t: { vocals: 0.2, melody: 0.35, bass: 0.5, drums: 0.6, chords: 0.8, strings: 0.9, fx: 1 } },
  { name: "beat", t: { vocals: 0.1, melody: 0.2, strings: 0.35, chords: 0.5, fx: 0.65, bass: 0.8, drums: 1 } },
  { name: "drop", t: { drums: 0.15, bass: 0.3, melody: 0.45, vocals: 0.55, chords: 0.7, strings: 0.85, fx: 1 } },
  { name: "melodic", t: { drums: 0.1, bass: 0.25, vocals: 0.4, fx: 0.55, melody: 0.7, strings: 0.85, chords: 1 } },
];

// One entry and one exit fraction per track, plus the filter and fade settings. Everything
// comes from the seed, so the same seed always builds the same way.
export function planIntroOutro(tracks, seed) {
  const rng = dsp.makeRng(seed * 1000 + 499);
  const inStyle = IN_STYLES[Math.floor(rng() * IN_STYLES.length)];
  const outStyle = OUT_STYLES[Math.floor(rng() * OUT_STYLES.length)];
  const introCut = Math.round(250 * Math.pow(4, rng()));     // 250 to 1000 Hz: how dull the opening is
  const outroCut = Math.round(250 * Math.pow(3, rng()));     // 250 to 750 Hz: how far the close-down goes
  const outroFadeBeats = 2 + Math.floor(rng() * 5);          // 2 to 6 beats per fade-out
  const jit = (ti, k) => (dsp.makeRng(seed * 1000 + 500 + ti * 2 + k)() - 0.5) * 0.16;
  const enter = tracks.map((t, i) => Math.max(0, (inStyle.t[t.name] ?? 0.3) + jit(i, 0)));
  const exit = tracks.map((t, i) => Math.max(0.05, (outStyle.t[t.name] ?? 0.6) + jit(i, 1)));
  // only the sounds that play in the intro / outro count, so the first one in starts at the very
  // beginning and the last one out ends at the very end
  const ins = enter.filter((_, i) => tracks[i].inIntro !== false), outs = exit.filter((_, i) => tracks[i].inOutro !== false);
  const lo = ins.length ? Math.min(...ins) : 0, hi = outs.length ? Math.max(...outs) : 1;
  return {
    enter: enter.map((v) => Math.max(0, v - lo)),
    exit: exit.map((v) => Math.min(1, v / hi)),
    introCut, outroCut, outroFadeBeats,
    introStyle: inStyle.name, outroStyle: outStyle.name,
  };
}

const lenOf = (b) => b.channels[0].length;
const sliceOf = (b, a, z) => ({ sampleRate: b.sampleRate, channels: b.channels.map((c) => c.slice(a, z)) });
const put = (b, seg, at) => b.channels.forEach((c, ch) => c.set(seg.channels[ch], at));

// Bring a track in during the first `introLen` samples.
export function applyIntro(buf, introLen, enterFrac, tempo, cut = 500) {
  const sr = buf.sampleRate, beat = Math.round((60 / tempo) * sr);
  introLen = Math.min(introLen, lenOf(buf));
  if (introLen < 4 * beat) return buf; // too short to build
  // sound enters on a beat, and at least two beats before the intro ends
  const enter = Math.min(Math.round((enterFrac * introLen) / beat) * beat, introLen - 2 * beat);
  const out = { sampleRate: sr, channels: buf.channels.map((c) => c.slice()) };
  out.channels.forEach((c) => c.fill(0, 0, enter));
  const seg = dsp.filterSweep(sliceOf(buf, enter, introLen), cut, 20000); // opens up
  const fade = Math.min(beat, introLen - enter);
  seg.channels.forEach((c) => { for (let i = 0; i < fade; i++) c[i] *= i / fade; });
  put(out, seg, enter);
  return out;
}

// Take a track away during the last `outroLen` samples.
export function applyOutro(buf, outroLen, exitFrac, tempo, cut = 400, fadeBeats = 4) {
  const sr = buf.sampleRate, beat = Math.round((60 / tempo) * sr), n = lenOf(buf);
  outroLen = Math.min(outroLen, n);
  if (outroLen < 4 * beat) return buf;
  const fadeLen = Math.min(fadeBeats * beat, Math.floor(outroLen / 2));
  const start = n - outroLen;
  const exit = start + Math.round(((exitFrac * (outroLen - fadeLen)) / beat)) * beat; // on a beat
  const at = Math.min(exit, n - fadeLen);
  const out = { sampleRate: sr, channels: buf.channels.map((c) => c.slice()) };
  const seg = dsp.filterSweep(sliceOf(buf, at, at + fadeLen), 20000, cut); // closes down
  seg.channels.forEach((c) => { for (let i = 0; i < fadeLen; i++) c[i] *= 1 - i / fadeLen; });
  put(out, seg, at);
  out.channels.forEach((c) => c.fill(0, at + fadeLen));
  return out;
}
