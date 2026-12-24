import { loudness, peak, levelGains } from "./level.js";
import { generateSong, planSamples } from "./song.js";
import { encodeWav, makeRng } from "./dsp.js";
import { makeZip } from "./zip.js";
import { randomSongName, slug } from "./names.js";
import { detectBars, isOneShot } from "./detect.js";
import { master } from "./master.js";
import { balance } from "./balance.js";
import { spectrum, SPEC_LOW, SPEC_HIGH } from "./meters.js";
import { detectKey, NOTE } from "./key.js";
import { EQ_PRESETS, EQ_DEFAULT, STYLES } from "./eq.js";
import { KINDS } from "./transitions.js";
import { describe, randomStructure } from "./structures.js";

// The first four sections mirror config-example.toml in schollz/raw: one pool of
// samples per track (folders 0-3), a structure string, and a gain. The effect
// odds are the example's own values for each track.
const SECTIONS = [
  { id: "drums",  label: "Drums",   folder: 0, transitions: ["stutter", "mute"], structure: "ABCDEFG", gain: 0,
    settings: { probStutter: 0.15, probReverse: 0.05, probPitch: 0.02, probJump: 0.1, probRereverb: 0.02, probChop: 0.12, probRoll: 0.04, tapestop: 1, dubThrow: 1, limiter: 0.3, saturation: 0, tapedeck: true } },
  // Bass is not in schollz's example config: an extra RAWR section.
  { id: "bass",   label: "Bass",    folder: 6, transitions: ["mute", "filter"], structure: "ABCDEFG", gain: -1.5,
    settings: { probStutter: 0.05, sidechain: 0.4, limiter: 0.3, saturation: 0, tapedeck: true } },
  { id: "chords", label: "Chords",  folder: 1, transitions: ["filter", "swell", "tail"], structure: "AACDEFG", gain: -2.5, linked: true,
    settings: { probStutter: 0.1 } },
  { id: "melody", label: "Melody",  folder: 2, transitions: ["swell", "tapestop", "tail", "stagger"], structure: "ABCDEFG", gain: -2.5,
    settings: { probStutter: 0.1, tapestop: 1, oneWordDelay: true } },
  { id: "strings", label: "Strings", folder: 3, transitions: ["filter", "swell", "tail", "stagger"], structure: "ABCDEFG", gain: -2.5,
    settings: { probStutter: 0.1, probReverse: 0.01, probJump: 0.001, probRereverb: 0.05, oneWordDelay: true } },
  // Vocals and FX are also not in schollz's example config.
  { id: "vocals", label: "Vocals", folder: 4, transitions: ["tail", "swell", "stutter", "stagger"], structure: "ABCDEFG", gain: -2.5,
    settings: { probStutter: 0.08, probReverse: 0.02, probRereverb: 0.02, tapestop: 1, dubThrow: 1, limiter: 0.3, oneWordDelay: true, reverb: 0.15 } },
  { id: "fx", label: "FX", folder: 5, transitions: ["riser", "swell", "drop", "buildup"], structure: "ABCDEFG", gain: -2.5,
    settings: { probStutter: 0.05, probReverse: 0.1, probPitch: 0.03, probRereverb: 0.05, reverb: 0.25 } },
];

// The effects each section can use. Sliders are 0 to 1: the chance per beat,
// or how much for sidechain and reverb. The first six names come from schollz/raw.
for (const sec of SECTIONS) if (sec.id !== "drums") sec.settings.matchKey = true;
for (const sec of SECTIONS) if (sec.id === "drums" || sec.id === "bass") sec.settings.followFeel = true;
const EFFECTS = [
  { key: "probStutter",  label: "Stutter", cap: { bass: 0.1, chords: 0.1, strings: 0.1 } },
  { key: "probReverse",  label: "Reverse", not: ["bass"] },
  { key: "probPitch",    label: "Pitch jump", not: ["bass"] },
  { key: "probJump",     label: "Jump (swap a beat)", not: ["chords", "strings"] },
  { key: "probSlow",     label: "Slow down", not: ["bass"] },
  { key: "probRereverb", label: "Reverse reverb", not: ["bass"] },
  { key: "probChop",     label: "Chop (reshuffle a beat)", only: ["drums", "vocals", "melody"] },
  { key: "probRoll",     label: "Snare roll", only: ["drums"] },
  { key: "sidechain",    amount: true, label: "Sidechain pump", only: ["bass", "chords", "strings", "melody"] },
  { key: "reverb",       amount: true, label: "Reverb", not: ["drums", "bass"] },
  { key: "saturation",   amount: true, label: "Saturation (warm overdrive)", only: ["drums", "bass"] },
  { key: "limiter",      amount: true, label: "Limiter (denser, louder body)", only: ["drums", "bass", "vocals"] },
  // These count how many happen (whole numbers), not a chance from 0 to 1.
  { key: "kick",         label: "Synth kick (hits per bar)", max: 4, step: 1, only: ["drums"] },
  { key: "bitcrush",     label: "Bitcrush bursts per track", max: 8, step: 1, not: ["bass", "chords", "strings"] },
  { key: "toggle",       label: "Random mutes per track",    max: 8, step: 1 },
  { key: "toggleFilter", label: "Random filter dips per track", max: 8, step: 1 },
  { key: "dubThrow",     label: "Dub delay throws per track", max: 4, step: 1, only: ["drums", "chords", "melody", "vocals"] },
  { key: "tapestop",     label: "Tape stops per track", max: 4, step: 1, only: ["drums", "melody", "vocals"] },
];
// An effect lists the sections it suits (only) or the ones it does not (not).
const fits = (fx, s) => (!fx.only || fx.only.includes(s.id)) && !(fx.not && fx.not.includes(s.id));
const SWITCHES = [
  { key: "keepPitch",    label: "Keep pitch when fitting to the tempo" },
  { key: "followFeel",   label: "Follow the part feel (half-time / double-time)", only: ["drums", "bass"] },
  { key: "slice",        label: "Slice breaks (rearrange the hits)", only: ["drums"] },
  { key: "matchKey",     label: "Match the song's key", only: ["bass", "chords", "melody", "strings", "vocals", "fx"] },
  { key: "oneShots",     label: "Treat short samples as one-shots" },
  { key: "tapedeck",     label: "Tape saturation" },
  { key: "oneWordDelay", label: "Echo in the gaps", only: ["melody", "strings", "vocals"] },
];

// Every section follows the master structure unless it is unlinked. Chords start
// linked too; chords start linked, and can be unlinked like the others.
for (const s of SECTIONS) if (s.linked === undefined) s.linked = true;
// very short samples are treated as one-shots unless a section turns that off
for (const s of SECTIONS) if (s.settings.oneShots === undefined) s.settings.oneShots = true;
const MASTER_DEFAULT = "ABCDEFG";
// A structure is up to 7 parts, lettered A to G.
const clean = (v) => String(v).toUpperCase().replace(/[^A-G]/g, "").slice(0, 7);

const $ = (id) => document.getElementById(id);

// A structure box takes only the letters A to G (at most 7). Anything else is refused as it is typed
// or pasted, and anything that gets in some other way is stripped, with a short note saying why.
function lettersOnly(input, onChange) {
  const flag = (on) => { input.setAttribute("aria-invalid", String(on)); if (on) setTimeout(() => input.setAttribute("aria-invalid", "false"), 1200); };
  input.setAttribute("pattern", "[A-Ga-g]{1,7}");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocorrect", "off");
  input.addEventListener("beforeinput", (e) => {
    if (typeof e.data === "string" && e.data && !e.isComposing && /[^A-Ga-g]/.test(e.data) && !/^[A-Ga-g]+$/.test(e.data)) {
      // refuse the whole insertion unless it is only structure letters (a paste with other characters is cleaned instead)
      if (e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop") return;
      e.preventDefault();
      flag(true);
    }
  });
  const tidy = () => {
    const before = input.value, after = clean(before);
    if (before !== after) { input.value = after; flag(true); }
    if (onChange) onChange();
  };
  input.addEventListener("input", tidy);
  input.addEventListener("change", tidy);
  input.addEventListener("blur", tidy);
}
const samples = new Map();           // "section/file name" -> { sampleRate, channels }
const files = Object.fromEntries(SECTIONS.map((s) => [s.id, []])); // section -> [file names]
let ctx = null;
let song = null;
let source = null;

function status(msg) { $("status").textContent = msg; }
function getCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}
const autoBars = () => $("autoBars").checked;
const autoLevel = () => $("autoLevel").checked;
const neededCount = (structure) => new Set(structure.split("")).size;

// The structure a section really uses: the master's, or its own when unlinked.
function structureOf(s) {
  return clean(s.linked ? $("master-structure").value : $(`structure-${s.id}`).value);
}
function formName(pattern) {
  return pattern ? (describe(pattern) || "Custom structure") : "";
}

