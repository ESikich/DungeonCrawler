function terrainRules(Game) {
    const gen = Game.OverworldGen;
    const kinds = ['grass', 'sand', 'tree', 'rock', 'water', 'ocean', 'bridge', 'dungeonEntrance'];
    const neighbors = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    function encode(grid) {
        return grid.map(row => row.map(tile => {
            const id = kinds.indexOf(Game.Tile.isGrass(tile) ? 'grass' : tile.kind);
            if (id < 0) throw new Error('Unknown terrain: ' + tile.kind);
            return id;
        }));
    }

    function assess(grid, entrance) {
        const bridges = [];
        let isolatedWater = false, hasLand = false;
        grid.forEach((row, y) => row.forEach((tile, x) => {
            if (!Game.Tile.isWater(tile)) hasLand = true;
            if (tile.kind === 'bridge') bridges.push({x, y});
            if (tile.kind === 'water' && !neighbors.some(([dx, dy]) =>
                Game.Tile.isWater(grid[y + dy]?.[x + dx]))) isolatedWater = true;
        }));
        // A single continuous straight span has no gaps between its extremes.
        const xs = bridges.map(p => p.x), ys = bridges.map(p => p.y);
        const width = Math.max(...xs) - Math.min(...xs) + 1;
        const height = Math.max(...ys) - Math.min(...ys) + 1;
        const bridgeOK = !bridges.length || (
            (width === 1 || height === 1) && width * height === bridges.length &&
            bridges.every(({x, y}) => gen.validBridge(grid, x, y)));
        const caveOK = !entrance || (grid[entrance.y + 1][entrance.x].walkable &&
            gen.startAreaReach(grid, entrance.x, entrance.y + 1).touchesEdge);
        return {pass: !isolatedWater && bridgeOK && caveOK, hasLand, isolatedWater,
            badBridge: !bridgeOK, cutOffCave: !caveOK, hasBridge: !!bridges.length, hasCave: !!entrance};
    }

    function decode(ids, original) {
        const grid = ids.map((row, y) => row.map((id, x) => {
            const old = original[y][x];
            if (id === kinds.indexOf(Game.Tile.isGrass(old) ? 'grass' : old.kind)) return old;
            return Game.Tile[kinds[id]]();
        }));
        grid.place = original.place;
        if (grid.some((row, y) => row.some((tile, x) => tile !== original[y][x]))) {
            // Shore depth affects walkability. Score the same tiles the game renders.
            gen.applyGrassTones(grid);
            gen.applyWaterTones(grid);
            original.forEach((row, y) => row.forEach((tile, x) => {
                if (tile.caveCell !== undefined) grid[y][x] = tile;
            }));
        }
        return grid;
    }
    function cottageSite(grid, entrance, section, position) {
        if (!entrance) return null;
        const bridges = [];
        grid.forEach((row, y) => row.forEach((tile, x) => {
            if (tile.kind === 'bridge') bridges.push({x, y});
        }));
        return bridges.length ? Game.Cottage.previewSite(grid, entrance, bridges, section, position) : null;
    }
    return {kinds, assess, encode, decode, cottageSite};
}

if (typeof module !== "undefined") module.exports = terrainRules;
