// RAWR web: break slicing.
//
// A drum loop is cut at its hits, and each hit is then kept or swapped for another hit of
// the same kind (kick for kick, snare for snare, hat for hat), so the groove stays but the
// pattern changes. Now and then a hat is reversed or a snare is doubled up.
// Everything here is RAWR's own method, built on the same Float32Array buffers as the rest.
import * as dsp from "./dsp.js";

const mono = (buf) => {
  const n = buf.channels[0].length, out = new Float32Array(n);
  for (const c of buf.channels) for (let i = 0; i < n; i++) out[i] += c[i] / buf.channels.length;
  return out;
};

// Start of each hit, in samples. A hit is a quick rise in the short-term level.
export function findHits(buf, maxHits = 24) {
  const sr = buf.sampleRate, x = mono(buf), n = x.length;
  const hop = Math.max(1, Math.round(sr * 0.002)); // 2 ms steps
  const frames = Math.floor(n / hop);
  const env = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) s += x[i] * x[i];
    env[f] = Math.sqrt(s / hop);
  }
  let max = 0;
  for (const v of env) max = Math.max(max, v);
  if (max <= 0) return [];
  const back = 8, gap = Math.round(0.06 / (hop / sr)); // look back 16 ms, 60 ms apart
  const cand = [];
  let last = -gap;
  for (let f = 1; f < frames; f++) {
    let ref = 0;
    for (let k = 1; k <= back && f - k >= 0; k++) ref += env[f - k];
    ref /= Math.min(back, f);
    if (env[f] > 0.12 * max && env[f] > 2 * ref + 0.02 * max && f - last >= gap) {
      // walk back to where the rise began
      let s = f;
      while (s > 0 && env[s - 1] < env[s] && f - s < 6) s--;
      cand.push({ at: s * hop, power: env[f] });
      last = f;
    }
  }
  const keep = cand.length > maxHits ? [...cand].sort((a, b) => b.power - a.power).slice(0, maxHits).sort((a, b) => a.at - b.at) : cand;
  return keep.map((c) => c.at);
}

// "kick" (mostly low), "hat" (mostly high and noisy) or "snare" (the rest).
export function classify(buf, start, len, ref = 0) {
  const x = mono(buf), sr = buf.sampleRate;
  const n = Math.min(len, Math.round(0.05 * sr), x.length - start);
  if (n < 8) return "hat";
  const a = 1 - Math.exp((-2 * Math.PI * 200) / sr);
  let lp = 0, eLow = 0, eAll = 0, cross = 0, pk = 0;
  for (let i = 0; i < n; i++) {
    const v = x[start + i];
    lp += a * (v - lp);
    eLow += lp * lp; eAll += v * v; pk = Math.max(pk, Math.abs(v));
    if (i && (v >= 0) !== (x[start + i - 1] >= 0)) cross++;
  }
  if (eAll > 0 && eLow / eAll > 0.5) return "kick";
  // hats are noisy and quieter than the snares and kicks of the same loop
  return cross / n > 0.18 && (!ref || pk < 0.45 * ref) ? "hat" : "snare";
}

// Rearrange a loop that is already fitted to its length at the song tempo. `seed` makes the
// pattern repeatable. Returns the loop unchanged when too few hits are found to slice.
export function sliceLoop(loop, tempo, seed) {
  const sr = loop.sampleRate, len = loop.channels[0].length;
  const stepLen = (60 / tempo) * sr / 4;
  const pre = Math.round(0.002 * sr);
  let hits = findHits(loop).map((h) => Math.max(0, h - pre));
  if (!hits.length || hits[0] > stepLen * 0.5) hits.unshift(0);
  if (hits.length < 4) return loop;
  const rng = dsp.makeRng(seed);
  const x0 = mono(loop);
  let ref = 0;
  for (let i = 0; i < x0.length; i++) ref = Math.max(ref, Math.abs(x0[i]));
  // each hit, with the grid step it sits on and what kind it is
  const slices = hits.map((s, i) => {
    const end = i + 1 < hits.length ? hits[i + 1] : len;
    return { s, end, step: Math.round(s / stepLen), kind: classify(loop, s, end - s, ref) };
  });
  const byKind = { kick: [], snare: [], hat: [] };
  for (const sl of slices) byKind[sl.kind].push(sl);

  const out = loop.channels.map(() => new Float32Array(len));
  const put = (src, from, to, at, limit, reverse) => {
    const n = Math.max(0, Math.min(to - from, limit, len - at));
    if (n < 2) return;
    const fade = Math.min(Math.round(0.003 * sr), n >> 1);
    src.channels.forEach((c, ch) => {
      for (let i = 0; i < n; i++) {
        let g = 1;
        if (i < fade) g = i / fade; else if (n - 1 - i < fade) g = (n - 1 - i) / fade;
        out[ch][at + i] += c[reverse ? to - 1 - i : from + i] * g;
      }
    });
  };
  slices.forEach((sl, i) => {
    const at = Math.round(sl.step * stepLen);
    const next = i + 1 < slices.length ? Math.round(slices[i + 1].step * stepLen) : len;
    const room = Math.max(1, next - at);
    const pool = byKind[sl.kind];
    // the first hit of the loop keeps the downbeat; others are kept about half the time
    const keep = i === 0 || pool.length < 2 || rng() < 0.5;
    const pick = keep ? sl : pool[Math.floor(rng() * pool.length)];
    if (sl.kind === "hat" && rng() < 0.08) put(loop, pick.s, pick.end, at, room, true);
    else if (sl.kind === "snare" && room > stepLen * 2 && rng() < 0.07) {
      // doubled snare: the first half of the hit, twice, one after the other
      const half = Math.floor(room / 2);
      put(loop, pick.s, pick.end, at, half, false);
      put(loop, pick.s, pick.end, at + half, half, false);
    } else put(loop, pick.s, pick.end, at, room, false);
  });
  return { sampleRate: sr, channels: out };
}