// ---- build the section cards ----
for (const s of SECTIONS) {
  const el = document.createElement("details");
  el.className = "card sec";
  el.dataset.sound = s.id;
  el.open = false; // everything starts collapsed so the whole tool fits on screen
  el.innerHTML = `
    <summary><h2>${s.label}</h2><span class="count" id="count-${s.id}"></span></summary>
    <div class="chips" id="chips-${s.id}"></div>
    <label class="drop small">
      <input type="file" accept="audio/*" multiple id="file-${s.id}">
      <span>+ Add ${s.label.toLowerCase()} samples</span>
    </label>
    <div class="grid">
      <label>Structure<input type="text" id="structure-${s.id}" value="${s.structure}" maxlength="7" autocapitalize="characters" spellcheck="false"></label>
      <label>Gain (dB)<input type="number" id="gain-${s.id}" value="${s.gain}" step="0.5"></label>
    </div>
    <label class="wide">Bars in each sample
      <input type="number" id="loopbars-${s.id}" min="0.25" max="64" step="0.25" inputmode="decimal" placeholder="">
    </label>
    <p class="form" id="form-${s.id}"></p>
    <div class="row">
      <button class="ghost link" id="link-${s.id}" aria-pressed="true">Linked to master</button>
      <button class="ghost" id="rand-${s.id}">Randomise</button>
    </div>
    <details class="fx">
      <summary>Effects</summary>
      <div id="fx-${s.id}"></div>
    </details>
    <details class="fx">
      <summary>Transitions</summary>
      <p class="hint">What this section may do where one part changes to the next.</p>
      <div id="tr-${s.id}"></div>
    </details>`;
  $("sections").appendChild(el);
  $(`file-${s.id}`).addEventListener("change", (e) => addFiles(s, [...e.target.files], e.target));
  lettersOnly($(`structure-${s.id}`), () => refresh(s));
  $(`link-${s.id}`).addEventListener("click", () => setLinked(s, !s.linked));
  buildEffects(s);
  buildTransitions(s);
  $(`rand-${s.id}`).addEventListener("click", () => {
    $(`structure-${s.id}`).value = randomStructure();
    refresh(s);
  });
}

// Effect sliders and switches for one section. They write into s.settings.
function buildEffects(s) {
  const box = $(`fx-${s.id}`);
  // EQ preset chosen to suit this sound
  if (s.settings.eq === undefined) s.settings.eq = EQ_DEFAULT[s.id] || "off";
  const eqLabel = document.createElement("label");
  eqLabel.className = "eq";
  eqLabel.innerHTML = `EQ preset <select>${[["off", "Off"], ...(EQ_PRESETS[s.id] || []).map((p) => [p.id, p.label])]
    .map(([id, name]) => `<option value="${id}" ${s.settings.eq === id ? "selected" : ""}>${name}</option>`).join("")}</select>`;
  eqLabel.querySelector("select").addEventListener("change", (e) => { s.settings.eq = e.target.value; });
  box.appendChild(eqLabel);
  for (const fx of EFFECTS) {
    if (!fits(fx, s)) continue; // some effects do not suit some sounds
    const label = document.createElement("label");
    const max = (fx.cap && fx.cap[s.id]) || fx.max || 1, step = fx.step || 0.01;
    // whole numbers for counts, 0-100 for amounts, and a percentage for chances
    const show = (v) => (step >= 1 ? String(v) : fx.amount ? String(Math.round(Number(v) * 100)) : `${Math.round(Number(v) * 100)}%`);
    const val = s.settings[fx.key] || 0;
    label.innerHTML = `${fx.label} <output>${show(val)}</output>
      <input type="range" min="0" max="${max}" step="${step}" value="${val}">`;
    const range = label.querySelector("input");
    const out = label.querySelector("output");
    range.addEventListener("input", () => {
      s.settings[fx.key] = Number(range.value);
      out.textContent = show(range.value);
    });
    label.dataset.fx = fx.key;
    box.appendChild(label);
    if (fx.key === "sidechain") {
      if (!s.settings.pumpRelease) s.settings.pumpRelease = "medium";
      const rel = document.createElement("label");
      rel.className = "eq";
      rel.dataset.fx = "pumpRelease";
      rel.innerHTML = `Pump release <select>${[["short", "Short (tight)"], ["medium", "Medium"], ["long", "Long (rolling)"]]
        .map(([id, name]) => `<option value="${id}" ${s.settings.pumpRelease === id ? "selected" : ""}>${name}</option>`).join("")}</select>`;
      rel.querySelector("select").addEventListener("change", (e) => { s.settings.pumpRelease = e.target.value; });
      box.appendChild(rel);
    }
  }
  for (const sw of SWITCHES) {
    if (!fits(sw, s)) continue;
    const label = document.createElement("label");
    label.className = "check";
    label.innerHTML = `<input type="checkbox" ${s.settings[sw.key] ? "checked" : ""}> ${sw.label}`;
    label.querySelector("input").addEventListener("change", (e) => { s.settings[sw.key] = e.target.checked; if (sw.key === "oneShots") refresh(s); });
    box.appendChild(label);
  }
}

// ---- part lengths ----
// One length (in bars) for each part of the master structure. Their sum is the
// song's bar count, and typing in "Song bars" splits that total evenly.
const MIN_PART = 1, MAX_PART = 64;
let partLengths = [];
let partFeel = []; // "normal" | "half" | "double" for each part

function evenSplit(total, n) {
  const out = [];
  for (let j = 0; j < n; j++) out.push(Math.round((total * (j + 1)) / n) - Math.round((total * j) / n));
  return out.map((v) => Math.max(MIN_PART, v));
}
const sumBars = () => partLengths.reduce((a, b) => a + b, 0);

// Keep the lengths in step with the number of parts in the master structure.
function syncPartLengths() {
  const n = clean($("master-structure").value).length;
  if (n !== partLengths.length) {
    if (!partLengths.length) partLengths = evenSplit(Number($("bars").value) || 56, n);
    else if (n < partLengths.length) partLengths = partLengths.slice(0, n);
    else {
      const avg = Math.max(MIN_PART, Math.round(sumBars() / partLengths.length));
      while (partLengths.length < n) partLengths.push(avg);
    }
    $("bars").value = sumBars();
    updateLength();
  }
  renderPartLengths();
}

function renderPartLengths() {
  const letters = clean($("master-structure").value).split("");
  const box = $("partlens");
  box.innerHTML = "";
  partLengths.forEach((bars, i) => {
    const label = document.createElement("label");
    label.innerHTML = `<span>${i + 1}·${letters[i] || ""}</span>
      <input type="number" inputmode="numeric" min="${MIN_PART}" max="${MAX_PART}" step="1" value="${bars}" aria-label="Part ${i + 1} (${letters[i] || ""}) bars">`;
    label.querySelector("input").addEventListener("input", (e) => {
      const v = Math.round(Number(e.target.value));
      if (!(v >= MIN_PART)) return; // wait for a real number
      partLengths[i] = Math.min(MAX_PART, v);
      surpriseTotal = null;
      $("bars").value = sumBars();
      updateLength();
      renderTimeline();
    });
    // tidy the typed number when finished, without rebuilding the inputs
    label.querySelector("input").addEventListener("change", (e) => { e.target.value = partLengths[i]; });
    box.appendChild(label);
  });
  // the feel of each part: normal, half-time or double-time
  const fbox = $("partfeel");
  fbox.innerHTML = "";
  partLengths.forEach((_, i) => {
    const label = document.createElement("label");
    const cur = partFeel[i] || "normal";
    label.innerHTML = `<span>${i + 1}·${letters[i] || ""}</span>
      <select aria-label="Part ${i + 1} (${letters[i] || ""}) timing: 1× normal, ½× half-time, 2× double-time" title="1× normal, ½× half-time, 2× double-time">${[["normal", "1×"], ["half", "½×"], ["double", "2×"]]
        .map(([v, n]) => `<option value="${v}" ${cur === v ? "selected" : ""}>${n}</option>`).join("")}</select>`;
    label.querySelector("select").addEventListener("change", (e) => { partFeel[i] = e.target.value; });
    fbox.appendChild(label);
  });
  renderTimeline();
}

// A strip showing the parts side by side, widths in proportion to their bars.
const PART_COLORS = ["#E8505C", "#D9A441", "#6FAE4F", "#3FA8A0", "#6B9BEA", "#A982E6", "#E0709A"];
function drawTimeline(el, lengths, letters) {
  el.innerHTML = "";
  lengths.forEach((bars, i) => {
    const seg = document.createElement("span");
    seg.style.flexGrow = bars;
    seg.style.background = PART_COLORS[((letters[i] || "A").charCodeAt(0) - 65) % 7];
    seg.textContent = letters[i] || "";
    el.appendChild(seg);
  });
  const head = document.createElement("div"); // the playhead, moved while the song plays
  head.className = "playhead";
  el.appendChild(head);
}
function renderTimeline() {
  drawTimeline($("timeline"), partLengths, clean($("master-structure").value).split(""));
}

// ---- playhead: shows where the song is up to on the part strips ----
let songParts = null;   // the part lengths the current song was built with
let playStart = 0;      // AudioContext time when playing began
let playDuration = 0;
let rafId = 0;
function drawNowStrip() {
  const lengths = songParts.bars, letters = songParts.letters;
  drawTimeline($("nowstrip"), lengths, letters);
  $("nowstrip").hidden = false;
}
function placePlayheads(frac) {
  for (const el of [$("timeline"), $("nowstrip")]) {
    const head = el.querySelector(".playhead");
    if (!head || !songParts) continue;
    const segs = el.querySelectorAll("span");
    const total = songParts.bars.reduce((a, b) => a + b, 0);
    let pos = frac * total, x;
    if (segs.length === songParts.bars.length && segs.length) {
      let i = 0;
      while (i < segs.length - 1 && pos > songParts.bars[i]) { pos -= songParts.bars[i]; i++; }
      x = segs[i].offsetLeft + Math.min(1, pos / songParts.bars[i]) * segs[i].offsetWidth;
    } else {
      x = frac * el.clientWidth; // the strip no longer matches this song
    }
    head.style.transform = `translateX(${x}px)`;
    head.style.display = "block";
  }
}
function hidePlayheads() {
  cancelAnimationFrame(rafId);
  for (const el of [$("timeline"), $("nowstrip")]) {
    const h = el.querySelector(".playhead");
    if (h) h.style.display = "none";
  }
}
function tickPlayhead() {
  if (!source) return;
  const frac = Math.max(0, Math.min(1, (getCtx().currentTime - playStart) / playDuration));
  placePlayheads(frac);
  drawWave(frac);
  rafId = requestAnimationFrame(tickPlayhead);
}

