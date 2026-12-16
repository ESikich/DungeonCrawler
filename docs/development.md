# Development

Run these commands from the repository root.

## Overworld terrain experiment

### Resume the parked session

On the `experiment/overworld-terrain-training` branch, run `npm run terrain-dashboard`, open the dashboard on port 8092, and click **Resume training**. This workspace already has the paused session. For a fresh checkout, the branch includes a copy at update 11,924 with 159 active maps and 1,227 recorded picks. Restore it before starting the server:

```powershell
$runDir = 'perf-results/overworld-terrain/continuous-8092'
New-Item -ItemType Directory -Force -Path $runDir | Out-Null
if (!(Test-Path "$runDir/board.sqlite")) {
    Copy-Item 'experiments/overworld-terrain/checkpoints/board-11924.sqlite' "$runDir/board.sqlite"
}
```

**Training style** curates the four-map board, fresh neural gallery, blind comparisons, and live training batches. The board checks the starting sketch and the final constrained terrain. **Grass plains** requires 255–400 grass tiles on a 425-tile map, including a connected meadow of at least 170 tiles, with at most 25 freshwater tiles and no ocean. **Ponds** requires 10–119 freshwater tiles and no ocean. One enclosed body must hold at least 60% of the water, cover at least ten water tiles, and contain a 2×2 patch. **Coastlines** requires at least 85 land tiles and a connected ocean of at least 64 tiles touching the map edge, with at least ten land-facing tile edges. Ambiguous maps are available under **All terrain**. Each style keeps its own blind comparison tally. The shared live model continues from its current weights using eligible active picks, and waits when there are none.

The live NN draws ordinary terrain in two passes after its first layout-aware training update. It samples scattered tiles from the sketch, then feeds those tiles back into the CNN to complete their surroundings. Nearby tiles share some random variation within each terrain class, so a stand of trees or a stretch of bank can extend across several squares. In each eight-map training batch, four examples practice each pass. The live loss also measures local water coverage in 3×3 and 7×7 windows straddling the banks in picked maps, counting a bridge deck as water beneath the crossing. The sketch supplies bridge locations and their immediately adjacent tiles, cave entrances and section borders. Existing head-to-head tests retain the sampling method of their frozen checkpoint.

Open **Blind head-to-head** to compare one fresh neural map with one fresh game map per vote. Both pass the terrain constrainer and use the same CRT renderer. Both maps have the same landmark types, with independently drawn positions and randomized sides. The test saves a snapshot of the current model so ongoing training can continue while votes accumulate for that update. **Test latest model** starts a new tally at the latest update. Comparison votes leave the four-map board, training bin and Elo alone.

**Play current model** opens the game in a new tab and starts at a cottage on a validated neural map. The tab uses a snapshot of the live trainer weights for the entire playtest, including when training is paused. Crossing an overworld border generates terrain from the same snapshot. If the model cannot fit a section's fixed borders and landmarks, the game uses its native terrain there and reports that in the message log. Forests, shores and dungeon interiors use their usual generators. Closing the tab ends the playtest.

Each four-map board includes two returning picks and two fresh maps when at least two saved picks have the landmark types drawn for the deal. Dungeon entrances and starter cottages appear on every map in a comparison or on none of them. Cottage sites must pass the game's doorstep, fishing-bank, bridge and cave-route checks. **Deal new four** draws another landmark set and keeps all saved picks. With fewer saved picks, fresh maps fill the remaining places. The live model gallery always draws fresh worlds. Section coordinates are uniform from −32 through 5 on each axis to cover inland terrain and the east and south coasts. Each slot keeps the first draw that passes the terrain checks, including naturally similar maps. Neural maps keep the seed's sketch and draw the hidden tiles from the live network's predicted probabilities. The batch benchmark uses its original fixed sampling scheme for comparable scores.

