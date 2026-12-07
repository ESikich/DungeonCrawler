/** =========================
 *  Areas: which place the player is in (an overworld screen, a forest or
 *  shore chunk inside one, or a dungeon floor), and moving between them.
 *  Places are kept when the player leaves them (grids, and the things on
 *  the ground or the monsters there) and restored when they come back.
 *  Movement asks here whether a step leaves the area (leaveOutdoors) and
 *  what stepping onto a tile does (arriveAt). The rest of the game asks
 *  here where the player is (where, outdoors, depth, timeScale) and goes
 *  through here into forests and shores; the chunks themselves are
 *  Game.Chunks, which only this file uses. The map generators are
 *  Game.OverworldGen and Game.DungeonGen, which return grids that are put
 *  live here.
 *
 *  Game.state.area is 'outdoors' (an overworld screen, or a forest or
 *  shore chunk inside one) or 'dungeon'. Only this file reads it: ask
 *  where() or outdoors() instead.
 *  ========================= */

(function() {
    const {inBounds, gridWidth, gridHeight, findTile, clamp} = Game.Util;
    const {Tile, Room} = Game;
    const {add: addMessage} = Game.MessageSystem;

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
            Game.world.rooms = [new Room(1, 1, Game.config.SCREEN_WIDTH - 2, Game.config.SCREEN_HEIGHT - 2, 'overworld')];
            Game.world.stairsPos = { x: null, y: null };
            Game.OverworldGen.rememberDungeonEntrance(section, entrance);
            Game.world.dungeonEntrancePos = entrance;
            Game.world.overworldReturnPos = { x: entrance.x, y: entrance.y + 1 };
            Game.world.overworldGrid = start.grid;
            Game.world.overworldSection = section;
            Game.world.overworldSections[Game.OverworldGen.overworldSectionKey(section)] = start.grid;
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
            if (t.kind === 'dungeonEntrance' && this.outdoors()) this.enterDungeon();
            if (t.kind === 'downStairs') this.nextLevel();
            if (t.kind === 'dungeonExit') this.previousLevel({x: Math.sign(x - fromX), y: Math.sign(y - fromY)});
        },

        cloneValue(value) {
            if (value instanceof Set) return new Set(Array.from(value));
            if (Array.isArray(value)) return value.map(item => this.cloneValue(item));
            if (value && typeof value === 'object') {
                const clone = {};
                for (const key in value) clone[key] = this.cloneValue(value[key]);
                return clone;
            }
            return value;
        },

        cloneGrid(grid) {
            const clone = grid.map(row => row.map(tile => this.cloneValue(tile)));
            // Where the grid is in the world (overworld section or forest chunk).
            if (grid.place) clone.place = grid.place;
            return clone;
        },

        cloneRooms(rooms) {
            return rooms.map(room => {
                const restored = new Room(room.x, room.y, room.width, room.height, room.type);
                restored.connected = !!room.connected;
                restored.features = this.cloneValue(room.features || []);
                return restored;
            });
        },

        snapshotNonPlayerEntities() {
            const snapshots = [];
            const componentTypes = Game.ECS.getComponentTypes();

            Game.ECS.getAllEntities().forEach(eid => {
                if (eid === Game.world.playerEid) return;

                const components = {};
                for (let i = 0; i < componentTypes.length; i++) {
                    const type = componentTypes[i];
                    const component = Game.ECS.getComponent(eid, type);
                    if (component) components[type] = this.cloneValue(component);
                }
                snapshots.push({components});
            });

            return snapshots;
        },

        restoreNonPlayerEntities(snapshots) {
            if (!snapshots) return;

            for (let i = 0; i < snapshots.length; i++) {
                const eid = Game.ECS.createEntity();
                const components = snapshots[i].components || {};
                for (const type in components) {
                    Game.ECS.addComponent(eid, type, this.cloneValue(components[type]));
                }
            }
        },

        dungeonLevelKey(floor) {
            const dungeonId = Game.world.activeDungeonId || Game.OverworldGen.dungeonIdForSection(Game.world.overworldSection || {x: 0, y: 0});
            return dungeonId + ':' + floor;
        },

        getPlayerLevel() {
            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            return Math.max(1, prog && Number.isInteger(prog.level) ? prog.level : 1);
        },

        syncCurrentSectionDungeonEntrance() {
            const section = Game.world.overworldSection || {x: 0, y: 0};
            const id = Game.OverworldGen.dungeonIdForSection(section);
            const dungeon = Game.world.dungeons && Game.world.dungeons[id];

            if (dungeon && dungeon.entrance) {
                Game.world.dungeonEntrancePos = {x: dungeon.entrance.x, y: dungeon.entrance.y};
                return dungeon;
            }

            const found = findTile(Game.world.grid, tile => tile.kind === 'dungeonEntrance');
            if (found) {
                Game.world.dungeonEntrancePos = found;
                return Game.OverworldGen.rememberDungeonEntrance(section, found);
            }

            Game.world.dungeonEntrancePos = { x: null, y: null };
            return null;
        },

        activateCurrentDungeon() {
            const section = Game.world.overworldSection || {x: 0, y: 0};
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const tile = p && inBounds(p.x, p.y) ? Game.world.grid[p.y][p.x] : null;
            const entrance = tile && tile.kind === 'dungeonEntrance'
                ? {x: p.x, y: p.y}
                : (Game.world.dungeonEntrancePos || {x: 12, y: 4});
            const dungeon = Game.OverworldGen.rememberDungeonEntrance(section, entrance);
            if (!Number.isInteger(dungeon.maxDepth)) {
                dungeon.maxDepth = this.getPlayerLevel();
            }
            Game.world.activeDungeonId = dungeon.id;
            Game.world.dungeonEntrancePos = {x: dungeon.entrance.x, y: dungeon.entrance.y};
            return dungeon;
        },

        getActiveDungeon() {
            const id = Game.world.activeDungeonId;
            return id && Game.world.dungeons ? Game.world.dungeons[id] : null;
        },

        getActiveDungeonMaxDepth() {
            const activeDungeon = this.getActiveDungeon();
            if (activeDungeon && Number.isInteger(activeDungeon.maxDepth)) {
                return Math.max(1, activeDungeon.maxDepth);
            }
            return 1;
        },

        canDescendFromCurrentFloor() {
            if (this.where() !== 'dungeon') return false;
            const targetFloor = Game.state.floor - 1;
            return Math.abs(targetFloor) <= this.getActiveDungeonMaxDepth();
        },

        findDownStairs() {
            return findTile(Game.world.grid, tile => tile.kind === 'downStairs');
        },

        removeDownStairs() {
            const grid = Game.world.grid;
            for (let y = 0; y < gridHeight(grid); y++) {
                for (let x = 0; x < gridWidth(grid); x++) {
                    if (grid[y][x].kind === 'downStairs') {
                        grid[y][x] = Tile.floor();
                    }
                }
            }
            Game.world.stairsPos = { x: null, y: null };
        },

        syncDownStairsForCurrentDepth() {
            if (!this.canDescendFromCurrentFloor()) {
                this.removeDownStairs();
                return;
            }

            const existing = this.findDownStairs();
            if (existing) {
                Game.world.stairsPos = existing;
                return;
            }

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (p) Game.world.stairsPos = Game.DungeonGen.placeStairsFarthestFrom(Game.world, p.x, p.y);
        },

        saveCurrentDungeonLevel() {
            if (this.where() !== 'dungeon' || Game.state.floor >= 0) return;

            Game.world.dungeonLevels[this.dungeonLevelKey(Game.state.floor)] = {
                grid: this.cloneGrid(Game.world.grid),
                rooms: this.cloneRooms(Game.world.rooms),
                stairsPos: this.cloneValue(Game.world.stairsPos),
                entities: this.snapshotNonPlayerEntities()
            };
        },

        // Key of the outdoor screen the player is on: an overworld section
        // or a forest chunk inside one.
        outdoorPlaceKey() {
            const path = Game.world.chunkPath;
            if (Array.isArray(path) && path.length > 0) return path[path.length - 1].key;
            return 'ow:' + Game.OverworldGen.overworldSectionKey(Game.world.overworldSection || {x: 0, y: 0});
        },

        // Items lying on the ground belong to their screen: save them with
        // it, and swap them out when the player moves to another one.
        saveOutdoorEntities() {
            if (!this.outdoors()) return;
            if (!Game.world.outdoorEntities) Game.world.outdoorEntities = {};
            Game.world.outdoorEntities[this.outdoorPlaceKey()] = this.snapshotNonPlayerEntities();
        },

        loadOutdoorEntities() {
            this.clearNonPlayerEntities();
            const saved = Game.world.outdoorEntities && Game.world.outdoorEntities[this.outdoorPlaceKey()];
            this.restoreNonPlayerEntities(saved);
        },

        saveCurrentOverworldSection() {
            if (!this.outdoors()) return;
            if (Game.Chunks.isActive()) {
                Game.Chunks.saveCurrent();
                return;
            }

            const section = Game.world.overworldSection || {x: 0, y: 0};
            const key = Game.OverworldGen.overworldSectionKey(section);
            Game.world.overworldSections[key] = this.cloneGrid(Game.world.grid);
            this.saveOutdoorEntities();

            if (section.x === 0 && section.y === 0) {
                Game.world.overworldGrid = Game.world.overworldSections[key];
            }
        },

        clearNonPlayerEntities() {
            const rem = [];
            Game.ECS.getAllEntities().forEach(function(eid) {
                if (eid !== Game.world.playerEid) rem.push(eid);
            });
            for (let i = 0; i < rem.length; i++) Game.ECS.destroyEntity(rem[i]);
        },

        restoreDungeonLevel(floor) {
            const cached = Game.world.dungeonLevels[this.dungeonLevelKey(floor)];
            if (!cached) return false;

            this.clearNonPlayerEntities();
            Game.world.grid = this.cloneGrid(cached.grid);
            Game.world.rooms = this.cloneRooms(cached.rooms);
            Game.world.stairsPos = this.cloneValue(cached.stairsPos);
            this.restoreNonPlayerEntities(cached.entities);
            this.syncDownStairsForCurrentDepth();
            return true;
        },

        loadOverworldSection(section) {
            const key = Game.OverworldGen.overworldSectionKey(section);
            const cached = Game.world.overworldSections[key];
            let grid;

            // A saved screen is loaded as it was left: generation's clean-up
            // passes ran when it was made (seam matching only swaps trees, rocks
            // and grass), and again wherever the game has changed it since.
            if (cached) {
                grid = this.cloneGrid(cached);
            } else {
                grid = Game.OverworldGen.generateOverworldSection(section).grid;
                Game.OverworldGen.matchOverworldSeams(grid, section);
                Game.world.overworldSections[key] = this.cloneGrid(grid);
            }

            Game.state.area = 'outdoors';
            Game.state.floor = 0;
            Game.world.grid = grid;
            Game.world.rooms = [new Room(1, 1, Game.config.SCREEN_WIDTH - 2, Game.config.SCREEN_HEIGHT - 2, 'overworld')];
            Game.world.stairsPos = { x: null, y: null };
            Game.world.overworldSection = {x: section.x, y: section.y};
            this.syncCurrentSectionDungeonEntrance();
            this.loadOutdoorEntities();
        },

        changeOverworldSection(toX, toY) {
            const oldGrid = this.cloneGrid(Game.world.grid);
            this.saveCurrentOverworldSection();

            const section = Game.world.overworldSection || {x: 0, y: 0};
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
                this.saveCurrentOverworldSection();
            }

            Game.world.overworldTransition = {
                fromGrid: oldGrid,
                toGrid: this.cloneGrid(Game.world.grid),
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
        },

        generateDungeonLevel(floor, keepPosition) {
            Game.state.floor = floor;
            Game.state.area = 'dungeon';
            const level = Game.DungeonGen.generateDungeon(floor);
            Game.world.grid = level.grid;
            Game.world.rooms = level.rooms;

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (keepPosition) {
                p.x = clamp(p.x, 0, gridWidth(level.grid) - 1);
                p.y = clamp(p.y, 0, gridHeight(level.grid) - 1);
                level.grid[p.y][p.x] = Tile.floor();
                Game.DungeonGen.connectPlayerToDungeon(level, p.x, p.y);
            } else {
                const startRoom = level.rooms[0];
                p.x = startRoom.centerX();
                p.y = startRoom.centerY();
            }

            Game.DungeonGen.placeUpStairsAt(level, p.x, p.y);
            Game.world.stairsPos = this.canDescendFromCurrentFloor()
                ? Game.DungeonGen.placeStairsFarthestFrom(level, p.x, p.y)
                : { x: null, y: null };
            Game.Monsters.spawnAvoiding(p.x, p.y);
            Game.Items.spawnAvoiding(p.x, p.y);
        },

        setPlayerArrival(arrivalMode) {
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!p) return;

            if (arrivalMode === 'downStairs' && Game.world.stairsPos && Number.isInteger(Game.world.stairsPos.x)) {
                p.x = Game.world.stairsPos.x;
                p.y = Game.world.stairsPos.y;
                return;
            }

            const exit = arrivalMode === 'upStairs' ? findTile(Game.world.grid, tile => tile.kind === 'dungeonExit') : null;
            if (exit) {
                p.x = exit.x;
                p.y = exit.y;
            }
        },

        goToDungeonFloor(targetFloor, arrivalMode, message, keepPosition) {
            this.saveCurrentDungeonLevel();
            this.saveCurrentOverworldSection();
            this.clearNonPlayerEntities();
            Game.state.floor = targetFloor;
            Game.state.area = 'dungeon';
            Game.Turn.noteAreaChange();

            if (this.restoreDungeonLevel(targetFloor)) {
                this.setPlayerArrival(arrivalMode);
                this.syncDownStairsForCurrentDepth();
            } else {
                this.generateDungeonLevel(targetFloor, !!keepPosition);
            }

            const oldVision = Game.ECS.getComponent(Game.world.playerEid, 'vision');
            this.resetPlayerVision(oldVision ? oldVision.baseRadius : 2);
            Game.Vision.update(Game.world.playerEid);
            addMessage(message);
        },

        enterDungeon() {
            const dungeon = this.activateCurrentDungeon();
            Game.Events.emit('world.enterDungeon', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid,
                dungeonId: dungeon.id,
                maxDepth: dungeon.maxDepth
            });

            Game.world.overworldTransition = null;
            this.goToDungeonFloor(-1, 'upStairs', 'You enter the dungeon...');
        },

        exitDungeon(exitDirection) {
            Game.Events.emit('world.exitDungeon', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid
            });

            this.saveCurrentDungeonLevel();
            this.clearNonPlayerEntities();
            Game.state.floor = 0;
            Game.state.area = 'outdoors';
            Game.Turn.noteAreaChange();
            Game.world.overworldTransition = null;

            const activeDungeon = this.getActiveDungeon();
            const returnSection = activeDungeon && activeDungeon.section ? activeDungeon.section : {x: 0, y: 0};

            if (!Game.world.overworldGrid || Game.world.overworldGrid.length === 0) {
                this.newOverworld();
            } else {
                this.loadOverworldSection(returnSection);
            }

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const entrance = activeDungeon && activeDungeon.entrance ? activeDungeon.entrance : (Game.world.dungeonEntrancePos || {x: 12, y: 4});
            const dir = exitDirection && (exitDirection.x !== 0 || exitDirection.y !== 0)
                ? exitDirection
                : {x: 0, y: 1};
            const ret = {
                x: clamp(entrance.x + dir.x, 0, gridWidth(Game.world.grid) - 1),
                y: clamp(entrance.y + dir.y, 0, gridHeight(Game.world.grid) - 1)
            };
            if (Game.world.grid[ret.y][ret.x] && !Game.world.grid[ret.y][ret.x].walkable) {
                Game.world.grid[ret.y][ret.x] = Tile.grass();
                this.saveCurrentOverworldSection();
            }
            p.x = ret.x;
            p.y = ret.y;

            const oldVision = Game.ECS.getComponent(Game.world.playerEid, 'vision');
            const overworldRadius = Math.max(8, oldVision ? oldVision.baseRadius : 8);
            this.resetPlayerVision(overworldRadius);
            Game.Vision.update(Game.world.playerEid);
            Game.world.activeDungeonId = null;
            addMessage('You climb back into the overworld.');
        },

        previousLevel(exitDirection) {
            if (Game.state.floor === -1) {
                this.exitDungeon(exitDirection);
                return;
            }

            const targetFloor = Game.state.floor + 1;
            this.goToDungeonFloor(targetFloor, 'downStairs', 'You climb up to floor ' + targetFloor + '...');
        },

        nextLevel() {
            const targetFloor = Game.state.floor - 1;
            if (!this.canDescendFromCurrentFloor()) {
                addMessage('This dungeon goes no deeper.');
                return;
            }

            Game.Events.emit('world.descendStart', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid
            });

            Game.stats.floorsDescended++;

            this.goToDungeonFloor(targetFloor, 'upStairs', 'You descend to floor ' + targetFloor + '...', true);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            Game.Events.emit('world.descended', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid,
                position: {x: p.x, y: p.y}
            });
        }
    };
})();