// Random lengths: every part is 4, 8, 16 or 32 bars, picked many times over and the set that adds up
// closest to the current total is kept (the song length follows if it cannot match exactly).
const LENGTH_CHOICES = [[4, 3], [8, 5], [16, 5], [32, 1]];
function randomLengths(n, total, rng = Math.random) {
  const weightSum = LENGTH_CHOICES.reduce((a, [, w]) => a + w, 0);
  const pick = () => {
    let r = rng() * weightSum;
    for (const [len, w] of LENGTH_CHOICES) { if ((r -= w) < 0) return len; }
    return 8;
  };
  let best = null, bestDiff = Infinity;
  for (let k = 0; k < 400 && bestDiff > 0; k++) {
    const lens = Array.from({ length: n }, pick);
    const diff = Math.abs(lens.reduce((a, b) => a + b, 0) - total);
    if (diff < bestDiff) { best = lens; bestDiff = diff; }
  }
  return best;
}

let surpriseTotal = null; // the song length "Surprise me" aims for; reset whenever you change a length yourself
$("bars").addEventListener("input", () => {
  surpriseTotal = null;
  const total = Math.round(Number($("bars").value));
  if (!(total >= 1) || !partLengths.length) return;
  partLengths = evenSplit(total, partLengths.length);
  renderPartLengths();
});
$("evenLengths").addEventListener("click", () => {
  surpriseTotal = null;
  if (!partLengths.length) return;
  partLengths = evenSplit(Math.max(partLengths.length, sumBars()), partLengths.length);
  $("bars").value = sumBars();
  updateLength();
  renderPartLengths();
});
$("randomLengths").addEventListener("click", () => {
  surpriseTotal = null;
  if (!partLengths.length) return;
  partLengths = randomLengths(partLengths.length, sumBars());
  $("bars").value = sumBars();
  updateLength();
  renderPartLengths();
});

// Which kinds of transition one section may use. They write into s.transitions.
function buildTransitions(s) {
  const box = $(`tr-${s.id}`);
  for (const k of KINDS) {
    if (!fits(k, s)) continue; // some transitions do not suit some sounds
    const label = document.createElement("label");
    label.className = "check";
    label.innerHTML = `<input type="checkbox" ${s.transitions.includes(k.key) ? "checked" : ""}> ${k.label}`;
    label.querySelector("input").addEventListener("change", (e) => {
      s.transitions = s.transitions.filter((x) => x !== k.key);
      if (e.target.checked) s.transitions.push(k.key);
    });
    box.appendChild(label);
  }
  // whether this sound plays in the song's first part (intro) and last part (outro)
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "In the intro and outro (when switched on in Song settings):";
  box.appendChild(note);
  for (const [key, text] of [["inIntro", "Plays in the intro (first part)"], ["inOutro", "Plays in the outro (last part)"]]) {
    const label = document.createElement("label");
    label.className = "check";
    label.innerHTML = `<input type="checkbox" ${s[key] !== false ? "checked" : ""}> ${text}`;
    label.querySelector("input").addEventListener("change", (e) => { s[key] = e.target.checked; });
    box.appendChild(label);
  }
}

// Link or unlink a section from the master structure.
function setLinked(s, linked) {
  s.linked = linked;
  if (linked) $(`structure-${s.id}`).value = clean($("master-structure").value);
  refresh(s);
}

// ---- master structure ----
$("master-structure").value = MASTER_DEFAULT;
lettersOnly($("master-structure"), refreshAll);
$("master-rand").addEventListener("click", () => {
  $("master-structure").value = randomStructure();
  refreshAll();
});
function refreshAll() {
  const m = clean($("master-structure").value);
  $("master-form").textContent = formName(m);
  syncPartLengths();
  for (const s of SECTIONS) refresh(s);
}
for (const s of SECTIONS) refresh(s);
refreshAll();

function refresh(s) {
  const input = $(`structure-${s.id}`);
  if (s.linked) input.value = clean($("master-structure").value);
  input.disabled = s.linked;
  $(`rand-${s.id}`).disabled = s.linked;
  const linkBtn = $(`link-${s.id}`);
  linkBtn.textContent = s.linked ? "Linked to master" : "Unlinked (own structure)";
  linkBtn.setAttribute("aria-pressed", String(s.linked));
  linkBtn.classList.toggle("on", s.linked);
  const structure = structureOf(s);
  $(`form-${s.id}`).textContent = formName(structure);
  const have = files[s.id].length;
  const need = neededCount(structure) || 1;
  const el = $(`count-${s.id}`);
  el.textContent = `${have} of ${need} samples` + (have && have < need ? " (some will repeat)" : "");
  el.className = "count" + (have >= need ? " ok" : have ? " warn" : "");
  const chips = $(`chips-${s.id}`);
  chips.innerHTML = "";
  const lv = levelGains(files[s.id].map((n) => {
    const b = samples.get(`${s.id}/${n}`) || {};
    return { name: n, loudness: b.loudness, peak: b.peak };
  }));
  for (const name of files[s.id]) {
    const chip = document.createElement("span");
    chip.className = "chip";
    const found = autoBars() ? (samples.get(`${s.id}/${name}`) || {}).detected : null;
    const isOne = autoBars() && s.settings.oneShots !== false && (samples.get(`${s.id}/${name}`) || {}).oneShot;
    chip.textContent = found ? `${name} · ${found.bars} bar${found.bars === 1 ? "" : "s"}` : isOne ? `${name} · one-shot` : name;
    const sk = (samples.get(`${s.id}/${name}`) || {}).key;
    if (sk && sk.reliable) chip.textContent += ` · ${sk.name}`;
    if (isOne) chip.title = "A single hit: RAWR plays it at its own length on the beat. Untick the one-shots box in this section's Effects to treat it as a loop instead.";
    if (found) chip.title = `Detected ${found.bars} bars at about ${found.bpm} BPM (from the ${found.source})`;
    if (sk && sk.reliable) chip.title = (chip.title ? chip.title + "\n" : "") + `Key as recorded: ${sk.name}. RAWR may shift it to match the song key.`;
    const L = lv.get(name), bl = (samples.get(`${s.id}/${name}`) || {}).loudness;
    if (autoLevel() && L && Math.abs(L.db) >= 0.1) {
      chip.textContent += ` · ${L.db > 0 ? "+" : ""}${L.db.toFixed(1)} dB`;
      chip.title = (chip.title ? chip.title + "\n" : "") + `Auto-level: ${bl.toFixed(1)} LUFS, adjusted ${L.db.toFixed(1)} dB to match this section`;
    }
    chip.prepend(auditionButton(`${s.id}/${name}`, name));
    const x = document.createElement("button");
    x.textContent = "×";
    x.setAttribute("aria-label", `Remove ${name}`);
    x.addEventListener("click", () => {
      if (aud && aud.key === `${s.id}/${name}`) stopAudition();
      files[s.id] = files[s.id].filter((n) => n !== name);
      samples.delete(`${s.id}/${name}`);
      delete assign[s.id]; if (lastPlan) delete lastPlan[s.id];
      delete lk.rows[s.id]; for (const k of Object.keys(lk.cells)) if (k.startsWith(s.id + ":")) delete lk.cells[k]; for (const c of Object.values(lk.cols)) delete c[s.id];
      renderSampleTable();
      refresh(s);
    });
    chip.appendChild(x);
    chips.appendChild(chip);
  }
  $("generate").disabled = !SECTIONS.some((t) => files[t.id].length);
}

