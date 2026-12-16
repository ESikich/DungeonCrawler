/** =========================
 *  The saved game: one run, kept in the browser (IndexedDB) so it can be
 *  picked up again after the page closes.
 *
 *  A run is too big to rewrite whole at every save (each overworld screen
 *  is some 40 KB, and a long run has hundreds), so it's kept as records:
 *    'meta'          what the start screen shows: version, when, day, level, where
 *    'core'          Game.state, Game.stats, Game.world but its places,
 *                    and every entity (Game.ECS.snapshot(), ids and all)
 *    'place:<key>'   each place (see Game.Places), as it was last kept
 *  A save writes the meta and core records and only the places that may
 *  have changed since the last (Game.Places.takeTouched(), and the live
 *  one), all in one transaction, so a save is all written or not at all.
 *  The first save of a new run clears the old run away and writes every
 *  place.
 *
 *  The records are stored by the structured clone, which keeps Sets, Maps
 *  and shared objects within a record (a cottage's hearth is one of its
 *  furniture), but not classes: tiles and rooms are given theirs back on
 *  loading. What's shared between records comes apart, so nothing outside
 *  a place may hold one of its objects except what's put back here (the
 *  live grid, and the player's sight, which Game.Vision ties to the live
 *  place's seen).
 *
 *  When to save is up to Game.Controller (autosave, at quiet moments); a
 *  death ends the run, and the save with it.
 *  ========================= */

