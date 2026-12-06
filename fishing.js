/** =========================
 *  Fishing - what bites, where and when.
 *
 *  In a shore chunk (Game.Forest.enterShore) the fishing pole casts to a
 *  tile up to RANGE away. A cast waits up to MAX_WAIT game minutes for a
 *  bite; the better the odds, the sooner one comes. Each species has a bite
 *  rate (bites per hour) that multiplies together:
 *
 *    habitat   - what's on the tile cast to (weeds, rocks, lily pads, reeds
 *                or open water; two it likes beat one), a little of what's
 *                around it, the edges of cover and drop-offs in the bottom
 *    depth     - each species keeps to a band of depth (tile.depth)
 *    water     - lake, or the colder big water of the ocean
 *    water temperature - its comfort range; the water follows the season,
 *                lagging the air, nudged by the last few days' weather; in
 *                summer it's colder down deep (the cold-water fish's refuge);
 *                lakes freeze over in winter (then it's ice fishing, and each
 *                fish's winter activity counts instead)
 *    light     - night, dawn, day and dusk from the sun's real altitude,
 *                and moonlight at night
 *    weather   - cloud (low-light feeders love overcast), wind chop, rain,
 *                and the barometer: falling pressure ahead of a front turns
 *                fish on, clear skies behind a cold front shut them down
 *    runs      - seasonal runs (fall salmon; in spring suckers, pike after
 *                ice-out, crappie in the shallows, walleye after their spawn)
 *    pressure  - a spot fished hard slows down (and the water a tile or two
 *                around it), recovering over hours
 *
 *  A bite picks a species by its share of the total rate, then a size, and
 *  the fish may still get away (big ones more often). A landed fish waits in
 *  Game.state.catch (uiMode 'catch'; the first of its kind shows a field
 *  guide page first) for the player to keep it or let it go (decide);
 *  Minnesota's rules (Game.FishingRules: seasons, size rules, daily limits)
 *  or a full bag can leave only letting it go. Eat them to heal; each has a
 *  gold value; the catch log (Game.state.fishLog) keeps counts and personal
 *  bests of everything landed.
 *
 *  Depth is in tiles (see Game.WaterFeatures shapeBottom); FEET_PER_DEPTH
 *  turns it into feet for the player.
 *
 *  The numbers are tuned with scripts/fishing-sim.js (npm run fishing-sim),
 *  which fishes generated shores through a simulated year and checks catch
 *  rates, the species mix, the daily and weather curves, what spots are
 *  worth, and fish sizes against Minnesota-like targets. Run it after
 *  changing anything here.
 *  ========================= */

