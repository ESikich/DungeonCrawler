/** =========================
 *  Places: every screen the player has been on, kept as they left it, and
 *  which one is live.
 *
 *  Places (Game.world.places) are kept by key: 'ow:x,y' an overworld
 *  screen, 'ow:x,y/...' a forest or shore chunk inside one,
 *  'dungeon:<id>:<floor>' a dungeon floor. A place is {grid, entities}; an
 *  overworld screen also has its section, a dungeon floor its rooms; any
 *  place, once the player has been there, what they've seen of it (seen,
 *  see Game.Vision). The
 *  live grid (Game.world.grid) is the place's own, not a copy, so what
 *  changes on screen is kept as it happens; only the things there
 *  (monsters, items on the ground) move in and out of the ECS: save()
 *  keeps them when the player leaves, show() puts them back on their return.
 *
 *  The first time a place is shown it's marked visited and 'place.discovered'
 *  is emitted ({key, kind: 'screen', 'chunk' or 'floor'}): the player has
 *  found somewhere new (Game.Areas gives XP for some). Places made but not yet
 *  entered (an overworld screen generated beside one, for its seams) aren't.
 *
 *  Which place is live follows from the run's state: Game.state.area
 *  ('outdoors' or 'dungeon') and floor, the chunk path and the overworld
 *  section. This file and Game.Areas write state.area; the rest of the
 *  game asks Game.Areas where the player is.
 *
 *  This is the bottom of the area modules: Game.Chunks (forests and
 *  shores) and Game.Dungeons go through here to keep and show places, and
 *  Game.Areas sits on top of all three. Nothing here calls up into them.
 *
 *  The saved game (Game.Save) writes only the places that may have changed
 *  since it last wrote: those made, shown, kept or handed out (get, live,
 *  overworld) since, which takeTouched() gives. So change a place only
 *  through one this file handed out, never by reaching into
 *  Game.world.places.
 *  ========================= */

Game.Places = (function() {
    'use strict';

    const overworldKey = section => 'ow:' + Game.OverworldGen.overworldSectionKey(section);
    const dungeonKey = (dungeonId, floor) => 'dungeon:' + dungeonId + ':' + floor;

    // Keys of the places that may have changed since takeTouched() was last asked.
    let touched = new Set();
    const touch = key => { touched.add(key); return Game.world.places[key]; };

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

    /** Take every entity but the player out of the ECS (they're kept with their place by save). */
    function clearEntities() {
        for (const eid of Game.ECS.getAllEntities()) {
            if (eid !== Game.world.playerEid) Game.ECS.destroyEntity(eid);
        }
    }

    /** Whether the player is underground (on a dungeon floor). */
    function underground() {
        return Game.state.area === 'dungeon';
    }

    /** The dungeon floor's key: the active dungeon's, or the overworld screen's own. */
    function floorKey(floor) {
        const id = Game.world.activeDungeonId || Game.OverworldGen.dungeonIdForSection(Game.world.overworldSection);
        return dungeonKey(id, floor);
    }

    /** Key of the live place. */
    function liveKey() {
        if (Game.state.area === 'cottage') return Game.Cottage.key;
        if (underground()) return floorKey(Game.state.floor);
        const path = Game.world.chunkPath;
        if (path.length > 0) return path[path.length - 1].key;
        return overworldKey(Game.world.overworldSection);
    }

    /** Make place `key` the live one: its grid and the things there. */
    function show(key) {
        Game.Frame?.invalidate();
        const place = touch(key);
        clearEntities();
        Game.world.grid = Game.Tile.shareGrid(place.grid);
        putEntities(place.entities);
        if (place.visited) return;
        place.visited = true;
        const kind = key === Game.Cottage.key ? 'cottage' : key.startsWith('dungeon:') ? 'floor' : key.includes('/') ? 'chunk' : 'screen';
        Game.Events.emit('place.discovered', {key, kind});
    }

    // Overworld screens generated ahead of need (prepareOverworld), by key:
    // kept aside, not places yet, so neither the map nor the save knows of
    // them until one is first asked for. Only the current seed's are kept.
    let prepared = new Map();
    let preparedSeed = null;
    function preparedScreens() {
        const seed = Game.world.overworldSeed || 1;
        if (seed !== preparedSeed) {
            prepared = new Map();
            preparedSeed = seed;
        }
        return prepared;
    }

    function generateOverworld(section) {
        const gen = Game.OverworldGen;
        const {grid, entrance} = gen.generateOverworldSection(section);
        gen.matchOverworldSeams(grid, section);
        return Game.Tile.shareGrid(gen.completeTerrain?.(grid, entrance, section) ?? grid);
    }

    /** Overworld screen `section`'s place, generated (seams matched) if it hasn't been yet. */
    function overworld(section) {
        const key = overworldKey(section);
        if (!Game.world.places[key]) {
            const early = preparedScreens();
            const grid = early.get(key) || generateOverworld(section);
            early.delete(key);
            Game.world.places[key] = {grid, section: {x: section.x, y: section.y}};
        }
        return touch(key);
    }

    return {
        overworldKey,
        floorKey,
        underground,
        liveKey,
        show,
        showCottage() {
            Game.state.area = 'cottage';
            show(Game.Cottage.key);
        },
        overworld,
        clearEntities,

        /**
         * Generate overworld screen `section` ahead of need (generation
         * follows the seed, so it's the same screen it would be later),
         * keeping it aside until overworld() first asks for it. Returns false
         * if it was already made or prepared (nothing done).
         */
        prepareOverworld(section) {
            const key = overworldKey(section);
            if (Game.world.places[key] || preparedScreens().has(key)) return false;
            preparedScreens().set(key, generateOverworld(section));
            return true;
        },

        /** Place `key`, or undefined if it hasn't been made. */
        get(key) {
            return touch(key);
        },

        /** Keep `place` ({grid, ...}) as place `key`. */
        add(key, place) {
            Game.world.places[key] = place;
            touch(key);
            return place;
        },

        /** The live place. */
        live() {
            return touch(liveKey());
        },

        /** Every overworld screen made so far (visited, or generated beside one), as places: [{section, grid}]. */
        overworldScreens() {
            return Object.entries(Game.world.places)
                .filter(([key, place]) => place.section && key === overworldKey(place.section))
                .map(([, place]) => place);
        },

        /** Keep the live place as it is now: its grid, and the things there. */
        save() {
            const key = liveKey();
            const place = Game.world.places[key] || (Game.world.places[key] = {});
            touch(key);
            place.grid = Game.Tile.shareGrid(Game.world.grid);
            place.entities = takeEntities();
        },

        /**
         * The keys of the places that may have changed since the last call
         * (made, shown, kept or handed out), and start noting afresh. Keys of
         * places since replaced by a new run may be among them: skip those
         * Game.world.places doesn't have.
         */
        takeTouched() {
            const keys = [...touched];
            touched = new Set();
            return keys;
        },

        /** Make overworld screen `section` live (generated if it hasn't been yet). */
        showOverworld(section) {
            overworld(section);
            Game.state.area = 'outdoors';
            Game.state.floor = 0;
            Game.world.overworldSection = {x: section.x, y: section.y};
            show(overworldKey(section));
        },

        /**
         * Make floor `floor` of the active dungeon live, as it was left, if
         * it's been made before. Returns whether it had; if not, the caller
         * makes the floor (add) and shows it.
         */
        showFloor(floor) {
            clearEntities();
            Game.state.area = 'dungeon';
            Game.state.floor = floor;
            const key = floorKey(floor);
            if (!Game.world.places[key]) return false;
            show(key);
            return true;
        }
    };
})();
