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

Run `node scripts/dungeon-sim.js` to replay the seeded combat trials. Add `--floors` for 100 first-floor runs, or `--progression 12` for twelve trials at each entry level from 1 through 10. The progression test counts all available XP and separately plays the route to the dragon using found potions and scrolls.

Use `--compare-clears 12` to play three strategies on matching starting seeds. The boss route heads straight for the stairs or dragon. The supply hunter hunts up to two regular enemies per floor when short on healing potions or warding scrolls. The full-clear hero pursues every enemy. All three pick up nearby usable supplies and use the same combat rules.

Add `--seed-offset 100` to repeat the comparison on a fresh batch of seeds.

Use `--compare-healing 4` to run the supply hunter on matching seeds with and without drinking healing potions. Both versions can use scrolls.

## Save compatibility

One save is kept, in `src/core/save.js`: each place is its own record, and a save writes only the places touched since the last one. Bump `Game.Save.VERSION` when a change means older saves can't load; the start screen then offers no Continue.

## Weather

The overworld's weather is simulated for Minneapolis–St. Paul (`src/world/climate.js`): weather systems pass every few days, driving temperature, dew point, humidity, pressure, wind, cloud, rain, snow, thunder and fog together. It is calibrated against the 1991–2020 normals:

```powershell
node scripts/calibrate-weather.js           # compare simulated months with the normals
node scripts/calibrate-weather.js --write   # refit the calibration tables in src/world/climate.js
```

Press `` ` `` in game for the dev panel: set the date and time, fast-forward, lock any weather value (precipitation, snow, clouds, fog, thunder, temperature, wind) or apply a preset, and see the simulated conditions. From the browser console, `Game.Weather.force = 0.6` forces precipitation (add `Game.Weather.forceSnow = 1` for snow, `forceFog = 1` for fog, `forceCover` for cloud cover); `Game.Weather.force = null` returns to the simulated weather.
