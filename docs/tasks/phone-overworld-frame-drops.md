# Task: frame drops on the phone while walking the overworld

**Status as of 2026-12-15.** After long audio files were split and silent
ambience released, the last recorded untraced Pixel 6 overworld walk held
60 fps with no frame over 20 ms. Limiting the cottage climate calculation
to one day fixed the long slide stall, and starting a run happens behind a
loading screen that stays up until the GPU has caught up.

## Measurements before the audio changes

`scripts/phone-play.js`, 6 untraced runs alternating `ac9dab6^` (old) and
`ac9dab6` (new) on 2026-12-15, skin 29.5–34.7 °C, layout held in every run.
Overworld about 31 s and slides about 4.3 s per run:

| on screen | fps       | p95 ms | frames > 20 ms | frames > 34 ms | max ms     |
|-----------|-----------|--------|----------------|----------------|------------|
| overworld | 59.4–59.8 | 16.8   | 5–12           | 1–5            | 50.0–66.8  |
| slide     | 58.1–58.8 | 16.8   | 4–7            | 0–1            | 33.4–50.1  |
| dungeon   | 59.9      | 16.8   | 0              | 0              | 17.1       |

For comparison, 2026-12-12 (one run): overworld 52.5 fps, p95 33.4 ms,
7 frames over 34 ms in 3.2 s.

The handheld camera sweep (`--camera-sweep`-style daylight walk over all 425
tiles of a seeded screen, `perf-results/pixel-blended-shadows.json` and
`pixel-eased-daylight.json`) reads 59.8–60.0 fps walking, p99 16.8 ms.

### What fixed it (2026-12-12 to 2026-12-15)

- `b1bcde3` tree-shadow blur in WebAssembly
- `9f83040` world-space cloud samples reused, walking-step shadows prefetched
- `301a18c` offscreen tree sway skipped, only changed canopy shadows redrawn
- `9ed2471` offscreen water skipped, fixed ripple values cached
- `3251731` ground-layer canvas copies batched when a screen is built
- `e75a0d5` the screens beside the player prepared in idle time
- `ac9dab6` slide shadows cached per screen, HUD panel and swaying sprites cached
- `scripts/phone-play.js` now plans each leg across open ground to a screen
  edge (no forests), clears the dungeon's monsters before walking there, and
  takes `--off a,b` to switch `Game.Perf` features off for a run

### Older findings that still hold

- **The CRT scanline change (`ca2e424`) was not the cause**, and neither was
  the shader canvas size (800×700 against 1079×945) or the blur.
- **The GPU is the tight side.** A trace of standing in rain on 2026-12-12
  showed the GPU main thread (`CrGpuMain`) busy 12–13 ms of each 16.7 ms
  frame. Trace the GPU before guessing at a CPU cause.
- On the desktop bench (`perf-results/lowhang.md`, 4x CPU throttle) a day
  screen spends about 6 ms of JS a frame. The biggest parts are the
  post-processing pass (about 2.8 ms, 2.2 ms of it the CRT upload), sway and
  shadows (about 1.3 ms each). They are drawing costs, not data layout.

### Follow-up measurements

- **Found (2026-12-15): the hitches were audio loading.** In traces of the
  walk, 24 of 25 frames over 34 ms came while sounds were decoding. The first
  touch fetched and decoded about 30 files at once. Background threads
  decoding for 0.5–1.5 s each crowded out the GPU thread, and each finished
  decode handed its samples to the main thread in one 40–55 ms task. A
  3-minute stereo song is about 70 MB decoded.
  - Music is now built in 12-second parts (`scripts/build-sound-loops.js`,
    `Game.SoundMusic`), one decoded ahead of the one playing, joined end to
    end. Joins measure as accurate as the codec elsewhere. An
    `<audio>` element was tried first: Chrome on Android then shows a
    "playing" media notification and takes audio focus, so it was dropped.
  - Sound now starts when a touch ends (Chrome doesn't allow it on
    touchstart). Before, the first touch's sound was lost until the next one.
  - The walk had also drifted to night (see the clock note below), loading
    the night sounds mid-walk. With these fixes, a traced run had 2 frames
    over 34 ms, both in the first second; untraced: overworld 59.9 fps,
    0 frames over 34 ms, slides 60 fps.
  - The long ambience loops are built in parts too and run round and
    round, and a loop stops (letting go of its samples) 30 s after it falls
    silent, starting again somewhere new when it's turned up. With that, a
    traced walk had no frames over 34 ms at all, and untraced the overworld
    held 60 fps with no frame over 20 ms.
