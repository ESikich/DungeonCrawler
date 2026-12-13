// Runs in the game tab on either device. Walk to the four camera corners,
// then visit any remaining tiles that have not been fully in the viewport.
module.exports = async function cameraSweep(markPhases) {
    Game.Perf.setupScene('day');
    Game.state.timeMinutes = 6 * 60;
    Game.Weather.force = null;
    const grid = Game.world.grid, id = Game.world.playerEid;
    const height = grid.length, width = grid[0].length;
    const pos = Game.ECS.getComponent(id, 'position');
    const origin = Game.Util.gridOrigin(grid);
    const tile = Game.config.TILE_SIZE;
    const cols = Game.Camera.COLS, rows = Game.Camera.ROWS;
    const maxX = width - cols, maxY = height - rows;
    const handheld = Game.handheld();
    const seen = new Uint8Array(width * height);
    const routeCoverage = new Uint8Array(width * height);
    const frames = [], path = [[pos.x, pos.y]], corners = [];
    const bounds = {minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity};
    let last, movingFrames = 0, previousView;
    const frame = async () => {
        const now = await new Promise(requestAnimationFrame);
        if (last !== undefined) frames.push({dt: now - last, total: 0, s: {}});
        last = now;
        const view = Game.Camera.view();
        if (!!view !== handheld || Game.world.grid !== grid || document.hidden) throw new Error('Lost layout, section or foreground');
        const x = handheld ? (view.left - origin.x) / tile : 0;
        const y = handheld ? (view.top - origin.y) / tile : 0;
        if (previousView && (x !== previousView.x || y !== previousView.y)) movingFrames++;
        previousView = {x, y};
        bounds.minX = Math.min(bounds.minX, x);
        bounds.maxX = Math.max(bounds.maxX, x);
        bounds.minY = Math.min(bounds.minY, y);
        bounds.maxY = Math.max(bounds.maxY, y);
        for (let j = Math.ceil(y); j < Math.floor(y + (handheld ? rows : height)); j++) {
            seen.fill(1, j * width + Math.ceil(x), j * width + Math.floor(x + (handheld ? cols : width)));
        }
    };
    // Breadth-first walking paths on open land. Pick the reachable view
    // nearest the requested corner, or one showing a missing tile.
    function pathTo(score) {
        const queue = [{x: pos.x, y: pos.y, parent: null}];
        const visited = new Set([pos.y * width + pos.x]);
        let best = queue[0], bestScore = Infinity;
        for (let i = 0; i < queue.length; i++) {
            const at = queue[i];
            const left = Math.max(0, Math.min(maxX, at.x + 1 - cols / 2));
            const top = Math.max(0, Math.min(maxY, at.y + 1 - rows / 2));
            const cost = score(left, top);
            if (cost < bestScore) { best = at; bestScore = cost; }
            if (cost === 0) break;
            for (const [dx, dy] of [[1,0],[0,1],[-1,0],[0,-1]]) {
                const x = at.x + dx, y = at.y + dy, key = y * width + x;
                const t = grid[y]?.[x];
                if (!t?.walkable || !['grass','lightGrass','darkGrass','sand','bridge'].includes(t.kind) || visited.has(key)) continue;
                visited.add(key);
                queue.push({x, y, parent: at});
            }
        }
        if (bestScore !== 0) throw new Error('Requested view unreachable from seeded spawn');
        const steps = [];
        for (let at = best; at.parent; at = at.parent) steps.push(at);
        return steps.reverse();
    }
    async function walk(steps) {
        for (const {x, y} of steps) {
            Game.Controller.handleMove(x - pos.x, y - pos.y);
            if (pos.x !== x || pos.y !== y) throw new Error('Blocked camera route');
            path.push([x, y]);
            const left = Math.max(0, Math.min(maxX, x + 1 - cols / 2));
            const top = Math.max(0, Math.min(maxY, y + 1 - rows / 2));
            for (let row = top; row < top + rows; row++) {
                routeCoverage.fill(1, row * width + left, row * width + left + cols);
            }
            const end = last + Game.Walk.stepMs(id);
            do { await frame(); } while (last < end);
            if (Game.Screens.name() === 'notice') Game.Screens.close();
            if (Game.Screens.name() !== 'game') throw new Error('Camera route interrupted by ' + Game.Screens.name());
        }
        await frame();
    }
    const legs = [[0,0,{}], [maxX,0,{precip:0.9, snow:0, storm:0.85}],
        [maxX,maxY,{temp:18, precip:0.8, snow:1, fog:0.85}], [0,maxY,{}]];
    // Settle the initialization frame before starting the rAF interval clock.
    await new Promise(requestAnimationFrame);
    await frame();
    for (const [x, y, overrides] of legs) {
        Game.Weather.releaseOverrides();
        Object.assign(Game.Weather.overrides, overrides);
        Game.Weather.shown.lastSeconds = null;
        if (markPhases) performance.mark('route:camera-' + x + '-' + y + '/walk');
        await walk(pathTo((left, top) => Math.abs(left - x) + Math.abs(top - y)));
        // The last glide starts when the renderer observes the move. A long
        // frame can leave the camera in transit after the input timer expires.
        const settleBy = performance.now() + Game.Walk.stepMs(id) + 100;
        while (handheld && (previousView.x !== x || previousView.y !== y) && performance.now() < settleBy) await frame();
        if (handheld && (previousView.x !== x || previousView.y !== y)) throw new Error('Camera missed a corner');
        corners.push([x, y]);
    }
    while (routeCoverage.includes(0)) {
        const k = routeCoverage.indexOf(0), x = k % width, y = Math.floor(k / width);
        await walk(pathTo((left, top) => x >= left && x < left + cols && y >= top && y < top + rows ? 0 : 1));
        if (!routeCoverage[k]) throw new Error('Route failed to reach tile ' + k);
    }
    if (seen.includes(0)) throw new Error('Rendered camera missed part of the area');
    if (markPhases) performance.mark('route:end');
    const {fps, dtP50, dtP95, dtP99, slowPct} = Game.Perf.summarize(frames);
    return {seed: Game.world.overworldSeed, grid: [width,height], camera: handheld ? [cols,rows] : null, bounds,
        corners, coveredTiles: seen.length, path, movingFrames, timing: {frames: frames.length, fps, dtP50, dtP95, dtP99, slowPct},
        viewport: [innerWidth,innerHeight,devicePixelRatio], shader: [crtShaderCanvas.width,crtShaderCanvas.height]};
};
