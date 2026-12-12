// Shared CDP workload for profile.js and phone-play.js (--sleep-weather).
// This function runs in the game tab, with its normal update and render loops.
async function sample(prepare, planLeg, markPhases = false) {
    const mark = name => { if (markPhases) performance.mark('route:' + name); };
    const frame = () => new Promise(requestAnimationFrame);
    const sim = Game.WeatherSim;
    const original = sim.prepareAfterSleep;
    if (!original) throw new Error('Reload the game with sleep preparation installed');
    Game.Perf.setupScene('night');
    Game.Weather.force = null;
    Game.Weather.releaseOverrides();
    const id = Game.world.playerEid;
    const pos = Game.ECS.getComponent(id, 'position');
    const grid = Game.world.grid;
    let found = false;
    for (let y = 1; y < grid.length - 1 && !found; y++) {
        for (let x = 1; x < grid[y].length - 1; x++) {
            const site = Game.Camp.campSiteAt(x, y);
            if (['lightGrass', 'grass', 'darkGrass', 'sand'].includes(grid[y][x].kind) &&
                site.water && (site.tree || site.rock)) {
                Object.assign(pos, {x, y});
                found = true;
                break;
            }
        }
    }
    if (!found) throw new Error('Seeded campsite missing');
    Game.Vision.update(id);
    await new Promise(resolve => setTimeout(resolve, 600));
    sim._cache.clear();
    Game.Weather._wetCache.key = null;
    if (!prepare) sim.prepareAfterSleep = () => {};
    try {
        let last = await frame();
        mark('sleep');
        if (!Game.Camp.useBedroll(id)) throw new Error('Could not camp');
        const sleep = Game.state.sleep;
        const night = [], morning = [];
        const record = async list => {
            const t = await frame();
            list.push({dt: t - last, total: 0, s: {}});
            last = t;
        };
        while (Game.Clock.isSleeping()) await record(night);
        mark('setup');
        const byScene = {}, route = [];
        let steps = 0, crossings = 0;
        const collectFrame = async scene => {
            await record(morning);
            (byScene[scene] ??= []).push(morning[morning.length - 1]);
        };
        const step = async (dx, dy, scene) => {
            const p = Game.ECS.getComponent(id, 'position');
            const x = p.x, y = p.y;
            const section = Game.world.overworldSection;
            const boundary = !Game.Util.inBounds(x + dx, y + dy);
            mark(scene + (boundary ? '/slide' : '/walk'));
            Game.Controller.handleMove(dx, dy);
            const crossed = section.x !== Game.world.overworldSection.x || section.y !== Game.world.overworldSection.y;
            if (!crossed && x === p.x && y === p.y) throw new Error('Blocked step in ' + scene);
            if (crossed) crossings++;
            steps++;
            const end = last + Game.Walk.stepMs(id);
            do {
                await collectFrame(Game.Slide.active() ? scene + '/slide' : scene + '/walk');
            } while (last < end || Game.Slide.active());
            if (Game.Screens.name() === 'notice') Game.Screens.close();
            if (Game.Screens.name() !== 'game') throw new Error('Interrupted by ' + Game.Screens.name());
        };
        const directions = {right: [1,0], down: [0,1], left: [-1,0], up: [0,-1]};
        for (const [name, preferred, overrides] of [
            ['simulated', 'right', {}],
            ['thunderstorm', 'down', {precip: 0.9, snow: 0, storm: 0.85}],
            ['snow-fog', 'left', {temp: 18, precip: 0.8, snow: 1, fog: 0.85}]
        ]) {
            let dir, leg;
            for (dir of [preferred, ...Object.keys(directions).filter(d => d !== preferred)]) {
                leg = planLeg(dir, 8, true);
                if (leg) break;
            }
            if (!leg) throw new Error('No walkable crossing for ' + name);
            Game.Weather.releaseOverrides();
            Object.assign(Game.Weather.overrides, overrides);
            Game.Weather.shown.lastSeconds = null;
            await frame();
            last = await frame(); // exclude route planning and positioning
            const [dx, dy] = directions[dir];
            const before = steps;
            for (const [target, sign] of [[leg, 1], [leg.start, -1]]) {
                const p = Game.ECS.getComponent(id, 'position');
                while (p.x !== target.x || p.y !== target.y ||
                    Game.world.overworldSection.x !== target.section.x || Game.world.overworldSection.y !== target.section.y) {
                    if (steps - before > 40) throw new Error('Missed route endpoint');
                    await step(dx * sign, dy * sign, name);
                }
            }
            const {rain, snow, fog, storm} = Game.Weather.sky();
            mark('setup');
            route.push({name, dir, from: leg.start, to: leg.section, steps: steps - before, rain, snow, fog, storm});
        }
        if (crossings !== 6) throw new Error('Expected six screen crossings, got ' + crossings);
        mark('stairs');
        Game.Stairs.take(() => Game.Dungeons.enter());
        while (Game.Stairs.active()) await collectFrame('stairs');
        if (Game.Areas.where() !== 'dungeon') throw new Error('Dungeon entry failed');
        Game.ECS.getEntitiesWith(['ai']).forEach(e => Game.ECS.destroyEntity(e));
        const p = Game.ECS.getComponent(id, 'position');
        const dxdy = Object.values(directions).find(([dx,dy]) => {
            const tile = Game.world.grid[p.y + dy]?.[p.x + dx];
            return tile && tile.walkable && !['downStairs','dungeonExit'].includes(tile.kind);
        });
        if (!dxdy) throw new Error('No dungeon walk from entrance');
        // Walk away from the entry before doubling back, so the route stays downstairs.
        await step(...dxdy, 'dungeon');
        const second = Object.values(directions).find(([dx,dy]) => {
            const tile = Game.world.grid[p.y + dy]?.[p.x + dx];
            return tile?.walkable && !['downStairs','dungeonExit'].includes(tile.kind);
        });
        if (!second) throw new Error('No second dungeon tile');
        for (let i = 0; i < 8; i++) {
            const sign = i % 2 ? -1 : 1;
            await step(sign * second[0], sign * second[1], 'dungeon');
        }
        mark('end');
        if (document.hidden || Game.Screens.name() !== 'game') throw new Error('Game lost foreground');
        const summarize = list => {
            const {frames, fps, dtMean, dtP50, dtP95, dtP99, slowPct} = Game.Perf.summarize(list);
            return {frames, fps, dtMean, dtP50, dtP95, dtP99, slowPct};
        };
        return {prepare, seed: Game.world.overworldSeed, wake: sleep.to,
            minutesPrepared: (sleep.nextWeatherMinute ?? sleep.to) - sleep.to,
            steps, crossings, route, byScene: Object.fromEntries(Object.entries(byScene).map(([k,v]) => [k,summarize(v)])),
            sleep: summarize(night), morning: summarize(morning)};
    } finally {
        sim.prepareAfterSleep = original;
    }
}

