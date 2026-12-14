// Checks Game.Foliage's fall timing against the Twin Cities.
//
// Simulates many falls (several world seeds x years) and reports, per
// species and for a whole sampled forest, the median date (and the 10th-90th
// percentile spread) of first colour, full colour, half the leaves down and
// bare. Targets (Twin Cities): colour starts late September, maples peak
// before oaks, the metro peaks mid to late October, mostly bare in early
// November.
//
//   node scripts/calibrate-foliage.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.resolve(__dirname, '..');
const context = vm.createContext({
    console, navigator: {userAgent: 'calibrate'}, window: {},
    document: {addEventListener() {}, getElementById() { return null; }, createElement() { return {}; }}
});
for (const file of ['src/core/globals.js', 'src/core/utils.js', 'src/core/clock.js', 'src/world/astro.js', 'src/world/climate.js', 'src/world/foliage.js']) {
    vm.runInContext(fs.readFileSync(path.join(rootDir, file), 'utf8'), context, {filename: file});
}
const Game = vm.runInContext('Game', context);
const F = Game.Foliage;

const SEEDS = Array.from({length: 12}, (_, i) => 1000 + i * 7919);
const YEARS = [0, 1, 2];            // falls after the game's start
const TREES = 400;

const startDate = Game.Astro.START_DATE;
function dayOf(year, month, day) {
    return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(startDate.year, startDate.month - 1, startDate.day)) / 86400000);
}
function label(dayOfSeason) {
    // dayOfSeason counts from Aug 1
    const d = new Date(Date.UTC(2021, 7, 1 + Math.round(dayOfSeason)));
    return d.toLocaleString('en-US', {month: 'short', day: 'numeric', timeZone: 'UTC'});
}
function pct(values, p) {
    const v = values.filter(x => x !== null).sort((a, b) => a - b);
    if (!v.length) return null;
    return v[Math.min(v.length - 1, Math.floor(p * v.length))];
}
function summary(values) {
    const m = pct(values, 0.5);
    if (m === null) return 'never';
    return `${label(m).padEnd(7)} (${label(pct(values, 0.1))} - ${label(pct(values, 0.9))})`;
}
const firstIndex = (arr, test) => {
    for (let i = 0; i < arr.length; i++) if (test(arr[i])) return i;
    return null;
};

const species = {};
for (const name of Object.keys(F.SPECIES)) species[name] = {start: [], peak: [], half: [], bare: []};
const metro = {start: [], peak: [], bare: [], grass: []};

for (const seed of SEEDS) {
    Game.world.overworldSeed = seed;
    F.reset();
    for (const y of YEARS) {
        const aug1 = dayOf(startDate.year + y, 8, 1);
        const s = F.season(aug1);
        for (const [name, sp] of Object.entries(s.species)) {
            const end = F.SPECIES[name].end;
            species[name].start.push(firstIndex(sp.colour, c => c * end >= 0.12));
            species[name].peak.push(sp.peak >= 0 ? sp.peak : null);
            species[name].half.push(firstIndex(sp.drop, d => d >= 0.5));
            species[name].bare.push(firstIndex(sp.drop, d => d >= 0.8));
        }
        metro.grass.push(firstIndex(s.grass, g => g >= 0.5));
        // A sampled forest: share of trees showing colour, at full leaf.
        const trees = [];
        for (let i = 0; i < TREES; i++) trees.push(F.genes(i * 3.7, i * 1.3, i, seed));
        let best = -1, bestDay = null, started = null, bare = null;
        for (let d = 30; d < 130; d++) {
            let colourful = 0, bareCount = 0, turned = 0;
            for (const g of trees) {
                const st = F.state(aug1 + d + 0.5, g);
                if (!st.summer && st.stage <= 1 && st.pos >= 0.7) colourful++;
                if (!st.summer) turned++;
                if (st.bare || (g.marcescent && st.stage === 2)) bareCount++;
            }
            if (started === null && turned >= TREES * 0.1) started = d;
            if (colourful > best) { best = colourful; bestDay = d; }
            if (bare === null && bareCount >= TREES * 0.75) bare = d;
        }
        metro.start.push(started);
        metro.peak.push(bestDay);
        metro.bare.push(bare);
    }
}

console.log(`${SEEDS.length * YEARS.length} simulated falls: median (10th - 90th percentile)\n`);
console.log('species      first colour             full colour              half down                bare');
for (const [name, r] of Object.entries(species)) {
    console.log(name.padEnd(12), summary(r.start).padEnd(24), summary(r.peak).padEnd(24), summary(r.half).padEnd(24), summary(r.bare));
}
console.log('\nmetro (sampled forest of', TREES, 'trees)');
console.log('  10% turning     ', summary(metro.start));
console.log('  peak colour     ', summary(metro.peak), '  target: mid to late Oct (~Oct 15-20)');
console.log('  75% bare        ', summary(metro.bare), '  target: early Nov');
console.log('  grass half brown', summary(metro.grass));