// ---- checks that stop a song being built from bad input ----
const TEMPO_MIN = 40, TEMPO_MAX = 300;
const problems = {}; // what is wrong, by where it came from ("tempo", "files")
function showProblems() {
  const msgs = Object.values(problems).filter(Boolean);
  const el = $("problem");
  el.hidden = !msgs.length;
  el.textContent = msgs.join(" ");
}
function setProblem(source, msg) { problems[source] = msg || ""; showProblems(); }
function tempoProblem() {
  const t = Number($("tempo").value);
  if (!$("tempo").value.trim() || !Number.isFinite(t) || t <= 0) return `Tempo is ${$("tempo").value.trim() || "empty"}: it must be a number between ${TEMPO_MIN} and ${TEMPO_MAX} BPM. Generate is off until it is fixed.`;
  if (t < TEMPO_MIN || t > TEMPO_MAX) return `Tempo ${t} BPM is out of range: use ${TEMPO_MIN} to ${TEMPO_MAX} BPM. Generate is off until it is fixed.`;
  return "";
}
function checkTempo() {
  const msg = tempoProblem();
  $("tempo").setAttribute("aria-invalid", String(!!msg));
  setProblem("tempo", msg);
  return !msg;
}
// Why a decoded sample cannot be used (null when it is fine).
function sampleProblem(buf) {
  if (!buf || !buf.channels || !buf.channels.length) return "it has no audio";
  const n = buf.channels[0].length;
  if (!(buf.sampleRate >= 8000 && buf.sampleRate <= 384000)) return "its sample rate is not valid";
  if (n < Math.round(buf.sampleRate * 0.01)) return "it is empty or far too short";
  let peak = 0;
  for (const c of buf.channels) {
    if (c.length !== n) return "its channels are different lengths";
    for (let i = 0; i < c.length; i++) {
      const v = c[i];
      if (!Number.isFinite(v)) return "it contains invalid audio data";
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
  }
  if (peak === 0) return "it is completely silent";
  return null;
}
// Every loaded sample, checked again just before a song is built.
function badSamples() {
  const out = [];
  for (const [key, buf] of samples) { const why = sampleProblem(buf); if (why) out.push(`${key.split("/").slice(1).join("/")} (${why})`); }
  return out;
}

async function addFiles(s, list, input) {
  if (!list.length) return;
  status("Decoding…");
  const failed = [];
  for (const f of list) {
    try {
      const d = await getCtx().decodeAudioData(await f.arrayBuffer());
      const buf = {
        sampleRate: d.sampleRate,
        channels: Array.from({ length: Math.min(2, d.numberOfChannels) }, (_, i) => d.getChannelData(i).slice()),
      };
      const why = sampleProblem(buf);
      if (why) { failed.push(`${f.name} (${why})`); continue; } // a damaged file never reaches the song
      const found = detectBars(buf, f.name); // null when it cannot tell
      buf.detectedBars = found ? found.bars : undefined;
      buf.detected = found;
      buf.oneShot = !found && isOneShot(buf, f.name);
      if (s.id !== "drums" && !buf.oneShot) { try { buf.key = detectKey(buf); } catch (_) {} }
      buf.loudness = loudness(buf);
      buf.peak = peak(buf);
      samples.set(`${s.id}/${f.name}`, buf);
      if (!files[s.id].includes(f.name)) files[s.id].push(f.name);
    } catch (err) {
      console.error(err);
      failed.push(`${f.name} (could not be decoded: it may be damaged or not a supported audio file)`);
    }
  }
  input.value = "";
  refresh(s);
  setProblem("files", failed.length ? `${failed.length === 1 ? "A file was" : failed.length + " files were"} not added to ${s.label}: ${failed.join("; ")}. Replace ${failed.length === 1 ? "it" : "them"} with a good copy.` : "");
  status(failed.length ? "Some files were rejected. See the red message." : "Samples ready. Press Generate.");
}

// ---- generate / play / download ----
// The section's effects, plus its own sample length when one is typed in.
function sectionSettings(s) {
  const own = Number($(`loopbars-${s.id}`).value);
  // leave out anything that does not suit this sound, whatever it was set to
  const st = {};
  for (const fx of [...EFFECTS, ...SWITCHES]) {
    if (!fits(fx, s) || s.settings[fx.key] === undefined) continue;
    const cap = fx.cap && fx.cap[s.id];
    st[fx.key] = cap && typeof s.settings[fx.key] === "number" ? Math.min(s.settings[fx.key], cap) : s.settings[fx.key];
  }
  for (const k of Object.keys(s.settings)) if (![...EFFECTS, ...SWITCHES].some((f) => f.key === k)) st[k] = s.settings[k];
  return own > 0 ? { ...st, loopBars: own } : st;
}

function buildConfig() {
  const tracks = SECTIONS.filter((s) => files[s.id].length).map((s) => ({
    name: s.id,
    structure: structureOf(s) || "A",
    gain: Number($(`gain-${s.id}`).value) || 0,
    pool: files[s.id].map((n) => `${s.id}/${n}`),
    settings: sectionSettings(s),
    transitions: s.transitions.filter((key) => fits(KINDS.find((k) => k.key === key) || {}, s)),
    inIntro: s.inIntro !== false,
    inOutro: s.inOutro !== false,
    assign: assign[s.id] && assign[s.id].length === (structureOf(s) || "A").length ? assign[s.id].slice() : undefined,
  }));
  for (const t of tracks) {
    const s = SECTIONS.find((x) => x.id === t.name);
    const n = String(t.structure).length;
    const lock = lockFor(s, n);
    if (!lock) continue;
    t.lock = lock;
    // a locked part keeps its sample; the others are left free (undefined) to be re-rolled
    const arr = t.assign ? t.assign.slice() : Array.from({ length: n }, () => undefined);
    lock.parts.forEach((r, j) => { if (r) arr[j] = r.sample; });
    t.assign = arr;
  }
  return {
    tempo: Number($("tempo").value),
    bars: partLengths.length ? sumBars() : Number($("bars").value),
    partBars: partLengths.slice(),
    partFeel: partFeel.slice(0, partLengths.length),
    feelRandom: $("feelRandom").checked,
    loopBars: DEFAULT_LOOP_BARS,
    autoBars: autoBars(),
    autoLevel: autoLevel(),
    introOutro: $("introOutro").checked,
    transitions: {
      enabled: $("trOn").checked,
      beats: Number($("trBeats").value),
      chance: Number($("trChance").value),
      onlyChanges: $("trOnly").checked,
    },
    swing: Number($("swing").value) / 100,
    songKey: $("songKey").value,
    seed: Number($("seed").value),
    tracks,
  };
}

// ---- locks: keep part of a song while the rest is re-rolled ----
// A lock keeps a cell's sample and the random numbers it was built with, so it sounds the same again
// under a new seed. Locks can sit on a cell, on a whole row (one sound) or a whole column (one part).
const lk = { cells: {}, rows: {}, cols: {} };
let lockInfo = null; // what the last Generate recorded for each part: { source: { parts: [{ seed, rng, sample }], end } }
const cellRecord = (s, j) => {
  const r = lockInfo && lockInfo[s.id] && lockInfo[s.id].parts[j];
  return r ? { seed: r.seed, rng: r.rng, sample: lastPlan && lastPlan[s.id] ? lastPlan[s.id][j] : r.sample } : null;
};
function lockButton(on, what, kind, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "lockbtn" + (on ? " on" : "");
  b.textContent = on ? "🔒" : "🔓";
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", `${on ? "Unlock" : "Lock"} ${what} (${kind})`);
  b.title = on ? `Locked: ${what} keeps its sound when you re-roll. Press to unlock.` : `Lock ${what}: keep it when you re-roll.`;
  b.addEventListener("click", fn);
  return b;
}
function lockOf(s, j) {
  const c = lk.cells[`${s.id}:${j}`];
  if (c) return { rec: c, by: "cell" };
  const r = lk.rows[s.id];
  if (r && r.parts[j]) return { rec: r.parts[j], by: "row" };
  const k = lk.cols[j];
  if (k && k[s.id]) return { rec: k[s.id], by: "column" };
  return null;
}
function toggleCellLock(s, j) {
  const key = `${s.id}:${j}`;
  if (lk.cells[key]) delete lk.cells[key];
  else { const r = cellRecord(s, j); if (r) lk.cells[key] = r; }
  renderSampleTable();
}
function toggleRowLock(s) {
  if (lk.rows[s.id]) { delete lk.rows[s.id]; renderSampleTable(); return; }
  const n = lastPlan[s.id].length;
  const parts = Array.from({ length: n }, (_, j) => cellRecord(s, j));
  lk.rows[s.id] = { parts, end: lockInfo && lockInfo[s.id] ? lockInfo[s.id].end : null };
  renderSampleTable();
}
function toggleColLock(j) {
  if (lk.cols[j]) { delete lk.cols[j]; renderSampleTable(); return; }
  const rec = {};
  for (const s of tableRows()) { if (j < lastPlan[s.id].length) { const r = cellRecord(s, j); if (r) rec[s.id] = r; } }
  lk.cols[j] = rec;
  renderSampleTable();
}
const anyLocks = () => Object.keys(lk.cells).length + Object.keys(lk.rows).length + Object.keys(lk.cols).length > 0;
// The locks a track passes to the song builder, and the sample each locked part must keep.
function lockFor(s, n) {
  if (!lockInfo) return null;
  // a lock only fits while the section has the same number of parts as when it was made
  if (lk.rows[s.id] && lk.rows[s.id].parts.length !== n) delete lk.rows[s.id];
  const parts = Array.from({ length: n }, (_, j) => (lockOf(s, j) || {}).rec || null);
  if (!parts.some(Boolean)) return null;
  const row = lk.rows[s.id];
  return { parts, end: row && parts.every(Boolean) ? row.end : null };
}
function clearLocks() { lk.cells = {}; lk.rows = {}; lk.cols = {}; }

// ---- sample table: which sample each source plays in each part, shown once a song has been generated ----
let lastPlan = null;   // { source: [sample or null per part] } from the last Generate
const assign = {};     // edits made in the table: { source: [sample or null per part] }
const shortName = (n) => (n ? String(n).split("/").slice(1).join("/") || n : "");
function tableRows() {
  return SECTIONS.filter((s) => lastPlan && lastPlan[s.id] && files[s.id].length);
}
function setCell(s, j, value, swapWith) {
  const cur = (assign[s.id] || lastPlan[s.id]).slice();
  if (swapWith !== undefined) { [cur[j], cur[swapWith]] = [cur[swapWith], cur[j]]; } else cur[j] = value;
  assign[s.id] = cur;
  lastPlan[s.id] = cur.slice();
  renderSampleTable();
  status("Sample table changed. Press Generate to use it.");
}
function renderSampleTable() {
  const box = $("sampleTable");
  const rows = tableRows();
  box.hidden = !rows.length;
  if (!rows.length) return;
  const cols = Math.max(...rows.map((s) => lastPlan[s.id].length));
  const letters = songParts ? songParts.letters : [];
  const bars = songParts ? songParts.bars : [];
  const tbl = document.createElement("table");
  const head = tbl.insertRow();
  const corner = document.createElement("th"); corner.textContent = "Source"; head.appendChild(corner);
  for (let j = 0; j < cols; j++) {
    const th = document.createElement("th");
    const l = letters[j] || String(j + 1);
    th.textContent = `${j + 1}${letters[j] ? " " + l : ""}${bars[j] ? " · " + bars[j] + " bars" : ""} `;
    th.appendChild(lockButton(!!lk.cols[j], `part ${j + 1}`, "column", () => toggleColLock(j)));
    th.style.borderBottom = `3px solid ${PART_COLORS[(l.charCodeAt(0) - 65) % 7]}`;
    head.appendChild(th);
  }
  for (const s of rows) {
    const plan = lastPlan[s.id];
    const tr = tbl.insertRow();
    const th = document.createElement("th"); th.textContent = s.label + " ";
    if (lk.rows[s.id] && lk.rows[s.id].parts.length !== plan.length) delete lk.rows[s.id];
    th.appendChild(lockButton(!!lk.rows[s.id], s.label, "row", () => toggleRowLock(s)));
    tr.appendChild(th);
    for (let j = 0; j < cols; j++) {
      const td = tr.insertCell();
      if (j >= plan.length) { td.className = "none"; td.textContent = "–"; continue; }
      const name = plan[j];
      const L = lockOf(s, j);
      if (L) td.classList.add("locked");
      if (name) {
        const n = document.createElement("div"); n.className = "nm"; n.textContent = shortName(name); n.title = shortName(name);
        const acts = document.createElement("div"); acts.className = "acts";
        const mk = (label, text, fn, off) => {
          const b = document.createElement("button");
          b.type = "button"; b.textContent = text; b.setAttribute("aria-label", label); b.disabled = !!off;
          b.addEventListener("click", fn); acts.appendChild(b);
        };
        acts.appendChild(auditionButton(name, shortName(name)));
        const lb = lockButton(!!L, shortName(name), "cell", () => toggleCellLock(s, j));
        if (L && L.by !== "cell") { lb.disabled = true; lb.title = `Locked by its ${L.by}. Unlock the ${L.by} to change it.`; }
        acts.appendChild(lb);
        mk(`Move ${shortName(name)} to the previous part`, "‹", () => setCell(s, j, null, j - 1), j === 0 || !!L || !!lockOf(s, j - 1));
        mk(`Move ${shortName(name)} to the next part`, "›", () => setCell(s, j, null, j + 1), j === plan.length - 1 || !!L || !!lockOf(s, j + 1));
        mk(`Remove ${shortName(name)} from this part`, "×", () => setCell(s, j, null), !!L);
        td.append(n, acts);
      } else {
        td.className = "empty";
        const sel = document.createElement("select");
        sel.setAttribute("aria-label", `Add a ${s.label} sample to part ${j + 1}`);
        const first = document.createElement("option"); first.value = ""; first.textContent = "+ add"; sel.appendChild(first);
        for (const f of files[s.id]) { const o = document.createElement("option"); o.value = `${s.id}/${f}`; o.textContent = f; sel.appendChild(o); }
        sel.disabled = !!L;
        sel.addEventListener("change", () => { if (sel.value) setCell(s, j, sel.value); });
        td.appendChild(sel);
      }
    }
  }
  $("sampleTableScroll").replaceChildren(tbl);
  $("sampleUnlock").hidden = !anyLocks();
  syncAud();
}
// show or hide the padlocks and the preview buttons in the table (hidden locks still apply)
function setTableToggle(btn, cls, label, on) {
  $("sampleTable").classList.toggle(cls, !on);
  btn.textContent = label;
  btn.classList.toggle("on", on);
  btn.setAttribute("aria-pressed", String(on));
  try { localStorage.setItem(`rawr-${cls}`, on ? "1" : "0"); } catch (_) {}
}
for (const [id, cls, label] of [["showLocks", "no-locks", "Locks"], ["showPlay", "no-preview", "Preview"]]) {
  let on = true;
  try { on = localStorage.getItem(`rawr-${cls}`) !== "0"; } catch (_) {}
  setTableToggle($(id), cls, label, on);
  $(id).addEventListener("click", () => setTableToggle($(id), cls, label, $(id).getAttribute("aria-pressed") !== "true"));
}
$("sampleUnlock").addEventListener("click", () => { clearLocks(); renderSampleTable(); status("All locks removed."); });
$("sampleReset").addEventListener("click", () => {
  for (const k of Object.keys(assign)) delete assign[k];
  { const cfg = buildConfig(); lastPlan = planSamples(cfg); for (const t of cfg.tracks) if (t.assign) t.assign.forEach((v, j) => { if (v !== undefined) lastPlan[t.name][j] = v; }); }
  renderSampleTable();
  status("Sample table reset to the random picks. Press Generate to use it.");
});

// ---- mastering: applied to the finished mix on Play / Download, so it can change without regenerating ----
const M_DEFAULT = { low: 30, bass: 0, mid: 0, treble: 0, glue: 0.25, mb: [0.2, 0.2, 0.2], width: 1, clip: 0, mono: true, target: "-11", on: true };
let masterCache = { key: "", result: null };
function masterOpts() {
  const t = $("mTarget").value;
  return {
    lowCut: Number($("mLow").value), bass: Number($("mBass").value), mid: Number($("mMid").value),
    treble: Number($("mTreble").value), sub: { on: $("mSubOn").checked, gain: Number($("mSubGain").value), freq: Number($("mSubFreq").value), q: 0.7 + 2.3 * Number($("mSubTight").value) }, glue: Number($("mGlue").value), multiband: [Number($("mMBLow").value), Number($("mMBMid").value), Number($("mMBHigh").value)], width: Number($("mWidth").value), clip: Number($("mClip").value),
    monoBass: $("mMono").checked, target: t === "" ? null : Number(t), ceiling: -1,
  };
}
// Auto-balance: the stems re-mixed with each part's levels evened out.
let balanceCache = { song: null, key: "", result: null };
function balancedSong() {
  if (!song || !$("bOn").checked || !song.stems || !song.stems.length || !songParts || !songParts.tempo) return { buffer: song, report: null };
  const amt = Number($("bAmt").value);
  if (balanceCache.song !== song || balanceCache.key !== String(amt)) {
    let peak = 0;
    for (const c of song.channels) for (let i = 0; i < c.length; i++) { const a = Math.abs(c[i]); if (a > peak) peak = a; }
    balanceCache = { song, key: String(amt), result: balance(song.stems, songParts, amt, peak || 0.9) };
  }
  return balanceCache.result;
}
// The song as it will be played and saved (balanced and mastered if those are switched on).
function finalSong() {
  if (!song) return song;
  const base = balancedSong().buffer;
  if (!$("mOn").checked) return base;
  const opts = masterOpts();
  const key = JSON.stringify(opts);
  if (masterCache.song !== base || masterCache.key !== key) {
    masterCache = { song: base, key, result: master(base, opts) };
  }
  return masterCache.result.buffer;
}
const fmtDb = (v) => (Number.isFinite(v) ? v.toFixed(1) : "–");
function updateMasterInfo() {
  $("mLowOut").textContent = Number($("mLow").value) ? `${$("mLow").value} Hz` : "off";
  for (const [id, o] of [["mBass", "mBassOut"], ["mMid", "mMidOut"], ["mTreble", "mTrebleOut"]]) {
    const v = Number($(id).value); $(o).textContent = `${v > 0 ? "+" : ""}${v} dB`;
  }
  $("mGlueOut").textContent = Number($("mGlue").value).toFixed(2);
  for (const k of ["Low", "Mid", "High"]) { const v = Number($(`mMB${k}`).value); $(`mMB${k}Out`).textContent = v ? v.toFixed(2) : "off"; }
  $("mWidthOut").textContent = Number($("mWidth").value).toFixed(2);
  { const g = Number($("mSubGain").value); $("mSubGainOut").textContent = `${g > 0 ? "+" : ""}${g.toFixed(1)} dB`; }
  $("mSubFreqOut").textContent = `${$("mSubFreq").value} Hz`;
  $("mSubTightOut").textContent = Number($("mSubTight").value).toFixed(2);
  for (const id of ["mSubGain", "mSubFreq", "mSubTight"]) $(id).disabled = !$("mSubOn").checked;
  $("mClipOut").textContent = Number($("mClip").value) ? Number($("mClip").value).toFixed(2) : "off";
  $("mCount").textContent = $("mOn").checked ? "on" : "off";
  $("bAmtOut").textContent = Number($("bAmt").value).toFixed(2);
  if (!song) {
    $("mMeters").hidden = true;
    $("mInfo").textContent = "Generate a song to see its loudness.";
    $("bInfo").textContent = "Generate a song to see what it changes.";
    return;
  }
  const bal = balancedSong();
  if (!$("bOn").checked) $("bInfo").textContent = "Auto-balance is off: the sections keep the levels they were built with.";
  else if (!bal.report) $("bInfo").textContent = "Nothing to balance.";
  else if (!bal.report.moved) $("bInfo").textContent = "Already well balanced: no section needed moving.";
  else {
    const shown = bal.report.lines.slice(0, 6).join("\n");
    const more = bal.report.lines.length > 6 ? `\n…and ${bal.report.lines.length - 6} more ${bal.report.lines.length - 6 > 1 ? "parts" : "part"}` : "";
    $("bInfo").textContent = `Moved ${bal.report.moved} section-parts (largest ${bal.report.max.toFixed(1)} dB).\n${shown}${more}`;
  }
  if (!$("mOn").checked) { $("mMeters").hidden = true; $("mInfo").textContent = "Mastering is off: you get the song as generated."; return; }
  finalSong();
  const i = masterCache.result.info;
  $("mInfo").textContent = `Loudness ${fmtDb(i.after)} LUFS (was ${fmtDb(i.before)}), true peak ${fmtDb(i.peakDb)} dBTP.`;
  drawMeters();
}

// ---- meters: spectrum before / after, and how far each stage turned the sound down ----
function drawSpectrum(cv, before, after) {
  const w = cv.clientWidth || 330, h = 150, dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const top = Math.max(...after, ...before) + 2, range = 66, bottom = 16, plotH = h - bottom;
  const y = (db) => plotH - Math.max(0, Math.min(1, (db - (top - range)) / range)) * plotH;
  g.strokeStyle = "#2a2a2a"; g.fillStyle = "#8a8a8a"; g.font = "10px 'JetBrains Mono',monospace"; g.lineWidth = 1;
  for (const f of [50, 100, 500, 1000, 5000, 10000]) {
    const x = (Math.log(f / SPEC_LOW) / Math.log(SPEC_HIGH / SPEC_LOW)) * w;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, plotH); g.stroke();
    g.fillText(f >= 1000 ? `${f / 1000}k` : String(f), Math.min(x + 2, w - 18), h - 3);
  }
  const n = after.length, bw = w / n;
  const grad = g.createLinearGradient(0, 0, 0, plotH);
  grad.addColorStop(0, "#E8505C"); grad.addColorStop(1, "#7a2a31");
  g.fillStyle = grad;
  for (let i = 0; i < n; i++) { const yy = y(after[i]); g.fillRect(i * bw + 1, yy, Math.max(1, bw - 2), plotH - yy); }
  g.strokeStyle = "#D9D9D9"; g.lineWidth = 1.5; g.beginPath();
  for (let i = 0; i < n; i++) { const x = (i + 0.5) * bw; if (i) g.lineTo(x, y(before[i])); else g.moveTo(x, y(before[i])); }
  g.stroke();
}
function drawMeters() {
  const res = masterCache.result;
  if (!res || !song) { $("mMeters").hidden = true; return; }
  $("mMeters").hidden = false;
  if (!res.spec) res.spec = { after: spectrum(res.buffer), before: spectrum(originalSong()) };
  drawSpectrum($("mSpec"), res.spec.before, res.spec.after);
  const rows = [["Low band", "low"], ["Mid band", "mid"], ["High band", "high"], ["Glue", "glue"], ["Limiter", "limiter"]];
  const box = $("mGR");
  box.innerHTML = "";
  for (const [label, key] of rows) {
    const m = res.info.meters && res.info.meters[key];
    const row = document.createElement("div");
    row.className = "gr-row";
    const pct = m ? Math.min(100, (m.max / 12) * 100) : 0, avg = m ? Math.min(100, (m.avg / 12) * 100) : 0;
    row.innerHTML = `<span class="gl">${label}</span><span class="gb"><i style="width:${pct}%"></i><b style="width:${avg}%"></b></span><span class="gv">${m ? `${m.avg.toFixed(1)} / ${m.max.toFixed(1)}` : "off"}</span>`;
    box.appendChild(row);
  }
}
window.addEventListener("resize", () => { if (song && !$("mMeters").hidden) drawMeters(); });
let masterTimer = null;
for (const id of ["bOn", "bAmt", "mOn", "mLow", "mBass", "mMid", "mTreble", "mSubOn", "mSubGain", "mSubFreq", "mSubTight", "mGlue", "mMBLow", "mMBMid", "mMBHigh", "mWidth", "mClip", "mMono", "mTarget"]) {
  const el = $(id);
  el.addEventListener("input", () => {
    $("mCount").textContent = $("mOn").checked ? "on" : "off";
    clearTimeout(masterTimer);
    masterTimer = setTimeout(updateMasterInfo, 250);
  });
}
$("mReset").addEventListener("click", () => {
  $("mLow").value = M_DEFAULT.low; $("mBass").value = 0; $("mMid").value = 0; $("mTreble").value = 0;
  $("mSubOn").checked = false; $("mSubGain").value = 2; $("mSubFreq").value = 50; $("mSubTight").value = 0.5; $("mGlue").value = M_DEFAULT.glue; $("mMBLow").value = M_DEFAULT.mb[0]; $("mMBMid").value = M_DEFAULT.mb[1]; $("mMBHigh").value = M_DEFAULT.mb[2]; $("mWidth").value = 1; $("mClip").value = 0; $("mMono").checked = true;
  $("mTarget").value = M_DEFAULT.target; $("mOn").checked = true;
  $("bOn").checked = true; $("bAmt").value = 0.7;
  updateMasterInfo();
});
updateMasterInfo();

