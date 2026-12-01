// Seven-part song structures for RAWR's "randomise" buttons.
//
// Each letter is a different part (and so a different sample from a section's
// pool); repeated letters reuse the same part, as in schollz/raw's structure
// strings. Weights make the well-known forms come up most often.
//
// Where the forms come from (see the README for links):
//  - verse/chorus/bridge pop forms: Ableton "Common Forms", MasterClass,
//    Music Gateway, Musical-U, Wikipedia "Song structure"
//  - AABA 32-bar, rondo, arch, strophic, through-composed: Wikipedia
//    "Musical form" and "Through-composed music", TrueFire, Lumen Learning
//  - hook/verse hip-hop form: Backstage
//  - club and EDM forms: Unison, Mixed In Key, MusicRadar

export const STRUCTURES = [
  // --- very common (pop and rock) ---
  { pattern: "ABABCBB", weight: 10, name: "Verse, chorus, verse, chorus, bridge, chorus, extra chorus" },
  { pattern: "ABCBCDC", weight: 9,  name: "Intro, verse, chorus, verse, chorus, bridge, chorus" },
  { pattern: "ABCDBCD", weight: 8,  name: "Intro, verse, pre-chorus, chorus, verse, pre-chorus, chorus" },
  { pattern: "ABABABB", weight: 6,  name: "Three verse and chorus pairs, with a repeated last chorus" },
  { pattern: "AABAABA", weight: 5,  name: "32-bar AABA form, doubled" },
  { pattern: "ABACADA", weight: 4,  name: "Hip-hop hook and verses (hook between each verse)" },
  // --- electronic and club ---
  { pattern: "ABACABC", weight: 5,  name: "Extended club mix" },
  { pattern: "ABABCBC", weight: 4,  name: "Breakdown focus" },
  { pattern: "ABCBCBC", weight: 4,  name: "Intro, then breakdown and drop three times" },
  // --- classical and less common ---
  { pattern: "ABACABA", weight: 3,  name: "Rondo (a theme keeps returning)" },
  { pattern: "ABCDCBA", weight: 2,  name: "Arch form (builds up, then mirrors back)" },
  { pattern: "ABCDEFG", weight: 2,  name: "Through-composed (no part repeats)" },
  { pattern: "AAAAAAA", weight: 1,  name: "Strophic (the same music every time)" },
];

// Chance that "randomise" makes up a brand new structure instead of picking one
// of the known forms.
const FREE_CHANCE = 0.15;

export function describe(pattern) {
  const p = String(pattern || "").toUpperCase();
  const hit = STRUCTURES.find((s) => s.pattern === p);
  return hit ? hit.name : "";
}

function weightedPick(rng) {
  const total = STRUCTURES.reduce((n, s) => n + s.weight, 0);
  let r = rng() * total;
  for (const s of STRUCTURES) {
    r -= s.weight;
    if (r < 0) return s.pattern;
  }
  return STRUCTURES[0].pattern;
}

// A made-up structure: each part either repeats an earlier one or is new.
export function randomFree(rng = Math.random, length = 7) {
  const out = ["A"];
  let next = 1;
  while (out.length < length) {
    if (rng() < 0.5) out.push(out[Math.floor(rng() * out.length)]);
    else out.push(String.fromCharCode(65 + next++));
  }
  return out.join("");
}

// Mostly a known form (picked by weight), sometimes a free-form one.
export function randomStructure(rng = Math.random) {
  return rng() < FREE_CHANCE ? randomFree(rng) : weightedPick(rng);
}
