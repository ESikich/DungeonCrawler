# Dungeon Durgon

A vanilla JavaScript roguelike dungeon crawler rendered on an HTML canvas with CRT-style visual effects.

## Run

Requires Node.js.

```powershell
npm start
```

Then open `http://localhost:8080`. Running through localhost lets image tiles and the WebGL CRT curve work together.

## Sound mixer

Run `npm start` and open [the game with the live mixer](http://localhost:8080/?mixer), or press backquote in a running game and expand **Live sound mixer**. Drag any slider to hear the change immediately. Collapse the mixer to keep playing with the current balance.

For isolated previews, open [the development mixer](http://localhost:8080/mixer.html). Play several recordings together, then adjust the master, channel, or recording gain. At 100% the game uses its original balance. Previews play the dry recordings. In the game these trims also scale the existing scene levels, fades, and player volumes.

Choose **Save mix** and select the existing project file `sound-mix.js`. Browsers without a file picker download a replacement file. Review and commit `sound-mix.js` with Git.

## Controls

- `WASD` or arrow keys: move
- `Esc` or `I`: the menu (see below)
- `M`: overworld map
- `F`: fish, once you have a fishing pole: beside water, head down to the shore; at the shore, aim a cast
- `L`: catch log, only while fishing (at the shore, or aiming a cast)
- `R`: restart
- `` ` `` (backquote): dev panel: text (weight, size, CRT blur; kept between visits), date and time, weather

### Touch controls

On a phone the game uses a landscape controller layout. Push the stick on the left up, down, left or right to walk; the way you push it further wins. A uses the fishing pole or confirms a choice. B waits during play and backs out of menus. Start begins the game or opens the pack. Select opens the map during play, cycles pack pages, opens tackle while aiming, and opens settings on the title screen.

The settings (volumes, and the controls' layout) are a page of the menu, and O opens them from the title screen. The layout is Auto by default: the phone controls on a phone, the keyboard otherwise, switching to whichever you last used (a laptop with a touchscreen starts on the keyboard). Set it to Keyboard or Touch to keep to one.

To play from a phone on the same Wi-Fi as the computer running the game, open the computer's LAN address on port 8080 in the phone browser.

### Saving

The game saves by itself, in the browser (IndexedDB, so each browser and device keeps its own save): whenever you reach another place, every 20 turns or game hour, and when the page goes out of sight. It never saves mid-battle, asleep, or mid-cast, so it picks up from the last quiet moment. With a save, the start screen offers **Continue** (with the day, level and where you were) or **New game**, which asks again because it replaces the save. Dying ends the run and erases its save.

One save is kept, in `save.js`: each place is its own record, and a save writes only the places touched since the last one. Bump `Game.Save.VERSION` when a change means older saves can't load; the start screen then offers no Continue.

### The menu

Four pages on the walls of a box you stand inside (`screens/menu-screen.js`). `Q` and `E` (or `Tab`, or `[` and `]`) turn the box to the next page, and the pages on either side show at an angle. The menu opens on the page you last left it on.

- **Health & stats:** the hero's portrait, level and XP, strength, agility, accuracy and evasion (shown in red or green, with by how much, when effects, hunger or the cold change them), gold, and effects. Meters for health, energy (tiredness), food (hunger), warmth (cold fills out to the left, hot to the right) and wetness, each with its stage. The marks on each bar are where the stages change.
- **Time & weather:** the time and date, the day as a bar from midnight to midnight with sunrise and sunset marked, the moon's phase, where you are, the weather (clouds, humidity, dew point, pressure, wind and gusts), a compass showing where the wind blows from, and a 5-day forecast: a picture of the weather and the average temperature and a word for each morning, afternoon, evening and night. The forecast reads the weather simulation ahead, so it always comes true.
- **Items & gear:** a slot each for head, body, hands, legs and feet, a square for each of the 18 pack slots, and the item under the cursor described below them. Waders go in the legs slot. Worn gear doesn't take a pack slot, so it can't come off when the pack is full. The same potion, elixir, bomb or thermos of coffee stacks up to 5 in one square, and the same scroll up to 10, with the count in the square's corner. Using one takes one off the stack, dropping drops the whole stack, and with the pack full you can still pick up onto a stack that has room (whatever doesn't fit stays on the ground).
- **Fishing:** shown once you have a fishing pole (until then, turning passes its wall by). The pole; the tackle box (the rig on the line, and how much of each bait and lure is left, with the ones the rig uses outlined), the stringer, what you've kept today, and the catch log (how many of each fish you've caught and the best one). Each current catch takes a pack slot until you earn the stringer. The tackle box frees the slots used by the pole, lures and bait. Cleaned fillets still go in the pack.

On the items page, the arrow keys move the cursor over the gear and the pack. `Enter` uses the item: gear goes on or comes off and the menu stays open; anything else closes it, unless it couldn't be used, in which case the reason shows in its place. `1`-`9` use that pack square and `D` drops. On the other pages, left and right turn the box too. `T` opens the tackle box (so does `Enter` on the fishing page), and `R` twice restarts.

Find a dungeon entrance and defeat the dragon on its deepest floor. The first four dragons drop the fishing pole, tinderbox, stringer and tackle box in that order. Pick up each reward where its dragon fell.

Old Nils sells the sleeping bag for 15 gold and buys cleaned fillets. Defeating every enemy in your first dungeon and collecting their gold always pays for the bag. Taking a direct route to the dragon can leave you a few coins short. With the pole, open the fishing page to dig worms on grass or gather minnows by shallow freshwater. Use the bait from your pack to put it on the line. Use the sleeping bag from the inventory to camp, shelter or nap.

- **Camp at night:** standing next to water and a tree or rock (any of the 8 surrounding tiles), sleep until dawn. Health rises steadily while you sleep: 8 hours heals half the health you were missing at bedtime (rounded up). Shorter sleeps heal less and longer ones more, so long winter nights heal more.
- **Shelter from a storm:** in the day, in rain, snow or thunder, standing next to a tree is enough; rest until the weather clears, or until nightfall at the latest.
- **Nap:** in fair daylight, when you're at least sleepy, standing next to a tree; sleep for 90 minutes.

Each way the clock fast-forwards over 5 seconds and you can't act until it's done. It can't be used with an enemy in sight or underground, and you keep it after use. While you carry it, a badge in the corner tells you when you're standing in a spot where it works, and half an hour before sunset you're warned that night is coming.

## Battles

Walk into a monster to start a battle and take the first action. When monsters reach you on their turn, they finish moving before combat begins. Up to four awake monsters beside you can attack in the opening round. The world waits while you fight.

The dragon on the deepest floor holds its ground. Every third action it draws breath. Its next attack breathes fire for double damage. Guard halves the damage from the flames.

Rats nest along walls and try to flee when you get close. The generator aims for one rat per 13 eligible wall-side floor tiles (up to ten) and one slime per two rooms, rounding up. First-floor packs start alone or in pairs worth up to four challenge points. A rat costs one point and a slime or goblin costs two. A goblin can share a slime's room. Deeper floors can have one stronger inhabitant, and packs of three can appear from depth four. Separate packs can meet during play.

Enemies that spawn in side passages often carry a healing potion or a Scroll of Warding. Rats on the direct route can also drop healing potions. Loot follows the enemy if it moves.

Run `node scripts/dungeon-sim.js` to replay the seeded combat trials. Add `--floors` for 100 first-floor runs, or `--progression 12` for twelve trials at each entry level from 1 through 10. The progression test counts all available XP and separately plays the route to the dragon using found potions and scrolls.

Use `--compare-clears 12` to play three strategies on matching starting seeds. The boss route heads straight for the stairs or dragon. The supply hunter hunts up to two regular enemies per floor when short on healing potions or warding scrolls. The full-clear hero pursues every enemy. All three pick up nearby usable supplies and use the same combat rules.

Add `--seed-offset 100` to repeat the comparison on a fresh batch of seeds.

Use `--compare-healing 4` to run the supply hunter on matching seeds with and without drinking healing potions. Both versions can use scrolls.

The monsters stand at the top right with their health at the top left; you're at the bottom left, seen from behind, with your portrait, level, health and XP. Each round you pick one of four commands (arrows and Enter, or the stick and A; Esc or B goes back), then each monster still standing strikes:

- **Fight:** strike a monster (pick which when there are several). A blow lands 85% of the time, 3% more or less for each point of the striker's accuracy over or under the target's evasion (50% to 98%); 1 in 10 is a critical, for half again.
- **Item:** use a potion, elixir, scroll, bomb or food from the pack. A scroll that carries you or the monsters apart ends the fight. One that can't be used says why and doesn't take the turn.
- **Guard:** the monsters' blows do half this round.
- **Run:** get away 50% of the time, 5% more or less for each point of your agility over or under the quickest monster's, and 15% more for each try (25% to 95%). The monsters then wait two turns before giving chase.

Each round is a turn: effects count down, and the clock, tiredness (as fighting) and hunger move on. With a speed boost you act twice before the monsters do. Win and you get each monster's XP, and its loot lies where it stood.

## XP

Dungeon depth sets an enemy's level when it spawns. On floor 1 a giant rat gives 3 XP, a slime 5, a goblin 8, and a dragon 30. Deeper enemies gain HP, combat stats and XP. XP uses the same multiplier as HP, rounded to the nearest whole point. A floor-10 dragon has 54 HP and gives 43 XP. Returning later or changing kill order preserves the reward. The first level-up costs 65 XP, and each subsequent level costs 38 more than the previous one. This curve applies to all XP sources. Fishing and exploring also give XP:

- **Landing a fish:** 2, plus 1 for every 2 lb (up to 4 more), plus 3 the first time you land its kind. Letting it go still counts.
- **Cleaning a fish:** 1, plus 1 for every 15 minutes it takes (a bluegill 1, the biggest muskie 4).
- **Exploring:** 3 for each overworld screen you reach for the first time (not the one you start on), and 5 the first time you go into a dungeon (not for each floor). Forests and fishing shores give none.

## Tiredness

Tiredness (`tiredness.js`) runs from 0 (rested) to 100 and builds with game time awake, 3 an hour, so it follows the clock wherever you are: a dungeon step (1 minute) costs a fifth of an overworld step (5 minutes). Walking turns count 1.3×, attacking 2×. Being tired slows walking and fighting (waiting isn't slowed): each step takes longer on the clock, so it also tires you more. Outdoors the weather speeds it up: cold below 50 °F (+0.02 per degree, plus +0.01 per mph of wind over 10), heat over 80 °F (+0.03 per degree), and +0.25 in rain or snow unless you're next to a tree, at most 2.5× in all.

| Level | Stage | Effect |
|---|---|---|
| 40 | Sleepy | Shown under the health and level bars; yawns every hour or two; you can nap; steps take 1.1× as long |
| 65 | Tired | Sight −1 at night and underground; steps take 1.25× as long |
| 85 | Exhausted | Sight −2; steps take 1.5× as long; a chance each turn to nod off and lose it, (level − 85) × 0.08% per game minute, not again for 50 minutes |
| 100 | Collapse | You fall asleep where you stand for 4 hours (not with a monster in sight) |

Sleep takes it off per hour: 15 camping at night, 10 napping, 8 sheltering from a storm or collapsed. Extra sleep isn't banked; a short night leaves you partly tired. A mild first day exploring ends just sleepy at sunset.

## Hunger

Hunger (`hunger.js`) runs from 0 (full) to 100 (starving). A run starts at 15. Like tiredness it follows the game clock: 1.25 an hour awake (walking 1.3×, fighting 1.6×) and 0.5 an hour asleep. Wetness speeds up hunger by 10% when damp, 25% when wet, and 50% when soaked. Being cold while awake increases hunger further.

| Level | Stage | Effect |
|---|---|---|
| 40 | Peckish | Shown under the bars; your stomach growls every hour or two; tiredness builds 1.1× as fast |
| 60 | Hungry | STR −1; a night's sleep heals half as much; tiredness builds 1.25× as fast |
| 80 | Ravenous | STR −2; sleep doesn't heal; tiredness builds 1.5× as fast |
| 100 | Starving | STR −3; tiredness builds 1.75× as fast; you lose 1 HP every 20 game minutes awake, but hunger alone never takes your last HP |

A mild first day exploring ends still fed at sunset (about 32), and you wake up nearly peckish.

Eating takes it off. You can't eat below 5.

- **Fish fillets:** 120 per lb, a serving (4 oz, 30) at a time. Raw or cooked; a bluegill makes about 12, a bass about 55. A raw serving has a 15% chance to turn your stomach instead: −3 HP and no good done. Raw fish also heals only 60% as much as cooked.
- **Trail Ration** (found in dungeons): 35, and +5 HP.
- **Sandwich** (from Old Nils): 30, and +8 HP.

## Campfires

Fires are built with a **tinderbox** (`campfire.js`). The second dragon drops it. Until then your fish are eaten raw. Use it outdoors with a tree within 4 steps to build a fire on open grass or sand beside you: pick the square with the arrow keys (the open ones are shaded) and press Enter. It takes 15 minutes, and it won't light in rain or snow.

- A fire burns 2 hours, 3× as fast in rain or snow. Use the tinderbox beside it to add 2 more hours (5 minutes, at most 4 hours left).
- **Cooking:** use a stack of raw fillets while standing next to the fire to cook all of it (5 minutes plus 10 per lb). It joins any cooked stack of the same fish.
- A fire keeps the cold off within 2 steps, for both hunger and tiredness. At night it lights up the ground around it.
- Nobody can walk into it. It stays where you built it when you leave the screen, and burns down while you're away.

Building, adding wood and cooking each play out with a progress bar, 2 game minutes per real second, as the clock runs. Press Esc to stop partway; nothing comes of the time spent (stopped fish stay raw).

## Old Nils

An old angler (`angler.js`) stands on the beach a few steps from where you come down to the water. He fishes one area at a time: an overworld screen, at any shore on it, out in the open or in any forest inside it. He's in the first area you fish and waits there until you talk to him. The first talk is his introduction: a few pages on casting and setting the hook, where and when fish bite, the tackle box and bait, and keeping, cleaning and selling your catch. He stays in that area the rest of the day. After that he's out fishing one day in three, rolled the first time you go down to the water that day, and then he's in the first area you fish, all day, and nowhere else. Walk into him to talk:

- **Any tips?** Four things per talk. First the best cast in reach right now, from the same odds the fish follow: the rig, the spot and what's biting there (and whether the rig you have on is any good). Then the water temperature and the two things that matter most now among wind, barometer, light and rain. Then one more thing: something he hasn't told you lately (a seasonal run, a fish you've never caught that lives here, a closed season, a spot you've fished out, bait running low), or else the next of his years of wisdom. Ask a fourth time and he sends you back to fishing. Talk to him again and he says the same four things until the time of day (night, dawn, morning, afternoon, dusk) or the weather (sky, rain, snow or storm, wind, barometer, ice) changes; then he has a new third thing too.
- **What are you selling?** Live bait by the half dozen (no leeches while the water is under 50 °F), lures, a sleeping bag, a thermos of coffee (−25 tiredness), and a sandwich (−30 hunger).
- **Want to buy some fish?** He pays what your fillets are worth, one stack at a time or all at once.

Deeper forests have denser trees and more shelter from wind, rain and snow. Crossing a chunk takes as much walking time as one parent tile. The forest clock runs one game minute per real second at every depth, day and night, and deeper cover favors bobcats at night.

## Validate

```powershell
npm test
npm run check
```

`npm test` runs the smoke harness for dungeon generation, event emissions, turn processing, camping, fishing, hunger and cooking, and the rest of the game rules. `npm run check` syntax-checks all JavaScript files.

## Performance profiling

Open `http://localhost:8080/?bench` on the machine you want to measure and leave the window in front for about 8 minutes. It plays fixed scenes (day, forest, autumn, rain, snow, fog, night, screen slide, dungeon) with a seeded world and frozen clock, turns the expensive features off one at a time, and shows a table of what each one costs; **Download JSON** saves the results. `?profile` adds the instrumentation without the benchmark: press `F8` for a live overlay of fps and per-section timings, and set `Game.Perf.skip.<feature> = true` in the console (or `Game.Perf.set({noise: true, crt: true})`) to switch features off live. Without either parameter none of this runs.

`node scripts/profile.js` runs the same benchmark in Chrome on this machine via the DevTools protocol and writes a report to `perf-results/`. `--cpu 4` throttles the CPU, `--gpu soft` renders on a software GPU (a rough stand-in for a weak integrated GPU), `--cpuprofile` adds JS CPU profiles per scene; see the top of the script for the rest.

The camera sweep walks a seeded section through natural weather, a thunderstorm and snow with fog. It verifies coverage of every tile and records the path, frame intervals, a Chrome trace and a CPU profile. The phone runner uses the connected Android device and the game tab described in `scripts/phone-play.js`.

```powershell
node scripts/phone-play.js --camera-sweep --label pixel
node scripts/profile.js --camera-sweep --label desktop-touch
node scripts/profile.js --camera-sweep --desktop-layout --label desktop
```

For before-and-after flame charts, pass the two CPU profile filenames from the same layout to `python scripts/route-flamechart.py before.cpuprofile after.cpuprofile walking.svg`. Keep each profile beside its matching `.trace.json`. The chart aligns samples to the slowest walking callback in each recording.

## Weather

The overworld's weather is simulated for Minneapolis–St. Paul (`climate.js`): weather systems pass every few days, driving temperature, dew point, humidity, pressure, wind, cloud, rain, snow, thunder and fog together. It is calibrated against the 1991–2020 normals:

```powershell
node scripts/calibrate-weather.js           # compare simulated months with the normals
node scripts/calibrate-weather.js --write   # refit the calibration tables in climate.js
```

Press `` ` `` in game for the dev panel: set the date and time, fast-forward, lock any weather value (precipitation, snow, clouds, fog, thunder, temperature, wind) or apply a preset, and see the simulated conditions. From the browser console, `Game.Weather.force = 0.6` forces precipitation (add `Game.Weather.forceSnow = 1` for snow, `forceFog = 1` for fog, `forceCover` for cloud cover); `Game.Weather.force = null` returns to the simulated weather.
