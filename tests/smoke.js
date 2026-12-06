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

function testNamespaceAliases() {
    const result = run(`
        ({
            itemDataFor: Game.Items.dataFor === itemDataFor,
            itemCreate: Game.Items.create === createItem,
            itemCreateFromData: Game.Items.createFromData === createItemFromData,
            itemSpawn: Game.Items.spawnAvoiding === spawnItemsAvoiding,
            itemDropLoot: Game.Items.dropLoot === dropLoot,
            itemPickup: Game.Items.pickupAt === pickupItemsAt,
            itemUse: Game.Items.useInventoryItem === useInventoryItem,
            itemDrop: Game.Items.dropInventoryItem === dropInventoryItem,
            monsterDataFor: Game.Monsters.dataFor === monsterDataFor,
            monsterCreateFromData: Game.Monsters.createFromData === createMonsterFromData,
            monsterSpawn: Game.Monsters.spawnAvoiding === spawnMonstersModular,
            monsterProcessAI: Game.Monsters.processAI === processMonsterAI
        });
    `);

    for (const [name, matches] of Object.entries(result)) {
        assert(matches, `namespace alias should match legacy function: ${name}`);
    }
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
            gridRows: Game.world.dungeonGrid.length,
            gridCols: Game.world.dungeonGrid[0] ? Game.world.dungeonGrid[0].length : 0,
            playerEid: Game.world.playerEid,
            playerWalkable: playerPos ? Game.world.dungeonGrid[playerPos.y][playerPos.x].walkable : false,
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
                const reach = startAreaReach(p.x, p.y);
                if (!reach.touchesEdge) stranded++;
                if (reach.size < MIN_START_LAND_TILES) tooSmall++;
            }

            // A sealed-off start (like an island in a lake) must be caught.
            Game.Controller.initGame();
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
                for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                    const onStrip = x === p.x && y >= 4 && y <= p.y;
                    if (!onStrip) Game.world.dungeonGrid[y][x] = Tile.water();
                }
            }
            const islandDetected = !startAreaIsPlayable(p);
            carveStartEscapePath(p);
            const escapeWorks = startAreaReach(p.x, p.y).touchesEdge;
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
                    if (inBounds(nx, ny) && Game.world.dungeonGrid[ny][nx].walkable) {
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
                Game.Systems.World.exitDungeon();
            }

            Game.Controller.handleMapToggle();
            const openedInOverworld = Game.state.uiMode === 'map';
            const savedCurrentSection = !!Game.world.overworldSections[overworldSectionKey(Game.world.overworldSection)];
            // Stand-in screens to pan across (put back below, so later tests
            // don't walk into copies of this one).
            const realSections = {};
            for (let sx = 1; sx <= 7; sx++) {
                realSections[sx + ',0'] = Game.world.overworldSections[sx + ',0'];
                Game.world.overworldSections[sx + ',0'] = Game.Systems.World.cloneGrid(Game.world.dungeonGrid);
            }
            Game.Controller.handleMapPan(1, 0);
            const pannedEast = Game.state.mapView.x === 1 && Game.state.mapView.y === 0;
            const startedSmoothPan = !!Game.state.mapTransition &&
                Game.state.mapTransition.from.x === 0 &&
                Game.state.mapTransition.to.x === 1;
            Game.Controller.handleMapPan(10, 0);
            const clampedEast = Game.state.mapView.x === 2;
            Game.Controller.handleMapPan(-10, 0);
            const clampedWest = Game.state.mapView.x === 0;

            Game.Controller.handleMapToggle();
            const closed = Game.state.uiMode === 'game';
            for (const key of Object.keys(realSections)) {
                if (realSections[key]) Game.world.overworldSections[key] = realSections[key];
                else delete Game.world.overworldSections[key];
            }

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Systems.World.enterDungeon();
            Game.Controller.handleMapToggle();
            const blockedInDungeon = Game.state.uiMode === 'game';
            Game.Systems.World.exitDungeon();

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
            Game.Systems.World.enterDungeon();
            const dungeonPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const entryTile = Game.world.dungeonGrid[dungeonPos.y][dungeonPos.x];
            const inDungeon = Game.state.area === 'dungeon' && Game.state.floor === -1;
            const hasUpStairs = entryTile && entryTile.glyph === '<';
            const hasDownStairs = Number.isInteger(Game.world.stairsPos.x) && Number.isInteger(Game.world.stairsPos.y);

            Game.Systems.World.exitDungeon({x: 1, y: 0});
            const overworldPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const returnTile = Game.world.dungeonGrid[overworldPos.y][overworldPos.x];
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
            Game.Systems.World.enterDungeon();

            let marker = null;
            for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1 && !marker; y++) {
                for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                    const tile = Game.world.dungeonGrid[y][x];
                    if (tile.walkable && tile.glyph !== '<' && tile.glyph !== '>') {
                        marker = {x, y};
                        Game.world.dungeonGrid[y][x] = Tile.specialFloor([1, 2, 3]);
                        break;
                    }
                }
            }

            Game.Systems.World.nextLevel();
            const reachedLowerFloor = Game.state.area === 'dungeon' && Game.state.floor === -2;

            Game.Systems.World.previousLevel();
            const returnedToFirstFloor = Game.state.area === 'dungeon' && Game.state.floor === -1;
            const markerTile = marker ? Game.world.dungeonGrid[marker.y][marker.x] : null;
            const markerPersisted = markerTile && markerTile.color[0] === 1 &&
                markerTile.color[1] === 2 && markerTile.color[2] === 3;

            Game.Systems.World.previousLevel();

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
                Game.Systems.World.exitDungeon();
            }

            let section = null;
            for (let sy = -5; sy <= 5 && !section; sy++) {
                for (let sx = -5; sx <= 5; sx++) {
                    const id = sx + ',' + sy;
                    if ((sx !== 0 || sy !== 0) && sectionHasDungeon({x: sx, y: sy}) && !Game.world.dungeons[id]) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Systems.World.loadOverworldSection(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Systems.World.enterDungeon();
            const hasDownStairs = Number.isInteger(Game.world.stairsPos.x) && Number.isInteger(Game.world.stairsPos.y);
            Game.Systems.World.nextLevel();

            const stoppedAtFirstFloor = Game.state.area === 'dungeon' && Game.state.floor === -1;
            const activeDungeon = Game.Systems.World.getActiveDungeon();
            const maxDepth = activeDungeon ? activeDungeon.maxDepth : null;

            Game.Systems.World.exitDungeon();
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
                Game.Systems.World.exitDungeon();
            }

            let section = null;
            for (let sy = -6; sy <= 6 && !section; sy++) {
                for (let sx = -6; sx <= 6; sx++) {
                    const id = sx + ',' + sy;
                    if ((sx !== 0 || sy !== 0) && sectionHasDungeon({x: sx, y: sy}) && !Game.world.dungeons[id]) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Systems.World.loadOverworldSection(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Systems.World.enterDungeon();

            const stairs = {x: p.x + 1, y: p.y};
            Game.world.dungeonGrid[stairs.y][stairs.x] = Tile.stairs();
            const beforeFloor = Game.state.floor;
            p.x = Math.max(0, stairs.x - 1);
            p.y = stairs.y;
            if (!Game.world.dungeonGrid[p.y][p.x].walkable) {
                Game.world.dungeonGrid[p.y][p.x] = Tile.floor();
            }

            Game.Systems.Movement.handleMove(Game.world.playerEid, stairs.x, stairs.y);
            const afterFloor = Game.state.floor;
            const stillActiveDungeon = Game.state.area === 'dungeon' &&
                Game.world.activeDungeonId === section.x + ',' + section.y;

            Game.Systems.World.exitDungeon();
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
                Game.Systems.World.exitDungeon();
            }

            let section = null;
            for (let sy = -7; sy <= 7 && !section; sy++) {
                for (let sx = -7; sx <= 7; sx++) {
                    const id = sx + ',' + sy;
                    if ((sx !== 0 || sy !== 0) && sectionHasDungeon({x: sx, y: sy}) && !Game.world.dungeons[id]) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Systems.World.loadOverworldSection(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Systems.World.enterDungeon();
            const firstEntryMaxDepth = Game.Systems.World.getActiveDungeon().maxDepth;
            Game.Systems.World.exitDungeon();

            p.x = Game.world.dungeonEntrancePos.x;
            p.y = Game.world.dungeonEntrancePos.y;
            prog.level = 2;
            Game.Systems.World.enterDungeon();
            const secondEntryMaxDepth = Game.Systems.World.getActiveDungeon().maxDepth;
            const hasDownStairs = Number.isInteger(Game.world.stairsPos.x) && Number.isInteger(Game.world.stairsPos.y);
            Game.Systems.World.nextLevel();
            const stayedOnFirstFloor = Game.state.area === 'dungeon' && Game.state.floor === -1;

            Game.Systems.World.exitDungeon();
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
                Game.Systems.World.exitDungeon();
            }

            let section = null;
            for (let sy = -4; sy <= 4 && !section; sy++) {
                for (let sx = -4; sx <= 4; sx++) {
                    if ((sx !== 0 || sy !== 0) && sectionHasDungeon({x: sx, y: sy})) {
                        section = {x: sx, y: sy};
                        break;
                    }
                }
            }
            if (!section) return {foundSection: false};

            Game.Systems.World.loadOverworldSection(section);
            const entrance = Game.world.dungeonEntrancePos;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = entrance.x;
            p.y = entrance.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Systems.World.enterDungeon();
            const dungeonId = Game.world.activeDungeonId;

            let marker = null;
            for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1 && !marker; y++) {
                for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                    const tile = Game.world.dungeonGrid[y][x];
                    if (tile.walkable && tile.glyph !== '<' && tile.glyph !== '>') {
                        marker = {x, y};
                        Game.world.dungeonGrid[y][x] = Tile.specialFloor([9, 8, 7]);
                        break;
                    }
                }
            }

            Game.Systems.World.exitDungeon();
            const returnedToSection = Game.world.overworldSection.x === section.x &&
                Game.world.overworldSection.y === section.y;

            p.x = entrance.x;
            p.y = entrance.y;
            Game.Systems.World.enterDungeon();
            const markerTile = marker ? Game.world.dungeonGrid[marker.y][marker.x] : null;
            const markerPersisted = markerTile && markerTile.color[0] === 9 &&
                markerTile.color[1] === 8 && markerTile.color[2] === 7;
            const reenteredSameDungeon = Game.world.activeDungeonId === dungeonId;

            Game.Systems.World.exitDungeon();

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
                Game.Systems.World.exitDungeon();
            }
            // Walking into a tree at a section edge enters the forest, so make
            // sure the crossing points are open ground for this test.
            const midY = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.World.loadOverworldSection({x: 1, y: 0});
            Game.world.dungeonGrid[midY][0] = Tile.grass();
            Game.Systems.World.saveCurrentOverworldSection();
            Game.Systems.World.loadOverworldSection({x: 0, y: 0});
            Game.world.dungeonGrid[midY][Game.config.DUNGEON_WIDTH - 1] = Tile.grass();

            Game.world.dungeonGrid[1][1] = Tile.specialFloor([4, 5, 6]);

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.config.DUNGEON_WIDTH - 1;
            p.y = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.Movement.handleMove(Game.world.playerEid, Game.config.DUNGEON_WIDTH, p.y);

            const movedEast = Game.state.area === 'overworld' &&
                Game.world.overworldSection.x === 1 &&
                Game.world.overworldSection.y === 0 &&
                p.x === 0;
            Game.world.overworldTransition = null;

            Game.world.dungeonGrid[2][2] = Tile.specialFloor([7, 8, 9]);

            p.x = 0;
            p.y = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);

            const returnedWest = Game.world.overworldSection.x === 0 &&
                Game.world.overworldSection.y === 0 &&
                p.x === Game.config.DUNGEON_WIDTH - 1;
            Game.world.overworldTransition = null;
            const marker = Game.world.dungeonGrid[1][1];
            const originPersisted = marker && marker.color[0] === 4 &&
                marker.color[1] === 5 && marker.color[2] === 6;

            p.x = Game.config.DUNGEON_WIDTH - 1;
            p.y = Math.floor(Game.config.DUNGEON_HEIGHT / 2);
            Game.Systems.Movement.handleMove(Game.world.playerEid, Game.config.DUNGEON_WIDTH, p.y);
            const eastMarker = Game.world.dungeonGrid[2][2];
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
                grid: Game.world.dungeonGrid, section: Game.world.overworldSection, area: Game.state.area,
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
                    Game.Systems.World.loadOverworldSection(s);
                    grids[s.x + ',' + s.y] = Game.world.dungeonGrid;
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
            Game.world.dungeonGrid = saved.grid; Game.world.overworldSection = saved.section; Game.state.area = saved.area;
            Game.world.dungeons = saved.dungeons; Game.world.rooms = saved.rooms;
            return {mismatches, pairs, matchedBlocked, sameEitherOrder,
                outcomes: [seamOutcome('tree', 'open', 0.1), seamOutcome('open', 'tree', 0.1), seamOutcome('tree', 'open', 0.9),
                    seamOutcome('open', 'rock', 0.9), seamOutcome('tree', 'fixed', 0.1), seamOutcome('rock', 'tree', 0.5)]};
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
            if (Game.state.area !== 'overworld') Game.Systems.World.exitDungeon();
            Game.world.forestPath = [];
            Game.world.forestSections = {};
            Game.world.overworldTransition = null;
            Game.Systems.World.loadOverworldSection({x: 0, y: 0});

            const W = Game.config.DUNGEON_WIDTH;
            const H = Game.config.DUNGEON_HEIGHT;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const origin = Game.world.overworldSections['0,0'];

            // A tree with open grass to its west, in the middle of the section.
            const tx = 12, ty = 8;
            Game.world.dungeonGrid[ty][tx] = Tile.tree();
            Game.world.dungeonGrid[ty][tx - 1] = Tile.grass();
            p.x = tx - 1; p.y = ty;
            Game.Systems.Movement.handleMove(Game.world.playerEid, tx, ty);
            Game.world.overworldTransition = null;

            const depth1 = Game.Forest.depth();
            const grid1 = Game.world.dungeonGrid;
            const size1 = {w: grid1[0].length, h: grid1.length};
            const enteredWestEdge = p.x === 0 && grid1[p.y][p.x].walkable;
            const overworldUntouched = Game.world.overworldSections['0,0'][ty][tx].special === 'tree';
            grid1[2][2] = Tile.specialFloor([1, 2, 3]);

            // Go one level deeper through a tree inside the chunk.
            Game.world.dungeonGrid[p.y][1] = Tile.tree();
            Game.Systems.Movement.handleMove(Game.world.playerEid, 1, p.y);
            Game.world.overworldTransition = null;
            const depth2 = Game.Forest.depth();
            const size2 = {w: Game.world.dungeonGrid[0].length, h: Game.world.dungeonGrid.length};

            // Walk back out west: depth 2 -> depth 1, beside the inner tree (x=0).
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);
            Game.world.overworldTransition = null;
            const backToDepth1 = Game.Forest.depth() === 1 && p.x === 0;
            const markerKept = Game.world.dungeonGrid[2][2].color[0] === 1;

            // Walk west again: leaves the chunk and lands beside the original tree.
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);
            Game.world.overworldTransition = null;
            const emerged = Game.Forest.depth() === 0 &&
                Game.world.overworldSection.x === 0 && Game.world.overworldSection.y === 0 &&
                p.x === tx - 1 && p.y === ty;

            // Re-entering the same tree restores the same chunk.
            Game.Systems.Movement.handleMove(Game.world.playerEid, tx, ty);
            Game.world.overworldTransition = null;
            const persisted = Game.Forest.depth() === 1 && Game.world.dungeonGrid[2][2].color[0] === 1;
            Game.Systems.Movement.handleMove(Game.world.playerEid, -1, p.y);
            Game.world.overworldTransition = null;

            // Depth limit.
            Game.world.forestPath = [{key: 'a', treeX: 1, treeY: 1}, {key: 'b', treeX: 1, treeY: 1},
                {key: 'c', treeX: 1, treeY: 1}, {key: 'd', treeX: 1, treeY: 1}];
            const blockedAtMax = Game.Forest.enter(1, 1, 1, 0) === false;
            Game.world.forestPath = [];
            Game.Systems.World.loadOverworldSection({x: 0, y: 0});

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
            Game.Systems.World.loadOverworldSection({x: 0, y: 0});

            let isolatedWater = 0;
            let invalidBridges = 0;
            let wideBridgeComponents = 0;
            let bridgeComponents = 0;
            const visitedBridge = new Set();

            function isWaterLike(x, y) {
                if (!inBounds(x, y)) return false;
                const special = Game.world.dungeonGrid[y][x].special;
                return special === 'water' || special === 'ocean';
            }

            function isLandLike(x, y) {
                return inBounds(x, y) && !isWaterLike(x, y) &&
                    Game.world.dungeonGrid[y][x].special !== 'bridge';
            }

            function isBridgeApproach(x, y) {
                return inBounds(x, y) &&
                    Game.world.dungeonGrid[y][x].walkable &&
                    !isWaterLike(x, y) &&
                    Game.world.dungeonGrid[y][x].special !== 'bridge' &&
                    Game.world.dungeonGrid[y][x].special !== 'dungeonEntrance';
            }

            function isBridge(x, y) {
                return inBounds(x, y) && Game.world.dungeonGrid[y][x].special === 'bridge';
            }

            for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
                for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                    const special = Game.world.dungeonGrid[y][x].special;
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
            if (Game.state.area !== 'overworld') Game.Systems.World.exitDungeon();
            Game.world.forestPath = [];
            Game.world.overworldTransition = null;
            Game.Systems.World.loadOverworldSection({x: 0, y: 0});
            const grid = Game.world.dungeonGrid;
            let tx = -1, ty = -1;
            for (let y = 0; y < grid.length && tx < 0; y++) for (let x = 0; x < grid[0].length; x++) if (grid[y][x].special === 'tree') { tx = x; ty = y; break; }
            const sameTree = tx < 0 || F.treeAt(grid, tx, ty) === F.treeAt(grid, tx, ty);
            const strangerUnknown = F.treeAt(grid.map(r => r.slice()), 0, 0) === null;
            const cloneSame = tx < 0 || F.treeAt(Game.Systems.World.cloneGrid(grid), tx, ty) === F.treeAt(grid, tx, ty);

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
            for (let y = 1; y < Game.world.dungeonGrid.length - 1 && crossY < 0; y++) {
                if (seamKind(Game.world.dungeonGrid[y][W - 1]) === 'open') crossY = y;
            }
            const before = genesOf(Game.world.dungeonGrid);
            p.x = W - 1; p.y = crossY;
            Game.Systems.Movement.handleMove(Game.world.playerEid, W, crossY);
            const slide = Game.world.overworldTransition;
            const slideOk = !!slide && slide.fromGrid.place && slide.toGrid.place &&
                JSON.stringify(genesOf(slide.fromGrid)) === JSON.stringify(before) &&
                JSON.stringify(genesOf(slide.toGrid)) === JSON.stringify(genesOf(Game.world.dungeonGrid)) &&
                genesOf(slide.fromGrid).every(g => g !== null);
            Game.world.overworldTransition = null;

            // Into a forest chunk: the slide's far side is the chunk, with its own place.
            const g2 = Game.world.dungeonGrid;
            g2[8][12] = Tile.tree(); g2[8][11] = Tile.grass();
            p.x = 11; p.y = 8;
            Game.Systems.Movement.handleMove(Game.world.playerEid, 12, 8);
            const fslide = Game.world.overworldTransition;
            const forestOk = !!fslide && fslide.toGrid.place && fslide.toGrid.place.kind === 'forest' &&
                fslide.fromGrid.place && fslide.fromGrid.place.kind === 'overworld' &&
                JSON.stringify(genesOf(fslide.toGrid)) === JSON.stringify(genesOf(Game.world.dungeonGrid));
            Game.world.overworldTransition = null;
            Game.world.forestPath = [];
            Game.Systems.World.loadOverworldSection({x: 0, y: 0});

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