Game.Save = (function() {
    'use strict';
    const {Tile, Room} = Game;

    // Bump when a save from before can't be loaded into the game as it is
    // now; the start screen then offers no Continue, and the next save
    // replaces it. Fields added to freshState(), freshWorld() and
    // freshStats() don't need it: a loaded save gets their fresh values.
    const VERSION = 1;
    const PLACE = 'place:';

    // --- Storage: IndexedDB, or none (a page without it, the tests) ---

    /** The browser's IndexedDB as a store of records by key. */
    function indexedDbStore(name = 'dungeonDurgon', storeName = 'save') {
        let opening = null, handle = null;
        const db = () => opening || (opening = new Promise((resolve, reject) => {
            const request = indexedDB.open(name, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(storeName);
            request.onsuccess = () => resolve(handle = request.result);
            request.onerror = () => { opening = null; reject(request.error); };
        }));
        db().catch(error => console.error('Opening the saved games failed:', error));
        const done = tx => new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = tx.onabort = () => reject(tx.error);
        });
        return {
            /** Records `keys` (all, if not given), as {key: value}. */
            async read(keys) {
                const tx = (await db()).transaction(storeName, 'readonly');
                const store = tx.objectStore(storeName);
                const out = {};
                if (keys) {
                    for (const key of keys) {
                        const request = store.get(key);
                        request.onsuccess = () => { if (request.result !== undefined) out[key] = request.result; };
                    }
                } else {
                    const keyRequest = store.getAllKeys(), valueRequest = store.getAll();
                    valueRequest.onsuccess = () => keyRequest.result.forEach((key, i) => { out[key] = valueRequest.result[i]; });
                }
                await done(tx);
                return out;
            },
            /**
             * Put `records` ({key: value}), after clearing every record first
             * if `clear`. The values are copied as this is called, so they
             * can change straight after, and writes land in the order made.
             */
            write(records, clear) {
                const put = (d, values) => {
                    const tx = d.transaction(storeName, 'readwrite');
                    const store = tx.objectStore(storeName);
                    if (clear) store.clear();
                    for (const key in values) store.put(values[key], key);
                    return done(tx);
                };
                if (handle) return put(handle, records);
                const copy = structuredClone(records);    // (still opening: copy them now)
                return db().then(d => put(d, copy));
            }
        };
    }

    /** A store kept in memory, copied the same way IndexedDB copies (for the tests). */
    function memoryStore(clone = structuredClone) {
        const records = new Map();
        return {
            records,
            read(keys) {
                const out = {};
                for (const [key, value] of records) if (!keys || keys.includes(key)) out[key] = clone(value);
                return Promise.resolve(out);
            },
            write(put, clear) {
                if (clear) records.clear();
                for (const key in put) records.set(key, clone(put[key]));
                return Promise.resolve();
            }
        };
    }

    let store = typeof indexedDB !== 'undefined' ? indexedDbStore() : null;
    let everything = true;     // the next save writes every place (a new run, or a save went wrong)
    let last = null;           // the last save: {key, turn, minute}
    let writing = Promise.resolve();

    // --- Saving ---

    function where() {
        const area = Game.Areas.where();
        if (area === 'dungeon') return 'Dungeon, floor ' + -Game.state.floor;
        return {cottage: 'The cottage', forest: 'In the forest', shore: 'At the shore'}[area] || 'Out in the open';
    }

    function meta() {
        const progress = Game.ECS.getComponent(Game.world.playerEid, 'progress');
        return {version: VERSION, savedAt: Date.now(), day: Game.Clock.day(), time: Game.Clock.text(),
            level: progress ? progress.level : 1, where: where()};
    }

    /** The records for a save: meta, core, and the places `keys`. */
    function records(keys) {
        const {places, grid, ...world} = Game.world;
        const out = {
            meta: meta(),
            core: {state: Game.state, stats: Game.stats, world, ecs: Game.ECS.snapshot()}
        };
        for (const key of keys) if (Game.world.places[key]) out[PLACE + key] = Game.world.places[key];
        return out;
    }

    /**
     * Save the run (only when nothing's under way: not in a battle, asleep,
     * or between places). Returns a promise of when it's written; it's
     * already copied when this returns.
     */
    function write() {
        if (!store || !Game.world.playerEid) return Promise.resolve(false);
        const touched = Game.Places.takeTouched();
        const all = everything;
        const keys = all ? Object.keys(Game.world.places) : [...new Set([...touched, Game.Places.liveKey()])];
        last = {key: Game.Places.liveKey(), turn: Game.state.turnCount, minute: Game.Clock.totalMinutes()};
        let put;
        try {
            put = store.write(records(keys), all);
            everything = false;
        } catch (error) {
            put = Promise.reject(error);
        }
        writing = put.then(() => true, error => {
            console.error('Saving the game failed:', error);
            everything = true;     // write it all next time, so nothing that changed is missed
            return false;
        });
        return writing;
    }

    // --- Loading ---

    /** Give tiles and rooms their classes back (the structured clone drops them). */
    function revive(place) {
        if (Array.isArray(place.grid)) {
            for (const [y, row] of place.grid.entries()) {
                for (let x = 0; x < row.length; x++) {
                    if (row[x] && Object.getPrototypeOf(row[x]) !== Tile.prototype) row[x] = Object.assign(new Tile(), row[x]);
                    if (row[x]?.kind === 'dungeonEntrance' && row[x].caveCell === undefined) {
                        Game.OverworldGen.stampCaveMouth(place.grid, x, y);
                    }
                }
            }
            if (place.section) Game.OverworldGen.restoreOceanKelp(place.grid, place.section);
        }
        Tile.shareGrid(place.grid);
        if (place.seen) place.seen = Game.Vision.revive(place.seen);
        // Only the player's sight is kept: older saves kept every monster's too.
        for (const parts of place.entities || []) {
            if (parts.vision) { delete parts.vision.visible; delete parts.vision.seen; }
        }
        if (Array.isArray(place.rooms)) place.rooms.forEach(room => Object.setPrototypeOf(room, Room.prototype));
        return place;
    }

    /** Make the run in `saved` (the records, as read) the run under way. */
    function apply(saved) {
        const core = saved.core;
        Game.resetRun();
        // Fields the save is without keep their fresh values.
        Object.assign(Game.state, core.state);
        const hadOutings = !!Game.state.outings;
        if (hadOutings) {
            const retired = new Set(['gary', 'erik', 'adam', 'greg']);
            const keep = parts => !retired.has(parts.npc?.id);
            core.ecs.entities = core.ecs.entities.filter(([, parts]) => keep(parts));
            for (const key in saved) {
                if (key.startsWith(PLACE) && saved[key].entities) {
                    saved[key].entities = saved[key].entities.filter(keep);
                }
            }
            delete Game.state.outings;
        }
        const oldCamp = Game.state.bubba;
        if (oldCamp) {
            Game.state.luna = oldCamp;
            delete Game.state.bubba;
            const renameAgent = parts => {
                if (parts.npc?.id !== 'bubba') return;
                parts.npc.id = 'luna';
                Object.assign(parts.descriptor, {name: Game.Luna.NAME, ...Game.Luna.LOOK});
            };
            for (const [, parts] of core.ecs.entities) renameAgent(parts);
            for (const key in saved) {
                if (key.startsWith(PLACE)) (saved[key].entities || []).forEach(renameAgent);
            }
        }
        if (core.state.nextDragonReward === undefined) {
            // Older runs dropped a stringer before the tackle box. The earliest also dropped a sleeping bag.
            const defeats = core.state.dragonsDefeated ?? 0;
            const earned = core.state.dragonRewardsEarned ?? (defeats >= 3 ? defeats - 1 : defeats);
            Game.state.nextDragonReward = ['fishingPole', 'tinderbox', 'tackleBox', 'tackleBox'][earned] ?? null;
            delete Game.state.dragonRewardsEarned;
            delete Game.state.dragonsDefeated;
        }
        Object.assign(Game.stats, core.stats);
        Object.assign(Game.world, core.world);
        for (const key in saved) {
            if (key.startsWith(PLACE)) Game.world.places[key.slice(PLACE.length)] = revive(saved[key]);
        }
        for (const [eid, parts] of core.ecs.entities) {
            if (!parts.vision) continue;
            if (eid === Game.world.playerEid) {
                parts.vision.visible = Game.Vision.revive(parts.vision.visible);
                parts.vision.seen = Game.Vision.revive(parts.vision.seen);
            } else {
                delete parts.vision.visible;
                delete parts.vision.seen;
            }
        }
        Game.ECS.restore(core.ecs);
        Game.Creative.restorePlayer();
        // The live place's things are the entities just put back, so its grid is all to show.
        Game.world.grid = Game.world.places[Game.Places.liveKey()].grid;
        if (Game.Areas.where() === 'cottage') Game.Cottage.placeTrainer();
        Game.Fishing.stowLegacyCatches();
        if (Game.Areas.where() === 'shore' && !Game.Angler.state().met) Game.Angler.arrive();
        Game.Vision.update(Game.world.playerEid);
        Game.Places.takeTouched();
        everything = !!oldCamp || hadOutings;
        last = {key: Game.Places.liveKey(), turn: Game.state.turnCount, minute: Game.Clock.totalMinutes()};
    }

    // A death ends the run: there's nothing to go back to.
    Game.Events.on('player.death', () => api.erase());

    const api = {
        VERSION,
        indexedDbStore,
        memoryStore,

        /** Where saves go: {read, write} (see indexedDbStore), or null for nowhere. Returns the old one. */
        useStore(next) {
            const old = store;
            store = next;
            everything = true;
            last = null;
            return old;
        },

        /** Whether saves have somewhere to go. */
        available() {
            return !!store;
        },

        /** A new run is under way: its first save replaces the old run whole. */
        begin() {
            everything = true;
            last = null;
        },

        write,
        apply,

        /**
         * Save if it's been a while: the player is somewhere else since the
         * last save, or 20 turns or an hour of game time on. Call at quiet
         * moments only (see write).
         */
        autosave() {
            if (!store || !Game.world.playerEid) return null;
            if (last && last.key === Game.Places.liveKey() && Game.state.turnCount - last.turn < 20
                && Game.Clock.totalMinutes() - last.minute < 60) return null;
            return write();
        },

        /** The saved game's meta record, if there's one this game can load; else null. */
        async peek() {
            if (!store) return null;
            await writing;
            try {
                const {meta: saved} = await store.read(['meta']);
                return saved && saved.version === VERSION ? saved : null;
            } catch (error) {
                console.error('Reading the saved game failed:', error);
                return null;
            }
        },

        /** Load the saved game into the run. Resolves to whether there was one to load. */
        async load() {
            if (!store) return false;
            await writing;
            const saved = await store.read();
            if (!saved.meta || saved.meta.version !== VERSION || !saved.core) return false;
            apply(saved);
            return true;
        },

        /** Forget the saved game. */
        erase() {
            last = null;
            everything = true;
            if (!store) return Promise.resolve();
            writing = store.write({}, true).catch(error => console.error('Erasing the saved game failed:', error));
            return writing;
        }
    };
    return api;
})();
