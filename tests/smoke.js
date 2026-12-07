const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {browserScripts, smokeScripts} = require('../scripts/manifest');

const rootDir = path.resolve(__dirname, '..');

const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    navigator: {userAgent: 'node-smoke-test'},
    window: {},
    document: {
        addEventListener() {},
        getElementById() { return null; },
        createElement() { return {}; }
    },
    alert(message) {
        throw new Error(message);
    },
    requestAnimationFrame() {
        return 0;
    },
    cancelAnimationFrame() {}
});

function run(code) {
    return vm.runInContext(code, context);
}

function loadScript(file) {
    const source = fs.readFileSync(path.join(rootDir, file), 'utf8');
    vm.runInContext(source, context, {filename: file});
}

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

for (const script of smokeScripts) {
    loadScript(script);
}

run(`
    globalThis.fakeRenderer = {
        init() { return true; },
        render() {}
    };
    globalThis.fakeInput = {
        setup() {}
    };
`);

function testEventBusResetScopes() {
    const result = run(`
        let appCount = 0;
        let sessionCount = 0;
        Game.Events.on('smoke.scope', function() { appCount++; });
        Game.Events.on('smoke.scope', function() { sessionCount++; }, {scope: 'session'});
        Game.Events.emit('smoke.scope');
        Game.resetAll();
        Game.Events.emit('smoke.scope');
        ({appCount, sessionCount});
    `);

    assert(result.appCount === 2, 'app event listeners should survive resetAll()');
    assert(result.sessionCount === 1, 'session event listeners should be cleared by resetAll()');
}

function testStateResetsToFresh() {
    const result = run(`
        Game.Controller.init({canvasId: 'gameCanvas', renderer: fakeRenderer, inputHandler: fakeInput});
        Game.Controller.initGame();
        const held = Game.state;
        Object.assign(Game.state, {playerGold: 99, goldMultiplier: 3, turnCount: 4, day: 5,
            fishLog: {walleye: {caught: 1}}, stringer: {fish: [1], row: 0}, smokeStray: true});
        Game.state.tackle.bait.worm = 0;
        Game.Controller.initGame();
        Game.Screens.open('inventory');
        Game.Controller.initGame();
        const afterInit = JSON.parse(JSON.stringify(Game.state));
        const screensAfterInit = Game.Screens.list().join(',');
        Game.state.playerGold = 7;
        Game.resetAll();
        const fresh = JSON.parse(JSON.stringify(Game.freshState()));
        const screensAfterReset = Game.Screens.list().join(',');
        Game.Controller.initGame();
        ({afterInit, afterReset: JSON.parse(JSON.stringify(Game.state)), fresh, sameObject: held === Game.state,
          screensAfterInit, screensAfterReset});
    `);

    assert(JSON.stringify(result.afterInit) === JSON.stringify(result.fresh), 'initGame() should leave the state exactly as freshState()');
    assert(JSON.stringify(result.afterReset) === JSON.stringify(result.fresh), 'resetAll() should leave the state exactly as freshState()');
    assert(result.screensAfterInit === 'game', 'initGame() should leave only the game screen open (got ' + result.screensAfterInit + ')');
    assert(result.screensAfterReset === 'start', 'resetAll() should go back to the start screen (got ' + result.screensAfterReset + ')');
    assert(result.fresh.tackle && result.fresh.tackle.bait.worm > 0, 'a fresh state should carry the starter tackle box');
    assert(result.sameObject, 'resets should keep the same Game.state object');
}

function testSkyUpdatesWithoutRenderer() {
    const result = run(`
        Game.Controller.init({canvasId: 'gameCanvas', renderer: fakeRenderer, inputHandler: fakeInput});
        Game.Controller.initGame();
        Game.Weather.shown.lastSeconds = null;
        Game.Wind.travel = null;
        Game.Controller.update();
        const out = {ticked: Game.Weather.shown.lastSeconds !== null, driven: Game.Wind.travel !== null,
          drift: Number.isFinite(Game.Clouds.driftX) && Number.isFinite(Game.Clouds.driftY)};
        Game.Wind.undrive();   // later tests expect the steady, undriven wind
        out;
    `);

    assert(result.ticked, 'Controller.update() should ease the shown sky (Game.Weather.tick), not the renderer');
    assert(result.driven, 'Controller.update() should drive the wind');
    assert(result.drift, 'Controller.update() should keep the cloud drift finite');
}

function testScreenStack() {
    const result = run(`(function() {
            Game.Controller.init({canvasId: 'gameCanvas', renderer: fakeRenderer, inputHandler: fakeInput});
            Game.Controller.initGame();
            const S = Game.Screens;
            const key = (k) => S.input(k, {key: k, code: k === ' ' ? 'Space' : k, preventDefault() {}});
            const out = {base: S.list().join(',')};

            // Keys go to the top screen: the game opens menus, each closes back to it.
            key('i'); out.inventory = S.name();
            key('Escape'); out.closedInventory = S.name();
            key('Escape'); out.paused = S.name();
            key('w'); out.pauseIgnoresMoves = S.name();
            key('Escape'); out.resumed = S.name();
            key('l'); out.log = S.name(); key('l');
            out.baseStays = S.close() === false && S.is('game');

            // The clock runs with the game on top, and stops under a menu.
            Game.state.timeMinutes = 12 * 60;
            Game.Weather.force = 0;
            const t0 = Game.Clock.totalMinutes();
            for (let i = 0; i < 8; i++) S.update(0.25, Date.now());   // a game minute a second, outdoors by day
            out.gameTicks = Game.Clock.totalMinutes() > t0;
            S.open('inventory');
            const t1 = Game.Clock.totalMinutes();
            for (let i = 0; i < 8; i++) S.update(0.25, Date.now());
            out.menuHolds = Game.Clock.totalMinutes() === t1;
            S.reset('game');
            Game.Weather.force = null;

            // Drawing: the base scene, then the top screen; one that shows what's below adds the screen under it.
            const drawn = [];
            const def = (name, extra) => S.define(name, Object.assign({render() { drawn.push(name); }}, extra));
            def('tBase', {opaque: true}); def('tPanel'); def('tPanel2'); def('tOver', {showsBelow: true});
            S.reset('tBase'); S.open('tPanel'); S.open('tPanel2'); S.open('tOver');
            S.render(null);
            out.drawn = drawn.join(',');
            // Back is the screen underneath; show() replaces a screen of the same name on top.
            S.close();
            out.back = S.name();
            S.show('tPanel2'); S.show('tPanel2');
            out.shown = S.list().join(',');
            // A refused screen doesn't open.
            def('tNo', {create() { return false; }});
            out.refused = S.open('tNo') === null && S.is('tPanel2');

            // Sleep: input is held, and the screen closes itself when the sleep ends.
            Game.Controller.initGame();
            Game.Clock.startSleep(Date.now() - 60000, 'night');
            S.open('sleep');
            key('i'); out.sleepHoldsKeys = S.name();
            S.update(0.1, Date.now());
            out.wokeBack = S.name();

            // Dying opens game over on top of whatever was open.
            Game.Controller.initGame();
            S.open('inventory');
            const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
            const foe = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), 0, 0);
            hp.hp = 1;
            const st = Game.ECS.getComponent(foe, 'stats'); if (st) { st.accuracy = 999; st.strength = 999; }
            for (let i = 0; i < 20 && hp.hp > 0; i++) Game.Systems.Combat.handleAttack(foe, Game.world.playerEid);
            out.died = hp.hp <= 0;
            out.gameOver = S.list().join(',');
            out.gameOverHeld = (key('i'), S.name());
            Game.Controller.initGame();
            return out;
        })();
    `);

    assert(result.base === 'game', 'a new game should start with only the game screen');
    assert(result.inventory === 'inventory' && result.closedInventory === 'game', 'I should open the inventory and Esc close it');
    assert(result.paused === 'pause' && result.pauseIgnoresMoves === 'pause' && result.resumed === 'game', 'Esc should pause and resume: ' + JSON.stringify(result));
    assert(result.log === 'log', 'L should open the catch log');
    assert(result.baseStays, 'closing should never remove the base scene');
    assert(result.gameTicks && result.menuHolds, 'the clock should run in the game and stop under a menu: ' + JSON.stringify(result));
    assert(result.drawn === 'tBase,tPanel2,tOver', 'drawing should be the base, the top panel, then what shows over it (got ' + result.drawn + ')');
    assert(result.back === 'tPanel2' && result.shown === 'tBase,tPanel,tPanel2' && result.refused, 'back, show() and refusals: ' + JSON.stringify(result));
    assert(result.sleepHoldsKeys === 'sleep' && result.wokeBack === 'game', 'sleep should hold keys and close itself when over: ' + JSON.stringify(result));
    assert(!result.died || (result.gameOver === 'game,inventory,gameOver' && result.gameOverHeld === 'gameOver'), 'dying should open game over on top: ' + JSON.stringify(result));
}

function testModulesKeepTheirNames() {
    // items.js, camp.js and monsters.js keep their helpers to themselves:
    // other files go through Game.Items, Game.Camp and Game.Monsters.
    const names = ['ItemEffects', 'ItemHelpers', 'ItemRegistry', 'registerItem', 'itemDataFor',
        'createItem', 'createItemFromData', 'spawnItemsAvoiding', 'dropLoot', 'pickupItemsAt',
        'useInventoryItem', 'dropInventoryItem', 'campSiteAt', 'campHint', 'wakeUp',
        'MonsterBehaviors', 'MonsterRegistry', 'MonsterHelpers', 'registerMonster',
        'monsterDataFor', 'createMonsterFromData', 'spawnMonstersModular', 'processMonsterAI'];
    const leaked = run(`${JSON.stringify(names)}.filter(name => typeof globalThis[name] !== 'undefined' || (() => { try { return eval(name) !== undefined; } catch (e) { return false; } })())`);
    assert(leaked.length === 0, 'module helpers should not be globals: ' + leaked.join(', '));
}

function testIndexScriptOrderMatchesManifest() {
    const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const scriptSources = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map(match => match[1]);

    assert(
        JSON.stringify(scriptSources) === JSON.stringify(browserScripts),
        'index.html script order should match scripts/manifest.js browserScripts'
    );
}

function initializeSession() {
    run(`
        Game.Controller.init({
            canvasId: 'smokeCanvas',
            renderer: fakeRenderer,
            inputHandler: fakeInput
        });
        Game.Controller.initGame();
    `);
}

function testGeneratedDungeon() {
    const result = run(`
        const playerPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const playerHealth = Game.ECS.getComponent(Game.world.playerEid, 'health');
        ({
            rooms: Game.world.rooms.length,
            gridRows: Game.world.grid.length,
            gridCols: Game.world.grid[0] ? Game.world.grid[0].length : 0,
            playerEid: Game.world.playerEid,
            playerWalkable: playerPos ? Game.world.grid[playerPos.y][playerPos.x].walkable : false,
            playerHp: playerHealth ? playerHealth.hp : 0,
            area: Game.state.area,
            entranceX: Game.world.dungeonEntrancePos.x,
            entranceY: Game.world.dungeonEntrancePos.y
        });
    `);

    assert(result.rooms > 0, 'overworld generation should create at least one region');
    assert(result.gridRows === 17, 'dungeon grid should have expected row count');
    assert(result.gridCols === 25, 'dungeon grid should have expected column count');
    assert(Number.isInteger(result.playerEid), 'player entity should be created');
    assert(result.playerWalkable, 'player should spawn on a walkable tile');
    assert(result.playerHp === 100, 'player should start with expected HP');
    assert(result.area === 'overworld', 'new game should start in the overworld');
    assert(Number.isInteger(result.entranceX) && Number.isInteger(result.entranceY), 'dungeon entrance should be placed');
}

function testOverworldSeedChangesBetweenGames() {
    const result = run(`
        const firstSeed = Game.world.overworldSeed;
        Game.Controller.initGame();
        const secondSeed = Game.world.overworldSeed;
        ({firstSeed, secondSeed});
    `);

    assert(Number.isInteger(result.firstSeed), 'overworld seed should be an integer');
    assert(Number.isInteger(result.secondSeed), 'new overworld seed should be an integer');
    assert(result.firstSeed !== result.secondSeed, 'overworld seed should change between new games');
}

function testStartIsNeverStranded() {
    const result = run(`
        (function() {
            let stranded = 0;
            let tooSmall = 0;
            const games = 40;
            for (let i = 0; i < games; i++) {
                Game.Controller.initGame();
                const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
                const reach = Game.OverworldGen.startAreaReach(Game.world.grid, p.x, p.y);
                if (!reach.touchesEdge) stranded++;
                if (reach.size < Game.OverworldGen.MIN_START_LAND_TILES) tooSmall++;
            }

            // A sealed-off start (like an island in a lake) must be caught.
            Game.Controller.initGame();
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
                for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                    const onStrip = x === p.x && y >= 4 && y <= p.y;
                    if (!onStrip) Game.world.grid[y][x] = Tile.water();
                }
            }
            const islandDetected = !Game.OverworldGen.startAreaIsPlayable(Game.world.grid, p);
            Game.OverworldGen.carveStartEscapePath(Game.world.grid, p);
            const escapeWorks = Game.OverworldGen.startAreaReach(Game.world.grid, p.x, p.y).touchesEdge;
            Game.Controller.initGame();

            return {stranded, tooSmall, games, islandDetected, escapeWorks};
        })();
    `);

    assert(result.stranded === 0, `${result.stranded}/${result.games} new games started cut off from the section edges`);
    assert(result.tooSmall === 0, `${result.tooSmall}/${result.games} new games started on too little land`);
    assert(result.islandDetected, 'a start surrounded by water should be rejected');
    assert(result.escapeWorks, 'the fallback escape path should reach a section edge');
}

function testStairsReachable() {
    const reachable = run(`
        (function() {
            const playerPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const target = Game.world.dungeonEntrancePos;
            const seen = new Set();
            const queue = [{x: playerPos.x, y: playerPos.y}];
            let head = 0;

            while (head < queue.length) {
                const current = queue[head++];
                const key = current.x + ',' + current.y;
                if (seen.has(key)) continue;
                seen.add(key);

                if (current.x === target.x && current.y === target.y) {
                    return true;
                }

                for (const dir of [[1,0], [-1,0], [0,1], [0,-1]]) {
                    const nx = current.x + dir[0];
                    const ny = current.y + dir[1];
                    if (inBounds(nx, ny) && Game.world.grid[ny][nx].walkable) {
                        queue.push({x: nx, y: ny});
                    }
                }
            }
            return false;
        })();
    `);

    assert(reachable, 'dungeon entrance should be reachable from the player spawn');
}

function testTurnProcessing() {
    const result = run(`
        const before = Game.state.turnCount;
        Game.Systems.TurnProcessor.process();
        ({
            before,
            after: Game.state.turnCount,
            playerExists: !!Game.ECS.getComponent(Game.world.playerEid, 'position')
        });
    `);

    assert(result.after >= result.before, 'turn processing should not move turn count backward');
    assert(result.playerExists, 'player should still exist after processing a turn');
}

function testOverworldMapToggle() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') {
                Game.Areas.exitDungeon();
            }

            const map = Game.Screens.open('map');
            const openedInOverworld = Game.Screens.is('map');
            const savedCurrentSection = !!Game.world.overworldSections[Game.OverworldGen.overworldSectionKey(Game.world.overworldSection)];
            // Stand-in screens to pan across (put back below, so later tests
            // don't walk into copies of this one).
            const realSections = {};
            for (let sx = 1; sx <= 7; sx++) {
                realSections[sx + ',0'] = Game.world.overworldSections[sx + ',0'];
                Game.world.overworldSections[sx + ',0'] = Game.Areas.cloneGrid(Game.world.grid);
            }
            map.pan(1, 0);
            const pannedEast = map.view.x === 1 && map.view.y === 0;
            const startedSmoothPan = !!map.transition &&
                map.transition.from.x === 0 &&
                map.transition.to.x === 1;
            map.pan(10, 0);
            const clampedEast = map.view.x === 2;
            map.pan(-10, 0);
            const clampedWest = map.view.x === 0;

            map.input('Escape', {key: 'Escape', preventDefault() {}});
            const closed = Game.Screens.is('game');
            for (const key of Object.keys(realSections)) {
                if (realSections[key]) Game.world.overworldSections[key] = realSections[key];
                else delete Game.world.overworldSections[key];
            }

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Areas.enterDungeon();
            const refused = Game.Screens.open('map') === null;
            const blockedInDungeon = refused && Game.Screens.is('game');
            Game.Areas.exitDungeon();

            return {openedInOverworld, savedCurrentSection, pannedEast, startedSmoothPan, clampedEast, clampedWest, closed, blockedInDungeon};
        })();
    `);

    assert(result.openedInOverworld, 'map should open while in the overworld');
    assert(result.savedCurrentSection, 'opening map should save the current visited chunk');
    assert(result.pannedEast, 'map pan should move the viewport across visited chunks');
    assert(result.startedSmoothPan, 'map pan should start a smooth viewport transition');
    assert(result.clampedEast, 'map pan should clamp to the east edge of visited chunks');
    assert(result.clampedWest, 'map pan should clamp to the west edge of visited chunks');
    assert(result.closed, 'map should close back to game mode');
    assert(result.blockedInDungeon, 'map should not open inside a dungeon');
}

function testDungeonEntryAndExit() {
    const result = run(`
        (function() {
            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Areas.enterDungeon();
            const dungeonPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const entryTile = Game.world.grid[dungeonPos.y][dungeonPos.x];
            const inDungeon = Game.state.area === 'dungeon' && Game.state.floor === -1;
            const hasUpStairs = entryTile && entryTile.glyph === '<';
            const hasDownStairs = Number.isInteger(Game.world.stairsPos.x) && Number.isInteger(Game.world.stairsPos.y);

            Game.Areas.exitDungeon({x: 1, y: 0});
            const overworldPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const returnTile = Game.world.grid[overworldPos.y][overworldPos.x];
            const entrance = Game.world.dungeonEntrancePos;

            return {
                inDungeon,
                hasUpStairs,
                hasDownStairs,
                area: Game.state.area,
                floor: Game.state.floor,
                returnedWalkable: returnTile && returnTile.walkable,
                returnedOppositeExitSide: overworldPos.x === entrance.x + 1 &&
                    overworldPos.y === entrance.y
            };
        })();
    `);

    assert(result.inDungeon, 'enterDungeon should move the player to dungeon floor -1');
    assert(result.hasUpStairs, 'dungeon entry tile should become an up stair');
    assert(result.hasDownStairs, 'dungeon should still place down stairs');
    assert(result.area === 'overworld' && result.floor === 0, 'exitDungeon should return to the overworld');
    assert(result.returnedWalkable, 'player should return to a walkable overworld tile');
    assert(result.returnedOppositeExitSide, 'player should return on the side matching their stair approach direction');
}

function testDungeonBacktrackingAndPersistence() {
    const result = run(`
        (function() {
            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Areas.enterDungeon();

            let marker = null;
            for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1 && !marker; y++) {
                for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                    const tile = Game.world.grid[y][x];
                    if (tile.walkable && tile.glyph !== '<' && tile.glyph !== '>') {
                        marker = {x, y};
                        Game.world.grid[y][x] = Tile.specialFloor([1, 2, 3]);
                        break;
                    }
                }
            }

            Game.Areas.nextLevel();
            const reachedLowerFloor = Game.state.area === 'dungeon' && Game.state.floor === -2;

            Game.Areas.previousLevel();
            const returnedToFirstFloor = Game.state.area === 'dungeon' && Game.state.floor === -1;
            const markerTile = marker ? Game.world.grid[marker.y][marker.x] : null;
            const markerPersisted = markerTile && markerTile.color[0] === 1 &&
                markerTile.color[1] === 2 && markerTile.color[2] === 3;

            Game.Areas.previousLevel();

            return {
                reachedLowerFloor,
                returnedToFirstFloor,
                markerPersisted,
                finalArea: Game.state.area,
                finalFloor: Game.state.floor
            };
        })();
    `);

    assert(result.reachedLowerFloor, 'nextLevel should descend to floor -2');
    assert(result.returnedToFirstFloor, 'previousLevel from floor -2 should return to floor -1');
    assert(result.markerPersisted, 'returning to a dungeon floor should restore the existing layout');
    assert(result.finalArea === 'overworld' && result.finalFloor === 0, 'previousLevel from floor -1 should exit to the overworld');
}

function testDungeonMaxDepthMatchesEntryLevel() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') {
                Game.Areas.exitDungeon();
            }

            let section = null;
            for (let sy = -5; sy <= 5 && !section; sy++) {
                for (let sx = -5; sx <= 5; sx++) {
                    const id = sx + ',' + sy;
                    if ((sx !== 0 || sy !== 0) && Game.OverworldGen.sectionHasDungeon({x: sx, y: sy}) && !Game.world.dungeons[id]) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Areas.loadOverworldSection(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Areas.enterDungeon();
            const hasDownStairs = Number.isInteger(Game.world.stairsPos.x) && Number.isInteger(Game.world.stairsPos.y);
            Game.Areas.nextLevel();

            const stoppedAtFirstFloor = Game.state.area === 'dungeon' && Game.state.floor === -1;
            const activeDungeon = Game.Areas.getActiveDungeon();
            const maxDepth = activeDungeon ? activeDungeon.maxDepth : null;

            Game.Areas.exitDungeon();
            return {foundSection: true, stoppedAtFirstFloor, maxDepth, hasDownStairs};
        })();
    `);

    assert(result.foundSection, 'the sampled overworld should include a fresh dungeon chunk');
    assert(result.stoppedAtFirstFloor, 'dungeons should stop descending past the entry level max depth');
    assert(result.maxDepth === 1, 'dungeon max depth should be set from the player level on entry');
    assert(result.hasDownStairs === false, 'level 1 dungeon entries should not generate down stairs');
}

function testDungeonStairsRespectMaxDepth() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') {
                Game.Areas.exitDungeon();
            }

            let section = null;
            for (let sy = -6; sy <= 6 && !section; sy++) {
                for (let sx = -6; sx <= 6; sx++) {
                    const id = sx + ',' + sy;
                    if ((sx !== 0 || sy !== 0) && Game.OverworldGen.sectionHasDungeon({x: sx, y: sy}) && !Game.world.dungeons[id]) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Areas.loadOverworldSection(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Areas.enterDungeon();

            const stairs = {x: p.x + 1, y: p.y};
            Game.world.grid[stairs.y][stairs.x] = Tile.stairs();
            const beforeFloor = Game.state.floor;
            p.x = Math.max(0, stairs.x - 1);
            p.y = stairs.y;
            if (!Game.world.grid[p.y][p.x].walkable) {
                Game.world.grid[p.y][p.x] = Tile.floor();
            }

            Game.Systems.Movement.handleMove(Game.world.playerEid, stairs.x, stairs.y);
            const afterFloor = Game.state.floor;
            const stillActiveDungeon = Game.state.area === 'dungeon' &&
                Game.world.activeDungeonId === section.x + ',' + section.y;

            Game.Areas.exitDungeon();
            return {foundSection: true, beforeFloor, afterFloor, stillActiveDungeon};
        })();
    `);

    assert(result.foundSection, 'the sampled overworld should include a fresh dungeon chunk for stair testing');
    assert(result.beforeFloor === -1, 'test should start on dungeon floor -1');
    assert(result.afterFloor === -1, 'walking onto down stairs at max depth should not descend');
    assert(result.stillActiveDungeon, 'down stairs should not re-enter the dungeon as an overworld entrance');
}

function testOldDungeonDepthDoesNotIncreaseAfterLevelUp() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') {
                Game.Areas.exitDungeon();
            }

            let section = null;
            for (let sy = -7; sy <= 7 && !section; sy++) {
                for (let sx = -7; sx <= 7; sx++) {
                    const id = sx + ',' + sy;
                    if ((sx !== 0 || sy !== 0) && Game.OverworldGen.sectionHasDungeon({x: sx, y: sy}) && !Game.world.dungeons[id]) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Areas.loadOverworldSection(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Areas.enterDungeon();
            const firstEntryMaxDepth = Game.Areas.getActiveDungeon().maxDepth;
            Game.Areas.exitDungeon();

            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;
            prog.level = 2;
            Game.Areas.enterDungeon();
            const secondEntryMaxDepth = Game.Areas.getActiveDungeon().maxDepth;
            const hasDownStairs = Number.isInteger(Game.world.stairsPos.x) && Number.isInteger(Game.world.stairsPos.y);
            Game.Areas.nextLevel();
            const stayedOnFirstFloor = Game.state.area === 'dungeon' && Game.state.floor === -1;

            Game.Areas.exitDungeon();
            return {foundSection: true, firstEntryMaxDepth, secondEntryMaxDepth, hasDownStairs, stayedOnFirstFloor};
        })();
    `);

    assert(result.foundSection, 'the sampled overworld should include a fresh dungeon chunk for re-entry testing');
    assert(result.firstEntryMaxDepth === 1, 'first entry should lock the dungeon to player level 1');
    assert(result.secondEntryMaxDepth === 1, 're-entering an old dungeon should not increase its max depth');
    assert(result.hasDownStairs === false, 'old level-1 dungeons should not gain down stairs after level up');
    assert(result.stayedOnFirstFloor, 'old level-1 dungeons should still block descent after level up');
}