async function run(evaluate, pairs, before, after) {
    const results = [];
    for (let i = 0; i <= pairs; i++) {
        for (const prepare of (i % 2 ? [true, false] : [false, true])) {
            const start = before && await before();
            const result = await evaluate(`(${sample})(${prepare}, ${require('./overworld-leg')})`);
            if (after) Object.assign(result, await after(start));
            console.log(i ? 'pair ' + i : 'warmup', prepare ? 'on' : 'off',
                'sleep/morning fps', result.sleep.fps.toFixed(1), result.morning.fps.toFixed(1));
            if (i) results.push(result);
        }
    }
    return results;
}
async function compareLayers(evaluate, before, after) {
    const results = [];
    const replay = () => evaluate(`(${sample})(true, ${require('./overworld-leg')})`);
    await replay();
    for (const off of [null, 'shadows', 'clouds', 'clouds', 'shadows', null]) {
        const start = before && await before();
        await evaluate(`Game.Perf.set(${JSON.stringify(off ? {[off]: true} : {})})`);
        const result = await replay();
        const conditions = after ? await after(start) : {};
        results.push({off, ...result, ...conditions});
        console.log(off || 'baseline', result.sleep.fps.toFixed(1), result.morning.fps.toFixed(1));
    }
    await evaluate('Game.Perf.set({})');
    return results;
}
module.exports = {run, sample, compareLayers};
