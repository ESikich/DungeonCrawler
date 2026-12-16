// The saved game (Game.Save): a run saved and loaded comes back as it was,
// later saves write only the places that changed, a new run replaces the
// old one, and a death erases it. Saves go to a store in memory that copies
// as IndexedDB does (the structured clone).
const {run, assert} = require('./harness');

// In the game: what a run is, as text to compare (Sets as their contents),
// and which objects in it are one object reached two ways.
run(`
    globalThis.saveProbe = {
        roots() {
            return {state: Game.state, stats: Game.stats, world: Game.world, ecs: Game.ECS.snapshot()};
        },
        text() {
            return JSON.stringify(this.roots(), (key, value) =>
                value instanceof Game.Vision.Mask ? {mask: [value.cols, value.rows, ...value.bits]} :
                value && typeof value === 'object' && typeof value.has === 'function' && typeof value.add === 'function' ? {set: [...value]} : value);
        },
        shared() {
            const first = new Map(), pairs = [];
            const walk = (value, path) => {
                if (!value || typeof value !== 'object') return;
                if (first.has(value)) { pairs.push(path + ' = ' + first.get(value)); return; }
                first.set(value, path);
                if (typeof value.has === 'function') return;
                for (const key of Object.keys(value)) walk(value[key], path + '.' + key);
            };
            walk(this.roots(), 'run');
            return pairs;
        },
        // The store's records, copied as reading them from IndexedDB would.
        records(store) {
            const out = {};
            for (const [key, value] of store.records) out[key] = structuredClone(value);
            return out;
        }
    };
`);

