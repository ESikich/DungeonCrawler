/** =========================
 *  Areas: where the player is (an overworld screen, a forest or shore
 *  chunk inside one, or a dungeon floor), and moving between them. The
 *  rest of the game asks here where the player is (where, outdoors, depth,
 *  stepScale) and goes through here into forests and shores. Movement asks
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
                    let {grid,entrance} = gen.generateOverworldSection(section);
                    if (!entrance || !grid.some(row => row.some(tile => tile.kind === 'bridge'))) continue;
                    gen.matchOverworldSeams(grid,section);
                    if (gen.completeTerrain) {
                        grid = gen.completeTerrain(grid, entrance, section);
                        if (!grid) continue;
                    }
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

    // The four screens beside `section`, the one whose edge is nearest
    // position `p` first: the way the player is most likely to go.
    function neighboursByNearness(section, p) {
        const W = Game.config.SCREEN_WIDTH, H = Game.config.SCREEN_HEIGHT;
        return [
            {x: -1, y: 0, gap: p.x}, {x: 1, y: 0, gap: W - 1 - p.x},
            {x: 0, y: -1, gap: p.y}, {x: 0, y: 1, gap: H - 1 - p.y}
        ].sort((a, b) => a.gap - b.gap).map(d => ({x: section.x + d.x, y: section.y + d.y}));
    }

    /**
     * One small piece of making the screens beside this one before the
     * player walks onto them, so crossing an edge needn't generate one: the
     * natural border of one screen next to a neighbour (its seams need
     * them), or the neighbour itself. Only on an overworld screen, and not
     * while the screen slides or the stairs fade. Returns whether it did any.
     */
    function prepareNextScreen() {
        if (Game.Areas.where() !== 'overworld' || Game.Slide.active() || Game.Stairs.active()) return false;
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        if (!p) return false;
        const gen = Game.OverworldGen;
        for (const next of neighboursByNearness(Game.world.overworldSection, p)) {
            if (Game.world.places[Game.Places.overworldKey(next)]) continue;
            for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                if (gen.warmSeamEdges({x: next.x + dx, y: next.y + dy})) return true;
            }
            if (Game.Places.prepareOverworld(next)) return true;
        }
        return false;
    }

    // In the browser, a piece at a time when the page is idle; when there's
    // nothing to do, look again in a second (a new screen, run or save).
    if (typeof window !== 'undefined' && window.requestIdleCallback) {
        const PIECE_MS = 6;   // most pieces take 2-6 ms on a phone
        const idle = deadline => {
            let did = false, busy = deadline.timeRemaining() < PIECE_MS;
            try {
                did = !busy && prepareNextScreen();
            } finally {
                // Keep going whatever happened: one that throws (the game
                // half set up while the page loads) mustn't end it for good.
                if (did || busy) window.requestIdleCallback(idle);
                else setTimeout(() => window.requestIdleCallback(idle), 1000);
            }
        };
        window.requestIdleCallback(idle);
    }

    Game.Areas = {
        prepareNextScreen,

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

        // A forest tile is one chunk-width fraction of a tile in its parent.
        stepScale() {
            let scale = 1;
            for (let level = 1; level <= this.depth(); level++) scale /= this.chunkSize(level).width;
            return scale;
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
            const nils = Game.Angler.arrive();
            if (nils && !Game.Angler.state().met) addMessage('Old Nils waves from the bank. Walk up to him to talk.');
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
            const oldPosition = {x: p.x, y: p.y};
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

            if (Game.Places.overworld(nextSection).grid[p.y][p.x].kind === 'tree' && !Game.Luna.checkPass()) {
                Object.assign(p, oldPosition);
                return;
            }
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