function testAdditionalDungeonEntrancePersistence() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') {
                Game.Areas.exitDungeon();
            }

            let section = null;
            for (let sy = -4; sy <= 4 && !section; sy++) {
                for (let sx = -4; sx <= 4; sx++) {
                    if ((sx !== 0 || sy !== 0) && Game.OverworldGen.sectionHasDungeon({x: sx, y: sy})) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Areas.loadOverworldSection(section);
            const entrance = Game.world.dungeonEntrancePos;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = entrance.x;
            p.y = entrance.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Areas.enterDungeon();
            const dungeonId = Game.world.activeDungeonId;

            let marker = null;
            for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1 && !marker; y++) {
                for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                    const tile = Game.world.grid[y][x];
                    if (tile.walkable && tile.glyph !== '<' && tile.glyph !== '>') {
                        marker = {x, y};
                        Game.world.grid[y][x] = Tile.specialFloor([9, 8, 7]);
                        break;
                    }
                }
            }

            Game.Areas.exitDungeon();
            const returnedToSection = Game.world.overworldSection.x === section.x &&
                Game.world.overworldSection.y === section.y;

            p.x = entrance.x;
            p.y = entrance.y;
            Game.Areas.enterDungeon();
            const markerTile = marker ? Game.world.grid[marker.y][marker.x] : null;
            const markerPersisted = markerTile && markerTile.color[0] === 9 &&
                markerTile.color[1] === 8 && markerTile.color[2] === 7;
            const reenteredSameDungeon = Game.world.activeDungeonId === dungeonId;

            Game.Areas.exitDungeon();

            return {
                foundSection: true,
                returnedToSection,
                markerPersisted,
                reenteredSameDungeon
            };
        })();
    `);

    assert(result.foundSection, 'the sampled overworld should include at least one additional dungeon chunk');
    assert(result.returnedToSection, 'exiting an additional dungeon should return to its overworld chunk');
    assert(result.markerPersisted, 'additional dungeons should save their floor progression independently');
    assert(result.reenteredSameDungeon, 're-entering an additional dungeon should use the same dungeon identity');
}

function testOverworldSectionTravelAndPersistence() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') {
                Game.Areas.exitDungeon();
            }
            // Walking into a tree at a section edge enters the forest, so make
            // sure the crossing points are open ground for this test.
            const midY = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Areas.loadOverworldSection({x: 1, y: 0});
            Game.world.grid[midY][0] = Tile.grass();
            Game.Areas.saveCurrentOverworldSection();
            Game.Areas.loadOverworldSection({x: 0, y: 0});
            Game.world.grid[midY][Game.config.DUNGEON_WIDTH - 1] = Tile.grass();

            Game.world.grid[1][1] = Tile.specialFloor([4, 5, 6]);

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.config.DUNGEON_WIDTH - 1;
            p.y = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.Movement.handleMove(Game.world.playerEid, Game.config.DUNGEON_WIDTH, p.y);

            const movedEast = Game.state.area === 'overworld' &&
                Game.world.overworldSection.x === 1 &&
                Game.world.overworldSection.y === 0 &&
                p.x === 0;
            Game.world.overworldTransition = null;

            Game.world.grid[2][2] = Tile.specialFloor([7, 8, 9]);

            p.x = 0;
            p.y = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);

            const returnedWest = Game.world.overworldSection.x === 0 &&
                Game.world.overworldSection.y === 0 &&
                p.x === Game.config.DUNGEON_WIDTH - 1;
            Game.world.overworldTransition = null;
            const marker = Game.world.grid[1][1];
            const originPersisted = marker && marker.color[0] === 4 &&
                marker.color[1] === 5 && marker.color[2] === 6;

            p.x = Game.config.DUNGEON_WIDTH - 1;
            p.y = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.Movement.handleMove(Game.world.playerEid, Game.config.DUNGEON_WIDTH, p.y);
            const eastMarker = Game.world.grid[2][2];
            const eastPersisted = eastMarker && eastMarker.color[0] === 7 &&
                eastMarker.color[1] === 8 && eastMarker.color[2] === 9;

            return {
                movedEast,
                returnedWest,
                originPersisted,
                eastPersisted
            };
        })();
    `);

    assert(result.movedEast, 'walking off the east edge should load the next overworld section');
    assert(result.returnedWest, 'walking off the west edge should return to the previous overworld section');
    assert(result.originPersisted, 'overworld origin section should persist changes');
    assert(result.eastPersisted, 'new overworld sections should persist after being visited');
}

function testMoonPhases() {
    const result = run(`
        (function() {
            const C = Game.Clock;
            const savedTime = Game.state.timeMinutes, savedDay = Game.state.day;
            const at = (day, minutes) => { Game.state.day = day; Game.state.timeMinutes = minutes; };
            const moonAt = (day, minutes) => { at(day, minutes); return C.moon(minutes).strength; };
            // Real 2019 dates: day 0 = Sep 6 (first quarter), waxing gibbous Sep 9,
            // full moon Sep 13, last quarter Sep 21, new moon Sep 28.
            const name = (day) => { at(day, 22 * 60); return C.moonPhaseName(); };
            const r = {
                names: [0, 3, 7, 15, 22].map(name).join(','),
                startFraction: (at(0, 22 * 60), C.moonIllumination()),
                advances: (at(0, 22 * 60), C.moonPhase()) < (at(1, 22 * 60), C.moonPhase()),
                fullNight: moonAt(8, 60),
                newMax: Math.max(moonAt(21, 23 * 60), moonAt(22, 60), moonAt(22, 3 * 60)),
                firstQEvening: moonAt(0, 21 * 60 + 30), firstQLate: moonAt(1, 3 * 60),
                lastQEvening: moonAt(15, 21 * 60 + 30), lastQLate: moonAt(16, 4 * 60),
                fullAmbient: (at(8, 60), C.brightness(C.ambient(60))),
                newAmbient: (at(22, 60), C.brightness(C.ambient(60))),
                noonAmbientSame: (at(8, 13 * 60), JSON.stringify(C.ambient(13 * 60)) === JSON.stringify(C.light(13 * 60))),
                noonSource: (at(8, 13 * 60), C.shadowLight(13 * 60).source),
                fullShadow: (at(8, 60), C.shadowLight(60)),
                newShadow: (at(22, 60), C.shadowLight(60).strength)
            };
            Game.state.timeMinutes = savedTime; Game.state.day = savedDay;
            return r;
        })();
    `);

    assert(result.names === 'First quarter,Waxing gibbous,Full moon,Last quarter,New moon',
        `moon phases should follow the real 2019 calendar (got ${result.names})`);
    assert(result.startFraction > 0.5 && result.startFraction < 0.7, `the moon was about 60% lit on the night of Sep 6, 2019 (got ${result.startFraction})`);
    assert(result.advances, 'the phase should advance from night to night');
    assert(result.fullNight > 0.8, 'a full moon should light the night strongly');
    assert(result.newMax === 0, 'a new moon should give no light');
    assert(result.firstQEvening > 0.2 && result.firstQLate === 0, 'a first-quarter moon should light the evening, then set');
    assert(result.lastQEvening === 0 && result.lastQLate > 0.2, 'a last-quarter moon should rise in the small hours');
    assert(result.fullAmbient > result.newAmbient + 0.05, 'full-moon nights should be brighter than moonless ones');
    assert(result.noonAmbientSame, 'the moon should not change daylight');
    assert(result.noonSource === 'sun', 'the sun should cast shadows by day');
    assert(result.fullShadow.source === 'moon' && result.fullShadow.strength > 0.6,
        'a full moon should cast clear shadows at night');
    assert(result.newShadow === 0, 'there should be no shadows on a new-moon night');
}

function testDayNightClock() {
    const result = run(`
        (function() {
            const C = Game.Clock;
            const savedTime = Game.state.timeMinutes, savedDay = Game.state.day;
            const at = (day, minutes) => { Game.state.day = day; Game.state.timeMinutes = minutes; };
            at(0, 8 * 60);
            const startText = C.text(), startDate = C.dateText(), startPhase = C.phase();
            const turnBefore = Game.state.turnCount;
            Game.Systems.TurnProcessor.process();
            const afterTurn = Game.state.timeMinutes;
            const turnAdvanced = Game.state.turnCount === turnBefore + 1;

            const solar = C.solarDay();
            const sunsetMinute = Math.round(solar.sunset);
            const beforeSunset = (at(0, sunsetMinute - 5), C.phase());
            const afterSunset = (at(0, sunsetMinute + 5), C.phase());

            at(0, 24 * 60 - C.MINUTES_PER_TURN);
            C.advance();
            const wrapped = C.text(), nextDate = C.dateText(), nextDay = C.day();

            // Real time: a minute per second in daylight, carrying fractions; none at night.
            at(0, 10 * 60);
            C._realtimeCarry = 0;
            C.tick(0.6); const tickPartial = Game.state.timeMinutes;
            C.tick(0.6); const tickWhole = Game.state.timeMinutes;
            C.tick(3); const tickMore = Game.state.timeMinutes;
            at(0, 23 * 60);
            C.tick(10); const tickNight = Game.state.timeMinutes;
            C._realtimeCarry = 0;
            C.tick(30, true); const tickBelowHalf = Game.state.timeMinutes;
            C.tick(30, true); const tickNightBelow = Game.state.timeMinutes;
            const realtime = {tickPartial, tickWhole, tickMore, tickNight, tickBelowHalf, tickNightBelow};

            // A turn takes 5 minutes outdoors, 1 underground.
            const savedArea = Game.state.area;
            at(0, 12 * 60);
            Game.state.area = 'dungeon'; C.advance(); const dungeonTurn = Game.state.timeMinutes - 12 * 60;
            Game.state.area = 'overworld'; C.advance(); const outdoorTurn = Game.state.timeMinutes - 12 * 60 - dungeonTurn;

            // In a level-1 forest, crossing the chunk (its width in steps) takes one overworld step.
            const savedPath = Game.world.forestPath;
            Game.world.forestPath = [{key: 'smoke', treeX: 0, treeY: 0}];
            at(0, 12 * 60); C._stepCarry = 0;
            const width1 = Game.Forest.sizeForDepth(1).width;
            for (let i = 0; i < width1 - 1; i++) C.advance();
            const forestAlmost = Game.state.timeMinutes - 12 * 60;
            C.advance();
            const forestCrossed = Game.state.timeMinutes - 12 * 60;
            // The real-time clock slows by the same factor: a level-1 chunk's
            // width in real seconds makes one game minute.
            at(0, 12 * 60); C._realtimeCarry = 0;
            C.tick(width1 - 1); const forestTickAlmost = Game.state.timeMinutes - 12 * 60;
            C.tick(1); const forestTick = Game.state.timeMinutes - 12 * 60;
            Game.world.forestPath = [{key: 'a'}, {key: 'b'}];
            const forest2Step = C.minutesPerTurn();
            const forest2Scale = C.forestTimeScale();
            Game.world.forestPath = savedPath; C._stepCarry = 0;
            Game.state.area = savedArea;

            // The real calendar: daylight saving ends Nov 3, 2019; solstices.
            const solarOn = (day) => { at(day, 12 * 60); return C.solarDay(); };
            const nov3 = solarOn(58), dec21 = solarOn(106), jun20 = solarOn(288);
            // Every season: brighter toward noon, darker after it, no jumps.
            const seasonsSmooth = [58, 106, 196, 288].every(day => {
                at(day, 12 * 60);
                const noonM = C.solarDay().noon;
                const Bs = (m) => C.brightness(C.light(m));
                const rounding = 1 / 255; // channels are whole numbers
                for (let m = 3 * 60; m + 5 <= noonM; m += 5) if (Bs(m + 5) < Bs(m) - rounding) return false;
                for (let m = noonM; m + 5 < 24 * 60; m += 5) if (Bs(m + 5) > Bs(m) + rounding) return false;
                for (let m = 0; m + 5 < 24 * 60; m += 5) {
                    const c0 = C.light(m), c1 = C.light(m + 5);
                    if (c0.some((v, j) => Math.abs(v - c1[j]) > 40)) return false;
                }
                return true;
            });
            const winterNoon = (at(106, 12 * 60), C.light(C.solarDay().noon));
            const dec21Date = (at(106, 0), C.dateText());

            at(0, 8 * 60);
            const B = (m) => C.brightness(C.light(m));
            const noon = solar.noon;
            const noonLight = C.light(noon);
            const midnightLight = C.light(0);
            const sunsetLight = C.light(sunsetMinute);
            // Brightness only falls from noon to midnight and only rises from
            // the small hours to noon - never "lighter at dusk".
            let fallsAfterNoon = true;
            for (let m = noon; m < 24 * 60 - 1; m += 5) {
                if (B(Math.min(m + 5, 24 * 60 - 1)) > B(m) + 1e-9) fallsAfterNoon = false;
            }
            let risesBeforeNoon = true;
            for (let m = 3 * 60; m + 5 <= noon; m += 5) {
                if (B(m + 5) < B(m) - 1e-9) risesBeforeNoon = false;
            }
            const lighting = {
                noonUntouched: noonLight.every(c => c >= 254),
                inRange: Array.from({length: 288}, (_, i) => C.light(i * 5)).every(c => c.every(v => v >= 0 && v <= 255)),
                fallsAfterNoon,
                risesBeforeNoon,
                nightDark: B(0) < 0.4,
                nightCool: midnightLight[2] > midnightLight[0] && midnightLight[2] > midnightLight[1],
                sunsetWarm: sunsetLight[0] > sunsetLight[1] && sunsetLight[1] > sunsetLight[2],
                morningCool: (() => { const c = C.light(10 * 60); return c[2] > c[0]; })(),
                afternoonWarm: (() => { const c = C.light(16 * 60 + 30); return c[0] > c[2]; })(),
                daytimeSubtle: [9, 10, 11, 12, 13, 14, 15, 16, 17].every(h => B(h * 60) > 0.95),
                duskDarkens: B(sunsetMinute - 60) < B(15 * 60) && B(sunsetMinute + 45) < B(sunsetMinute)
                    && B(sunsetMinute + 120) < B(sunsetMinute + 45)
            };

            const morning = C.sun(8 * 60), noonSun = C.sun(noon), evening = C.sun(17 * 60);
            const nightSun = C.sun(23 * 60), dawnSun = C.sun(Math.round(solar.sunrise) + 20);
            const shadows = {
                morningWest: morning.dirX < -0.4,
                eveningEast: evening.dirX > 0.4,
                noonShortest: noonSun.length < morning.length && noonSun.length < evening.length,
                noonNorth: noonSun.dirY < -0.95,
                nightNone: !nightSun.up && nightSun.strength === 0,
                dawnFaint: dawnSun.strength > 0 && dawnSun.strength < 0.5,
                middayFull: noonSun.strength === 1
            };

            Game.state.timeMinutes = savedTime; Game.state.day = savedDay;
            return {realtime, dungeonTurn, outdoorTurn, forestAlmost, forestCrossed, forest2Step, width1,
                forestTickAlmost, forestTick, forest2Scale, shadows, lighting, startText, startDate, startPhase, afterTurn, turnAdvanced, solar,
                beforeSunset, afterSunset, wrapped, nextDate, nextDay, nov3, dec21, jun20, dec21Date, seasonsSmooth, winterNoon};
        })();
    `);

    const hm = (m) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;
    assert(result.startText === '08:00' && result.startPhase === 'day', 'clock should start at 08:00 during the day');
    assert(result.startDate === 'Fri Sep 6, 2019', `the game should start on Fri Sep 6, 2019 (got ${result.startDate})`);
    assert(result.turnAdvanced && result.afterTurn === 8 * 60 + 5, 'each turn should advance the clock 5 minutes');
    const rt = result.realtime;
    assert(rt.tickPartial === 600 && rt.tickWhole === 601 && rt.tickMore === 604,
        `in daylight the clock should run a minute per real second (got ${JSON.stringify(rt)})`);
    assert(rt.tickNight === 23 * 60, 'at night the clock should not run in real time outdoors');
    assert(rt.tickBelowHalf === 23 * 60 && rt.tickNightBelow === 23 * 60 + 1,
        `underground the clock should run at true real time (a minute per minute), at night too (got ${JSON.stringify(rt)})`);
    assert(result.forestAlmost === 4 && result.forestCrossed === 5,
        `crossing a level-1 forest chunk should take one overworld step, 5 minutes (got ${result.forestAlmost}, ${result.forestCrossed})`);
    assert(Math.abs(result.forest2Step - 5 / result.width1 / 13) < 1e-9, 'a level-2 forest step should be a level-1 step split across 13');
    assert(result.forestTickAlmost === 0 && result.forestTick === 1,
        `in a level-1 forest the real-time clock should slow by the chunk width (got ${result.forestTickAlmost}, ${result.forestTick})`);
    assert(Math.abs(result.forest2Scale - 1 / result.width1 / 13) < 1e-12, 'time should slow again at forest level 2');
    assert(result.dungeonTurn === 1 && result.outdoorTurn === 5, `a turn should take 1 minute underground and 5 outdoors (got ${result.dungeonTurn}, ${result.outdoorTurn})`);
    const sol = result.solar;
    assert(sol.sunrise > 6 * 60 + 35 && sol.sunrise < 6 * 60 + 50, `Minneapolis sunrise on Sep 6, 2019 is about 6:41 (got ${hm(sol.sunrise)})`);
    assert(sol.sunset > 19 * 60 + 35 && sol.sunset < 19 * 60 + 50, `Minneapolis sunset on Sep 6, 2019 is about 7:43pm (got ${hm(sol.sunset)})`);
    assert(sol.noon > 13 * 60 + 5 && sol.noon < 13 * 60 + 20, `solar noon should be about 13:12 in daylight time (got ${hm(sol.noon)})`);
    assert(result.beforeSunset === 'day' && result.afterSunset === 'night', 'night should begin at sunset');
    assert(result.wrapped === '00:00' && result.nextDay === 1 && result.nextDate === 'Sat Sep 7, 2019', 'midnight should roll over to the next date');
    assert(result.nov3.noon > 11 * 60 + 50 && result.nov3.noon < 12 * 60 + 5, `daylight saving should end on Nov 3, 2019 (noon ${hm(result.nov3.noon)})`);
    assert(result.dec21Date === 'Sat Dec 21, 2019', `the calendar should run on (got ${result.dec21Date})`);
    assert(result.dec21.sunset > 16 * 60 + 25 && result.dec21.sunset < 16 * 60 + 40, `winter solstice sunset is about 4:32pm (got ${hm(result.dec21.sunset)})`);
    assert(result.jun20.sunset > 20 * 60 + 55 && result.jun20.sunset < 21 * 60 + 10, `summer solstice sunset is about 9:03pm (got ${hm(result.jun20.sunset)})`);
    assert(result.seasonsSmooth, 'lighting should rise to noon and fall after it, without jumps, in every season');
    assert(result.winterNoon[0] > result.winterNoon[2] && result.winterNoon[0] < 255,
        'a low winter noon sun should be slightly dimmer and warmer than summer');
    for (const [name, ok] of Object.entries(result.lighting)) {
        assert(ok, `day/night lighting check failed: ${name}`);
    }
    for (const [name, ok] of Object.entries(result.shadows)) {
        assert(ok, `sun/shadow check failed: ${name}`);
    }
}

function testWindSway() {
    const result = run(`
        (function() {
            let bounded = true;
            let maxLean = 0;
            for (let t = 0; t < 30; t += 0.05) {
                for (let x = 0; x < 25; x += 3) {
                    const lean = Game.Wind.lean(x, 4, t);
                    if (!(lean >= -1 && lean <= 1)) bounded = false;
                    maxLean = Math.max(maxLean, lean);
                }
            }
            const deterministic = Game.Wind.lean(5, 6, 12.34) === Game.Wind.lean(5, 6, 12.34);
            const neighboursDiffer = Game.Wind.lean(5, 6, 3) !== Game.Wind.lean(6, 6, 3);

            // A gust front should reach a western tree before an eastern one.
            const peakTime = (x) => {
                let best = 0, bestT = 0;
                for (let t = 0; t < Game.Wind.GUST_INTERVAL; t += 0.01) {
                    const g = Game.Wind.gust(x, 0, t);
                    if (g > best) { best = g; bestT = t; }
                }
                return bestT;
            };
            const westPeak = peakTime(2);
            const eastPeak = peakTime(12);
            const travelsEast = eastPeak > westPeak &&
                Math.abs((eastPeak - westPeak) - 10 / Game.Wind.GUST_SPEED) < 0.05;

            // Within one gust, trees should react with different strengths
            // (no single block of trees moving together like jelly).
            let patchy = 0;
            for (let x = 0; x < 25; x++) {
                const responses = [];
                for (let y = 0; y < 17; y++) responses.push(Game.Wind.response(x, y, 3));
                if (Math.max(...responses) - Math.min(...responses) > 0.2) patchy++;
            }
            const gustsPatchy = patchy >= 20;

            return {bounded, maxLean, deterministic, neighboursDiffer, travelsEast, gustsPatchy};
        })();
    `);

    assert(result.bounded, 'wind lean should stay within -1..1');
    assert(result.maxLean > 0.8, 'gusts should bend trees noticeably');
    assert(result.deterministic, 'wind should be a pure function of position and time');
    assert(result.neighboursDiffer, 'neighbouring trees should sway out of step');
    assert(result.travelsEast, 'gusts should roll across the map from west to east');
    assert(result.gustsPatchy, 'trees in the same gust should react with different strengths');
}

