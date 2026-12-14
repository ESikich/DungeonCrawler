# Task: frame drops on the phone while walking the overworld

On the Pixel 6, walking around overworld screens and sliding between them
drops frames: about 46–52 fps, with a frame over 34 ms every second or so.
Forests, the dungeon, the stairs fade and battles hold close to 60. Find
what costs the frames on overworld screens, fix it, and show the fix with
before and after numbers from the phone.

## What's known (2026-12-12)

- **The CRT scanline change (`ca2e424`) is not the cause.** The same
  touch-driven playthrough was run twice on three versions: before it
  (`6107a2e`), with it, and with a cheaper 9-read blur (since dropped).
  Walking outdoors measured 50.6–52.7 fps on all three, with 134–169 frames
  over 20 ms per run. The shader canvas size (800×700 against 1079×945) made
  no difference, and neither did the blur.
- **Standing still is fine.** The `?bench` scenes (day, rain, night, dungeon)
  hold 60 fps with no slow frames on the phone. The drops come with
  movement. A Chrome trace of standing in rain showed the GPU main thread
  (`CrGpuMain`) busy about 12–13 ms of each 16.7 ms frame, so the phone has
  little headroom even when still.
- **By screen**, from `scripts/phone-play.js` (one run, no trace):

  | on screen | fps  | p95 ms | frames > 34 ms |
  |-----------|------|--------|----------------|
  | overworld | 52.5 | 33.4   | 7 in 3.2 s     |
  | slide     | 59.6 | 16.7   | 1 in 4.3 s     |
  | forest    | 59.5 | 16.7   | 2 in 43 s      |
  | dungeon   | 59.5 | 16.7   | 1 in 3.3 s     |
  | battle    | 60.0 | 16.7   | 0 in 9 s       |

  The overworld numbers rest on only ~3 s of frames; see step 1.

## Measuring on the phone

### Setup

1. The phone has Wireless debugging on (Developer options) and adb on this PC
   is connected to it: `adb devices` lists it. adb is at
   `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe\platform-tools\adb.exe`
   (the script finds it there, or set `ADB`). The port changes every time
   Wireless debugging is turned on: `adb mdns services` shows the current
   one, then `adb connect <ip:port>`. If the phone isn't paired, ask the
   user for the "Pair device with pairing code" address and code, then
   `adb pair <ip:port> <code>`.
2. `npm start` on this PC (serves the working tree on port 8080).
3. On the phone, Chrome open at `http://<this PC's LAN address>:8080/` (it
   was `http://10.10.0.5:8080/`), in front, with the screen on. The user
   holds it sideways. The game must be in the handheld layout, with the
   stick and buttons showing. If it isn't, one tap on the phone's screen
   brings it back.
4. The user has other tabs open in Chrome on the phone. Only attach to the
   game tab; the script picks the tab on port 8080.

### Running

```
node scripts/phone-play.js            # 2 playthroughs, a table each
node scripts/phone-play.js --runs 3 --label before
node scripts/phone-play.js --runs 1 --trace   # also a Chrome trace of the walk
```

Each playthrough reloads the page (bypassing the cache, so it gets the
working tree as it is now) and starts a seeded new game: summer noon, clear,
the clock frozen, nothing saved. It walks a fixed route with the on-screen
stick, takes the stairs into the first dungeon and walks there, then reloads
back to the title screen. Results go to `perf-results/` (git-ignored):
a JSON per invocation, and a `.trace.json` per run with `--trace` (about
180 MB; open it at https://ui.perfetto.dev).

The table splits frames by what was on screen (overworld, slide, forest,
shore, stairs, dungeon, battle, notice), so compare like with like. The
summary line says whether the layout held, how many slides there were, how
often the player went into a forest or shore and how deep, and how many
battles there were.

### Keeping it representative (the user asked for this)

- **Touch only, never key events.** A `keydown` sent over DevTools is a
  trusted keyboard press, and `src/core/globals.js` then drops the handheld layout:
  no controls, and no quarter turn when the phone is upright. The whole run
  then measures a different layout, and the user is left with a sideways
  screen. `phone-play.js` only touches the stick and the A button.
- **Check the layout held.** The script reads the layout and the shader
  canvas size before and after each run. Discard any run where it reports
  `CHANGED`.
- **Not `?profile`.** Its panel covers the stick (touches could toggle its
  feature buttons), and it costs frame time.
- **Know what was walked.** Walking into a tree zooms into a forest, and
  doing it again inside one goes deeper ("forest inception"). A dungeon
  monster that reaches the player starts a battle. Both happened on the
  current route; see step 1.
- **Don't compare frame rates from traced runs.** Tracing slows the phone:
  a traced run read 46.5 fps on the overworld where untraced runs read
  about 52. Use traces to find causes, and untraced runs for numbers.
- The frame rate is capped at 60, so "60 fps" doesn't show headroom. Count
  the frames over 20 ms and 34 ms instead.

## Steps

1. **Make the route stay on the overworld.** Right now most of the walk ends
   up inside forests (6 times into one, three deep, in a single run). That
   left only ~3 s of overworld frames, too few to compare fixes. Change
   `OVERWORLD_ROUTE` in `scripts/phone-play.js` so every leg is open ground
   that crosses a screen edge. Either plan each leg from `Game.world.grid`
   (walkable tiles, no `tree` tiles, out to the edge), or place the player
   on a clear row as setup before a leg, while the recorder is paused
   (`window.__phonePlay.on = false`). Never place the player mid-measurement.
   Aim for at least 15 s of `overworld` frames and several slides per run,
   with no `forest` rows.
   For the dungeon, keep battles out of the numbers. Either clear the floor's
   monsters as setup after entering, or skip the dungeon walk; it already
   holds 60. Monsters are ECS entities; see `src/gameplay/monsters.js` and
   `tests/battle.test.js`.
2. **Baseline.** `node scripts/phone-play.js --runs 3 --label baseline`.
   Note the overworld and slide rows.
3. **Find the cost.** Two tools, both on the phone:
   - Feature switches, without `?profile`: `Game.Perf.set({shadows: true})`
     turns cast shadows off, and so on. `Game.Perf.FEATURES` lists them:
     shadows, sway, clouds, cssFilters, cssOverlays, crt, noise, hud, ….
     Add a `--off a,b` option to the script that calls `Game.Perf.set`
     after the seeded game starts, then run each likely feature off in turn.
     The overworld draws what forests don't (or draws much more of it), so
     that difference is a good place to start.
   - A trace (`--trace`) of the walk. In Perfetto, look at the long frames:
     is the renderer's main thread busy (JS, painting), or `CrGpuMain` (GPU
     commands, the canvas upload to the CRT shader, compositing)? An
     earlier phone slowdown in this project was GPU-side, with the main
     thread at ~3 ms a frame, so check the GPU before guessing.
4. **Fix it.** Keep the look: a fix that changes what's on screen needs the
   user's OK.
5. **Show it.** `node scripts/phone-play.js --runs 3 --label after`, and put
   the before and after overworld and slide rows side by side in the report.
   Run `npm test` and `npm run check` as well. An occasional world-gen
   assertion failure in `npm test` is normal: rerun it.

## Files

- `scripts/phone-play.js`: the playthrough and frame recorder (this task).
- `src/ui/profiler.js`: `Game.Perf`: feature switches, bench scenes,
  `setupScene`.
- `scripts/profile.js`: the same benchmark in desktop Chrome (no phone).
- `src/core/globals.js` (`autoHandheld`, `use`): why key events change the layout.
- `src/ui/mobile-controls.js`: how the stick reads touches.
