# Performance profiling

Run `npm start` and open `http://localhost:8080/?bench` on the machine you want to measure. Use a separate browser profile if you have a run you want to keep. Benchmark scenes start new games and can replace the save for that origin. Leave the window in front for about eight minutes. The benchmark measures seeded scenes with individual features switched off and reports the difference from each baseline. Choose **Download JSON** to save the results.

For live timings, open `?profile` and press `F8`. The handheld layout opens the overlay automatically. Set `Game.Perf.skip.<feature> = true` to disable a feature, or call `Game.Perf.set({noise: true, crt: true})` to disable that pair.

`node scripts/profile.js` serves the checkout on a free local port, launches Chrome or Edge with a temporary profile and writes its report to `perf-results/`. Set `CHROME_PATH` to the browser executable if discovery fails. Use Node.js 22 or newer for the profiling runners, which use the global WebSocket client. Pass `--cpu 4` to throttle the CPU, `--gpu soft` for software rendering, or `--cpuprofile` for per-scene CPU profiles.

The camera sweep walks a seeded section through natural weather, a thunderstorm and snow with fog. It verifies that the viewport showed every tile and records the path, frame timing summary, Chrome trace and CPU profile. The phone runner uses the connected Android device and the game tab described in `scripts/phone-play.js`.

```powershell
node scripts/phone-play.js --camera-sweep --label pixel
node scripts/profile.js --camera-sweep --label desktop-touch
node scripts/profile.js --camera-sweep --desktop-layout --label desktop
```

For before-and-after flame charts, pass the two CPU profile filenames from the same layout to `python scripts/route-flamechart.py before.cpuprofile after.cpuprofile walking.svg`. Keep each profile beside its matching `.trace.json`. The chart aligns samples to the slowest walking callback in each recording.

See the [phone frame-drop investigation](tasks/phone-overworld-frame-drops.md) for device setup and measurements.
