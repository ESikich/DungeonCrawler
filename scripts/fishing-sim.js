// Simulates fishing to check the odds in src/fishing/fishing.js against how fishing goes
// in Minnesota.
//
// Generates real shore chunks (lake and ocean, several worlds), then fishes
// them at random moments through a year of the game's own weather: a
// "typical" angler casting anywhere in range, and a "skilled" one who picks
// the best spot. Reports catch rates by season, the species mix, the daily
// and weather curves, what edges, layer combinations and drop-offs are worth,
// fish sizes, and whole fishing trips (fish per trip, empty trips, what a
// day brings home), each against a target range (OK / LOW / HIGH).
//
//   node scripts/fishing-sim.js            the full report
//   node scripts/fishing-sim.js --quick    fewer samples (faster, noisier)
//   node scripts/fishing-sim.js --seed N   other worlds (the default is fixed, so runs compare)
//
// The targets are rough, for a game: typical creel-survey catch rates and
// catch makeup for Minnesota lakes, the usual size of each species and how
// often a trophy turns up, and what anglers know about when fish bite.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {smokeScripts} = require('./manifest');

const rootDir = path.resolve(__dirname, '..');
const quick = process.argv.includes('--quick');
const seedArg = process.argv.indexOf('--seed');
const worldSeed = seedArg >= 0 ? Number(process.argv[seedArg + 1]) >>> 0 : 20190906;

const context = vm.createContext({
    console, setTimeout, clearTimeout, navigator: {userAgent: 'fishing-sim'}, window: {},
    document: {addEventListener() {}, getElementById() { return null; }, createElement() { return {}; }},
    alert(message) { throw new Error(message); },
    requestAnimationFrame() { return 0; }, cancelAnimationFrame() {}
});
for (const file of smokeScripts) vm.runInContext(fs.readFileSync(path.join(rootDir, file), 'utf8'), context, {filename: file});
// The same worlds every run, so runs compare.
vm.runInContext(`
    (function() {
        let s = ${worldSeed};
        Math.random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    })();
    Game.Controller.init({canvasId: 'sim', renderer: {init() { return true; }, render() {}}, inputHandler: {setup() {}}});
`, context);

// --- Targets ---

const TARGETS = {
    // Fish landed per hour of waiting for bites, casting anywhere in range,
    // between 5 am and 10 pm: shore anglers in Minnesota, who catch less
    // than anglers in boats.
    catchRate: {
        'lake spring': [0.4, 0.9], 'lake summer': [0.6, 1.2], 'lake fall': [0.4, 0.9], 'lake ice': [0.2, 0.5],
        // The big cold water is slow from shore.
        'ocean spring': [0.05, 0.25], 'ocean summer': [0.1, 0.4], 'ocean fall': [0.15, 0.5], 'ocean winter': [0.03, 0.18]
    },
    // Share of the catch. Sunfish = bluegill + pumpkinseed.
    mix: {
        'lake summer': {sunfish: [0.30, 0.50], perch: [0.12, 0.25], crappie: [0.04, 0.12], largemouth: [0.04, 0.10],
            pike: [0.04, 0.10], walleye: [0.03, 0.10], rockbass: [0.02, 0.07], smallmouth: [0.02, 0.07],
            bullhead: [0.02, 0.07], carp: [0.01, 0.05], sucker: [0.01, 0.05], cisco: [0, 0.03], burbot: [0, 0.02],
            muskie: [0.001, 0.006], sturgeon: [0, 0.003]},
        'lake ice': {perch: [0.30, 0.50], sunfish: [0.15, 0.35], crappie: [0.07, 0.16], walleye: [0.05, 0.14],
            pike: [0.04, 0.12], burbot: [0.01, 0.06], cisco: [0.01, 0.06]},
        'ocean summer': {laketrout: [0.15, 0.35], cisco: [0.15, 0.35], coho: [0.04, 0.15], walleye: [0.05, 0.18],
            perch: [0.03, 0.15], smallmouth: [0.02, 0.10], sucker: [0.03, 0.12], burbot: [0, 0.05],
            chinook: [0.005, 0.04], sturgeon: [0, 0.01]},
        'ocean fall': {coho: [0.12, 0.35], chinook: [0.02, 0.08], laketrout: [0.12, 0.30], cisco: [0.10, 0.30]}
    },
    // Ratios of bite rates (summer lake unless named). Wider than an angler's
    // rule of thumb on purpose: conditions and spots should matter.
    curves: {
        'dawn+dusk vs midday': [1.5, 2.5],
        'night vs midday': [0.3, 0.8],
        'walleye dusk vs midday': [4, 10],
        'falling barometer vs after a cold front': [2.5, 4.5],
        'walleye on a drop-off vs flat': [1.4, 2.2],
        'smallmouth on a drop-off vs flat': [1.2, 1.7],
        'pike on a weed edge vs inside the bed': [1.3, 1.9],
        'perch on a weed edge vs inside the bed': [1.2, 2.2],
        'bluegill on a weed edge vs inside the bed': [0.8, 1.3],
        'smallmouth on weedy rocks vs bare rocks (any water)': [1.05, 1.3],
        'skilled angler vs typical': [1.8, 3.5],
        'good vs bad summer daytime moments (90th/10th)': [5, 12],
        'good vs bad spots, same moment (90th/10th)': [4, 10]
    },
    // Casting lures fish the water they're reeled back through (lake, summer
    // and fall days). The path shouldn't change what lures catch on the whole,
    // but where it runs should matter, if less than where it lands: cast onto
    // open water, a retrieve back through weeds (pike) or past rocks (bass)
    // should carry some of what that cover is worth on a single tile. Measured
    // as log(retrieve ratio) / log(single-tile ratio): 0 the path counts for
    // nothing, 1 as much as landing in it. Dragging through rocks should snag
    // more than landing on them with clear water behind.
    // A worm on the bottom against one under a bobber (summer lake, from
    // shore). By day the bobber does a bit better: sunfish and perch come up
    // to it, and a bottom bait is lost in the weeds. On a clean, shallow
    // bottom it's about even; in deep water a float set shallow fishes over
    // the perch and walleye, and the bottom rig does much better. At night the bottom rig is the way to fish: bullheads,
    // walleye and carp feed along the bottom, and a float is hard to watch.
    // Bottom feeders (bullhead, carp, sucker, sturgeon, burbot) make up much
    // more of what it catches.
    bottom: {
        'bottom rig vs bobber (worms), by day': [0.6, 0.9],
        'bottom rig vs bobber (worms), shallow clean bottom by day': [0.85, 1.3],
        'bottom rig vs bobber (worms), deeper than 12 ft by day': [1.3, 3],
        'bottom rig vs bobber (worms), at night': [1.3, 2.5],
        'share of bottom feeders, bottom rig + worm': [0.20, 0.45],
        'share of bottom feeders, bobber + worm': [0.03, 0.15]
    },
    lures: {
        'lures along the retrieve vs the landing tile alone': [0.8, 1.2],
        'pike on a spinner: weeds on the way back (share of a tile)': [0.3, 0.9],
        'bass on a crankbait: rocks on the way back (share of a tile)': [0.3, 0.9],
        // Snags per cast (30 minutes of casting); about 70% of them lose the lure.
        'snags per cast with a spinner': [0.03, 0.10],
        'snags: retrieved mostly over rocks vs landing on rocks alone': [1.2, 3]
    },
    // Fishing trips with the real cast rules (a plain pole waits up to 15 minutes;
    // fish caught from a shore make it slower for a while). Fish landed per
    // trip, on average, and the share of trips that land nothing.
    trips: {
        'lake summer, 3 h at dawn': {mean: [2, 4.5], zero: [0.03, 0.20]},
        'lake summer, 3 h at midday': {mean: [1.5, 4], zero: [0.05, 0.25]},
        'lake summer, 3 h at dusk': {mean: [2, 4.5], zero: [0.03, 0.20]},
        'lake spring, 3 h at dusk': {mean: [1.5, 3.5], zero: [0.05, 0.25]},
        'lake fall, 3 h at dusk': {mean: [1.5, 3.5], zero: [0.05, 0.25]},
        'lake ice, 3 h at dusk': {mean: [0.7, 2.5], zero: [0.15, 0.45]},
        'ocean summer, 3 h at dawn': {mean: [0.3, 1.2], zero: [0.35, 0.75]},
        'ocean fall, 3 h at dawn': {mean: [0.4, 1.5], zero: [0.30, 0.65]},
        'lake summer, all day (5 am-9:30 pm)': {mean: [8, 14], zero: [0, 0.03]}
    },
    // Typical weight (lb) at a length (in), from angler length-weight charts.
    weights: {
        bluegill: [9, 0.5, 0.7], largemouth: [20, 4, 5.2], perch: [12, 0.8, 1.05], crappie: [12, 0.9, 1.2],
        pike: [36, 10, 13], muskie: [50, 25, 32], walleye: [28, 7.5, 9.5], smallmouth: [20, 4, 5],
        laketrout: [30, 9, 11.5], sturgeon: [50, 25, 35]
    },
    // Length (in): median, and the share at least as long as a trophy mark.
    sizes: {
        bluegill: {median: [6.5, 7.5], over: [9, 0.02, 0.08]}, pumpkinseed: {median: [5.5, 6.5]},
        perch: {median: [7, 9], over: [12, 0.02, 0.08]}, crappie: {median: [8.5, 10.5], over: [12, 0.05, 0.15]},
        largemouth: {median: [11, 14.5], over: [18, 0.03, 0.10]}, smallmouth: {median: [11, 14.5], over: [18, 0.03, 0.08]},
        pike: {median: [19, 25], over: [30, 0.06, 0.15], over2: [36, 0.01, 0.03]},
        walleye: {median: [13, 17], over: [20, 0.08, 0.18], over2: [28, 0.003, 0.015]},
        muskie: {median: [34, 42], over: [50, 0.04, 0.12]}, bullhead: {median: [9, 11]}, rockbass: {median: [7, 9]},
        laketrout: {median: [18, 24]}, coho: {median: [18, 24]}, chinook: {median: [24, 32]}, cisco: {median: [10, 14]},
        burbot: {median: [16, 22]}, sturgeon: {median: [40, 55]}, carp: {median: [18, 25]}, sucker: {median: [13, 17]}
    }
};

