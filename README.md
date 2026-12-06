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

## Validate

```powershell
npm test
npm run check
```

`npm test` runs the smoke harness for dungeon generation, event emissions, namespace aliases, and turn processing. `npm run check` syntax-checks all JavaScript files.

## Weather

The overworld's weather is simulated for Minneapolis–St. Paul (`climate.js`): weather systems pass every few days, driving temperature, dew point, humidity, pressure, wind, cloud, rain, snow, thunder and fog together. It is calibrated against the 1991–2020 normals:

```powershell
node scripts/calibrate-weather.js           # compare simulated months with the normals
node scripts/calibrate-weather.js --write   # refit the calibration tables in climate.js
```

Press `` ` `` in game for the dev panel: set the date and time, fast-forward, lock any weather value (precipitation, snow, clouds, fog, thunder, temperature, wind) or apply a preset, and see the simulated conditions. From the browser console, `Game.Weather.force = 0.6` forces precipitation (add `Game.Weather.forceSnow = 1` for snow, `forceFog = 1` for fog, `forceCover` for cloud cover); `Game.Weather.force = null` returns to the simulated weather.
