import { generateSong } from "./song.js";
import { encodeWav } from "./dsp.js";

const $ = (id) => document.getElementById(id);
let ctx = null;
const samples = new Map(); // file name -> { sampleRate, channels }
let song = null;      // generated song, same shape
let source = null;    // currently playing node

function status(msg) { $("status").textContent = msg; }

function getCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}

// Show slider values next to their labels.
for (const [id, out] of [["probStutter", "vStutter"], ["probReverse", "vReverse"], ["probPitch", "vPitch"]]) {
  $(id).addEventListener("input", () => { $(out).textContent = Number($(id).value).toFixed(2); });
}

function starterConfig() {
  const tracks = [...samples.keys()].map((name) => ({
    name: name.replace(/\.[^.]+$/, ""),
    structure: "A",
    gain: 0,
    filterSweep: $("filterSweep").checked,
    parts: [{ name: "A", sample: name }],
  }));
  return JSON.stringify({ tracks }, null, 2);
}

$("file").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  if (!files.length) return;
  status("Decoding…");
  samples.clear();
  const failed = [];
  for (const f of files) {
    try {
      const decoded = await getCtx().decodeAudioData(await f.arrayBuffer());
      samples.set(f.name, {
        sampleRate: decoded.sampleRate,
        channels: Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, i) => decoded.getChannelData(i).slice()),
      });
    } catch (err) {
      console.error(err);
      failed.push(f.name);
    }
  }
  if (!samples.size) { status("Could not read those files. Try wav or mp3."); return; }
  $("fileLabel").textContent = `${samples.size} loop${samples.size > 1 ? "s" : ""} loaded: ${[...samples.keys()].join(", ")}`;
  $("drop").classList.add("has-file");
  $("config").value = starterConfig();
  $("generate").disabled = false;
  status(failed.length ? `Loaded. Skipped: ${failed.join(", ")}` : "Loops ready. Press Generate.");
});

$("resetConfig").addEventListener("click", () => {
  if (samples.size) $("config").value = starterConfig();
});

function readOptions() {
  return {
    tempo: Number($("tempo").value),
    bars: Number($("bars").value),
    loopBars: Number($("loopBars").value),
    seed: Number($("seed").value),
    probStutter: Number($("probStutter").value),
    probReverse: Number($("probReverse").value),
    probPitch: Number($("probPitch").value),
    filterSweep: $("filterSweep").checked,
  };
}

function stop() {
  if (source) { try { source.stop(); } catch (_) {} source = null; }
  $("play").textContent = "Play";
}

$("generate").addEventListener("click", () => {
  if (!samples.size) return;
  stop();
  status("Generating…");
  // let the status text paint before the heavy work
  setTimeout(() => {
    try {
      const t0 = performance.now();
      let tracks;
      try { tracks = JSON.parse($("config").value).tracks; }
      catch (_) { status("The tracks JSON is not valid. Check commas and quotes."); return; }
      song = generateSong({ ...readOptions(), tracks }, samples);
      $("play").disabled = false;
      $("download").disabled = false;
      const secs = song.channels[0].length / song.sampleRate;
      status(`Done: ${secs.toFixed(1)}s song in ${Math.round(performance.now() - t0)} ms.`);
    } catch (err) {
      console.error(err);
      status(err && err.message ? err.message : "Something went wrong generating the song.");
    }
  }, 20);
});

$("play").addEventListener("click", () => {
  if (!song) return;
  if (source) { stop(); return; }
  const c = getCtx();
  const buf = c.createBuffer(song.channels.length, song.channels[0].length, song.sampleRate);
  song.channels.forEach((d, i) => buf.copyToChannel(d, i));
  source = c.createBufferSource();
  source.buffer = buf;
  source.connect(c.destination);
  source.onended = () => { source = null; $("play").textContent = "Play"; };
  source.start();
  $("play").textContent = "Stop";
});

$("download").addEventListener("click", () => {
  if (!song) return;
  const blob = new Blob([encodeWav(song)], { type: "audio/wav" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rawr-seed${$("seed").value}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$("randomSeed").addEventListener("click", () => {
  $("seed").value = Math.floor(Math.random() * 1e6);
});
