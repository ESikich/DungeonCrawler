# Player guide

## Controls

- `WASD` or arrow keys: move
- `Space` waits one turn.
- `Esc` or `I`: the menu (see below)
- `M`: overworld map
- `F`: fish, once you have a fishing pole: beside water, head down to the shore; at the shore, aim a cast
- Press `T` outdoors to gather bait or open your tackle box.
- `L`: catch log, only while fishing (at the shore, or aiming a cast)
- `R` immediately starts a new run during play. In the menu, press it twice to restart.
- `` ` `` (backquote): dev panel: text (weight, size, CRT blur; kept between visits), date and time, weather

### Touch controls

On a phone the game uses a landscape controller layout. Push the stick on the left up, down, left or right to walk; the way you push it further wins. A uses the fishing pole or confirms a choice. B waits during play and backs out of menus. Start begins the game or opens the pack. Select opens the map during play, cycles pack pages, opens tackle while aiming, and opens settings on the title screen.

Phones and tablets switch to the keyboard layout when you use a physical keyboard or mouse. Tap the screen to restore the handheld controls. A touchscreen computer with a mouse or trackpad keeps the keyboard layout.

To play from a phone on the same Wi-Fi as the computer running the game, open the computer's LAN address on port 8080 in the phone browser.

## Saving

The game saves by itself, in the browser (IndexedDB, so each browser profile and site address keeps its own save, including the port): whenever you reach another place, every 20 turns or game hour, and when the page goes out of sight. It never saves mid-battle, asleep, or mid-cast, so it picks up from the last quiet moment. With a save, the start screen offers **Continue** (with the day, level and where you were) or **New game**, which asks again because it replaces the save. Dying ends the run and erases its save.

## The starting cottage

Visit Mara in the cottage near the starting area. Stand beside her and press `F` or handheld A to talk. Finish her introduction to unlock talents before your first dungeon. Later, choose **Reset all talents** to recover every spent point. The first reset costs 5 gold and each subsequent reset costs 5 more.

Use `Enter` or handheld A beside the bed to sleep until dawn at night or take a 90-minute nap during the day. You can also sit by a chair, table or couch to pass 15 minutes awake. Use raw fillets in front of a lit hearth to cook them. With a tinderbox you can light a cold hearth. If you can both sit and light the hearth from your square, the game offers a choice.

## The menu

Press `Q` and `E` (or `Tab`, or `[` and `]`) to turn between menu pages. The menu opens on the page you last left it on.

- **Talents.** Finish Mara’s introduction in the cottage to receive a point and open the Talents page. Each level after the first earns another point, including levels earned before meeting her. Each tree takes ten points to master. Warrior has a short bash path and a longer guard path. Rogue opens with three choices, including a poison path with three ranks in Poisoned Blade. Mage starts with Firebolt and Sear, then splits into fire and frost. Badges show purchased ranks, and the selected icon describes the next rank. Each rank costs one point. After spending five points in a tree and meeting either listed prerequisite, you can buy its capstone. Use the arrows or stick to select an icon and Enter or A to buy a rank. With a mouse, select the icon and click Learn or Upgrade. Active abilities appear in battle commands, and passive upgrades apply automatically.

- **Settings.** Adjust music, ambient sounds and sound effects independently. Up and Down select a channel. Left and Right change its volume in steps of 10%. From the title screen, press `O` or handheld Select to open these settings.

- **Health & stats:** the hero's portrait, level and XP, strength, agility, accuracy and evasion (shown in red or green, with by how much, when effects, hunger or the cold change them), gold, and effects. Meters for health, energy (tiredness), food (hunger), warmth (cold fills out to the left, hot to the right) and wetness, each with its stage. The marks on each bar are where the stages change.
- **Time & weather:** the time and date, the day as a bar from midnight to midnight with sunrise and sunset marked, the moon's phase, where you are, the weather (clouds, humidity, dew point, pressure, wind and gusts), a compass showing where the wind blows from, and a 5-day forecast: a picture of the weather and the average temperature and a word for each morning, afternoon, evening and night. The forecast summarizes the simulated weather for each period.
- **Items & gear:** a slot each for head, body, hands, legs and feet, a square for each of the 18 pack slots, and the item under the cursor described below them. Waders go in the legs slot. Worn gear doesn't take a pack slot, so it can't come off when the pack is full. The same potion, elixir, bomb or thermos of coffee stacks up to 5 in one square, and the same scroll up to 10, with the count in the square's corner. Using one takes one off the stack, dropping drops the whole stack, and with the pack full you can still pick up onto a stack that has room (whatever doesn't fit stays on the ground).
- **Fishing:** available from the start for gathering worms and minnows. Once you have a pole, the page also shows your rig, bait and lures, stringer, daily catch, and personal records. Whole catches go on the stringer from your first fishing trip. Press K during catch review to carry them home. Press T to choose rigs or gather bait. Left or Right switches to storage, where you can review the stringer or move pack items into and out of a tackle box you own. Cleaned fillets still go in the pack.

On the items page, the arrow keys move the cursor over the gear and the pack. `Enter` uses the item: gear goes on or comes off and the menu stays open; anything else closes it, unless it couldn't be used, in which case the reason shows in its place. `1`-`9` use that pack square and `D` drops. Use Q and E to change pages while selecting talent icons. `T` opens the tackle box (so does `Enter` on the fishing page), and `R` twice restarts.

## Dungeon rewards and camping

When you first enter a dungeon, your level sets its maximum depth for the rest of the run. A level-1 hero can reach the first dragon on the entrance floor. The first three dragons drop the fishing pole, tinderbox and tackle box in that order. Pick up each reward where its dragon fell. Return to Mara after the first dragon for a hint about the second reward.

Nils sells the sleeping bag for 15 gold and buys cleaned fillets. Defeating every enemy in your first dungeon and collecting their gold always pays for the bag. Taking a direct route to the dragon can leave you a few coins short. Open the fishing page to gather worms or minnows outdoors, even before finding the pole. Damp grass and open freshwater improve your haul. Use the bait from your pack to put it on the line. Use the sleeping bag from the inventory to camp, shelter or nap.

- **Camp at night:** standing next to water and a tree or rock (any of the 8 surrounding tiles), sleep until dawn. Health rises steadily while you sleep: 8 hours heals half the health you were missing at bedtime (rounded up). Shorter sleeps heal less and longer ones more, so long winter nights heal more.
- **Shelter from a storm:** in the day, in rain, snow or thunder, standing next to a tree is enough; rest until the weather clears, or until nightfall at the latest.
- **Nap:** in fair daylight, when you're at least sleepy, standing next to a tree; sleep for 90 minutes.

Each way the clock fast-forwards over 5 seconds and you can't act until it's done. It can't be used with an enemy in sight or underground, and you keep it after use. While you carry it, a badge in the corner tells you when you're standing in a spot where it works, and half an hour before sunset you're warned that night is coming.

## Battles

Walk into a monster or step beside an awake enemy to start a battle with the first action. When monsters reach you on their turn, they finish moving before combat begins. Up to four awake monsters beside you can attack in the opening round. The world waits while you fight.

Goblins alternate a knife jab with two lighter slashes. Each slash can hit or miss independently. Rats bite harder while another rat is fighting beside them. Slimes try to drain you every other turn, recovering half the damage they deal, rounded up.

Watch what the larger foes do between hits. Guard when a spider anchors its web to stop its next lunge completely. Guard after an orc raises its axe to soften the cleave. A skeleton starts with its shield raised, halving weapon damage until it bashes. Spells can get through its shield. A cave troll sweeps, smashes, then spends a turn pulling its club free. A berserker hits harder as soon as its health falls to half or less.

The dragon on the deepest floor holds its ground. A first-floor dragon has 60 HP. Fighting through side passages first gives you chances to collect healing potions and warding scrolls for the lair. Every third action it draws breath. Its next attack breathes fire for double damage. Guard halves the damage from the flames.

Rats nest along walls and try to flee when you get close. The generator aims for one rat per 13 eligible wall-side floor tiles (up to ten) and one slime per two rooms, rounding up. First-floor enemies start alone or in pairs. Each first-floor pack costs up to four challenge points. A rat costs one point and a slime or goblin costs two. A goblin can share a slime's room. Some first floors have a three-point skeleton in place of the goblin. It favors the approach to the exit and can have a rat beside it. Deeper floors can have one stronger inhabitant, and packs of three can appear from depth four. Separate packs can meet during play.

Enemies that spawn in side passages often carry a healing potion or a Scroll of Warding. Rats on the direct route can also drop healing potions. Loot follows the enemy if it moves.

The monsters stand at the top right with their health at the top left. You're at the bottom left, seen from behind, with your portrait, level, health and XP. Your battle commands include your learned talents alongside the four basic actions below. Use arrows and Enter, or the stick and A, to choose an action and target. Esc or B backs out of target selection. Each surviving monster then takes its turn.

- **Fight:** strike a monster (pick which when there are several). A blow lands 85% of the time, 3% more or less for each point of the striker's accuracy over or under the target's evasion (50% to 98%); 1 in 10 is a critical, for half again.
- **Item:** use a potion, elixir, scroll, bomb or food from the pack. A scroll that carries you or the monsters apart ends the fight. One that can't be used says why and doesn't take the turn.
- **Guard:** the monsters' blows do half this round.
- **Run:** get away 50% of the time, 5% more or less for each point of your agility over or under the quickest monster's, and 15% more for each try (25% to 95%). The monsters then wait two turns before giving chase.

Each round is a turn: effects count down, and the clock, tiredness (as fighting) and hunger move on. With a speed boost you act twice before the monsters do. Win and you get each monster's XP, and its loot lies where it stood.

## XP

Dungeon depth sets an enemy's level when it spawns. On floor 1 a giant rat gives 3 XP, a slime 5, a goblin 8, and a dragon 30. Deeper enemies gain HP, combat stats and XP. XP uses the same multiplier as HP, rounded to the nearest whole point. A floor-10 dragon has 86 HP and gives 43 XP. Returning later or changing kill order preserves the reward. The first level-up costs 65 XP, and each subsequent level costs 38 more than the previous one. Each level adds 10 maximum HP, 1 strength and 1 accuracy. Even levels also add 1 agility. This curve applies to all XP sources. Fishing and exploring also give XP:

- **Landing a fish:** 2, plus 1 for every 2 lb (up to 4 more), plus 3 the first time you land its kind. Letting it go still counts.
- **Cleaning a fish:** 1, plus 1 for every 15 minutes it takes (a bluegill 1, the biggest muskie 4).
- **Exploring:** 3 for each overworld screen you reach for the first time (not the one you start on), and 5 the first time you go into a dungeon (not for each floor). Forests and fishing shores give none.

## Tiredness

Tiredness (`src/gameplay/tiredness.js`) runs from 0 (rested) to 100 and builds with game time awake, 3 an hour, so it follows the clock wherever you are: a dungeon step (1 minute) costs a fifth of an overworld step (5 minutes). Walking turns count 1.3×, attacking 2×. Being tired slows walking and fighting (waiting isn't slowed): each step takes longer on the clock, so it also tires you more. Hunger, body heat and wetness affect how quickly tiredness builds. Wearing waders also makes walking and fighting more tiring.

| Level | Stage | Effect |
|---|---|---|
| 40 | Sleepy | Shown under the health and level bars; yawns every hour or two; you can nap; steps take 1.1× as long |
| 65 | Tired | Sight −1 at night and underground; steps take 1.25× as long |
| 85 | Exhausted | Sight −2; steps take 1.5× as long; a chance each turn to nod off and lose it, (level − 85) × 0.08% per game minute, not again for 50 minutes |
| 100 | Collapse | You fall asleep where you stand for 4 hours (not with a monster in sight). In a battle you collapse even with foes around. The monsters keep moving while you're out: one that reaches you starts a battle and strikes first. Asleep in a battle, your turns pass until the 4 hours are up, so you will likely die |

Sleep takes it off per hour: 15 camping at night, 10 napping, 8 sheltering from a storm or collapsed. Extra sleep isn't banked; a short night leaves you partly tired. A mild first day exploring ends just sleepy at sunset.

## Hunger

Hunger (`src/gameplay/hunger.js`) runs from 0 (full) to 100 (starving). A run starts at 15. Like tiredness it follows the game clock: 1.25 an hour awake (walking 1.3×, fighting 1.6×) and 0.5 an hour asleep. Wetness speeds up hunger by 10% when damp, 25% when wet, and 50% when soaked. Being cold while awake increases hunger further.

| Level | Stage | Effect |
|---|---|---|
| 40 | Peckish | Shown under the bars; your stomach growls every hour or two; tiredness builds 1.1× as fast |
| 60 | Hungry | STR −1; a night's sleep heals half as much; tiredness builds 1.25× as fast |
| 80 | Ravenous | STR −2; sleep doesn't heal; tiredness builds 1.5× as fast |
| 100 | Starving | STR −3; tiredness builds 1.75× as fast; you lose 1 HP every 20 game minutes awake, and you starve to death if you don't eat |

A mild first day exploring ends still fed at sunset (about 32), and you wake up nearly peckish.

Eating takes it off. You can't eat below 5.

- **Fish fillets:** 120 per lb, a serving (4 oz, 30) at a time. Raw or cooked; a bluegill makes about 12, a bass about 55. A raw serving has a 15% chance to turn your stomach instead: −3 HP and no good done. Raw fish also heals only 60% as much as cooked.
- **Trail Ration** (found in dungeons): 35, and +5 HP.
- **Sandwich** (from Nils): 30, and +8 HP.

## Warmth and wetness

Check both meters under **Health & stats**. Wading can soak you in a single step. Waders keep water out while you cross the shallows. Rain and snow also wet you, and wet clothes chill you more in the wind. Forest cover, shelter on the downwind side of a tree or rock, and warmth from a fire can change how the same weather feels.

Cold increases hunger while awake. Both cold and heat increase fatigue, and freezing or overheating reduces strength. At the most extreme stage you lose 1 HP per 20 game minutes awake, down to a minimum of 1 HP. Dry off by a fire when cold, or seek shade or water when hot.

## Campfires

Fires are built with a **tinderbox** (`src/gameplay/campfire.js`). The second dragon drops it. A lit cottage hearth can cook fish even before you find the tinderbox. Use the tinderbox outdoors with a tree within 4 steps to build a fire on open grass or sand beside you: pick the square with the arrow keys (the open ones are shaded) and press Enter. It takes 15 minutes, and wet weather requires forest cover deep enough to shelter the fire.

- A fire burns 2 hours, 3× as fast when exposed to rain or snow. Use the tinderbox beside it to add 2 more hours (5 minutes, at most 4 hours left).
- **Cooking:** use a stack of raw fillets while standing next to the fire to cook all of it (5 minutes plus 10 per lb, up to 40 minutes). It joins any cooked stack of the same fish.
- A fire warms you up to four steps away. Stand closer for more warmth. At night it lights up the ground around it.
- Nobody can walk into it. It stays where you built it when you leave the screen, and burns down while you're away.

Building, adding wood and cooking each play out with a progress bar, 2 game minutes per real second, as the clock runs. Press Esc to stop partway; nothing comes of the time spent (stopped fish stay raw).

For casting, catch review and ice fishing, see the [fishing guide](fishing.md).

## Nils

An old angler (`src/gameplay/angler.js`) stands on the beach a few steps from where you come down to the water. He fishes one area at a time: an overworld screen, at any shore on it, out in the open or in any forest inside it. He's in the first area you fish and waits there until you talk to him. The first talk is his introduction: a few pages on casting and setting the hook, where and when fish bite, the tackle box and bait, and keeping, cleaning and selling your catch. He stays in that area the rest of the day. After that he's out fishing one day in three, rolled the first time you go down to the water that day, and then he's in the first area you fish, all day, and nowhere else. Walk into him to talk:

- **Any tips?** Four things per talk. First the best cast in reach right now, from the same odds the fish follow: the rig, the spot and what's biting there (and whether the rig you have on is any good). Then the water temperature and the two things that matter most now among wind, barometer, light and rain. Then one more thing: something he hasn't told you lately (a seasonal run, a fish you've never caught that lives here, a closed season, a spot you've fished out, bait running low), or else the next of his years of wisdom. Ask a fourth time and he sends you back to fishing. Talk to him again and he says the same four things until the time of day (night, dawn, morning, afternoon, dusk) or the weather (sky, rain, snow or storm, wind, barometer, ice) changes; then he has a new third thing too.
- **What are you selling?** Live bait by the half dozen (no leeches while the water is under 50 °F), lures, a stringer (8 gold), a sleeping bag, waders, a skinning knife, tip-ups, a thermos of coffee (−25 tiredness), and a sandwich (−30 hunger).
- **Want to buy some fish?** He pays what your fillets are worth, one stack at a time or all at once.

## Forests

Luna sells a forest pass at the boundary for 30 gold. Pay once for the run. Walk into a tree to enter its forest patch. Cross a patch to emerge on that side of the parent tile, or enter a thicket to go deeper. At her camp, Luna sells a skinning knife, buys fur and makes leather armor for three leather and two fur. Bring her one whole pelt each from a bear, wolf, coyote and bobcat for a trail torch that marks your way back.

Deeper forests have denser trees and more shelter from wind, rain and snow. Crossing a chunk takes as much walking time as one parent tile. The forest clock runs one game minute per real second at every depth, day and night, and deeper cover favors bobcats at night.
