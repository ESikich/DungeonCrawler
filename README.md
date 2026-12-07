# Dungeon Durgon

A vanilla JavaScript roguelike dungeon crawler rendered on an HTML canvas with CRT-style visual effects.

## Run

Requires Node.js.

```powershell
npm start
```

Then open `http://localhost:8080`. Running through localhost lets image tiles and the WebGL CRT curve work together.

## Controls

- `WASD` or arrow keys: move
- `I`: inventory
- `M`: overworld map
- `Enter` or `Space`: use selected inventory item
- `D`: drop selected inventory item
- `R`: restart
- `Esc`: open menu or close inventory
- `` ` `` (backquote): weather and date dev panel

A bedroll lies near the start; picking it up shows a short welcome, and the rules below are learned from the messages when you try to use it. It has two uses, from the inventory:

- **Camp at night:** standing next to water and a tree or rock (any of the 8 surrounding tiles), sleep until dawn. Health rises steadily while you sleep: 8 hours heals half the health you were missing at bedtime (rounded up). Shorter sleeps heal less and longer ones more, so long winter nights heal more.
- **Shelter from a storm:** in the day, in rain, snow or thunder, standing next to a tree is enough; rest until the weather clears, or until nightfall at the latest.

Either way the clock fast-forwards over 5 seconds and you can't act until it's done. It can't be used with an enemy in sight or underground, and you keep it after use. While you carry it, a badge in the corner tells you when you're standing in a spot where it works, and half an hour before sunset you're warned that night is coming.

## Validate

```powershell
npm test
npm run check
```

`npm test` runs the smoke harness for dungeon generation, event emissions, turn processing, camping, fishing and the rest of the game rules. `npm run check` syntax-checks all JavaScript files.

## Performance profiling

Open `http://localhost:8080/?bench` on the machine you want to measure and leave the window in front for about 8 minutes. It plays fixed scenes (day, forest, autumn, rain, snow, fog, night, screen slide, dungeon) with a seeded world and frozen clock, turns the expensive features off one at a time, and shows a table of what each one costs; **Download JSON** saves the results. `?profile` adds the instrumentation without the benchmark: press `F8` for a live overlay of fps and per-section timings, and set `Game.Perf.skip.<feature> = true` in the console (or `Game.Perf.set({noise: true, crt: true})`) to switch features off live. Without either parameter none of this runs.

`node scripts/profile.js` runs the same benchmark in Chrome on this machine via the DevTools protocol and writes a report to `perf-results/`. `--cpu 4` throttles the CPU, `--gpu soft` renders on a software GPU (a rough stand-in for a weak integrated GPU), `--cpuprofile` adds JS CPU profiles per scene; see the top of the script for the rest.

## Weather

The overworld's weather is simulated for Minneapolis–St. Paul (`climate.js`): weather systems pass every few days, driving temperature, dew point, humidity, pressure, wind, cloud, rain, snow, thunder and fog together. It is calibrated against the 1991–2020 normals:

```powershell
node scripts/calibrate-weather.js           # compare simulated months with the normals
node scripts/calibrate-weather.js --write   # refit the calibration tables in climate.js
```

Press `` ` `` in game for the dev panel: set the date and time, fast-forward, lock any weather value (precipitation, snow, clouds, fog, thunder, temperature, wind) or apply a preset, and see the simulated conditions. From the browser console, `Game.Weather.force = 0.6` forces precipitation (add `Game.Weather.forceSnow = 1` for snow, `forceFog = 1` for fog, `forceCover` for cloud cover); `Game.Weather.force = null` returns to the simulated weather.