function testSaveAndLoad() {
    const result = run(`
        (function() {
            const out = {};
            const store = Game.Save.memoryStore();
            const before = Game.Save.useStore(store);
            Game.Controller.initGame();

            // Play a little: about the overworld, into a dungeon, gold and a step or two.
            const eid = Game.world.playerEid;
            Game.ECS.getComponent(eid, 'progress').level = 3;
            Game.state.trainedByMara = true;
            Game.Combat.learnTalent('bash');
            for (const x of [1, 2]) { Game.Places.save(); Game.Places.showOverworld({x, y: 0}); }
            Game.Places.save(); Game.Places.showOverworld({x: 0, y: 0});
            for (let i = 0; i < 5; i++) Game.Turn.process();
            Game.Dungeons.enter();     // (no turns down here: a monster could start a battle)
            Game.state.playerGold = 42;
            Game.stats.enemiesKilled = 3;
            Game.world.grid[1][1] = Game.Tile.specialFloor([1, 2, 3]);

            out.screensAtSave = Game.Screens.list().join();
            out.wrote = Game.Controller.saveNow() !== null;
            if (!out.wrote) return out;
            const text = saveProbe.text(), shared = saveProbe.shared();
            const liveKey = Game.Places.liveKey(), entities = Game.ECS.getEntityCount();
            out.placeRecords = [...store.records.keys()].filter(k => k.startsWith('place:')).length;
            out.places = Object.keys(Game.world.places).length;

            // A new game, then load the saved one over it.
            Game.Controller.initGame();
            const saved = saveProbe.records(store);
            const oldRun = saveProbe.records(store);
            delete oldRun.core.state.talents;
            delete oldRun.core.state.trainedByMara;
            Game.Save.apply(oldRun);
            out.legacyPoints = Game.Combat.talentPoints();
            // Earlier local builds saved fishing guides both on the live map and at visited shores.
            saved.core.state.outings = {active: 'float'};
            saved.core.ecs.entities.push([saved.core.ecs.nextEntityId, {npc: {id: 'gary'}}]);
            const visited = Object.keys(saved).map(key => saved[key]).find(place => Array.isArray(place.entities));
            visited.entities.push({npc: {id: 'erik'}});
            Game.Save.apply(saved);
            out.retiredGuidesCleared = saveProbe.text() === text;
            Game.Save.apply(saveProbe.records(store));
            out.same = saveProbe.text() === text;
            if (!out.same) {
                const now = saveProbe.text();
                let i = 0; while (now[i] === text[i]) i++;
                out.differs = [text.slice(Math.max(0, i - 80), i + 80), now.slice(Math.max(0, i - 80), i + 80)];
            }
            const sharedNow = new Set(saveProbe.shared());
            out.lostShares = shared.filter(pair => !sharedNow.has(pair));
            out.liveKey = Game.Places.liveKey() === liveKey;
            out.entities = Game.ECS.getEntityCount() === entities;
            out.gridIsPlaces = Game.world.grid === Game.Places.live().grid;
            out.seenIsPlaces = Game.ECS.getComponent(Game.world.playerEid, 'vision').seen === Game.Places.live().seen;
            out.tilesAreTiles = Object.values(Game.world.places).every(place => !place.grid ||
                place.grid.every(row => row.every(tile => tile instanceof Game.Tile)));
            out.roomsAreRooms = Object.values(Game.world.places).every(place => !place.rooms ||
                place.rooms.every(room => typeof room.centerX === 'function'));
            out.playsOn = (() => { try { Game.Dungeons.exit({x: 1, y: 0}); Game.Turn.process(); return true; } catch (e) { return e.message; } })();
            Game.Screens.reset('game');   // (whatever a turn might have opened)

            // Later saves write the places touched since, not the rest.
            const writes = [];
            const write = store.write;
            store.write = (records, clear) => { writes.push({keys: Object.keys(records), clear}); return write.call(store, records, clear); };
            Game.Places.save(); Game.Places.showOverworld({x: 1, y: 0});
            Game.world.grid[2][2] = Game.Tile.specialFloor([4, 5, 6]);
            Game.Controller.saveNow();
            out.incremental = writes.at(-1);
            Game.Controller.initGame();
            Game.Save.apply(saveProbe.records(store));
            out.keptLater = Game.world.grid[2][2].color.join() === '4,5,6' && Game.world.overworldSection.x === 1;
            out.keptEarlier = Game.Places.get('ow:1,0') && Game.world.places[liveKey].grid[1][1].color.join() === '1,2,3';

            // Autosave: once the player's somewhere new, not every frame.
            Game.Places.save(); Game.Places.showOverworld({x: 2, y: 0});
            writes.length = 0;
            Game.Controller.update();
            Game.Controller.update();
            out.autosaves = writes.length;

            // Not mid-battle or under a sleep.
            Game.Places.save(); Game.Places.showOverworld({x: 1, y: 0});
            Game.Clock.startSleep(Date.now(), 'night', 60);
            Game.Controller.update();
            out.savedAsleep = writes.length > 1;
            Game.state.sleep = null;

            // A new run's first save clears the old run away.
            Game.Controller.initGame();
            Game.Controller.saveNow();
            out.newRunClears = writes.at(-1).clear &&
                [...store.records.keys()].filter(k => k.startsWith('place:')).length === Object.keys(Game.world.places).length;

            // A death erases it.
            Game.Events.emit('player.death', {});
            out.erasedOnDeath = store.records.size === 0;

            Game.Save.useStore(before);
            Game.Controller.initGame();
            return out;
        })()
    `);
    const show = JSON.stringify(result);
    assert(result.wrote, 'the game should save with only ' + result.screensAtSave + ' open');
    assert(result.wrote && result.placeRecords === result.places, 'the first save should write every place: ' + show);
    assert(result.same, 'a loaded run should be the run saved: ' + JSON.stringify(result.differs));
    assert(result.retiredGuidesCleared, 'loading an outing save should remove the retired guides and preserve the rest of the run');
    assert(result.legacyPoints === 0, 'older runs meet the cottage trainer to unlock spending');
    // Objects shared between records (a place's section, also the cottage's) come apart; none within one.
    const lost = result.lostShares.filter(pair => !/\.section = /.test(pair));
    assert(lost.length === 0, 'loading should keep objects that were one object as one: ' + lost.join('; '));
    assert(result.liveKey && result.entities && result.gridIsPlaces && result.seenIsPlaces,
        'a loaded run should be in the same place, its grid and sight the place\'s own: ' + show);
    assert(result.tilesAreTiles && result.roomsAreRooms, 'loaded tiles and rooms should be Tiles and Rooms again: ' + show);
    assert(result.playsOn === true, 'a loaded run should play on: ' + result.playsOn);
    assert(result.incremental && !result.incremental.clear && result.incremental.keys.filter(k => k.startsWith('place:')).length <= 3,
        'a later save should write only the places touched since: ' + show);
    assert(result.keptLater && result.keptEarlier, 'a later save should keep what changed, and what was saved before: ' + show);
    assert(result.autosaves === 1, 'autosave should save once on reaching a new place: ' + show);
    assert(!result.savedAsleep, 'autosave should wait while asleep: ' + show);
    assert(result.newRunClears, 'a new run\'s first save should replace the old run whole: ' + show);
    assert(result.erasedOnDeath, 'a death should erase the saved game: ' + show);
}

// Through the store's promises, as the start screen does: peek, then load.
async function testSavedGameLoadsAsync() {
    run(`
        globalThis.saveAsync = {store: Game.Save.memoryStore()};
        saveAsync.before = Game.Save.useStore(saveAsync.store);
        Game.Controller.initGame();
        Game.state.playerGold = 17;
        Game.Controller.saveNow();
        Game.Controller.initGame();
    `);
    const meta = await run('Game.Save.peek()');
    const loaded = await run('Game.Controller.continueGame()');
    const after = run(`({gold: Game.state.playerGold, screens: Game.Screens.list().join()})`);
    run(`saveAsync.store.records.get('meta').version = -1`);
    const stale = await run('Game.Save.peek()');
    const staleLoaded = await run('Game.Controller.continueGame()');
    run(`Game.Save.useStore(saveAsync.before); Game.Controller.initGame();`);

    assert(meta && meta.version === run('Game.Save.VERSION') && meta.level === 1 && typeof meta.where === 'string',
        'peek should give the saved game\'s meta: ' + JSON.stringify(meta));
    assert(loaded && after.gold === 17 && after.screens === 'game', 'continueGame should load the save and go to the game: ' + JSON.stringify(after));
    assert(stale === null && staleLoaded === false, 'a save from another version should be offered and loaded as none');
}

module.exports = {testSaveAndLoad, testSavedGameLoadsAsync};