// --- The simulation (runs inside the game) ---

function simulate(opts) {
    const F = Game.Fishing;
    let seed = opts.seed >>> 0;
    const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const LAND = 0.8;   // about how many bites are landed

    // Real shores: a row of spots per world, lake and ocean.
    const shores = [];
    const weatherSeeds = [];
    for (let w = 0; w < opts.worlds; w++) {
        Game.Controller.initGame();
        weatherSeeds.push(Game.world.overworldSeed);
        const eid = Game.world.playerEid;
        const p = Game.ECS.getComponent(eid, 'position');
        const home = {x: p.x, y: p.y};
        const startX = Math.max(0, Math.min(home.x - 6, Game.world.grid[0].length - opts.perWorld));
        for (const [kind, row] of [['lake', home.y], ['ocean', home.y > 0 ? home.y - 1 : 1]]) {
            for (let i = 0; i < opts.perWorld; i++) {
                p.x = startX + i; p.y = row;
                Game.world.grid[p.y][p.x] = Game.Tile.grass();
                Game.Areas.enterShore(1, 0, kind === 'lake' ? Game.Tile.water() : Game.Tile.ocean());
                const g = Game.world.grid;
                const me = Game.ECS.getComponent(eid, 'position');
                // Where a bait can be cast (RANGE), and a casting lure (LURE_RANGE, with its retrieve from here).
                const spots = [], lureSpots = [];
                for (let y = me.y - F.LURE_RANGE; y <= me.y + F.LURE_RANGE; y++) {
                    for (let x = me.x - F.LURE_RANGE; x <= me.x + F.LURE_RANGE; x++) {
                        if (!Game.Util.inBounds(x, y) || !F.inRange(me.x, me.y, x, y, F.LURE_RANGE)) continue;
                        const h = F.habitatAt(g, x, y);
                        if (!h) continue;
                        lureSpots.push(Object.assign({}, h, {x, y, d: Math.hypot(x - me.x, y - me.y), retrieve: F.retrieveFrom(g, me.x, me.y, x, y)}));
                        if (F.inRange(me.x, me.y, x, y)) spots.push(Object.assign(h, {x, y}));
                    }
                }
                if (spots.length) shores.push({kind, grid: g, spots, lureSpots, from: {x: me.x, y: me.y}});
                Game.Turn.move(eid, -1, me.y);
            }
        }
    }

    globalThis.__simShores = shores;
    globalThis.__simWeatherSeeds = weatherSeeds;

    // What the shores offer.
    const offer = {spots: 0, edge: 0, structure: 0, combo: 0, steep: [], stacks: {}};
    for (const s of shores) for (const h of s.spots) {
        offer.spots++;
        if (h.edge >= 0.75) offer.edge++;
        if (F.structureOf(h) >= 0.5) offer.structure++;
        if (h.layers.length >= 2) {
            offer.combo++;
            const k = h.layers.join('+');
            offer.stacks[k] = (offer.stacks[k] || 0) + 1;
        }
        offer.steep.push(h.steep);
    }
    offer.steep.sort((a, b) => a - b);
    const q = f => +offer.steep[Math.floor(f * (offer.steep.length - 1))].toFixed(2);
    offer.steepQuantiles = {p25: q(0.25), p50: q(0.5), p75: q(0.75), p90: q(0.9)};
    delete offer.steep;

    const season = (env, kind) => {
        const m = Math.floor(env.doy / 30.44) % 12;
        if (kind === 'lake' && env.iced) return 'ice';
        if (m >= 3 && m <= 4) return 'spring';
        if (m >= 5 && m <= 7) return 'summer';
        if (m >= 8 && m <= 10) return 'fall';
        return 'winter';
    };
    const acc = {};
    const add = (key, value, weight = 1) => {
        const a = acc[key] || (acc[key] = {sum: 0, w: 0});
        a.sum += value * weight; a.w += weight;
    };
    const mix = {};
    const addMix = (key, list, weight) => {
        const m = mix[key] || (mix[key] = {});
        for (const s of list) m[s.id] = (m[s.id] || 0) + s.rate * weight;
    };
    const total = list => list.reduce((sum, s) => sum + s.rate, 0);
    const rateOf = (list, id) => { const s = list.find(x => x.id === id); return s ? s.rate : 0; };
    const daytime = [], spotSpread = [];
    const spread = values => {
        const v = values.slice().sort((a, b) => a - b);
        const lo = v[Math.floor(0.1 * (v.length - 1))], hi = v[Math.floor(0.9 * (v.length - 1))];
        return lo > 0 ? hi / lo : NaN;
    };

    for (let i = 0; i < opts.times; i++) {
        Game.world.overworldSeed = weatherSeeds[i % weatherSeeds.length];
        const t = Math.floor(rng() * 365) * 1440 + Math.floor(rng() * 1440);
        const env = F.environment(t);
        if (env.thunder > 0.3) continue;   // no fishing in a thunderstorm
        const hour = Math.floor(env.minutes / 60);
        const fishingHours = hour >= 5 && hour < 22;
        const lowLight = env.low > 0.5, midday = env.day > 0.95 && hour >= 11 && hour < 15, night = env.night > 0.95;
        for (const shore of shores) {
            const h = shore.spots[Math.floor(rng() * shore.spots.length)];
            const list = F.rates(env, h, 0);
            const perHour = total(list);
            const s = season(env, shore.kind);
            const key = shore.kind + ' ' + s;
            if (fishingHours) {
                add('rate|' + key, perHour * LAND);
                add('bite|' + key, 1 - Math.exp(-perHour * F.maxWaitFor(null) / 60));
                addMix(key, list, 1);
            }
            if (shore.kind === 'lake' && s === 'summer') {
                if (hour >= 6 && hour < 21) daytime.push(perHour);
                add('hour|' + hour, perHour);
                if (lowLight) { add('low', perHour); add('walleyeLow', rateOf(list, 'walleye')); }
                if (midday) { add('mid', perHour); add('walleyeMid', rateOf(list, 'walleye')); }
                if (night) add('night', perHour);
                if (env.day > 0.5) {
                    if (env.pressureTrend < -1) add('falling', perHour);
                    if (env.frontPhase < 0.22 && env.cover < 0.3) add('postFront', perHour);
                }
            }
            if ((s === 'summer' || s === 'fall') && fishingHours) {
                // What a spot is worth: the same moment, every spot of the shore, sorted by kind.
                if (shore.kind === 'lake') spotSpread.push(spread(shore.spots.map(spot => total(F.rates(env, spot, 0)))));
                for (const spot of shore.spots) {
                    if (shore.kind !== 'lake' && !(spot.layers.length === 1 && spot.layers[0] === 'rock')) continue;
                    const l = F.rates(env, spot, 0);
                    const st = F.structureOf(spot);
                    const plants = spot.layers.some(k => k === 'weeds' || k === 'lilyPad');
                    const tag = (name, value) => add(name, value);
                    if (shore.kind === 'lake' && st >= 0.5) { tag('walleyeDrop', rateOf(l, 'walleye')); tag('smallDrop', rateOf(l, 'smallmouth')); }
                    if (shore.kind === 'lake' && st <= 0.05) { tag('walleyeFlat', rateOf(l, 'walleye')); tag('smallFlat', rateOf(l, 'smallmouth')); }
                    if (shore.kind === 'lake' && plants && spot.edgeOf === 'weeds' && st < 0.3) {
                        if (spot.edge >= 0.75) { tag('pikeEdge', rateOf(l, 'pike')); tag('perchEdge', rateOf(l, 'perch')); tag('gillEdge', rateOf(l, 'bluegill')); }
                        if (spot.edge <= 0.2) { tag('pikeIn', rateOf(l, 'pike')); tag('perchIn', rateOf(l, 'perch')); tag('gillIn', rateOf(l, 'bluegill')); }
                    }
                    if (spot.layers.length === 1 && spot.layers[0] === 'rock') {
                        // Weedy rocks are rare in reach, so: the same spot with weeds grown over it.
                        tag('smallRock', rateOf(l, 'smallmouth'));
                        tag('smallRockWeeds', rateOf(F.rates(env, Object.assign({}, spot, {layers: ['rock', 'weeds']}), 0), 'smallmouth'));
                    }
                }
            }
            if (fishingHours && i % 4 === 0) {
                let best = 0;
                for (const spot of shore.spots) best = Math.max(best, total(F.rates(env, spot, 0)));
                add('skilled|' + shore.kind, best);
                add('typical|' + shore.kind, perHour);
            }
        }
    }

    // Sizes.
    const sizes = {};
    for (const sp of F.SPECIES) {
        const lengths = [];
        for (let i = 0; i < opts.sizes; i++) lengths.push(F.rollSize(sp, rng).inches);
        lengths.sort((a, b) => a - b);
        sizes[sp.id] = lengths;
    }
    const mean = k => acc[k] && acc[k].w ? acc[k].sum / acc[k].w : NaN;
    const means = {};
    for (const k of Object.keys(acc)) means[k] = mean(k);
    const finite = spotSpread.filter(Number.isFinite).sort((a, b) => a - b);
    means.daytimeSpread = spread(daytime);
    means.spotSpread = finite[Math.floor(finite.length / 2)];
    return {shores: shores.length, offer, means, mix, sizes};
}


