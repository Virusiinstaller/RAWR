import { generate } from "./song.js";
import { encodeWav } from "./dsp.js";

const $ = (id) => document.getElementById(id);
let ctx = null;
let loop = null;      // decoded input: { sampleRate, channels }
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

$("file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    status("Decoding…");
    const ab = await f.arrayBuffer();
    const decoded = await getCtx().decodeAudioData(ab);
    loop = {
      sampleRate: decoded.sampleRate,
      channels: Array.from({ length: Math.min(2, decoded.numberOfChannels) }, (_, i) => decoded.getChannelData(i).slice()),
    };
    $("fileLabel").textContent = `${f.name} (${decoded.duration.toFixed(2)}s)`;
    $("drop").classList.add("has-file");
    $("generate").disabled = false;
    status("Loop ready. Press Generate.");
  } catch (err) {
    console.error(err);
    status("Could not read that file. Try a wav or mp3.");
  }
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
  if (!loop) return;
  stop();
  status("Generating…");
  // let the status text paint before the heavy work
  setTimeout(() => {
    try {
      const t0 = performance.now();
      song = generate(loop, readOptions());
      $("play").disabled = false;
      $("download").disabled = false;
      const secs = song.channels[0].length / song.sampleRate;
      status(`Done: ${secs.toFixed(1)}s song in ${Math.round(performance.now() - t0)} ms.`);
    } catch (err) {
      console.error(err);
      status("Something went wrong generating the song.");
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
