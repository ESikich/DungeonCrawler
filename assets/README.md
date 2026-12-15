# Assets

All game art and sound lives here, in five places:

- **`sprites/`** holds what the game loads at runtime, sorted by kind (`terrain/`, `monsters/`, `items/`, `npcs/`, and so on). Files are 32×32 PNGs named after the tile, monster or character they draw, in camelCase (`caveTroll.png`). `src/render/renderer.js` loads them by path. `portraits/` is the exception: 128×128 pictures of characters for their dialogs, named like their sprite (`portraits/angler.png` goes with `npcs/angler.png`, Nils). `portraits/hero.png` is the hero, shown on the right of a dialog and mirrored to face whoever is talking; draw portraits facing right. Animated sprites are strips of 32×32 frames side by side: `items/campfire.png` is 8 frames (256×32), played by `renderCampfires` in `src/render/renderer.js`. Entity sprites can be strips too: `player/heroIdle.png` is the hero's 8-frame idle, looped by `renderEntityImage`, with `player/heroIdleUp.png` (from behind) and `player/heroIdleDown.png` (from the front) used after a step up or down. `player/heroWalk.png`, `player/heroWalkUp.png` and `player/heroWalkDown.png` are walking right, away from and toward the camera, 8 frames for two steps, played as the hero glides from tile to tile (`src/gameplay/walk.js`). Side views are drawn facing right and mirrored when the character faces left. Item sprites in `items/` take the item's `sprite` name; `potionBottle.png`, `elixirFlask.png`, `scroll.png` and `relic.png` are drawn in greys and tinted with each item's own colour in the game (an item's `tint`), so one drawing serves every potion, elixir, scroll and relic. Fish are named by their species id in `src/fishing/fishing-catch.js` (`largemouth.png`, `muskie.png`): `fish/` holds 32×32 ones, the pack icon for a fish's raw fillets, and `fishLarge/` 64×64 ones, shown at twice their size when a fish is caught. `lures/` holds the tackle box's bait and lures, named by their id in `src/fishing/tackle.js` (`worm.png`, `topwater.png`), shown in the menu and on lures lying on the ground. `tests/items.test.js` checks that every sprite an item names exists.
- **`fonts/`** holds the game's font, `azeretMono/AzeretMono-Variable.ttf` (Azeret Mono, every weight in one file): monospace, with plain zeros (no slash or dot to read as an 8). It's under the SIL Open Font License: `OFL.txt` must stay beside it. `src/ui/styles.css` declares it with `@font-face`, and all canvas text goes through `Game.font(px)` in `src/core/globals.js` (weight and size from `Game.Display`).
- **`sound/`** holds the sounds the game plays, sorted by kind (`weather/` and `camp/` for ambient loops, `steps/` for footsteps, `music/` for music), named in camelCase. Music plays through, not looped seamlessly, then after 10 s of quiet starts again: `music/rain.mp3` while it rains (it came as an MP3, so it's used as it is), `music/nilsTheme.ogg` once you talk to Nils, `music/dungeon.ogg` on any dungeon floor, `music/fishing/` shuffled while fishing or cleaning fish (the song playing finishes when you stop), built from `source/sound/` and brought to −16 LUFS so pieces match. `src/audio/sound.js` plays them (Web Audio, on the music, ambient or sfx channel, each with a volume in the settings) and `src/audio/soundscape.js` decides when. Loops here are Ogg Vorbis (`.ogg`), built from recordings in `source/sound/` by `scripts/build-sound-loops.js`, which crossfades each recording's end into its start so it runs round without a seam, brings every loop to the same loudness (−26 LUFS, measured on the steady rain, not the thunder) so they mix evenly, and notes each loop's exact length in `src/audio/sound-loops.js` (the game loops exactly that much, past any padding the decoder adds): don't edit a loop by hand, edit the recording and rebuild. Music built here, and every loop longer than 24 s, is written in 12-second parts in a folder named after it (`music/daytime.ogg` becomes `music/daytime/00.ogg`, `01.ogg`, …; `ambience/birds.ogg` becomes `ambience/birds/…`), listed in `src/audio/sound-loops.js` (`Game.SoundMusic`, and `dir` in `Game.SoundLoops`). The game decodes one part ahead of the one playing and joins them end to end, so it never holds a whole piece decoded (a 3-minute stereo track is about 70 MB as samples). Code still names a sound by its single-file path (`music/daytime.ogg`), which is how the tables below refer to it too. Music that is already compressed (MP3, Ogg) goes in as it is: compressing it again loses quality. The game fetches sounds, so it must be served (`npm start`), not opened from a file.
- **`splash/`** holds the start screen's picture, `hadleyFinnNight.webm`: Hadley Finn fishing by the ruins at night, a 26 s loop played muted behind the title (`renderStartScreen` in `src/screens/game-screens.js`). `hadleyFinnNight.png` is a still of it, shown wherever the video can't play (still loading, autoplay refused, or a browser without VP9 such as VS Code's Simple Browser). Both are built from `source/splash/hadleyFinnNight.gif` by `scripts/build-splash.js` (the video is VP9, about 2.5 MB, where the GIF is 38 MB).
- **`source/`** holds art the game does not load: inputs to build scripts, and palettes or reference sheets that code was matched against. It is sorted by topic (`foliage/`), and names are camelCase too.

Rules:

- Commit art here as soon as the game uses it. Nothing should exist only in a download or temp folder.
- Keep only what is in use, or what is needed to rebuild something that is. Drafts and rejected versions don't go in. Git history keeps anything removed.
- Generated code stays next to the other scripts in the root, not here. If an asset feeds a build script, the script's header names it.

## source/foliage

| File | What it is | Used by |
|---|---|---|
| `treeFall.png` | Fall leaf sheet: 4 leaf stages across (full, 2/3, 1/3, bare) and 5 colours down (gold to crimson) | `scripts/build-foliage-art.js` → `src/render/foliage-art.js` |
| `foliageRamps.png` | The 16-step leaf colour ramps | Typed into `src/world/foliage.js` as `SOURCE_RAMPS` |
| `leafMatrix.png` | Every stage in every colour, for reference | — |

To update the fall leaves, edit `treeFall.png`, then run `node scripts/build-foliage-art.js`.

## source/splash

| File | What it is | Used by |
|---|---|---|
| `hadleyFinnNight.gif` | The start screen, animated: 640×480, 26 s, looping | `scripts/build-splash.js` → `splash/hadleyFinnNight.webm` and the still `splash/hadleyFinnNight.png` |

To change the start screen, replace the GIF and run `node scripts/build-splash.js`.

## source/sound

| File | What it is | Used by |
|---|---|---|
| `drizzle.flac` | 38 s of drizzle, 16-bit stereo 48 kHz, decoded from an .m4a | `scripts/build-sound-loops.js` → `sound/weather/drizzle.ogg` (33 s loop, 5 s crossfade, first 0.1 s trimmed) |
| `rain.flac` | 21 s of steady rain, 16-bit mono 44.1 kHz, cut at both ends | → `sound/weather/rain.ogg` (18 s loop, 3 s crossfade) |
| `heavyRain.flac` | 12 s of downpour, 16-bit stereo 44.1 kHz | → `sound/weather/heavyRain.ogg` (9.7 s loop, 2.5 s crossfade) |
| `campfire.flac` | A minute of campfire crackling, 24-bit stereo 44.1 kHz, fading in over its first 7 s and out over its last 5 | → `sound/camp/campfire.ogg` (44 s loop, 4 s crossfade, both fades trimmed) |
| `footstep.flac` | One footstep, heel and toe, 24-bit mono 48 kHz, then a second of silence | → `sound/steps/footstep.ogg` (a one-shot: cut at 0.3 s, −22 LUFS at its loudest). Every surface uses it for now; `STEP_SOUNDS` in `src/audio/soundscape.js` picks a sound per surface |
| `nilsTheme.flac` | Nils's theme, 2:18, 16-bit stereo 48 kHz | → `sound/music/nilsTheme.ogg` (music: brought to −16 LUFS over the piece) |
| `dungeon.flac` | Dungeon music, 2:03, 16-bit stereo 48 kHz | → `sound/music/dungeon.ogg` (music: brought to −16 LUFS over the piece) |
| `fishing/fishing1.flac` … `fishing7.flac` | Seven fishing tracks, 1:32 to 2:52, 16-bit stereo 48 kHz | → `sound/music/fishing/fishing1.ogg` … `fishing7.ogg` (music: −16 LUFS), played shuffled while fishing or cleaning fish |
| `thunderstorm.flac` | 5 min of thunderstorm, thunder claps and all, 16-bit stereo 44.1 kHz; fades out over its last 1.5 s | → `sound/weather/thunderstorm.ogg` (5 min loop, 4 s crossfade, last 1.75 s trimmed, Vorbis quality 4) |

`src/audio/soundscape.js` plays the three rain loops by the rain's intensity, fading from one to the next around 0.25 and 0.7 (the HUD's drizzle / rain / heavy rain), and the thunderstorm in their place as a storm builds (storminess 0.1 to 0.3; the HUD says thunderstorm past 0.2).

Recordings are kept lossless, as FLAC (the same sound as a WAV, about half the size; `ffmpeg -i x.wav -c:a flac x.flac`). Never keep only a compressed copy here.

To add a loop, put the recording here, add it to `LOOPS` in `scripts/build-sound-loops.js`, and run `node scripts/build-sound-loops.js`. The script needs ffmpeg (`winget install Gyan.FFmpeg`), on the PATH or named by the `FFMPEG` environment variable.
