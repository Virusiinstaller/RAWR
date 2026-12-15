# RAWR

**RAWR** stands for **random audio workstation rewind**. It is a rewind of Zack Scholl's (schollz) [raw](https://github.com/schollz/raw), the random audio workstation, rebuilt to run in the browser. Load short sample loops, and it builds an entire song from them, right in the web page, with no install.

**Try it:** https://virusiinstaller.github.io/RAWR/

> RAWR started from [schollz/raw](https://github.com/schollz/raw) and is based on his idea, his song structure and his sample-chopping approach. It is now its own standalone project, no longer a GitHub fork. RAWR is inspired by and based on raw by Zack Scholl: the web and Android apps are written from scratch in JavaScript and none of raw's code is used in them. The original raw source files are kept in this repository unchanged, for reference. The original command-line program and its full README are kept below, and the original MIT license (copyright Zack) still applies. See [credits](#credits-and-acknowledgements).

## Samples per part table

After you generate a song, the Master structure section shows a table of the sample each sound plays in each part. Move a sample to the next or previous part (it swaps with its neighbour), remove it to leave that part silent, or fill an empty part from the samples you loaded for that sound. Generate uses the table. Reset goes back to the random picks.

## how it works

1. Add loops to the seven sections: **Drums**, **Bass**, **Chords**, **Melody**, **Strings**, **Vocals** and **FX**. The first four match the four sample pools (folders 0 to 3) in schollz's `config-example.toml`; Bass, Vocals and FX are new in RAWR.
2. Each section has a *structure* string, such as `ABCDEFG` (chords use `AACDEFG`), which can be linked to a master structure (see [song structures](#song-structures)). The song's bars are shared equally between the letters, and each different letter picks its own random sample from the section's pool. The same letter always reuses the same sample. A section with the structure `ABCDEFG` wants 7 samples; `AACDEFG` wants 6. Fewer is fine, samples just repeat.
3. Give the song a name, or press **Random name** for a science fiction and fantasy one (like "Last Wyrm of Vaelarion"). Downloads are named after it, such as `the-silver-wyrm-full.wav`. Then set the tempo, song length and a seed in the song settings at the top. Each section's sample length (in bars) is worked out from its files, or typed in the section's card. The page shows the estimated song length (bars × 4 beats ÷ BPM). The same seed gives the same song.
4. Press **Generate**, then **Play** or **Download full song**. A **Stems** card appears with one download for each sound source (drums, chords and so on, with their effects and gain), plus a zip of all of them with the full song. The stems add up to the full song, so you can drop them into a DAW.

While building, each beat of each loop can randomly be stuttered, reversed or pitch-jumped, using the odds from the original example config. Each section has its own gain, and the sections are mixed and normalised.

## song structures

Every section has a structure string, and the **master structure** at the top can drive all of them:

- **Link to master:** each section has a button that links it to the master structure (its own field then follows the master). Unlink it to type a different structure for just that section. Chords start unlinked with schollz's own `AACDEFG` from `config-example.toml`; the other sections start linked.
- **Randomise:** the master has a Randomise button, and so does each unlinked section. About 85% of the time it picks one of the known seven-part forms below (more common forms come up more often), and about 15% of the time it makes up a new one. The page shows the name of the form when it recognises it.

| structure | form |
|---|---|
| `ABABCBB` | verse, chorus, verse, chorus, bridge, chorus, extra chorus |
| `ABCBCDC` | intro, verse, chorus, verse, chorus, bridge, chorus |
| `ABCDBCD` | intro, verse, pre-chorus, chorus, verse, pre-chorus, chorus |
| `ABABABB` | three verse and chorus pairs, with a repeated last chorus |
| `AABAABA` | 32-bar AABA form, doubled |
| `ABACADA` | hip-hop hook and verses |
| `ABACABC` | extended club mix |
| `ABABCBC` | breakdown focus (electronic) |
| `ABCBCBC` | intro, then breakdown and drop three times |
| `ABACABA` | rondo |
| `ABCDCBA` | arch form |
| `ABCDEFG` | through-composed (no part repeats) |
| `AAAAAAA` | strophic (the same music every time) |

A structure has up to 7 parts, written with the letters A to G (A is part 1, G is part 7). The letters just mean "same part" or "different part". In RAWR each different letter picks its own sample from the section's pool. The list is in `docs/structures.js`.

Where the forms come from: [Wikipedia: Song structure](https://en.wikipedia.org/wiki/Song_structure), [Wikipedia: Musical form](https://en.wikipedia.org/wiki/Musical_form), [Wikipedia: Through-composed music](https://en.wikipedia.org/wiki/Through-composed_music), [Ableton: Common Forms](https://makingmusic.ableton.com/common-forms-1-elements-of-song-form), [MasterClass: common song structures](https://www.masterclass.com/articles/songwriting-101-learn-common-song-structures), [Music Gateway: song structures](https://www.musicgateway.com/blog/how-to/the-complete-guide-to-song-structures), [Musical-U: song forms](https://www.musical-u.com/learn/anatomy-of-a-song-the-three-most-common-song-forms/), [Backstage: song structures](https://www.backstage.com/magazine/article/song-structures-explained-79605/), [TrueFire: song structures](https://blog.truefire.com/?p=19547), [Unison: EDM song structure](https://unison.audio/edm-song-structure/), [Mixed In Key: arranging a dance track](https://mixedinkey.com/captain-plugins/wiki/how-to-arrange-a-dance-music-track/) and [MusicRadar: loop to track](https://www.musicradar.com/tutorials/music-production-tutorials/how-to-make-a-loop-into-a-fully-fledged-track). I trimmed or adapted some of these to fit seven parts.

## settings explained

- **Bars in each sample:** how many bars long your sample loops are. RAWR fits every loop to this many bars at your tempo, then cuts it into beats to rearrange. A 2-bar drum loop is 2, a 4-bar chord loop is 4. With **Detect bars automatically** ticked, RAWR works it out for each file and shows it by the file name, using the same idea as schollz's `estimateBPM` in `sampswap.go`: a tempo in the file name such as `bpm120` if there is one, otherwise the tempo from 100 to 199 BPM that makes the loop closest to a whole, even number of bars (silence at the ends is ignored). If it cannot tell, it shows nothing and 2 bars is used; one-bar loops are easy to get wrong. A number typed in a section's card overrides it for that section. If the bars are wrong, loops play too fast or too slow (and a little higher or lower in pitch).
- **Keep pitch when fitting samples:** new in RAWR. By default a loop is resampled to fit the tempo, like a record being sped up or slowed down, so its pitch moves with its speed (as in the original). Tick the box in a section's Effects panel to time-stretch that section's loops instead (WSOLA: overlapping short windows, each lined up with the one before), so pitch is kept. Slower to build; large changes can sound smeared.
- **Auto-level samples:** new in RAWR. Each sample's loudness is measured (ITU-R BS.1770 K-weighted LUFS, gated) and quiet or loud samples are nudged towards the median level of the other samples in the same section, so one sample doesn't stick out. Boosts are capped at 15 dB and never clip. The dB change shows next to each file name. Untick it to use the samples as loaded.
- **Seed and Random seed:** the seed is a number that decides every random choice, such as which sample each part gets and which beats are stuttered or reversed. The same seed with the same samples and settings gives the same song every time. Random seed picks a new number, which gives a different song. The random structure, lengths and name buttons do not use the seed.

## part lengths

In schollz's original, the song's bars are shared equally between the letters of a structure, so every part is the same length. RAWR lets you set the length of each part:

- The **Part lengths (bars)** row under the master structure has one number for each part (for example `1·A 8`, `2·B 16`, `3·A 8`). A strip above it shows the parts side by side.
- The lengths add up to the song's bars, and the song length estimate follows. Typing a new total in **Song bars** splits it evenly again.
- **Even split** resets the parts to equal lengths, and **Randomise lengths** picks a mix of short and long parts that adds up to about the same number of bars.
- Every section whose structure has the same number of parts as the master uses these lengths, so the sections stay in time. A section with a different number of parts splits the total bars equally, as in the original.

## Android app

RAWR is available on the Google Play Store.

## progress bar

New in RAWR. While a song is being built, a progress bar under the Generate and Play buttons fills from 0 to 100%, with the status line saying which section and part is being built (for example "Building chords (3 of 4), part 4 of 7…"). The Generate button is switched off while it runs, so a second tap cannot start a second build.

## one-tap styles

New in RAWR. The Mastering panel has **Jungle**, **Breakcore**, **Drum & Bass** and **Two-Step** buttons. Each sets every section's EQ preset and the mastering controls together; nothing else (tempo, effects, samples) changes.

| style | section EQ | mastering |
|---|---|---|
| Jungle | Drums Punch, Bass Clean sub | low cut 30 Hz, bass +1, glue 0.3, width 1.0, bass mono, -9 LUFS |
| Breakcore | Drums Crisp, Bass Growl | low cut 30 Hz, mids -1, treble +2, glue 0.5, width 1.1, bass mono, -9 LUFS |
| Drum & Bass | Drums Crisp, Bass Clean sub | low cut 30 Hz, bass +0.5, treble +1, glue 0.3, width 1.2, bass mono, -9 LUFS |
| Two-Step | Drums Punch, Bass Warm, Chords Warm, Melody Soft, FX Dark | low cut 30 Hz, bass +1.5, glue 0.25, width 1.1, bass mono, -11 LUFS |

All four use Chords Make room, Melody Present (Two-Step: Soft), Strings Lush, Vocals Clear and FX Bright (Two-Step: Dark) unless listed above. They are starting points chosen by reading about each style, not tuned by ear.

## EQ presets

New in RAWR. Each section's Effects panel starts with an **EQ preset** chosen for that kind of sound; pick another or Off. It is applied to the section's own track, before the limiter and the section gain, so the mastering panel then works on the balanced mix. Cuts are 12 dB per octave; shelves and bells are gentle (2 to 3 dB).

| section | presets (the first is the starting one) |
|---|---|
| Drums | Punch (tight lows, less boxiness), Crisp, Dark lo-fi |
| Bass | Clean sub (no mud, no fizz), Warm, Growl |
| Chords | Make room (leaves space for bass and vocals), Warm, Airy |
| Melody | Present, Soft |
| Strings | Lush, Thin tape |
| Vocals | Clear (cuts mud, adds presence), Radio, Dark |
| FX | Bright, Dark, Telephone |

## intro and outro

New in RAWR. With **First part is an intro and last part is an outro** ticked (the default), the first part of every song builds up and the last part winds down. In the intro each section comes in on a beat and opens up from a dull filter (500 Hz to fully open): FX and strings first, then chords, melody, vocals, drums and bass last. In the outro each section closes its filter and fades over up to four beats, in roughly the reverse order: vocals, melody, bass, drums, chords, strings and FX last, so the song ends in silence. A little seeded jitter changes the order from song to song, and the first section in always starts at the very beginning and the last out always ends at the very end. Each section's Transitions list has **Plays in the intro** and **Plays in the outro** tick boxes (both on by default); unticking one keeps that sound silent for the whole first or last part. They only apply while the intro and outro setting is on. Songs with one part, or parts shorter than four beats, are left alone. Stems follow the same intro and outro.

## transitions

In schollz's original, one part simply stops and the next starts. RAWR can soften the change. In the song settings, **Transitions between parts** has **How long** (1, 2, 4 or 8 beats at the end of a part), **How often** (the chance a change gets one) and **Only when the part changes** (skips A to A). Each section has a **Transitions** list of what it may do:

| transition | what happens |
|---|---|
| Filter closes | the sound gets duller over the last beats |
| Stutter build-up | repeats get shorter and faster, 2, 4, 8 then 16 |
| Reverse swell | the part slides into a backwards reverb that swells into the change |
| Tape stop | the tape slows to a halt and fades out |
| Mute gap | the last half of the window drops out (all of it for a 1 beat window) |
| Reverb tail into next part | reverb of what was playing rings on into the start of the next part |
| Riser | a reversed, stretched piece of the sample rises in pitch and brightness |
| Late entry in next part | the section stays quiet for the first beats of the next part, then comes in |

The seed and the bar where the change falls decide whether a change gets a transition, so sections that change at the same bar agree. Each section then picks its own kind from the ones ticked. A mute gap also carries a reverb tail if Reverb tail is ticked too. Every join between parts is also smoothed with a very short (8 ms) fade, with or without transitions. Starting ticks: Drums stutter and mute, Bass mute and filter, Chords filter, swell and tail, Melody and Strings swell, tape stop or filter, tail and late entry, Vocals tail, swell, stutter and late entry, FX riser and swell. These are new in RAWR and not in schollz's raw.

Not every transition suits every sound, so a section only offers the ones that fit: stutter build-up and tape stop are for Drums, Melody and Vocals; reverse swell and reverb tail are not offered on Drums or Bass (they smear the rhythm and muddy the low end); the riser is FX only.

## effects

Each section has an **Effects** panel. The sliders go from 0 to 1 and the switches are on or off. The starting values for Drums, Chords, Melody and Strings come from the example config in schollz/raw. Bass, Vocals and FX are my own guesses (bass gets a light sidechain pump and tape saturation).

Not every effect suits every sound, so a section only shows the ones that fit it: snare roll is Drums only; chop is Drums, Vocals and Melody; sidechain pump is Bass, Chords, Strings and Melody; reverb is not offered on Drums or Bass; echo in the gaps is Melody, Strings and Vocals; reverse and reverse reverb are not offered on Bass; bitcrush is not offered on Bass, Chords or Strings; the synth kick is Drums only. Dub delay throw is offered on Drums, Chords, Melody and Vocals (not Bass or Strings, where echoes smear), and the limiter on Drums, Bass and Vocals. Also: pitch jump and slow down are not offered on Bass; jump (swap a beat) is not offered on Chords or Strings, where it can land on the wrong chord; tape stops are offered on Drums, Melody and Vocals; stutter is capped at 0.1 on Bass, Chords and Strings.

| effect | what it does | from |
|---|---|---|
| Stutter | repeats a small piece of a beat 4 or 8 times | `sampswap.go` stutter |
| Reverse | plays a beat backwards | `sampswap.go` reverse |
| Pitch jump | a beat goes up or down an octave (going up, the shorter beat repeats to fill the time rather than leaving a gap; going down plays the first half) | `sampswap.go` pitch |
| Jump | swaps a beat for another beat from the loop | `sampswap.go` jump |
| Slow down | tape wind-down: the whole beat plays in its own time, starting a little fast and ending at half or two thirds speed (RAWR plays all of it; the original cuts the second half off) | `ProbSlow` |
| Reverse reverb | a beat gets reverb, then plays backwards as a swell | `sampswap.go` rereverb |
| Chop | a beat is cut into 4 or 8 tiny slices and reshuffled (some backwards), amen-break style | new in RAWR |
| Snare roll | the loudest hit in a beat repeats faster and louder, 8 hits across the beat | new in RAWR |
| Sidechain pump | the level ducks on every beat | `raw.sc` sidechain |
| Reverb | reverb on the whole track | `raw.sc` reverberate (a Freeverb style reverb here) |
| Tape saturation | warm saturation and a gentle filter | `raw.sc` tapedeck |
| Echo in the gaps | a two-beat echo fills any silence | `raw.sc` oneworddelay |
| Dub delay throw | at a few bar lines the last beat is thrown into a dotted-eighth echo (each repeat quieter and darker) while the dry sound ducks; a slider on Drums, Chords, Melody and Vocals | new in RAWR |
| Limiter | holds peaks at a ceiling with a 2 ms look-ahead and slow release, so the body of the sound gets denser without clipping; the peak level is kept, so only the density changes; a slider on Drums, Bass and Vocals | new in RAWR |
| Tape stops | the tape slows a little and recovers, a set number per track (a slider on Drums, Melody and Vocals) | `raw.sc` tapestop |
| Bitcrush bursts | now and then the sound is crunched (lower sample rate, 8 bits) for a second or two | `raw.sc` bitcrush |
| Random mutes | the sound drops out for 2 to 32 beats, with a fade out and in | `raw.sc` toggle |
| Random filter dips | the sound goes dull (down to 100 Hz) for 16 to 32 beats, with a ramp in and out | `raw.sc` togglefilter |
| Synth kick (Drums only) | a synthesised kick on 1 to 4 hits per bar, and the drums duck under it | `raw.sc` kick |

The slider chances are rolled for every beat, and the same seed gives the same result. The web versions are simpler and will not sound identical to the SuperCollider ones.

## auto-balance

New in RAWR. After a song is built, RAWR measures how loud each section is in every part (K-weighted LUFS, as in auto-level) and moves each section-part by up to 3 dB, scaled by a **Strength** slider (default 0.7), towards a target balance for its role. The drums are the anchor; the other sections sit relative to them: vocals -2, bass -1.5, melody -4, chords -5, strings -6 and FX -7 dB (these are loudness offsets, not gains). If you change a section's gain, the change is kept. Silent parts are left alone, corrections smaller than 0.3 dB are ignored, and gain changes are ramped over 50 ms at the part joins. The stems are re-mixed, so the song's overall peak stays the same. It sits in the Mastering panel, which lists what it changed (for example "Part 3 (C): Bass -2.1, Chords +1.4 dB"). It works on the finished song, so it can be changed without generating again. The stems you download are not balanced.

## mastering

New in RAWR, and not part of raw. The **Mastering** panel sits below the Generate, Play and Download buttons and works on the finished mix, so you can change it and press Play again without generating a new song. In order: a **low cut** (two steps, removes rumble), **bass, mids and treble** tone controls (about 100 Hz, 1 kHz and 8 kHz, up to 6 dB either way), a **glue compressor** (soft knee, stereo-linked, 20 ms attack, 150 ms release, more threshold and ratio as you turn it up), **stereo width** with an option to keep everything below 120 Hz in mono, and a **loudness target** (streaming -14, loud -11 or club -9 LUFS, measured the same way as auto-level) followed by a 2 ms look-ahead ceiling limiter at -1 dB. The panel shows the loudness and peak you ended up with. Mastering is on by default (low cut 30 Hz, glue 0.25, bass in mono, -11 LUFS); untick it to get the song as generated. It is applied to Play, **Download full song** and the full song in the zip. Stems stay unmastered and add up to the unmastered mix.

## how it differs from raw

| | raw (original) | RAWR |
|---|---|---|
| runs | command line, Go | in the browser, JavaScript |
| audio engine | sox and SuperCollider | Web Audio and plain JavaScript |
| config | TOML file | page controls |
| structure | typed by hand in the config | typed, linked to a master, or randomised from known forms |
| effects | stutter, reverse, pitch, jump, reverb, tape stop and more (SuperCollider and sox) | the same ideas, rebuilt in JavaScript (see [effects](#effects)) |

Not ported: the exact SuperCollider sounds. The kick is a simple pitch-dropping sine instead of the Plaits kick, and bitcrush uses a fixed sample rate instead of following the pitch.

The web page lives in the `docs/` folder (`index.html`, `app.js`, `song.js`, `dsp.js`, `style.css`) and is served by GitHub Pages. The original Go code is left untouched.

## credits and acknowledgements

- **raw** was created by [Zack Scholl (schollz)](https://github.com/schollz) and was used to make the album [paracosms](https://infinitedigits.bandcamp.com/album/paracosms) by infinite digits. The process, the song structure idea, the sample-chopping effects and the example configuration all come from his work: https://github.com/schollz/raw
- raw is based on his earlier projects [dnb.lua](https://github.com/schollz/dnb.lua), [makebreakbeat](https://github.com/schollz/makebreakbeat/) and [sampswap](https://github.com/schollz/sampswap/). Read more about the process on [his blog](https://schollz.com/blog/paracosms/).
- Licensed under the MIT license, copyright (c) 2022 Zack. See `LICENSE`.

---

## the original project: raw (by schollz)

The text below is the original README from [schollz/raw](https://github.com/schollz/raw), kept as written.

random audio workstation. basically a command-line program to generate entire songs from short sample loops. this software was used to create [paracosms](https://infinitedigits.bandcamp.com/album/paracosms), a new album by infinite digits.

for me, making an album of music means devising a single process of making music and using that process to generate tracks. my past processes were focused on melody and harmony. for [*generations*](https://infinitedigits.bandcamp.com/album/generations) I found a process around generative chord changes. for [*18,000*](https://infinitedigits.bandcamp.com/album/18000) I used a coding framework to write small snippets for generative audio. for [*at the place*](https://infinitedigits.bandcamp.com/album/at-the-place) I tried to devise a paper-and-pen method of developing melodies. 

in this current process I'm focusing on effects and structure. I plan on only using samples and trying to elevate the samples by restructuring and juxtaposed effects chains - and have its creation based entirely in a terminal. this current project is based off my other projcets [dnb.lua](https://github.com/schollz/dnb.lua), [makebreakbeat](https://github.com/schollz/makebreakbeat/), and [sampswap](https://github.com/schollz/sampswap/). this one should be better capable of cross-platformability.

read more about the process on [my blog](https://schollz.com/blog/paracosms/).

### requirements

- sox
- supercollider

`sox` [can be downloaded here](https://sourceforge.net/projects/sox/) (or Linux: `apt get sox`).

SuperCollider is spread across several places (because you'll need to install all the plugins):

- [SuperCollider](https://supercollider.github.io/downloads)
- [SuperCollider sc3-plugins](http://supercollider.github.io/sc3-plugins/)
- [SuperCollider mi-ugens](https://github.com/v7b1/mi-UGens/releases)
- [SuperCollider ported plugins](https://github.com/madskjeldgaard/portedplugins/releases)

you can click those links to download the files for your system. its also possible to install them by source (i.e. for Raspberry Pi where binaries aren't available):

```
git clone https://github.com/schollz/raw && cd raw
sudo apt install cmake
make supercollider
make sc3plugins
make miugens
make portedplugins
```

### usage

```
> git clone https://github.com/schollz/raw
> cd raw
> go build -v
> ./raw stemstitch --config example/config.toml
```

### confg file

see `config-example.toml` and its directory for how to structure samples for a song and add configuration. basically, the config file lets you setup the song structure for each track, and setup effects based on probabilities (0-1).


### license


MIT