Game.Fishing = (function() {
    'use strict';

    const RANGE = 4;              // tiles, as the crow flies
    const MAX_WAIT = 30;          // game minutes a cast waits for a bite
    const FEET_PER_DEPTH = 3;
    const RATE_SCALE = 0.30;      // overall bites per hour, tuned so a good spot at a good time bites in minutes
    const LAND_MINUTES = 8;       // landing a fish, unhooking it and baiting up again
    const LOST_MINUTES = 3;       // baiting up again after one gets away
    // Cleaning a fish: minutes = 3 + 4·√lb, times how fiddly the kind is
    // (pike and muskie have Y-bones to cut around; bullheads and burbot are
    // skinned; carp and suckers are bony). A bluegill takes about 5 minutes,
    // a 2 lb walleye 9, a 4 lb pike 17.
    const CLEAN_FUSS = {pike: 1.7, muskie: 1.5, burbot: 1.4, bullhead: 1.4, carp: 1.5, sucker: 1.5};
    const FILLET_YIELD = 0.4;     // share of a fish's weight that ends up as fillets
    const RAW_HEAL = 0.6;         // raw fillets heal this share of what cooked ones would
    const SERVING_LB = 0.5;       // eating fillets: a serving at a time
    const CLEAN_MINUTES_PER_SECOND = 2;   // cleaning plays out at this many game minutes per real second
    const PRESSURE_HALF_LIFE = 240;   // minutes for a fished-out spot to recover halfway

    // Habitat keys: the layers of Game.WaterFeatures, and 'open' for bare water.
    // Light: activity at night, dawn, day and dusk (1 = ordinary).
    // temp: comfortable water temperature (°F) and how far from it they stay active.
    // ice: how active they stay under the ice (cold-water feeders keep biting).
    // cloud/chop/rain: how much overcast, wind on the water and rain help (negative: hurt).
    // front: how strongly the barometer moves them (0-1).
    // edge: how much they favour cover beside open water (0-0.6); structure: drop-offs (0-0.7);
    // shy: how much bright midday sun on shallow water puts them off (0-1).
    // runs: [from, to, boost] in day of year.
    // size: median length (in), its spread (log-normal), and the longest; ws: the
    // species' standard-weight curve, log10 grams = ws[0] + ws[1] * log10 mm.
    // food: how good to eat (healing); value: gold [base, per lb].
    const SPECIES = [
        {id: 'bluegill', name: 'Bluegill', abundance: {lake: 1.0, ocean: 0},
            habitat: {lilyPad: 1.5, weeds: 1.3, reeds: 1.0, rock: 0.6, open: 0.3}, depth: {peak: 1.5, spread: 2.2}, edge: 0.45, structure: 0, shy: 0.45,
            temp: {opt: 72, tol: 18}, ice: 0.75, light: {night: 0.2, dawn: 1.1, day: 0.8, dusk: 1.2},
            cloud: -0.1, chop: -0.2, rain: 0, front: 0.35,
            size: {inches: 6.9, spread: 0.167, max: 11}, ws: [-5.374, 3.316], food: 1.1, value: [2, 6], color: 'cyan',
            desc: 'A sunfish with a dark gill flap. Hangs around weeds and lily pads.'},
        {id: 'pumpkinseed', name: 'Pumpkinseed', abundance: {lake: 0.45, ocean: 0},
            habitat: {lilyPad: 1.4, weeds: 1.3, reeds: 1.1, rock: 0.5, open: 0.25}, depth: {peak: 1.3, spread: 2}, edge: 0.1, structure: 0, shy: 0.45,
            temp: {opt: 72, tol: 18}, ice: 0.45, light: {night: 0.2, dawn: 1.1, day: 0.8, dusk: 1.2},
            cloud: -0.1, chop: -0.2, rain: 0, front: 0.35,
            size: {inches: 5.6, spread: 0.100, max: 10}, ws: [-5.179, 3.237], food: 1.0, value: [2, 6], color: 'orange',
            desc: 'A bright little sunfish with an orange belly and a red spot on its gill.'},
        {id: 'largemouth', name: 'Largemouth Bass', abundance: {lake: 0.22, ocean: 0},
            habitat: {lilyPad: 1.6, weeds: 1.4, reeds: 1.1, rock: 0.7, open: 0.3}, depth: {peak: 2, spread: 2.5}, edge: 0.5, structure: 0.15, shy: 0.6,
            temp: {opt: 74, tol: 17}, ice: 0.2, light: {night: 0.35, dawn: 1.4, day: 0.6, dusk: 1.5},
            cloud: 0.35, chop: 0.1, rain: 0.15, front: 0.5,
            size: {inches: 13.0, spread: 0.210, max: 24}, ws: [-5.528, 3.273], food: 0.9, value: [6, 4], color: 'green',
            desc: 'A big-mouthed ambusher that waits under lily pads and weeds.'},
        {id: 'bullhead', name: 'Black Bullhead', abundance: {lake: 0.32, ocean: 0},
            habitat: {reeds: 1.2, lilyPad: 1.0, weeds: 0.8, open: 0.7, rock: 0.3}, depth: {peak: 1.5, spread: 2.5}, edge: 0, structure: 0, shy: 0.6,
            temp: {opt: 75, tol: 18}, ice: 0.2, light: {night: 1.7, dawn: 0.9, day: 0.3, dusk: 1.2},
            cloud: 0.1, chop: 0, rain: 0.3, front: 0.2,
            size: {inches: 10.3, spread: 0.133, max: 16}, ws: [-5.015, 3.085], food: 0.6, value: [1, 2], color: 'brown',
            desc: 'A whiskered little catfish of muddy shallows. Bites best at night.'},
        {id: 'perch', name: 'Yellow Perch', abundance: {lake: 0.9, ocean: 0.12},
            habitat: {weeds: 1.4, rock: 0.9, open: 0.7, lilyPad: 0.6, reeds: 0.4}, depth: {peak: 3, spread: 3}, edge: 0.05, structure: 0.2, shy: 0.4,
            temp: {opt: 68, tol: 18}, ice: 1.3, light: {night: 0.1, dawn: 1.3, day: 0.75, dusk: 1.3},
            cloud: 0, chop: 0, rain: 0, front: 0.5,
            size: {inches: 8.3, spread: 0.200, max: 16}, ws: [-5.386, 3.23], food: 1.2, value: [3, 8], color: 'yellow',
            desc: 'Yellow with dark bars, in schools along the weed edges. Good eating.'},
        {id: 'crappie', name: 'Black Crappie', abundance: {lake: 0.45, ocean: 0},
            habitat: {weeds: 1.3, rock: 0.8, lilyPad: 0.7, open: 0.6, reeds: 0.5}, depth: {peak: 3, spread: 3}, edge: 0.45, structure: 0.3, shy: 0.9,
            temp: {opt: 64, tol: 18}, ice: 0.65, light: {night: 0.9, dawn: 1.2, day: 0.5, dusk: 1.6},
            cloud: 0.3, chop: -0.1, rain: 0, front: 0.55, runs: [[120, 160, 1.8]],
            size: {inches: 9.8, spread: 0.150, max: 17}, ws: [-5.618, 3.345], food: 1.2, value: [4, 8], color: 'gray',
            desc: 'A speckled panfish with papery lips. Feeds at dusk on the weed edges.'},
        {id: 'pike', name: 'Northern Pike', abundance: {lake: 0.3, ocean: 0.05},
            habitat: {weeds: 1.6, reeds: 1.1, lilyPad: 1.0, rock: 0.5, open: 0.5}, depth: {peak: 3, spread: 3}, edge: 0.38, structure: 0.15, shy: 0.4,
            temp: {opt: 65, tol: 20}, ice: 0.7, light: {night: 0.2, dawn: 1.3, day: 0.9, dusk: 1.2},
            cloud: 0.1, chop: 0.2, rain: 0, front: 0.6, runs: [[104, 135, 1.8]],
            size: {inches: 22.0, spread: 0.233, max: 49}, ws: [-5.437, 3.096], food: 0.9, value: [8, 3], color: 'green',
            desc: 'Long, toothy and fast. Strikes from the edge of the weeds.'},
        {id: 'muskie', name: 'Muskellunge', abundance: {lake: 0.022, ocean: 0},
            habitat: {weeds: 1.6, rock: 1.0, open: 0.6, lilyPad: 0.6, reeds: 0.4}, depth: {peak: 4, spread: 3}, edge: 0.6, structure: 0.35, shy: 0.5,
            temp: {opt: 70, tol: 15}, ice: 0.1, light: {night: 0.4, dawn: 1.0, day: 0.8, dusk: 1.3},
            cloud: 0.2, chop: 0.3, rain: 0.1, front: 0.8,
            size: {inches: 39.0, spread: 0.177, max: 57}, ws: [-5.595, 3.13], food: 0.8, value: [40, 3], color: 'gold', rarity: 'epic',
            desc: 'The fish of ten thousand casts: huge, wary and very rare.'},
        {id: 'walleye', name: 'Walleye', abundance: {lake: 0.55, ocean: 0.2},
            habitat: {rock: 1.6, open: 1.0, weeds: 0.9, lilyPad: 0.3, reeds: 0.3}, depth: {peak: 4.5, spread: 3}, edge: 0.25, structure: 0.15, shy: 1.0,
            temp: {opt: 66, tol: 16}, ice: 0.48, light: {night: 1.0, dawn: 1.6, day: 0.3, dusk: 1.8},
            cloud: 0.6, chop: 0.5, rain: 0.1, front: 0.5, runs: [[110, 145, 1.4]],
            size: {inches: 15.0, spread: 0.253, max: 34}, ws: [-5.453, 3.18], food: 1.3, value: [8, 6], color: 'gold', rarity: 'rare',
            desc: "Minnesota's state fish. Glassy eyes made for low light; feeds on rocky bottoms at dawn and dusk."},
        {id: 'smallmouth', name: 'Smallmouth Bass', abundance: {lake: 0.3, ocean: 0.15},
            habitat: {rock: 1.8, open: 0.7, weeds: 0.8, lilyPad: 0.3, reeds: 0.3}, depth: {peak: 3.5, spread: 3}, edge: 0.2, structure: 0.2, shy: 0.5,
            temp: {opt: 67, tol: 17}, ice: 0.15, light: {night: 0.2, dawn: 1.1, day: 1.0, dusk: 1.2},
            cloud: 0.1, chop: 0.2, rain: 0, front: 0.4,
            size: {inches: 14.4, spread: 0.150, max: 23}, ws: [-5.329, 3.2], food: 0.9, value: [6, 4], color: 'brown',
            desc: 'A bronze bass of rocky shallows and drop-offs. Fights hard.'},
        {id: 'rockbass', name: 'Rock Bass', abundance: {lake: 0.5, ocean: 0.05},
            habitat: {rock: 1.8, weeds: 0.7, open: 0.3, lilyPad: 0.3, reeds: 0.3}, depth: {peak: 2.5, spread: 2.5}, edge: 0.25, structure: 0.2, shy: 0.4,
            temp: {opt: 68, tol: 18}, ice: 0.25, light: {night: 0.5, dawn: 1.0, day: 0.9, dusk: 1.1},
            cloud: 0, chop: 0, rain: 0, front: 0.35,
            size: {inches: 7.5, spread: 0.117, max: 14}, ws: [-4.827, 3.037], food: 0.9, value: [2, 5], color: 'red',
            desc: 'A stocky, red-eyed sunfish that lives among the rocks.'},
        {id: 'cisco', name: 'Cisco', abundance: {lake: 0.12, ocean: 0.6},
            habitat: {open: 1.4, rock: 0.5, weeds: 0.2, lilyPad: 0.05, reeds: 0.05}, depth: {peak: 8, spread: 3.5, cold: 3.5, coldBelow: 48}, edge: 0, structure: 0.2, shy: 0.3,
            temp: {opt: 52, tol: 12}, ice: 0.8, light: {night: 0.6, dawn: 1.0, day: 0.8, dusk: 1.1},
            cloud: 0, chop: 0, rain: 0, front: 0.2,
            size: {inches: 12.7, spread: 0.117, max: 20}, ws: [-5.4, 3.2], food: 1.0, value: [3, 5], color: 'cyan',
            desc: 'A silvery cold-water fish (tullibee) that schools in deep water.'},
        {id: 'burbot', name: 'Burbot', abundance: {lake: 0.12, ocean: 0.3},
            habitat: {rock: 1.5, open: 1.0, weeds: 0.3, lilyPad: 0.05, reeds: 0.05}, depth: {peak: 10, spread: 3.5, cold: 5}, edge: 0.1, structure: 0.4, shy: 0.8,
            temp: {opt: 45, tol: 10}, ice: 1.2, light: {night: 2.0, dawn: 0.35, day: 0.06, dusk: 0.6},
            cloud: 0.2, chop: 0, rain: 0, front: 0.1,
            size: {inches: 20.3, spread: 0.150, max: 36}, ws: [-5.8, 3.2], food: 1.0, value: [4, 3], color: 'brown',
            desc: 'An eel-like cod (eelpout) of cold, deep water. Bites at night, mostly in winter.'},
        {id: 'laketrout', name: 'Lake Trout', abundance: {lake: 0.03, ocean: 0.4},
            habitat: {rock: 1.4, open: 1.3, weeds: 0.2, lilyPad: 0.05, reeds: 0.05}, depth: {peak: 9, spread: 4, cold: 3.5, coldBelow: 48}, edge: 0.1, structure: 0.5, shy: 0.5,
            temp: {opt: 48, tol: 9}, ice: 1.0, light: {night: 0.3, dawn: 1.2, day: 1.0, dusk: 1.1},
            cloud: 0.1, chop: 0.1, rain: 0, front: 0.3,
            size: {inches: 23.8, spread: 0.167, max: 45}, ws: [-5.681, 3.246], food: 1.1, value: [12, 4], color: 'gray', rarity: 'rare',
            desc: 'A big, spotted char of cold, deep water.'},
        {id: 'coho', name: 'Coho Salmon', abundance: {lake: 0, ocean: 0.11},
            habitat: {open: 1.4, rock: 0.8, weeds: 0.3, lilyPad: 0.05, reeds: 0.05}, depth: {peak: 5, spread: 4}, edge: 0.1, structure: 0.2, shy: 0.6,
            temp: {opt: 52, tol: 10}, ice: 0.3, light: {night: 0.3, dawn: 1.4, day: 0.8, dusk: 1.2},
            cloud: 0.2, chop: 0.2, rain: 0.1, front: 0.3, runs: [[245, 295, 4.5]],
            size: {inches: 21.6, spread: 0.133, max: 37}, ws: [-5.0, 3.0], food: 1.1, value: [12, 4], color: 'red', rarity: 'rare',
            desc: 'A silver salmon that crowds in close to shore for its fall run.'},
        {id: 'chinook', name: 'Chinook Salmon', abundance: {lake: 0, ocean: 0.035},
            habitat: {open: 1.4, rock: 0.8, weeds: 0.2, lilyPad: 0.05, reeds: 0.05}, depth: {peak: 6, spread: 4}, edge: 0.1, structure: 0.2, shy: 0.6,
            temp: {opt: 52, tol: 10}, ice: 0.3, light: {night: 0.3, dawn: 1.4, day: 0.7, dusk: 1.2},
            cloud: 0.2, chop: 0.2, rain: 0.1, front: 0.3, runs: [[235, 285, 2.5]],
            size: {inches: 28.2, spread: 0.150, max: 44}, ws: [-5.2, 3.1], food: 1.1, value: [20, 4], color: 'red', rarity: 'epic',
            desc: 'The king salmon: the biggest and strongest, with a late-summer run.'},
        {id: 'sturgeon', name: 'Lake Sturgeon', abundance: {lake: 0.012, ocean: 0.016},
            habitat: {open: 1.2, rock: 1.0, weeds: 0.4, lilyPad: 0.1, reeds: 0.1}, depth: {peak: 6, spread: 4}, edge: 0, structure: 0.3, shy: 0.3,
            temp: {opt: 60, tol: 18}, ice: 0.3, light: {night: 1.3, dawn: 1.0, day: 0.7, dusk: 1.1},
            cloud: 0.1, chop: 0, rain: 0.1, front: 0.2,
            size: {inches: 44.7, spread: 0.167, max: 76}, ws: [-5.95, 3.25], food: 0.8, value: [60, 2], color: 'gray', rarity: 'epic',
            desc: 'An armoured giant older than the dinosaurs. Can live for a century.'},
        {id: 'carp', name: 'Common Carp', abundance: {lake: 0.21, ocean: 0},
            habitat: {reeds: 1.3, lilyPad: 1.0, weeds: 1.0, open: 0.7, rock: 0.3}, depth: {peak: 2, spread: 3}, edge: 0.1, structure: 0, shy: 0.3,
            temp: {opt: 75, tol: 18}, ice: 0.1, light: {night: 0.8, dawn: 1.0, day: 0.9, dusk: 1.0},
            cloud: 0, chop: 0, rain: 0.2, front: 0.2,
            size: {inches: 22.5, spread: 0.183, max: 44}, ws: [-4.8, 3.0], food: 0.5, value: [1, 1], color: 'yellow',
            desc: 'A big, invasive bottom-feeder. Pulls hard, tastes muddy.'},
        {id: 'sucker', name: 'White Sucker', abundance: {lake: 0.35, ocean: 0.1},
            habitat: {rock: 1.2, open: 1.0, weeds: 0.6, reeds: 0.4, lilyPad: 0.3}, depth: {peak: 3, spread: 3.5}, edge: 0.1, structure: 0.2, shy: 0.3,
            temp: {opt: 62, tol: 18}, ice: 0.2, light: {night: 0.8, dawn: 1.0, day: 0.8, dusk: 1.0},
            cloud: 0, chop: 0, rain: 0.1, front: 0.1, runs: [[95, 140, 2.5]],
            size: {inches: 15.6, spread: 0.133, max: 22}, ws: [-5.1, 3.1], food: 0.6, value: [1, 1], color: 'white',
            desc: 'A bony bottom-feeder that runs up the shallows in spring.'}
    ];
    const BY_ID = {};
    SPECIES.forEach(s => { BY_ID[s.id] = s; });

    // The field guide page the first catch of each kind shows: where it
    // lives and how to fish for it, and how it eats. When it bites comes
    // from its numbers (see whenItBites), so the guide matches the odds.
    const GUIDE = {
        bluegill: {where: 'Shallow weeds and lily pads, often in loose schools. A small worm or jig under a bobber.',
            eating: 'Excellent: sweet, flaky white fillets. A fish-fry favourite.'},
        pumpkinseed: {where: 'Weedy shallows close to shore, around lily pads and reeds. Fish it like a bluegill.',
            eating: 'Very good, like bluegill, if small.'},
        largemouth: {where: 'Under lily pads, in thick weeds and along weed edges in warm, shallow water.',
            eating: 'Fair. Most anglers let the big ones go.'},
        bullhead: {where: 'Muddy, weedy shallows and reeds. Finds food by smell: a worm on the bottom.',
            eating: 'Good from cold water in spring; muddy-tasting in summer.'},
        perch: {where: 'Schools along weed edges and over rocks, a little deeper than sunfish.',
            eating: 'Excellent: some of the best eating in the state.'},
        crappie: {where: 'Weed edges and deeper weeds in schools; moves shallow in late spring.',
            eating: 'Excellent: mild, white and flaky.'},
        pike: {where: 'Waits in ambush at the edges of weed beds and reeds; bites hard right after the ice goes out.',
            eating: 'Good, firm and white, but full of Y-bones.'},
        muskie: {where: 'Big weed beds and rocky points. Huge and wary: thousands of casts for one.',
            eating: 'Almost always released: a fish of a lifetime.'},
        walleye: {where: 'Rocky bottoms, drop-offs and deeper water.',
            eating: 'The best there is: mild, sweet white fillets.'},
        smallmouth: {where: 'Rocks and drop-offs, weedy rocks best. Fights hard.',
            eating: 'Good, but most anglers release them.'},
        rockbass: {where: 'Among rocks in shallow to middle depths. Takes small baits readily.',
            eating: 'Decent, like a big sunfish.'},
        cisco: {where: 'Deep, cold, open water in schools. Comes shallow when the surface is cold: spring, late fall and under the ice.',
            eating: 'Good, especially smoked.'},
        burbot: {where: 'Deep, cold, rocky bottoms; comes shallow only in the cold of winter.',
            eating: "Surprisingly good: boiled, it's called poor man's lobster."},
        laketrout: {where: 'Deep, cold water and rocky reefs. Comes in shallow when the surface is cold, in spring and fall.',
            eating: 'Very good, rich and oily; great smoked.'},
        coho: {where: 'Open water near shore. Crowds in close for its fall run, September into October.',
            eating: 'Excellent: rich orange fillets.'},
        chinook: {where: 'Open, cold water; comes near shore late in summer for its run. Big, strong and rare.',
            eating: 'Excellent.'},
        sturgeon: {where: 'Deep open water and rocky bottoms; feeds along the bottom.',
            eating: 'Protected: catch-and-release only.'},
        carp: {where: 'Warm, weedy shallows and reeds, rooting in the mud. Pulls hard.',
            eating: 'Poor: bony and muddy.'},
        sucker: {where: 'Rocky and open bottoms; runs up the shallows in spring.',
            eating: 'Bony, but good smoked or pickled.'}
    };

    /**
     * When species `sp` bites, in words, from its numbers: its best and
     * slowest times of day (light), and what weather and season do to it.
     */
    function whenItBites(sp) {
        const L = sp.light;
        const top = Math.max(L.night, L.dawn, L.day, L.dusk);
        const tier = (lo, hi) => ['dawn', 'dusk', 'day', 'night'].filter(k => L[k] >= lo * top && L[k] < hi * top);
        const join = list => list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0];
        // Times of day in words, merged where they read better together.
        const words = (keys, slow) => {
            const has = k => keys.includes(k);
            if (keys.length === 4) return ['at any time'];
            if (slow && has('dawn') && has('dusk') && has('day')) return ['in daylight'];
            if (!slow && has('dawn') && has('dusk') && has('day')) return ['from dawn to dusk'];
            const out = [];
            if (has('dawn') && has('dusk')) out.push('at dawn and dusk');
            else if (has('dawn')) out.push('at dawn');
            else if (has('dusk')) out.push('at dusk');
            if (has('day')) out.push(slow ? 'in the middle of the day' : 'through the day');
            if (has('night')) out.push(slow ? 'at night' : 'after dark');
            return out;
        };
        const best = words(tier(0.7, 2), false), fair = words(tier(0.4, 0.7), false), slow = words(tier(0, 0.4), true);
        let text = (best[0] === 'at any time' ? 'Bites at any time of day' : 'Bites best ' + join(best))
            + (fair.length ? ', also ' + join(fair) : '') + (slow.length ? '; slow ' + join(slow) : '') + '.';
        const notes = [];
        if ((sp.shy || 0) >= 0.6) notes.push('bright sun on shallow water puts it off');
        if (sp.cloud >= 0.3) notes.push('overcast days help');
        if (sp.chop >= 0.3) notes.push('a wind chop helps');
        if (sp.front >= 0.5) notes.push('it turns on ahead of a storm front and shuts down after a cold front');
        if (sp.ice >= 0.8) notes.push('it keeps biting under the ice');
        else if (sp.ice <= 0.2) notes.push('it hardly bites in winter');
        if (notes.length) text += ' ' + notes[0].charAt(0).toUpperCase() + notes[0].slice(1) + (notes.length > 1 ? '; ' + notes.slice(1).join('; ') : '') + '.';
        return text;
    }

    // --- Water temperature and ice ---

    // Surface water temperature, °F, mid-month Jan..Dec: a Minnesota lake
    // (under the ice in winter) and the colder big water of the ocean.
    const WATER_TEMP = {
        lake: [34, 34, 35, 42, 56, 68, 76, 75, 66, 53, 41, 35],
        ocean: [36, 35, 35, 37, 40, 46, 54, 58, 55, 49, 43, 38]
    };
    const ICE_ON = 338;    // day of year lakes freeze over (about Dec 4)...
    const ICE_OFF = 104;   // ...and when the ice goes out (about Apr 14)

    function dayOfYear(t) {
        return Game.Climate.dayOfYear(Math.floor(t / 1440)) + (t % 1440) / 1440;
    }

    function isIced(t, ocean) {
        if (ocean) return false;
        const doy = dayOfYear(t);
        return doy >= ICE_ON || doy < ICE_OFF;
    }

    /** Surface water temperature (°F) at absolute minute `t`: the season's, nudged by the last three days' air. */
    function waterTemp(t, ocean) {
        const doy = dayOfYear(t);
        const normal = Game.Climate.at(WATER_TEMP[ocean ? 'ocean' : 'lake'], doy);
        if (isIced(t, ocean)) return Math.min(normal, 36);
        let anomaly = 0;
        const samples = 6;
        for (let i = 0; i < samples; i++) {
            const at = t - i * 720;
            const air = Game.WeatherSim.at(at).temp;
            const d = dayOfYear(at);
            const airNormal = (Game.Climate.at(Game.Climate.HIGH, d) + Game.Climate.at(Game.Climate.LOW, d)) / 2;
            anomaly += (air - airNormal) / samples;
        }
        return Math.max(33, normal + clamp(anomaly * (ocean ? 0.15 : 0.3), -6, 6));
    }

    // --- Conditions now ---

    function smooth(x) {
        x = clamp(x, 0, 1);
        return x * x * (3 - 2 * x);
    }

    /** Everything about the time and weather that moves fish, at absolute minute `t` (default now). */
    function environment(t) {
        if (t === undefined) t = Game.Weather.now();
        const minutes = ((t % 1440) + 1440) % 1440;
        // The sky at that moment (any day, not just today's).
        const ms = Game.Astro.toUTC(Math.floor(t / 1440), minutes);
        const sun = Game.Astro.sun(ms), moonPos = Game.Astro.moon(ms);
        const sky = {sunAlt: sun.altitude, sunAz: sun.azimuth, moonAlt: moonPos.altitude,
            moonFraction: Game.Astro.moonIllumination(ms).fraction};
        const w = Game.Weather.conditions(t);
        const before = Game.Weather.conditions(t - 180);
        // How much of each light the time is: night, the low light of dawn/dusk, and day.
        const dayShare = smooth((sky.sunAlt - 4) / 14);
        const nightShare = smooth((-sky.sunAlt - 3) / 7);
        return {
            t, minutes,
            sunAlt: sky.sunAlt,
            morning: sky.sunAz < 180,                           // the sun in the eastern half of the sky
            day: dayShare, night: nightShare, low: Math.max(0, 1 - dayShare - nightShare),
            moon: sky.moonAlt > 0 ? sky.moonFraction : 0,
            cover: Game.Weather.cover(t),
            rain: Game.Weather.rain(t),
            thunder: Game.Weather.storminess(t),
            wind: w.wind,
            pressureTrend: w.pressure - before.pressure,       // hPa over the last 3 hours
            frontPhase: w.phase,                                // 0 just behind a cold front ... 1 the next one
            doy: dayOfYear(t),
            water: {lake: waterTemp(t, false), ocean: waterTemp(t, true)},
            iced: isIced(t, false)
        };
    }

    // --- Where the cast lands ---

    function isWater(tile) {
        return !!tile && (tile.special === 'water' || tile.special === 'ocean');
    }

    function layersOf(tile) {
        const f = (tile && tile.features) || [];
        const kinds = f.filter(k => k !== 'reeds' || isWater(tile));
        return kinds.length ? kinds : ['open'];
    }

    const COVER = ['weeds', 'lilyPad', 'reeds', 'rock'];

    /**
     * What's at (x, y) of `grid` for fish: its layers, depth, water, the
     * layers around it, how much of an edge it is (cover beside open water:
     * 0 all one or the other, 1 an even mix) and how steep the bottom is
     * around it (the most the depth changes per tile within two tiles: the
     * drop-offs and the sides of humps and points that fish follow).
     */
    function habitatAt(grid, x, y) {
        const tile = grid[y] && grid[y][x];
        if (!isWater(tile)) return null;
        const depthOf = t => typeof t.depth === 'number' ? t.depth : (t.walkable ? 1 : 4);
        const depth = depthOf(tile);
        const around = [];
        let covered = 0, plants = 0, rocks = 0, seen = 0, steep = 0;
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                const t = grid[y + dy] && grid[y + dy][x + dx];
                if (!isWater(t)) continue;
                if (dx || dy) steep = Math.max(steep, Math.abs(depthOf(t) - depth) / Math.hypot(dx, dy));
                if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue;
                const layers = layersOf(t);
                if (dx || dy) around.push(layers);
                seen++;
                if (layers.some(k => COVER.includes(k))) covered++;
                if (layers.some(k => k === 'weeds' || k === 'lilyPad' || k === 'reeds')) plants++;
                if (layers.includes('rock')) rocks++;
            }
        }
        const mix = seen ? covered / seen : 0;
        return {
            layers: layersOf(tile),
            around,
            depth,
            ocean: tile.special === 'ocean',
            edge: 4 * mix * (1 - mix),
            edgeOf: plants >= rocks ? 'weeds' : 'rocks',
            steep
        };
    }

    // How much of a drop-off the bottom makes, 0-1, from habitatAt's steepness
    // (depth tiles per tile; the shore's ordinary slope is about one).
    const STEEP_FROM = 1.2, STEEP_TO = 2.2;
    function structureOf(h) {
        return h.steep === undefined ? 0 : smooth((h.steep - STEEP_FROM) / (STEEP_TO - STEEP_FROM));
    }

    function describeSpot(h) {
        if (!h) return 'Not water';
        const names = {weeds: 'weeds', rock: 'rocks', lilyPad: 'lily pads', reeds: 'reeds', open: 'open water'};
        const what = h.layers.map(k => names[k]).join(', ');
        const notes = [];
        if (h.edge >= 0.75) notes.push(h.edgeOf === 'rocks' ? 'rock edge' : 'weed edge');
        if (structureOf(h) >= 0.5) notes.push('drop-off');
        return what.charAt(0).toUpperCase() + what.slice(1) + (notes.length ? ' (' + notes.join(', ') + ')' : '')
            + ', about ' + Math.round(h.depth * FEET_PER_DEPTH) + ' ft deep';
    }

    // --- The odds ---

    // How well a set of layers suits a species: its best layer, and some
    // more for a second one it likes (weedy rocks, lily pads over weeds:
    // better than either alone). Weeds keep less cover in the cold, as they
    // die back.
    const COMBO = 0.4;
    const HABITAT_CONTRAST = 2.4;
    function layerScore(sp, layers, weedVigor) {
        let best = 0, second = 0;
        for (const k of layers) {
            let v = sp.habitat[k] === undefined ? 0.5 : sp.habitat[k];
            if (k === 'weeds' || k === 'lilyPad' || k === 'reeds') v = sp.habitat.open + (v - sp.habitat.open) * weedVigor;
            if (v > best) { second = best; best = v; } else if (v > second) second = v;
        }
        return best + COMBO * Math.max(0, second - 0.5 * sp.habitat.open);
    }

    /**
     * Water temperature at `depth` (tiles) under a surface at `surface` °F.
     * Warm water floats: in summer the depths stay cold (a lake's bottom
     * near 40-50 °F under a 75 °F surface); spring and fall mix it through.
     */
    function tempAtDepth(surface, depth, ocean) {
        const layered = Math.max(0, surface - 42) * (ocean ? 0.5 : 0.65);
        return surface - layered * smooth((depth - 2.5) / 5);
    }

    function factors(sp, env, h, pressure, rig) {
        const where = h.ocean ? 'ocean' : 'lake';
        const water = tempAtDepth(env.water[where], h.depth, h.ocean);
        const iced = env.iced && !h.ocean;
        const weedVigor = 0.4 + 0.6 * smooth((water - 42) / 28);

        const near = h.around.length ? h.around.reduce((sum, l) => sum + layerScore(sp, l, weedVigor), 0) / h.around.length : sp.habitat.open;
        // Cover beside open water (weed lines, the edge of a rock pile) and
        // drop-offs: the places fish follow, each species to its own degree.
        // Raised to HABITAT_CONTRAST, so the right cover counts for a lot and
        // bare water for little.
        const habitat = Math.pow(0.75 * layerScore(sp, h.layers, weedVigor) + 0.25 * near, HABITAT_CONTRAST)
            * (1 + (sp.edge || 0) * (h.edge || 0))
            * (1 + (sp.structure || 0) * structureOf(h));
        // Cold-water fish come up shallow when the surface is cold enough for
        // them (lake trout and cisco in spring and fall), burbot only under
        // ice or near freezing.
        const coldWater = iced || env.water[where] < (sp.depth.coldBelow || 40);
        const peak = coldWater && sp.depth.cold !== undefined ? sp.depth.cold : sp.depth.peak;
        const depth = Math.max(0.03, Math.exp(-Math.pow((h.depth - peak) / sp.depth.spread, 2)));
        // Under the ice, each fish's winter activity stands in for the temperature.
        const temp = iced ? sp.ice * 0.7
            : Math.max(0.04, Math.exp(-Math.pow((water - sp.temp.opt) / sp.temp.tol, 2)));

        const L = sp.light;
        const moonlight = 0.85 + 0.3 * env.moon;
        let light = env.night * L.night * moonlight + env.low * (env.morning ? L.dawn : L.dusk) + env.day * L.day;
        // Bright sun high overhead on calm, clear, shallow water puts light-shy
        // fish off the bite (they go deep or into shade); cloud, chop and depth
        // spare them.
        const glare = env.day * (1 - env.cover) * (1 - smooth((env.wind - 4) / 14))
            * smooth((env.sunAlt - 20) / 30) * (1 - smooth((h.depth - 2) / 6));
        light *= 1 - 0.75 * (sp.shy || 0) * glare;

        // Overcast helps low-light feeders by day; chop breaks up the light too.
        let weather = (1 + sp.cloud * env.cover * env.day)
            * (1 + sp.chop * smooth((env.wind - 5) / 15))
            * (1 + sp.rain * env.rain);
        weather *= 1 - 0.6 * smooth((env.wind - 22) / 15);       // too rough to fish well
        // The barometer: falling ahead of a front, rising and clear behind one.
        const falling = clamp(-env.pressureTrend / 1.5, 0, 1);
        const rising = clamp(env.pressureTrend / 1.5, 0, 1);
        const postFront = env.frontPhase < 0.22 ? (1 - env.cover) : 0;
        const front = (1 + 2.2 * sp.front * falling) * (1 - 0.5 * sp.front * rising) * (1 - 0.9 * sp.front * postFront);

        let run = 1;
        for (const [from, to, boost] of sp.runs || []) {
            if (env.doy >= from && env.doy <= to) {
                run = Math.max(run, 1 + (boost - 1) * Math.sin(Math.PI * (env.doy - from) / (to - from)));
            }
        }

        const abundance = sp.abundance[where];
        const crowding = 1 / (1 + 0.3 * pressure);
        // What's on the line (see Game.Tackle): 1 for a bare hook.
        const tackle = rig && Game.Tackle ? Game.Tackle.factor(rig, sp, env, h, water, iced) : 1;
        return {abundance, habitat, depth, temp, light, weather: Math.max(0.05, weather), front, run, crowding, tackle};
    }

    /** Bites per hour for each species at habitat `h` in conditions `env`, with fishing `pressure` on the spot. */
    function rates(env, h, pressure = 0, rig = null) {
        const out = [];
        for (const sp of SPECIES) {
            const f = factors(sp, env, h, pressure, rig);
            const rate = RATE_SCALE * f.abundance * f.habitat * f.depth * f.temp * f.light * f.weather * f.front * f.run * f.crowding * f.tackle;
            if (rate > 0) out.push({id: sp.id, name: sp.name, rate, factors: f});
        }
        return out.sort((a, b) => b.rate - a.rate);
    }

    /**
     * The odds of a cast to (x, y) of the live grid now: bites per hour, the
     * chance of a bite within a cast, and each species' share of the bites.
     */
    function odds(x, y, env, rig) {
        const h = habitatAt(Game.world.dungeonGrid, x, y);
        if (!h) return null;
        env = env || environment();
        const list = rates(env, h, pressureHere(env.t, x, y), rig || null);
        const perHour = list.reduce((sum, s) => sum + s.rate, 0);
        return {
            spot: describeSpot(h), habitat: h, perHour,
            biteChance: 1 - Math.exp(-perHour * MAX_WAIT / 60),
            species: list.map(s => ({id: s.id, name: s.name, share: s.rate / perHour, rate: s.rate}))
        };
    }

    // --- Fishing pressure ---
    // Each cast leaves pressure on the tile it lands on (more for a fish
    // caught), felt less and less out to PRESSURE_REACH tiles, fading by half
    // every PRESSURE_HALF_LIFE minutes: a spot fished hard slows down, and
    // moving along the shore finds fresh fish.

    const PRESSURE_REACH = 2;

    function placeKey() {
        return Game.Systems.World.outdoorPlaceKey();
    }

    function faded(spot, t) {
        return spot.load * Math.pow(0.5, (t - spot.at) / PRESSURE_HALF_LIFE);
    }

    /** The pressure at (x, y) at minute `t` from `spots` ({'x,y': {x, y, load, at}}). */
    function pressureAt(spots, t, x, y) {
        let p = 0;
        for (const k in spots) {
            const s = spots[k];
            if (typeof s.x !== 'number') continue;
            const d = Math.hypot(s.x - x, s.y - y);
            if (d < PRESSURE_REACH) p += faded(s, t) * (1 - d / PRESSURE_REACH);
        }
        return p;
    }

    function pressureHere(t, x, y) {
        const spots = (Game.state.fishingPressure || {})[placeKey()];
        return spots ? pressureAt(spots, t, x, y) : 0;
    }

    function addPressure(t, x, y, amount) {
        if (!Game.state.fishingPressure) Game.state.fishingPressure = {};
        let spots = Game.state.fishingPressure[placeKey()];
        if (!spots || typeof spots.load === 'number') spots = Game.state.fishingPressure[placeKey()] = {};
        const k = x + ',' + y;
        spots[k] = {x, y, load: (spots[k] ? faded(spots[k], t) : 0) + amount, at: t};
        for (const other of Object.keys(spots)) if (faded(spots[other], t) < 0.05) delete spots[other];
    }

    // --- Catching ---

    function gaussian(rng) {
        const u = Math.max(1e-9, rng()), v = rng();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }

    /** Standard weight (lb) of a fish of species `sp`, `inches` long. */
    function standardWeight(sp, inches) {
        return Math.pow(10, sp.ws[0] + sp.ws[1] * Math.log10(inches * 25.4)) / 453.6;
    }

    /**
     * A fish of species `sp`: its length (in, log-normal around the
     * species' median), and its weight from the species' standard-weight
     * curve, give or take how well fed it is (a typical fish runs a little
     * under the standard, which is a well-fed one).
     */
    function rollSize(sp, rng) {
        const s = sp.size;
        const inches = clamp(s.inches * Math.exp(s.spread * gaussian(rng)), s.inches * 0.5, s.max);
        const condition = 0.92 * Math.exp(0.08 * clamp(gaussian(rng), -2.5, 2.5));
        const lb = standardWeight(sp, inches) * condition;
        return {lb: Math.round(lb * 100) / 100, inches: Math.round(inches * 10) / 10};
    }

    // How big a fish is for its kind, 0-1; bigger ones get away more often.
    function bignessOf(sp, size) {
        return clamp(Math.log(size.inches / sp.size.inches) * 2 + 0.5, 0, 1);
    }

    function landChance(sp, size) {
        return 0.85 - 0.3 * bignessOf(sp, size);
    }

    function weightText(lb) {
        return lb < 1 ? Math.max(1, Math.round(lb * 16)) + ' oz' : lb.toFixed(1) + ' lb';
    }

    /** Game minutes to clean a fish of species `sp` and `size`. */
    function cleanMinutes(sp, size) {
        return clamp(Math.round((3 + 4 * Math.sqrt(size.lb)) * (CLEAN_FUSS[sp.id] || 1)), 2, 45);
    }

    /**
     * The fillets from a cleaned fish of species `sp` and `size`: their
     * weight (lb), the HP they heal raw (heal) and cooked (cookedHeal, for
     * when there's a fire to cook on), and what they're worth.
     */
    function fishItem(sp, size) {
        const cookedHeal = clamp(Math.round((3 + 6 * Math.sqrt(size.lb)) * sp.food), 1, 40);
        return {
            species: sp.id, lb: size.lb * FILLET_YIELD, heal: Math.max(1, Math.round(cookedHeal * RAW_HEAL)), cookedHeal,
            value: Math.max(1, Math.round(sp.value[0] + sp.value[1] * size.lb))
        };
    }

    // --- The fillets in the bag: a stack for each kind, a running total of weight ---

    function filletsInBag(inv, species) {
        return inv ? inv.items.find(it => it.id === 'fillets' && it.species === species) : null;
    }

    /**
     * Whether the fillets of all of `species` (ids, repeats fine) fit in the
     * bag: a kind already there stacks onto it; each new kind takes a slot.
     */
    function filletsFit(species) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        if (!inv) return false;
        const newKinds = new Set(species.filter(id => !filletsInBag(inv, id)));
        return inv.items.length + newKinds.size <= inv.capacity;
    }

    /** Whether there's room for one more fish of species `id`, with what's marked to clean on the stringer. */
    function canStoreFillets(id) {
        return filletsFit(stringerFish().filter(f => f.choice === 'clean').map(f => f.species).concat(id));
    }

    /** Bring the fillets item's name, next serving and description up to date with its totals. */
    function refreshFillets(item) {
        const share = Math.min(1, SERVING_LB / item.lb);
        item.heal = Math.max(1, Math.round(item.hp * share));
        const kind = (BY_ID[item.species] || {name: 'Fish'}).name;
        item.name = kind + ' fillets (' + weightText(item.lb) + ')';
        item.desc = weightText(item.lb) + ' of raw ' + kind.toLowerCase() + ' fillets. Eat a serving (' + weightText(Math.min(SERVING_LB, item.lb))
            + ') to heal ' + item.heal + ' HP.';
        return item;
    }

    /** Add the fillets of a fish (fishItem) to its kind's stack in the bag. Returns false with nowhere to put them. */
    function addFillets(inv, part) {
        let item = filletsInBag(inv, part.species);
        if (!item) {
            if (!inv || inv.items.length >= inv.capacity) return false;
            const sp = BY_ID[part.species] || {};
            item = {id: 'fillets', species: part.species, kind: 'fish', glyph: 'f', color: sp.color || '#f9b',
                rarity: sp.rarity || 'common', effect: 'eat', raw: true, lb: 0, hp: 0, cookedHp: 0, value: 0};
            inv.items.push(item);
        }
        item.lb += part.lb;
        item.hp += part.heal;
        item.cookedHp += part.cookedHeal;
        item.value += part.value;
        refreshFillets(item);
        return true;
    }

    /**
     * Eat a serving (SERVING_LB, or what's left) of the fillets `item`.
     * Returns {lb, heal, left} (lb left; at 0 the item is used up).
     */
    function eatFillets(item) {
        const lb = Math.min(SERVING_LB, item.lb);
        const share = lb / item.lb;
        const heal = item.heal;
        item.hp = Math.max(0, item.hp - heal);
        item.cookedHp *= 1 - share;
        item.value = Math.round(item.value * (1 - share));
        item.lb = Math.max(0, item.lb - lb);
        if (item.lb < 0.01) item.lb = 0;
        else refreshFillets(item);
        return {lb, heal, left: item.lb};
    }

    function logCatch(sp, size) {
        if (!Game.state.fishLog) Game.state.fishLog = {};
        const entry = Game.state.fishLog[sp.id];
        const isNew = !entry;
        const now = Game.Clock.totalMinutes();
        const e = entry || {caught: 0, bestLb: 0, bestInches: 0, firstDay: Game.Clock.day(), firstAt: now};
        e.caught++;
        e.lastAt = now;
        const best = size.lb > e.bestLb;
        if (best) { e.bestLb = size.lb; e.bestInches = size.inches; e.bestAt = now; }
        Game.state.fishLog[sp.id] = e;
        return {isNew, best: best && !isNew};
    }

    function inRange(px, py, x, y) {
        return Math.hypot(x - px, y - py) <= RANGE + 1e-9;
    }

    /**
     * Get a cast from the player to (x, y) ready: what bites and when,
     * drawn from the odds there now. {ok: false, reason} when it can't be
     * done, else {ok: true, x, y, wait (minutes, Infinity for none), sp,
     * size}. Nothing happens to the clock yet.
     */
    function planCast(x, y, rng, rig = null) {
        const eid = Game.world.playerEid;
        const p = Game.ECS.getComponent(eid, 'position');
        const grid = Game.world.dungeonGrid;
        const h = habitatAt(grid, x, y);
        if (!p || !inRange(p.x, p.y, x, y)) return {ok: false, reason: 'range'};
        if (!h) return {ok: false, reason: 'land'};
        const env = environment();
        if (env.thunder > 0.3) {
            addMessage("Lightning! It's not safe to fish in a thunderstorm.");
            return {ok: false, reason: 'thunder'};
        }
        const iced = env.iced && !h.ocean;
        if (rig) {
            const u = Game.Tackle.usable(rig, iced);
            if (!u.ok) {
                addMessage(rig.name + ': ' + u.why + '. Press T for your tackle box.');
                return {ok: false, reason: 'rig', why: u.why};
            }
        }
        const list = rates(env, h, pressureHere(env.t, x, y), rig);
        const perHour = list.reduce((sum, s) => sum + s.rate, 0);
        const wait = perHour > 0 ? -Math.log(Math.max(1e-9, rng())) / perHour * 60 : Infinity;
        addMessage(iced ? 'You chip a hole in the ice and drop your line...'
            : rig ? 'You cast your ' + rig.name.toLowerCase() + '...' : 'You cast your line...');
        // Snags: somewhere in the wait, rocks and weeds may catch the line first.
        let snagAt = null;
        if (rig && rng() < Game.Tackle.snagChance(rig, h)) snagAt = 1 + Math.floor(rng() * Math.min(MAX_WAIT, wait) * 0.999);
        if (snagAt !== null && snagAt < Math.min(MAX_WAIT, wait)) return {ok: true, x, y, t: env.t, h, rig, snagAt, wait: snagAt, rng};
        if (wait > MAX_WAIT) return {ok: true, x, y, t: env.t, h, rig, wait: Infinity};
        // Which fish: by its share of the bites.
        let pick = rng() * perHour;
        let chosen = list[list.length - 1];
        for (const s of list) {
            pick -= s.rate;
            if (pick <= 0) { chosen = s; break; }
        }
        const sp = BY_ID[chosen.id];
        return {ok: true, x, y, t: env.t, h, rig, wait: Math.max(1, Math.round(wait)), sp, size: rollSize(sp, rng)};
    }

    /** The line snagged after plan.snagAt minutes (the clock already ran): maybe lost tackle. */
    function snagged(plan) {
        addMessage(Game.Tackle.snag(plan.rig, plan.h, plan.rng));
        return {ok: true, waited: plan.snagAt, bite: false, snag: true};
    }

    /** A fish took the bait: live bait is gone whether it's hooked or not. */
    function biteTakesBait(plan) {
        if (plan.rig && Game.Tackle) Game.Tackle.spendBait(plan.rig);
    }

    /** A cast that waited MAX_WAIT minutes for nothing (the clock already ran). */
    function noBite(plan) {
        addPressure(plan.t, plan.x, plan.y, 0.1);
        addMessage(MAX_WAIT + ' minutes pass without a bite.');
        return {ok: true, waited: MAX_WAIT, bite: false};
    }

    /**
     * The bite on `plan` (after its wait) got away: the clock runs while
     * baiting up again. `how` is the message's reason.
     */
    function lostBite(plan, how) {
        const {sp, size} = plan;
        addPressure(plan.t, plan.x, plan.y, 0.4);
        Game.Clock.advance(LOST_MINUTES);
        const when = 'After ' + plan.wait + ' minute' + (plan.wait === 1 ? '' : 's') + ', a bite! ';
        const text = how || (bignessOf(sp, size) > 0.6 ? 'Something big pulls hard... and it gets away.' : 'It shakes the hook and gets away.');
        addMessage(when + text);
        return {ok: true, waited: plan.wait, bite: true, species: sp.id, size, caught: false};
    }

    /**
     * The fish on `plan` is landed (the landing time already ran, or runs
     * here with `runClock`): logged, and waiting on keep or let go.
     */
    function landBite(plan, runClock) {
        const {sp, size} = plan;
        addPressure(plan.t, plan.x, plan.y, 1);
        if (runClock) Game.Clock.advance(LAND_MINUTES);
        const eid = Game.world.playerEid;
        const item = fishItem(sp, size);
        const record = logCatch(sp, size);
        const when = 'After ' + plan.wait + ' minute' + (plan.wait === 1 ? '' : 's') + ', a bite! ';
        addMessage(when + 'You land a ' + sp.name + ': ' + size.inches + ' in, ' + weightText(size.lb) + '.'
            + (record.best ? ' A new personal best!' : ''));
        // Keep it or let it go: the player decides (see decide). The rules
        // (season, size, today's limit) and room in the bag (for the fillets
        // of everything on the stringer) can rule out keeping.
        const rule = Game.FishingRules.verdict(sp.id, size.inches, Game.Astro.date(Game.Clock.day()), Game.FishingRules.todaysTally());
        const inv = Game.ECS.getComponent(eid, 'inventory');
        const bagFull = !inv || !canStoreFillets(sp.id);
        const mustRelease = !rule.keep ? 'You have to let it go: ' + rule.why + '.'
            : bagFull ? 'Your bag is full, so you have to let it go.' : null;
        Game.state.catch = {
            species: sp.id, size, item, isNew: record.isNew, best: record.best,
            mustRelease, choice: mustRelease ? 'release' : 'keep',
            page: record.isNew ? 'guide' : 'choice'
        };
        Game.state.uiMode = 'catch';
        return {ok: true, waited: plan.wait, bite: true, species: sp.id, size, caught: true, legal: rule.keep, mustRelease, item};
    }

    /**
     * Cast from the player to (x, y) and see it through at once: wait for
     * a bite (the clock runs), and land the fish or lose it by the odds
     * (landChance). For the simulation and tests; in play, startCast runs
     * it in real time with the hook set by hand. Returns what happened:
     * {ok, reason} when it can't be done, else {waited, bite, species,
     * size, caught, item}.
     */
    function cast(x, y, rng = Math.random, rig = null) {
        const plan = planCast(x, y, rng, rig);
        if (!plan.ok) return plan;
        if (plan.snagAt) {
            Game.Clock.advance(plan.snagAt);
            return snagged(plan);
        }
        if (plan.wait === Infinity) {
            Game.Clock.advance(MAX_WAIT);
            return noBite(plan);
        }
        Game.Clock.advance(plan.wait);
        biteTakesBait(plan);
        return rng() < landChance(plan.sp, plan.size) ? landBite(plan, true) : lostBite(plan);
    }

    // --- Fishing in real time: waiting, the hook set, reeling in ---

    // How each kind takes the bait, for the hook set: `speed` of the marker
    // (times HOOK_SPEED), `zone` (width of the target, times the usual),
    // `window` (times HOOK_WINDOW seconds before it lets go). Sunfish nibble fast; bullheads
    // swallow it and wait; crappie have paper mouths and muskie bony ones.
    const HOOKSET = {
        bluegill: {speed: 1.4}, pumpkinseed: {speed: 1.4}, rockbass: {speed: 1.2, zone: 1.2},
        perch: {speed: 1.25}, crappie: {zone: 0.7}, walleye: {zone: 0.8, window: 2},
        largemouth: {speed: 1.2, zone: 1.1}, smallmouth: {speed: 1.3}, pike: {speed: 1.3, zone: 1.1},
        muskie: {speed: 1.5, zone: 0.7}, bullhead: {speed: 0.7, zone: 1.3, window: 3.5},
        burbot: {speed: 0.8, zone: 1.2, window: 3}, carp: {speed: 0.8, zone: 0.9}, sucker: {speed: 0.7, zone: 1.2, window: 3},
        sturgeon: {speed: 0.6, zone: 0.9, window: 3}, cisco: {speed: 1.2, zone: 0.8}, laketrout: {speed: 1.1},
        coho: {speed: 1.4}, chinook: {speed: 1.4, zone: 0.8}
    };
    const HOOK_SPEED = 0.4;      // bar widths a second for a usual fish (2.5 s across)
    const HOOK_WINDOW = 1.8;     // times each kind's window: time for about two passes
    const WAIT_MINUTES_PER_SECOND = 4;    // the wait for a bite plays out this fast (30 minutes in 7.5 s)
    const REEL_MINUTES_PER_SECOND = 4;    // and landing a fish (8 minutes in 2 s)

    /**
     * The hook set for a bite from `sp` of `size`: the target zone (share
     * of the bar, as wide as the odds of landing it allow: smaller for big
     * fish), how fast the marker sweeps (faster for big ones) and how long
     * there is to strike.
     */
    function hooksetFor(sp, size, rng = Math.random) {
        const k = HOOKSET[sp.id] || {};
        const width = clamp(0.32 * landChance(sp, size) * (k.zone || 1), 0.08, 0.4);
        return {
            width, start: 0.1 + rng() * (0.8 - width),
            speed: HOOK_SPEED * (k.speed || 1) * (0.8 + 0.5 * bignessOf(sp, size)),
            window: HOOK_WINDOW * (k.window || 2.5), pos: 0, dir: 1, left: HOOK_WINDOW * (k.window || 2.5),
            heavy: bignessOf(sp, size) > 0.6
        };
    }

    /**
     * Cast to (x, y) and play it out in real time (see updateFishing):
     * Game.state.fishing holds it while it runs, in uiMode 'fishing'.
     * Returns planCast's result.
     */
    function startCast(x, y, rng = Math.random, rig = Game.Tackle ? Game.Tackle.current() : null) {
        const plan = planCast(x, y, rng, rig);
        if (!plan.ok) return plan;
        Game.state.fishing = {phase: 'wait', plan, waited: 0, carry: 0,
            until: plan.wait === Infinity ? MAX_WAIT : plan.wait};
        Game.state.uiMode = 'fishing';
        return plan;
    }

    /** Back to aiming, after a cast is over (unless a caught fish waits on a choice). */
    function endFishing() {
        Game.state.fishing = null;
        if (Game.state.uiMode === 'fishing') Game.state.uiMode = Game.state.cast ? 'cast' : 'game';
    }

    /** Run the clock `rate` game minutes a second for `seconds`, up to `limit` minutes in all. */
    function runFor(f, seconds, rate, limit) {
        f.carry += seconds * rate;
        const step = Math.min(Math.floor(f.carry), limit - f.waited);
        if (step > 0) {
            Game.Clock.advance(step);
            f.waited += step;
            f.carry -= step;
        }
        return f.waited >= limit;
    }

    /**
     * Move the cast along by `seconds` of real time: the wait (the clock
     * runs), then on a bite the marker sweeps until the hook is set (see
     * setHook) or the fish lets go, then reeling in. Returns the phase it's
     * in, or 'done' when the cast is over.
     */
    function updateFishing(seconds) {
        const f = Game.state.fishing;
        if (!f) return 'done';
        const dt = Math.max(0, seconds);
        if (f.phase === 'wait') {
            if (!runFor(f, dt, WAIT_MINUTES_PER_SECOND, f.until)) return 'wait';
            if (f.plan.snagAt) {
                snagged(f.plan);
                endFishing();
                return 'done';
            }
            if (f.plan.wait === Infinity) {
                noBite(f.plan);
                endFishing();
                return 'done';
            }
            f.phase = 'bite';
            biteTakesBait(f.plan);
            f.hook = hooksetFor(f.plan.sp, f.plan.size);
            return 'bite';
        }
        if (f.phase === 'bite') {
            const h = f.hook;
            h.pos += h.dir * h.speed * dt;
            while (h.pos > 1 || h.pos < 0) {
                if (h.pos > 1) { h.pos = 2 - h.pos; h.dir = -1; }
                if (h.pos < 0) { h.pos = -h.pos; h.dir = 1; }
            }
            h.left -= dt;
            if (h.left > 0) return 'bite';
            lostBite(f.plan, 'You were too slow: it drops the bait.');
            endFishing();
            return 'done';
        }
        if (f.phase === 'reel') {
            f.reeled = (f.reeled || 0);
            f.carry += dt * REEL_MINUTES_PER_SECOND;
            const step = Math.min(Math.floor(f.carry), LAND_MINUTES - f.reeled);
            if (step > 0) { Game.Clock.advance(step); f.reeled += step; f.carry -= step; }
            if (f.reeled < LAND_MINUTES) return 'reel';
            Game.state.fishing = null;
            landBite(f.plan, false);
            return 'done';
        }
        return 'done';
    }

    /**
     * Strike! On a bite, with the marker in the zone the fish is hooked
     * (reeling in starts); outside it, it gets away. Returns 'hooked',
     * 'missed', or null when there's no bite to strike at.
     */
    function setHook() {
        const f = Game.state.fishing;
        if (!f || f.phase !== 'bite') return null;
        const h = f.hook;
        if (h.pos >= h.start && h.pos <= h.start + h.width) {
            f.phase = 'reel';
            f.carry = 0;
            f.reeled = 0;
            return 'hooked';
        }
        lostBite(f.plan, h.pos < h.start ? 'You struck too soon: it spits the hook.' : 'You struck too late: it spits the hook.');
        endFishing();
        return 'missed';
    }

    /** Reel in before a bite: the time waited is spent, and the spot rests a little. */
    function reelIn() {
        const f = Game.state.fishing;
        if (!f || f.phase !== 'wait') return false;
        addPressure(f.plan.t, f.plan.x, f.plan.y, 0.1 * f.waited / MAX_WAIT);
        addMessage('You reel in after ' + f.waited + ' minute' + (f.waited === 1 ? '' : 's') + '.');
        endFishing();
        return true;
    }

    /**
     * The player's choice for the fish just landed (Game.state.catch): keep
     * it on the stringer (if allowed) or let it go. Returns {kept}, or null
     * with no fish waiting. Back to aiming afterwards, if still fishing.
     *
     * A kept fish counts toward today's limit at once: Minnesota doesn't
     * allow culling, so letting it go later doesn't give the place back.
     */
    function decide(keep) {
        const c = Game.state.catch;
        if (!c) return null;
        const sp = BY_ID[c.species];
        let kept = false;
        if (keep && !c.mustRelease) {
            if (!Game.state.stringer) Game.state.stringer = {fish: [], row: 0};
            Game.state.stringer.fish.push({species: sp.id, size: c.size, choice: 'clean'});
            Game.FishingRules.count(sp.id, c.size.inches, Game.FishingRules.todaysTally());
            kept = true;
            addMessage('You put the ' + sp.name + ' on your stringer.');
        } else {
            addMessage('You let the ' + sp.name + ' go.');
        }
        Game.state.catch = null;
        Game.state.uiMode = Game.state.cast ? 'cast' : 'game';
        Game.Events.emit('fishing.caught', {species: sp.id, lb: c.size.lb, inches: c.size.inches, kept});
        return {kept};
    }

    /** What the catch screen shows for the fish waiting in Game.state.catch. */
    function catchCard(c) {
        const sp = BY_ID[c.species];
        const entry = (Game.state.fishLog || {})[sp.id] || {caught: 1, bestInches: c.size.inches};
        const weight = weightText(c.size.lb);
        if (c.page === 'guide') {
            const guide = GUIDE[sp.id] || {};
            const rules = Game.FishingRules.describe(sp.id, Game.Astro.date(Game.Clock.day()));
            return {
                title: 'New fish: ' + sp.name + '!',
                sections: [
                    {heading: null, lines: wrapText(sp.desc, 56)},
                    {heading: 'Where and when', lines: wrapText((guide.where || '') + ' ' + whenItBites(sp)
                        + (Game.Tackle && Game.Tackle.bestFor(sp.id) ? ' Takes ' + Game.Tackle.bestFor(sp.id) + ' best.' : ''), 56)},
                    {heading: 'Eating', lines: wrapText(guide.eating || '', 56)},
                    {heading: 'Minnesota rules', lines: [].concat(...rules.map(r => wrapText(r, 56)))}
                ]
            };
        }
        const lines = [
            c.size.inches + ' in, ' + weight + (c.best ? '  (a new personal best!)' : ''),
            '',
            'Cleaned (' + cleanMinutes(sp, c.size) + ' min): ' + weightText(c.item.lb) + ' of fillets, +' + c.item.heal + ' HP raw.',
            'Caught so far: ' + entry.caught + '. Best: ' + entry.bestInches + ' in.'
        ];
        const held = stringerFish();
        if (held.length) {
            lines.push('On your stringer: ' + held.length + ' (' + stringerMinutes(held) + ' min to clean).');
        }
        if (c.mustRelease) lines.push('', ...wrapText(c.mustRelease, 44));
        return {title: 'You caught a ' + sp.name + '!', lines, canKeep: !c.mustRelease, choice: c.choice, meter: sizeMeter(sp, c.size.inches),
            cleanMinutes: cleanMinutes(sp, c.size), stringerMinutes: stringerMinutes(held)};
    }

    // --- The stringer: kept fish, alive until you're done fishing ---

    function stringerFish() {
        return Game.state.stringer ? Game.state.stringer.fish : [];
    }

    function stringerMinutes(fish) {
        return fish.reduce((sum, f) => sum + cleanMinutes(BY_ID[f.species], f.size) - (f.cleaned || 0), 0);
    }

    /**
     * Mark fish `row` on the stringer to be cleaned or let go (`choice`,
     * or the other one when left out). Cleaning is refused with nowhere in
     * the bag for fillets. Returns whether it changed.
     */
    function markStringer(row, choice) {
        const s = Game.state.stringer;
        const f = s && s.fish[row];
        if (!f) return false;
        const want = choice || (f.choice === 'clean' ? 'release' : 'clean');
        if (want === f.choice) return false;
        if (want === 'clean' && !canStoreFillets(f.species)) return false;
        f.choice = want;
        return true;
    }

    /** What the stringer screen shows, when putting the pole away. */
    function stringerCard() {
        const s = Game.state.stringer;
        const fish = stringerFish();
        const cleaning = fish.filter(f => f.choice === 'clean');
        const minutes = stringerMinutes(cleaning);
        const rows = fish.map(f => {
            const sp = BY_ID[f.species];
            return {name: sp.name, size: f.size.inches + ' in, ' + weightText(f.size.lb), minutes: cleanMinutes(sp, f.size) - (f.cleaned || 0),
                heal: fishItem(sp, f.size).heal, choice: f.choice};
        });
        const done = Game.Clock.totalMinutes() + minutes;
        const hh = String(Math.floor(done % 1440 / 60)).padStart(2, '0'), mm = String(done % 60).padStart(2, '0');
        return {
            title: 'Done fishing?', rows, row: s ? s.row : 0,
            summary: cleaning.length
                ? 'Cleaning ' + cleaning.length + ' takes ' + minutes + ' min, until ' + hh + ':' + mm + '.'
                : 'Letting them all go takes no time.',
            note: 'Fish let go now still count toward today\'s limit.'
        };
    }

    /**
     * Put the pole away: let go the fish marked 'release' at once, then
     * start cleaning the rest, one at a time, as real time passes (see
     * updateCleaning); with nothing to clean, it's done here. Returns
     * whether cleaning has started.
     */
    function startCleaning() {
        const s = Game.state.stringer;
        const fish = stringerFish();
        // The ones to clean, as long as their kinds fit in the bag; the rest go back.
        const toClean = [];
        for (const f of fish) {
            if (f.choice === 'clean' && filletsFit(toClean.map(x => x.species).concat(f.species))) toClean.push(f);
        }
        const goBack = fish.length - toClean.length;
        if (goBack) addMessage('You let ' + goBack + ' fish go.');
        if (!toClean.length) {
            Game.state.stringer = null;
            Game.state.cleaning = null;
            return false;
        }
        s.fish = toClean;
        s.row = 0;
        Game.state.cleaning = {carry: 0, cleaned: 0, minutes: 0};
        return true;
    }

    /** The fish being cleaned now (the first on the stringer), with its minutes done and needed. */
    function cleaningNow() {
        const f = stringerFish()[0];
        if (!Game.state.cleaning || !f) return null;
        return {fish: f, species: BY_ID[f.species], done: f.cleaned || 0, needed: cleanMinutes(BY_ID[f.species], f.size)};
    }

    /**
     * Run the cleaning for `seconds` of real time, CLEAN_MINUTES_PER_SECOND
     * game minutes each: the clock moves with it, and each fish's fillets
     * go in the bag when it's done. Returns 'done' when the last one is
     * finished (the stringer is empty), else false.
     */
    function updateCleaning(seconds) {
        const c = Game.state.cleaning;
        if (!c) return false;
        c.carry += Math.max(0, seconds) * CLEAN_MINUTES_PER_SECOND;
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        let now;
        while ((now = cleaningNow()) && c.carry >= 1) {
            const step = Math.min(Math.floor(c.carry), now.needed - now.done);
            Game.Clock.advance(step);
            c.carry -= step;
            c.minutes += step;
            now.fish.cleaned = now.done + step;
            if (now.fish.cleaned < now.needed) continue;
            stringerFish().shift();
            addFillets(inv, fishItem(now.species, now.fish.size));   // (room was checked in startCleaning)
            c.cleaned++;
            addMessage('You clean the ' + now.species.name.toLowerCase() + ' (' + now.needed + ' min).');
        }
        if (stringerFish().length) return false;
        if (c.cleaned > 1) addMessage('All cleaned: ' + c.cleaned + ' fish in ' + c.minutes + ' minutes.');
        Game.state.cleaning = null;
        Game.state.stringer = null;
        return 'done';
    }

    /** Stop cleaning partway: the fish left stay on the stringer (a half-cleaned one keeps its progress). */
    function stopCleaning() {
        Game.state.cleaning = null;
    }

    /**
     * For the size meter on the catch card: the lengths a catch of species
     * `sp` runs to (most of them), the typical middle 80% and the median,
     * the size rules along it, and where a fish `inches` long falls.
     */
    function sizeMeter(sp, inches) {
        const m = sp.size.inches, sd = sp.size.spread;
        const zones = Game.FishingRules.sizeZones(sp.id, Game.Astro.date(Game.Clock.day()));
        const marks = zones.map(z => z.from).filter(x => x > 0);
        const lo = Math.min(m * Math.exp(-2.4 * sd), inches * 0.95);
        const hi = Math.min(sp.size.max, Math.max(m * Math.exp(2.6 * sd), inches * 1.05, ...marks.map(x => x * 1.08)));
        return {lo, hi, median: m, p10: m * Math.exp(-1.2816 * sd), p90: m * Math.exp(1.2816 * sd), inches, zones};
    }

    function wrapText(text, width) {
        const lines = [];
        let line = '';
        for (const word of text.split(' ')) {
            if ((line + ' ' + word).trim().length > width) { lines.push(line); line = word; }
            else line = (line + ' ' + word).trim();
        }
        if (line) lines.push(line);
        return lines;
    }

    // --- Choosing where to cast ---

    /** Where the cast cursor starts: the nearest water in range of the player (or null). */
    function startTarget() {
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const grid = Game.world.dungeonGrid;
        let best = null;
        for (let y = p.y - RANGE; y <= p.y + RANGE; y++) {
            for (let x = p.x - RANGE; x <= p.x + RANGE; x++) {
                if (!inBounds(x, y) || !inRange(p.x, p.y, x, y) || !isWater(grid[y][x])) continue;
                const d = Math.hypot(x - p.x, y - p.y);
                // A couple of tiles out reads best as a first cast.
                const score = Math.abs(d - 2);
                if (!best || score < best.score) best = {x, y, score};
            }
        }
        return best ? {x: best.x, y: best.y} : null;
    }

    return {
        RANGE, MAX_WAIT, LAND_MINUTES, LOST_MINUTES, FEET_PER_DEPTH, SPECIES, BY_ID,
        waterTemp, isIced, environment, habitatAt, describeSpot, structureOf, rates, odds,
        GUIDE, whenItBites, rollSize, standardWeight, landChance, fishItem, addFillets, eatFillets, SERVING_LB, cleanMinutes, cast, decide, HOOKSET, hooksetFor, startCast, updateFishing, setHook, reelIn,
        WAIT_MINUTES_PER_SECOND, catchCard,
        stringerFish, markStringer, stringerCard, startCleaning, cleaningNow, updateCleaning, stopCleaning, CLEAN_MINUTES_PER_SECOND, inRange, startTarget, pressureHere, pressureAt
    };
})();