// --- Fishing trips (runs inside the game, on the shores simulate() made) ---

function fishTrips(opts) {
    const F = Game.Fishing;
    let seed = opts.seed >>> 0;
    const rng = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const shores = globalThis.__simShores, weatherSeeds = globalThis.__simWeatherSeeds;
    const total = list => list.reduce((sum, s) => sum + s.rate, 0);
    const GAME_START_DOY = Game.Climate.dayOfYear(0);
    const dayFor = doy => ((Math.round(doy) - GAME_START_DOY) % 365 + 365) % 365;
    // Sunrise and sunset (minutes) on game day `day`.
    function sun(day) {
        let rise = 360, set = 1140;
        for (let m = 0; m < 1440; m += 5) {
            const a = Game.Astro.sun(Game.Astro.toUTC(day, m)).altitude, b = Game.Astro.sun(Game.Astro.toUTC(day, m + 5)).altitude;
            if (a < -0.8 && b >= -0.8) rise = m;
            if (a >= -0.8 && b < -0.8) set = m;
        }
        return {rise, set};
    }
    // One trip: cast after cast from `start` for `minutes`, as the game does it.
    function trip(shore, start, minutes, skilled) {
        let t = start, casts = 0;
        const fish = [], pressure = {};
        const R = Game.FishingRules, tally = R.freshTally(Math.floor(start / 1440));
        while (t < start + minutes) {
            const env = F.environment(t);
            if (env.thunder > 0.3) { t += 30; continue; }        // wait out the storm
            let list, spot;
            if (skilled) {
                let best = -1;
                for (const s of shore.spots) {
                    const l = F.rates(env, s, F.pressureAt(pressure, t, s.x, s.y)), r = total(l);
                    if (r > best) { best = r; list = l; spot = s; }
                }
            } else {
                spot = shore.spots[Math.floor(rng() * shore.spots.length)];
                list = F.rates(env, spot, F.pressureAt(pressure, t, spot.x, spot.y));
            }
            const press = (amount) => {
                const k = spot.x + ',' + spot.y, old = pressure[k];
                pressure[k] = {x: spot.x, y: spot.y, at: t,
                    load: (old ? old.load * Math.pow(0.5, (t - old.at) / 240) : 0) + amount};
            };
            const perHour = total(list);
            casts++;
            const wait = perHour > 0 ? -Math.log(Math.max(1e-9, rng())) / perHour * 60 : Infinity;
            const maxWait = F.maxWaitFor(null);
            if (wait > maxWait) {
                t += maxWait;
                press(0.1 * maxWait / F.MAX_WAIT);
                continue;
            }
            t += Math.max(1, Math.round(wait));
            let pick = rng() * perHour, chosen = list[list.length - 1];
            for (const s of list) { pick -= s.rate; if (pick <= 0) { chosen = s; break; } }
            const sp = F.BY_ID[chosen.id];
            const size = F.rollSize(sp, rng);
            const landed = rng() < F.landChance(sp, size);
            press(landed ? 1 : 0.4);
            t += landed ? F.landMinutes(Math.hypot(spot.x - shore.from.x, spot.y - shore.from.y)) : F.LOST_MINUTES;
            if (landed) {
                const rule = R.verdict(sp.id, size.inches, Game.Astro.date(Math.floor(t / 1440)), tally);
                if (rule.keep) R.count(sp.id, size.inches, tally);
                fish.push({id: sp.id, inches: size.inches, rare: !!sp.rarity, kept: rule.keep, why: rule.why});
            }
        }
        return {casts, fish};
    }
    const scenarios = [
        ['lake summer, 3 h at dawn', 'lake', [160, 240], 'dawn', 180],
        ['lake summer, 3 h at midday', 'lake', [160, 240], 'midday', 180],
        ['lake summer, 3 h at dusk', 'lake', [160, 240], 'dusk', 180],
        ['lake spring, 3 h at dusk', 'lake', [128, 155], 'dusk', 180],
        ['lake fall, 3 h at dusk', 'lake', [250, 295], 'dusk', 180],
        ['lake ice, 3 h at dusk', 'lake', [10, 60], 'dusk', 180],
        ['ocean summer, 3 h at dawn', 'ocean', [160, 240], 'dawn', 180],
        ['ocean fall, 3 h at dawn', 'ocean', [250, 295], 'dawn', 180],
        ['lake summer, all day (5 am-9:30 pm)', 'lake', [160, 240], 'allday', 990]
    ];
    const results = {}, bobberCases = [];
    for (const [name, kind, [from, to], when, minutes] of scenarios) {
        const pool = shores.filter(s => s.kind === kind);
        const res = {typical: [], skilled: []};
        const n = when === 'allday' ? Math.ceil(opts.trips / 3) : opts.trips;
        for (let i = 0; i < n; i++) {
            Game.world.overworldSeed = weatherSeeds[i % weatherSeeds.length];
            const day = dayFor(from + rng() * (to - from));
            const {rise, set} = sun(day);
            const startMin = when === 'dawn' ? rise - 30 : when === 'dusk' ? set - 150 : when === 'midday' ? 660 : 300;
            const shore = pool[Math.floor(rng() * pool.length)];
            const start = day * 1440 + startMin;
            if (kind === 'lake' && from === 160 && minutes === 180) {
                bobberCases.push({shore, start, minutes, weatherSeed: Game.world.overworldSeed});
            }
            res.typical.push(trip(shore, start, minutes, false));
            if (i % 3 === 0) res.skilled.push(trip(shore, start, minutes, true));
        }
        results[name] = res;
    }
    const rig = Game.Tackle.RIG['bobber-worm'];
    const bobber = {timeout: F.maxWaitFor(rig), trips: bobberCases.length, casts: 0, bites: 0, timeouts: 0, landed: 0, empty: 0};
    const eid = Game.world.playerEid;
    Game.ECS.getComponent(eid, 'inventory').items.push(Game.Items.dataFor('tackleBox'));
    const player = Game.ECS.getComponent(eid, 'position');
    function resetBobberTrip({shore, start, minutes, weatherSeed}) {
        Game.world.grid = shore.grid;
        Object.assign(player, shore.from);
        Game.world.overworldSeed = weatherSeed;
        Game.state.day = Math.floor(start / 1440);
        Game.state.timeMinutes = start % 1440;
        Game.state.fishingPressure = {};
        Game.Tackle.state().bait.worm = minutes;
    }
    for (const sample of bobberCases) {
        resetBobberTrip(sample);
        const {shore, start, minutes} = sample;
        const before = bobber.landed;
        while (Game.Clock.totalMinutes() < start + minutes) {
            const spot = shore.spots[Math.floor(rng() * shore.spots.length)];
            const cast = F.cast(spot.x, spot.y, rng, rig);
            if (cast.reason === 'thunder') { Game.Clock.advance(30); continue; }
            if (!cast.ok) throw new Error('Bobber simulation cast failed: ' + cast.reason);
            bobber.casts++;
            if (cast.bite) bobber.bites++;
            if (cast.caught) bobber.landed++;
            if (!cast.bite && !cast.snag) {
                if (cast.waited !== bobber.timeout) throw new Error('Unexpected bobber timeout: ' + cast.waited);
                bobber.timeouts++;
            }
        }
        if (bobber.landed === before) bobber.empty++;
    }
    // Input timings are assumptions in real seconds. Fish land only when the
    // simulated button press hits the moving zone in the actual minigame.
    const players = [
        {name: 'Learning', aim: 3, reaction: 0.55, error: 0.55, choice: 2, guide: 4},
        {name: 'Practiced', aim: 1, reaction: 0.25, error: 0.28, choice: 0.8, guide: 2}
    ];
    const frame = 1 / 60;
    for (const player of players) {
        player.seconds = 0;
        player.landed = 0;
        player.bites = 0;
        player.casts = 0;
        for (const sample of bobberCases) {
            resetBobberTrip(sample);
            Game.state.fishLog = {};
            while (Game.Clock.totalMinutes() < sample.start + sample.minutes) {
                const spot = sample.shore.spots[Math.floor(rng() * sample.shore.spots.length)];
                const run = F.startCast(spot.x, spot.y, rng, rig);
                if (run.reason === 'thunder') { Game.Clock.advance(30); continue; }
                if (!run.ok) throw new Error('Interactive bobber cast failed: ' + run.reason);
                player.casts++;
                player.seconds += player.aim;
                let strikeIn = Infinity;
                while (run.phase !== 'done') {
                    const previous = run.phase;
                    F.updateFishing(run, frame);
                    player.seconds += frame;
                    if (run.phase !== 'bite') continue;
                    if (previous === 'wait') {
                        player.bites++;
                        const h = run.hook;
                        const centerTime = (h.start + h.width / 2) / h.speed;
                        strikeIn = Math.max(player.reaction, centerTime + (2 * rng() - 1) * player.error);
                    } else {
                        strikeIn -= frame;
                        if (strikeIn <= 0) F.setHook(run);
                    }
                }
                if (run.result.caught) {
                    player.landed++;
                    player.seconds += player.choice + (run.result.catch.isNew ? player.guide : 0);
                    F.decide(run.result.catch, false);
                }
            }
        }
    }
    return {results, bobber, players};
}

