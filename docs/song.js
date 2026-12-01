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

// loop: { sampleRate, channels } -> returns a finished song buffer.
export function generate(loop, opts) {
  const o = { ...defaults, ...opts };
  const rng = dsp.makeRng(o.seed);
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

  // 3. Walk through every beat of the song and randomly edit slices.
  const totalBeats = Math.round(o.bars * 4);
  const pieces = [];
  for (let beat = 0; beat < totalBeats; beat++) {
    let s = slices[beat % loopBeats];
    if (rng() < o.probStutter) s = dsp.stutter(s, rng() < 0.5 ? 4 : 8);
    if (rng() < o.probReverse) s = dsp.reverse(s);
    if (rng() < o.probPitch) s = dsp.pitch(s, rng() < 0.5 ? 12 : -12);
    pieces.push(dsp.declick(s));
  }
  let song = dsp.concat(pieces, sr, numCh);

  // 4. Optional filter sweep over the whole song, then normalize.
  if (o.filterSweep) song = dsp.filterSweep(song, 200, 20000);
  return dsp.normalize(song);
}
