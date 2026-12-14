# Performance profiling

Open `http://localhost:8080/?bench` on the machine you want to measure and leave the window in front for about 8 minutes. It plays fixed scenes (day, forest, autumn, rain, snow, fog, night, screen slide, dungeon) with a seeded world and frozen clock, turns the expensive features off one at a time, and shows a table of what each one costs; **Download JSON** saves the results. `?profile` adds the instrumentation without the benchmark: press `F8` for a live overlay of fps and per-section timings, and set `Game.Perf.skip.<feature> = true` in the console (or `Game.Perf.set({noise: true, crt: true})`) to switch features off live. Without either parameter none of this runs.

`node scripts/profile.js` runs the same benchmark in Chrome on this machine via the DevTools protocol and writes a report to `perf-results/`. `--cpu 4` throttles the CPU, `--gpu soft` renders on a software GPU (a rough stand-in for a weak integrated GPU), `--cpuprofile` adds JS CPU profiles per scene; see the top of the script for the rest.

The camera sweep walks a seeded section through natural weather, a thunderstorm and snow with fog. It verifies coverage of every tile and records the path, frame intervals, a Chrome trace and a CPU profile. The phone runner uses the connected Android device and the game tab described in `scripts/phone-play.js`.

```powershell
node scripts/phone-play.js --camera-sweep --label pixel
node scripts/profile.js --camera-sweep --label desktop-touch
node scripts/profile.js --camera-sweep --desktop-layout --label desktop
```

For before-and-after flame charts, pass the two CPU profile filenames from the same layout to `python scripts/route-flamechart.py before.cpuprofile after.cpuprofile walking.svg`. Keep each profile beside its matching `.trace.json`. The chart aligns samples to the slowest walking callback in each recording.

See the [phone frame-drop investigation](tasks/phone-overworld-frame-drops.md) for device setup and measurements.