const opts = {seed: 12345, worlds: quick ? 2 : 3, perWorld: quick ? 5 : 8, times: quick ? 1500 : 5000, sizes: 4000};
const started = Date.now();
const r = vm.runInContext('(' + simulate.toString() + ')(' + JSON.stringify(opts) + ')', context);
const {results: trips, bobber, players} = vm.runInContext('(' + fishTrips.toString() + ')(' + JSON.stringify({seed: 999, trips: quick ? 90 : 300}) + ')', context);

// --- Report ---

const verdict = (value, [lo, hi]) => !Number.isFinite(value) ? 'n/a ' : value < lo ? 'LOW ' : value > hi ? 'HIGH' : 'ok  ';
const fmt = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '-';
const out = [];
let misses = 0;
const line = (label, value, range, d = 2) => {
    const v = verdict(value, range);
    if (v.trim() !== 'ok' && v.trim() !== 'n/a') misses++;
    out.push(`  ${v} ${label.padEnd(44)} ${fmt(value, d).padStart(7)}   target ${fmt(range[0], d)}-${fmt(range[1], d)}`);
};

out.push(`Fishing simulation: ${r.shores} shores, ${opts.times} moments through a year (${((Date.now() - started) / 1000).toFixed(0)} s)`);
const o = r.offer;
out.push(`Spots in casting range: ${o.spots}; weed/rock edges ${(100 * o.edge / o.spots).toFixed(0)}%, drop-offs ${(100 * o.structure / o.spots).toFixed(0)}%, stacked layers ${(100 * o.combo / o.spots).toFixed(0)}%`);
out.push(`Bottom steepness (depth tiles per tile): ${JSON.stringify(o.steepQuantiles)}`);
out.push(`Stacked layers: ${JSON.stringify(o.stacks)}`);

