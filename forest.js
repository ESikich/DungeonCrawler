/** =========================
 *  Forest Chunks - walk into a tree to explore the woods inside it.
 *  Each level deeper is a smaller clearing; walking off an edge steps
 *  back out beside the tree you entered (or into a neighbouring tree).
 *  ========================= */

Game.Forest = (function() {
    'use strict';

    const MAX_DEPTH = 3;   // time slows by each level's width (Game.Clock.forestTimeScale)
    const TRANSITION_MS = 430;

    function World() {
        return Game.Systems.World;
    }

    function path() {
        if (!Array.isArray(Game.world.forestPath)) Game.world.forestPath = [];
        return Game.world.forestPath;
    }

    function sections() {
        if (!Game.world.forestSections) Game.world.forestSections = {};
        return Game.world.forestSections;
    }

    function depth() {
        return path().length;
    }

    function overworldKey() {
        return 'ow:' + overworldSectionKey(Game.world.overworldSection || {x: 0, y: 0});
    }

    // Key of the grid a chunk at `index` in the path was entered from.
    function parentKeyAt(index) {
        return index === 0 ? overworldKey() : path()[index - 1].key;
    }

    function parentGridAt(index) {
        if (index === 0) {
            return Game.world.overworldSections[overworldSectionKey(Game.world.overworldSection || {x: 0, y: 0})];
        }
        return sections()[path()[index - 1].key];
    }

    function sizeForDepth(level) {
        const scale = Math.pow(2, Math.max(0, level - 1));
        let width = Math.max(3, Math.ceil(Game.config.DUNGEON_WIDTH / scale));
        let height = Math.max(3, Math.ceil(Game.config.DUNGEON_HEIGHT / scale));
        if (width % 2 === 0) width += 1;
        if (height % 2 === 0) height += 1;
        return {width, height};
    }

    function scaleCoordinate(value, sourceSize, targetSize) {
        if (sourceSize <= 0 || targetSize <= 1) return 0;
        return clamp(Math.floor((value + 0.5) * targetSize / sourceSize), 0, targetSize - 1);
    }

    function hashString(text) {
        let h = 2166136261;
        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0) % 1000003;
    }

    function noise(hash, x, y, salt) {
        const seed = (Game.world.overworldSeed || 1) % 100000;
        const n = Math.sin(seed + hash * 0.731 + x * 197.13 + y * 389.71 + salt * 71.3) * 10000;
        return n - Math.floor(n);
    }

    // --- Sampling the parent grid (to make each chunk resemble its surroundings) ---

    function peekOverworldTile(section, x, y) {
        let sx = section.x;
        let sy = section.y;
        const w = Game.config.DUNGEON_WIDTH;
        const h = Game.config.DUNGEON_HEIGHT;
        while (x < 0) { sx -= 1; x += w; }
        while (x >= w) { sx += 1; x -= w; }
        while (y < 0) { sy -= 1; y += h; }
        while (y >= h) { sy += 1; y -= h; }

        const key = overworldSectionKey({x: sx, y: sy});
        if (!Game.world.overworldSections[key]) {
            // Generate the neighbouring section without disturbing the live one.
            const saved = {
                grid: Game.world.dungeonGrid,
                rooms: Game.world.rooms,
                stairsPos: Game.world.stairsPos,
                section: Game.world.overworldSection,
                entrance: Game.world.dungeonEntrancePos,
                area: Game.state.area,
                floor: Game.state.floor
            };
            generateOverworldSection({x: sx, y: sy});
            matchOverworldSeams({x: sx, y: sy});
            Game.world.overworldSections[key] = World().cloneGrid(Game.world.dungeonGrid);
            Game.world.dungeonGrid = saved.grid;
            Game.world.rooms = saved.rooms;
            Game.world.stairsPos = saved.stairsPos;
            Game.world.overworldSection = saved.section;
            Game.world.dungeonEntrancePos = saved.entrance;
            Game.state.area = saved.area;
            Game.state.floor = saved.floor;
        }
        return Game.world.overworldSections[key][y][x];
    }

    function sampleTile(tile) {
        if (tile && tile.special === 'ocean') {
            return tile.walkable ? Tile.shallowWater() : Tile.water();
        }
        return tile;
    }

    function parentTileAt(index, x, y) {
        const grid = parentGridAt(index);
        if (grid && y >= 0 && y < grid.length && x >= 0 && x < grid[y].length) {
            return sampleTile(grid[y][x]);
        }
        if (index > 0) return Tile.tree();
        return sampleTile(peekOverworldTile(Game.world.overworldSection || {x: 0, y: 0}, x, y));
    }

    function tileCategory(tile) {
        if (!tile) return 'grass';
        if (tile.special === 'tree') return 'tree';
        if (tile.special === 'rock') return 'rock';
        if (tile.special === 'sand') return 'sand';
        if (tile.special === 'water' || tile.special === 'ocean') return 'water';
        return 'grass';
    }

    function neighborRatios(index, treeX, treeY) {
        const counts = {};
        let total = 0;
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const category = tileCategory(parentTileAt(index, treeX + dx, treeY + dy));
                counts[category] = (counts[category] || 0) + 1;
                total++;
            }
        }
        const ratios = {tree: 0, grass: 0, water: 0, rock: 0, sand: 0};
        for (const category in counts) ratios[category] = counts[category] / total;
        return ratios;
    }

    // --- Generation ---

    function patchTile(category) {
        if (category === 'water') return Tile.water();
        if (category === 'rock') return Tile.rock();
        if (category === 'sand') return Tile.sand();
        return Tile.lightGrass();
    }

    function applyPatch(grid, category, ratio, hash, salt) {
        if (ratio <= 0) return;
        const width = grid[0].length;
        const height = grid.length;
        if (width < 5 || height < 5) return;

        const targetSize = Math.max(2, Math.round(ratio * width * height * 0.16));
        const startX = 2 + Math.floor(noise(hash, 0, 0, salt) * (width - 4));
        const startY = 2 + Math.floor(noise(hash, 0, 1, salt) * (height - 4));
        const frontier = [{x: startX, y: startY}];
        const painted = new Set();
        let guard = 0;

        while (frontier.length > 0 && painted.size < targetSize && guard++ < 2000) {
            const pick = Math.floor(noise(hash, painted.size, guard, salt + 7) * frontier.length);
            const cell = frontier.splice(pick, 1)[0];
            const key = cell.x + ',' + cell.y;
            if (painted.has(key)) continue;
            if (cell.x <= 0 || cell.y <= 0 || cell.x >= width - 1 || cell.y >= height - 1) continue;
            if (grid[cell.y][cell.x].special === 'tree' && painted.size > targetSize / 3) continue;

            grid[cell.y][cell.x] = patchTile(category);
            painted.add(key);
            frontier.push({x: cell.x + 1, y: cell.y}, {x: cell.x - 1, y: cell.y},
                          {x: cell.x, y: cell.y + 1}, {x: cell.x, y: cell.y - 1});
        }
    }

    function generate(index, key, treeX, treeY) {
        const hash = hashString(key);
        const ratios = neighborRatios(index, treeX, treeY);
        const edgeNeighbors = [
            {dx: -1, dy: 0}, {dx: 1, dy: 0}, {dx: 0, dy: -1}, {dx: 0, dy: 1}
        ].map(function(edge) {
            return {dx: edge.dx, dy: edge.dy, tile: parentTileAt(index, treeX + edge.dx, treeY + edge.dy)};
        });
        const parent = parentGridAt(index);
        const parentW = gridWidth(parent);
        const parentH = gridHeight(parent);
        const size = sizeForDepth(index + 1);

        const treeThreshold = 0.18 + ratios.tree * 0.30;
        const edgeTreeChance = 0.56 + ratios.tree * 0.22;
        const lightGrassBand = 0.09 + ratios.grass * 0.08;
        const grid = [];
        for (let y = 0; y < size.height; y++) {
            grid[y] = [];
            for (let x = 0; x < size.width; x++) {
                const edge = x === 0 || y === 0 || x === size.width - 1 || y === size.height - 1;
                const n = noise(hash, x, y, 11);
                if (edge && n < edgeTreeChance) grid[y][x] = Tile.tree();
                else if (n < treeThreshold) grid[y][x] = Tile.tree();
                else if (n < treeThreshold + lightGrassBand) grid[y][x] = Tile.lightGrass();
                else grid[y][x] = Tile.darkGrass();
            }
        }

        applyPatch(grid, 'water', ratios.water, hash, 1100);
        applyPatch(grid, 'rock', ratios.rock, hash, 2200);
        applyPatch(grid, 'sand', ratios.sand, hash, 3300);

        // Re-use the overworld's tone passes, which operate on the live grid.
        const live = Game.world.dungeonGrid;
        Game.world.dungeonGrid = grid;
        applyShorelineSand();
        applyGrassTones();
        applyWaterTones();
        Game.world.dungeonGrid = live;

        // Edges facing blocked terrain (water, rock) take on that terrain; edges
        // facing open ground or more trees get a two-tile opening.
        const portalX = scaleCoordinate(treeX, parentW, size.width);
        const portalY = scaleCoordinate(treeY, parentH, size.height);
        const openEdges = [];
        edgeNeighbors.forEach(function(edge) {
            if (edge.tile.walkable || edge.tile.special === 'tree') {
                openEdges.push(edge);
                return;
            }
            for (let i = 0; i < (edge.dx !== 0 ? size.height : size.width); i++) {
                const x = edge.dx < 0 ? 0 : edge.dx > 0 ? size.width - 1 : i;
                const y = edge.dy < 0 ? 0 : edge.dy > 0 ? size.height - 1 : i;
                grid[y][x] = new Tile(edge.tile.walkable, edge.tile.opaque,
                    edge.tile.color.slice(), edge.tile.glyph, edge.tile.special);
            }
        });
        openEdges.forEach(function(edge) {
            let cells;
            if (edge.dx < 0) cells = [[0, portalY], [1, portalY]];
            else if (edge.dx > 0) cells = [[size.width - 1, portalY], [size.width - 2, portalY]];
            else if (edge.dy < 0) cells = [[portalX, 0], [portalX, 1]];
            else cells = [[portalX, size.height - 1], [portalX, size.height - 2]];
            cells.forEach(function(cell) {
                grid[cell[1]][cell[0]] = Tile.darkGrass();
            });
        });

        // Where this chunk is (cloneGrid carries it): its trees' species carry
        // on from around the overworld tree the path started at (Game.Foliage).
        const section = Game.world.overworldSection || {x: 0, y: 0};
        const root = path()[0] || {treeX: treeX, treeY: treeY};
        grid.place = {kind: 'forest', key: key, section: {x: section.x, y: section.y}, rootX: root.treeX, rootY: root.treeY};
        return grid;
    }

    // --- Movement between levels ---

    function startTransition(fromGrid, dx, dy) {
        Game.world.overworldTransition = {
            fromGrid: fromGrid,
            toGrid: World().cloneGrid(Game.world.dungeonGrid),
            direction: {x: dx, y: dy},
            startTime: Date.now(),
            duration: TRANSITION_MS
        };
    }

    function playerPos() {
        return Game.ECS.getComponent(Game.world.playerEid, 'position');
    }

    return {
        MAX_DEPTH,

        isActive() {
            return depth() > 0;
        },

        depth() {
            return depth();
        },

        sizeForDepth,

        saveCurrent() {
            if (depth() === 0) {
                World().saveCurrentOverworldSection();
                return;
            }
            sections()[path()[depth() - 1].key] = World().cloneGrid(Game.world.dungeonGrid);
            World().saveOutdoorEntities();
        },

        /**
         * Enter the forest inside the tree at (treeX, treeY) of the live grid,
         * moving in direction (dx, dy). Returns true if the player moved.
         */
        enter(treeX, treeY, dx, dy, fromGridOverride) {
            if (depth() >= MAX_DEPTH) {
                addMessage('The trees are too dense to enter.');
                return false;
            }

            const p = playerPos();
            if (!p) return false;
            const fromGrid = fromGridOverride || World().cloneGrid(Game.world.dungeonGrid);
            this.saveCurrent();

            const index = depth();
            const key = parentKeyAt(index) + '/' + treeX + ',' + treeY;
            path().push({key: key, treeX: treeX, treeY: treeY});

            const cached = sections()[key];
            Game.world.dungeonGrid = cached ? World().cloneGrid(cached) : generate(index, key, treeX, treeY);
            World().loadOutdoorEntities();

            const parent = parentGridAt(index);
            const width = gridWidth(Game.world.dungeonGrid);
            const height = gridHeight(Game.world.dungeonGrid);
            const entryX = scaleCoordinate(treeX, gridWidth(parent), width);
            const entryY = scaleCoordinate(treeY, gridHeight(parent), height);

            if (dx > 0) { p.x = 0; p.y = entryY; }
            else if (dx < 0) { p.x = width - 1; p.y = entryY; }
            else if (dy > 0) { p.x = entryX; p.y = 0; }
            else { p.x = entryX; p.y = height - 1; }

            if (!Game.world.dungeonGrid[p.y][p.x].walkable) {
                Game.world.dungeonGrid[p.y][p.x] = Tile.darkGrass();
            }
            sections()[key] = World().cloneGrid(Game.world.dungeonGrid);

            startTransition(fromGrid, dx, dy);
            Game.Systems.Vision.update(Game.world.playerEid);
            Game.Events.emit('world.enterForest', {depth: depth(), key: key});
            addMessage(depth() === 1 ? 'You push into the trees...' : 'You push deeper into the forest...');
            return true;
        },

        /**
         * Leave the current chunk off its edge in direction (dx, dy).
         */
        exit(dx, dy) {
            const p = playerPos();
            if (!p || depth() === 0) return false;

            const snapshot = {
                path: path().map(function(frame) { return Object.assign({}, frame); }),
                section: Object.assign({}, Game.world.overworldSection),
                grid: Game.world.dungeonGrid,
                x: p.x,
                y: p.y
            };
            const fromGrid = World().cloneGrid(Game.world.dungeonGrid);
            this.saveCurrent();

            // Step out beside the tree we came from; if that is off the parent
            // chunk too, keep stepping outward through the levels.
            let frame = path().pop();
            let tx = frame.treeX + dx;
            let ty = frame.treeY + dy;
            let nextSection = null;
            while (true) {
                const parent = depth() > 0 ? sections()[path()[depth() - 1].key] : parentGridAt(0);
                if (tx >= 0 && ty >= 0 && tx < gridWidth(parent) && ty < gridHeight(parent)) break;
                if (depth() === 0) {
                    const section = Game.world.overworldSection || {x: 0, y: 0};
                    nextSection = {x: section.x, y: section.y};
                    if (tx < 0) { nextSection.x -= 1; tx = Game.config.DUNGEON_WIDTH - 1; }
                    else if (tx >= Game.config.DUNGEON_WIDTH) { nextSection.x += 1; tx = 0; }
                    else if (ty < 0) { nextSection.y -= 1; ty = Game.config.DUNGEON_HEIGHT - 1; }
                    else { nextSection.y += 1; ty = 0; }
                    tx = clamp(tx, 0, Game.config.DUNGEON_WIDTH - 1);
                    ty = clamp(ty, 0, Game.config.DUNGEON_HEIGHT - 1);
                    break;
                }
                frame = path().pop();
                tx = frame.treeX + dx;
                ty = frame.treeY + dy;
            }

            if (depth() > 0) {
                Game.world.dungeonGrid = World().cloneGrid(sections()[path()[depth() - 1].key]);
                World().loadOutdoorEntities();
            } else {
                World().loadOverworldSection(nextSection || Game.world.overworldSection || {x: 0, y: 0});
            }

            const tile = Game.world.dungeonGrid[ty][tx];
            if (tile.special === 'tree' && depth() < MAX_DEPTH) {
                // The neighbouring tile is forest too: walk straight into it.
                return this.enter(tx, ty, dx, dy, fromGrid);
            }

            if (!tile.walkable) {
                Game.world.forestPath = snapshot.path;
                Game.world.overworldSection = snapshot.section;
                Game.world.dungeonGrid = snapshot.grid;
                p.x = snapshot.x;
                p.y = snapshot.y;
                World().loadOutdoorEntities();
                addMessage('That way is blocked.');
                return false;
            }

            p.x = tx;
            p.y = ty;
            startTransition(fromGrid, dx, dy);
            Game.Systems.Vision.update(Game.world.playerEid);
            Game.Events.emit('world.exitForest', {depth: depth()});
            addMessage(depth() === 0 ? 'You emerge from the forest.' : 'The trees thin out a little.');
            return true;
        }
    };
})();
