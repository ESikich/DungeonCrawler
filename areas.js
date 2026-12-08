/** =========================
 *  Areas: which place the player is in (an overworld screen, a forest or
 *  shore chunk inside one, or a dungeon floor), and moving between them.
 *  Places are kept when the player leaves them (grids, and the things on
 *  the ground or the monsters there) and restored when they come back.
 *  Movement asks here whether a step leaves the area (leaveOutdoors) and
 *  what stepping onto a tile does (arriveAt). The rest of the game asks
 *  here where the player is (where, outdoors, depth, timeScale) and goes
 *  through here into forests and shores; the chunks themselves are
 *  Game.Chunks, which only this file uses. The dungeons and their floors
 *  are Game.Dungeons, which goes underground and back out through
 *  goUnderground and goOutdoors here. The map generators are
 *  Game.OverworldGen and Game.DungeonGen, which return grids that are put
 *  live here.
 *
 *  Places (Game.world.places) are every screen the player has been on, by
 *  key: 'ow:x,y' an overworld screen, 'ow:x,y/...' a forest or shore chunk
 *  inside one, 'dungeon:<id>:<floor>' a dungeon floor. A place is {grid,
 *  entities}; an overworld screen also has its section, a dungeon floor its
 *  rooms. The live grid is the place's own, not a copy, so what changes on
 *  screen is kept as it happens; only the things there (monsters, items on
 *  the ground) move in and out of the ECS: savePlace keeps them when the
 *  player leaves, showPlace puts them back on their return. Ask place() for
 *  the rest of the live place.
 *
 *  Game.state.area is 'outdoors' (an overworld screen, or a forest or
 *  shore chunk inside one) or 'dungeon'. Only this file reads it: ask
 *  where() or outdoors() instead.
 *  ========================= */

