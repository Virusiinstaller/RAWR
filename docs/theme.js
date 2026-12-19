// live summary tiles for the header (display only)
(function () {
  const $ = (id) => document.getElementById(id);
  function sync() {
    const bpm = +$("tempo").value || 0, bars = +$("bars").value || 0;
    $("stBpm").textContent = bpm || "-";
    $("stBars").textContent = bars || "-";
    $("stSeed").textContent = $("seed").value || "0";
    const secs = bpm ? Math.round((bars * 4 * 60) / bpm) : 0;
    $("stLen").textContent = Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
    $("stTitle").textContent = $("songname").value.trim() || "Untitled";
  }
  document.addEventListener("input", sync);
  document.addEventListener("change", sync);
  setInterval(sync, 700);
  sync();
})();