out.push('', 'Fish landed per hour (5 am-10 pm, casting anywhere), and the chance a bare-hook cast gets a bite before timeout:');
for (const [key, range] of Object.entries(TARGETS.catchRate)) {
    line(key + `   (bite ${(100 * r.means['bite|' + key]).toFixed(0)}% of casts)`, r.means['rate|' + key], range);
}

for (const [key, targets] of Object.entries(TARGETS.mix)) {
    const m = r.mix[key] || {};
    const sum = Object.values(m).reduce((a, b) => a + b, 0);
    const share = id => id === 'sunfish' ? ((m.bluegill || 0) + (m.pumpkinseed || 0)) / sum : (m[id] || 0) / sum;
    out.push('', `Catch makeup, ${key}:`);
    for (const [id, range] of Object.entries(targets)) line(id, share(id), range, 3);
    const others = Object.keys(m).filter(id => !targets[id] && !(targets.sunfish && (id === 'bluegill' || id === 'pumpkinseed')))
        .map(id => [id, m[id] / sum]).filter(([, s]) => s >= 0.005).sort((a, b) => b[1] - a[1]);
    if (others.length) out.push('        also: ' + others.map(([id, s]) => `${id} ${(100 * s).toFixed(1)}%`).join(', '));
}

const M = r.means;
out.push('', 'Curves (ratios of bite rates; summer lake unless named):');
const ratio = (a, b) => M[a] / M[b];
const curveValues = {
    'dawn+dusk vs midday': ratio('low', 'mid'),
    'night vs midday': ratio('night', 'mid'),
    'walleye dusk vs midday': ratio('walleyeLow', 'walleyeMid'),
    'falling barometer vs after a cold front': ratio('falling', 'postFront'),
    'walleye on a drop-off vs flat': ratio('walleyeDrop', 'walleyeFlat'),
    'smallmouth on a drop-off vs flat': ratio('smallDrop', 'smallFlat'),
    'pike on a weed edge vs inside the bed': ratio('pikeEdge', 'pikeIn'),
    'perch on a weed edge vs inside the bed': ratio('perchEdge', 'perchIn'),
    'bluegill on a weed edge vs inside the bed': ratio('gillEdge', 'gillIn'),
    'smallmouth on weedy rocks vs bare rocks (any water)': ratio('smallRockWeeds', 'smallRock'),
    'good vs bad summer daytime moments (90th/10th)': M.daytimeSpread,
    'good vs bad spots, same moment (90th/10th)': M.spotSpread,
    'skilled angler vs typical': (M['skilled|lake'] + M['skilled|ocean']) / (M['typical|lake'] + M['typical|ocean'])
};
for (const [name, range] of Object.entries(TARGETS.curves)) line(name, curveValues[name], range);