// ---- one-tap styles: every section's EQ preset plus the mastering controls ----
for (const st of STYLES) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ghost";
  btn.textContent = st.label;
  btn.addEventListener("click", () => {
    for (const s of SECTIONS) {
      const id = st.eq[s.id];
      if (!id) continue;
      s.settings.eq = id;
      const sel = document.querySelector(`#fx-${s.id} label.eq select`);
      if (sel) sel.value = id;
    }
    for (const s of SECTIONS) {
      const v = st.pump && st.pump[s.id];
      if (v === undefined) continue;
      s.settings.sidechain = v; s.settings.pumpRelease = st.pump.release;
      const r = document.querySelector(`#fx-${s.id} label[data-fx="sidechain"] input`);
      if (r) { r.value = v; r.dispatchEvent(new Event("input")); }
      const sel = document.querySelector(`#fx-${s.id} label[data-fx="pumpRelease"] select`);
      if (sel) sel.value = st.pump.release;
    }
    const m = st.m;
    $("mLow").value = m.low; $("mBass").value = m.bass; $("mMid").value = m.mid; $("mTreble").value = m.treble;
    { const sb = m.sub || { on: false, gain: 2, freq: 50, tight: 0.5 }; $("mSubOn").checked = sb.on; $("mSubGain").value = sb.gain; $("mSubFreq").value = sb.freq; $("mSubTight").value = sb.tight; }
    $("mGlue").value = m.glue; { const mb = m.mb || [0, 0, 0]; $("mMBLow").value = mb[0]; $("mMBMid").value = mb[1]; $("mMBHigh").value = mb[2]; } $("mWidth").value = m.width; $("mClip").value = m.clip || 0; $("mMono").checked = m.mono;
    curBuf = curBufA = null;
    $("mTarget").value = m.target; $("mOn").checked = true;
    $("styleNote").textContent = `${st.label} applied: EQ presets, pump and mastering set.`;
    updateMasterInfo();
  });
  $("styleRow").appendChild(btn);
}

