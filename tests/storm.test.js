// Storms: the bedroll keeps the rain and the lightning off, in the forest
// (any level in) and nowhere else; where a strike lands, whether it hits
// the player, and what it does; how deep into the forest a fire can be lit
// in bad weather.
const {run, assert} = require('./harness');

// Code for a test: inForest(depth, fn) runs fn as if `depth` levels into the
// forest, atShore(fn) as if at a shore (Game.Areas stubbed for the moment).
const IN_FOREST = `
    const inArea = (area, depth, fn) => {
        const A = Game.Areas, where = A.where, deep = A.depth;
        A.where = () => area; A.depth = () => depth;
        try { return fn(); } finally { A.where = where; A.depth = deep; }
    };
    const inForest = (depth, fn) => inArea('forest', depth, fn);
    const atShore = fn => inArea('shore', 1, fn);`;

function testBedrollKeepsRainOff() {
    const result = run(`(function() {${IN_FOREST}
        const W = Game.Weather, B = Game.BodyHeat;
        const saved = {force: W.force, forceSnow: W.forceSnow, forceCover: W.forceCover, sleep: Game.state.sleep};
        const t = Game.Clock.preciseMinutes();
        W.force = 0.8; W.forceSnow = 0; W.forceCover = 1;
        const openRain = B.wetRate(t);
        Game.state.sleep = {kind: 'shelter'};
        const openShelterRain = B.wetRate(t);
        const shelterRain = inForest(1, () => B.wetRate(t));
        Game.state.sleep = {kind: 'collapse'};
        const collapsedRain = inForest(1, () => B.wetRate(t));
        const deepRain = inForest(3, () => B.wetRate(t));
        W.force = 0; W.forceCover = 0;
        Game.state.sleep = null;
        const openDry = B.wetRate(t);
        Game.state.sleep = {kind: 'night'};
        const nightDry = inForest(2, () => B.wetRate(t));
        Object.assign(W, {force: saved.force, forceSnow: saved.forceSnow, forceCover: saved.forceCover});
        Game.state.sleep = saved.sleep;
        return {openRain, openShelterRain, shelterRain, collapsedRain, deepRain, openDry, nightDry};
    })()`);
    assert(result.openRain > 0, 'rain should wet you in the open: ' + JSON.stringify(result));
    assert(result.openShelterRain > 0, 'out in the open, the bedroll does not keep the rain off: ' + JSON.stringify(result));
    assert(result.shelterRain === 0, 'in the bedroll in the forest, the rain should not wet you further');
    assert(result.collapsedRain > 0, 'out cold on the ground (no bedroll), the rain still wets you, forest or not');
    assert(result.deepRain > 0 && result.deepRain < result.collapsedRain, 'deeper cover should let less rain reach the player');
    assert(result.openDry < 0, 'out of the rain you dry off: ' + JSON.stringify(result));
    assert(result.nightDry === 0, 'in the bedroll in the forest you stay as wet as you were: no drier either');
}

