// Song intro and outro (new in RAWR; not part of schollz's raw).
// The first part of a song brings the sound sources in one by one, each
// opening up from a dull filter; the last part takes them away one by one,
// each closing down and fading, so the song starts and ends gradually.
import * as dsp from "./dsp.js";

// When each section comes in (as a fraction of the intro) and goes out (as a
// fraction of the outro). Atmosphere first in, last out; drums and bass are
// the middle of the build.
const IN = { fx: 0, strings: 0, chords: 0.1, melody: 0.3, vocals: 0.4, drums: 0.5, bass: 0.7 };
const OUT = { vocals: 0.2, melody: 0.35, bass: 0.5, drums: 0.6, chords: 0.8, strings: 0.9, fx: 1 };

// One entry and one exit fraction per track. A little seeded jitter keeps
// songs from all building the same way; the first to enter starts at 0 and the
// last to leave ends exactly at the end.
export function planIntroOutro(tracks, seed) {
  const jit = (ti, k) => (dsp.makeRng(seed * 1000 + 500 + ti * 2 + k)() - 0.5) * 0.16;
  const enter = tracks.map((t, i) => Math.max(0, (IN[t.name] ?? 0.3) + jit(i, 0)));
  const exit = tracks.map((t, i) => Math.max(0.05, (OUT[t.name] ?? 0.6) + jit(i, 1)));
  // only the sounds that play in the intro / outro count, so the first one in starts at the very
  // beginning and the last one out ends at the very end
  const ins = enter.filter((_, i) => tracks[i].inIntro !== false), outs = exit.filter((_, i) => tracks[i].inOutro !== false);
  const lo = ins.length ? Math.min(...ins) : 0, hi = outs.length ? Math.max(...outs) : 1;
  return { enter: enter.map((v) => Math.max(0, v - lo)), exit: exit.map((v) => Math.min(1, v / hi)) };
}

const lenOf = (b) => b.channels[0].length;
const sliceOf = (b, a, z) => ({ sampleRate: b.sampleRate, channels: b.channels.map((c) => c.slice(a, z)) });
const put = (b, seg, at) => b.channels.forEach((c, ch) => c.set(seg.channels[ch], at));

// Bring a track in during the first `introLen` samples.
export function applyIntro(buf, introLen, enterFrac, tempo) {
  const sr = buf.sampleRate, beat = Math.round((60 / tempo) * sr);
  introLen = Math.min(introLen, lenOf(buf));
  if (introLen < 4 * beat) return buf; // too short to build
  // sound enters on a beat, and at least two beats before the intro ends
  const enter = Math.min(Math.round((enterFrac * introLen) / beat) * beat, introLen - 2 * beat);
  const out = { sampleRate: sr, channels: buf.channels.map((c) => c.slice()) };
  out.channels.forEach((c) => c.fill(0, 0, enter));
  const seg = dsp.filterSweep(sliceOf(buf, enter, introLen), 500, 20000); // opens up
  const fade = Math.min(beat, introLen - enter);
  seg.channels.forEach((c) => { for (let i = 0; i < fade; i++) c[i] *= i / fade; });
  put(out, seg, enter);
  return out;
}

// Take a track away during the last `outroLen` samples.
export function applyOutro(buf, outroLen, exitFrac, tempo) {
  const sr = buf.sampleRate, beat = Math.round((60 / tempo) * sr), n = lenOf(buf);
  outroLen = Math.min(outroLen, n);
  if (outroLen < 4 * beat) return buf;
  const fadeLen = Math.min(4 * beat, Math.floor(outroLen / 2));
  const start = n - outroLen;
  const exit = start + Math.round(((exitFrac * (outroLen - fadeLen)) / beat)) * beat; // on a beat
  const at = Math.min(exit, n - fadeLen);
  const out = { sampleRate: sr, channels: buf.channels.map((c) => c.slice()) };
  const seg = dsp.filterSweep(sliceOf(buf, at, at + fadeLen), 20000, 400); // closes down
  seg.channels.forEach((c) => { for (let i = 0; i < fadeLen; i++) c[i] *= 1 - i / fadeLen; });
  put(out, seg, at);
  out.channels.forEach((c) => c.fill(0, at + fadeLen));
  return out;
}