// Swing: every hit that falls on an off-beat sixteenth is moved a little later, the way a
// drummer lays back. amount 0-1: 1 is a full triplet feel (a third of a sixteenth later per
// 0.33), 0 is straight. Hits move whole, so they keep their pitch and length.
export function swingHits(buf, tempo, amount) {
  if (!(amount > 0)) return buf;
  const sr = buf.sampleRate, len = buf.channels[0].length;
  const stepLen = (60 / tempo) * sr / 4;
  const shift = Math.round((amount * stepLen) / 3);
  const hits = findHits(buf, 96);
  if (hits.length < 2 || shift < 2) return buf;
  const out = buf.channels.map((c) => c.slice());
  const fade = Math.max(2, Math.round(0.001 * sr));
  hits.forEach((s, i) => {
    const step = Math.round(s / stepLen);
    if (step % 2 === 0 || Math.abs(s - step * stepLen) > 0.3 * stepLen) return;
    const e = Math.min(i + 1 < hits.length ? hits[i + 1] : len, s + Math.round(2 * stepLen), len);
    if (e - s < 8) return;
    buf.channels.forEach((c, ch) => {
      for (let k = s; k < e; k++) out[ch][k] = 0;
    });
    buf.channels.forEach((c, ch) => {
      for (let k = 0; k < e - s && s + shift + k < len; k++) {
        const g = k < fade ? k / fade : 1;
        out[ch][s + shift + k] += c[s + k] * g;
      }
    });
  });
  return { sampleRate: sr, channels: out };
}

// Half-time and double-time: the loop's hits are moved to twice the spacing (half-time, factor 2) or
// half the spacing (double-time, factor 0.5). Each hit keeps its pitch and its own length, so a
// half-time break has the same kick and snare with more air between them. The result is
// factor times as long as the loop. A loop with too few clear hits is time-stretched instead.
export function retimeLoop(loop, tempo, factor) {
  const sr = loop.sampleRate, len = loop.channels[0].length;
  const newLen = Math.max(2, Math.round(len * factor));
  const stepLen = (60 / tempo) * sr / 4;
  const pre = Math.round(0.002 * sr);
  const hits = findHits(loop).map((h) => Math.max(0, h - pre));
  if (!hits.length || hits[0] > stepLen * 0.5) hits.unshift(0);
  if (hits.length < 4) return dsp.stretch(loop, newLen);
  const out = loop.channels.map(() => new Float32Array(newLen));
  const fadeLen = Math.round(0.003 * sr);
  const mono0 = mono(loop);
  let ref = 0;
  for (let i = 0; i < mono0.length; i++) ref = Math.max(ref, Math.abs(mono0[i]));
  const put = (start, n, at) => {
    n = Math.min(n, newLen - at);
    if (n < 2) return;
    const fade = Math.min(fadeLen, n >> 1);
    loop.channels.forEach((c, ch) => {
      for (let k = 0; k < n; k++) {
        let g = 1;
        if (k < fade) g = k / fade; else if (n - 1 - k < fade) g = (n - 1 - k) / fade;
        out[ch][at + k] += c[start + k] * g;
      }
    });
  };
  hits.forEach((start, i) => {
    const end = i + 1 < hits.length ? hits[i + 1] : len;
    const natural = end - start;
    const kind = classify(loop, start, natural, ref);
    if (factor > 1 && kind === "hat") {
      // In half-time the kicks and snares spread out, but the hats keep their own spacing, so the
      // gaps between the heavy hits are filled by the hats (as a drummer plays half-time), and the
      // hat pattern plays once for every loop of the original length.
      for (let rep = 0; rep < Math.round(factor); rep++) put(start, natural, start + rep * len);
      return;
    }
    const at = Math.round(start * factor);
    const nextAt = i + 1 < hits.length ? Math.round(hits[i + 1] * factor) : newLen;
    const room = Math.max(0, nextAt - at);
    // Half-time: the space after a heavy hit is filled by letting its own tail ring out longer
    // (the attack is untouched; the decay is stretched and fades away), instead of cutting to silence.
    const target = Math.min(room, Math.round(natural * 3));
    if (factor > 1 && target > natural * 1.15 && natural > Math.round(0.03 * sr)) {
      const headLen = Math.floor(natural * 0.4);
      put(start, headLen, at);
      const tail = dsp.stretch(dsp.slice(loop, start + headLen, start + natural), target - headLen);
      const tl = tail.channels[0].length;
      const fade = Math.min(fadeLen, tl >> 1);
      tail.channels.forEach((c, ch) => {
        for (let k = 0; k < tl && at + headLen + k < newLen; k++) {
          let g = Math.exp((-1.2 * k) / tl);
          if (k < fade) g *= k / fade;
          if (tl - 1 - k < fadeLen) g *= (tl - 1 - k) / fadeLen;
          out[ch][at + headLen + k] += c[k] * g;
        }
      });
    } else put(start, Math.max(0, Math.min(natural, room)), at);
  });
  return { sampleRate: sr, channels: out };
}