function testLightningStrikes() {
    const result = run(`(function() {${IN_FOREST}
        const TB = Game.Thunderbolts, T = Game.Tile, grid = Game.world.grid;
        const eid = Game.world.playerEid, pos = Game.ECS.getComponent(eid, 'position');
        const savedSleep = Game.state.sleep;
        const savedTiles = [];
        const put = (x, y, tile) => { savedTiles.push([x, y, grid[y][x]]); grid[y][x] = tile; };
        // Room around the player: the middle of the area.
        const savedPos = {x: pos.x, y: pos.y};
        pos.x = Math.floor(grid[0].length / 2); pos.y = Math.floor(grid.length / 2);
        for (let dy = -10; dy <= 10; dy++) for (let dx = -10; dx <= 10; dx++) {
            const x = pos.x + dx, y = pos.y + dy;
            if (grid[y] && grid[y][x]) put(x, y, T.grass());
        }
        Game.state.sleep = null;
        const out = {};
        out.onSquare = TB.hitsPlayer(pos.x, pos.y);
        out.nextToGrass = TB.hitsPlayer(pos.x + 1, pos.y);
        put(pos.x + 1, pos.y, T.tree());
        out.nextToTree = TB.hitsPlayer(pos.x + 1, pos.y);
        put(pos.x + 3, pos.y, T.tree());
        out.treeFarther = TB.hitsPlayer(pos.x + 3, pos.y);
        // In the water: a strike on water carries.
        put(pos.x, pos.y, T.water());
        // (The area is 25 x 17: near and far both along the player's row.)
        put(pos.x - 6, pos.y, T.water());
        put(pos.x + 9, pos.y, T.water());
        out.waterNear = TB.hitsPlayer(pos.x - 6, pos.y);
        out.waterFar = TB.hitsPlayer(pos.x + 9, pos.y);
        put(pos.x, pos.y, T.grass());
        out.waterNearDry = TB.hitsPlayer(pos.x - 6, pos.y);
        // Out of the bedroll, it hits in the forest and at a shore too.
        out.forestOnSquare = [1, 2, 3].every(depth => inForest(depth, () => TB.hitsPlayer(pos.x, pos.y)));
        out.forestTree = inForest(1, () => TB.hitsPlayer(pos.x + 1, pos.y));
        out.shoreOnSquare = atShore(() => TB.hitsPlayer(pos.x, pos.y));
        // In the bedroll: kept off in the forest, any level in; no help on the overworld or at a shore.
        Game.state.sleep = {kind: 'shelter'};
        out.shelterOverworld = TB.hitsPlayer(pos.x, pos.y);
        out.shelterShore = atShore(() => TB.hitsPlayer(pos.x, pos.y));
        out.shelterForest = [1, 2, 3].some(depth => inForest(depth, () => TB.hitsPlayer(pos.x, pos.y)));
        out.shelterForestTree = inForest(2, () => TB.hitsPlayer(pos.x + 1, pos.y));
        Game.state.sleep = {kind: 'collapse'};
        out.collapsedForest = inForest(1, () => TB.hitsPlayer(pos.x, pos.y));
        Game.state.sleep = null;
        // A hit: down to 1 health, exhausted.
        const hp = Game.ECS.getComponent(eid, 'health');
        const savedHp = hp.hp, savedTired = Game.Tiredness.level();
        hp.hp = Math.max(5, hp.hp);
        Game.Tiredness.setLevel(10, true);
        out.landed = TB.land(pos.x, pos.y);
        out.hpAfter = hp.hp;
        out.tiredAfter = Game.Tiredness.level();
        out.stage = Game.Tiredness.stage().key;
        out.missed = TB.land(pos.x + 5, pos.y + 5);
        hp.hp = savedHp;
        Game.Tiredness.setLevel(savedTired, true);
        for (let i = savedTiles.length - 1; i >= 0; i--) { const [x, y, tile] = savedTiles[i]; grid[y][x] = tile; }
        Object.assign(pos, savedPos);
        Game.state.sleep = savedSleep;
        return out;
    })()`);
    const show = JSON.stringify(result);
    assert(result.onSquare, 'a strike on your square hits you');
    assert(!result.nextToGrass, 'a strike on the grass beside you misses: ' + show);
    assert(result.nextToTree, 'a strike on a tree right beside you hits you: ' + show);
    assert(!result.treeFarther, 'a strike on a tree farther off misses: ' + show);
    assert(result.waterNear, 'standing in water, a strike on water nearby hits you: ' + show);
    assert(!result.waterFar, 'a strike on water farther off than WATER_REACH misses: ' + show);
    assert(!result.waterNearDry, 'out of the water, a strike on the water misses: ' + show);
    assert(result.forestOnSquare && result.forestTree && result.shoreOnSquare, 'out of the bedroll, lightning hits in the forest and at a shore too: ' + show);
    assert(!result.shelterForest && !result.shelterForestTree, 'in the bedroll in the forest (any level), lightning is kept off: ' + show);
    assert(result.shelterOverworld && result.shelterShore, 'on the overworld or at a shore, the bedroll is no help: ' + show);
    assert(result.collapsedForest, 'out cold on the ground (no bedroll), it hits even in the forest: ' + show);
    assert(result.landed && result.hpAfter === 1, 'a hit leaves you on 1 health: ' + show);
    assert(result.stage === 'exhausted', 'a hit leaves you exhausted: ' + show);
    assert(result.missed === false, 'a strike elsewhere does nothing');
}

function testFireInBadWeather() {
    const result = run(`(function() {${IN_FOREST}
        const W = Game.Weather, C = Game.Campfire;
        const saved = {force: W.force, forceSnow: W.forceSnow, forceCover: W.forceCover};
        const weather = force => { W.force = force; W.forceSnow = 0; W.forceCover = force > 0 ? 1 : null; };
        const out = {};
        // How bad: dry, drizzle, rain, heavy rain (forced past 0.55, it storms too).
        for (const [name, force] of [['dry', 0], ['drizzle', 0.2], ['rain', 0.5], ['heavy', 0.9]]) {
            weather(force);
            out[name] = {
                severity: W.severity(), label: W.label(),
                open: C.sheltered(),
                forest: [1, 2, 3].map(depth => inForest(depth, () => C.sheltered()))
            };
        }
        Object.assign(W, saved);
        return out;
    })()`);
    const show = JSON.stringify(result);
    assert(result.dry.severity === 0 && result.drizzle.severity === 1 && result.rain.severity === 2 && result.heavy.severity === 3,
        'severity should follow the weather: ' + show);
    assert(result.dry.open, 'in dry weather a fire can burn anywhere');
    for (const name of ['drizzle', 'rain', 'heavy']) assert(!result[name].open, 'out in the open, no fire in the ' + name + ': ' + show);
    assert(JSON.stringify(result.drizzle.forest) === '[true,true,true]', 'a drizzle: a fire from one level into the forest: ' + show);
    assert(JSON.stringify(result.rain.forest) === '[false,true,true]', 'rain: two levels in: ' + show);
    assert(JSON.stringify(result.heavy.forest) === '[false,false,true]', 'heavy rain or a thunderstorm: all the way in: ' + show);
}

module.exports = {testBedrollKeepsRainOff, testLightningStrikes, testFireInBadWeather};