out.push('', 'Bites per hour through a summer day (lake):');
const hours = Array.from({length: 24}, (_, h) => M['hour|' + h]);
const peak = Math.max(...hours.filter(Number.isFinite));
for (let h = 0; h < 24; h++) {
    out.push(`  ${String(h).padStart(2, '0')}:00 ${fmt(hours[h])} ${'#'.repeat(Math.round(40 * (hours[h] || 0) / peak))}`);
}

out.push('', 'Sizes (inches):');
for (const [id, t] of Object.entries(TARGETS.sizes)) {
    const L = r.sizes[id];
    const median = L[Math.floor(L.length / 2)];
    line(id + ' median', median, t.median, 1);
    for (const mark of [t.over, t.over2].filter(Boolean)) {
        const share = L.filter(x => x >= mark[0]).length / L.length;
        line(`${id} ${mark[0]} in or longer`, share, [mark[1], mark[2]], 3);
    }
}

out.push('', 'Weight at length (a typical fish, lb):');
const weightAt = vm.runInContext('(function(t) { const F = Game.Fishing; const out = {}; for (const id in t) out[id] = 0.92 * F.standardWeight(F.BY_ID[id], t[id][0]); return out; })(' + JSON.stringify(TARGETS.weights) + ')', context);
for (const [id, [inches, lo, hi]] of Object.entries(TARGETS.weights)) line(`${id} at ${inches} in`, weightAt[id], [lo, hi], 2);

