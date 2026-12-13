/** =========================
 *  Fishing - what bites, where and when.
 *
 *  In a shore chunk (Game.Areas.enterShore) the fishing pole casts to a
 *  tile up to RANGE away (BOTTOM_RANGE for a bottom rig, LURE_RANGE for a casting lure, which fishes the
 *  water it's reeled back through: see retrieveFrom). A cast waits up to MAX_WAIT game minutes for a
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
 *  the fish may still get away (big ones more often). What happens then (the
 *  cast itself, keeping or letting the fish go under Minnesota's rules, the
 *  stringer, cleaning and fillets, the catch log) is fishing-catch.js, which
 *  adds to this Game.Fishing.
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
    const {clamp} = Game.Util;
    const {Tile} = Game;

    const RANGE = 4;              // tiles, as the crow flies: a bobber, a jig or a bare hook
    const BOTTOM_RANGE = 6;       // a bottom rig: the sinker lobs it out to deeper water
    const LURE_RANGE = 8;         // a casting lure, made to be thrown and reeled back (see rangeFor)
    const MAX_WAIT = 30;          // game minutes a cast waits for a bite
    const FEET_PER_DEPTH = 3;
    const RATE_SCALE = 0.30;      // overall bites per hour, tuned so a good spot at a good time bites in minutes
    const PRESSURE_HALF_LIFE = 240;   // minutes for a fished-out spot to recover halfway

    function maxWaitFor(rig) {
        return !rig || rig.method === 'bobber' ? 15 : MAX_WAIT;
    }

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

    function dayOfYear(t) {
        return Game.Climate.dayOfYear(Math.floor(t / 1440)) + (t % 1440) / 1440;
    }

    /**
     * Whether spot `h` (from habitatAt) is under the ice in conditions `env`.
     * The lake freezes unevenly (see Game.Ice): deep water last, and in
     * spring the shallows first, so one spot can be open while another's iced.
     */
    function icedAt(env, h) {
        return !!env.iced && !h.ocean && Game.Ice.thickness(env.t, h.depth) > 0;
    }

    /** Whether the lakes are iced over at minute `t`, anywhere (see Game.Ice); the ocean never is. */
    function isIced(t, ocean) {
        return !ocean && Game.Ice.lake(t).inches > 0;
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
        return Tile.isWater(tile);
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
            ocean: tile.kind === 'ocean',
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
        // The water where the bait is: on the bottom, or as far down as it
        // rides (rig.feet: under a bobber, or a lure's running depth; over
        // deep water in summer, that's the warm water above the cold).
        const bottomWater = tempAtDepth(env.water[where], h.depth, h.ocean);
        const water = rig && rig.feet !== undefined
            ? tempAtDepth(env.water[where], Math.min(h.depth, rig.feet / FEET_PER_DEPTH), h.ocean) : bottomWater;
        const iced = icedAt(env, h);
        const weedVigor = 0.4 + 0.6 * smooth((bottomWater - 42) / 28);   // weeds grow on the bottom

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
        const tackle = rig ? Game.Tackle.factor(rig, sp, env, h, water, iced) : 1;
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
        const h = habitatAt(Game.world.grid, x, y);
        if (!h) return null;
        env = env || environment();
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const r = fishesRetrieve(rig) && p ? retrieveFrom(Game.world.grid, p.x, p.y, x, y) : null;
        const list = r ? retrieveRates(env, r, (tx, ty) => pressureHere(env.t, tx, ty), rig).list
            : rates(env, h, pressureHere(env.t, x, y), rig || null);
        const perHour = list.reduce((sum, s) => sum + s.rate, 0);
        return {
            spot: describeSpot(h), habitat: h, perHour,
            biteChance: 1 - Math.exp(-perHour * maxWaitFor(rig) / 60),
            species: list.map(s => ({id: s.id, name: s.name, share: s.rate / perHour, rate: s.rate}))
        };
    }

    // --- The retrieve: a casting lure fishes the water it's reeled back through ---
    // A lure lands on the tile aimed at, settles there a moment, then comes
    // back tile by tile toward the angler, lifts out at the shore and flies
    // out again, over and over through the wait. The odds and the animation
    // read the same timeline (lureAt, occupancy), so a fish bites on the tile
    // the lure is crossing at that moment. Minutes within one retrieve:
    //   [0, PAUSE)                    settling on the landing tile
    //   [PAUSE, PAUSE + n·TILE)       coming back, a tile every TILE minutes
    //   then FLIGHT                   lifted out and cast again
    // So the landing tile is fished for PAUSE + TILE/2 and each other tile for
    // TILE (see occupancy); the last half tile, at the angler's feet, is not.

    const RETRIEVE_TILE = 1.5;     // minutes to bring the lure across a tile
    const RETRIEVE_PAUSE = 1.5;    // minutes it settles where it lands (the first look a fish gets)
    const RETRIEVE_FLIGHT = 1;     // minutes to lift it out and cast again

    /**
     * The retrieve of a lure cast from (px, py) to (x, y) of `grid`: the
     * water tiles it crosses coming back, from where it lands toward the
     * angler, ending where the water does (the shore, or a point or island in
     * the way) or at the angler's own tile. {tiles: [{x, y, h, w}] (w: its
     * share of the time fished, in tiles), end: {x, y} (where it lifts out),
     * period (minutes)}, or null when (x, y) isn't water.
     */
    function retrieveFrom(grid, px, py, x, y) {
        if (!habitatAt(grid, x, y)) return null;
        const tiles = [];
        const seen = new Set();
        const dist = Math.hypot(px - x, py - y);
        const steps = Math.max(1, Math.ceil(dist * 8));
        let end = {x: px, y: py};
        for (let s = 0; s <= steps; s++) {
            const tx = Math.round(x + (px - x) * s / steps), ty = Math.round(y + (py - y) * s / steps);
            const k = tx + ',' + ty;
            if (seen.has(k)) continue;
            seen.add(k);
            if (tx === px && ty === py && tiles.length) break;   // (wading, it may be cast at the angler's feet)
            const h = habitatAt(grid, tx, ty);
            if (!h) { end = {x: tx, y: ty}; break; }
            tiles.push({x: tx, y: ty, h, w: 1});
        }
        tiles[0].w = (RETRIEVE_PAUSE + RETRIEVE_TILE / 2) / RETRIEVE_TILE;
        return {tiles, end, period: RETRIEVE_PAUSE + tiles.length * RETRIEVE_TILE + RETRIEVE_FLIGHT};
    }

    /** The minutes [from, to) of each retrieve that the lure spends over tile `i` of `r`. */
    function occupancy(r, i) {
        return i === 0 ? [0, RETRIEVE_PAUSE + RETRIEVE_TILE / 2]
            : [RETRIEVE_PAUSE + (i - 0.5) * RETRIEVE_TILE, RETRIEVE_PAUSE + (i + 0.5) * RETRIEVE_TILE];
    }

    /**
     * Where the lure of retrieve `r` is `minute` minutes after it first
     * lands: {x, y} (in tiles, between tile centres), `tile` (the index of
     * the tile it's fishing, -1 when none), and `flight` (0-1 while it's in
     * the air between casts, else null).
     */
    function lureAt(r, minute) {
        const n = r.tiles.length;
        const start = r.tiles[0], end = r.end;
        const tau = ((minute % r.period) + r.period) % r.period;
        if (tau < RETRIEVE_PAUSE) return {x: start.x, y: start.y, tile: 0, flight: null};
        const s = (tau - RETRIEVE_PAUSE) / RETRIEVE_TILE;
        if (s < n) {
            // Straight in, at an even pace: the tiles it's over are for the odds, not the path drawn.
            const f = s / n, near = Math.round(s);
            return {x: start.x + (end.x - start.x) * f, y: start.y + (end.y - start.y) * f, tile: near < n ? near : -1, flight: null};
        }
        const t = (tau - RETRIEVE_PAUSE - n * RETRIEVE_TILE) / RETRIEVE_FLIGHT;
        return {x: end.x + (start.x - end.x) * t, y: end.y + (start.y - end.y) * t, tile: -1, flight: t};
    }

    /**
     * The whole minute nearest `want` (from 1 to `limit`) at which the lure
     * of `r` is over tile `i`, or null if there's none. A bite or snag drawn
     * for that tile happens then, so it's where the lure is when it does.
     */
    function minuteOnTile(r, i, want, limit) {
        const [a, b] = occupancy(r, i);
        let best = null;
        for (let k = Math.max(0, Math.floor(want / r.period) - 1); k * r.period <= limit; k++) {
            for (let m = Math.ceil(k * r.period + a); m < k * r.period + b; m++) {
                if (m < 1 || m > limit) continue;
                if (best === null || Math.abs(m - want) < Math.abs(best - want)) best = m;
            }
            if (best !== null && k * r.period > want) break;
        }
        return best;
    }

    /**
     * Bites per hour along retrieve `r` in conditions `env`: each tile's
     * rates (rates(), with `pressureOf(x, y)` there) averaged by the time the
     * lure spends over it. {list (per species, sorted, as rates() gives),
     * perTile (each tile's list)}. `tileRates(tile)`, if given, stands in for
     * rates() on each tile (Game.Angler weighs many casts, and keeps each
     * tile's rates for the next).
     */
    function retrieveRates(env, r, pressureOf, rig, tileRates) {
        const perTile = r.tiles.map(tile => tileRates ? tileRates(tile) : rates(env, tile.h, pressureOf(tile.x, tile.y), rig));
        const weight = r.tiles.reduce((sum, tile) => sum + tile.w, 0);
        const byId = {};
        perTile.forEach((list, i) => {
            for (const s of list) {
                const e = byId[s.id] || (byId[s.id] = {id: s.id, name: s.name, rate: 0});
                e.rate += s.rate * r.tiles[i].w / weight;
            }
        });
        return {list: Object.values(byId).sort((a, b) => b.rate - a.rate), perTile};
    }

    /** The chance a cast with `rig` snags somewhere along retrieve `r`: each tile's, by the time spent over it. */
    function retrieveSnagChance(rig, r) {
        const weight = r.tiles.reduce((sum, tile) => sum + tile.w, 0);
        return r.tiles.reduce((sum, tile) => sum + tile.w * Game.Tackle.snagChance(rig, tile.h), 0) / weight;
    }

    /** Whether `rig` fishes the retrieve rather than the one tile it's cast to (casting lures). */
    function fishesRetrieve(rig) {
        return !!rig && rig.method === 'cast';
    }

    /** How far (tiles) `rig` can be cast: casting lures farthest, then a weighted bottom rig, then the rest. */
    function rangeFor(rig) {
        return fishesRetrieve(rig) ? LURE_RANGE : rig && rig.method === 'bottom' ? BOTTOM_RANGE : RANGE;
    }

    // --- Fishing pressure ---
    // Each cast leaves pressure on the tile it lands on (more for a fish
    // caught), felt less and less out to PRESSURE_REACH tiles, fading by half
    // every PRESSURE_HALF_LIFE minutes: a spot fished hard slows down, and
    // moving along the shore finds fresh fish.

    const PRESSURE_REACH = 2;

    function placeKey() {
        return Game.Areas.placeKey();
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

    return {
        RANGE, BOTTOM_RANGE, LURE_RANGE, rangeFor, maxWaitFor, MAX_WAIT, FEET_PER_DEPTH, SPECIES, BY_ID, GUIDE, whenItBites, isWater,
        waterTemp, isIced, icedAt, environment, habitatAt, describeSpot, structureOf, rates, odds,
        retrieveFrom, occupancy, lureAt, minuteOnTile, retrieveRates, retrieveSnagChance, fishesRetrieve,
        pressureHere, pressureAt, addPressure,
        rollSize, standardWeight, bignessOf, landChance
    };
})();
