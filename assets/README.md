# Assets

## Sprites

The [renderer](../src/render/renderer.js) registers sprite paths. Many tiles and entities use 32×32 frames, while terrain atlases, cottage furniture and portraits have their own dimensions. Match the registered path exactly. Terrain filenames include both `bridgeVertical.png` and `tall-grass.png`.

| Directory under `sprites/` | Asset convention |
| --- | --- |
| `player/` | Idle and walking animations are horizontal strips of eight 32×32 frames. The side view faces right and is mirrored for left. Use the Up and Down strips for back and front views. |
| `portraits/` | 128×128 character and monster portraits. Draw facing right. The hero portrait is mirrored on the right side of dialogue. |
| `items/` | Use the item's registered sprite name. Greyscale bottles, scrolls and relics take their item tint at runtime. The campfire is an eight-frame strip. |
| `fish/`, `fishLarge/` | Use the species ID from `src/fishing/fishing.js`. Fillet icons are 32×32. The measuring board scales the 64×64 fish art to the length of the catch. |
| `lures/` | Name bait and lure icons by their tackle ID, such as `worm.png` or `topwater.png`. |
| `house-interior/` | Furniture and room art used by the cottage renderer. Use the [interior preview](../examples/house-interiors.html) to see assets in generated rooms. |

## Fonts, sound and title art

- `fonts/azeretMono/` holds the Azeret Mono variable font and its bundled SIL Open Font License. Keep `OFL.txt` with the font. CSS loads the face and `Game.font(px)` applies the display weight and scale to canvas text.
- `sound/` holds runtime music, ambience and effects. The soundscape selects outdoor day or night music, rain, dungeon, battle, Nils or fishing tracks according to the scene. Water and bridges have dedicated step sounds, and stairs have their own recordings.
- `splash/hadleyFinnNight.webm` plays a muted, 26-second VP9 loop. The PNG fallback shows its opening frame while the video loads or when playback is unavailable. The soundscape supplies nighttime insects, owls, waves, a nearby fire and a splash timed to the fishing animation.
- `source/` holds build inputs and reference art, organized by topic. Rebuild instructions follow below.

## Adding assets

- Commit art here as soon as the game uses it. Nothing should exist only in a download or temp folder.
- Keep only what is in use, or what is needed to rebuild something that is. Drafts and rejected versions don't go in. Git history keeps anything removed.
- Keep generated JavaScript in its owning source directory, such as `src/render/foliage-art.js`. If an asset feeds a build script, the script's header names it.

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

Edit the original recording and its entry in [build-sound-loops.js](../scripts/build-sound-loops.js). The script lists exact input and output names, trims, levels and crossfades for each recording.

| Build table | Examples |
| --- | --- |
| `LOOPS` | Rain intensity layers, thunderstorms, campfires, night insects, owls, cicadas, birds, waves and surf |
| `MUSIC` | Day, night, dungeon, battle, Nils and seven fishing tracks |
| `ONE_SHOTS` | Dry footstep, battle opening and missed strike |
| `SPLITS` | Individual doors, bridge and water steps, stairs, fishing sounds, combat hits and level-up chime |

Keep the original quality of each source. Most recordings are lossless FLAC. Sources supplied in other formats include `surf.aiff`, `stairs.m4a`, `footstepsBridge.mp3` and `rainMusic.mp3`. The rain music only ever came as an MP3, so it is the one piece encoded twice, at Vorbis quality 8 rather than 5, to keep it in parts like the other music.

Run `node scripts/build-sound-loops.js` from the repository root. Both this script and the splash builder need FFmpeg on the path or the executable path in `FFMPEG`. The sound builder normalizes the steady portion of loops to −26 LUFS and music to −16 LUFS. It writes music and loops longer than 24 seconds in 12-second parts. For example, the logical sound `music/daytime.ogg` starts at `sound/music/daytime/00.ogg`. Commit the runtime files and regenerated [playback tables](../src/audio/sound-loops.js) together. Use the [sound mixer](../docs/development.md#sound-mixer) to adjust the game mix.

## Shadow blur

`assets/shadow-blur.wasm` accelerates rendering tree shadows. The renderer falls back to JavaScript if it cannot load the module. To rebuild after changing [shadow-blur.ts](../scripts/shadow-blur.ts), run this command from the repository root.

```powershell
npx --yes -p assemblyscript@0.28.9 asc scripts/shadow-blur.ts -O3 --runtime stub -o assets/shadow-blur.wasm
```