function testCloudShadows() {
    const result = run(`
        (function() {
            const C = Game.Clouds;
            // A fixed world, so the patch of sky measured is always the same.
            const savedSeed = Game.world.overworldSeed;
            Game.world.overworldSeed = 424242;
            const th = C.threshold(0.35);
            let bounded = true, covered = 0, samples = 0, maxStep = 0;
            for (let y = 0; y < 60; y += 0.5) {
                let prev = null;
                for (let x = 0; x < 120; x += 0.5) {
                    const d = C.density(x, y, 0, th);
                    if (!(d >= 0 && d <= 1)) bounded = false;
                    if (d > 0.05) covered++;
                    samples++;
                    if (prev !== null) maxStep = Math.max(maxStep, Math.abs(d - prev));
                    prev = d;
                }
            }
            // The pattern drifts with the wind without changing shape.
            let drifts = true;
            for (let i = 0; i < 50; i++) {
                const x = i * 1.7, y = i * 0.9, t = 3 + i;
                const later = C.density(x + C.SPEED_X * 10, y + C.SPEED_Y * 10, t + 10, th);
                if (Math.abs(C.density(x, y, t, th) - later) > 1e-9) drifts = false;
            }
            // And it actually moves: a spot's shadow changes over half a minute.
            let changes = 0;
            for (let i = 0; i < 50; i++) if (Math.abs(C.density(i * 2, 5, 0, th) - C.density(i * 2, 5, 30, th)) > 0.1) changes++;
            // The weather picks the cover: a share asked for is the share that's clouded.
            const coverFor = (share) => {
                const t = C.threshold(share);
                let c = 0, m = 0;
                for (let y = 1000; y < 1600; y += 3.1) for (let x = 1000; x < 1600; x += 3.1) { m++; if (C.density(x, y, 11, t) >= C.THIN * 0.5) c++; }  // inside the outline (mid-fringe)
                return c / m;
            };
            const shares = [0, 0.2, 0.5, 0.8, 1].map(coverFor);
            Game.world.overworldSeed = savedSeed;
            return {bounded, coverage: covered / samples, maxStep, drifts, changes, shares};
        })();
    `);

    assert(result.bounded, 'cloud density should stay within 0..1');
    assert(result.coverage > 0.15 && result.coverage < 0.6,
        `clouds should cover part of the sky with clear gaps (coverage ${result.coverage.toFixed(2)})`);
    assert(result.maxStep < 0.8, 'cloud shadow edges should have a soft fringe, not a hard cut');
    assert(result.drifts, 'cloud shadows should drift with the wind, keeping their shape');
    assert(result.changes >= 10, 'cloud shadows should visibly move over time');
    const [none, fifth, half, most, all] = result.shares;
    assert(none === 0 && all === 1, `no cloud at cover 0, all cloud at cover 1 (${none}, ${all})`);
    assert(Math.abs(fifth - 0.2) < 0.1 && Math.abs(half - 0.5) < 0.1 && Math.abs(most - 0.8) < 0.1,
        `clouds should cover the share of sky asked for (${result.shares.map(s => s.toFixed(2)).join(', ')})`);
}

function testWeatherRain() {
    const result = run(`
        (function() {
            const W = Game.Weather, R = Game.Rain;
            const savedSeed = Game.world.overworldSeed;
            const savedDay = Game.state.day, savedTime = Game.state.timeMinutes, savedArea = Game.state.area;
            W.force = null;
            // Rain over 30 days on a few worlds: some, not constant, in spells.
            let raining = 0, samples = 0, spells = 0, bounded = true, overcastWhenRaining = true, deterministic = true;
            for (let seed = 1; seed <= 4; seed++) {
                Game.world.overworldSeed = seed * 104729;
                let prev = false;
                for (let t = 0; t < 30 * 1440; t += 5) {
                    const r = W.rain(t);
                    if (!(r >= 0 && r <= 1)) bounded = false;
                    if (r > 0 && W.cover(t) < 0.85) overcastWhenRaining = false;
                    if (r > 0) raining++;
                    if (r > 0 && !prev) spells++;
                    prev = r > 0;
                    samples++;
                }
                if (W.rain(12345) !== W.rain(12345)) deterministic = false;
            }
            // Clouds build before the rain: over every rain that follows a dry
            // half day, the sky an hour before is cloudier than half a day before.
            Game.world.overworldSeed = 104729;
            let onsets = 0, coverEarly = 0, coverLate = 0;
            for (let t = 720; t < 120 * 1440; t += 15) {
                if (W.rain(t) === 0 || W.rain(t - 15) > 0) continue;
                let dry = true;
                for (let k = 15; k <= 720; k += 15) if (W.rain(t - k) > 0) { dry = false; break; }
                if (!dry) continue;
                onsets++;
                coverEarly += W.cover(t - 720);
                coverLate += W.cover(t - 60);
            }
            const buildsUp = onsets >= 5 && coverLate / onsets > coverEarly / onsets + 0.15;
            // The ground stays wet for a while after rain stops.
            let staysWet = null;
            for (let t = 60; t < 30 * 1440 && staysWet === null; t += 5) {
                if (W.rain(t - 5) > 0 && W.rain(t) === 0 && W.wetness(t - 5) > 0.5) {
                    let dryAfter = true;
                    for (let k = 0; k <= 600; k += 5) if (W.rain(t + k) > 0) dryAfter = false;
                    if (!dryAfter) continue;
                    staysWet = W.wetness(t + 30) > 0.3 && W.wetness(t + 30) < W.wetness(t - 5) && W.wetness(t + 600) < 0.05;
                }
            }

            // The weather drives the clouds: clear sky, no cloud; rain, full cover with rain cells.
            Game.state.day = 26; Game.state.timeMinutes = 13 * 60;
            W.force = 0;
            const clearSky = W.sky();
            const clearBright = Game.Clock.brightness(W.ambient(13 * 60));
            const clearLabel = W.label();
            W.forceCover = 0.3;
            const partlyLabel = W.label(), partlyCover = W.sky().cover;
            W.forceCover = null;
            W.force = 1;
            const rainSky = W.sky();
            const rainBright = Game.Clock.brightness(W.ambient(13 * 60));
            const rainLabel = W.label();
            W.force = 0.2;
            const drizzleCells = W.sky().rainCells;
            // Labels follow the cover the weather gives the clouds.
            W.force = null;
            let labelsMatch = true;
            for (let t = 0; t < 5 * 1440; t += 15) {
                const c = W.cover(t), l = W.label(t);
                if (l === 'Clear' && c >= 0.1) labelsMatch = false;
                if (l === 'Overcast' && c < 0.85) labelsMatch = false;
                if (W.rain(t) > 0 && c < 0.85) labelsMatch = false;
            }
            // Full moon at 01:00: an overcast hides the moonlight.
            Game.state.timeMinutes = 60;
            W.force = 0; const clearNight = Game.Clock.brightness(W.ambient(60));
            W.force = 1; const cloudyNight = Game.Clock.brightness(W.ambient(60));

            // Rain particles: fill to the target, land as splashes / ripples, fade with the weather.
            R.reset();
            let rnd = 1;
            R.random = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
            const width = 800, height = 544;
            const water = (x, y) => x < 100;
            R.update(0, 1, width, height, () => 0, water);
            const filled = R.drops.length === R.targetCount(1);
            let t = 0, sawSplash = false, sawRipple = false, splashOnWaterIsRipple = true, slantEast = true;
            for (let i = 0; i < 60; i++) {
                t += 1 / 60;
                R.update(t, 1, width, height, () => 0.5, water);
                for (const s of R.splashes) {
                    if (s.water) sawRipple = true; else sawSplash = true;
                    if (s.water !== (s.x < 100)) splashOnWaterIsRipple = false;
                }
                for (const d of R.drops) { const p = R.position(d); if (p.tailX > 0) slantEast = false; }
            }
            for (let i = 0; i < 60; i++) { t += 1 / 60; R.update(t, 0, width, height, () => 0, water); }
            const afterLong = R.drops.length;
            // Light rain keeps to the rain cells (left half here); heavy rain falls everywhere.
            const cells = (x) => x < width / 2 ? 1 : 0;
            const leftShare = (rain) => {
                R.reset();
                R.update(0, rain, width, height, () => 0, water, cells);
                return R.drops.filter(d => d.landX < width / 2).length / R.drops.length;
            };
            const lightLeft = leftShare(0.2), heavyLeft = leftShare(1);
            R.random = Math.random;
            R.reset();

            // The shown sky follows the weather smoothly, and rain never shows from a bright sky.
            W.reset();
            W.force = 0; W.tick(0);
            W.force = 1;
            let rainFromBrightSky = false, maxRain = 0, rainAfterHalfSecond = null;
            for (let i = 1; i <= 600; i++) {
                W.tick(i / 30);
                const c = W.sky();
                if (c.rain > 0 && c.cover < W.RAIN_NEEDS_COVER) rainFromBrightSky = true;
                if (i === 15) rainAfterHalfSecond = c.rain;
                maxRain = Math.max(maxRain, c.rain);
            }
            W.force = 0;
            let clearingRainFromBrightSky = false;
            for (let i = 601; i <= 1200; i++) {
                W.tick(i / 30);
                const c = W.sky();
                if (c.rain > 0 && c.cover < W.RAIN_NEEDS_COVER) clearingRainFromBrightSky = true;
            }
            const clearedRain = W.sky().rain, clearedOvercast = W.sky().cover;
            W.reset();
            // Natural weather: whenever it rains the sky is overcast.
            W.force = null;
            Game.world.overworldSeed = 104729;
            let naturalRainBright = false;
            for (let t = 0; t < 10 * 1440; t += 5) if (W.rain(t) > 0 && W.cover(t) < 0.85) naturalRainBright = true;

            // Lightning: only in storms; flickers, then fades; close strikes have a bolt on screen.
            const L = Game.Lightning;
            L.reset();
            let lr = 7;
            L.random = () => { lr = (lr * 16807) % 2147483647; return lr / 2147483647; };
            let calmStrikes = 0, stormStrikes = 0, close = 0, boltOnScreen = true, flashBounded = true;
            L.update(0, 0, width, height);
            for (let i = 1; i <= 60 * 600; i++) {
                const s = L.update(i / 60, 0, width, height);
                if (s) calmStrikes++;
            }
            L.reset();
            L.update(0, 1, width, height);
            for (let i = 1; i <= 60 * 600; i++) {
                const now = i / 60;
                const s = L.update(now, 1, width, height);
                if (s) {
                    stormStrikes++;
                    if (s.close) {
                        close++;
                        if (!(s.bolt.x >= 0 && s.bolt.x <= width && s.bolt.y >= 0 && s.bolt.y <= height)) boltOnScreen = false;
                    }
                    if (L.flash(now) < 0.3) flashBounded = false;
                }
                const f = L.flash(now);
                if (!(f >= 0 && f <= 1)) flashBounded = false;
            }
            L.random = Math.random;
            L.reset();
            W.force = 1; const storm = W.storminess();
            W.force = 0.3; const drizzleStorm = W.storminess();
            W.force = null;

            // Fireflies shelter from the rain.
            const F = Game.Fireflies;
            const trees = new Array(40).fill({x: 0, y: 0});
            const peak = (Game.Clock.sunset() + 90) % 1440;
            const fireflyDry = F.targetCount(trees, peak, 0), fireflyWet = F.targetCount(trees, peak, 1);

            W.force = null;
            Game.world.overworldSeed = savedSeed;
            Game.state.day = savedDay; Game.state.timeMinutes = savedTime; Game.state.area = savedArea;
            return {
                share: raining / samples, spellsPerDay: spells / 120, bounded, overcastWhenRaining, deterministic,
                buildsUp, staysWet, clearSky, rainSky, clearBright, rainBright, clearLabel, rainLabel, partlyLabel, partlyCover, drizzleCells, labelsMatch,
                clearNight, cloudyNight, filled, sawSplash, sawRipple, splashOnWaterIsRipple, slantEast,
                afterLong, fireflyDry, fireflyWet, lightLeft, heavyLeft,
                rainFromBrightSky, clearingRainFromBrightSky, maxRain, rainAfterHalfSecond, clearedRain, clearedOvercast,
                naturalRainBright, calmStrikes, stormStrikes, close, boltOnScreen, flashBounded, storm, drizzleStorm
            };
        })();
    `);

    assert(result.bounded, 'rain intensity should stay within 0..1');
    assert(result.deterministic, 'the weather should be the same for the same world and time');
    assert(result.share > 0.05 && result.share < 0.25,
        `it should rain some of the time, not most of it (raining ${(result.share * 100).toFixed(1)}%)`);
    assert(result.spellsPerDay > 0.4 && result.spellsPerDay < 3,
        `rain should come in spells (${result.spellsPerDay.toFixed(2)} a day)`);
    assert(result.overcastWhenRaining, 'the sky should be overcast whenever it rains');
    assert(result.buildsUp === true, 'the weather should build up clouds before the rain starts');
    assert(result.staysWet === true, 'the ground should stay wet for a while after rain, then dry');
    assert(result.clearSky.cover === 0 && result.clearSky.rainCells === 0, 'a clear day should have no clouds');
    assert(result.rainSky.cover === 1 && result.rainSky.rainCells > 0.5 && result.rainSky.shade > result.clearSky.shade,
        'heavy rain should close the sky with darker clouds and wide rain cells');
    assert(result.drizzleCells > 0 && result.drizzleCells < result.rainSky.rainCells, 'a drizzle should have smaller rain cells');
    assert(result.partlyLabel === 'Partly cloudy' && result.partlyCover === 0.3, 'the weather should set the cloud cover');
    assert(result.labelsMatch, 'the weather label should match the cloud cover');
    assert(result.rainBright < result.clearBright, 'rainy days should be dimmer');
    assert(result.clearLabel === 'Clear' && result.rainLabel === 'Thunderstorm', `weather labels (${result.clearLabel}, ${result.rainLabel})`);
    assert(result.cloudyNight < result.clearNight, 'clouds should hide the full moon');
    assert(result.filled, 'rain should already be falling at full strength when it starts on screen');
    assert(result.sawSplash && result.sawRipple, 'drops should splash on land and ripple on water');
    assert(result.splashOnWaterIsRipple, 'ripples only on water, splashes only on land');
    assert(result.slantEast, 'rain should slant east with the wind');
    assert(result.afterLong === 0, 'rain should stop entirely once the weather clears');
    assert(result.lightLeft > 0.75, `light rain should keep to the rain cells (${(result.lightLeft * 100).toFixed(0)}% under them)`);
    assert(result.heavyLeft > 0.4 && result.heavyLeft < 0.6, 'heavy rain should fall everywhere');
    assert(!result.rainFromBrightSky && !result.clearingRainFromBrightSky,
        'rain should only show once the sky is mostly overcast, as it starts and as it clears');
    assert(result.rainAfterHalfSecond < 0.05 && result.maxRain > 0.95, 'rain should build up gradually after the clouds');
    assert(result.clearedRain === 0 && result.clearedOvercast < 0.05, 'the sky should clear fully after the rain');
    assert(!result.naturalRainBright, 'natural rain should always fall from an overcast sky');
    assert(result.calmStrikes === 0, 'no lightning without a storm');
    assert(result.stormStrikes > 20 && result.stormStrikes < 200, `storms should flash now and then (${result.stormStrikes} in 10 minutes)`);
    assert(result.close > 0 && result.close < result.stormStrikes, 'some strikes should be close (with a bolt), most distant');
    assert(result.boltOnScreen, 'close strikes should hit the ground on screen');
    assert(result.flashBounded, 'lightning flashes should be bright at the strike and stay within 0..1');
    assert(result.storm > 0.999 && result.drizzleStorm === 0, 'thunderstorms only in heavy rain');
    assert(result.fireflyDry > 0 && result.fireflyWet === 0, 'fireflies should shelter from the rain');
}

function testWeatherSimulation() {
    const result = run(`
        (function() {
            const C = Game.Climate, S = Game.WeatherSim;
            const savedSeed = Game.world.overworldSeed;
            const m = () => new Array(12).fill(0);
            const acc = {high: m(), low: m(), dew: m(), wind: m(), cloudy: m(), hours: m(), days: m(), wet: m(), precip: m(), snow: m()};
            let dewAboveTemp = 0, rhBad = 0, snowWhenWarm = 0, rainWhenFrigid = 0, samples = 0;
            for (const seed of [31, 977]) {
                Game.world.overworldSeed = seed;
                for (let day = 0; day < 2 * 365; day++) {
                    const month = C.month(day);
                    let hi = -1e9, lo = 1e9, wet = 0;
                    for (let h = 0; h < 24; h++) {
                        const w = S.compute(day * 1440 + h * 60 + 30);
                        samples++;
                        if (w.dew > w.temp + 1e-9) dewAboveTemp++;
                        if (!(w.humidity >= 0 && w.humidity <= 100)) rhBad++;
                        if (w.precip > 0.05 && w.snowShare > 0.5 && w.temp > 40) snowWhenWarm++;
                        if (w.precip > 0.05 && w.snowShare < 0.5 && w.temp < 25) rainWhenFrigid++;
                        hi = Math.max(hi, w.temp); lo = Math.min(lo, w.temp);
                        acc.dew[month] += w.dew; acc.wind[month] += w.wind; acc.hours[month]++;
                        if (w.cover >= 0.6) acc.cloudy[month]++;
                        wet += w.precip;
                        acc.snow[month] += w.precip * w.snowShare;
                    }
                    acc.high[month] += hi; acc.low[month] += lo; acc.days[month]++;
                    acc.precip[month] += wet;
                    if (wet >= 0.25) acc.wet[month]++;
                }
            }
            const months = [];
            const daysIn = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
            for (let i = 0; i < 12; i++) {
                const per = daysIn[i] / acc.days[i];
                months.push({
                    high: acc.high[i] / acc.days[i], low: acc.low[i] / acc.days[i],
                    dew: acc.dew[i] / acc.hours[i], wind: acc.wind[i] / acc.hours[i], cloudy: acc.cloudy[i] / acc.hours[i],
                    wet: acc.wet[i] * per, precip: acc.precip[i] * per / 25.4, snow: acc.snow[i] * per / 25.4 * 12
                });
            }

            // A cold front: across the end of a cycle the temperature drops,
            // the dew point drops and the wind swings round to the northwest.
            Game.world.overworldSeed = 31;
            let fronts = 0, colder = 0, drier = 0, northwest = 0, pressureRises = 0;
            for (let k = 5; k < 60; k++) {
                const t = S.cycleStart(k);
                const before = S.compute(t - 360), after = S.compute(t + 360);
                fronts++;
                // Compare at the same time of day to leave out the daily cycle.
                const b = S.compute(t - 1440 + 0), a = S.compute(t + 1440);
                if (a.temp < b.temp) colder++;
                if (after.dew < before.dew) drier++;
                if (after.windDir > 270 && after.windDir < 350) northwest++;
                if (S.compute(t + 1440).pressure > S.compute(t).pressure) pressureRises++;
            }
            // The daily cycle: colder before dawn than mid-afternoon, most days.
            let warmerAfternoons = 0;
            for (let day = 0; day < 200; day++) {
                if (S.compute(day * 1440 + 15 * 60).temp > S.compute(day * 1440 + 5 * 60).temp) warmerAfternoons++;
            }
            // Deterministic: the same world and time give the same weather.
            const same = JSON.stringify(S.compute(123456)) === JSON.stringify(S.compute(123456));
            Game.world.overworldSeed = savedSeed;
            return {months, dewAboveTemp, rhBad, snowWhenWarm, rainWhenFrigid, samples,
                fronts, colder, drier, northwest, pressureRises, warmerAfternoons, same};
        })();
    `);
    const C = run('Game.Climate');
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    result.months.forEach((r, i) => {
        const at = names[i];
        assert(Math.abs(r.high - C.HIGH[i]) < 3, `${at} mean high ${r.high.toFixed(1)} should be near the normal ${C.HIGH[i]}`);
        assert(Math.abs(r.low - C.LOW[i]) < 3, `${at} mean low ${r.low.toFixed(1)} should be near the normal ${C.LOW[i]}`);
        assert(Math.abs(r.dew - C.DEW[i]) < 3.5, `${at} dew point ${r.dew.toFixed(1)} should be near the normal ${C.DEW[i]}`);
        assert(Math.abs(r.wind - C.WIND_MPH[i]) < 1.5, `${at} wind ${r.wind.toFixed(1)} should be near the normal ${C.WIND_MPH[i]}`);
        assert(Math.abs(r.cloudy - C.CLOUDY_SHARE[i]) < 0.12, `${at} cloudiness ${(r.cloudy * 100).toFixed(0)}% should be near ${C.CLOUDY_SHARE[i] * 100}%`);
        assert(Math.abs(r.wet - C.WET_DAYS[i]) < 3.5, `${at} wet days ${r.wet.toFixed(1)} should be near the normal ${C.WET_DAYS[i]}`);
        assert(r.precip > C.PRECIP_IN[i] * 0.55 && r.precip < C.PRECIP_IN[i] * 1.6,
            `${at} precipitation ${r.precip.toFixed(2)} in should be near the normal ${C.PRECIP_IN[i]}`);
    });
    const snow = result.months.reduce((s, r) => s + r.snow, 0);
    const normalSnow = C.SNOW_IN.reduce((s, v) => s + v, 0);
    assert(snow > normalSnow * 0.5 && snow < normalSnow * 1.5, `yearly snowfall ${snow.toFixed(0)} in should be near the normal ${normalSnow}`);
    assert(result.months[6].snow === 0, 'no snow in July');
    assert(result.dewAboveTemp === 0, 'the dew point should never exceed the temperature');
    assert(result.rhBad === 0, 'relative humidity should stay within 0-100%');
    assert(result.snowWhenWarm === 0, 'no snow above 40°F');
    assert(result.rainWhenFrigid === 0, 'no rain below 25°F');
    assert(result.colder > result.fronts * 0.7, `the day after a cold front should be colder (${result.colder}/${result.fronts})`);
    assert(result.drier > result.fronts * 0.7, `the air should dry out behind a cold front (${result.drier}/${result.fronts})`);
    assert(result.northwest > result.fronts * 0.8, `the wind should turn northwest behind a cold front (${result.northwest}/${result.fronts})`);
    assert(result.pressureRises > result.fronts * 0.8, 'pressure should rise behind a cold front');
    assert(result.warmerAfternoons > 160, `afternoons should be warmer than dawn (${result.warmerAfternoons}/200)`);
    assert(result.same, 'the weather should be the same for the same world and time');
}

