# Development

Run these commands from the repository root.

## Source layout

The game loads plain browser scripts that share the `Game` namespace. When adding a script, put it after its dependencies in both [index.html](../index.html) and the [script manifest](../scripts/manifest.js). The smoke suite checks that these orders match. The manifest’s `browserOnly` set excludes drawing and DOM-specific scripts from the Node harness.

The [cottage preview](../examples/house-interiors.html) uses the cottage generator and renderer. Open it through the local server to compare three interiors by seed and rug palette.

| Directory | Contents |
| --- | --- |
| `src/core/` | Shared state, entities, clock, turns, saves and the game controller |
| `src/world/` | Map generation, locations, climate and weather |
| `src/gameplay/` | Movement, combat, items, survival and NPCs |
| `src/fishing/` | Tackle, casting rules and catches |
| `src/render/` | Camera, drawing, lighting and visual effects |
| `src/screens/` | Screen stack, menus and encounter screens |
| `src/ui/` | HUD, controls, developer panels and game stylesheet |
| `src/audio/` | Playback, ambient sound, mix settings and mixer interface |

## Validate

```powershell
npm test
npm run check
```

`npm test` runs the smoke harness for dungeon generation, event emissions, turn processing, camping, fishing, hunger and cooking, and the rest of the game rules. `tests/smoke.js` calls the tests in sequence against one headless game. Register a new check there in the order its setup requires. `npm run check` parses the repository’s `.js` files, skipping dependencies and profiling output. For changes to drawing, touch input or audio, exercise the affected screen in a browser as well.

## Sound mixer

Run `npm start` and open [the game with the live mixer](http://localhost:8080/?mixer), or press backquote in a running game and expand **Live sound mixer**. Drag any slider to hear the change immediately. Collapse the mixer to keep playing with the current balance.

For isolated previews, open [the development mixer](http://localhost:8080/mixer.html). Play several recordings together, then adjust the master, channel, or recording gain. At 100% the game uses its original balance. Previews play the dry recordings. In the game these trims also scale the existing scene levels, fades, and player volumes.

Choose **Save mix** and select the existing project file `src/audio/sound-mix.js`. Browsers without a file picker download a replacement file. Review and commit `src/audio/sound-mix.js` with Git.

## Fishing playtests

Run `npm run fishing-sim` for a seeded report on catch rates, species, sizes, rigs and trips. Use `npm run fishing-sim -- --quick` for a smaller sample, or pass `--seed 42` to compare changes on the same alternate set of worlds.

With the server running, open the [three-minute bobber playtest](http://localhost:8080/?playtest=bobber). It disables saving in that tab and opens the aiming screen with a pole, tackle box and worms. The first cast starts the timer.

## Combat simulations

Run `node scripts/dungeon-sim.js --compare-clears 12` (or `--progression 12`) to play 12 campaigns per strategy on matching starting seeds. Each campaign starts one level-1 hero and keeps their XP, health, pack, equipment, and status effects between dungeons. A hero who needs more XP at the same level must clear another dungeon. The report counts reaching level 10 separately from winning a dungeon entered at level 10 or above. Death ends that campaign. An unfinished dungeon counts as unfinished.

The boss route heads straight for the stairs or dragon. The supply hunter hunts up to two regular enemies per floor when short on healing potions or warding scrolls. The full-clear hero pursues every enemy. The hero walks through dungeon floors and fights using the same policy across all three routes. Between dungeons the harness moves directly to the next generated entrance to the east, skipping the return climb, overworld travel, shopping, and fishing.

Add `--seed-offset 100` for another batch. Use `--compare-healing 4` to compare four continuous supply-hunting campaigns per condition, with and without drinking healing potions.

Add `--build warrior`, `--build rogue`, or `--build mage` to a campaign command to simulate a visit to Mara before the first dungeon. Each hero buys one tree with earned points between battles, reaches its capstone at six points, and uses its abilities in combat. The per-seed report includes purchased ranks and talent actions. Omit `--build` for the untrained baseline. Route and supply rules are shared across builds.

The first ranked-talent benchmark used seeds 1–12 and 101–112. Each cell counts completed campaigns out of 24.

| Build | Boss route | Supply hunt | Full clear |
| --- | ---: | ---: | ---: |
| Untrained | 12 | 22 | 24 |
| Warrior (interrupt path) | 24 | 24 | 24 |
| Rogue (poison path) | 24 | 24 | 24 |
| Mage (frost path) | 16 | 23 | 24 |

Every boss-route death occurred before level 5. Before learning Sear, choosing between a weapon and Firebolt improved Mage boss-route completions from 10 to 16 on the same seeds.

After adding shielded first-floor sentries, the same 24 starting seeds gave these campaign completions:

| Build | Boss route | Supply hunt | Full clear |
| --- | ---: | ---: | ---: |
| Untrained | 7 | 19 | 24 |
| Warrior (interrupt path) | 23 | 24 | 24 |
| Rogue (poison path) | 21 | 23 | 24 |
| Mage (frost path) | 13 | 24 | 24 |

One Rogue supply hunt ended unfinished. All other incomplete runs ended in death. The largest drop on the boss route was for untrained heroes, who rely on weapon attacks throughout the simulation.

Running the script without flags samples individual fights. Use `--floors` for 100 isolated first-floor runs or `--xp-audit 12` to count available kill XP in fresh dungeons at fixed entry levels.

## Save compatibility

The controller checks for a living player and a quiet screen before saving. IndexedDB holds one run per origin in database `dungeonDurgon`, object store `save`. Each write updates `meta`, `core`, the current place and any other touched places in a single transaction. The first write of a new run replaces the previous records.

For a new top-level state, world or stats field, supply a default in its fresh-state factory. A load merges the saved fields over those defaults. For incompatible changes, bump the local `VERSION` constant in [save.js](../src/core/save.js). Continue is available only for matching versions. Exercise round trips and older data with the [save tests](../tests/save.test.js).

## Weather

The overworld's weather is simulated for Minneapolis–St. Paul (`src/world/climate.js`): weather systems pass every few days, driving temperature, dew point, humidity, pressure, wind, cloud, rain, snow, thunder and fog together. It is calibrated against the 1991–2020 normals:

```powershell
node scripts/calibrate-weather.js           # compare simulated months with the normals
node scripts/calibrate-weather.js --fit     # preview fitted tables in the console
node scripts/calibrate-weather.js --write   # refit the calibration tables in src/world/climate.js
```

Press `` ` `` in game for the dev panel: set the date and time, fast-forward, lock any weather value (precipitation, snow, clouds, fog, thunder, temperature, wind) or apply a preset, and see the simulated conditions. From the browser console, `Game.Weather.force = 0.6` forces precipitation (add `Game.Weather.forceSnow = 1` for snow, `Game.Weather.forceFog = 1` for fog, `Game.Weather.forceCover` for cloud cover); `Game.Weather.force = null` returns to the simulated weather.
