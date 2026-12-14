# Development

Run these commands from the repository root.

## Source layout

The game loads plain browser scripts that share the `Game` namespace. When adding a script, put it after its dependencies in both [index.html](../index.html) and the [script manifest](../scripts/manifest.js). Tests and simulations use the manifest to load the game in Node.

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

`npm test` runs the smoke harness for dungeon generation, event emissions, turn processing, camping, fishing, hunger and cooking, and the rest of the game rules. `npm run check` syntax-checks all JavaScript files.

## Sound mixer

Run `npm start` and open [the game with the live mixer](http://localhost:8080/?mixer), or press backquote in a running game and expand **Live sound mixer**. Drag any slider to hear the change immediately. Collapse the mixer to keep playing with the current balance.

For isolated previews, open [the development mixer](http://localhost:8080/mixer.html). Play several recordings together, then adjust the master, channel, or recording gain. At 100% the game uses its original balance. Previews play the dry recordings. In the game these trims also scale the existing scene levels, fades, and player volumes.

Choose **Save mix** and select the existing project file `src/audio/sound-mix.js`. Browsers without a file picker download a replacement file. Review and commit `src/audio/sound-mix.js` with Git.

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

One save is kept, in `src/core/save.js`: each place is its own record, and a save writes only the places touched since the last one. Bump `Game.Save.VERSION` when a change means older saves can't load; the start screen then offers no Continue.

## Weather

The overworld's weather is simulated for Minneapolis–St. Paul (`src/world/climate.js`): weather systems pass every few days, driving temperature, dew point, humidity, pressure, wind, cloud, rain, snow, thunder and fog together. It is calibrated against the 1991–2020 normals:

```powershell
node scripts/calibrate-weather.js           # compare simulated months with the normals
node scripts/calibrate-weather.js --write   # refit the calibration tables in src/world/climate.js
```

Press `` ` `` in game for the dev panel: set the date and time, fast-forward, lock any weather value (precipitation, snow, clouds, fog, thunder, temperature, wind) or apply a preset, and see the simulated conditions. From the browser console, `Game.Weather.force = 0.6` forces precipitation (add `Game.Weather.forceSnow = 1` for snow, `forceFog = 1` for fog, `forceCover` for cloud cover); `Game.Weather.force = null` returns to the simulated weather.