function testBedroll() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const W = Game.Systems.World;
            const bedrolls = () => Game.ECS.getEntitiesWith(['item', 'position'])
                .filter(eid => Game.ECS.getComponent(eid, 'item').effect === 'sleep');
            const start = bedrolls();
            const pos = start.length ? Game.ECS.getComponent(start[0], 'position') : null;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const near = pos && Math.abs(pos.x - p.x) + Math.abs(pos.y - p.y) <= 6;
            const onWalkable = pos && Game.world.dungeonGrid[pos.y][pos.x].walkable;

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
            const pages = Game.state.notice ? Game.state.notice.pages : [];
            const notice = {mode: Game.state.uiMode, pageCount: pages.length, title: pages[0] && pages[0].title,
                mentionsNight: !!(pages[0] && pages[0].lines.join(' ').match(/night/)),
                mentionsStorm: !!(pages[0] && pages[0].lines.join(' ').match(/storm/))};
            Game.state.notice = null; Game.state.uiMode = 'game';
            Game.Items.create('bedroll', bp.x, bp.y);
            Game.Items.pickupAt(bp.x, bp.y);
            notice.again = Game.state.uiMode === 'notice';
            inv.items.splice(inv.items.findIndex((item, i) => item.effect === 'sleep' && i !== index), 1);

            // Make camp beside the player only when the test wants it.
            const grid = Game.world.dungeonGrid;
            const ring = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
                .filter(([dx, dy]) => inBounds(p.x + dx, p.y + dy));
            const setRing = (make) => ring.forEach(([dx, dy]) => { grid[p.y + dy][p.x + dx] = make(); });
            setRing(Tile.grass);

            Game.Weather.force = 0;   // clear skies
            Game.state.timeMinutes = 12 * 60;
            const dayUse = Game.Items.useInventoryItem(index);
            const dayTime = Game.state.timeMinutes;
            // From the inventory screen: it stays open and shows why.
            Game.state.uiMode = 'inventory';
            Game.state.invSelIndex = index;
            Game.Controller.handleInventoryUse();
            const invFail = {mode: Game.state.uiMode, notice: Game.state.invNotice};
            Game.Controller.handleInventorySelect('down');
            invFail.clearedOnMove = Game.state.invNotice === null;
            Game.state.uiMode = 'game';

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
            const camp = Game.Items.campSiteAt(p.x, p.y);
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
                Game.Items.healWhileSleeping(sl, Game.world.playerEid);
                const midHp = hp.hp;
                Game.Clock.updateSleep(sl.startMs + ms);
                Game.Items.healWhileSleeping(sl, Game.world.playerEid);
                const slept = sl.to - sl.from;
                const r = {slept, healed: hp.hp - startHp, midway: midHp - startHp,
                    expected: Math.min(missing, Math.ceil(missing / 2 * slept / 480 - 1e-9))};
                hp.hp = hp.maxHp;
                return r;
            }
            const heal = {long: sleepFrom(22 * 60, 41), short: sleepFrom(5 * 60 + 30, 41),
                full: sleepFrom(22 * 60, 0), eight: Game.Items.sleepHealing(41, 8 * 60),
                twelve: Game.Items.sleepHealing(41, 12 * 60), twenty: Game.Items.sleepHealing(41, 20 * 60)};

            // The camping-spot badge: a camp site (water + tree), then a plain spot.
            setRing(Tile.grass);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Tile.tree();
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Tile.water();
            const hint = {camp: Game.Items.campHint(Game.world.playerEid)};
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Tile.grass();
            hint.none = Game.Items.campHint(Game.world.playerEid);
            Game.state.timeMinutes = 12 * 60; Game.Weather.force = 0.6;
            hint.storm = Game.Items.campHint(Game.world.playerEid);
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

testIndexScriptOrderMatchesManifest();
testEventBusResetScopes();
testNamespaceAliases();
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
testMonsterCreatedEvent();

console.log('Smoke tests passed');