function testSnowAndWind() {
    const result = run(`
        (function() {
            const R = Game.Rain, W = Game.Weather;
            let rnd = 3;
            R.random = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
            R.reset();
            R.update(0, 0.6, 800, 544, () => 0, () => false, null, {snow: 1, windX: 1});
            const allFlakes = R.drops.length > 0 && R.drops.every(d => d.flake);
            let t = 0, splashes = 0, maxFlakeSpeed = 0, maxDropSpeed = 0;
            for (let i = 0; i < 120; i++) { t += 1 / 60; R.update(t, 0.6, 800, 544, () => 0, () => false, null, {snow: 1, windX: 1}); splashes += R.splashes.length; }
            for (const d of R.drops) maxFlakeSpeed = Math.max(maxFlakeSpeed, d.speed);
            // Half and half: both kinds fall.
            R.reset();
            R.update(0, 0.6, 800, 544, () => 0, () => false, null, {snow: 0.5, windX: 1});
            const mixFlakes = R.drops.filter(d => d.flake).length, mixDrops = R.drops.filter(d => !d.flake).length;
            for (const d of R.drops) if (!d.flake) maxDropSpeed = Math.max(maxDropSpeed, d.speed);
            // A west wind: rain slants west.
            R.reset();
            R.update(0, 1, 800, 544, () => 0, () => false, null, {snow: 0, windX: -1});
            const slantsWest = R.drops.every(d => R.position(d).tailX >= 0);
            R.random = Math.random;
            R.reset();

            // Trees: stronger wind, bigger sway; a west wind leans them west.
            const lean = (strength, direction) => {
                Game.Wind.strength = strength; Game.Wind.gusts = strength * 1.3; Game.Wind.direction = direction;
                let sum = 0;
                for (let s = 0; s < 40; s += 0.1) sum += Game.Wind.lean(3, 4, s);
                return sum;
            };
            const calm = Math.abs(lean(0.3, 1)), windy = Math.abs(lean(2, 1)), westward = lean(1, -1);
            Game.Wind.undrive();

            // Gust fronts ride the wind: a north wind sends them down the screen...
            const Wd = Game.Wind;
            Wd.drive(0, 0, 1, 1, 1.3);
            // A spot 10 tiles downwind (south) sees each gust 10/9 s later; one 10 tiles east doesn't.
            let southward = true, eastSame = true;
            for (let s = 0.2; s < 6; s += 0.37) {
                if (Math.abs(Wd.gust(0, 10, s + 10 / Wd.GUST_SPEED) - Wd.gust(0, 0, s)) > 1e-9) southward = false;
                if (Math.abs(Wd.gust(10, 0, s + 10 / Wd.GUST_SPEED) - Wd.gust(0, 0, s)) > 1e-3) eastSame = false;
            }
            southward = southward && !eastSame;
            // ...a strong wind brings them past a spot more often than a light one...
            const frontsPerMinute = (strength) => {
                Wd.undrive();
                let fronts = 0, prev = null;
                for (let s = 0; s <= 60; s += 0.05) {
                    Wd.drive(s, 1, 0, strength, strength * 1.3);
                    const i = Wd.gustIndex(5, 5, s);
                    if (prev !== null && i !== prev) fronts++;
                    prev = i;
                }
                return fronts;
            };
            const lightFronts = frontsPerMinute(0.5), galeFronts = frontsPerMinute(2.5);
            // ...and when the wind picks up, the gusts speed up without jumping.
            Wd.undrive();
            let smooth = true, before = null;
            for (let s = 0; s <= 10; s += 1 / 60) {
                Wd.drive(s, 1, 0, s < 5 ? 0.5 : 2.5, 1);
                const now = Wd.travelled(0, 0, s);
                if (before !== null && (now < before || now - before > 1)) smooth = false;
                before = now;
            }
            Wd.undrive();

            // Leaves: rain knocks more down and they fall faster; a west wind blows them west.
            const L = Game.Leaves;
            const forest = [];
            for (let y = 0; y < 17; y++) { const row = []; for (let x = 0; x < 25; x++) row.push({special: (x + y) % 3 === 0 ? 'tree' : 'grass'}); forest.push(row); }
            const leafRun = (rain, dirX) => {
                let lr = 5;
                L.random = () => { lr = (lr * 16807) % 2147483647; return lr / 2147483647; };
                L.reset();
                Wd.undrive();
                let spawned = 0, seen = new Set(), drift = 0, drop = 0, samples = 0;
                L.update(forest, 0, rain);
                for (let i = 1; i <= 600; i++) {
                    const s = i / 60;
                    Wd.drive(s, dirX, 0, 1, 1.3);
                    const before = new Map(L.list.map(l => [l, [l.x, l.y]]));
                    L.update(forest, s, rain);
                    for (const l of L.list) {
                        if (!seen.has(l)) { seen.add(l); spawned++; continue; }
                        const b = before.get(l);
                        if (b) { drift += l.x - b[0]; drop += l.y - b[1]; samples++; }
                    }
                }
                L.random = Math.random;
                L.reset();
                Wd.undrive();
                return {spawned, drift: drift / samples, drop: drop / samples};
            };
            const dryLeaves = leafRun(0, 1), wetLeaves = leafRun(1, 1), westLeaves = leafRun(0, -1);

            // Fireflies stay in when it's cold, come out on a warm dry night.
            const F = Game.Fireflies;
            const cold = F.shelter(0, 45), warm = F.shelter(0, 72), wet = F.shelter(0.5, 72);

            // Labels for snow and fog.
            W.force = 0.2; W.forceSnow = 1; const flurries = W.label();
            W.force = 0.9; const heavySnow = W.label();
            W.forceSnow = 0.5; const mix = W.label();
            W.force = 0; W.forceSnow = null; W.forceFog = 1; const fog = W.label();
            W.forceFog = null; W.force = null;
            return {allFlakes, splashes, maxFlakeSpeed, maxDropSpeed, mixFlakes, mixDrops, slantsWest,
                calm, windy, westward, cold, warm, wet, flurries, heavySnow, mix, fog,
                southward, lightFronts, galeFronts, smooth, dryLeaves, wetLeaves, westLeaves};
        })();
    `);
    assert(result.allFlakes, 'snow should fall as flakes');
    assert(result.splashes === 0, 'snowflakes should settle without splashing');
    assert(result.maxFlakeSpeed < result.maxDropSpeed / 3, 'snow should fall much slower than rain');
    assert(result.mixFlakes > 0 && result.mixDrops > 0, 'a mix should have both flakes and drops');
    assert(result.slantsWest, 'rain should slant with the wind, west in a west-blowing wind');
    assert(result.windy > result.calm * 2, 'trees should sway more in a strong wind');
    assert(result.westward < 0, 'trees should lean west in a wind blowing west');
    assert(result.southward, 'gust fronts should travel with the wind (down the screen in a north wind)');
    assert(result.galeFronts > result.lightFronts * 3, `a strong wind should bring gusts more often (${result.lightFronts} vs ${result.galeFronts} a minute)`);
    assert(result.smooth, 'gusts should speed up smoothly when the wind picks up');
    assert(result.wetLeaves.spawned > result.dryLeaves.spawned * 1.5, `rain should knock more leaves down (${result.dryLeaves.spawned} dry, ${result.wetLeaves.spawned} in rain)`);
    assert(result.wetLeaves.drop > result.dryLeaves.drop * 1.5, 'wet leaves should fall faster');
    assert(result.dryLeaves.drift > 0 && result.westLeaves.drift < 0, 'leaves should blow downwind, west in a west-blowing wind');
    assert(result.cold === 1 && result.warm === 0 && result.wet === 1, 'fireflies should stay in when cold or wet');
    assert(result.flurries === 'Flurries' && result.heavySnow === 'Heavy snow' && result.mix === 'Sleet' && result.fog === 'Fog',
        `snow, mix and fog labels (${result.flurries}, ${result.heavySnow}, ${result.mix}, ${result.fog})`);
}

function testFallingLeaves() {
    const result = run(`
        (function() {
            const L = Game.Leaves;
            const savedRandom = L.random;
            let seed = 12345;
            L.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

            // A field of trees.
            const grid = [];
            for (let y = 0; y < 17; y++) {
                grid[y] = [];
                for (let x = 0; x < 25; x++) grid[y][x] = (x + y) % 2 ? Tile.tree() : Tile.grass();
            }

            // Leaves shaken loose in one second of calm air vs. a full gust.
            const realGust = Game.Wind.gust;
            const countFor = (strength) => {
                Game.Wind.gust = () => strength;
                L.reset();
                L.update(grid, 50);
                for (let s = 50; s < 51; s += 1 / 60) L.update(grid, s);
                return L.list.length;
            };
            const calmCount = countFor(0);
            const gustCount = countFor(1);
            Game.Wind.gust = realGust;

            // Through real gusts, the cap must hold.
            L.reset();
            let peak = 0;
            L.update(grid, 100);
            for (let s = 100; s < 100 + Game.Wind.GUST_INTERVAL; s += 1 / 60) {
                L.update(grid, s);
                peak = Math.max(peak, L.list.length);
            }

            // Track one leaf: it should drift east and eventually disappear.
            const leaf = L.list[0];
            const startX = leaf ? leaf.x : 0;
            let s = 100 + Game.Wind.GUST_INTERVAL;
            for (let i = 0; i < 30; i++) { s += 1 / 60; L.update(grid, s); }
            const driftedEast = leaf && leaf.x > startX;
            for (let i = 0; i < 60 * 5; i++) { s += 1 / 60; L.update(grid, s); }
            const leafGone = !L.list.includes(leaf);

            // Changing area clears leaves.
            const otherGrid = grid.map(row => row.slice());
            L.update(otherGrid, s + 0.016);
            const clearedOnAreaChange = L.list.length === 0;

            L.random = savedRandom;
            L.reset();
            return {calmCount, gustCount, peak, max: L.MAX, driftedEast, leafGone, clearedOnAreaChange};
        })();
    `);

    assert(result.calmCount <= 5, `calm air should only drop the odd leaf (got ${result.calmCount})`);
    assert(result.gustCount > result.calmCount * 4 && result.gustCount >= 10,
        `gusts should shake many leaves loose (calm ${result.calmCount}, gust ${result.gustCount})`);
    assert(result.peak <= result.max, 'leaf count should respect the cap');
    assert(result.driftedEast, 'leaves should drift downwind (east)');
    assert(result.leafGone, 'leaves should fade out and be removed');
    assert(result.clearedOnAreaChange, 'leaves should clear when the area changes');
}

function testFireflies() {
    const result = run(`
        (function() {
            const F = Game.Fireflies;
            const savedRandom = F.random;
            let seed = 777;
            F.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

            const forest = [];
            const field = [];
            for (let y = 0; y < 17; y++) {
                forest[y] = []; field[y] = [];
                for (let x = 0; x < 25; x++) {
                    // Streams every 8 columns keep the whole forest near water; the field is dry.
                    forest[y][x] = x % 8 === 4 ? Tile.water() : (x + y) % 3 === 0 ? Tile.tree() : Tile.grass();
                    field[y][x] = (x + y) % 3 === 0 ? Tile.tree() : Tile.grass();
                }
            }
            const simulate = (grid, minutes, secondsLong) => {
                F.reset();
                F.update(grid, 0, minutes);
                for (let s = 0; s < secondsLong; s += 1 / 30) F.update(grid, s, minutes);
                return F.list.length;
            };

            const noon = simulate(forest, 12 * 60, 20);

            // Arriving on a screen at night: the fireflies are already out,
            // and visible within a moment (not all fading in from zero).
            const PEAK = 21 * 60 + 30;
            F.reset();
            F.update(forest, 0, PEAK);
            const onArrival = F.list.length;
            const expectedOnArrival = F.targetCount(F.treesIn(forest), PEAK);
            const visibleOnArrival = F.list.filter(f => f.age >= 1.5).length;

            const peakCount = simulate(forest, PEAK, 20);

            // Over a few minutes the fireflies move around: most eligible trees get a turn.
            const visited = new Set();
            F.reset();
            for (let t = 0; t < 240; t += 1 / 30) {
                F.update(forest, t, PEAK);
                for (const f of F.list) visited.add(f.homeX + ',' + f.homeY);
            }
            const coverage = visited.size / F.treesIn(forest).length;
            simulate(forest, PEAK, 20);

            // While it's dark: they stay on the map and near their home tree.
            let inBounds = true, nearHome = true;
            for (const f of F.list) {
                if (f.x < 0 || f.y < 0 || f.x > 25 * 32 || f.y > 17 * 32) inBounds = false;
                if (Math.hypot(f.x - f.homeX, f.y - f.homeY) > (F.HOME_RANGE + 1.5) * 32) nearHome = false;
            }

            // They blink: dark most of the time, bright now and then.
            const f0 = {period: 3, blinkOffset: 0.4, age: 6, life: 20};
            let litFrames = 0, frames = 0, peak = 0;
            for (let s = 30; s < 40; s += 1 / 30) {
                const g = F.glow(f0, s);
                frames++; if (g > 0.05) litFrames++; peak = Math.max(peak, g);
            }
            const blinks = peak > 0.9 && litFrames / frames < 0.5 && litFrames > 0;

            // After midnight the swarm dwindles away.
            let s = 20;
            for (; s < 30; s += 1 / 30) F.update(forest, s, 1 * 60 + 30);
            const lateNight = F.list.length;

            const noWater = simulate(field, PEAK, 20);

            // Each tree counts the water tiles within 4 tiles. A one-tile pond
            // with trees 1-5 tiles away: the four in range count 1 each.
            const pond = [];
            for (let y = 0; y < 17; y++) { pond[y] = []; for (let x = 0; x < 25; x++) pond[y][x] = Tile.grass(); }
            pond[8][2] = Tile.water();
            for (const d of [1, 2, 3, 4, 5]) pond[8][2 + d] = Tile.tree();
            F.reset();
            const pondTrees = F.treesIn(pond);
            const pondWeights = pondTrees.map(t => t.weight);
            // A lake down the left edge, trees in every column right of it:
            // trees nearer the shore see more water and are picked more often.
            const lake = [];
            for (let y = 0; y < 17; y++) { lake[y] = []; for (let x = 0; x < 25; x++) lake[y][x] = x < 3 ? Tile.water() : Tile.tree(); }
            F.reset();
            const lakeTrees = F.treesIn(lake);
            const lakeWeights = [3, 4, 5, 6, 7].map(x => (lakeTrees.find(t => t.x === x && t.y === 8) || {weight: 0}).weight);
            const homes = [0, 0, 0, 0, 0];
            for (let i = 0; i < 20000; i++) {
                const t = F.pickTree(lakeTrees);
                if (t.x <= 7) homes[t.x - 3]++;
            }
            const water = {pondDistances: pondTrees.map(t => t.x - 2), pondWeights, lakeWeights, homes};
            const A = (h, m) => F.activity(h * 60 + m);
            const S = Game.Clock.sunset();
            const afterSunset = (m) => F.activity((S + m) % (24 * 60));
            const activity = {
                noon: A(12, 0), beforeSunset: afterSunset(-15), justAfterSunset: afterSunset(10),
                twilight: afterSunset(30), peakStart: afterSunset(45), peakEnd: afterSunset(150),
                midnight: afterSunset(240), oneAm: afterSunset(300), preDawn: A(4, 30), dawn: A(6, 0)
            };

            F.random = savedRandom;
            F.reset();
            return {onArrival, expectedOnArrival, visibleOnArrival, noon, peakCount, inBounds, nearHome, blinks, lateNight, noWater, water, coverage, activity, max: F.MAX};
        })();
    `);

    assert(result.noon === 0, 'there should be no fireflies at midday');
    assert(result.expectedOnArrival >= 10 && result.onArrival === result.expectedOnArrival,
        `entering a screen at night should show its fireflies immediately (got ${result.onArrival}/${result.expectedOnArrival})`);
    assert(result.visibleOnArrival === result.onArrival, 'fireflies on a new screen should not all be fading in');
    assert(result.peakCount >= 10 && result.peakCount <= result.max, `fireflies should gather around trees in the evening (got ${result.peakCount})`);
    assert(result.coverage > 0.6, `fireflies should move between trees over time, not stay in the same few (visited ${Math.round(result.coverage * 100)}%)`);
    assert(result.inBounds, 'fireflies should stay on the map');
    assert(result.nearHome, 'fireflies should stay near their tree');
    assert(result.blinks, 'fireflies should blink rather than glow constantly');
    assert(result.lateNight === 0, `fireflies should be gone in the small hours (got ${result.lateNight})`);
    assert(result.noWater === 0, 'trees with no water nearby should have no fireflies');
    const wt = result.water;
    assert(JSON.stringify(wt.pondDistances) === '[1,2,3,4]', `only trees within 4 tiles of water should host fireflies (got ${wt.pondDistances})`);
    assert(wt.pondWeights.every(w => w === 1), `a tree's weight should be the water tiles within 4 tiles (got ${wt.pondWeights})`);
    const lw = wt.lakeWeights, hm = wt.homes;
    assert(lw[0] > lw[1] && lw[1] > lw[2] && lw[2] > lw[3] && lw[3] > 0 && lw[4] === 0,
        `trees nearer a lake should count more water, none beyond 4 tiles (got ${lw})`);
    assert(hm[0] > hm[1] && hm[1] > hm[2] && hm[2] > hm[3] && hm[4] === 0,
        `fireflies should pick trees with more water nearby more often (got ${hm})`);
    const a = result.activity;
    assert(a.noon === 0 && a.beforeSunset === 0 && a.justAfterSunset === 0, 'fireflies should wait until a little after sunset');
    assert(a.twilight > 0 && a.twilight < 1, 'fireflies should come out gradually during twilight');
    assert(a.peakStart === 1 && a.peakEnd === 1, 'the full swarm should be out from 45 minutes to 2.5 hours after sunset');
    assert(a.midnight > 0 && a.midnight < 0.3, 'only a few stragglers should remain four hours after sunset');
    assert(a.oneAm === 0 && a.preDawn === 0 && a.dawn === 0, 'fireflies should be gone five hours after sunset and absent at dawn');
}

function testScreenSeams() {
    const result = run(`
        (function() {
            const saved = {
                seed: Game.world.overworldSeed, sections: Game.world.overworldSections, edges: Game.world.overworldEdges,
                grid: Game.world.grid, section: Game.world.overworldSection, area: Game.state.area,
                dungeons: Game.world.dungeons, rooms: Game.world.rooms
            };
            const blocked = (t) => t.special === 'tree' || t.special === 'rock';
            const around = [];
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) around.push({x: -2 + dx, y: -1 + dy}); // land near the start (far out is ocean)
            const visit = (order) => {
                Game.world.overworldSections = {};
                Game.world.overworldEdges = {};
                Game.world.dungeons = {};
                const grids = {};
                for (const s of order) {
                    Game.Areas.loadOverworldSection(s);
                    grids[s.x + ',' + s.y] = Game.world.grid;
                }
                return grids;
            };
            let mismatches = 0, pairs = 0, matchedBlocked = 0, sameEitherOrder = true;
            for (const seed of [11, 2024, 98765, 4242424]) {
                Game.world.overworldSeed = seed;
                const a = visit(around);
                const b = visit(around.slice().reverse());
                for (const key of Object.keys(a)) {
                    const flat = (g) => g.map(r => r.map(t => t.special || '.').join('')).join('/');
                    if (flat(a[key]) !== flat(b[key])) sameEitherOrder = false;
                }
                const W = Game.config.DUNGEON_WIDTH, H = Game.config.DUNGEON_HEIGHT;
                for (const s of around) {
                    const g = a[s.x + ',' + s.y];
                    const right = a[(s.x + 1) + ',' + s.y], below = a[s.x + ',' + (s.y + 1)];
                    if (right) for (let y = 0; y < H; y++) {
                        pairs++;
                        if (blocked(g[y][W - 1]) !== blocked(right[y][0])) mismatches++;
                        else if (blocked(g[y][W - 1])) matchedBlocked++;
                    }
                    if (below) for (let x = 0; x < W; x++) {
                        pairs++;
                        if (blocked(g[H - 1][x]) !== blocked(below[0][x])) mismatches++;
                        else if (blocked(g[H - 1][x])) matchedBlocked++;
                    }
                }
            }
            Game.world.overworldSeed = saved.seed; Game.world.overworldSections = saved.sections; Game.world.overworldEdges = saved.edges;
            Game.world.grid = saved.grid; Game.world.overworldSection = saved.section; Game.state.area = saved.area;
            Game.world.dungeons = saved.dungeons; Game.world.rooms = saved.rooms;
            return {mismatches, pairs, matchedBlocked, sameEitherOrder,
                outcomes: [Game.OverworldGen.seamOutcome('tree', 'open', 0.1), Game.OverworldGen.seamOutcome('open', 'tree', 0.1), Game.OverworldGen.seamOutcome('tree', 'open', 0.9),
                    Game.OverworldGen.seamOutcome('open', 'rock', 0.9), Game.OverworldGen.seamOutcome('tree', 'fixed', 0.1), Game.OverworldGen.seamOutcome('rock', 'tree', 0.5)]};
        })();
    `);
    assert(result.pairs > 0 && result.mismatches === 0,
        `facing tiles across a screen edge should both be blocked or both open (${result.mismatches} of ${result.pairs} disagree)`);
    assert(result.matchedBlocked > 0, 'trees and rocks should still reach screen edges, matched on both sides');
    assert(result.sameEitherOrder, 'screens should come out the same whichever neighbour is visited first');
    assert(JSON.stringify(result.outcomes) === JSON.stringify(['tree', 'tree', 'open', 'open', 'open', 'rock']),
        `a lone tree or rock at a seam should be matched or cleared, and cleared when facing water (got ${result.outcomes})`);
}

function testForestChunks() {
    const result = run(`
        (function() {
            if (Game.state.area !== 'overworld') Game.Areas.exitDungeon();
            Game.world.forestPath = [];
            Game.world.forestSections = {};
            Game.world.overworldTransition = null;
            Game.Areas.loadOverworldSection({x: 0, y: 0});

            const W = Game.config.DUNGEON_WIDTH;
            const H = Game.config.DUNGEON_HEIGHT;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const origin = Game.world.overworldSections['0,0'];

            // A tree with open grass to its west, in the middle of the section.
            const tx = 12, ty = 8;
            Game.world.grid[ty][tx] = Tile.tree();
            Game.world.grid[ty][tx - 1] = Tile.grass();
            p.x = tx - 1; p.y = ty;
            Game.Systems.Movement.handleMove(Game.world.playerEid, tx, ty);
            Game.world.overworldTransition = null;

            const depth1 = Game.Forest.depth();
            const grid1 = Game.world.grid;
            const size1 = {w: grid1[0].length, h: grid1.length};
            const enteredWestEdge = p.x === 0 && grid1[p.y][p.x].walkable;
            const overworldUntouched = Game.world.overworldSections['0,0'][ty][tx].special === 'tree';
            grid1[2][2] = Tile.specialFloor([1, 2, 3]);

            // Go one level deeper through a tree inside the chunk.
            Game.world.grid[p.y][1] = Tile.tree();
            Game.Systems.Movement.handleMove(Game.world.playerEid, 1, p.y);
            Game.world.overworldTransition = null;
            const depth2 = Game.Forest.depth();
            const size2 = {w: Game.world.grid[0].length, h: Game.world.grid.length};

            // Walk back out west: depth 2 -> depth 1, beside the inner tree (x=0).
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);
            Game.world.overworldTransition = null;
            const backToDepth1 = Game.Forest.depth() === 1 && p.x === 0;
            const markerKept = Game.world.grid[2][2].color[0] === 1;

            // Walk west again: leaves the chunk and lands beside the original tree.
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);
            Game.world.overworldTransition = null;
            const emerged = Game.Forest.depth() === 0 &&
                Game.world.overworldSection.x === 0 && Game.world.overworldSection.y === 0 &&
                p.x === tx - 1 && p.y === ty;

            // Re-entering the same tree restores the same chunk.
            Game.Systems.Movement.handleMove(Game.world.playerEid, tx, ty);
            Game.world.overworldTransition = null;
            const persisted = Game.Forest.depth() === 1 && Game.world.grid[2][2].color[0] === 1;
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);
            Game.world.overworldTransition = null;

            // Depth limit.
            Game.world.forestPath = [{key: 'a', treeX: 1, treeY: 1}, {key: 'b', treeX: 1, treeY: 1},
                {key: 'c', treeX: 1, treeY: 1}, {key: 'd', treeX: 1, treeY: 1}];
            const blockedAtMax = Game.Forest.enter(1, 1, 1, 0) === false;
            Game.world.forestPath = [];
            Game.Areas.loadOverworldSection({x: 0, y: 0});

            return {
                depth1, size1, enteredWestEdge, overworldUntouched, depth2, size2,
                backToDepth1, markerKept, emerged, persisted, blockedAtMax,
                sizes: [1, 2, 3, 4].map(d => Game.Forest.sizeForDepth(d)),
                W, H
            };
        })();
    `);

    assert(result.depth1 === 1, 'walking into a tree should enter a forest chunk');
    assert(result.size1.w === result.W && result.size1.h === result.H, 'the first forest level should be full size');
    assert(result.enteredWestEdge, 'player should arrive on a walkable tile at the edge they walked in from');
    assert(result.overworldUntouched, 'entering a forest should not overwrite the overworld section');
    assert(result.depth2 === 2 && result.size2.w < result.size1.w && result.size2.h < result.size1.h,
        'trees inside a forest should lead to a smaller, deeper chunk');
    assert(result.backToDepth1, 'walking off a deeper chunk should return beside its tree');
    assert(result.markerKept, 'forest chunks should keep their changes');
    assert(result.emerged, 'walking off the first chunk should return to the overworld beside the tree');
    assert(result.persisted, 're-entering a tree should restore the same chunk');
    assert(result.blockedAtMax, 'forests should not go deeper than the maximum depth');
    assert(result.sizes.every(s => s.width % 2 === 1 && s.height % 2 === 1 && s.width >= 3 && s.height >= 3),
        'forest chunk sizes should be odd and at least 3x3');
}