// ---- audition: play one loaded sample on its own, as recorded ----
let aud = null; // { key, src }
function syncAud() {
  for (const b of document.querySelectorAll("button[data-aud]")) {
    const on = !!aud && aud.key === b.dataset.aud;
    b.textContent = on ? "■" : "▶";
    b.classList.toggle("playing", on);
    b.setAttribute("aria-pressed", String(on));
  }
}
function stopAudition() {
  if (aud) { const a = aud; aud = null; a.src.onended = null; try { a.src.stop(); } catch (_) {} }
  syncAud();
}
function auditionSample(key) {
  const wasThis = aud && aud.key === key;
  stopAudition();
  if (wasThis) return;
  const b = samples.get(key);
  if (!b) return;
  if (source) stop(); // the song and a sample never play together
  const c = getCtx();
  if (c.state === "suspended") c.resume();
  const ab = c.createBuffer(b.channels.length, b.channels[0].length, b.sampleRate);
  b.channels.forEach((ch, i) => ab.copyToChannel(ch, i));
  const src = c.createBufferSource();
  src.buffer = ab;
  // a short fade at both ends so starting and stopping never clicks
  const g = c.createGain(), t = c.currentTime, fade = Math.min(0.01, ab.duration / 4);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(1, t + fade);
  g.gain.setValueAtTime(1, t + Math.max(fade, ab.duration - fade));
  g.gain.linearRampToValueAtTime(0, t + ab.duration);
  src.connect(g); g.connect(c.destination);
  src.onended = () => { if (aud && aud.src === src) { aud = null; syncAud(); } };
  aud = { key, src };
  src.start();
  syncAud();
}
function auditionButton(key, name) {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.aud = key;
  b.textContent = "▶";
  b.className = "aud";
  b.setAttribute("aria-label", `Play ${name}`);
  b.title = "Play this sample on its own, as recorded";
  b.addEventListener("click", () => auditionSample(key));
  return b;
}

function stop() {
  if (source) { try { source.stop(); } catch (_) {} source = null; }
  $("play").textContent = "Play";
  setPlayIcon(false);
  hidePlayheads();
  drawWave(0);
}