out.push('', `Bobber + worm, ${bobber.timeout}-minute timeout (${bobber.trips} three-hour summer lake trips, split across dawn, midday and dusk):`);
out.push(`  ${fmt(bobber.casts / bobber.trips, 1)} casts/trip, ${fmt(100 * bobber.bites / bobber.casts, 1)}% bites, ${fmt(100 * bobber.timeouts / bobber.casts, 1)}% timed out`);
out.push(`  ${fmt(bobber.landed / bobber.trips)} fish landed/trip, ${fmt(100 * bobber.empty / bobber.trips, 1)}% empty trips`);
out.push('', 'Interactive bobber fishing, per real minute spent at the water (storm breaks skipped, ample worms, catch and release):');
for (const p of players) {
    out.push(`  ${p.name}: ${fmt(60 * p.landed / p.seconds)} landed/min, ${fmt(p.seconds / p.landed, 1)} s/fish, ${fmt(100 * p.landed / p.bites, 1)}% of bites landed (${p.landed} fish / ${fmt(p.seconds / 60, 1)} min)`);
    out.push(`    Assumed input: ${p.aim}s aim/recast, ${p.reaction}s minimum reaction, +/-${p.error}s strike timing, ${p.choice}s catch decision, ${p.guide}s per new species guide`);
}
out.push('', 'Bare-hook fishing trips (a typical angler casting anywhere in reach):');
for (const [name, t] of Object.entries(TARGETS.trips)) {
    const res = trips[name];
    const counts = res.typical.map(x => x.fish.length).sort((a, b) => a - b);
    const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    const zero = counts.filter(c => c === 0).length / counts.length;
    const pct = f => counts[Math.floor(f * (counts.length - 1))];
    const casts = res.typical.reduce((a, x) => a + x.casts, 0) / Math.max(1, res.typical.reduce((a, x) => a + x.fish.length, 0));
    const skilled = res.skilled.reduce((a, x) => a + x.fish.length, 0) / res.skilled.length;
    out.push(`  ${name}`);
    line('    fish per trip', mean, t.mean, 1);
    line('    trips with no fish', zero, t.zero, 2);
    const kinds = {};
    for (const x of res.typical) for (const f of x.fish) kinds[f.id] = (kinds[f.id] || 0) + 1;
    const top = Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([id, c]) => `${id} ${(c / res.typical.length).toFixed(1)}`).join(', ');
    const withWalleye = res.typical.filter(x => x.fish.some(f => f.id === 'walleye')).length / res.typical.length;
    const withRare = res.typical.filter(x => x.fish.some(f => f.rare)).length / res.typical.length;
    out.push(`         range ${pct(0.1)}-${pct(0.9)} (10th-90th), ${casts.toFixed(1)} casts per fish; skilled angler ${skilled.toFixed(1)} per trip`);
    out.push(`         per trip: ${top}`);
    out.push(`         trips with a walleye ${(100 * withWalleye).toFixed(0)}%, with a rare or epic fish ${(100 * withRare).toFixed(0)}%`);
    const keptPer = res.typical.reduce((a, x) => a + x.fish.filter(f => f.kept).length, 0) / res.typical.length;
    const whys = {};
    for (const x of res.typical) for (const f of x.fish) if (!f.kept) {
        const why = f.why.replace(/opens .*/, 'opens later').replace(/until May \d+/, 'until Memorial Day');
        whys[why] = (whys[why] || 0) + 1;
    }
    const released = Object.entries(whys).sort((a, b) => b[1] - a[1]).slice(0, 3)
        .map(([w, c]) => `${w} (${(c / res.typical.length).toFixed(2)})`).join('; ');
    out.push(`         kept ${keptPer.toFixed(1)} per trip` + (released ? `; put back: ${released}` : ''));
}
// Tackle: what each rig catches on the same real lake shores and moments,
// against a bare hook (the plain odds the targets above are tuned on).
const rigReport = vm.runInContext(`(function(seed, samples) {
    const F = Game.Fishing, T = Game.Tackle;
    let s = seed >>> 0;
    const rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const shores = globalThis.__simShores.filter(x => x.kind === 'lake');
    const seeds = globalThis.__simWeatherSeeds;
    const out = {};
    // Days since the game starts (September 6, 2019): fall to late October, mid-January to
    // late February on the ice, mid-June to the end of August.
    for (const [season, from, to] of [['fall', 0, 45], ['ice', 126, 170], ['summer', 283, 360]]) {
        const sum = {bare: 0}, mix = {}, best = {sum: 0};
        for (const r of T.RIGS) { sum[r.id] = 0; mix[r.id] = {}; }
        let n = 0;
        for (let i = 0; i < samples; i++) {
            Game.world.overworldSeed = seeds[i % seeds.length];
            const t = (from + Math.floor(rng() * (to - from))) * 1440 + (5 + Math.floor(rng() * 17)) * 60;
            const env = F.environment(t);
            if (env.thunder > 0.3) continue;
            const shore = shores[Math.floor(rng() * shores.length)];
            const spot = shore.spots[Math.floor(rng() * shore.spots.length)];
            // Each rig from anywhere in its own reach (the same draw, so a longer reach adds spots farther out).
            const u = rng();
            const reach = shore.reach || (shore.reach = {});
            const spotFor = r => {
                const R = F.rangeFor(r);
                const list = reach[R] || (reach[R] = shore.lureSpots.filter(x => x.d <= R + 1e-9));
                return list[Math.floor(u * list.length)];
            };
            const total = l => l.reduce((a, x) => a + x.rate, 0);
            sum.bare += total(F.rates(env, spot, 0));
            let top = 0;
            for (const r of T.RIGS) {
                if (env.iced && r.method === 'cast') continue;
                // Casting lures fish their retrieve, as in play, from anywhere in their own (longer) reach.
                const at = F.rangeFor(r) === F.RANGE ? spot : spotFor(r);
                const l = F.fishesRetrieve(r) ? F.retrieveRates(env, at.retrieve, () => 0, r).list : F.rates(env, at, 0, r);
                const tot = total(l);
                sum[r.id] += tot; top = Math.max(top, tot);
                for (const x of l) mix[r.id][x.id] = (mix[r.id][x.id] || 0) + x.rate;
            }
            best.sum += top;
            n++;
        }
        out[season] = {n, bare: sum.bare / n, best: best.sum / n, rigs: T.RIGS.map(r => {
            const m = mix[r.id], tot = Object.values(m).reduce((a, b) => a + b, 0) || 1;
            return {name: r.name, perHour: sum[r.id] / n,
                top: Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, v]) => id + ' ' + Math.round(100 * v / tot) + '%').join(', ')};
        })};
    }
    return out;
})(${opts.seed + 99}, ${quick ? 1500 : 5000})`, context);
// Casting lures on their retrieves: what the path is worth.
// The bottom rig against a bobber.
const bottomReport = vm.runInContext(`(function(seed, samples) {
    const F = Game.Fishing, T = Game.Tackle;
    let s = seed >>> 0;
    const rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const shores = globalThis.__simShores.filter(x => x.kind === 'lake');
    const seeds = globalThis.__simWeatherSeeds;
    const total = l => l.reduce((a, x) => a + x.rate, 0);
    const FEEDERS = ['bullhead', 'carp', 'sucker', 'sturgeon', 'burbot'];
    const feeders = l => l.filter(x => FEEDERS.includes(x.id)).reduce((a, x) => a + x.rate, 0);
    const acc = {};
    const add = (k, v) => { acc[k] = (acc[k] || 0) + v; };
    const bob = T.RIG['bobber-worm'], bot = T.RIG['bottom-worm'];
    const clean = h => !h.layers.some(k => k === 'weeds' || k === 'lilyPad' || k === 'reeds');
    for (let i = 0; i < samples; i++) {
        Game.world.overworldSeed = seeds[i % seeds.length];
        const day = 283 + Math.floor(rng() * 77);   // mid-June to the end of August
        const env = F.environment(day * 1440 + Math.floor(rng() * 1440));
        if (env.thunder > 0.3) continue;
        const shore = shores[Math.floor(rng() * shores.length)];
        const spot = shore.spots[Math.floor(rng() * shore.spots.length)];
        const far = shore.lureSpots.filter(x => x.d <= F.BOTTOM_RANGE + 1e-9);
        const botSpot = far[Math.floor(rng() * far.length)];
        const lb = F.rates(env, spot, 0, bob), lt = F.rates(env, botSpot, 0, bot);
        const when = env.day > 0.9 ? 'day' : env.night > 0.9 ? 'night' : null;
        if (when) { add(when + 'Bob', total(lb)); add(when + 'Bot', total(lt)); }
        const feet = spot.depth * F.FEET_PER_DEPTH;
        if (when === 'day' && clean(spot) && feet <= 12) { add('cleanBob', total(lb)); add('cleanBot', total(F.rates(env, spot, 0, bot))); }
        if (when === 'day' && feet > 12) { add('deepBob', total(lb)); add('deepBot', total(F.rates(env, spot, 0, bot))); }
        add('allBob', total(lb)); add('allBot', total(lt)); add('feedBob', feeders(lb)); add('feedBot', feeders(lt));
    }
    return {
        'bottom rig vs bobber (worms), by day': acc.dayBot / acc.dayBob,
        'bottom rig vs bobber (worms), shallow clean bottom by day': acc.cleanBot / acc.cleanBob,
        'bottom rig vs bobber (worms), deeper than 12 ft by day': acc.deepBot / acc.deepBob,
        'bottom rig vs bobber (worms), at night': acc.nightBot / acc.nightBob,
        'share of bottom feeders, bottom rig + worm': acc.feedBot / acc.allBot,
        'share of bottom feeders, bobber + worm': acc.feedBob / acc.allBob
    };
})(${opts.seed + 13}, ${quick ? 3000 : 10000})`, context);
out.push('', 'Bottom rig against a bobber (lake summer; the bobber within ' + 4 + ' tiles, the bottom rig within 6):');
for (const [name, range] of Object.entries(TARGETS.bottom)) line(name, bottomReport[name], range);

