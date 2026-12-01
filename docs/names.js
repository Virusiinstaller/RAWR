// RAWR web: random song names with a science fiction and fantasy flavour.
// All the words and made-up places here are generic or invented for RAWR.

const SCIFI_ADJ = [
  "Quantum", "Stellar", "Orbital", "Cosmic", "Binary", "Neon", "Cryogenic", "Synthetic",
  "Galactic", "Lunar", "Solar", "Hollow", "Void", "Photon", "Plasma", "Chrome",
  "Digital", "Infinite", "Sub-Zero", "Atomic", "Dormant", "Hyperlight", "Nebular", "Silent",
];
const SCIFI_NOUN = [
  "Starship", "Nebula", "Android", "Signal", "Orbit", "Singularity", "Colony", "Wormhole",
  "Satellite", "Reactor", "Hologram", "Cyborg", "Probe", "Airlock", "Beacon", "Comet",
  "Droid", "Pulsar", "Terminal", "Exodus", "Mainframe", "Antimatter", "Outpost", "Cryopod",
];
const FANTASY_ADJ = [
  "Ancient", "Enchanted", "Forgotten", "Crimson", "Gilded", "Shadowed", "Elder", "Cursed",
  "Hallowed", "Silver", "Wandering", "Frozen", "Burning", "Mythic", "Runic", "Moonlit",
  "Lost", "Sleeping", "Iron", "Ember", "Hidden", "Fabled", "Spectral", "Thorned",
];
const FANTASY_NOUN = [
  "Dragon", "Sorcerer", "Citadel", "Wyrm", "Grimoire", "Oracle", "Runestone", "Kingdom",
  "Phoenix", "Warlock", "Elixir", "Labyrinth", "Griffin", "Prophecy", "Crown", "Banshee",
  "Tower", "Sword", "Enchantress", "Dungeon", "Basilisk", "Forest", "Relic", "Wraith",
];
const PLACE_START = ["Zor", "El", "Kyr", "Vael", "Nor", "Thal", "Ys", "Or", "Mar", "Dra", "Sil", "Ael", "Tor", "Xan", "Ith"];
const PLACE_MID = ["a", "o", "e", "an", "ar", "en", "al", "or", "ir"];
const PLACE_END = ["th", "dor", "ia", "ion", "ax", "mere", "heim", "wyn", "gard", "os", "ys", "eth", "ara", "on"];

const pick = (list, rng) => list[Math.floor(rng() * list.length)];
const adj = (rng) => pick(rng() < 0.5 ? SCIFI_ADJ : FANTASY_ADJ, rng);
const noun = (rng) => pick(rng() < 0.5 ? SCIFI_NOUN : FANTASY_NOUN, rng);
const scifiNoun = (rng) => pick(SCIFI_NOUN, rng);
const fantasyNoun = (rng) => pick(FANTASY_NOUN, rng);

// An invented place name, like "Vaelarion" or "Zorodor".
export function place(rng = Math.random) {
  return pick(PLACE_START, rng) + (rng() < 0.6 ? pick(PLACE_MID, rng) : "") + pick(PLACE_END, rng);
}

const PATTERNS = [
  (r) => `${adj(r)} ${noun(r)}`,
  (r) => `The ${adj(r)} ${noun(r)}`,
  (r) => `${noun(r)} of ${place(r)}`,
  (r) => `${fantasyNoun(r)} of the ${adj(r)} ${scifiNoun(r)}`,
  (r) => `Beyond ${place(r)}`,
  (r) => `Last ${noun(r)} of ${place(r)}`,
  (r) => `${scifiNoun(r)} ${fantasyNoun(r)}`,
  (r) => `Return to ${place(r)}`,
  (r) => `${place(r)} Rising`,
  (r) => `Song of the ${adj(r)} ${noun(r)}`,
  (r) => `${adj(r)} ${noun(r)} Protocol`,
  (r) => `Dreams of ${place(r)}`,
  (r) => `The ${noun(r)}'s ${pick(["Lament", "Awakening", "Gambit", "Echo", "Descent", "Oath"], r)}`,
];

export function randomSongName(rng = Math.random) {
  return pick(PATTERNS, rng)(rng);
}

// A safe file name from a song name: "The Silver Wyrm" -> "the-silver-wyrm".
export function slug(name, fallback = "rawr-song") {
  const s = String(name || "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || fallback;
}
