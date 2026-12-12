// Plans a leg toward dir and puts the player at its start (only while the
// recorder is paused). Returns where the leg ends, or null if no way across.
function planLeg(dir, most, landOnly = false) {
    const W = Game.config.SCREEN_WIDTH, H = Game.config.SCREEN_HEIGHT;
    const d = {right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1]}[dir];
    const sec = Game.world.overworldSection, next = {x: sec.x + d[0], y: sec.y + d[1]};
    const key = Game.Places.overworldKey(next), had = !!Game.Places.get(key);
    const there = Game.Places.overworld(next).grid;
    if (!had) delete Game.world.places[key];
    const here = Game.world.grid;
    const SPECIAL = ['cottageDoor', 'cottageExit', 'dungeonEntrance', 'downStairs', 'dungeonExit'];
    const land = ['grass', 'darkGrass', 'lightGrass', 'sand', 'bridge'];
    const clear = (g, x, y, live) => {
        const tile = g[y][x];
        return tile.walkable && (!landOnly || land.includes(tile.kind)) &&
            !SPECIAL.includes(tile.kind) && (!live || !Game.ECS.getEntitiesAt(x, y).length);
    };
    const horizontal = d[1] === 0, across = horizontal ? H : W, along = horizontal ? W : H;
    // Tile k steps from the edge being walked toward (k = 0 at it) on this
    // screen, and k steps in from the edge arrived at on the next.
    const at = (lane, k, near) => {
        const i = near ? (d[0] + d[1] > 0 ? along - 1 - k : k) : (d[0] + d[1] > 0 ? k : along - 1 - k);
        return horizontal ? [i, lane] : [lane, i];
    };
    const run = (g, lane, near) => { let k = 0; while (k < along && clear(g, ...at(lane, k, near), near)) k++; return k; };
    let best = null;
    for (let lane = 0; lane < across; lane++) {
        const a = Math.min(run(here, lane, true), most), b = Math.min(run(there, lane, false), most);
        if (a < 3 || b < 4) continue;
        if (!best || a + b > best.a + best.b) best = {lane, a, b};
    }
    if (!best) return null;
    const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
    [p.x, p.y] = at(best.lane, best.a - 1, true);
    Game.Vision.update(Game.world.playerEid);
    const end = at(best.lane, best.b - 2, false);
    return {start: {section: sec, x: p.x, y: p.y}, section: next, x: end[0], y: end[1], steps: best.a + best.b - 1};
}

module.exports = planLeg;