const lureReport = vm.runInContext(`(function(seed, samples) {
    const F = Game.Fishing, T = Game.Tackle;
    let s = seed >>> 0;
    const rng = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const shores = globalThis.__simShores.filter(x => x.kind === 'lake');
    const seeds = globalThis.__simWeatherSeeds;
    const total = l => l.reduce((a, x) => a + x.rate, 0);
    const rateOf = (l, id) => { const e = l.find(x => x.id === id); return e ? e.rate : 0; };
    const acc = {};
    const add = (k, v) => { const a = acc[k] || (acc[k] = {sum: 0, n: 0}); a.sum += v; a.n++; };
    // What kind of water a retrieve crosses (by the time spent over each tile).
    const share = (r, test) => r.tiles.reduce((a, t) => a + (test(t.h) ? t.w : 0), 0) / r.tiles.reduce((a, t) => a + t.w, 0);
    const open = h => h.layers.length === 1 && h.layers[0] === 'open';
    const weedy = h => h.layers.some(k => k === 'weeds' || k === 'lilyPad');
    const rocky = h => h.layers.includes('rock');
    const lures = T.RIGS.filter(r => r.method === 'cast');
    const spinner = T.RIG.spinner, crank = T.RIG.crankbait;
    for (let i = 0; i < samples; i++) {
        Game.world.overworldSeed = seeds[i % seeds.length];
        // Summer and fall days (days since September 6).
        const day = rng() < 0.5 ? Math.floor(rng() * 45) : 283 + Math.floor(rng() * 77);
        const env = F.environment(day * 1440 + (6 + Math.floor(rng() * 14)) * 60);
        if (env.thunder > 0.3 || env.iced) continue;
        const shore = shores[Math.floor(rng() * shores.length)];
        const spot = shore.lureSpots[Math.floor(rng() * shore.lureSpots.length)];
        const r = spot.retrieve;
        for (const rig of lures) {
            add('path', total(F.retrieveRates(env, r, () => 0, rig).list));
            add('landing', total(F.rates(env, spot, 0, rig)));
        }
        // Cast onto open water: what the way back through cover is worth,
        // against open water all the way.
        if (r.tiles.length >= 2 && open(r.tiles[0].h)) {
            const rest = r.tiles.slice(1).map(t => t.h);
            const clear = rest.every(open);
            const pike = rateOf(F.retrieveRates(env, r, () => 0, spinner).list, 'pike');
            const bass = (l => rateOf(l, 'largemouth') + rateOf(l, 'smallmouth'))(F.retrieveRates(env, r, () => 0, crank).list);
            if (clear) { add('pikeClear', pike); add('bassClear', bass); }
            if (rest.some(weedy)) add('pikeWeeds', pike);
            if (rest.some(rocky)) add('bassRock', bass);
        }
        // The same on single tiles, for reference: a retrieve should water it down.
        const tilePike = rateOf(F.rates(env, spot, 0, spinner), 'pike');
        const tileBass = (l => rateOf(l, 'largemouth') + rateOf(l, 'smallmouth'))(F.rates(env, spot, 0, crank));
        if (open(spot)) { add('pikeOpenTile', tilePike); add('bassOpenTile', tileBass); }
        if (weedy(spot)) add('pikeWeedTile', tilePike);
        if (rocky(spot)) add('bassRockTile', tileBass);
        add('snag', F.retrieveSnagChance(spinner, r));
        add('snagLanding', T.snagChance(spinner, spot));
        // Mostly over rocks, against a cast onto rocks with clear water behind.
        if (share(r, rocky) >= 0.6) add('snagAcross', F.retrieveSnagChance(spinner, r));
        if (rocky(spot) && r.tiles.length >= 3 && r.tiles.slice(1).every(t => !rocky(t.h))) add('snagOnto', F.retrieveSnagChance(spinner, r));
    }
    const m = k => acc[k] ? acc[k].sum / acc[k].n : NaN;
    const n = k => acc[k] ? acc[k].n : 0;
    return {
        values: {
            'lures along the retrieve vs the landing tile alone': m('path') / m('landing'),
            'pike on a spinner: weeds on the way back (share of a tile)':
                Math.log(m('pikeWeeds') / m('pikeClear')) / Math.log(m('pikeWeedTile') / m('pikeOpenTile')),
            'bass on a crankbait: rocks on the way back (share of a tile)':
                Math.log(m('bassRock') / m('bassClear')) / Math.log(m('bassRockTile') / m('bassOpenTile')),
            'snags per cast with a spinner': m('snag'),
            'snags: retrieved mostly over rocks vs landing on rocks alone': m('snagAcross') / m('snagOnto')
        },
        notes: 'samples cast onto open water: back through weeds ' + n('pikeWeeds') + ', past rocks ' + n('bassRock') + ', open all the way ' + n('pikeClear')
            + '; mostly rocks ' + n('snagAcross') + ', onto rocks ' + n('snagOnto')
            + '; pike weeds vs open ' + (m('pikeWeeds') / m('pikeClear')).toFixed(2) + ' along the retrieve, '
            + (m('pikeWeedTile') / m('pikeOpenTile')).toFixed(2) + ' on a tile; bass rocks vs open ' + (m('bassRock') / m('bassClear')).toFixed(2)
            + ' along the retrieve, ' + (m('bassRockTile') / m('bassOpenTile')).toFixed(2) + ' on a tile'
            + '; spinner snags landing-tile only ' + (100 * m('snagLanding')).toFixed(1) + '%'
    };
})(${opts.seed + 7}, ${quick ? 1500 : 5000})`, context);
out.push('', 'Casting lures on the retrieve (lake, summer and fall days):');
for (const [name, range] of Object.entries(TARGETS.lures)) line(name, lureReport.values[name], range);
out.push('         ' + lureReport.notes);

const ranges = vm.runInContext('({bait: Game.Fishing.RANGE, bottom: Game.Fishing.BOTTOM_RANGE, lure: Game.Fishing.LURE_RANGE})', context);
for (const [season, r] of Object.entries(rigReport)) {
    out.push('', `Tackle, lake ${season} (bites/hour at the same moments, on spots in reach: ${ranges.bait} tiles, bottom rigs ${ranges.bottom}, casting lures ${ranges.lure} on their retrieves; bare hook ${fmt(r.bare)}, best rig each moment ${fmt(r.best)}):`);
    for (const rig of r.rigs) {
        if (rig.perHour === 0) continue;
        out.push(`  ${rig.name.padEnd(22)} ${fmt(rig.perHour).padStart(5)}  x${(rig.perHour / r.bare).toFixed(2)}   ${rig.top}`);
    }
}

out.push('', misses ? `${misses} outside their target range.` : 'Everything within its target range.');
console.log(out.join('\n'));