function testOverworldWaterAndBridgeShapes() {
    const result = run(`
        (function() {
            Game.Areas.loadOverworldSection({x: 0, y: 0});

            let isolatedWater = 0;
            let invalidBridges = 0;
            let wideBridgeComponents = 0;
            let bridgeComponents = 0;
            const visitedBridge = new Set();

            function isWaterLike(x, y) {
                if (!inBounds(x, y)) return false;
                const special = Game.world.grid[y][x].special;
                return special === 'water' || special === 'ocean';
            }

            function isLandLike(x, y) {
                return inBounds(x, y) && !isWaterLike(x, y) &&
                    Game.world.grid[y][x].special !== 'bridge';
            }

            function isBridgeApproach(x, y) {
                return inBounds(x, y) &&
                    Game.world.grid[y][x].walkable &&
                    !isWaterLike(x, y) &&
                    Game.world.grid[y][x].special !== 'bridge' &&
                    Game.world.grid[y][x].special !== 'dungeonEntrance';
            }

            function isBridge(x, y) {
                return inBounds(x, y) && Game.world.grid[y][x].special === 'bridge';
            }

            for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
                for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                    const special = Game.world.grid[y][x].special;
                    if (special === 'water') {
                        let adjacentWater = 0;
                        for (const dir of [[1,0], [-1,0], [0,1], [0,-1]]) {
                            if (isWaterLike(x + dir[0], y + dir[1])) adjacentWater++;
                        }
                        if (adjacentWater === 0) isolatedWater++;
                    }

                    if (special === 'bridge') {
                        let startX = x;
                        let endX = x;
                        while (isBridge(startX - 1, y)) startX--;
                        while (isBridge(endX + 1, y)) endX++;

                        let validSpan = false;
                        if (endX > startX && isBridgeApproach(startX - 1, y) && isBridgeApproach(endX + 1, y)) {
                            validSpan = true;
                            for (let bx = startX; bx <= endX; bx++) {
                                if (!isWaterLike(bx, y - 1) || !isWaterLike(bx, y + 1)) validSpan = false;
                            }
                        }

                        let startY = y;
                        let endY = y;
                        while (isBridge(x, startY - 1)) startY--;
                        while (isBridge(x, endY + 1)) endY++;

                        if (endY > startY && isBridgeApproach(x, startY - 1) && isBridgeApproach(x, endY + 1)) {
                            validSpan = true;
                            for (let by = startY; by <= endY; by++) {
                                if (!isWaterLike(x - 1, by) || !isWaterLike(x + 1, by)) validSpan = false;
                            }
                        }

                        if (!validSpan) invalidBridges++;
                    }

                    if (special === 'bridge') {
                        const key = x + ',' + y;
                        if (!visitedBridge.has(key)) {
                            bridgeComponents++;
                            const stack = [{x, y}];
                            const cells = [];
                            visitedBridge.add(key);

                            while (stack.length > 0) {
                                const current = stack.pop();
                                cells.push(current);

                                for (const dir of [[1,0], [-1,0], [0,1], [0,-1]]) {
                                    const nx = current.x + dir[0];
                                    const ny = current.y + dir[1];
                                    const nkey = nx + ',' + ny;
                                    if (!isBridge(nx, ny) || visitedBridge.has(nkey)) continue;
                                    visitedBridge.add(nkey);
                                    stack.push({x: nx, y: ny});
                                }
                            }

                            const xs = cells.map(cell => cell.x);
                            const ys = cells.map(cell => cell.y);
                            const width = Math.max(...xs) - Math.min(...xs) + 1;
                            const height = Math.max(...ys) - Math.min(...ys) + 1;
                            if (width > 1 && height > 1) wideBridgeComponents++;
                        }
                    }
                }
            }

            return {isolatedWater, invalidBridges, wideBridgeComponents, bridgeComponents};
        })();
    `);

    assert(result.isolatedWater === 0, 'overworld should not generate 1x1 water puddles');
    assert(result.invalidBridges === 0, 'bridges should be one tile wide and connect land across water');
    assert(result.wideBridgeComponents === 0, 'bridges should not become multi-row or multi-column blobs');
    assert(result.bridgeComponents <= 1, 'overworld chunks should have at most one bridge');
}

function testCombatDamageEvent() {
    const result = run(`
        (function() {
            let damageEvents = 0;
            let lastAmount = 0;
            const unsubscribe = Game.Events.on('combat.damage', function(event) {
                damageEvents++;
                lastAmount = event.amount;
            }, {scope: 'session'});

            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const targetId = Game.ECS.createEntity();
            Game.ECS.addComponent(targetId, 'position', {x: ppos.x, y: ppos.y});
            Game.ECS.addComponent(targetId, 'health', {hp: 999, maxHp: 999});
            Game.ECS.addComponent(targetId, 'descriptor', {name: 'Training Dummy', glyph: 'd', color: 'gray'});
            Game.ECS.addComponent(targetId, 'blocker', {passable: false});

            Game.Systems.Combat.handleAttack(Game.world.playerEid, targetId);
            unsubscribe();

            return {
                damageEvents,
                lastAmount,
                remainingHp: Game.ECS.getComponent(targetId, 'health').hp
            };
        })();
    `);

    assert(result.damageEvents === 1, 'combat attacks should emit one combat.damage event');
    assert(result.lastAmount > 0, 'combat.damage should include a positive damage amount');
    assert(result.remainingHp < 999, 'combat attack should still apply damage');
}

function testItemCreatedEvent() {
    const result = run(`
        (function() {
            let createdEvents = 0;
            let createdName = null;
            const unsubscribe = Game.Events.on('item.created', function(event) {
                createdEvents++;
                createdName = event.item && event.item.name;
            }, {scope: 'session'});

            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const itemId = Game.Items.create('potion', ppos.x, ppos.y);
            unsubscribe();

            return {
                createdEvents,
                createdName,
                hasItem: !!Game.ECS.getComponent(itemId, 'item')
            };
        })();
    `);

    assert(result.createdEvents === 1, 'Game.Items.create should emit one item.created event');
    assert(result.createdName === 'Healing Potion', 'item.created should include item data');
    assert(result.hasItem, 'Game.Items.create should still create an item entity');
}

function testItemTaxonomy() {
    const result = run(`
        (function() {
            const items = Object.values(Game.Items.registry);
            const permanentNonRelics = items
                .filter(item => item.effect === 'permanentBoost' && item.kind !== 'relic')
                .map(item => item.name);
            const relicsWithoutPermanent = items
                .filter(item => item.kind === 'relic' && item.effect !== 'permanentBoost')
                .map(item => item.name);

            return {
                permanentNonRelics,
                relicsWithoutPermanent,
                potionKinds: [
                    'potion', 'minorHeal', 'megaHeal', 'speed', 'ironSkin',
                    'fleetfoot', 'clarity', 'antidote', 'mending'
                ].map(id => Game.Items.dataFor(id).kind),
                elixirKinds: [
                    'strength', 'berserkerRage', 'focusElixir',
                    'graceElixir', 'titanElixir', 'guardianElixir', 'glassFury'
                ].map(id => Game.Items.dataFor(id).kind),
                scrollKinds: [
                    'scroll', 'scrollGreaterLight', 'scrollHaste',
                    'scrollMapping', 'scrollDetection', 'scrollBlink',
                    'scrollSilence', 'scrollWarding'
                ].map(id => Game.Items.dataFor(id).kind),
                relicKinds: [
                    'vitality', 'vision', 'powerStone', 'eyeOfTruth',
                    'heartRelic', 'lensRelic', 'bladeRelic',
                    'featherRelic', 'coinRelic', 'scholarRelic'
                ].map(id => Game.Items.dataFor(id).kind),
                bombKinds: ['bomb', 'bigBomb'].map(id => Game.Items.dataFor(id).kind)
            };
        })();
    `);

    assert(result.permanentNonRelics.length === 0, 'only relics should use permanentBoost');
    assert(result.relicsWithoutPermanent.length === 0, 'all relics should be permanent upgrades');
    assert(result.potionKinds.every(kind => kind === 'potion'), 'potion IDs should be kind=potion');
    assert(result.elixirKinds.every(kind => kind === 'elixir'), 'elixir IDs should be kind=elixir');
    assert(result.scrollKinds.every(kind => kind === 'scroll'), 'scroll IDs should be kind=scroll');
    assert(result.relicKinds.every(kind => kind === 'relic'), 'relic IDs should be kind=relic');
    assert(result.bombKinds.every(kind => kind === 'bomb'), 'bomb IDs should be kind=bomb');
}

function testNewItemEffects() {
    const result = run(`
        (function() {
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            const status = Game.ECS.getComponent(Game.world.playerEid, 'status');
            const stats = Game.ECS.getComponent(Game.world.playerEid, 'stats');
            const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
            const vision = Game.ECS.getComponent(Game.world.playerEid, 'vision');
            const before = {
                accuracy: stats.accuracy,
                evasion: stats.evasion,
                agility: stats.agility,
                strength: stats.strength,
                maxHp: hp.maxHp,
                vision: vision.radius,
                goldMultiplier: Game.state.goldMultiplier,
                xpMultiplier: Game.state.xpMultiplier
            };

            function use(id) {
                inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor(id))));
                return Game.Items.useInventoryItem(inv.items.length - 1);
            }

            const used = {
                ironSkin: use('ironSkin'),
                mending: use('mending'),
                focus: use('focusElixir'),
                grace: use('graceElixir'),
                guardian: use('guardianElixir'),
                glassFury: use('glassFury'),
                blink: use('scrollBlink'),
                warding: use('scrollWarding'),
                coin: use('coinRelic'),
                scholar: use('scholarRelic'),
                feather: use('featherRelic')
            };

            return {
                used,
                damageReductionBoost: status.damageReductionBoost,
                regenBoost: status.regenBoost,
                accuracyDelta: stats.accuracy - before.accuracy,
                evasionDelta: stats.evasion - before.evasion,
                agilityDelta: stats.agility - before.agility,
                strengthDelta: stats.strength - before.strength,
                maxHpDelta: hp.maxHp - before.maxHp,
                wardingBoost: status.wardingBoost,
                goldMultiplier: Game.state.goldMultiplier,
                xpMultiplier: Game.state.xpMultiplier
            };
        })();
    `);

    assert(Object.values(result.used).every(Boolean), 'new representative items should be usable');
    assert(result.damageReductionBoost > 0, 'Iron Skin should set damage reduction');
    assert(result.regenBoost > 0, 'Mending should set regeneration');
    assert(result.accuracyDelta >= 3, 'Focus should increase accuracy');
    assert(result.evasionDelta >= 0, 'Grace/Glass Fury/Feather combined should not break evasion');
    assert(result.agilityDelta >= 2, 'Feather/Grace should increase agility');
    assert(result.strengthDelta >= 12, 'Glass Fury should increase strength');
    assert(result.maxHpDelta >= 20, 'Guardian should increase max HP temporarily');
    assert(result.wardingBoost > 0, 'Warding should set warding status');
    assert(result.goldMultiplier > 1, 'Coin Relic should increase gold multiplier');
    assert(result.xpMultiplier > 1, 'Scholar Relic should increase XP multiplier');
}

function testMonsterCreatedEvent() {
    const result = run(`
        (function() {
            let createdEvents = 0;
            let createdName = null;
            const unsubscribe = Game.Events.on('monster.created', function(event) {
                createdEvents++;
                createdName = event.descriptor && event.descriptor.name;
            }, {scope: 'session'});

            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const monsterId = Game.Monsters.createFromData(Game.Monsters.dataFor('slime'), ppos.x, ppos.y);
            unsubscribe();

            return {
                createdEvents,
                createdName,
                hasAi: !!Game.ECS.getComponent(monsterId, 'ai')
            };
        })();
    `);

    assert(result.createdEvents === 1, 'Game.Monsters.createFromData should emit one monster.created event');
    assert(result.createdName === 'Green Slime', 'monster.created should include descriptor data');
    assert(result.hasAi, 'Game.Monsters.createFromData should still create an AI entity');
}

function testFallFoliage() {
    const result = run(`
        (function() {
            const F = Game.Foliage;
            const start = Game.Astro.START_DATE;
            const dayOf = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(start.year, start.month - 1, start.day)) / 86400000);
            const year = start.year + 1;
            const trees = [];
            for (let i = 0; i < 300; i++) trees.push(F.genes(i * 2.3, i * 1.7, i, 99));
            const share = (m, d, test) => trees.filter(g => test(F.state(dayOf(year, m, d) + 0.5, g), g)).length / trees.length;

            const season = F.season(dayOf(year, 8, 1));
            const peakDate = (name) => season.species[name].peak;   // days after Aug 1

            const genesA = F.genes(10, 20, 10, 20), genesB = F.genes(10, 20, 10, 20);

            // Trees know which grid they belong to.
            if (Game.state.area !== 'overworld') Game.Areas.exitDungeon();
            Game.world.forestPath = [];
            Game.world.overworldTransition = null;
            Game.Areas.loadOverworldSection({x: 0, y: 0});
            const grid = Game.world.grid;
            let tx = -1, ty = -1;
            for (let y = 0; y < grid.length && tx < 0; y++) for (let x = 0; x < grid[0].length; x++) if (grid[y][x].special === 'tree') { tx = x; ty = y; break; }
            const sameTree = tx < 0 || F.treeAt(grid, tx, ty) === F.treeAt(grid, tx, ty);
            const strangerUnknown = F.treeAt(grid.map(r => r.slice()), 0, 0) === null;
            const cloneSame = tx < 0 || F.treeAt(Game.Areas.cloneGrid(grid), tx, ty) === F.treeAt(grid, tx, ty);

            // Screen slides: both sides are copies, and must show the same trees as the grids they copy.
            const genesOf = (g) => {
                const out = [];
                for (let y = 0; y < g.length; y++) for (let x = 0; x < g[0].length; x++) if (g[y][x].special === 'tree') out.push(F.treeAt(g, x, y));
                return out;
            };
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const W = Game.config.DUNGEON_WIDTH;
            // Cross where the right edge is open land: its seam partner is open too.
            let crossY = -1;
            for (let y = 1; y < Game.world.grid.length - 1 && crossY < 0; y++) {
                if (Game.OverworldGen.seamKind(Game.world.grid[y][W - 1]) === 'open') crossY = y;
            }
            const before = genesOf(Game.world.grid);
            p.x = W - 1; p.y = crossY;
            Game.Systems.Movement.handleMove(Game.world.playerEid, W, crossY);
            const slide = Game.world.overworldTransition;
            const slideOk = !!slide && slide.fromGrid.place && slide.toGrid.place &&
                JSON.stringify(genesOf(slide.fromGrid)) === JSON.stringify(before) &&
                JSON.stringify(genesOf(slide.toGrid)) === JSON.stringify(genesOf(Game.world.grid)) &&
                genesOf(slide.fromGrid).every(g => g !== null);
            Game.world.overworldTransition = null;

            // Into a forest chunk: the slide's far side is the chunk, with its own place.
            const g2 = Game.world.grid;
            g2[8][12] = Tile.tree(); g2[8][11] = Tile.grass();
            p.x = 11; p.y = 8;
            Game.Systems.Movement.handleMove(Game.world.playerEid, 12, 8);
            const fslide = Game.world.overworldTransition;
            const forestOk = !!fslide && fslide.toGrid.place && fslide.toGrid.place.kind === 'forest' &&
                fslide.fromGrid.place && fslide.fromGrid.place.kind === 'overworld' &&
                JSON.stringify(genesOf(fslide.toGrid)) === JSON.stringify(genesOf(Game.world.grid));
            Game.world.overworldTransition = null;
            Game.world.forestPath = [];
            Game.Areas.loadOverworldSection({x: 0, y: 0});

            // A source with rate 0 (a bare tree) drops no leaves.
            const L = Game.Leaves;
            const forest = [];
            for (let y = 0; y < 10; y++) { const row = []; for (let x = 0; x < 10; x++) row.push({special: 'tree'}); forest.push(row); }
            L.reset();
            L.source = () => ({rate: 0, colors: null});
            L.update(forest, 0, 1);
            for (let i = 1; i <= 120; i++) { Game.Wind.drive(i / 60, 1, 0, 1, 1.5); L.update(forest, i / 60, 1); }
            const bareLeaves = L.list.length;

            // Leaves start on the sprite's leaf pixels, in their colours; none from an empty sprite.
            const run = (source) => {
                let r = 7;
                L.random = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
                L.reset();
                L.source = source;
                L.update(forest, 0, 0);
                const seen = new Set();
                let spawned = 0, onPixel = true, colourOk = true;
                for (let i = 1; i <= 3600; i++) {
                    Game.Wind.drive(i / 60, 1, 0, 1, 1.5);
                    L.update(forest, i / 60, 0);
                    for (const l of L.list) {
                        if (seen.has(l)) continue;
                        seen.add(l);
                        spawned++;
                        const T = Game.config.TILE_SIZE;
                        const px = ((l.x / T) % 1) * 32, py = ((l.y / T) % 1) * 32;
                        const hit = source(forest, 0, 0).leaves.find(p => p[0] === Math.floor(px + 1e-6) && p[1] === Math.floor(py + 1e-6));
                        if (!hit) onPixel = false;
                        else if (l.color.join() !== [hit[2], hit[3], hit[4]].join()) colourOk = false;
                    }
                }
                L.random = Math.random;
                return {spawned, onPixel, colourOk};
            };
            const fullLeaves = [], thirdLeaves = [];
            for (let i = 0; i < 300; i++) fullLeaves.push([4 + (i % 24), 2 + Math.floor(i / 24), 200, 100 + (i % 50), 30]);
            for (let i = 0; i < 100; i++) thirdLeaves.push(fullLeaves[i * 3]);
            const full = run(() => ({rate: 1, leaves: fullLeaves}));
            const third = run(() => ({rate: thirdLeaves.length / fullLeaves.length, leaves: thirdLeaves}));
            const empty = run(() => ({rate: 1, leaves: []}));
            L.source = null;
            L.reset();
            Game.Wind.undrive();

            return {
                julySummer: share(7, 15, st => st.summer),
                sep1Summer: share(9, 1, st => st.summer),
                oct15Coloured: share(10, 15, st => !st.summer && st.stage <= 1),
                nov25BareNonMarcescent: share(11, 25, (st, g) => g.marcescent || st.bare),
                marcescentHold: trees.filter(g => g.marcescent).every(g => { const st = F.state(dayOf(year, 12, 20), g); return st.stage === 2 && st.wither > 0.5; }),
                anyMarcescent: trees.some(g => g.marcescent),
                maplePeak: peakDate('sugarMaple'),
                redMaplePeak: peakDate('redMaple'),
                oakPeak: peakDate('oak'),
                deterministic: JSON.stringify(genesA) === JSON.stringify(genesB),
                rampGreen: JSON.stringify(F.rampAt(0)) === JSON.stringify(F.RAMPS.green),
                rampGold: JSON.stringify(F.rampAt(1)) === JSON.stringify(F.RAMPS.gold),
                grassJuly: F.grassFade(dayOf(year, 7, 15)),
                grassDec: F.grassFade(dayOf(year, 12, 5)),
                sameTree, strangerUnknown, cloneSame, slideOk, forestOk, bareLeaves, full, third, empty
            };
        })()
    `);
    assert(result.julySummer === 1, 'Every tree should be in summer leaf in mid-July');
    assert(result.sep1Summer > 0.95, 'Almost no trees should have turned by Sep 1');
    assert(result.oct15Coloured > 0.5, 'Most trees should show fall colour with leaves on in mid-October');
    assert(result.nov25BareNonMarcescent > 0.95, 'Trees other than marcescent oaks should be bare by late November');
    assert(result.anyMarcescent && result.marcescentHold, 'Marcescent oaks should keep withered leaves into winter');
    // Days after Aug 1: Oct 1 = 61.
    assert(result.maplePeak >= 61 && result.maplePeak <= 85, 'Sugar maples should reach full colour in October (got day ' + result.maplePeak + ')');
    assert(result.redMaplePeak < result.oakPeak && result.maplePeak < result.oakPeak, 'Maples should peak before oaks');
    assert(result.deterministic, 'A tree\'s traits should depend only on where it stands');
    assert(result.rampGreen && result.rampGold, 'Colour positions 0 and 1 should be the green and gold ramps');
    assert(result.grassJuly === 0 && result.grassDec > 0.6, 'Grass should be green in July and dormant by December');
    assert(result.sameTree, 'treeAt should return the same tree each time');
    assert(result.strangerUnknown, 'A grid with no place should have no tree identities');
    assert(result.cloneSame, 'A copy of a grid should show the same trees');
    assert(result.slideOk, 'Both sides of an overworld screen slide should show the same trees as before and after');
    assert(result.forestOk, 'Entering a forest should slide from the overworld grid to the chunk, each with its own trees');
    assert(result.bareLeaves === 0, 'A bare tree (leaf rate 0) should drop no leaves');
    assert(result.empty.spawned === 0, 'A sprite with no leaf pixels should drop no leaves');
    assert(result.full.spawned > 20 && result.full.onPixel && result.full.colourOk, "Falling leaves should start on the sprite's leaf pixels, in their colours");
    const ratio = result.third.spawned / result.full.spawned;
    assert(ratio > 0.2 && ratio < 0.5, 'A sprite with a third of the leaves should drop about a third as many (got ' + ratio.toFixed(2) + ')');
}

function testStartBedrollReachable() {
    const result = run(`
        (function() {
            const stuck = [];
            const seeds = new Set();
            for (let i = 0; i < 40; i++) {
                Game.Controller.initGame();
                seeds.add(Game.world.overworldSeed);
                const grid = Game.world.grid;
                const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
                const roll = Game.ECS.getEntitiesWith(['item', 'position'])
                    .find(e => Game.ECS.getComponent(e, 'item').effect === 'sleep');
                const b = Game.ECS.getComponent(roll, 'position');
                const seen = new Set([p.x + ',' + p.y]);
                const queue = [[p.x, p.y]];
                let found = false;
                while (queue.length && !found) {
                    const [x, y] = queue.shift();
                    if (x === b.x && y === b.y) { found = true; break; }
                    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
                        if (!inBounds(nx, ny) || seen.has(k) || !grid[ny][nx].walkable) continue;
                        seen.add(k); queue.push([nx, ny]);
                    }
                }
                if (!found) stuck.push(Game.world.overworldSeed);
            }
            return {stuck, worlds: seeds.size};
        })();
    `);
    assert(result.worlds > 10, 'the reachability check should cover many worlds (got ' + result.worlds + ')');
    assert(result.stuck.length === 0, 'the start bedroll should always be reachable (stuck in worlds ' + result.stuck + ')');
}

