// RAWR: guess how many bars a loop is.
//
// 1. If the file name has the tempo, like "bpm120", use it.
// 2. Otherwise work from the length. Loops are made in a DAW at a whole-number tempo and a
//    whole number of bars (1, 2, 4, 8 or 16), so for each of those bar counts the length
//    implies a tempo. Keep the counts whose tempo is close to a whole number and inside the
//    range RAWR is built for, then take the one nearest the middle of that range (170 BPM,
//    the jungle / drum and bass centre). If none fits, give up and return null so the
//    default is used.
// Silence at the ends is ignored.

const BAR_COUNTS = [1, 2, 4, 8, 16];
const TEMPO_RANGE = [110, 200];
const TEMPO_CENTRE = 170;
const WHOLE_TEMPO_TOLERANCE = 0.35; // BPM away from a whole number that still counts

function trimmedSeconds(buf) {
  const sr = buf.sampleRate;
  const len = buf.channels[0].length;
  const quiet = 0.001; // about -60 dB
  const loud = (i) => buf.channels.some((c) => Math.abs(c[i]) > quiet);
  let a = 0, b = len - 1;
  while (a < len && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  return Math.max(0, (b - a + 1) / sr);
}

function fromFileName(seconds, bpm) {
  const measures = (seconds * bpm) / 240;
  const bars = Math.max(0.25, Math.round(measures * 4) / 4);
  return { bars, error: Math.abs(bars - measures) };
}

function fromLength(seconds) {
  let best = null;
  for (const bars of BAR_COUNTS) {
    const bpm = (bars * 240) / seconds;
    if (bpm < TEMPO_RANGE[0] || bpm > TEMPO_RANGE[1]) continue;
    const off = Math.abs(bpm - Math.round(bpm));
    if (off > WHOLE_TEMPO_TOLERANCE) continue;
    const dist = Math.abs(bpm - TEMPO_CENTRE);
    if (!best || dist < best.dist) best = { bars, bpm: Math.round(bpm), dist, error: off };
  }
  return best;
}

// A very short sound with no tempo in its name and no loop length that fits: a single hit
// (a kick, a snare, a stab), not a loop. RAWR plays these at their natural length on the
// beat instead of stretching them over bars.
const ONE_SHOT_MAX = 1.0; // seconds
export function isOneShot(buf, fileName = "") {
  if (/bpm\s*\d/i.test(fileName)) return false;
  const secs = trimmedSeconds(buf);
  return secs > 0 && secs < ONE_SHOT_MAX && !detectBars(buf, fileName);
}

// -> { bars, bpm, source: "file name" | "length" } or null
export function detectBars(buf, fileName = "") {
  const full = buf.channels[0].length / buf.sampleRate;
  const trimmed = trimmedSeconds(buf);
  const tries = [full, trimmed].filter((s) => s > 0.2);
  const m = /bpm\s*(\d+(?:\.\d+)?)/i.exec(fileName);
  if (m) {
    const bpm = Number(m[1]);
    const picks = tries.map((s) => fromFileName(s, bpm)).sort((x, y) => x.error - y.error);
    if (picks.length) return { bars: picks[0].bars, bpm, source: "file name" };
  }
  const picks = tries.map(fromLength).filter(Boolean).sort((x, y) => x.dist - y.dist || x.error - y.error);
  if (picks.length) {
    return { bars: picks[0].bars, bpm: picks[0].bpm, source: "length" };
  }
  return null;
}