// ---- progress bar for generating a song ----
let progressHide = 0;
function setProgress(frac) {
  clearTimeout(progressHide);
  const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
  $("progress").hidden = false;
  $("progressBar").style.width = `${pct}%`;
  $("progressText").textContent = `${pct}%`;
  $("progress").setAttribute("aria-valuenow", String(pct));
}
function endProgress(ok) {
  if (ok) setProgress(1);
  progressHide = setTimeout(() => { $("progress").hidden = true; }, ok ? 1500 : 0);
}

// "Surprise me": the seed picks the structure and the part lengths (4, 8, 16 or 32 bars each, adding up to
// the song length), the same way every time for the same seed. It runs when Generate is pressed.
function applySurprise(seed) {
  if (surpriseTotal == null) surpriseTotal = sumBars() || Math.round(Number($("bars").value)) || 56;
  // keep drawing from the seed until the structure has at least three different parts
  const sr = makeRng(seed * 8191 + 5);
  let st = randomStructure(sr);
  for (let k = 0; k < 20 && new Set(st).size < 3; k++) st = randomStructure(sr);
  $("master-structure").value = st;
  refreshAll();
  const n = clean($("master-structure").value).length;
  partLengths = randomLengths(n, surpriseTotal, makeRng(seed * 6007 + 3));
  $("bars").value = sumBars();
  updateLength();
  renderPartLengths();
}

$("tempo").addEventListener("input", checkTempo);
$("generate").addEventListener("click", () => {
  if ($("generate").dataset.busy) return; // already building a song
  if (!checkTempo()) { $("tempo").scrollIntoView({ block: "center" }); $("tempo").focus(); status("Generate stopped: fix the tempo."); return; }
  const bad = badSamples();
  if (bad.length) {
    setProblem("files", `Generate stopped: a loaded file is damaged: ${bad.join("; ")}. Remove it and load a good copy.`);
    status("Generate stopped: a loaded file is damaged.");
    return;
  }
  setProblem("files", "");
  $("generate").dataset.busy = "1";
  $("generate").disabled = true;
  stop();
  status("Generating…");
  setProgress(0);
  setTimeout(async () => {
    let ok = false;
    try {
      const t0 = performance.now();
      if ($("feelRandom").checked) applySurprise(Number($("seed").value));
      const cfg = buildConfig();
      lastPlan = planSamples(cfg);
      for (const t of cfg.tracks) if (t.assign) t.assign.forEach((v, j) => { if (v !== undefined) lastPlan[t.name][j] = v; });
      lockInfo = null;
      song = await generateSong(cfg, samples, (msg, frac) => { status(msg); if (frac !== undefined) setProgress(frac); });
      lockInfo = song.lockInfo || null;
      songParts = {
        bars: partLengths.length ? partLengths.slice() : [cfg.bars],
        letters: partLengths.length ? clean($("master-structure").value).split("") : ["A"],
        tempo: cfg.tempo,
        gains: Object.fromEntries(cfg.tracks.map((t) => [t.name, t.gain || 0])),
      };
      { // which parts "Surprise me" changed for this seed
        const fi = song.feelInfo, fn = $("feelNote");
        if (!$("feelRandom").checked) fn.textContent = "";
        else {
          const names = { half: "½× (half-time)", double: "2× (double-time)" };
          const ch = (fi || []).map((f, j) => (f !== "normal" && !partFeel[j] ? `part ${j + 1} ${names[f]}` : null)).filter(Boolean);
          fn.textContent = ch.length ? `Surprise for seed ${cfg.seed}: structure ${clean($("master-structure").value)}, parts of ${partLengths.join(", ")} bars, timing ${ch.length ? ch.join(", ") : "all normal"}. A new seed picks something different.` : "Surprise: nothing free to change.";
        }
      }
      { // which key was used and how far each section moved
        const ki = song.keyInfo, note = $("keyNote");
        if (ki && ki.key) {
          const moved = Object.entries(ki.shifts).map(([n, a]) => {
            const used = a.filter((v) => v);
            return used.length ? `${n} ${used.map((v) => (v > 0 ? "+" : "") + v).join("/")}` : null;
          }).filter(Boolean);
          note.textContent = `Song key used: ${ki.key.name}. ` + (moved.length ? `Moved: ${moved.join(", ")} semitones.` : "Nothing needed moving.");
        } else note.textContent = cfg.songKey === "off" ? "Key matching is off: every sample keeps its own key." : "No clear key found in your samples, so nothing was shifted.";
      }
      drawNowStrip();
      curBuf = curBufA = null;
      showPlayer(cfg);
      renderSampleTable();
      $("play").disabled = false;
      $("download").disabled = false;
      showStems();
      const secs = song.channels[0].length / song.sampleRate;
      status(`Done: ${secs.toFixed(1)}s song in ${((performance.now() - t0) / 1000).toFixed(1)}s.`);
      updateMasterInfo();
      ok = true;
    } catch (err) {
      console.error(err);
      status(err && err.message ? err.message : "Something went wrong generating the song.");
    } finally {
      endProgress(ok);
      delete $("generate").dataset.busy;
      $("generate").disabled = false;
    }
  }, 30);
});

let curBuf = null, curBufA = null, abOriginal = false;
// The mix before mastering, turned up or down to the mastered mix's loudness (but never into clipping),
// so switching between the two compares the sound and not the volume.
function originalSong() {
  const base = balancedSong().buffer;
  if (!$("mOn").checked) return base;
  finalSong();
  const info = masterCache.result.info;
  let g = Number.isFinite(info.after - info.before) ? Math.pow(10, (info.after - info.before) / 20) : 1;
  let pk = 0;
  for (const c of base.channels) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]); if (v > pk) pk = v; }
  if (pk * g > 0.98) g = 0.98 / pk;
  return { sampleRate: base.sampleRate, channels: base.channels.map((c) => { const y = new Float32Array(c.length); for (let i = 0; i < y.length; i++) y[i] = c[i] * g; return y; }) };
}
function toBuffer(c, fin) {
  const b = c.createBuffer(fin.channels.length, fin.channels[0].length, fin.sampleRate);
  fin.channels.forEach((d, i) => b.copyToChannel(d, i));
  return b;
}
function startAt(frac) {
  if (!song) return;
  stopAudition();
  const c = getCtx();
  const useOrig = abOriginal && $("mOn").checked;
  if (useOrig) { if (!curBufA) curBufA = toBuffer(c, originalSong()); }
  else if (!curBuf) curBuf = toBuffer(c, finalSong());
  if (source) { const old = source; source = null; old.onended = null; try { old.stop(); } catch (_) {} }
  const buf = useOrig ? curBufA : curBuf;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(c.destination);
  src.onended = () => { if (source !== src) return; source = null; $("play").textContent = "Play"; setPlayIcon(false); hidePlayheads(); drawWave(0); };
  source = src;
  const off = Math.max(0, Math.min(0.999, frac)) * buf.duration;
  src.start(0, off);
  playStart = c.currentTime - off;
  playDuration = buf.duration;
  cancelAnimationFrame(rafId);
  tickPlayhead();
  $("play").textContent = "Stop";
  setPlayIcon(true);
}
function togglePlay() {
  if (!song) return;
  if (source) { stop(); return; }
  startAt(0);
}
$("play").addEventListener("click", togglePlay);
$("pPlay").addEventListener("click", togglePlay);