function testBedroll() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const W = Game.Areas;
            const bedrolls = () => Game.ECS.getEntitiesWith(['item', 'position'])
                .filter(eid => Game.ECS.getComponent(eid, 'item').effect === 'sleep');
            const start = bedrolls();
            const pos = start.length ? Game.ECS.getComponent(start[0], 'position') : null;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const near = pos && Math.abs(pos.x - p.x) + Math.abs(pos.y - p.y) <= 6;
            const onWalkable = pos && Game.world.grid[pos.y][pos.x].walkable;

            // It stays on the first screen when the player travels away and back.
            W.saveCurrentOverworldSection();
            W.loadOverworldSection({x: 1, y: 0});
            const awayCount = bedrolls().length;
            W.saveCurrentOverworldSection();
            W.loadOverworldSection({x: 0, y: 0});
            const backCount = bedrolls().length;

            // Pick it up and sleep with it.
            const b = bedrolls()[0];
            const bp = Game.ECS.getComponent(b, 'position');
            Game.Items.pickupAt(bp.x, bp.y);
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            const index = inv.items.findIndex(item => item.effect === 'sleep');
            // Finding it explains it, once.
            const noticeScreen = Game.Screens.find('notice');
            const pages = noticeScreen ? noticeScreen.pages : [];
            const notice = {mode: Game.Screens.name(), pageCount: pages.length, title: pages[0] && pages[0].title,
                mentionsNight: !!(pages[0] && pages[0].lines.join(' ').match(/night/)),
                mentionsStorm: !!(pages[0] && pages[0].lines.join(' ').match(/storm/))};
            Game.Screens.reset('game');
            Game.Items.create('bedroll', bp.x, bp.y);
            Game.Items.pickupAt(bp.x, bp.y);
            notice.again = Game.Screens.is('notice');
            inv.items.splice(inv.items.findIndex((item, i) => item.effect === 'sleep' && i !== index), 1);

            // Make camp beside the player only when the test wants it.
            const grid = Game.world.grid;
            const ring = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
                .filter(([dx, dy]) => inBounds(p.x + dx, p.y + dy));
            const setRing = (make) => ring.forEach(([dx, dy]) => { grid[p.y + dy][p.x + dx] = make(); });
            setRing(Tile.grass);

            Game.Weather.force = 0;   // clear skies
            Game.state.timeMinutes = 12 * 60;
            const dayUse = Game.Items.useInventoryItem(index);
            const dayTime = Game.state.timeMinutes;
            // From the inventory screen: it stays open and shows why.
            const invScreen = Game.Screens.open('inventory');
            invScreen.sel = index;
            invScreen.use();
            const invFail = {mode: Game.Screens.name(), notice: invScreen.notice};
            invScreen.select(1);
            invFail.clearedOnMove = invScreen.notice === null;
            Game.Screens.reset('game');

            // Storm shelter: in the day, in rain, a tree is enough (no water).
            Game.Weather.force = 0.6;
            const stormNoTree = Game.Items.useInventoryItem(index);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.tree();
            const stormUse = Game.Items.useInventoryItem(index);
            const shelter = Game.state.sleep;
            Game.Clock.updateSleep(shelter.startMs + Game.Clock.SLEEP_SECONDS * 1000);
            // Forced rain never clears, so it waits until nightfall.
            const storm = {noTree: stormNoTree, used: stormUse, kind: shelter && shelter.kind,
                endedAtNight: Game.Clock.isNight(), sleeping: Game.Clock.isSleeping()};
            Game.Weather.force = 0.6; Game.state.timeMinutes = 12 * 60;
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.rock();
            storm.rockOnly = Game.Items.useInventoryItem(index);
            Game.state.sleep = null;
            Game.Weather.force = 0;
            setRing(Tile.grass);

            Game.state.timeMinutes = 23 * 60;
            const noCampUse = Game.Items.useInventoryItem(index);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.tree();
            const treeOnlyUse = Game.Items.useInventoryItem(index);
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Tile.water();
            const camp = Game.Camp.campSiteAt(p.x, p.y);
            const noSleepYet = !Game.state.sleep;
            // A rock does as well as a tree for a night camp.
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.rock();
            const rockCamp = Game.Items.useInventoryItem(index) && Game.state.sleep && Game.state.sleep.kind === 'night';
            Game.state.sleep = null;
            Game.state.timeMinutes = 23 * 60;
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.tree();
            const dayBefore = Game.Clock.day();
            const nightUse = Game.Items.useInventoryItem(index);
            // It fast-forwards over SLEEP_SECONDS of real time, not all at once.
            const sleep = Game.state.sleep;
            const startedAt = Game.state.timeMinutes;
            const ms = Game.Clock.SLEEP_SECONDS * 1000;
            const doneEarly = Game.Clock.updateSleep(sleep.startMs + ms / 2);
            const midway = {phase: Game.Clock.phase(), total: Game.Clock.totalMinutes(), sleeping: Game.Clock.isSleeping()};
            const doneEnd = Game.Clock.updateSleep(sleep.startMs + ms);
            const after = {phase: Game.Clock.phase(), minutes: Game.state.timeMinutes, day: Game.Clock.day(),
                sleeping: Game.Clock.isSleeping(), startedAt, midway, doneEarly, doneEnd,
                midwayBetween: midway.total > sleep.from && midway.total < sleep.to};
            const kept = inv.items.some(item => item.effect === 'sleep');

            // Health rises during a night's sleep at a steady rate: 8 hours heals
            // half the missing HP (rounded up), less heals less, more heals more.
            const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
            setRing(Tile.grass);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.tree();
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Tile.water();
            function sleepFrom(minutes, missing) {
                Game.state.timeMinutes = minutes;
                hp.hp = hp.maxHp - missing;
                Game.Items.useInventoryItem(index);
                const sl = Game.state.sleep, ms = Game.Clock.SLEEP_SECONDS * 1000;
                const startHp = hp.hp;
                Game.Clock.updateSleep(sl.startMs + ms / 2);
                Game.Camp.healWhileSleeping(sl, Game.world.playerEid);
                const midHp = hp.hp;
                Game.Clock.updateSleep(sl.startMs + ms);
                Game.Camp.healWhileSleeping(sl, Game.world.playerEid);
                const slept = sl.to - sl.from;
                const r = {slept, healed: hp.hp - startHp, midway: midHp - startHp,
                    expected: Math.min(missing, Math.ceil(missing / 2 * slept / 480 - 1e-9))};
                hp.hp = hp.maxHp;
                return r;
            }
            const heal = {long: sleepFrom(22 * 60, 41), short: sleepFrom(5 * 60 + 30, 41),
                full: sleepFrom(22 * 60, 0), eight: Game.Camp.sleepHealing(41, 8 * 60),
                twelve: Game.Camp.sleepHealing(41, 12 * 60), twenty: Game.Camp.sleepHealing(41, 20 * 60)};

            // The camping-spot badge: a camp site (water + tree), then a plain spot.
            setRing(Tile.grass);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.tree();
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Tile.water();
            const hint = {camp: Game.Camp.campHint(Game.world.playerEid)};
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Tile.grass();
            hint.none = Game.Camp.campHint(Game.world.playerEid);
            Game.state.timeMinutes = 12 * 60; Game.Weather.force = 0.6;
            hint.storm = Game.Camp.campHint(Game.world.playerEid);
            Game.Weather.force = null;

            // Sunset warning: once, in the last half hour of daylight.
            Game.world.messages = [];
            Game.state.sunsetWarnedDay = null;
            Game.state.timeMinutes = Math.round(Game.Clock.sunset()) - 15;
            Game.Controller.checkSunsetWarning();
            Game.Controller.checkSunsetWarning();
            const sunsetWarnings = Game.world.messages.filter(m => /sun is getting low/.test(m.text)).length;

            // Underground there's nowhere to camp.
            Game.state.area = 'dungeon';
            Game.state.timeMinutes = 23 * 60;
            Game.world.messages = [];
            const dungeonUse = Game.Items.useInventoryItem(index);
            const dungeonMsg = (Game.world.messages[Game.world.messages.length - 1] || {}).text || '';
            Game.state.area = 'overworld';

            // Picked up, it's gone from the screen for good.
            W.saveCurrentOverworldSection();
            W.loadOverworldSection({x: 1, y: 0});
            W.saveCurrentOverworldSection();
            W.loadOverworldSection({x: 0, y: 0});
            const leftBehind = bedrolls().length;

            return {startCount: start.length, near, onWalkable, awayCount, backCount, index, notice,
                noCampUse, treeOnlyUse, camp, noSleepYet, storm, rockCamp, invFail,
                hint, sunsetWarnings, dungeonUse, dungeonMsg, heal,
                dayUse, dayTime, nightUse, after, dayBefore, kept, leftBehind};
        })();
    `);

    assert(result.startCount === 1, 'the start screen should have one bedroll (got ' + result.startCount + ')');
    assert(result.near && result.onWalkable, 'the bedroll should lie on open ground near the spawn');
    assert(result.awayCount === 0 && result.backCount === 1, 'ground items should stay on their own screen');
    assert(result.index >= 0, 'the bedroll should be picked up into the inventory');
    assert(result.notice.mode === 'notice' && /Bedroll/.test(result.notice.title) && result.notice.pageCount === 1
        && result.notice.mentionsNight && result.notice.mentionsStorm,
        'picking up the bedroll should open one notice about sleeping at night and storms');
    assert(!result.notice.again, 'the bedroll notice should only show the first time');
    assert(!result.storm.noTree && result.storm.used && result.storm.kind === 'shelter',
        'in a daytime storm, the bedroll should work next to a tree without water');
    assert(result.storm.endedAtNight && !result.storm.sleeping, 'storm shelter should end by nightfall if the storm does not clear');
    assert(!result.storm.rockOnly, 'storm shelter should need a tree, not a rock');
    assert(result.rockCamp, 'at night, water and a rock should make a camp site');
    assert(!result.dayUse && result.dayTime === 12 * 60, 'the bedroll should not work during the day');
    assert(result.invFail.mode === 'inventory' && result.invFail.notice && /daytime/.test(result.invFail.notice.text),
        'a failed use should keep the inventory open and show why in it');
    assert(result.invFail.clearedOnMove, 'moving the selection should clear the inventory message');
    assert(!result.noCampUse && !result.treeOnlyUse && result.noSleepYet,
        'at night the bedroll should need water and a tree or rock beside the player');
    assert(result.camp.tree && result.camp.water, 'a tree and water beside the player should make a camp site');
    assert(result.nightUse && result.after.startedAt === 23 * 60, 'starting to sleep should not jump the clock');
    assert(!result.after.doneEarly && result.after.midway.sleeping && result.after.midwayBetween,
        'halfway through, the clock should be partway to dawn and still sleeping');
    assert(result.after.doneEnd && !result.after.sleeping && result.after.phase === 'day', 'sleeping at night should end at morning');
    assert(result.after.day === result.dayBefore + 1 && result.after.minutes < 9 * 60, 'sleeping from 23:00 should wake around dawn the next day');
    assert(result.kept, 'the bedroll should be kept after sleeping');
    const h = result.heal;
    assert(h.long.healed === h.long.expected && h.short.healed === h.short.expected,
        'sleep should heal half the missing HP per 8 hours, in proportion to the time slept (got ' + JSON.stringify(h) + ')');
    assert(h.long.midway > 0 && h.long.midway < h.long.healed, 'health should rise during sleep, not all at the end');
    assert(h.short.slept < h.long.slept && h.short.healed < h.long.healed, 'a short sleep should heal less than a long one');
    assert(h.full.healed === 0, 'sleeping at full health should not overheal');
    assert(h.eight === 21, '8 hours of sleep should heal half the missing HP, rounded up');
    assert(h.twelve === 31 && h.twenty === 41, 'longer sleeps should keep healing (no cap), but never past full');
    assert(result.hint.camp === 'Good camping spot!' && result.hint.none === null && /storm/.test(result.hint.storm || ''),
        'the camping badge should show at camp sites, and at trees in a storm (got ' + JSON.stringify(result.hint) + ')');
    assert(result.sunsetWarnings === 1, 'the sunset warning should be given once (got ' + result.sunsetWarnings + ')');
    assert(!result.dungeonUse && /can't camp down here/.test(result.dungeonMsg), 'underground the bedroll should say to go outside');
    assert(result.leftBehind === 0, 'a picked-up bedroll should not reappear on its screen');
}

function testFishingPoleDelivery() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const grid = Game.world.grid;
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            // A clean camp: grass all round, a pond to the east with a sand shore.
            for (let y = p.y - 7; y <= p.y + 7; y++) {
                for (let x = p.x - 7; x <= p.x + 7; x++) {
                    if (inBounds(x, y)) grid[y][x] = Tile.grass();
                }
            }
            Game.ECS.getEntitiesWith(['item', 'position']).forEach(e => Game.ECS.destroyEntity(e));
            for (let y = p.y - 3; y <= p.y + 3; y++) {
                if (inBounds(p.x + 1, y)) grid[y][p.x + 1] = Tile.water();
                if (inBounds(p.x + 2, y)) grid[y][p.x + 2] = Tile.water();
            }
            grid[p.y - 1][p.x] = Tile.tree();
            const sandAt = {x: p.x, y: p.y + 3};
            grid[sandAt.y][sandAt.x] = Tile.sand();
            Game.Systems.Vision.update(eid);
            const inv = Game.ECS.getComponent(eid, 'inventory');
            Game.Items.createFromData(Game.Items.dataFor('bedroll'), p.x, p.y);
            Game.Items.pickupAt(p.x, p.y);
            Game.Screens.reset('game');
            const index = inv.items.findIndex(item => item.effect === 'sleep');
            const poles = () => Game.ECS.getEntitiesWith(['item', 'position'])
                .filter(e => Game.ECS.getComponent(e, 'item').effect === 'fish');

            Game.Weather.force = 0;
            Game.state.timeMinutes = 23 * 60;
            Game.Items.useInventoryItem(index);
            const sleep = Game.state.sleep, ms = Game.Clock.SLEEP_SECONDS * 1000;
            Game.Clock.updateSleep(sleep.startMs + ms / 4);
            const early = Game.Camp.deliverFishingPole(sleep, eid);
            Game.Clock.updateSleep(sleep.startMs + ms * 0.6);
            const placed = Game.Camp.deliverFishingPole(sleep, eid);
            const again = Game.Camp.deliverFishingPole(sleep, eid);
            const pos = placed !== null ? Game.ECS.getComponent(placed, 'position') : null;
            Game.world.messages = [];
            const woke = Game.Clock.updateSleep(sleep.startMs + ms);
            Game.Camp.wakeUp(woke, eid, sleep);
            const shoreMsg = Game.world.messages.some(m => /shore/.test(m.text));

            // A second night brings no second pole.
            Game.state.timeMinutes = 23 * 60;
            Game.Items.useInventoryItem(index);
            const sleep2 = Game.state.sleep;
            Game.Clock.updateSleep(sleep2.startMs + ms);
            Game.Camp.deliverFishingPole(sleep2, eid);

            return {early, placed: placed !== null, again, pos, sandAt,
                onSand: pos && grid[pos.y][pos.x].special === 'sand',
                byWater: pos && Game.Camp.campSiteAt(pos.x, pos.y).water,
                sprite: pos && Game.ECS.getComponent(placed, 'descriptor').sprite,
                shoreMsg, count: poles().length};
        })();
    `);
    assert(result.early === null, 'the fishing pole should not appear before halfway through the night');
    assert(result.placed && result.again === null, 'the fishing pole should appear once during the first night');
    assert(result.onSand && result.byWater, 'the fishing pole should be left on the sand beside water (got ' + JSON.stringify(result.pos) + ')');
    assert(result.sprite === 'fishing_pole', 'the fishing pole should use its sprite');
    assert(result.shoreMsg, 'waking up should mention something on the shore');
    assert(result.count === 1, 'a later night should not leave another fishing pole (got ' + result.count + ')');
}

function testShoreChunks() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            Game.ECS.getEntitiesWith(['item', 'position']).forEach(e => Game.ECS.destroyEntity(e));
            Game.Items.createFromData(Game.Items.dataFor('fishingPole'), p.x, p.y);
            Game.Items.pickupAt(p.x, p.y);
            Game.Screens.reset('game');
            const index = inv.items.findIndex(item => item.effect === 'fish');
            const home = {x: p.x, y: p.y};

            function clearAround(make) {
                const grid = Game.world.grid;
                for (let y = home.y - 2; y <= home.y + 2; y++) {
                    for (let x = home.x - 2; x <= home.x + 2; x++) {
                        if (inBounds(x, y)) grid[y][x] = Tile.grass();
                    }
                }
                if (make) make(grid);
                p.x = home.x; p.y = home.y;
            }
            const last = () => (Game.world.messages[Game.world.messages.length - 1] || {}).text || '';

            // Away from water: nothing.
            clearAround();
            const dryUse = Game.Items.useInventoryItem(index);
            const dryMsg = last();
            const dryDepth = Game.Forest.depth();

            // In each direction, the shore chunk faces the water.
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            const faces = dirs.map(([dx, dy]) => {
                // A real pond (a lone water tile is tidied away when the screen reloads).
                clearAround(grid => {
                    for (let k = -1; k <= 1; k++) {
                        for (let d = 1; d <= 2; d++) {
                            grid[home.y + dy * d + (dx !== 0 ? k : 0)][home.x + dx * d + (dy !== 0 ? k : 0)] = Tile.water();
                        }
                    }
                });
                Game.Areas.saveCurrentOverworldSection();
                const used = Game.Items.useInventoryItem(index);
                Game.world.overworldTransition = null;
                const g = Game.world.grid;
                const here = g[p.y][p.x];
                const ahead = g[p.y + dy] && g[p.y + dy][p.x + dx];
                const behind = g[p.y - dy] && g[p.y - dy][p.x - dx];
                const isWater = t => t && (t.special === 'water' || t.special === 'ocean');
                // The far edge (beyond the water) is water all along.
                const W = g[0].length, H = g.length;
                let farWater = true;
                for (let i = 0; i < (dx !== 0 ? H : W); i++) {
                    const fx = dx > 0 ? W - 1 : dx < 0 ? 0 : i;
                    const fy = dy > 0 ? H - 1 : dy < 0 ? 0 : i;
                    if (!isWater(g[fy][fx])) farWater = false;
                }
                const r = {used, atShore: Game.Forest.atShore(), standOn: here.walkable,
                    waterAhead: isWater(ahead), landBehind: !!behind && !isWater(behind) && behind.walkable, farWater,
                    arriveX: p.x, arriveY: p.y};
                // Walk off the land edge: back on the spot fished from.
                Game.Systems.Movement.handleMove(eid, dx > 0 ? -1 : dx < 0 ? W : p.x, dy > 0 ? -1 : dy < 0 ? H : p.y);
                Game.world.overworldTransition = null;
                r.backHome = Game.Forest.depth() === 0 && p.x === home.x && p.y === home.y;
                // Coming back finds the same shore, arriving at the same spot.
                const arrived = {x: r.arriveX, y: r.arriveY};
                Game.Items.useInventoryItem(index);
                Game.world.overworldTransition = null;
                r.sameArrival = Game.Forest.atShore() && p.x === arrived.x && p.y === arrived.y;
                Game.Systems.Movement.handleMove(eid, dx > 0 ? -1 : dx < 0 ? W : p.x, dy > 0 ? -1 : dy < 0 ? H : p.y);
                Game.world.overworldTransition = null;
                return r;
            });

            // At the shore, the pole casts (no turn); a return visit finds the same shore.
            home.x -= 1;   // a fresh spot (shores are kept per spot and direction)
            clearAround(grid => { grid[home.y][home.x + 1] = Tile.ocean(); });
            Game.Areas.saveCurrentOverworldSection();
            Game.Items.useInventoryItem(index);
            Game.world.overworldTransition = null;
            const first = JSON.stringify(Game.world.grid.map(row => row.map(t => t.special)));
            const oceanShore = Game.world.grid.some(row => row.some(t => t.special === 'ocean'));
            const castUse = Game.Items.useInventoryItem(index);
            const castMode = {mode: Game.Screens.name(), target: Game.state.cast};
            Game.Screens.find('cast').cancel();
            const stillShore = Game.Forest.atShore();
            // Walking off a side edge also leads back home.
            Game.Systems.Movement.handleMove(eid, p.x, -1);
            Game.world.overworldTransition = null;
            const sideHome = Game.Forest.depth() === 0 && p.x === home.x && p.y === home.y;
            Game.Items.useInventoryItem(index);
            Game.world.overworldTransition = null;
            const same = JSON.stringify(Game.world.grid.map(row => row.map(t => t.special))) === first;

            return {dryUse, dryMsg, dryDepth, faces, oceanShore, castUse, castMode, stillShore, sideHome, same};
        })();
    `);
    assert(!result.dryUse && /WATER/.test(result.dryMsg) && result.dryDepth === 0,
        'away from water the fishing pole should say to find water');
    result.faces.forEach((f, i) => {
        assert(f.used && f.atShore, 'using the pole beside water should go to the shore (direction ' + i + ')');
        assert(f.standOn && f.waterAhead && f.landBehind && f.farWater,
            'the shore should put land behind the player and water ahead, toward the water they faced (got ' + JSON.stringify(f) + ')');
        assert(f.backHome, 'walking off the land edge should return to the spot fished from (direction ' + i + ')');
        assert(f.sameArrival, 'a second visit should arrive at the same place on the beach (direction ' + i + ', got ' + JSON.stringify(f) + ')');
    });
    assert(result.oceanShore, 'a shore on the ocean should have ocean water');
    assert(result.castUse && result.castMode.mode === 'cast' && result.castMode.target && result.stillShore,
        'at the shore the pole should open the cast cursor and stay there');
    assert(result.sideHome, 'walking off a side edge of the shore should return home too');
    assert(result.same, 'returning to the same spot should find the same shore');
}

function testWaterFeatures() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const home = {x: p.x, y: p.y};
            const isWater = t => t.special === 'water' || t.special === 'ocean';
            // Visit many shores (different spots), lake and ocean, and tally what grows where.
            function survey(make, spots, row) {
                const tally = {reeds: 0, lilyPad: 0, weeds: 0, rock: 0, onLand: 0, reedsOffEdge: 0,
                    lilyAtEdge: 0, walkableRock: 0, unwalkableReeds: 0, water: 0, covered: 0,
                    stacked: 0, rockWeeds: 0, weedsLily: 0, outOfOrder: 0, reedsOnRock: 0,
                    beachRocks: 0, deepRocks: 0, onLandNotRock: 0, landReeds: 0, landReedsAway: 0,
                    weedsOffBand: 0, weedSuit: 0, weedCount: 0, bandSuit: 0, bandCount: 0, shoals: 0, noDepth: 0, lilyFar: 0, weedTiles: 0, weedsWithFriends: 0};
                const order = Game.WaterFeatures.LAYERS;
                let first = null, again = null;
                for (let i = 0; i < spots; i++) {
                    p.x = home.x - 6 + i; p.y = row;
                    Game.world.grid[p.y][p.x] = Tile.grass();   // somewhere the player could stand
                    Game.Areas.saveCurrentOverworldSection();
                    const w = make();
                    Game.Forest.enterShore(1, 0, w);
                    Game.world.overworldTransition = null;
                    const g = Game.world.grid;
                    const dist = Game.WaterFeatures.distancesFromLand(g);
                    g.forEach((row, y) => row.forEach((t, x) => {
                        if (isWater(t)) {
                            tally.water++;
                            if (typeof t.depth !== 'number') tally.noDepth++;
                            if (t.walkable && dist[y][x] > 1) tally.shoals++;
                            // How well the depth suits weeds: over the band, and where weeds grow (off rocks).
                            const suit = Game.WaterFeatures.weedSuitability(t.depth, t.special === 'ocean');
                            if (suit > 0) { tally.bandSuit += suit; tally.bandCount++; }
                            const f = t.features || [];
                            if (f.includes('weeds') && !f.includes('rock')) { tally.weedSuit += suit; tally.weedCount++; }
                        }
                        if (!t.features) return;
                        const f = t.features, has = k => f.includes(k);
                        tally.covered++;
                        f.forEach(k => tally[k]++);
                        if (f.length > 1) tally.stacked++;
                        if (has('rock') && has('weeds')) tally.rockWeeds++;
                        if (has('weeds') && has('lilyPad')) tally.weedsLily++;
                        if (f.some((k, i) => i > 0 && order.indexOf(f[i - 1]) >= order.indexOf(k))) tally.outOfOrder++;
                        if (has('reeds') && has('rock')) tally.reedsOnRock++;
                        const besideLake = [-1, 0, 1].some(dy => [-1, 0, 1].some(dx =>
                            g[y + dy] && g[y + dy][x + dx] && g[y + dy][x + dx].special === 'water'));
                        if (!isWater(t) && t.special === 'sand' && f.join() === 'rock') tally.beachRocks++;
                        else if (!isWater(t) && f.join() === 'reeds') {
                            tally.landReeds++;
                            if (!besideLake) tally.landReedsAway++;
                        } else if (!isWater(t)) tally.onLandNotRock++;
                        if (has('rock') && dist[y][x] >= 4) tally.deepRocks++;
                        if (has('weeds') && !has('rock') && Game.WaterFeatures.weedSuitability(t.depth, t.special === 'ocean') <= 0) tally.weedsOffBand++;
                        if (has('weeds')) {
                            tally.weedTiles++;
                            const friends = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) =>
                                g[y + dy] && g[y + dy][x + dx] && (g[y + dy][x + dx].features || []).includes('weeds')).length;
                            if (friends >= 2) tally.weedsWithFriends++;
                        }
                        if (has('reeds') && isWater(t) && dist[y][x] !== 1) tally.reedsOffEdge++;
                        if (has('reeds') && !t.walkable) tally.unwalkableReeds++;
                        if (has('lilyPad') && dist[y][x] > 3) tally.lilyFar++;
                        if (has('rock') && t.walkable) tally.walkableRock++;
                    }));
                    if (i === 0) first = JSON.stringify(g.map(row => row.map(t => (t.features || []).join('+'))));
                    Game.Systems.Movement.handleMove(eid, -1, p.y);
                    Game.world.overworldTransition = null;
                    if (i === 0) {
                        p.x = home.x - 6; p.y = row;
                        Game.Forest.enterShore(1, 0, make());
                        Game.world.overworldTransition = null;
                        again = JSON.stringify(Game.world.grid.map(row => row.map(t => (t.features || []).join('+'))));
                        Game.Systems.Movement.handleMove(eid, -1, p.y);
                        Game.world.overworldTransition = null;
                    }
                }
                tally.sameAgain = first === again;
                return tally;
            }
            const lake = survey(() => Tile.water(), 10, home.y);
            const ocean = survey(() => Tile.ocean(), 10, home.y - 1);   // other spots: shores are kept per spot
            p.x = home.x; p.y = home.y;
            return {lake, ocean};
        })();
    `);
    const {lake, ocean} = result;
    assert(lake.reeds > 0 && lake.lilyPad > 0 && lake.weeds > 0 && lake.rock > 0,
        'lake shores should grow reeds, lily pads, weeds and rocks (got ' + JSON.stringify(lake) + ')');
    assert(ocean.reeds === 0 && ocean.lilyPad === 0 && ocean.weeds > 0 && ocean.rock > 0,
        'ocean shores should have kelp and rocks but no reeds or lily pads (got ' + JSON.stringify(ocean) + ')');
    assert(lake.onLandNotRock === 0 && ocean.onLandNotRock === 0, 'on land, only beach rocks and reeds should appear');
    assert(lake.landReeds > 0 && lake.landReedsAway === 0, 'reed stands should spill onto the ground right beside a lake, no further');
    assert(ocean.landReeds === 0, 'reeds should not grow by the ocean');
    assert(lake.beachRocks + ocean.beachRocks > 0, 'rocks should turn up on the beach too');
    assert(lake.deepRocks + ocean.deepRocks > 0, 'rocks should turn up in deep water too');
    const clumpy = (lake.weedsWithFriends + ocean.weedsWithFriends) / (lake.weedTiles + ocean.weedTiles);
    assert(clumpy > 0.6, 'weeds should grow in clumps, most next to other weeds (got ' + clumpy.toFixed(2) + ')');
    assert(lake.reedsOffEdge === 0, 'reeds should grow only right along the edge');
    assert(lake.lilyFar === 0, 'lily pads should stay close to shore');
    assert(lake.noDepth === 0 && ocean.noDepth === 0, 'every water tile of a shore should have a depth');
    assert(lake.shoals + ocean.shoals > 0, 'the bottom should have shoals shallow enough to wade, away from the edge');
    assert(lake.weedsOffBand === 0 && ocean.weedsOffBand === 0, 'weeds should keep to their band of depth');
    for (const t of [lake, ocean]) {
        const atWeeds = t.weedSuit / t.weedCount, overBand = t.bandSuit / t.bandCount;
        assert(atWeeds > overBand + 0.1,
            'weeds should gather toward their best depth (suitability ' + atWeeds.toFixed(2) + ' where they grow vs ' + overBand.toFixed(2) + ' over the band)');
    }
    assert(lake.walkableRock === 0 && ocean.walkableRock === 0, 'rocks in the water should block the way');
    assert(lake.unwalkableReeds === 0, 'reeds in the shallows should not block wading');
    assert(lake.stacked > 0 && lake.rockWeeds + ocean.rockWeeds > 0 && lake.weedsLily > 0,
        'rocks, weeds and lily pads should stack on the same tiles (got ' + JSON.stringify(lake) + ')');
    assert(lake.outOfOrder === 0 && ocean.outOfOrder === 0, 'layers should go rocks, then weeds, then lily pads (bottom up)');
    assert(lake.reedsOnRock === 0, 'reeds should not grow on a rock');
    const share = lake.covered / lake.water;
    assert(share > 0.08 && share < 0.5, 'features should cover some of the water, not all (got ' + share.toFixed(2) + ')');
    assert(lake.sameAgain && ocean.sameAgain, 'a shore should look the same on a return visit');
}

