// Build an experimental renderer for the existing --shadow-source profiler option.
// node scripts/profile-shadow-day.js perf-results/shadow-day.js [schedule.json]
// The regular game does not load this file or pay for the full-day table.
const fs = require('node:fs');
const path = require('node:path');
let source = fs.readFileSync(path.join(__dirname, '..', 'src/render/shadows.js'), 'utf8');
const schedule = require.main === module && process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : null;
function insert(anchor, addition) {
    if (source.split(anchor).length !== 2) throw new Error('Expected one renderer hook: ' + anchor);
    source = source.replace(anchor, addition + '\n' + anchor);
}
insert('    const shadowSprites = new Map();', `
    const dayTrees = new Map(), dayRocks = new Map();
    const timing = ${JSON.stringify(schedule)};
    const byMinute = new Map();
    let baking = false;
    const stats = globalThis.shadowDayExperiment = {};
    function dayLookup(table, key, name, minute) {
        const sprite = timing && !baking ? byMinute.get(name)?.[minute] : table.get(key);
        if (!baking) {
            if (sprite) stats.hits++;
            else stats.misses++;
        }
        return sprite;
    }
`);
insert('        let cached = treeShadows.get(key);', `
        const baked = dayLookup(dayTrees, key, name, light.minute);
        if (baked) return baked;
`);
insert('        treeShadows.set(key, cached);', `
        if (baking) {
            dayTrees.set(key, cached);
            return cached;
        }
`);
insert('        let sprite = shadowSprites.get(key);', `
        const baked = dayLookup(dayRocks, key, kind, light.minute);
        if (baked) return baked;
`);
insert('        shadowSprites.set(key, sprite);', `
        if (baking) {
            dayRocks.set(key, sprite);
            return sprite;
        }
`);
insert('    function prepareAhead(used) {', `
    function measureDay() {
        if (timing) throw new Error('Measure the full reference table first');
        return (${require('./measure-shadow-changes')})(stats.shapes, directLight, treeShadow, shadowSprite, SHADOW_OPACITY, SHADOW_CASTERS);
    }
    function bakeCurrentDay() {
        if (stats.day === Game.Clock.day()) {
            stats.hits = stats.misses = 0;
            return;
        }
        const start = performance.now();
        dayTrees.clear();
        dayRocks.clear();
        const grid = Game.world.grid, day = Game.TreeArt.today(), shapes = new Set();
        for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[y].length; x++) {
            if (grid[y][x].kind !== 'tree') continue;
            const look = Game.TreeArt.look(grid, x, y, day);
            shapes.add(!look || look.state.summer ? 'summer' : 'fall' + look.state.stage);
        }
        baking = true;
        let litMinutes = 0;
        try {
            if (timing) {
                if (timing.day !== Game.Clock.day() || timing.tileSize !== Game.config.TILE_SIZE)
                    throw new Error('Schedule does not match game day and tile size');
                byMinute.clear();
                for (const name of [...shapes, 'rock']) {
                    const frames = timing.frames[name];
                    if (!frames) throw new Error('Missing shadow schedule for ' + name);
                    const sprites = new Map();
                    byMinute.set(name, frames.map(minute => {
                        if (minute < 0) return null;
                        if (!sprites.has(minute)) sprites.set(minute, name === 'rock' ?
                            shadowSprite(name, directLight(minute)) : treeShadow(name, directLight(minute)));
                        return sprites.get(minute);
                    }));
                }
                litMinutes = timing.frames.rock.filter(m => m >= 0).length;
            } else {
                for (let minute = 0; minute < Game.Clock.MINUTES_PER_DAY; minute++) {
                    const light = directLight(minute);
                    if (!light.up || light.strength <= 0.01) continue;
                    litMinutes++;
                    for (const name of shapes) treeShadow(name, light);
                    shadowSprite('rock', light);
                }
            }
        } finally { baking = false; }
        const parts = [...dayRocks.values()];
        for (const sprite of dayTrees.values()) parts.push(sprite.lower, sprite.upper);
        const pixels = parts.reduce((sum, p) => sum + (p ? p.canvas.width * p.canvas.height : 0), 0);
        Object.assign(stats, {day: Game.Clock.day(), shapes: [...shapes], litMinutes,
            treeKeys: dayTrees.size, rockKeys: dayRocks.size, canvases: parts.filter(Boolean).length,
            rgbaBytes: pixels * 4, bakeMs: performance.now() - start, hits: 0, misses: 0});
    }
`);
// Baking begins with a fresh renderer. Bypass its short-lived cache when baking
// so every day entry owns its canvases even when a previously drawn day is rebuilt.
source = source.replace('if (cached) return cached;', 'if (!baking && cached) return cached;')
    .replace('if (sprite) return sprite;', 'if (!baking && sprite) return sprite;');
source = source.replace('return Game.Clock.shadowLight(minutes);',
    'return Object.assign(Game.Clock.shadowLight(minutes), {minute: minutes});');
insert('        isCaster(kind)', '        bakeCurrentDay, measureDay,');
source += `
    const setupShadowDayScene = Game.Perf.setupScene;
    Game.Perf.setupScene = function(name) {
        const teardown = setupShadowDayScene(name);
        Game.Shadows.bakeCurrentDay();
        return teardown;
    };
`;
if (require.main === module) fs.writeFileSync(process.argv[2], source);
else module.exports = source;
