// RAWR web: guess how many bars a loop is, ported from estimateBPM in
// schollz/raw (sampswap.go).
//
// 1. If the file name has the tempo, like "bpm120", use it.
// 2. Otherwise guess from the length: find the tempo from 100 to 199 BPM that
//    makes the loop closest to a whole, even number of bars (multiples of 8
//    count extra).
// Silence at the ends is ignored, as the original trims it first. If nothing
// fits well, it gives up and returns null so the default is used.

const MAX_UNSURE = 0.15; // bars of leftover that we still trust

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
  for (let b = 100; b < 200; b++) {
    const measures = seconds / (240 / b);
    const r = Math.round(measures);
    if (r > 0 && r % 2 === 0) {
      let dif = Math.abs(r - measures);
      if (r % 8 === 0) dif /= 2;
      if (!best || dif < best.error) best = { bpm: b, bars: r, error: dif };
    }
  }
  return best;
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
  const picks = tries.map(fromLength).filter(Boolean).sort((x, y) => x.error - y.error);
  if (picks.length && picks[0].error <= MAX_UNSURE) {
    return { bars: picks[0].bars, bpm: picks[0].bpm, source: "length" };
  }
  return null;
}