(function() {
    const {inBounds} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const overworldKey = section => 'ow:' + Game.OverworldGen.overworldSectionKey(section);

    // The things in the live place (every entity but the player), as their
    // components: the objects themselves, kept while the place isn't live.
    function takeEntities() {
        const types = Game.ECS.getComponentTypes();
        const saved = [];
        for (const eid of Game.ECS.getAllEntities()) {
            if (eid === Game.world.playerEid) continue;
            const components = {};
            for (const type of types) {
                const component = Game.ECS.getComponent(eid, type);
                if (component) components[type] = component;
            }
            saved.push(components);
        }
        return saved;
    }

    function putEntities(saved) {
        for (const components of saved || []) {
            const eid = Game.ECS.createEntity();
            for (const type in components) Game.ECS.addComponent(eid, type, components[type]);
        }
    }

    Game.Areas = {
        /**
         * Where the player is: 'overworld' (a screen of the map), 'forest' or
         * 'shore' (a chunk zoomed in from one; see depth), or 'dungeon'.
         */
        where() {
            if (Game.state.area === 'dungeon') return 'dungeon';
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
            return Game.Chunks.enterShore(wdx, wdy, waterTile);
        },

        /**
         * A new world's start screen made live (see OverworldGen.generateStart).
         * Returns where the player starts, {x, y}.
         */
        newOverworld() {
            const start = Game.OverworldGen.generateStart();
            const section = {x: 0, y: 0};
            const entrance = start.entrance;
            Game.state.area = 'outdoors';
            Game.state.floor = 0;
            Game.world.grid = start.grid;
            Game.OverworldGen.rememberDungeonEntrance(section, entrance);
            Game.world.overworldSection = section;
            Game.world.places[overworldKey(section)] = {grid: start.grid, section};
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
            if (t.kind === 'dungeonEntrance' && this.outdoors()) Game.Dungeons.enter();
            if (t.kind === 'downStairs') Game.Dungeons.descend();
            if (t.kind === 'dungeonExit') Game.Dungeons.climb({x: Math.sign(x - fromX), y: Math.sign(y - fromY)});
        },

        // --- Places (see the top of the file) ---

        /** Key of the place the player is in. */
        placeKey() {
            if (this.where() === 'dungeon') return Game.Dungeons.levelKey(Game.state.floor);
            const path = Game.world.chunkPath;
            if (path.length > 0) return path[path.length - 1].key;
            return overworldKey(Game.world.overworldSection);
        },

        /** The place the player is in, as kept in Game.world.places. */
        place() {
            return Game.world.places[this.placeKey()];
        },

        /** Overworld screen `section`'s place, generated (seams matched) if it hasn't been yet. */
        overworldPlace(section) {
            const key = overworldKey(section);
            if (!Game.world.places[key]) {
                const grid = Game.OverworldGen.generateOverworldSection(section).grid;
                Game.OverworldGen.matchOverworldSeams(grid, section);
                Game.world.places[key] = {grid, section: {x: section.x, y: section.y}};
            }
            return Game.world.places[key];
        },

        /** Every overworld screen made so far (visited, or generated beside one), as places: [{section, grid}]. */
        overworldScreens() {
            return Object.values(Game.world.places).filter(place => place.section);
        },

        /** Keep the place the player is in as it is now: its grid, and the things there. */
        savePlace() {
            const key = this.placeKey();
            const place = Game.world.places[key] || (Game.world.places[key] = {});
            place.grid = Game.world.grid;
            place.entities = takeEntities();
        },

        /** Make place `key` the live one: its grid and the things there. */
        showPlace(key) {
            const place = Game.world.places[key];
            this.clearNonPlayerEntities();
            Game.world.grid = place.grid;
            putEntities(place.entities);
        },

        /** Take every entity but the player out of the ECS (they're kept with their place by savePlace). */
        clearNonPlayerEntities() {
            for (const eid of Game.ECS.getAllEntities()) {
                if (eid !== Game.world.playerEid) Game.ECS.destroyEntity(eid);
            }
        },

        /**
         * Leave the place the player is in for floor `floor` of a dungeon,
         * place `key` (see Game.Dungeons), made live as it was left if it's
         * been made before. Returns whether it had; if not, the caller makes
         * the floor and shows it.
         */
        goUnderground(key, floor) {
            this.savePlace();
            this.clearNonPlayerEntities();
            Game.state.area = 'dungeon';
            Game.state.floor = floor;
            Game.world.overworldTransition = null;
            Game.Turn.noteAreaChange();
            if (!Game.world.places[key]) return false;
            this.showPlace(key);
            return true;
        },

        /** Leave the dungeon floor the player is on for overworld screen `section`. */
        goOutdoors(section) {
            this.savePlace();
            this.clearNonPlayerEntities();
            Game.world.overworldTransition = null;
            Game.Turn.noteAreaChange();
            this.loadOverworldSection(section);
        },

        /** Make overworld screen `section` live (generated if it hasn't been yet). */
        loadOverworldSection(section) {
            this.overworldPlace(section);
            Game.state.area = 'outdoors';
            Game.state.floor = 0;
            Game.world.overworldSection = {x: section.x, y: section.y};
            this.showPlace(overworldKey(section));
        },

        changeOverworldSection(toX, toY) {
            const oldGrid = Game.world.grid;
            this.savePlace();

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

            this.loadOverworldSection(nextSection);

            if (Game.world.grid[p.y][p.x].kind === 'tree') {
                // Arriving straight into a tree: walk into its forest instead.
                if (Game.Chunks.enter(p.x, p.y, direction.x, direction.y, oldGrid)) return;
            }

            if (!Game.world.grid[p.y][p.x].walkable) {
                // Arriving onto water or a rock: clear a spot, and tidy the water
                // around it (a bridge now leading nowhere, a pond cut too small).
                Game.world.grid[p.y][p.x] = Tile.grass();
                Game.OverworldGen.pruneInvalidBridges(Game.world.grid);
                Game.OverworldGen.pruneWideBridgeComponents(Game.world.grid);
                Game.OverworldGen.cleanupTinyWater(Game.world.grid);
            }

            Game.world.overworldTransition = {
                fromGrid: oldGrid,
                toGrid: Game.world.grid,
                direction: direction,
                startTime: Date.now(),
                duration: 430
            };

            Game.Vision.update(Game.world.playerEid);
            addMessage('You travel to another part of the overworld.');
        },

        resetPlayerVision(radius) {
            const oldV = Game.ECS.getComponent(Game.world.playerEid, 'vision');
            const baseRadius = oldV ? (oldV.baseRadius || oldV.radius) : (radius || 8);
            Game.ECS.addComponent(Game.world.playerEid, 'vision', {
                radius: radius || baseRadius,
                baseRadius: baseRadius,
                visible: new Set(),
                seen: new Set()
            });
        }
    };
})();