function testFishing() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const F = Game.Fishing;
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const out = {};

            // --- The odds, in set conditions ---
            const hab = (layers, depth, ocean) => ({layers, around: [layers, ['open']], depth, ocean: !!ocean});
            const at = (day, minutes, weather) => Object.assign(F.environment(day * 1440 + minutes),
                {cover: 0.2, wind: 6, rain: 0, pressureTrend: 0, frontPhase: 0.45}, weather || {});
            const share = (env, h, id) => {
                const list = F.rates(env, h);
                const total = list.reduce((s, x) => s + x.rate, 0);
                const r = list.find(x => x.id === id);
                return {share: r ? r.rate / total : 0, total, top: list[0] && list[0].id};
            };
            const JUL = 313, JAN = 131, SEP = 9;
            const rocks = hab(['rock'], 4.5), weeds = hab(['weeds'], 2.6), lily = hab(['lilyPad'], 1.4);
            out.walleyeDusk = share(at(JUL, 21 * 60 + 5), rocks, 'walleye').share;
            out.walleyeNoon = share(at(JUL, 13 * 60 + 20), rocks, 'walleye').share;
            out.bullheadNight = share(at(JUL, 0), lily, 'bullhead').share;
            out.bullheadNoon = share(at(JUL, 13 * 60 + 20), lily, 'bullhead').share;
            out.frontComing = share(at(JUL, 13 * 60 + 20, {cover: 0.9, wind: 13, pressureTrend: -2, frontPhase: 0.75}), weeds, 'perch').total;
            out.bluebird = share(at(JUL, 13 * 60 + 20, {cover: 0, wind: 9, pressureTrend: 2, frontPhase: 0.08}), weeds, 'perch').total;
            out.walleyeClear = share(at(JUL, 13 * 60 + 20, {cover: 0}), rocks, 'walleye').share;
            out.walleyeCloudy = share(at(JUL, 13 * 60 + 20, {cover: 1}), rocks, 'walleye').share;
            const oceanList = F.rates(at(JUL, 12 * 60), hab(['weeds'], 2, true)).map(x => x.id);
            const lakeList = F.rates(at(SEP, 7 * 60), hab(['open'], 6)).map(x => x.id);
            out.oceanWarmFish = ['bluegill', 'largemouth', 'pumpkinseed', 'carp'].filter(id => oceanList.includes(id));
            out.lakeSalmon = ['coho', 'chinook'].filter(id => lakeList.includes(id));
            out.deepSummerTop = share(at(JUL, 12 * 60), hab(['open'], 8), 'cisco').top;
            out.shallowSummerCisco = share(at(JUL, 12 * 60), weeds, 'cisco').share;
            const ice = at(JAN, 12 * 60);
            out.iced = ice.iced;
            out.iceWeeds = share(ice, weeds, 'perch');
            out.iceNightBurbot = share(at(JAN, 23 * 60), hab(['rock'], 6), 'burbot').share;
            out.cohoRun = share(at(SEP, 7 * 60), hab(['open'], 5, true), 'coho').share;
            out.cohoSummer = share(at(JUL - 60, 7 * 60), hab(['open'], 5, true), 'coho').share;
            // Spots: edges, drop-offs and two layers together.
            const noon = at(JUL, 13 * 60 + 20);
            const rateFor = (h, id) => (F.rates(noon, h).find(x => x.id === id) || {rate: 0}).rate;
            const spot = (layers, depth, extra) => Object.assign(hab(layers, depth), {edge: 0, steep: 1}, extra || {});
            out.pikeEdge = rateFor(spot(['weeds'], 3, {edge: 1}), 'pike') / rateFor(spot(['weeds'], 3), 'pike');
            out.walleyeDrop = rateFor(spot(['rock'], 4.5, {steep: 3}), 'walleye') / rateFor(spot(['rock'], 4.5), 'walleye');
            out.weedyRocks = rateFor(spot(['rock', 'weeds'], 3.5), 'smallmouth') / rateFor(spot(['rock'], 3.5), 'smallmouth');
            out.spotText = F.describeSpot(spot(['rock', 'weeds'], 4, {edge: 1, edgeOf: 'weeds', steep: 3}));
            // Lake trout come in shallow when the big water is cold, and go deep in summer.
            out.troutShallowMay = share(at(252, 9 * 60), hab(['rock'], 3, true), 'laketrout').share;
            out.troutShallowAug = share(at(344, 9 * 60), hab(['rock'], 3, true), 'laketrout').share;
            out.julyLake = F.environment(JUL * 1440 + 720).water.lake;
            out.janLake = F.environment(JAN * 1440 + 720).water.lake;

            // --- Casting at a real shore ---
            Game.ECS.getEntitiesWith(['item', 'position']).forEach(e => Game.ECS.destroyEntity(e));
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (inBounds(x, y)) g0[y][x] = Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (inBounds(x, y)) g0[y][x] = Tile.water();
            Game.Areas.saveCurrentOverworldSection();
            inv.items.length = 0;
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('fishingPole'))));
            Game.state.timeMinutes = 12 * 60;
            Game.Weather.force = 0;
            Game.Items.useInventoryItem(0);                 // down to the shore
            Game.world.overworldTransition = null;
            Game.Screens.reset('game');
            Game.Screens.open('inventory').use();           // the pole again: aim
            out.mode = Game.Screens.name();
            const aim = Game.state.cast;
            out.aimInRange = !!aim && F.inRange(p.x, p.y, aim.x, aim.y);
            const realSpot = aim && F.habitatAt(Game.world.grid, aim.x, aim.y);
            out.realSpotShape = !!realSpot && realSpot.edge >= 0 && realSpot.edge <= 1 && Number.isFinite(realSpot.steep);
            out.aimOnWater = !!aim && !!F.habitatAt(Game.world.grid, aim.x, aim.y);
            // The aim can't go past the range (straight out along the player's row).
            Game.state.cast.x = p.x; Game.state.cast.y = p.y;
            for (let i = 0; i < 10; i++) Game.Screens.find('cast').moveAim(1, 0);
            out.aimCapped = F.inRange(p.x, p.y, Game.state.cast.x, Game.state.cast.y) && Game.state.cast.x - p.x === F.RANGE;
            // A cast that bites at once: rng gives a short wait, the first species, a size (length, then condition), and a landing.
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            const water = F.startTarget();
            const before = Game.Clock.totalMinutes();
            const caught = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            out.caught = caught;
            out.waited = Game.Clock.totalMinutes() - before;
            // The fish waits for a choice: first the field guide page (a new kind), then keep or release.
            out.pendingBag = inv.items.filter(it => it.kind === 'fish').length;
            out.catchState = {mode: Game.Screens.name(), page: Game.state.catch && Game.state.catch.page};
            const guideCard = F.catchCard(Game.state.catch);
            out.guide = {title: guideCard.title, headings: (guideCard.sections || []).map(x => x.heading), text: (guideCard.sections || []).map(x => x.lines.join(' ')).join(' ')};
            Game.state.catch.page = 'choice';
            F.decide(true);
            out.afterKeep = Game.Screens.name();
            out.fishInBag = inv.items.filter(it => it.kind === 'fish').length;
            out.onStringer = F.stringerFish().length;
            out.log = JSON.parse(JSON.stringify(Game.state.fishLog));
            out.moment = Game.Clock.momentText(1 * 1440 + 7 * 60 + 19);
            // The same fish again goes straight to the choice; let it go.
            F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            out.repeatPage = Game.state.catch && Game.state.catch.page;
            out.repeatCard = Game.state.catch ? F.catchCard(Game.state.catch) : null;
            F.decide(false);
            out.releasedBagSame = inv.items.filter(it => it.kind === 'fish').length === 0 && F.stringerFish().length === 1;
            // A cast with no bite takes the full wait.
            const before2 = Game.Clock.totalMinutes();
            const miss = F.cast(water.x, water.y, seq([1e-12]));
            out.miss = {bite: miss.bite, waited: Game.Clock.totalMinutes() - before2};
            // Fishing a spot hard slows it down.
            const o1 = F.odds(water.x, water.y).perHour;
            for (let i = 0; i < 10; i++) F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.99]));
            out.pressured = F.odds(water.x, water.y).perHour < o1 * 0.7;
            // ...but only around that spot: a few tiles off, the fish are fresh.
            out.pressureNear = F.pressureHere(Game.Weather.now(), water.x, water.y + 1) > 0;
            out.pressureFar = F.pressureHere(Game.Weather.now(), water.x, water.y + 3);
            // Land isn't a cast.
            const land = F.cast(p.x - 1, p.y, seq([0.5]));
            out.landRefused = !land.ok && land.reason === 'land';
            // A thunderstorm stops fishing.
            Game.Weather.force = 1;
            const storm = F.cast(water.x, water.y, seq([0.999]));
            Game.Weather.force = 0;
            out.thunderRefused = !storm.ok && storm.reason === 'thunder';
            // In play, a cast runs in real time: the wait, then the hook set by hand.
            const rt = {};
            const runUntil = (phase, limit = 400) => { let r; for (let i = 0; i < limit; i++) { r = F.updateFishing(0.05); if (r === phase || r === 'done') break; } return r; };
            const t0 = Game.Clock.totalMinutes();
            F.startCast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5]));
            rt.mode = Game.Screens.name();
            const plannedWait = Game.state.fishing.plan.wait;
            F.updateFishing(0.25);
            rt.partWait = Game.Clock.totalMinutes() - t0;     // a quarter second: a minute
            rt.bite = runUntil('bite');
            rt.waited = Game.Clock.totalMinutes() - t0 === plannedWait;
            const hk = Game.state.fishing.hook;
            rt.hook = {width: hk.width, speed: hk.speed};
            hk.pos = hk.start + hk.width / 2;
            rt.strike = F.setHook();
            rt.reel = runUntil('done');
            rt.afterReel = {mode: Game.Screens.name(), took: Game.Clock.totalMinutes() - t0 - plannedWait, caught: !!Game.state.catch};
            Game.state.catch.page = 'choice';
            F.decide(false);
            rt.backToCast = Game.Screens.name();
            // Striking outside the zone loses it.
            F.startCast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5]));
            runUntil('bite');
            const hk2 = Game.state.fishing.hook;
            hk2.pos = hk2.start > 0.05 ? 0 : 1;
            rt.miss = F.setHook();
            rt.afterMiss = {mode: Game.Screens.name(), fishing: Game.state.fishing, catch: Game.state.catch};
            // Waiting too long loses it too.
            F.startCast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5]));
            runUntil('bite');
            rt.slow = runUntil('done');
            rt.slowMode = Game.Screens.name();
            // Reeling in before a bite.
            F.startCast(water.x, water.y, seq([1e-12]));
            F.updateFishing(0.5);
            rt.reeledIn = F.reelIn() && Game.Screens.name() === 'cast' && !Game.state.fishing;
            // No bite: the whole wait runs, then back to aiming.
            const t1 = Game.Clock.totalMinutes();
            F.startCast(water.x, water.y, seq([1e-12]));
            rt.none = runUntil('done', 1000);
            rt.noneWait = Game.Clock.totalMinutes() - t1;
            rt.noneMode = Game.Screens.name();
            // Big fish: a smaller target, a faster marker.
            const pk = F.BY_ID.pike;
            const small = F.hooksetFor(pk, {inches: 16, lb: 1}), big = F.hooksetFor(pk, {inches: 40, lb: 18});
            rt.bigHarder = big.width < small.width && big.speed > small.speed;
            out.realtime = rt;
            // Putting the pole away with a fish on the stringer: clean it or let it go first.
            Game.Screens.find('cast').cancel();
            out.stringerMode = Game.Screens.name();
            const stringerCard = F.stringerCard();
            const kept = F.stringerFish()[0];
            const cleanTime = F.cleanMinutes(F.BY_ID[kept.species], kept.size);
            // Marking it to let go and back.
            F.markStringer(0); const marked = F.stringerFish()[0].choice;
            F.markStringer(0);
            const beforeClean = Game.Clock.totalMinutes();
            Game.Screens.find('stringer').done();
            // Cleaning plays out over real time: a second in, it's partway.
            const cleaningMode = Game.Screens.name();
            F.updateCleaning(1);
            const partway = {took: Game.Clock.totalMinutes() - beforeClean, fillets: inv.items.filter(it => it.kind === 'fish').length,
                done: F.cleaningNow() && F.cleaningNow().done};
            // Stopping keeps the fish (and its progress) on the stringer.
            Game.Screens.find('cleaning').stop();
            const stopped = {mode: Game.Screens.name(), left: F.stringerFish().length, minutes: F.stringerCard().rows[0].minutes};
            Game.Screens.find('stringer').done();
            // The cleaning screen runs it each frame, and puts the pole away when done.
            for (let i = 0; i < 200 && Game.Screens.is('cleaning'); i++) Game.Screens.update(0.25, Date.now());
            const finished = !Game.Screens.has('cleaning');
            out.cleaned = {cleaningMode, partway, stopped, finished, rows: stringerCard.rows.length, marked, cast: Game.state.cast,
                took: Game.Clock.totalMinutes() - beforeClean, cleanTime, stringer: Game.state.stringer, mode: Game.Screens.name(),
                fillets: inv.items.filter(it => it.kind === 'fish' && it.raw).length};
            // Letting them all go takes no time and adds nothing.
            Game.state.cast = F.startTarget(); Game.Screens.open('cast');
            F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            Game.state.catch.page = 'choice';
            F.decide(true);
            Game.Screens.find('cast').cancel();
            F.markStringer(0, 'release');
            const beforeRelease = Game.Clock.totalMinutes();
            Game.Screens.find('stringer').done();
            out.releasedAll = {took: Game.Clock.totalMinutes() - beforeRelease,
                fillets: inv.items.filter(it => it.kind === 'fish').length, mode: Game.Screens.name()};
            Game.state.cast = F.startTarget(); Game.Screens.open('cast');
            // Eating a fish heals.
            const hp = Game.ECS.getComponent(eid, 'health');
            hp.hp = Math.max(1, hp.maxHp - 30);
            const hpBefore = hp.hp;
            const fishIndex = inv.items.findIndex(it => it.kind === 'fish');
            const fish = inv.items[fishIndex];
            const lbBefore = fish.lb, value = fish.value, serving = Math.min(F.SERVING_LB, fish.lb), healBefore = fish.heal;
            Game.Items.useInventoryItem(fishIndex);
            out.ate = {healed: hp.hp - hpBefore, expected: Math.min(healBefore, hp.maxHp - hpBefore), value,
                gone: !inv.items.includes(fish), eaten: lbBefore - (inv.items.includes(fish) ? fish.lb : 0), serving};
            // Fillets stack by kind, a running total of weight: two walleye add up; a bluegill gets its own.
            const bag = {items: [], capacity: 5};
            const w1 = F.fishItem(F.BY_ID.walleye, {inches: 18, lb: 2}), w2 = F.fishItem(F.BY_ID.walleye, {inches: 15, lb: 0.5});
            F.addFillets(bag, w1);
            F.addFillets(bag, F.fishItem(F.BY_ID.bluegill, {inches: 8, lb: 0.5}));
            F.addFillets(bag, w2);
            const wall = bag.items.find(it => it.species === 'walleye');
            out.merged = {count: bag.items.length, lb: wall.lb, name: wall.name, hp: wall.hp, parts: w1.heal + w2.heal,
                kinds: bag.items.map(it => it.name)};
            const servings = []; let guard = 0;
            while (wall.lb > 0 && guard++ < 10) servings.push(F.eatFillets(wall));
            out.merged.servings = servings.length; out.merged.totalHeal = servings.reduce((a, m) => a + m.heal, 0);
            Game.Screens.find('cast').cancel();
            out.afterCancel = Game.Screens.name();
            // Sizes stay within each species' bounds.
            let sizesOk = true;
            const rng = seq([0.001, 0.999, 0.3, 0.7, 0.5]);
            for (const sp of F.SPECIES) for (let i = 0; i < 20; i++) {
                const z = F.rollSize(sp, rng);
                if (!(z.lb > 0 && z.inches > 0 && z.inches <= sp.size.max && Math.abs(z.lb - 0.92 * F.standardWeight(sp, z.inches)) <= 0.25 * F.standardWeight(sp, z.inches) + 0.01)) sizesOk = false;
            }
            out.sizesOk = sizesOk;
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.walleyeDusk > r.walleyeNoon * 2, 'walleye should bite far more at dusk than at noon (' + r.walleyeDusk.toFixed(2) + ' vs ' + r.walleyeNoon.toFixed(2) + ')');
    assert(r.bullheadNight > r.bullheadNoon * 2, 'bullhead should bite at night');
    assert(r.frontComing > r.bluebird * 1.5, 'fish should bite better ahead of a front than after one (' + r.frontComing.toFixed(2) + ' vs ' + r.bluebird.toFixed(2) + '/h)');
    assert(r.walleyeCloudy > r.walleyeClear, 'walleye should like overcast days');
    assert(r.oceanWarmFish.length === 0, 'warm-water lake fish should not bite in the ocean (got ' + r.oceanWarmFish + ')');
    assert(r.lakeSalmon.length === 0, 'salmon should not bite in lakes');
    assert(r.deepSummerTop === 'cisco' && r.shallowSummerCisco < 0.02, 'in summer cisco should keep to the cold deep water');
    assert(r.pikeEdge > 1.2, 'pike should bite better on a weed edge (x' + r.pikeEdge.toFixed(2) + ')');
    assert(r.walleyeDrop > 1.1, 'walleye should bite better on a drop-off (x' + r.walleyeDrop.toFixed(2) + ')');
    assert(r.weedyRocks > 1.03, 'weedy rocks should beat bare rocks for smallmouth (x' + r.weedyRocks.toFixed(2) + ')');
    assert(/weed edge/.test(r.spotText) && /drop-off/.test(r.spotText), 'the spot description should name edges and drop-offs (got ' + r.spotText + ')');
    assert(r.troutShallowMay > r.troutShallowAug * 2, 'lake trout should come shallow in cold spring water, not in August (' + r.troutShallowMay.toFixed(3) + ' vs ' + r.troutShallowAug.toFixed(3) + ')');
    assert(r.realSpotShape, 'a real shore spot should know its edge and bottom steepness');
    assert(r.julyLake > 70 && r.janLake < 37, 'lake water should follow the season (July ' + r.julyLake.toFixed(0) + 'F, Jan ' + r.janLake.toFixed(0) + 'F)');
    assert(r.iced && r.iceWeeds.total > 0.2 && r.iceWeeds.top === 'perch', 'ice fishing should work, perch first (got ' + JSON.stringify(r.iceWeeds) + ')');
    assert(r.iceNightBurbot > 0.3, 'burbot should bite on winter nights');
    assert(r.cohoRun > r.cohoSummer * 1.5, 'coho should run in the fall');
    assert(r.mode === 'cast' && r.aimInRange && r.aimOnWater, 'using the pole at the shore should aim at water in range');
    assert(r.aimCapped, 'the aim should stop at ' + 4 + ' tiles');
    assert(r.stringerMode === 'stringer', 'Esc with fish on the stringer should ask what to do with them (got ' + r.stringerMode + ')');
    assert(r.cleaned.cleaningMode === 'cleaning' && r.cleaned.partway.took === Math.min(2, r.cleaned.cleanTime)
        && (r.cleaned.cleanTime <= 2 || (r.cleaned.partway.fillets === 0 && r.cleaned.partway.done === 2)),
        'cleaning should run with real time, not all at once: ' + JSON.stringify(r.cleaned.partway));
    assert(r.cleaned.cleanTime <= 2 || (r.cleaned.stopped.mode === 'stringer' && r.cleaned.stopped.left === 1
        && r.cleaned.stopped.minutes === r.cleaned.cleanTime - 2), 'stopping should keep the fish and its progress: ' + JSON.stringify(r.cleaned.stopped));
    assert(r.cleaned.finished && r.cleaned.mode === 'game' && r.cleaned.cast === null && r.cleaned.stringer === null && r.cleaned.rows === 1
        && r.cleaned.marked === 'release' && r.cleaned.fillets === 1 && r.cleaned.took === r.cleaned.cleanTime && r.cleaned.took >= 2,
        'cleaning should take time and put raw fillets in the bag: ' + JSON.stringify(r.cleaned));
    assert(r.releasedAll.took === 0 && r.releasedAll.fillets === 1 && r.releasedAll.mode === 'game',
        'letting the stringer go should take no time and add nothing: ' + JSON.stringify(r.releasedAll));
    assert(r.caught.ok && r.caught.caught && r.pendingBag === 0 && r.fishInBag === 0 && r.onStringer === 1 && r.afterKeep === 'cast',
        'a landed fish should wait for a choice, go in the bag when kept, and leave you aiming again (got ' + JSON.stringify(r.caught) + ')');
    assert(r.catchState.mode === 'catch' && r.catchState.page === 'guide' && /^New fish/.test(r.guide.title)
        && ['Where and when', 'Eating', 'Minnesota rules'].every(h => r.guide.headings.includes(h)) && /Season|limit/i.test(r.guide.text),
        'the first of a kind should open a field guide page: where and how, eating, and the rules (got ' + JSON.stringify(r.guide) + ')');
    assert(r.waited >= 1 + 8 && r.waited <= 30 + 8, 'waiting for a bite, and landing the fish, should run the clock (got ' + r.waited + ' min)');
    assert(r.log[r.caught.species] && r.log[r.caught.species].caught === 1, 'a first catch should be logged');
    const entry = r.log[r.caught.species];
    assert(entry && Number.isFinite(entry.bestAt) && Number.isFinite(entry.firstAt) && Number.isFinite(entry.lastAt), 'the log should record when fish were caught');
    assert(r.moment === 'Sep 7, 2019 07:19', 'catch times should read as a date and time (got ' + r.moment + ')');
    assert(r.repeatPage === 'choice' && r.releasedBagSame, 'a repeat catch should go straight to keep-or-release, and releasing should leave the bag alone');
    assert(r.repeatCard && /^You caught a /.test(r.repeatCard.title) && r.repeatCard.lines.some(l => /Caught so far: 2/.test(l)),
        'every landed fish should show a card, not just the first of its kind (got ' + JSON.stringify(r.repeatCard) + ')');
    assert(!r.miss.bite && r.miss.waited === 30, 'a cast with no bite should take the full 30 minutes');
    assert(r.pressured, 'fishing one spot hard should slow the bite');
    assert(r.pressureNear && r.pressureFar === 0, 'pressure should stay around the spot fished, not the whole shore');
    assert(r.landRefused, 'casting onto land should be refused');
    assert(r.thunderRefused, 'fishing should stop in a thunderstorm');
    const rt = r.realtime;
    assert(rt.mode === 'fishing' && rt.partWait === 1 && rt.bite === 'bite' && rt.waited,
        'a cast should wait in real time for its bite: ' + JSON.stringify(rt));
    assert(rt.strike === 'hooked' && rt.reel === 'done' && rt.afterReel.mode === 'catch' && rt.afterReel.caught && rt.afterReel.took === 8,
        'striking in the zone should hook the fish and reel it in: ' + JSON.stringify(rt));
    assert(rt.backToCast === 'cast', 'after the catch, back to aiming');
    assert(rt.miss === 'missed' && rt.afterMiss.mode === 'cast' && !rt.afterMiss.fishing && !rt.afterMiss.catch,
        'striking outside the zone should lose the fish: ' + JSON.stringify(rt.afterMiss));
    assert(rt.slow === 'done' && rt.slowMode === 'cast', 'not striking in time should lose the fish');
    assert(rt.reeledIn, 'Esc while waiting should reel in');
    assert(rt.none === 'done' && rt.noneWait === 30 && rt.noneMode === 'cast', 'with no bite, the full wait should run: ' + JSON.stringify(rt));
    assert(rt.bigHarder, 'a big fish should be harder to hook');
    assert(rt.hook.width >= 0.08 && rt.hook.width <= 0.4 && rt.hook.speed > 0, 'the hook set should have a sensible zone and speed');
    assert(r.ate.healed === r.ate.expected && r.ate.healed > 0 && r.ate.value > 0 && Math.abs(r.ate.eaten - r.ate.serving) < 1e-9
        && (r.ate.gone || r.ate.serving === 0.5), 'eating fillets should heal and use up a serving: ' + JSON.stringify(r.ate));
    assert(r.merged.count === 2 && Math.abs(r.merged.lb - 1) < 1e-9 && r.merged.hp === r.merged.parts && /^Walleye fillets \(1\.0 lb\)$/.test(r.merged.name)
        && r.merged.servings === 2 && r.merged.totalHeal === r.merged.hp,
        'fillets should stack by kind, a running total of weight, eaten a serving at a time: ' + JSON.stringify(r.merged));
    assert(r.afterCancel === 'game', 'Esc should put the pole away');
    assert(r.sizesOk, 'fish lengths should stay within their species bounds, and weights near the standard weight for the length');
}