// ---- player card: waveform with a moving playhead, part strip, previous / next part ----
const WAVE_H = 150;
let peaks = [];
function buildPeaks(n) {
  const ch = song.channels, len = ch[0].length, step = Math.floor(len / n) || 1;
  const out = [];
  let top = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let j = i * step; j < Math.min(len, (i + 1) * step); j += 8) {
      for (const c of ch) { const v = Math.abs(c[j]); if (v > m) m = v; }
    }
    out.push(m); if (m > top) top = m;
  }
  return out.map((m) => (top ? m / top : 0));
}
function partStarts() { // fractions of the song where each part begins
  const total = songParts.bars.reduce((x, y) => x + y, 0);
  let acc = 0;
  return songParts.bars.map((b) => { const s = acc / total; acc += b; return s; });
}
function currentPart(frac) {
  const st = partStarts();
  let i = 0;
  while (i < st.length - 1 && frac >= st[i + 1]) i++;
  return i;
}
const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function drawWave(frac) {
  const cv = $("wave");
  if (!songParts || $("player").hidden) return;
  const w = cv.clientWidth || 330, dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(WAVE_H * dpr); peaks = []; }
  const n = Math.floor(w / 5);
  if (peaks.length !== n) peaks = buildPeaks(n);
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, WAVE_H);
  const x0 = (w - n * 5 + 2) / 2;
  for (let i = 0; i < n; i++) {
    const h = Math.max(6, 14 + peaks[i] * (WAVE_H - 40));
    g.fillStyle = (i + 0.5) / n <= frac ? "#E8505C" : "#4a4a4a";
    g.beginPath(); g.roundRect(x0 + i * 5, (WAVE_H - h) / 2, 3, h, 1.5); g.fill();
  }
  if (frac > 0) {
    const x = x0 + frac * (n * 5 - 2);
    g.fillStyle = "#F2F2F2"; g.fillRect(x - 1, 2, 2, WAVE_H - 4);
    g.beginPath(); g.arc(x, 6, 5, 0, 7); g.fill();
  }
  const dur = song.channels[0].length / song.sampleRate;
  const pi = currentPart(frac);
  $("pNow").textContent = fmtT(frac * dur);
  $("pPart").textContent = `Part ${pi + 1} of ${songParts.bars.length}`;
  [...$("pParts").children].forEach((d, i) => { d.style.opacity = !source && frac === 0 ? 0.7 : i <= pi ? 1 : 0.35; });
}
function setPlayIcon(playing) {
  $("pIcon").innerHTML = playing ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4.5v15l13-7.5z"/>';
  $("pPlay").setAttribute("aria-label", playing ? "Stop" : "Play");
}
function showPlayer(cfg) {
  const dur = song.channels[0].length / song.sampleRate;
  $("player").hidden = false;
  setTimeout(() => $("player").scrollIntoView({ behavior: "smooth", block: "center" }), 150);
  $("pTitle").textContent = $("songname").value.trim() || "Untitled";
  $("pMeta").textContent = `${cfg.tempo} BPM · ${cfg.bars} bars · seed ${$("seed").value}`;
  $("pTotal").textContent = fmtT(dur);
  $("pCount").textContent = String(songParts.bars.length);
  const box = $("pParts");
  box.innerHTML = "";
  songParts.bars.forEach((b, i) => {
    const d = document.createElement("div");
    d.style.flexGrow = b;
    d.style.background = PART_COLORS[((songParts.letters[i] || "A").charCodeAt(0) - 65) % 7];
    box.appendChild(d);
  });
  peaks = [];
  curBuf = curBufA = null;
  setPlayIcon(false);
  drawWave(0);
  try {
    finalSong();
    const i = masterCache.result && masterCache.result.info;
    $("pLufs").textContent = i ? fmtDb(i.after) : "-";
    $("pPeak").textContent = i ? fmtDb(i.peakDb) : "-";
  } catch (_) {}
}
function jump(delta) {
  if (!song || !songParts) return;
  const st = partStarts();
  const fr = source ? Math.max(0, Math.min(1, (getCtx().currentTime - playStart) / playDuration)) : 0;
  const cur = currentPart(fr);
  let target = cur + delta;
  if (delta < 0 && source && fr - st[cur] > 0.01) target = cur; // restart this part first
  target = Math.max(0, Math.min(st.length - 1, target));
  startAt(st[target]);
}
$("pPrev").addEventListener("click", () => jump(-1));
$("pNext").addEventListener("click", () => jump(1));
$("wave").addEventListener("click", (e) => {
  if (!song) return;
  const r = e.currentTarget.getBoundingClientRect();
  startAt((e.clientX - r.left) / r.width);
});
window.addEventListener("resize", () => { peaks = []; if (song && songParts) drawWave(source ? Math.max(0, Math.min(1, (getCtx().currentTime - playStart) / playDuration)) : 0); });
// when mastering changes, the next play uses the new sound
for (const id of ["bOn", "bAmt", "mOn", "mLow", "mBass", "mMid", "mTreble", "mSubOn", "mSubGain", "mSubFreq", "mSubTight", "mGlue", "mMBLow", "mMBMid", "mMBHigh", "mWidth", "mClip", "mMono", "mTarget"]) $(id).addEventListener("input", () => { curBuf = curBufA = null; });
$("mReset").addEventListener("click", () => { curBuf = curBufA = null; });
function setAB(orig) {
  abOriginal = orig;
  $("abMaster").classList.toggle("on", !orig); $("abOrig").classList.toggle("on", orig);
  $("abMaster").setAttribute("aria-pressed", String(!orig)); $("abOrig").setAttribute("aria-pressed", String(orig));
  if (source && song) startAt(Math.max(0, Math.min(1, (getCtx().currentTime - playStart) / playDuration))); // keep the place
}
$("abMaster").addEventListener("click", () => setAB(false));
$("abOrig").addEventListener("click", () => setAB(true));
$("mOn").addEventListener("input", () => { const off = !$("mOn").checked; $("abRow").hidden = off; $("abNote").hidden = off; if (off && abOriginal) setAB(false); });

// In the Android app the web view cannot save blobs, so write the file to the app's cache in
// pieces and open the phone's share sheet, where it can be saved to Files, Drive and so on.
function nativePlugins() {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform()) return null;
  const P = cap.Plugins || {};
  return P.Filesystem && P.Share ? P : null;
}
async function saveNative(P, blob, name) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const CHUNK = 3 * 256 * 1024; // a multiple of 3 bytes, so the base64 pieces join cleanly
  let uri = null;
  for (let off = 0; off < bytes.length; off += CHUNK) {
    const part = bytes.subarray(off, off + CHUNK);
    let bin = "";
    for (let i = 0; i < part.length; i += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
    const data = btoa(bin);
    if (uri === null) uri = (await P.Filesystem.writeFile({ path: name, data, directory: "CACHE" })).uri;
    else await P.Filesystem.appendFile({ path: name, data, directory: "CACHE" });
  }
  await P.Share.share({ title: name, files: [uri], dialogTitle: "Save or share" });
}
function saveBlob(blob, name) {
  const P = nativePlugins();
  if (P) {
    saveNative(P, blob, name).catch((e) => {
      if (e && /cancel/i.test(String(e.message || e))) return; // the person closed the share sheet
      status(`Could not save ${name}: ${e && e.message ? e.message : e}`);
    });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// Downloads are named after the song, e.g. "silver-wyrm-full.wav".
const fileBase = () => slug($("songname").value, `rawr-seed${$("seed").value}`);
const label = (id) => (SECTIONS.find((s) => s.id === id) || { label: id }).label;

$("download").addEventListener("click", () => {
  if (!song) return;
  saveBlob(new Blob([encodeWav(finalSong())], { type: "audio/wav" }), `${fileBase()}-full.wav`);
});

// One button for each stem, plus a zip of them all.
function showStems() {
  const box = $("stem-buttons");
  box.innerHTML = "";
  for (const stem of song.stems) {
    const b = document.createElement("button");
    b.className = "ghost";
    b.textContent = `Download ${label(stem.name).toLowerCase()}`;
    b.addEventListener("click", () => {
      saveBlob(new Blob([encodeWav(stem.buffer)], { type: "audio/wav" }), `${fileBase()}-${stem.name}.wav`);
    });
    box.appendChild(b);
  }
  $("stems").hidden = false;
}

$("download-zip").addEventListener("click", () => {
  if (!song) return;
  const base = fileBase();
  const zip = makeZip([
    { name: `${base}-full.wav`, data: new Uint8Array(encodeWav(finalSong())) },
    ...song.stems.map((s) => ({ name: `${base}-${s.name}.wav`, data: new Uint8Array(encodeWav(s.buffer)) })),
  ]);
  saveBlob(new Blob([zip], { type: "application/zip" }), `${base}-stems.zip`);
});

// Estimated length: each bar is 4 beats, so seconds = bars * 4 * 60 / BPM.
function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}
function updateLength() {
  const bpm = Number($("tempo").value);
  const bars = Number($("bars").value);
  const el = $("length");
  if (!(bpm > 0) || !(bars > 0)) { el.textContent = ""; return; }
  el.textContent = `Estimated song length: ${formatTime((bars * 4 * 60) / bpm)} (${bars} bars at ${bpm} BPM)`;
}
$("tempo").addEventListener("input", updateLength);
$("bars").addEventListener("input", updateLength);
updateLength();

// Each section can set its own sample length; blank means detect it (or use the default).
const DEFAULT_LOOP_BARS = 2; // used when nothing is typed and the bars cannot be detected
function updateLoopPlaceholders() {
  const d = DEFAULT_LOOP_BARS;
  for (const s of SECTIONS) {
    $(`loopbars-${s.id}`).placeholder = autoBars() ? `auto-detected (else ${d})` : `${d} (not detected)`;
  }
}
$("autoLevel").addEventListener("change", () => { for (const s of SECTIONS) refresh(s); });
$("autoBars").addEventListener("change", () => {
  updateLoopPlaceholders();
  for (const s of SECTIONS) refresh(s);
});
updateLoopPlaceholders();

$("collapseAll").addEventListener("click", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = false; }));
$("expandAll").addEventListener("click", () => document.querySelectorAll("details.sec").forEach((d) => { d.open = true; }));

// ---- grooves: a tempo and a drum swing to suit each style ----
const GROOVES = [
  { label: "Jungle", tempo: 165, swing: 30 },
  { label: "Breakcore", tempo: 180, swing: 0 },
  { label: "Drum & Bass", tempo: 174, swing: 15 },
  { label: "Two-Step", tempo: 135, swing: 40 },
];
$("swing").addEventListener("input", () => { $("swingOut").textContent = `${$("swing").value}%`; });
for (const g of GROOVES) {
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "ghost"; btn.textContent = g.label;
  btn.addEventListener("click", () => {
    $("tempo").value = g.tempo; $("tempo").dispatchEvent(new Event("input"));
    $("swing").value = g.swing; $("swing").dispatchEvent(new Event("input"));
    $("grooveNote").textContent = `${g.label} groove: ${g.tempo} BPM, swing ${g.swing}%. Change either one to fine-tune it.`;
  });
  $("grooveRow").appendChild(btn);
}

$("trChance").addEventListener("input", () => { $("trChanceOut").textContent = `${Math.round(Number($("trChance").value) * 100)}%`; });

$("songname").value = randomSongName();
$("randomName").addEventListener("click", () => { $("songname").value = randomSongName(); });

$("randomSeed").addEventListener("click", () => {
  $("seed").value = Math.floor(Math.random() * 1e6);
});