Open the [continuous training board](http://127.0.0.1:8092) after starting `npm run terrain-dashboard`. Click a map to save the displayed terrain as a training target and replace that card. Each deal independently chooses an original, horizontal, vertical, or double flip of the tile grid before the game draws sprites and applies the CRT effect. Cave mouths move as upright 3-by-3 landmarks. A vertical flip is skipped if it would break the terrain checks at the new location. The view follows the card into full size and stays stable on reload. The saved terrain and Elo belong to the underlying map. Card captions and full-size views use only the seed, keeping picks blind. **Full size** opens the native 800 × 544 game render with the outdoor CRT shader. **Clear all** removes any returning picks currently on the board from the training bin and deals four cards from the updated pool. The two returning maps are drawn without replacement, with twice the draw weight for each 400-point Elo advantage. Fresh draws balance game and neural sources. Each map appears only once on the board. Open **Random samples from the live model** to browse four fresh, full-resolution generations. **Generate four more** uses the current continuous trainer weights and leaves the picking board and saved picks alone.

Neural draws go through the game's isolated-water cleanup. The board redraws a slot if the resulting terrain changes a sketch hint or fails the water, bridge or cave-access checks. The same checks apply to game draws and to the generator examples used for base training. The live trainer starts with a checkpoint trained on validated sections. Each live update draws eight examples with replacement from the active training bin. Training continues when the tab closes and waits when the bin is empty. Each map's sampling weight is its pick count multiplied by 2 raised to the power of (Elo minus 1500) / 400. Clearing a returning map removes all of its weight from future batches. The dashboard shows picks since the current training run began, including repeat picks and picks later removed from the bin. The checkpoint stores the starting totals so pausing or reopening the dashboard preserves the tally. Fresh NN wins counts votes for a newly generated neural map out of all votes on boards offering at least one fresh neural map. This tally starts when picks-only training is enabled. **Pause training** saves the optimizer and weights. Picks and cards are saved together on each click, and weights are checkpointed every 12 updates in `perf-results/overworld-terrain/continuous-8092/board.sqlite`. Reopening the board resumes that session. The earlier finite runs and preference search are under **Batch training and map inspector**.

Each blind pick records three pairwise Elo wins for the favorite. Every comparison uses the ratings from before the click, the usual 400-point Elo scale and a K of 32 divided across the three opponents. Four equal ratings give the favorite 16 points and cost each opponent about 5.33 points. Ratings follow a map while it stays on the board and when it returns from the bin. New maps and picks saved before Elo start at 1500. Clear all and individual removals record no comparisons. The training bin lists active maps by Elo, using pick count and then recency to break ties.

To steer generation by example, click **Like this map** on any neural output, including an adjusted preview. In **Liked maps**, click **Find similar maps**. The search uses the current checkpoint and sketch settings on 64 new worlds. It tries the ordinary fill and a fill with tile odds adjusted toward a liked example. It compares terrain coverage, patch boundaries, coarse layout, and landmark presence, then returns up to eight distinct worlds that pass the water, bridge, and cave checks. Click a result to like it and search again, or click a saved thumbnail to remove it. Likes persist in the browser at the dashboard address.

Run `npm run terrain-dashboard` and open [the local dashboard](http://127.0.0.1:8092). Select a batch sample and scrub or play its training timeline. The **Forest odds**, **Water odds**, and **Rock odds** sliders update the final sample maps immediately. A setting of 2× doubles the model's relative odds for that terrain on unknown tiles. **Score these worlds** checks the adjusted maps on the same seeds. The results table shows the settings used for the scored run.

Open **Run settings** to change the distance between sketch hints, choose fresh worlds, or set the evaluation count. With automatic sizing, reusing worlds retains the displayed count. Fresh batches use 16 worlds for sampling or 128 for training evaluation. **Train model** also applies the training budget, learning rate, bridge weight, and isolated-water penalty. The bridge weight increases the training loss on hidden tiles touching bridges. Training and scoring require Python with PyTorch and NumPy. Set `TERRAIN_PYTHON` to a Python executable if needed. Dashboard runs write to `perf-results/overworld-terrain/`.

The experiment fills ordinary terrain on 25 × 17 overworld sections. The sketch supplies the matched border, cave footprint, bridge tiles, and by default one terrain sample every four tiles in each direction. Grass shades share one class. The dashboard scores hidden tiles and checks whole maps for isolated lake tiles, a single valid bridge span where a bridge exists, and an escape route from each cave. The comparison uses the same sketches and held-out seeds for both the network and nearest-tile fill.

To score the bundled checkpoint from the command line, run `python experiments/overworld-terrain/train.py --evaluate`. The training split contains 512 distinct world seeds. The default evaluation uses the next 128. Half the sample indices preferentially select sections with caves. Use `--test-start 2000` to evaluate another batch.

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
