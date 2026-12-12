/** =========================
 *  Areas: where the player is (an overworld screen, a forest or shore
 *  chunk inside one, or a dungeon floor), and moving between them. The
 *  rest of the game asks here where the player is (where, outdoors, depth,
 *  timeScale) and goes through here into forests and shores. Movement asks
 *  here whether a step leaves the area (leaveOutdoors) and what stepping
 *  onto a tile does (arriveAt).
 *
 *  This sits on top of the other area modules, which never call up into it:
 *  Game.Places keeps every screen been on and makes one live; Game.Chunks
 *  is the forests and shores (only this file uses it); Game.Dungeons the
 *  dungeons and their floors. The map generators are Game.OverworldGen and
 *  Game.DungeonGen, which return grids and change nothing in the world.
 *
 *  Game.state.area is 'outdoors' (an overworld screen, or a forest or
 *  shore chunk inside one) or 'dungeon'. Only this file and Game.Places
 *  read it: ask where() or outdoors() instead.
 *  ========================= */

(function() {
    const {inBounds} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    function findStart() {
        const gen = Game.OverworldGen;
        for (let radius = 1; radius <= 7; radius++) {
            for (let y = -radius; y <= radius; y++) {
                for (let x = -radius; x <= radius; x++) {
                    if (Math.max(Math.abs(x),Math.abs(y)) !== radius) continue;
                    const section = {x,y};
                    if (!gen.sectionHasDungeon(section)) continue;
                    const {grid,entrance} = gen.generateOverworldSection(section);
                    if (!entrance || !grid.some(row => row.some(tile => tile.kind === 'bridge'))) continue;
                    gen.matchOverworldSeams(grid,section);
                    const bridges = [];
                    grid.forEach((row,by) => row.forEach((tile,bx) => {
                        if (tile.kind === 'bridge' && gen.validBridge(grid,bx,by)) bridges.push({x:bx,y:by});
                    }));
                    if (!bridges.length) continue;
                    const site = Game.Cottage.findSite(grid,entrance,bridges,section);
                    if (site) return site;
                }
            }
        }
        return null;
    }

    // XP for finding somewhere new (Game.Places' 'place.discovered'), under a
    // monster's (3-20 a kill): a new overworld screen, or going into a dungeon
    // for the first time (its first floor seen; the floors below give none).
    // Forest and shore chunks give none, and the start screen isn't a discovery.
    const SCREEN_XP = 3, DUNGEON_XP = 5;
    Game.Events.on('place.discovered', e => {
        if (e.kind === 'screen') Game.Combat.gainXP(SCREEN_XP, 'exploring');
        else if (e.kind === 'floor' && firstFloorSeen(e.key)) Game.Combat.gainXP(DUNGEON_XP, 'exploring');
    });
    /** Whether floor `key` ('dungeon:<id>:<floor>') is the only one of its dungeon visited yet. */
    function firstFloorSeen(key) {
        const dungeon = key.slice(0, key.lastIndexOf(':') + 1);
        return Object.keys(Game.world.places).filter(k => k.startsWith(dungeon) && Game.world.places[k].visited).length === 1;
    }

    Game.Areas = {
        /**
         * Where the player is: 'overworld' (a screen of the map), 'forest' or
         * 'shore' (a chunk zoomed in from one; see depth), or 'dungeon'.
         */
        where() {
            if (Game.state.area === 'cottage') return 'cottage';
            if (Game.Places.underground()) return 'dungeon';
            if (!Game.Chunks.isActive()) return 'overworld';
            return Game.Chunks.atShore() ? 'shore' : 'forest';
        },

        /** Whether the player is outdoors (overworld, forest or shore): under the sky and the weather. */
        outdoors() {
            return Game.state.area === 'outdoors';
        },

        /** How many chunks deep the player is: 0 on an overworld screen or underground, 1 or more in a forest or at a shore. */
        depth() {
            return this.outdoors() ? Game.Chunks.depth() : 0;
        },

        /** The size of a forest chunk `level` chunks deep, {width, height}. */
        chunkSize(level) {
            return Game.Chunks.sizeForDepth(level);
        },

        /**
         * How fast time runs where the player is, relative to the overworld (1).
         * Each chunk is the inside of one tile of the level above, so each level
         * divides it by the chunk's width: time slows the deeper you go.
         */
        timeScale() {
            let scale = 1;
            for (let level = 1; level <= this.depth(); level++) scale /= this.chunkSize(level).width;
            return scale;
        },

        // Each forest level down is thicker: a step takes this many times
        // longer than plain scale would give, compounding by level.
        FOREST_THICKNESS: 2,

        /**
         * How much longer a step takes for how thick the forest is (1 on an
         * overworld screen): crossing a chunk takes as long as this many steps
         * on the level above. Time itself (the real-time clock) isn't slowed.
         */
        thickness() {
            return Math.pow(this.FOREST_THICKNESS, this.depth());
        },

        /**
         * Walk into the forest inside the tree at (treeX, treeY), moving in
         * direction (dx, dy). Returns true if the player went in.
         */
        enterForest(treeX, treeY, dx, dy) {
            return Game.Chunks.enter(treeX, treeY, dx, dy);
        },

        /**
         * Zoom into the shore at the player's feet, with the water `waterTile`
         * (lake or ocean) in direction (wdx, wdy). Returns true if the player went.
         */
        enterShore(wdx, wdy, waterTile) {
            if (!Game.Chunks.enterShore(wdx, wdy, waterTile)) return false;
            Game.Angler.arrive();   // Old Nils fishes every shore
            return true;
        },

        /**
         * Find a generated starting section and make it live.
         * Returns where the player starts, {x, y}.
         */
        newOverworld() {
            const seed = typeof location !== 'undefined' && new URLSearchParams(location.search).get('seed');
            if (seed && /^\d+$/.test(seed)) Game.world.overworldSeed = Number(seed);
            let start = findStart();
            if (!start) {
                Game.world.overworldSeed = 2;
                start = findStart();
            }
            if (!start) throw new Error('No playable starting section found.');
            const section = start.section;
            Game.Places.add(Game.Places.overworldKey(section), {grid: start.grid, section, visited: true});
            Game.Dungeons.remember(section, start.entrance);
            Game.Places.showOverworld(section);
            return start.spawn;
        },

        /**
         * The player, outdoors, steps toward (toX, toY): off the edge of the
         * screen (to the next overworld section, or out of a forest chunk) or
         * into a tree (into its forest). Returns true if that changed the area.
         */
        leaveOutdoors(toX, toY, stepX, stepY) {
            if (!inBounds(toX, toY)) {
                if (Game.Chunks.isActive()) {
                    Game.Chunks.exit(stepX, stepY);
                } else {
                    this.changeOverworldSection(toX, toY);
                }
                return true;
            }
            if (Game.world.grid[toY][toX].kind === 'tree') {
                Game.Chunks.enter(toX, toY, stepX, stepY);
                return true;
            }
            return false;
        },

        /** The player has stepped from (fromX, fromY) onto (x, y): dungeon entrances and stairs. */
        arriveAt(x, y, fromX, fromY) {
            const t = Game.world.grid[y][x];
            if (!t) return;
            if (t.kind === 'cottageDoor' && fromY === y+1 && fromX === x) Game.Cottage.enter(x,y);
            if (t.kind === 'cottageExit') Game.Cottage.leave();
            // Stairs fade out and in (Game.Stairs); a dead end says so at once.
            if (t.kind === 'dungeonEntrance' && this.outdoors()) Game.Stairs.take(() => Game.Dungeons.enter());
            if (t.kind === 'downStairs') {
                if (Game.Dungeons.canDescend()) Game.Stairs.take(() => Game.Dungeons.descend());
                else Game.Dungeons.descend();
            }
            if (t.kind === 'dungeonExit') Game.Stairs.take(() => Game.Dungeons.climb());
        },

        /**
         * At a shore: the area being fished, the key of the overworld screen
         * it's on. Every shore on that screen shares it, out in the open or in
         * the forests inside it, however deep. Null anywhere else.
         */
        fishingArea() {
            return Game.Chunks.shoreArea();
        },

        /** Key of the place the player is in (see Game.Places). */
        placeKey() {
            return Game.Places.liveKey();
        },

        /** The place the player is in, as kept in Game.world.places. */
        place() {
            return Game.Places.live();
        },

        /** Every overworld screen made so far (visited, or generated beside one), as places: [{section, grid}]. */
        overworldScreens() {
            return Game.Places.overworldScreens();
        },

        changeOverworldSection(toX, toY) {
            const oldGrid = Game.world.grid;
            Game.Places.save();

            const section = Game.world.overworldSection;
            const nextSection = {x: section.x, y: section.y};
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            let direction = {x: 0, y: 0};

            if (toX < 0) {
                nextSection.x -= 1;
                direction = {x: -1, y: 0};
                p.x = Game.config.SCREEN_WIDTH - 1;
                p.y = toY;
            } else if (toX >= Game.config.SCREEN_WIDTH) {
                nextSection.x += 1;
                direction = {x: 1, y: 0};
                p.x = 0;
                p.y = toY;
            } else if (toY < 0) {
                nextSection.y -= 1;
                direction = {x: 0, y: -1};
                p.x = toX;
                p.y = Game.config.SCREEN_HEIGHT - 1;
            } else if (toY >= Game.config.SCREEN_HEIGHT) {
                nextSection.y += 1;
                direction = {x: 0, y: 1};
                p.x = toX;
                p.y = 0;
            }

            p.x = Math.min(Math.max(p.x, 0), Game.config.SCREEN_WIDTH - 1);
            p.y = Math.min(Math.max(p.y, 0), Game.config.SCREEN_HEIGHT - 1);

            Game.Places.showOverworld(nextSection);

            if (Game.world.grid[p.y][p.x].kind === 'tree') {
                // Arriving straight into a tree: walk into its forest instead.
                if (Game.Chunks.enter(p.x, p.y, direction.x, direction.y, oldGrid)) return;
            }

            if (!Tile.canWalk(Game.world.grid[p.y][p.x])) {
                // Arriving onto water or a rock: clear a spot, and tidy the water
                // around it (a bridge now leading nowhere, a pond cut too small).
                Game.world.grid[p.y][p.x] = Tile.grass();
                Game.OverworldGen.pruneInvalidBridges(Game.world.grid);
                Game.OverworldGen.pruneWideBridgeComponents(Game.world.grid);
                Game.OverworldGen.cleanupTinyWater(Game.world.grid);
            }

            Game.Events.emit('world.slid', {fromGrid: oldGrid, toGrid: Game.world.grid, direction});

            Game.Vision.update(Game.world.playerEid);
            addMessage('You travel to another part of the overworld.');
        }
    };
})();