- **Slide stall: the cottage's climate, fixed (2026-12-15).** The second lost
  in the slide scene was the cottage's climate. A new game sets it at the
  start date, the bench then moves the clock to July 1, and the first draw
  of the cottage worked out the room a minute at a time over those 182 days,
  with a weather lookup every 5 minutes (about 1 s on the phone).
  `Game.Cottage.climate` now never works back more than a day (the room
  forgets within one: it starts at the outdoor temperature a day before),
  and looks the weather up once an hour, easing between. A day is 24 lookups,
  so the per-frame catch-up (`keepUp`) is gone. What remains at the start of
  the scene (200–570 ms) is the new game and its first frame.
- **Starting a run: behind a loading screen (2026-12-15).** Building the
  run and drawing its first frame took 200–300 ms. Confirming on the start
  screen now shows "Loading..." for two frames, then builds the run (New
  game: 60–110 ms on the phone; Continue loads), then a `loading` screen
  over the game draws it unseen and warms the next screens (up to 400 ms),
  with the clock held. That left a 50–150 ms frame about 0.1 s after the
  game showed, in about half the runs: no script ran in it (Long Animation
  Frames). A trace showed the renderer's main thread idle, waiting on a
  GPU busy with first-time work (new canvas buffers, slower submits). So
  the loading screen now draws the game unseen every frame and closes only
  once two frames in a row come within 25 ms (at most 1.5 s). Phone, 3 New
  game and 3 Continue runs: the stall now lands under "Loading..." (66–83 ms
  on Continue), and no frame after the game shows is over 34 ms (Continue:
  none over 17 ms). "Loading..." is up about 0.3–0.5 s in all. The bench's
  `setupScene` doesn't go through the start screen, so the bench still
  includes the build.
- **CRT upload: not it.** Tried 2026-12-15: `texSubImage2D` into texture
  storage kept at the canvas size, against `texImage2D` every frame (A/B
  switched per run with `phone-play.js --eval`). No gain, so it was not kept:
  - Untraced, alternating image, sub, sub, image, image, sub: overworld
    59.3–59.7 fps in both. The four runs without a fight had
    19 frames over 20 ms and 1 over 34 ms in 74 s with `image`, and 26 and 7
    in 68 s with `sub` (most in the last, hottest run).
  - Traced pair (phone at 37.5–39.9 °C): `CrGpuMain` busy 698 ms/s
    with `image` against 702 ms/s with `sub`, `CrRendererMain` 354 against 358.
    The GPU thread is about 70% busy while walking, so it's still the tight
    side, but the upload call isn't what fills it.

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
4. The runner attaches to the first page whose URL contains `:8080/`, so
   keep just one matching tab open. Its games never save (`setupScene` turns
   saving off until the next reload), so the saved run on the phone is kept.

### Running

```
node scripts/phone-play.js            # 2 playthroughs, a table each
node scripts/phone-play.js --runs 3 --label before
node scripts/phone-play.js --runs 1 --trace   # also a Chrome trace of the walk
```

Each playthrough reloads the page (bypassing the cache, so it gets the
working tree as it is now) and starts a seeded new game at summer noon in
clear weather. The real-time clock is stopped, but each step still moves it
5 minutes, so the script sets it back to noon before every leg (before
2026-12-15 it didn't, and a walk ran on to past midnight). It walks a fixed route with the on-screen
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
  monster that reaches the player starts a battle. The route avoids
  forests, and fights can't start in test runs: `Game.Perf.setupScene`
  stubs `Game.Battle.begin` (as it freezes the clock), and `phone-play.js`
  clears monsters and animals before each leg. Forest or battle frames get
  their own rows if they ever show up.
- **Don't compare frame rates from traced runs.** Tracing slows the phone:
  a traced run read 46.5 fps on the overworld where untraced runs read
  about 52. Use traces to find causes, and untraced runs for numbers.
- The frame rate is capped at 60, so "60 fps" doesn't show headroom. Count
  the frames over 20 ms and 34 ms instead.

## Steps (what's left)

1. **Show it.** Alternate before and after runs (A B B A A B, one run each
   with `--runs 1`), since the phone heats up over a session. Compare the
   overworld and slide rows, mainly frames over 20 ms and 34 ms: walking is
   already capped at 60 fps, so fps won't show a gain.
2. Keep the look: a fix that changes what's on screen needs the user's OK.
   Run `npm test` and `npm run check` as well. An occasional world-gen
   assertion failure in `npm test` is normal: rerun it.

## Files

- `scripts/phone-play.js`: the playthrough and frame recorder (this task).
- `src/ui/profiler.js`: `Game.Perf`: feature switches, bench scenes,
  `setupScene`.
- `scripts/profile.js`: the same benchmark in desktop Chrome (no phone).
- `src/core/globals.js` (`autoHandheld`, `use`): why key events change the layout.
- `src/ui/mobile-controls.js`: how the stick reads touches.