function testShoreTime() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const out = {};
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (inBounds(x, y)) g0[y][x] = Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (inBounds(x, y)) g0[y][x] = Tile.water();
            Game.Areas.saveCurrentOverworldSection();
            const overworldTurn = Game.Clock.minutesPerTurn();
            Game.Forest.enterShore(1, 0, Tile.water());
            Game.world.overworldTransition = null;
            out.atShore = Game.Clock.atShore();
            // A step's time: by the ground it lands on.
            const pos = Game.ECS.getComponent(eid, 'position');
            const g = Game.world.grid;
            const on = (tile) => { g[pos.y][pos.x] = tile; return Game.Clock.minutesPerTurn(); };
            out.steps = {sand: on(Tile.sand()), light: on(Tile.lightGrass()), grass: on(Tile.grass()),
                dark: on(Tile.darkGrass()), wading: on(Tile.shallowWater())};
            // Two steps on sand make a minute.
            g[pos.y][pos.x] = Tile.sand();
            const t0 = Game.Clock.totalMinutes();
            Game.Clock.advance(); Game.Clock.advance();
            out.sandTwo = Game.Clock.totalMinutes() - t0;
            out.overworldTurn = overworldTurn;
            return out;
        })();
    `);
    assert(result.atShore, 'the fishing pole should zoom into a shore');
    const s = result.steps;
    assert(s.sand === 0.5 && s.light === 1 && s.grass === 2 && s.dark === 4 && s.wading === 2,
        'shore steps should take sand 30 s, light grass 1 min, then doubling, wading 2 min: ' + JSON.stringify(s));
    assert(result.sandTwo === 1, 'two steps on sand should take a minute (got ' + result.sandTwo + ')');
}

function testTackle() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const F = Game.Fishing, T = Game.Tackle;
            const out = {};
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            // Summer evening odds at a weedy edge and on a rocky drop-off.
            Game.state.day = 300; Game.state.timeMinutes = 19 * 60; Game.Weather.force = 0;
            const env = F.environment();
            const weedEdge = {layers: ['weeds'], around: [['weeds'], ['open'], ['open'], ['weeds'], ['open'], ['weeds'], ['open'], ['open']], depth: 2, ocean: false, edge: 1, edgeOf: 'weeds', steep: 0.5};
            const dropOff = {layers: ['rock'], around: [['rock'], ['open'], ['rock'], ['open'], ['open'], ['rock'], ['open'], ['open']], depth: 4, ocean: false, edge: 0.8, edgeOf: 'rocks', steep: 2.5};
            const rate = (h, rigId, id, e = env) => (F.rates(e, h, 0, rigId ? T.RIG[rigId] : null).find(s => s.id === id) || {rate: 0}).rate;
            out.pikeSpoon = rate(weedEdge, 'spoon', 'pike'); out.pikeWorm = rate(weedEdge, 'bobber-worm', 'pike');
            out.gillWorm = rate(weedEdge, 'bobber-worm', 'bluegill'); out.gillSpoon = rate(weedEdge, 'spoon', 'bluegill');
            out.walleyeJigDrop = rate(dropOff, 'jig-minnow', 'walleye'); out.walleyeJigFlat = rate(Object.assign({}, dropOff, {steep: 0.3}), 'jig-minnow', 'walleye');
            const openBottom = {layers: ['open'], around: [['open'], ['open'], ['open'], ['open'], ['open'], ['open'], ['open'], ['open']], depth: 5, ocean: false, edge: 0, edgeOf: 'weeds', steep: 0.5};
            out.bullheadBottom = rate(openBottom, 'bottom-worm', 'bullhead') / Math.max(1e-9, rate(openBottom, 'bobber-worm', 'bullhead'));
            out.bottomInWeeds = rate(weedEdge, 'bottom-worm', 'bullhead') < rate(openBottom, 'bottom-worm', 'bullhead') * 10;
            // Topwater: calm dusk beats bright calm midday. Dusk is the evening
            // minute with the most low light (19:00 in July is still broad
            // day), and the wind is held light and the sky clear for both,
            // so the world's random weather can't decide it.
            Game.Weather.overrides.wind = 4; Game.Weather.overrides.cover = 0;
            const today = Game.state.day * 1440;
            let duskEnv = F.environment(today + 17 * 60);
            for (let m = 17 * 60; m <= 23 * 60; m += 5) {
                const e = F.environment(today + m);
                if (e.low > duskEnv.low) duskEnv = e;
            }
            const noonEnv = F.environment(today + 12 * 60);
            out.duskLow = duskEnv.low;
            out.topDusk = rate(weedEdge, 'topwater', 'largemouth', duskEnv); out.topNoon = rate(weedEdge, 'topwater', 'largemouth', noonEnv);
            Game.Weather.releaseOverrides();
            // No casting lures through the ice.
            out.iceCast = T.factor(T.RIG.spinner, F.BY_ID.pike, env, weedEdge, 34, true);
            out.iceUsable = T.usable(T.RIG.spinner, true).ok;
            out.iceJig = T.factor(T.RIG['jig-minnow'], F.BY_ID.walleye, env, dropOff, 34, true) > 0;
            // In play: a tackle box makes the rig count; bait goes on a bite; none left, no cast.
            const g = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (inBounds(x, y)) g[y][x] = Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (inBounds(x, y)) g[y][x] = Tile.water();
            Game.Areas.saveCurrentOverworldSection();
            out.noBoxRig = T.current();
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('tackleBox'))));
            out.boxRig = T.current() && T.current().id;
            Game.Forest.enterShore(1, 0, Tile.water());
            Game.world.overworldTransition = null;
            const water = F.startTarget();
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            T.state().bait.worm = 2;
            const before = T.state().bait.worm;
            // (wait, snag check, species, size x4, landed)
            const r1 = F.cast(water.x, water.y, seq([0.999, 0.99, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]), T.current());
            if (Game.state.catch) { Game.state.catch.page = 'choice'; F.decide(false); }
            out.baitSpent = {bite: r1.bite, before, after: T.state().bait.worm};
            T.state().bait.worm = 0;
            const r2 = F.cast(water.x, water.y, seq([0.5]), T.current());
            out.outOfBait = {ok: r2.ok, reason: r2.reason};
            // A snag breaks off a lure.
            T.state().rig = 'spinner'; T.state().lures.spinner = 1;
            const snagRng = seq([0.02, 0.0, 0.0, 0.9]);   // a long wait, it snags, a minute in, and doesn't come free
            const r3 = F.cast(water.x, water.y, snagRng, T.current());
            out.snag = {snag: r3.snag, spinners: T.state().lures.spinner};
            // Gathering: worms in the grass near the shore (in September).
            const pos = Game.ECS.getComponent(eid, 'position');
            Game.world.grid[pos.y][pos.x] = Tile.darkGrass();
            const opts = T.gatherOptions();
            out.gatherOk = Object.fromEntries(opts.map(o => [o.id, o.ok]));
            Game.world.grid[pos.y][pos.x] = Tile.grass();
            out.plainGrassWorms = T.gatherOptions().find(o => o.id === 'worm').ok;
            Game.world.grid[pos.y][pos.x] = Tile.sand();
            out.sandWorms = T.gatherOptions().find(o => o.id === 'worm').ok;
            Game.world.grid[pos.y][pos.x] = Tile.darkGrass();
            const worms = T.state().bait.worm;
            const t0 = Game.Clock.totalMinutes();
            T.startGather('worm');
            let res = null; for (let i = 0; i < 100 && !res; i++) res = T.updateGather(0.5);
            out.gathered = {res: !!res, took: Game.Clock.totalMinutes() - t0, minutes: T.GATHER.worm.minutes, more: T.state().bait.worm >= worms};
            // A lure picked up goes in the tackle box, not the bag.
            const n = inv.items.length, spoons = T.state().lures.spoon;
            Game.Items.create('lureSpoon', pos.x, pos.y);
            Game.Items.pickupAt ? Game.Items.pickupAt(pos.x, pos.y) : Game.Items.pickupItemsAt(pos.x, pos.y);
            out.lurePickup = {bag: inv.items.length === n, spoons: T.state().lures.spoon - spoons};
            out.guide = F.catchCard({species: 'walleye', size: {inches: 15, lb: 1}, item: F.fishItem(F.BY_ID.walleye, {inches: 15, lb: 1}), page: 'guide'})
                .sections[1].lines.join(' ');
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.pikeSpoon > 2 * r.pikeWorm, 'pike should take a spoon far better than a worm: ' + JSON.stringify(r));
    assert(r.gillWorm > 3 * r.gillSpoon, 'bluegill should take a worm far better than a spoon');
    assert(r.walleyeJigDrop > 1.3 * r.walleyeJigFlat, 'a jig should fish a drop-off best');
    assert(r.bullheadBottom > 1.3, 'on an open bottom, a bottom rig should beat a bobber for bullheads: ' + r.bullheadBottom);
    assert(r.duskLow > 0.9, 'the dusk moment should be low light (got ' + r.duskLow + ')');
    assert(r.topDusk > 1.5 * r.topNoon, 'topwater should work best in low light: ' + r.topDusk + ' vs ' + r.topNoon);
    assert(r.iceCast === 0 && !r.iceUsable && r.iceJig, 'no casting lures through the ice, but jigging works');
    assert(r.noBoxRig === null && r.boxRig === 'bobber-worm', 'without a tackle box it is a bare hook; with one, the starter rig');
    assert(r.baitSpent.bite && r.baitSpent.after === r.baitSpent.before - 1, 'a bite should use up a worm: ' + JSON.stringify(r.baitSpent));
    assert(!r.outOfBait.ok && r.outOfBait.reason === 'rig', 'with no worms left, the rig should not cast');
    assert(r.snag.snag && r.snag.spinners === 0, 'a snag that does not come free should lose the spinner: ' + JSON.stringify(r.snag));
    assert(r.gatherOk.worm && r.gatherOk.minnow && r.plainGrassWorms && !r.sandWorms, 'worms in any grass (not sand), minnows by the water: ' + JSON.stringify(r));
    assert(r.gathered.res && r.gathered.took === r.gathered.minutes && r.gathered.more, 'gathering should take its time: ' + JSON.stringify(r.gathered));
    assert(r.lurePickup.bag && r.lurePickup.spoons === 1, 'a found lure should go in the tackle box: ' + JSON.stringify(r.lurePickup));
    assert(/Takes .* best\./.test(r.guide), 'the field guide should say what a fish takes: ' + r.guide);
}

function testFishingRules() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const R = Game.FishingRules;
            const d = (year, month, day) => ({year, month, day});
            const open = (id, date) => R.season(id, date).open;
            const out = {
                opener2019: R.opener(2019), opener2020: R.opener(2020),
                walleyeSep: open('walleye', d(2019, 9, 7)), walleyeJan: open('walleye', d(2020, 1, 15)),
                walleyeApr: open('walleye', d(2020, 4, 1)), walleyeAprWhy: R.season('walleye', d(2020, 4, 1)).why,
                walleyeOpener: open('walleye', d(2020, 5, 9)),
                bassCatchRelease: open('largemouth', d(2020, 5, 15)), bassHarvest: open('largemouth', d(2020, 5, 30)),
                muskieDec: open('muskie', d(2019, 12, 15)), muskieJune: open('muskie', d(2020, 6, 10)),
                troutOct: open('laketrout', d(2019, 10, 15)), troutFeb: open('laketrout', d(2020, 2, 1)),
                sturgeon: open('sturgeon', d(2019, 9, 7)), bluegillMar: open('bluegill', d(2020, 3, 15))
            };
            const sep = d(2019, 9, 7);
            const t = R.freshTally(0);
            out.pikeSlot = R.verdict('pike', 24, sep, t);
            out.pikeSmall = R.verdict('pike', 20, sep, t).keep;
            R.count('walleye', 22, t);
            out.secondBigWalleye = R.verdict('walleye', 23, sep, t);
            out.smallWalleye = R.verdict('walleye', 15, sep, t).keep;
            for (let i = 0; i < 20; i++) R.count('bluegill', 7, t);
            out.overSunfish = R.verdict('pumpkinseed', 6, sep, t);
            out.carp = R.verdict('carp', 25, sep, t).keep;
            out.shortMuskie = R.verdict('muskie', 50, sep, t);

            // In a cast: a fish the rules won't let you keep goes back, but is logged.
            const F = Game.Fishing;
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (inBounds(x, y)) g0[y][x] = Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (inBounds(x, y)) g0[y][x] = Tile.water();
            Game.Areas.saveCurrentOverworldSection();
            Game.state.timeMinutes = 12 * 60; Game.Weather.force = 0;
            Game.Forest.enterShore(1, 0, Tile.water());
            Game.world.overworldTransition = null;
            const water = F.startTarget();
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            const realVerdict = R.verdict;
            R.verdict = () => ({keep: false, why: 'testing the rules'});
            const before = inv.items.length;
            const res = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            R.verdict = realVerdict;
            const card = Game.state.catch && F.catchCard(Object.assign({}, Game.state.catch, {page: 'choice'}));
            F.decide(true);     // trying to keep it anyway
            out.released = {caught: res.caught, legal: res.legal, bagSame: inv.items.length === before,
                logged: !!(Game.state.fishLog[res.species] && Game.state.fishLog[res.species].caught === 1),
                canKeep: card && card.canKeep, card: card && card.lines.join(' '), mode: Game.Screens.name()};
            // A keeper counts toward today's limit, once kept.
            const second = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            const decided = F.decide(true);
            // (Rough fish such as rock bass have no limit to count toward.)
            const hasLimit = !!R.GROUP[second.species];
            out.keptCounts = !!decided && decided.kept && R.todaysLimits().length === (hasLimit ? 1 : 0);
            out.keptDebug = JSON.stringify({decided, limits: R.todaysLimits(), tally: R.todaysTally(), mode: Game.Screens.name()});
            out.describe = R.describe('walleye', d(2019, 9, 7)).join(' ');
            out.describeClosed = R.describe('muskie', d(2019, 12, 15)).join(' ');
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.opener2019.month === 5 && r.opener2019.day === 11 && r.opener2020.day === 9, 'the opener should be May 11, 2019 and May 9, 2020');
    assert(r.walleyeSep && r.walleyeJan && !r.walleyeApr && r.walleyeOpener, 'walleye should be open from the opener through February');
    assert(/May 9/.test(r.walleyeAprWhy), 'a closed season should say when it opens (got ' + r.walleyeAprWhy + ')');
    assert(!r.bassCatchRelease && r.bassHarvest, 'bass should be catch-and-release until Memorial Day weekend');
    assert(!r.muskieDec && r.muskieJune, 'muskie should be open June to December 1');
    assert(!r.troutOct && r.troutFeb, 'lake trout should be closed in the fall and open on the winter ice');
    assert(!r.sturgeon && r.bluegillMar, 'sturgeon go back; sunfish are open all year');
    assert(!r.pikeSlot.keep && /22 to 26/.test(r.pikeSlot.why) && r.pikeSmall, 'pike from 22 to 26 inches should go back');
    assert(!r.secondBigWalleye.keep && r.smallWalleye, 'only one walleye over 20 inches a day');
    assert(!r.overSunfish.keep && /20 sunfish/.test(r.overSunfish.why), 'sunfish should stop at the daily limit of 20 (bluegill and pumpkinseed together)');
    assert(r.carp, 'carp have no limit');
    assert(!r.shortMuskie.keep, 'a muskie under 54 inches should go back');
    assert(r.released.caught && !r.released.legal && !r.released.canKeep && r.released.bagSame && r.released.logged
        && /testing the rules/.test(r.released.card) && r.released.mode !== 'catch',
        'a fish the rules forbid should only be let go, still logged, and the card should say why (got ' + JSON.stringify(r.released) + ')');
    assert(/limit: 6 walleye/.test(r.describe) && /one over 20/.test(r.describe) && /Open today/.test(r.describe), 'the field guide should give the walleye rules (got ' + r.describe + ')');
    assert(/Not today/.test(r.describeClosed) && /June/.test(r.describeClosed), 'the field guide should say when a closed season opens (got ' + r.describeClosed + ')');
    assert(r.keptCounts, 'a kept fish should count toward today\'s limit (' + r.keptDebug + ')');
}

testIndexScriptOrderMatchesManifest();
testEventBusResetScopes();
testStateResetsToFresh();
testSkyUpdatesWithoutRenderer();
testScreenStack();
testModulesKeepTheirNames();
initializeSession();
testGeneratedDungeon();
testOverworldSeedChangesBetweenGames();
testStartIsNeverStranded();
testStairsReachable();
testTurnProcessing();
testOverworldMapToggle();
testDungeonEntryAndExit();
testDungeonBacktrackingAndPersistence();
testDungeonMaxDepthMatchesEntryLevel();
testDungeonStairsRespectMaxDepth();
testOldDungeonDepthDoesNotIncreaseAfterLevelUp();
testAdditionalDungeonEntrancePersistence();
testOverworldSectionTravelAndPersistence();
testOverworldWaterAndBridgeShapes();
testDayNightClock();
testMoonPhases();
testWindSway();
testCloudShadows();
testWeatherRain();
testWeatherSimulation();
testSnowAndWind();
testFallingLeaves();
testFireflies();
testForestChunks();
testScreenSeams();
testFallFoliage();
testCombatDamageEvent();
testItemCreatedEvent();
testItemTaxonomy();
testNewItemEffects();
testBedroll();
testStartBedrollReachable();
testFishingPoleDelivery();
testShoreChunks();
testWaterFeatures();
testFishing();
testFishingRules();
testShoreTime();
testTackle();
testMonsterCreatedEvent();

console.log('Smoke tests passed');
