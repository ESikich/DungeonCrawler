/** =========================
 *  Dungeons: the dungeons under the overworld, and going down and up
 *  through their floors.
 *
 *  An overworld screen with an entrance has one dungeon, kept in
 *  Game.world.dungeons by id: {id, section, entrance, maxDepth}. It goes as
 *  many floors down as the player's level the first time they went in
 *  (maxDepth), and no deeper after. Its floors are places (see Game.Places)
 *  keyed 'dungeon:<id>:<floor>', floor -1 the first one down: a floor is
 *  generated the first time it's reached and kept from then on, with its
 *  rooms (place.rooms). Its stairs are tiles on its grid: an up stair
 *  ('dungeonExit') where the player came down, and down stairs
 *  ('downStairs') unless it's the dungeon's last floor.
 *
 *  Keeping the place left and making another live is Game.Places; this
 *  file decides which floor, where on it the player arrives, and the
 *  stairs. It never calls up into Game.Areas, which calls in here when the
 *  player steps onto an entrance or a stair.
 *  ========================= */

Game.Dungeons = (function() {
    'use strict';
    const {inBounds, gridWidth, gridHeight, findTile, clamp} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const playerPos = () => Game.ECS.getComponent(Game.world.playerEid, 'position');

    function playerLevel() {
        const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
        return Math.max(1, prog && Number.isInteger(prog.level) ? prog.level : 1);
    }

    /** The dungeon the player is in (or last went into, until they're out), or null. */
    function active() {
        const id = Game.world.activeDungeonId;
        return id ? Game.world.dungeons[id] : null;
    }

    /**
     * Note the dungeon of overworld screen `section`, its entrance at
     * `entrance` {x, y}: a new one in Game.world.dungeons, or where its
     * entrance is. Returns the dungeon.
     */
    function remember(section, entrance) {
        const id = Game.OverworldGen.dungeonIdForSection(section);
        if (!Game.world.dungeons[id]) {
            Game.world.dungeons[id] = {id, section: {x: section.x, y: section.y}, entrance: {x: entrance.x, y: entrance.y}, maxDepth: null};
        } else {
            Game.world.dungeons[id].section = {x: section.x, y: section.y};
            Game.world.dungeons[id].entrance = {x: entrance.x, y: entrance.y};
        }
        return Game.world.dungeons[id];
    }

    /** Whether the floor the player is on has another below it. */
    function canDescend() {
        if (!Game.Places.underground()) return false;
        const dungeon = active();
        const maxDepth = dungeon && Number.isInteger(dungeon.maxDepth) ? Math.max(1, dungeon.maxDepth) : 1;
        return Math.abs(Game.state.floor - 1) <= maxDepth;
    }

    /** Where the live floor's down stairs are, {x, y}, or null. */
    function downStairs() {
        return findTile(Game.world.grid, tile => tile.kind === 'downStairs');
    }

    /**
     * Where the dungeon entrance is on the overworld screen the player is
     * on (or inside), {x, y}, or null if it has none.
     */
    function entranceHere() {
        const section = Game.world.overworldSection;
        const known = Game.world.dungeons[Game.OverworldGen.dungeonIdForSection(section)];
        if (known && known.entrance) return {x: known.entrance.x, y: known.entrance.y};
        return findTile(Game.Places.overworld(section).grid, tile => tile.kind === 'dungeonEntrance');
    }

    /** Down stairs on the live floor only if the dungeon goes deeper: taken away on its last floor, put back if missing. */
    function syncDownStairs() {
        const grid = Game.world.grid;
        if (!canDescend()) {
            for (let y = 0; y < gridHeight(grid); y++) {
                for (let x = 0; x < gridWidth(grid); x++) {
                    if (grid[y][x].kind === 'downStairs') grid[y][x] = Tile.floor();
                }
            }
            return;
        }
        const p = playerPos();
        if (!downStairs() && p) Game.DungeonGen.placeStairsFarthestFrom({grid}, p.x, p.y);
    }

    // Keep the place the player is leaving, for a floor or the overworld:
    // no screen slide, and the monsters there get no free hit on arrival.
    function leavePlace() {
        Game.Places.save();
        Game.world.overworldTransition = null;
        Game.Turn.noteAreaChange();
    }

    /**
     * Generate floor `floor` of the active dungeon and make it live: under
     * the player where they stand (keepPosition, coming down stairs), or in
     * its first room.
     */
    function generateFloor(floor, keepPosition) {
        const level = Game.DungeonGen.generateDungeon(floor);
        const p = playerPos();
        if (keepPosition) {
            p.x = clamp(p.x, 0, gridWidth(level.grid) - 1);
            p.y = clamp(p.y, 0, gridHeight(level.grid) - 1);
            level.grid[p.y][p.x] = Tile.floor();
            Game.DungeonGen.connectPlayerToDungeon(level, p.x, p.y);
        } else {
            p.x = level.rooms[0].centerX();
            p.y = level.rooms[0].centerY();
        }

        Game.DungeonGen.placeUpStairsAt(level, p.x, p.y);
        if (canDescend()) Game.DungeonGen.placeStairsFarthestFrom(level, p.x, p.y);

        const key = Game.Places.floorKey(floor);
        Game.Places.add(key, {grid: level.grid, rooms: level.rooms});
        Game.Places.show(key);
        Game.Monsters.spawnAvoiding(p.x, p.y, level);
        Game.Items.spawnAvoiding(p.x, p.y, level);
    }

    /**
     * Go to floor `floor` of the active dungeon: the floor as it was left, the
     * player at its down stairs (`arrival` 'down') or its up stair ('up'); or,
     * the first time, a new floor (see generateFloor).
     */
    function goToFloor(floor, arrival, message, keepPosition) {
        leavePlace();
        if (Game.Places.showFloor(floor)) {
            syncDownStairs();
            const at = arrival === 'down' ? downStairs()
                : findTile(Game.world.grid, tile => tile.kind === 'dungeonExit');
            const p = playerPos();
            if (at && p) { p.x = at.x; p.y = at.y; }
        } else {
            generateFloor(floor, !!keepPosition);
        }

        const vision = Game.ECS.getComponent(Game.world.playerEid, 'vision');
        Game.Vision.resetPlayer(vision ? vision.baseRadius : 2);
        Game.Vision.update(Game.world.playerEid);
        addMessage(message);
    }

    return {
        active,
        remember,
        canDescend,
        downStairs,
        entranceHere,

        /**
         * Go down into the dungeon of the overworld screen the player is on,
         * by its entrance (the one they stand on, or the screen's own).
         */
        enter() {
            const section = Game.world.overworldSection;
            const p = playerPos();
            const tile = p && inBounds(p.x, p.y) ? Game.world.grid[p.y][p.x] : null;
            const entrance = tile && tile.kind === 'dungeonEntrance' ? {x: p.x, y: p.y} : (entranceHere() || {x: 12, y: 4});
            const dungeon = remember(section, entrance);
            if (!Number.isInteger(dungeon.maxDepth)) dungeon.maxDepth = playerLevel();
            Game.world.activeDungeonId = dungeon.id;

            Game.Events.emit('world.enterDungeon', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid,
                dungeonId: dungeon.id,
                maxDepth: dungeon.maxDepth
            });
            goToFloor(-1, 'up', 'You enter the dungeon...');
        },

        /**
         * Climb out of the dungeon onto the overworld, beside its entrance on
         * the side the player came up (exitDirection {x, y}; below it if none).
         */
        exit(exitDirection) {
            Game.Events.emit('world.exitDungeon', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid
            });

            const dungeon = active();
            leavePlace();
            Game.Places.showOverworld(dungeon && dungeon.section ? dungeon.section : {x: 0, y: 0});

            const entrance = (dungeon && dungeon.entrance) || entranceHere() || {x: 12, y: 4};
            const dir = exitDirection && (exitDirection.x !== 0 || exitDirection.y !== 0) ? exitDirection : {x: 0, y: 1};
            const p = playerPos();
            p.x = clamp(entrance.x + dir.x, 0, gridWidth(Game.world.grid) - 1);
            p.y = clamp(entrance.y + dir.y, 0, gridHeight(Game.world.grid) - 1);
            if (Game.world.grid[p.y][p.x] && !Game.world.grid[p.y][p.x].walkable) {
                Game.world.grid[p.y][p.x] = Tile.grass();
            }

            const vision = Game.ECS.getComponent(Game.world.playerEid, 'vision');
            Game.Vision.resetPlayer(Math.max(8, vision ? vision.baseRadius : 8));
            Game.Vision.update(Game.world.playerEid);
            Game.world.activeDungeonId = null;
            addMessage('You climb back into the overworld.');
        },

        /** Up a floor, by the up stair (out onto the overworld from the first floor). */
        climb(exitDirection) {
            if (Game.state.floor === -1) {
                this.exit(exitDirection);
                return;
            }
            const floor = Game.state.floor + 1;
            goToFloor(floor, 'down', 'You climb up to floor ' + floor + '...');
        },

        /** Down a floor, by the down stairs, if the dungeon goes deeper. */
        descend() {
            if (!canDescend()) {
                addMessage('This dungeon goes no deeper.');
                return;
            }
            Game.Events.emit('world.descendStart', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid
            });
            Game.stats.floorsDescended++;

            const floor = Game.state.floor - 1;
            goToFloor(floor, 'up', 'You descend to floor ' + floor + '...', true);
            const p = playerPos();
            Game.Events.emit('world.descended', {
                floor: Game.state.floor,
                playerId: Game.world.playerEid,
                position: {x: p.x, y: p.y}
            });
        }
    };
})();
