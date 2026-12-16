// The world: the overworld and its screens, dungeons and their floors, forests, and moving between them.
const {run, assert} = require('./harness');

function testGeneratedDungeon() {
    const result = run(`
        const playerPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const playerHealth = Game.ECS.getComponent(Game.world.playerEid, 'health');
        ({
            gridRows: Game.world.grid.length,
            gridCols: Game.world.grid[0] ? Game.world.grid[0].length : 0,
            playerEid: Game.world.playerEid,
            playerWalkable: playerPos ? Game.world.grid[playerPos.y][playerPos.x].walkable : false,
            playerHp: playerHealth ? playerHealth.hp : 0,
            area: Game.Areas.where(),
            entranceX: Game.Dungeons.entranceHere().x,
            entranceY: Game.Dungeons.entranceHere().y
        });
    `);

    assert(result.gridRows === 17, 'dungeon grid should have expected row count');
    assert(result.gridCols === 25, 'dungeon grid should have expected column count');
    assert(Number.isInteger(result.playerEid), 'player entity should be created');
    assert(result.playerWalkable, 'player should spawn on a walkable tile');
    assert(result.playerHp === 100, 'player should start with expected HP');
    assert(result.area === 'overworld', 'new game should start in the overworld');
    assert(Number.isInteger(result.entranceX) && Number.isInteger(result.entranceY), 'dungeon entrance should be placed');
}

function testDungeonConnectivity() {
    const failure = run(`(() => {
        const random = Math.random;
        let seed = 2941;
        try {
            Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
            for (const floor of [-1, -5, -9, -12]) {
                for (let i = 0; i < 16; i++) {
                    const level = Game.DungeonGen.generateDungeon(floor);
                    const start = level.rooms[0];
                    for (const [x, y] of [[start.centerX(), start.centerY()], [1, 1]]) {
                        if (x === 1 && y === 1) Game.DungeonGen.connectPlayerToDungeon(level, x, y);
                        const reachable = Game.DungeonGen.reachableTilesFrom(level, x, y);
                        const total = level.grid.flat().filter(tile => tile.walkable).length;
                        if (reachable.length !== total) return {floor, i, x, y, reached: reachable.length, total};
                    }
                }
            }
        } finally {
            Math.random = random;
        }
    })()`);
    assert(!failure, 'every dungeon tile should be reachable by cardinal steps: ' + JSON.stringify(failure));
}

function testOverworldSeedChangesBetweenGames() {
    const result = run(`
        (() => {
            const seeds = new Set([Game.world.overworldSeed]);
            // Several new games can legitimately select the same fallback seed.
            for (let i=0; i<10 && seeds.size===1; i++) {
                Game.Controller.initGame();
                seeds.add(Game.world.overworldSeed);
            }
            return [...seeds];
        })()
    `);

    assert(result.every(Number.isInteger), 'overworld seeds should be integers');
    assert(result.length > 1, 'new games should explore different worlds');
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
            for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
                for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                    const onStrip = x === p.x && y >= 4 && y <= p.y;
                    if (!onStrip) Game.world.grid[y][x] = Game.Tile.water();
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

function testDragonAtFarthestPoint() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const generate = Game.DungeonGen.generateDungeon;
        const spawn = Game.Monsters.spawnAvoiding;
        let guard;
        try {
            Game.DungeonGen.generateDungeon = () => {
                const grid = Array.from({length: 17}, () => Array.from({length: 25}, Game.Tile.wall));
                for (let x = 2; x <= 9; x++) {
                    grid[2][x] = Game.Tile.floor();
                    grid[4][x] = Game.Tile.floor();
                }
                grid[3][9] = Game.Tile.floor();
                return {grid, rooms: [new Game.Room(2, 2, 1, 1)]};
            };
            Game.Monsters.spawnAvoiding = () => {
                guard = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), 2, 4);
            };
            Game.Dungeons.enter();
            const foes = Game.ECS.getEntitiesWith(['ai']);
            const dragon = foes.find(e => Game.ECS.getComponent(e, 'descriptor').sprite === 'dragon');
            const lair = Game.ECS.getComponent(dragon, 'position');
            const goblin = Game.ECS.getComponent(guard, 'position');
            return foes.length === 2 && lair.x === 2 && lair.y === 4 && (goblin.x !== 2 || goblin.y !== 4);
        } finally {
            Game.DungeonGen.generateDungeon = generate;
            Game.Monsters.spawnAvoiding = spawn;
            Game.Controller.initGame();
        }
    })()`);
    assert(result, 'the dragon gets the end of the winding corridor and the generated goblin survives separately');
}

function testDungeonPacks() {
    const result = run(`(() => {
        const random = Math.random;
        let seed = 2941;
        try {
            Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
            let pairs = 0, rats = 0, slimes = 0, sentries = 0;
            for (let i = 0; i < 12; i++) {
                Game.Places.clearEntities();
                Game.state.floor = -1;
                const level = Game.DungeonGen.generateDungeon(-1);
                const x = level.rooms[0].centerX(), y = level.rooms[0].centerY();
                Game.world.grid = level.grid;
                Game.DungeonGen.placeUpStairsAt(level, x, y);
                Game.Monsters.spawnAvoiding(x, y, level);
                const tiles = Game.DungeonGen.reachableTilesFrom(level, x, y);
                const lair = tiles[tiles.length - 1];
                const foes = Game.ECS.getEntitiesWith(['ai']).map(e => ({
                    ...Game.ECS.getComponent(e, 'position'), sprite: Game.ECS.getComponent(e, 'descriptor').sprite
                }));
                const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
                for (const foe of foes) {
                    if (!tiles.some(p => dist(p, foe) === 0) || level.grid[foe.y][foe.x].kind !== 'floor' ||
                        dist({x, y}, foe) < 4 || dist(lair, foe) < 3) return 'invalid spawn';
                    const group = foes.filter(f => dist(f, foe) < 4);
                    if (group.length > 2 || group.some(f => f !== foe && !dist(f, foe))) return 'crowded pack';
                    if (group.length === 2) pairs++;
                    if (foe.sprite === 'skeletonWarrior') {
                        sentries++;
                        if (group.some(f => f !== foe && f.sprite !== 'giantRat')) return 'over-budget sentry pack';
                    }
                    if (foe.sprite === 'giantRat') {
                        rats++;
                        if (![[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy]) =>
                            level.grid[foe.y+dy]?.[foe.x+dx]?.kind === 'wall')) return 'rat away from walls';
                    }
                    if (foe.sprite === 'slime') {
                        slimes++;
                        if (!level.rooms.some(r => foe.x >= r.x && foe.x < r.x+r.width &&
                            foe.y >= r.y && foe.y < r.y+r.height)) return 'slime outside rooms';
                    }
                }
            }
            return pairs > 0 && sentries > 0 && slimes > 0 && rats > slimes;
        } finally {
            Math.random = random;
            Game.Controller.initGame();
        }
    })()`);
    assert(result === true, 'first-floor packs should respect terrain, spacing and group size: ' + result);
}

function testStairsReachable() {
    const reachable = run(`
        (function() {
            const playerPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const target = Game.Dungeons.entranceHere();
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
                    if (Game.Util.inBounds(nx, ny) && Game.world.grid[ny][nx].walkable) {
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
        Game.Turn.process();
        ({
            before,
            after: Game.state.turnCount,
            playerExists: !!Game.ECS.getComponent(Game.world.playerEid, 'position')
        });
    `);

    assert(result.after >= result.before, 'turn processing should not move turn count backward');
    assert(result.playerExists, 'player should still exist after processing a turn');

    // With a speed boost the player gets exactly two actions per monster
    // turn: the monsters don't also skip turns at random.
    const speed = run(`
        (function() {
            const eid = Game.world.playerEid;
            // A monster that only counts its turns, run by the real monster AI.
            let monsterTurns = 0;
            Game.Monsters.behaviors.countTurns = {process() { monsterTurns++; }};
            const counter = Game.ECS.createEntity();
            Game.ECS.addComponent(counter, 'position', {x: -10, y: -10});
            Game.ECS.addComponent(counter, 'health', {hp: 1, maxHp: 1});
            Game.ECS.addComponent(counter, 'ai', {behavior: 'countTurns'});
            Game.Turn.reset();
            Game.Effects.add(eid, 'speed', 100);
            for (let i = 0; i < 20; i++) Game.Turn.process();
            Game.Effects.removeWhere(eid, e => e.type === 'speed');
            Game.ECS.destroyEntity(counter);
            delete Game.Monsters.behaviors.countTurns;
            Game.Turn.reset();
            return {monsterTurns, cleared: !Game.Effects.has(eid, 'speed')};
        })();
    `);
    assert(speed.monsterTurns === 10, 'a speed boost should give two player actions per monster turn, got ' + speed.monsterTurns + ' monster turns in 20 actions');
    assert(speed.cleared, 'the test should take its speed boost off again');
}

function testOverworldMapToggle() {
    const result = run(`
        (function() {
            if (!Game.Areas.outdoors()) {
                Game.Dungeons.exit();
            }

            const map = Game.Screens.open('map');
            const openedInOverworld = Game.Screens.is('map');
            const includesCottage = Game.Areas.overworldScreens().includes(Game.Places.get(Game.Cottage.key));
            const savedCurrentSection = Game.Places.overworld(Game.world.overworldSection).grid === Game.world.grid;
            // Stand-in screens to pan across (put back below, so later tests
            // don't walk into copies of this one).
            const base = Game.world.overworldSection;
            const realSections = {};
            for (let sx = 1; sx <= 7; sx++) {
                const section = {x:base.x+sx,y:base.y};
                const key = Game.Places.overworldKey(section);
                realSections[key] = Game.world.places[key];
                Game.world.places[key] = {grid: Game.world.grid.map(row => row.slice()), section};
            }
            map.pan(1, 0);
            const pannedEast = map.view.x === base.x+1 && map.view.y === base.y;
            const startedSmoothPan = !!map.transition &&
                map.transition.from.x === base.x &&
                map.transition.to.x === base.x+1;
            map.pan(10, 0);
            const clampedEast = map.view.x === base.x+2;
            map.pan(-10, 0);
            const clampedWest = map.view.x === base.x;

            map.input('Escape', {key: 'Escape', preventDefault() {}});
            const closed = Game.Screens.is('game');
            for (const key of Object.keys(realSections)) {
                if (realSections[key]) Game.world.places[key] = realSections[key];
                else delete Game.world.places[key];
            }

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Dungeons.enter();
            const refused = Game.Screens.open('map') === null;
            const blockedInDungeon = refused && Game.Screens.is('game');
            Game.Dungeons.exit();

            return {openedInOverworld, includesCottage, savedCurrentSection, pannedEast, startedSmoothPan, clampedEast, clampedWest, closed, blockedInDungeon};
        })();
    `);

    assert(result.openedInOverworld, 'map should open while in the overworld');
    assert(!result.includesCottage, 'the starter cottage interior should not appear on the overworld map');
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
            Game.Dungeons.enter();
            const dungeonPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const entryTile = Game.world.grid[dungeonPos.y][dungeonPos.x];
            const inDungeon = Game.Areas.where() === 'dungeon' && Game.state.floor === -1;
            const hasUpStairs = entryTile && entryTile.glyph === '<';
            const hasDownStairs = !!Game.Dungeons.downStairs();

            Game.Dungeons.exit({x: 1, y: 0});
            const overworldPos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const returnTile = Game.world.grid[overworldPos.y][overworldPos.x];
            const entrance = Game.Dungeons.entranceHere();

            return {
                inDungeon,
                hasUpStairs,
                hasDownStairs,
                area: Game.Areas.where(),
                floor: Game.state.floor,
                returnedWalkable: returnTile && returnTile.walkable,
                returnedBelow: overworldPos.x === entrance.x && overworldPos.y === entrance.y + 1
            };
        })();
    `);

    assert(result.inDungeon, 'Dungeons.enter() should move the player to dungeon floor -1');
    assert(result.hasUpStairs, 'dungeon entry tile should become an up stair');
    assert(result.hasDownStairs, 'dungeon should still place down stairs');
    assert(result.area === 'overworld' && result.floor === 0, 'Dungeons.exit() should return to the overworld');
    assert(result.returnedWalkable, 'player should return to a walkable overworld tile');
    assert(result.returnedBelow, 'player should come out below the entrance, whichever way they left the stair');
}

function testCaveMouths() {
    const result = run(`
        (function() {
            const G = Game.OverworldGen, W = Game.config.SCREEN_WIDTH, H = Game.config.SCREEN_HEIGHT;
            const bad = [];
            let mouths = 0;
            // Seven solid rock cells frame the entrance and its southern approach.
            const check = (grid, e, where) => {
                if (!e) return;
                mouths++;
                const at = (dx, dy) => grid[e.y + dy] && grid[e.y + dy][e.x + dx];
                if (!at(0, 0)?.walkable || at(0, 0).kind !== 'dungeonEntrance' || at(0, 0).caveCell !== 4) bad.push(where + ': no entrance');
                for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                    if ((dx === 0 && dy === 0) || (dx === 0 && dy === 1)) continue;
                    const t = at(dx, dy);
                    if (t?.kind !== 'rock' || Game.Tile.canWalk(t) || t.caveCell !== (dy+1)*3+dx+1) bad.push(where + ': invalid wall at ' + dx + ',' + dy);
                }
                if (!at(0, 1)?.walkable || at(0, 1).caveCell !== 7) bad.push(where + ': no way in below');
                const seen = new Set([e.x + ',' + (e.y + 1)]), queue = [{x: e.x, y: e.y + 1}];
                let edge = false;
                while (queue.length && !edge) {
                    const c = queue.shift();
                    if (c.x === 0 || c.y === 0 || c.x === W - 1 || c.y === H - 1) edge = true;
                    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        const nx = c.x + dx, ny = c.y + dy, k = nx + ',' + ny;
                        if (seen.has(k) || nx < 0 || ny < 0 || nx >= W || ny >= H || !grid[ny][nx].walkable) continue;
                        seen.add(k); queue.push({x: nx, y: ny});
                    }
                }
                if (!edge) bad.push(where + ': way in cut off');
            };
            const start = G.generateStart();
            check(start.grid, start.entrance, 'start');
            for (let sy = -6; sy <= 6; sy++) for (let sx = -6; sx <= 6; sx++) {
                if (sx === 0 && sy === 0) continue;
                const built = G.generateOverworldSection({x: sx, y: sy});
                check(built.grid, built.entrance, sx + ',' + sy);
            }
            return {mouths, bad: bad.slice(0, 8), badCount: bad.length};
        })();
    `);
    assert(result.mouths >= 5, 'there should be cave mouths to check: ' + result.mouths);
    assert(result.badCount === 0, result.badCount + ' cave mouths are wrong: ' + result.bad.join('; '));
}

function testDungeonBacktrackingAndPersistence() {
    const result = run(`
        (function() {
            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Dungeons.enter();

            let marker = null;
            for (let y = 1; y < Game.config.SCREEN_HEIGHT - 1 && !marker; y++) {
                for (let x = 1; x < Game.config.SCREEN_WIDTH - 1; x++) {
                    const tile = Game.world.grid[y][x];
                    if (tile.walkable && tile.glyph !== '<' && tile.glyph !== '>') {
                        marker = {x, y};
                        Game.world.grid[y][x] = Game.Tile.specialFloor([1, 2, 3]);
                        break;
                    }
                }
            }

            // Two monsters of the test's own on the floor (free floor tiles,
            // asleep): one killed, one moved.
            const monsters = () => Game.ECS.getEntitiesWith(['ai', 'position']);
            const freeSpot = () => {
                const occupied = new Set(Game.ECS.getEntitiesWith(['position']).map(e => {
                    const q = Game.ECS.getComponent(e, 'position'); return q.x + ',' + q.y;
                }));
                return Game.Util.findTile(Game.world.grid, (t, x, y) => t.walkable && t.kind === 'floor' && !occupied.has(x + ',' + y));
            };
            const addMonster = () => {
                const eid = Game.ECS.createEntity();
                Game.ECS.addComponent(eid, 'position', freeSpot());
                Game.ECS.addComponent(eid, 'health', {hp: 5, maxHp: 5});
                Game.ECS.addComponent(eid, 'ai', {behavior: 'chase', active: false});
                return eid;
            };
            const killed = addMonster(), mover = addMonster();
            const before = monsters();
            Game.ECS.destroyEntity(killed);
            const spot = freeSpot();
            const moved = Game.ECS.getComponent(mover, 'position');
            moved.x = spot.x; moved.y = spot.y;
            const firstGrid = Game.world.grid;
            // What the player has seen of the floor: what they see now, plus
            // a far corner marked as seen (as a mapping scroll would).
            const sight = () => Game.ECS.getComponent(Game.world.playerEid, 'vision').seen;
            sight().add(0, 0);
            const seenBefore = sight().size;

            Game.Dungeons.descend();
            const reachedLowerFloor = Game.Areas.where() === 'dungeon' && Game.state.floor === -2;
            const lowerFloorFresh = !sight().has(0, 0) && sight().size < seenBefore + 200;

            Game.Dungeons.climb();
            const returnedToFirstFloor = Game.Areas.where() === 'dungeon' && Game.state.floor === -1;
            const upTo = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const arrivedOnDownStairs = Game.world.grid[upTo.y][upTo.x].kind === 'downStairs';
            const markerTile = marker ? Game.world.grid[marker.y][marker.x] : null;
            const markerPersisted = markerTile && markerTile.color[0] === 1 &&
                markerTile.color[1] === 2 && markerTile.color[2] === 3;
            // The floor comes back as it was left: its own grid, the killed
            // monster still gone, the moved one where it was moved to.
            const after = monsters();
            const sameGrid = Game.world.grid === firstGrid && Game.world.places[Game.Areas.placeKey()].grid === firstGrid;
            const monstersKept = after.length === Math.max(0, before.length - 1) && (!moved ||
                after.some(e => { const q = Game.ECS.getComponent(e, 'position'); return q.x === spot.x && q.y === spot.y; }));
            const seenKept = sight().has(0, 0) && sight().size >= seenBefore;

            Game.Dungeons.climb();
            const finalArea = Game.Areas.where(), finalFloor = Game.state.floor;
            // Out and back in: the first floor is still as explored.
            Game.Dungeons.enter();
            const seenKeptAfterLeaving = Game.state.floor === -1 && sight().has(0, 0);
            Game.Dungeons.exit();

            return {
                lowerFloorFresh,
                seenKept,
                seenKeptAfterLeaving,
                reachedLowerFloor,
                returnedToFirstFloor,
                arrivedOnDownStairs,
                markerPersisted,
                sameGrid,
                monstersKept,
                hadMonsters: before.length,
                finalArea,
                finalFloor
            };
        })();
    `);

    assert(result.reachedLowerFloor, 'Dungeons.descend() should descend to floor -2');
    assert(result.returnedToFirstFloor, 'Dungeons.climb() from floor -2 should return to floor -1');
    assert(result.arrivedOnDownStairs, 'climbing back up should arrive on the down stairs of the floor above');
    assert(result.markerPersisted, 'returning to a dungeon floor should restore the existing layout');
    assert(result.sameGrid, 'a dungeon floor should come back as its own grid, not a copy');
    assert(result.monstersKept, 'the monsters on a dungeon floor should come back as they were left (' + result.hadMonsters + ' before)');
    assert(result.lowerFloorFresh, 'a floor reached for the first time should start unexplored, not with the floor above\'s map');
    assert(result.seenKept, 'climbing back to a dungeon floor should keep what the player had seen of it');
    assert(result.seenKeptAfterLeaving, 'leaving a dungeon and coming back should keep what the player had seen of its floors');
    assert(result.finalArea === 'overworld' && result.finalFloor === 0, 'Dungeons.climb() from floor -1 should exit to the overworld');
}

function testDungeonMaxDepthMatchesEntryLevel() {
    const result = run(`
        (function() {
            if (!Game.Areas.outdoors()) {
                Game.Dungeons.exit();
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

            Game.Places.showOverworld(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.Dungeons.entranceHere().x;
            p.y = Game.Dungeons.entranceHere().y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Dungeons.enter();
            const hasDownStairs = !!Game.Dungeons.downStairs();
            Game.Dungeons.descend();

            const stoppedAtFirstFloor = Game.Areas.where() === 'dungeon' && Game.state.floor === -1;
            const activeDungeon = Game.Dungeons.active();
            const maxDepth = activeDungeon ? activeDungeon.maxDepth : null;

            Game.Dungeons.exit();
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
            if (!Game.Areas.outdoors()) {
                Game.Dungeons.exit();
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

            Game.Places.showOverworld(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.Dungeons.entranceHere().x;
            p.y = Game.Dungeons.entranceHere().y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Dungeons.enter();

            const stairs = {x: p.x + 1, y: p.y};
            Game.world.grid[stairs.y][stairs.x] = Game.Tile.stairs();
            const beforeFloor = Game.state.floor;
            p.x = Math.max(0, stairs.x - 1);
            p.y = stairs.y;
            if (!Game.world.grid[p.y][p.x].walkable) {
                Game.world.grid[p.y][p.x] = Game.Tile.floor();
            }

            Game.Turn.move(Game.world.playerEid, stairs.x, stairs.y);
            const afterFloor = Game.state.floor;
            const stillActiveDungeon = Game.Areas.where() === 'dungeon' &&
                Game.world.activeDungeonId === section.x + ',' + section.y;

            Game.Dungeons.exit();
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
            if (!Game.Areas.outdoors()) {
                Game.Dungeons.exit();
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

            Game.Places.showOverworld(section);
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.Dungeons.entranceHere().x;
            p.y = Game.Dungeons.entranceHere().y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = 1;
            Game.Dungeons.enter();
            const firstEntryMaxDepth = Game.Dungeons.active().maxDepth;
            Game.Dungeons.exit();

            p.x = Game.Dungeons.entranceHere().x;
            p.y = Game.Dungeons.entranceHere().y;
            prog.level = 2;
            Game.Dungeons.enter();
            const secondEntryMaxDepth = Game.Dungeons.active().maxDepth;
            const hasDownStairs = !!Game.Dungeons.downStairs();
            Game.Dungeons.descend();
            const stayedOnFirstFloor = Game.Areas.where() === 'dungeon' && Game.state.floor === -1;

            Game.Dungeons.exit();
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
            if (!Game.Areas.outdoors()) {
                Game.Dungeons.exit();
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

            Game.Places.showOverworld(section);
            const entrance = Game.Dungeons.entranceHere();
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = entrance.x;
            p.y = entrance.y;

            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            prog.level = Math.max(prog.level, 2);
            Game.Dungeons.enter();
            const dungeonId = Game.world.activeDungeonId;

            let marker = null;
            for (let y = 1; y < Game.config.SCREEN_HEIGHT - 1 && !marker; y++) {
                for (let x = 1; x < Game.config.SCREEN_WIDTH - 1; x++) {
                    const tile = Game.world.grid[y][x];
                    if (tile.walkable && tile.glyph !== '<' && tile.glyph !== '>') {
                        marker = {x, y};
                        Game.world.grid[y][x] = Game.Tile.specialFloor([9, 8, 7]);
                        break;
                    }
                }
            }

            Game.Dungeons.exit();
            const returnedToSection = Game.world.overworldSection.x === section.x &&
                Game.world.overworldSection.y === section.y;

            p.x = entrance.x;
            p.y = entrance.y;
            Game.Dungeons.enter();
            const markerTile = marker ? Game.world.grid[marker.y][marker.x] : null;
            const markerPersisted = markerTile && markerTile.color[0] === 9 &&
                markerTile.color[1] === 8 && markerTile.color[2] === 7;
            const reenteredSameDungeon = Game.world.activeDungeonId === dungeonId;

            Game.Dungeons.exit();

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
            if (!Game.Areas.outdoors()) {
                Game.Dungeons.exit();
            }
            // Walking into a tree at a section edge enters the forest, so make
            // sure the crossing points are open ground for this test.
            const midY = Math.floor(Game.config.SCREEN_HEIGHT / 2);
            Game.Places.showOverworld({x: 1, y: 0});
            Game.world.grid[midY][0] = Game.Tile.grass();
            Game.Places.save();
            Game.Places.showOverworld({x: 0, y: 0});
            Game.world.grid[midY][Game.config.SCREEN_WIDTH - 1] = Game.Tile.grass();

            Game.world.grid[1][1] = Game.Tile.specialFloor([4, 5, 6]);

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.config.SCREEN_WIDTH - 1;
            p.y = Math.floor(Game.config.SCREEN_HEIGHT / 2);
            Game.Turn.move(Game.world.playerEid, Game.config.SCREEN_WIDTH, p.y);

            const movedEast = Game.Areas.where() === 'overworld' &&
                Game.world.overworldSection.x === 1 &&
                Game.world.overworldSection.y === 0 &&
                p.x === 0;

            Game.world.grid[2][2] = Game.Tile.specialFloor([7, 8, 9]);

            p.x = 0;
            p.y = Math.floor(Game.config.SCREEN_HEIGHT / 2);
            Game.Turn.move(Game.world.playerEid, -1, p.y);

            const returnedWest = Game.world.overworldSection.x === 0 &&
                Game.world.overworldSection.y === 0 &&
                p.x === Game.config.SCREEN_WIDTH - 1;
            const marker = Game.world.grid[1][1];
            const originPersisted = marker && marker.color[0] === 4 &&
                marker.color[1] === 5 && marker.color[2] === 6;

            p.x = Game.config.SCREEN_WIDTH - 1;
            p.y = Math.floor(Game.config.SCREEN_HEIGHT / 2);
            Game.Turn.move(Game.world.playerEid, Game.config.SCREEN_WIDTH, p.y);
            const eastMarker = Game.world.grid[2][2];
            const eastPersisted = eastMarker && eastMarker.color[0] === 7 &&
                eastMarker.color[1] === 8 && eastMarker.color[2] === 9;

            // A saved screen comes back exactly as it was left: generation's
            // clean-up passes (which would drop a bridge over dry land) don't
            // run again on load.
            for (let y = 4; y <= 6; y++) for (let x = 4; x <= 6; x++) Game.world.grid[y][x] = Game.Tile.grass();
            Game.world.grid[5][5] = Game.Tile.bridge();
            const kinds = grid => grid.map(row => row.map(t => t.kind).join(',')).join('|');
            const before = kinds(Game.world.grid);
            Game.Places.save();
            Game.Places.showOverworld({x: 0, y: 0});
            Game.Places.showOverworld({x: 1, y: 0});
            const loadedAsLeft = kinds(Game.world.grid) === before;

            return {
                movedEast,
                returnedWest,
                originPersisted,
                eastPersisted,
                loadedAsLeft
            };
        })();
    `);

    assert(result.movedEast, 'walking off the east edge should load the next overworld section');
    assert(result.returnedWest, 'walking off the west edge should return to the previous overworld section');
    assert(result.originPersisted, 'overworld origin section should persist changes');
    assert(result.eastPersisted, 'new overworld sections should persist after being visited');
    assert(result.loadedAsLeft, 'a saved overworld section should load exactly as it was left');
}

function testScreenSeams() {
    const result = run(`
        (function() {
            const saved = {
                seed: Game.world.overworldSeed, places: Game.world.places,
                grid: Game.world.grid, section: Game.world.overworldSection, area: Game.Areas.where(),
                dungeons: Game.world.dungeons
            };
            const blocked = (t) => t.kind === 'tree' || t.kind === 'rock';
            const around = [];
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) around.push({x: -2 + dx, y: -1 + dy}); // land near the start (far out is ocean)
            const visit = (order) => {
                Game.world.places = {};
                Game.world.dungeons = {};
                const grids = {};
                for (const s of order) {
                    Game.Places.showOverworld(s);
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
                    const flat = (g) => g.map(r => r.map(t => t.kind || '.').join('')).join('/');
                    if (flat(a[key]) !== flat(b[key])) sameEitherOrder = false;
                }
                const W = Game.config.SCREEN_WIDTH, H = Game.config.SCREEN_HEIGHT;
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
            Game.world.overworldSeed = saved.seed; Game.world.places = saved.places;
            Game.world.grid = saved.grid; Game.world.overworldSection = saved.section; Game.state.area = saved.area;
            Game.world.dungeons = saved.dungeons;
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
            if (!Game.Areas.outdoors()) Game.Dungeons.exit();
            Game.world.chunkPath = [];
            Game.state.forestPass = true;
            Game.Places.showOverworld({x: 0, y: 0});

            const W = Game.config.SCREEN_WIDTH;
            const H = Game.config.SCREEN_HEIGHT;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');

            // A tree with open grass to its west, in the middle of the section.
            const tx = 12, ty = 8;
            Game.world.grid[ty][tx] = Game.Tile.tree();
            Game.world.grid[ty][tx - 1] = Game.Tile.grass();
            p.x = tx - 1; p.y = ty;
            Game.Turn.move(Game.world.playerEid, tx, ty);

            const depth1 = Game.Chunks.depth();
            const where1 = Game.Areas.where() + ':' + Game.Areas.depth();
            const grid1 = Game.world.grid;
            const size1 = {w: grid1[0].length, h: grid1.length};
            const enteredWestEdge = p.x === 0 && grid1[p.y][p.x].walkable;
            const overworldUntouched = Game.world.places['ow:0,0'].grid[ty][tx].kind === 'tree';
            grid1[2][2] = Game.Tile.specialFloor([1, 2, 3]);

            // Go one level deeper through a tree inside the chunk.
            Game.world.grid[p.y][1] = Game.Tile.tree();
            Game.Turn.move(Game.world.playerEid, 1, p.y);
            const depth2 = Game.Chunks.depth();
            const where2 = Game.Areas.where() + ':' + Game.Areas.depth();
            const size2 = {w: Game.world.grid[0].length, h: Game.world.grid.length};

            // Walk back out west: depth 2 -> depth 1, beside the inner tree (x=0).
            Game.Turn.move(Game.world.playerEid, -1, p.y);
            const backToDepth1 = Game.Chunks.depth() === 1 && p.x === 0;
            const markerKept = Game.world.grid[2][2].color[0] === 1;

            // Walk west again: leaves the chunk and lands beside the original tree.
            Game.Turn.move(Game.world.playerEid, -1, p.y);
            const emerged = Game.Chunks.depth() === 0 &&
                Game.world.overworldSection.x === 0 && Game.world.overworldSection.y === 0 &&
                p.x === tx - 1 && p.y === ty;
            const whereOut = Game.Areas.where() + ':' + Game.Areas.depth();

            // Re-entering the same tree restores the same chunk.
            Game.Turn.move(Game.world.playerEid, tx, ty);
            const persisted = Game.Chunks.depth() === 1 && Game.world.grid[2][2].color[0] === 1;
            Game.Turn.move(Game.world.playerEid, -1, p.y);

            // Depth limit.
            Game.world.chunkPath = [{key: 'a', treeX: 1, treeY: 1}, {key: 'b', treeX: 1, treeY: 1},
                {key: 'c', treeX: 1, treeY: 1}, {key: 'd', treeX: 1, treeY: 1}];
            const blockedAtMax = Game.Chunks.enter(1, 1, 1, 0) === false;
            Game.world.chunkPath = [];
            Game.Places.showOverworld({x: 0, y: 0});

            return {
                where1, where2, whereOut,
                depth1, size1, enteredWestEdge, overworldUntouched, depth2, size2,
                backToDepth1, markerKept, emerged, persisted, blockedAtMax,
                sizes: [1, 2, 3, 4].map(d => Game.Chunks.sizeForDepth(d)),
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
    assert(result.where1 === 'forest:1' && result.where2 === 'forest:2' && result.whereOut === 'overworld:0',
        'Areas.where() and depth() should follow the player into forests and out: ' + [result.where1, result.where2, result.whereOut]);
    assert(result.blockedAtMax, 'forests should not go deeper than the maximum depth');
    assert(result.sizes.every(s => s.width % 2 === 1 && s.height % 2 === 1 && s.width >= 3 && s.height >= 3),
        'forest chunk sizes should be odd and at least 3x3');
}

function testHeldKeyStepsOncePerGlide() {
    // A key repeating faster than the hero's glide (Game.Walk.STEP_MS) moves
    // them once per glide: a move asked for sooner is held, then made.
    const result = run(`
        (function() {
            if (!Game.Areas.outdoors()) Game.Dungeons.exit();
            Game.Slide.reset();
            Game.Screens.reset('game');
            const realNow = Date.now;
            let now = realNow() + 100000;
            Date.now = () => now;
            // What this changes, put back after.
            const grid = Game.world.grid;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const was = {x: p.x, y: p.y, tiles: [], moved: []};
            try {
                p.x = 5; p.y = 5;
                for (let y = 4; y <= 6; y++) for (let x = 4; x <= 11; x++) {
                    was.tiles.push([x, y, grid[y][x]]);
                    grid[y][x] = Game.Tile.grass();
                }
                for (const eid of Game.ECS.getEntitiesWith(['position'])) {
                    const q = Game.ECS.getComponent(eid, 'position');
                    if (eid !== Game.world.playerEid && q.y === 5 && q.x > 5 && q.x <= 11) {
                        was.moved.push([q, q.y]);
                        q.y = 0;
                    }
                }
                const key = k => Game.Screens.input(k, {key: k, code: k, preventDefault() {}});
                const screen = Game.Screens.top();
                key('d');
                const first = p.x;
                now += 30; key('d'); now += 30; key('d');
                const held = p.x;
                screen.update(0);
                const stillHeld = p.x;
                now += Game.Walk.STEP_MS;
                screen.update(0);
                const made = p.x;
                screen.update(0);
                const once = p.x;

                // Held down like a controller: a step at once, then one each
                // glide, with no system repeats; none once it's let go.
                Game.Keys.press('d', {});
                now += Game.Walk.STEP_MS; key('d');
                const pressed = p.x;
                now += Game.Walk.STEP_MS; screen.update(0);
                now += Game.Walk.STEP_MS / 2; screen.update(0);
                const walking = p.x;
                key('d');   // a repeat from the system: ignored
                Game.Screens.input('d', {key: 'd', code: 'd', repeat: true, preventDefault() {}});
                Game.Keys.release('D');   // let go (with Shift down: still the same key)
                now += Game.Walk.STEP_MS; screen.update(0);
                const tapAfter = p.x;
                now += Game.Walk.STEP_MS; screen.update(0);
                const stopped = p.x;
                return {first, held, stillHeld, made, once, pressed, walking, tapAfter, stopped};
            } finally {
                Date.now = realNow;
                for (const [x, y, tile] of was.tiles) grid[y][x] = tile;
                for (const [q, y] of was.moved) q.y = y;
                p.x = was.x; p.y = was.y;
            }
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.first === 6, `the first press should move at once: ${show}`);
    assert(result.held === 6 && result.stillHeld === 6, `presses mid-glide should be held: ${show}`);
    assert(result.made === 7 && result.once === 7, `the held move should be made once, when the glide is over: ${show}`);
    assert(result.pressed === 8 && result.walking === 9, `a held key should step each glide: ${show}`);
    assert(result.tapAfter === 10 && result.stopped === 10,
        `a press mid-glide is made once; a key let go stops, and repeats add nothing: ${show}`);
}

function testStairsFade() {
    // Taking the stairs (Game.Stairs): headless, the move is made at once;
    // with frames running, the screen fades to black first, the move is made
    // there (so the footsteps are heard on the way), and the new place fades
    // in, the player's moves held all the while.
    const result = run(`
        (function() {
            if (!Game.Areas.outdoors()) Game.Dungeons.exit();
            Game.Screens.reset('game');
            const S = Game.Stairs;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const midY = Math.floor(Game.config.SCREEN_HEIGHT / 2), x = 5;

            // Headless: at once.
            S.reset(); S.animated = false;
            Game.world.grid[midY][x] = Game.Tile.dungeonEntrance();
            p.x = x; p.y = midY;
            Game.Areas.arriveAt(x, midY, x, midY + 1);
            const instant = Game.Areas.where() === 'dungeon' && !S.active();
            Game.Dungeons.exit();

            // With frames: a stand-in clock, moved on by hand.
            const realNow = Date.now;
            let now = 1e12;
            Date.now = () => now;
            try {
                S.animated = true;
                Game.world.grid[midY][x] = Game.Tile.dungeonEntrance();
                p.x = x; p.y = midY;
                Game.Areas.arriveAt(x, midY, x, midY + 1);
                const startsOutside = Game.Areas.where() === 'overworld' && S.active() && S.shade() === 0;
                const turns = Game.state.turnCount;
                Game.Screens.input('d', {key: 'd', code: 'KeyD', preventDefault() {}});
                const held = Game.state.turnCount === turns;
                now += S.FADE_OUT / 2; S.update();
                const fading = Game.Areas.where() === 'overworld' && S.shade() > 0 && S.shade() < 1;
                now += S.FADE_OUT / 2; S.update();
                const movedAtBlack = Game.Areas.where() === 'dungeon' && S.shade() === 1;
                now += S.HOLD + S.FADE_IN / 2; S.update();
                const fadingIn = S.active() && S.shade() > 0 && S.shade() < 1;
                now += S.FADE_IN / 2; S.update();
                const over = !S.active() && S.shade() === 0;
                Game.Dungeons.exit();
                return {instant, startsOutside, held, fading, movedAtBlack, fadingIn, over};
            } finally {
                Date.now = realNow;
                S.reset();
                S.animated = false;
            }
        })();
    `);
    assert(result.instant, 'headless, the stairs should move the player at once: ' + JSON.stringify(result));
    assert(result.startsOutside, 'with frames, the player should still be outside as the fade starts: ' + JSON.stringify(result));
    assert(result.held, 'moves should be held on the stairs');
    assert(result.fading, 'the screen should fade toward black before the move: ' + JSON.stringify(result));
    assert(result.movedAtBlack, 'the move should be made at black: ' + JSON.stringify(result));
    assert(result.fadingIn, 'the new place should fade in: ' + JSON.stringify(result));
    assert(result.over, 'the trip should end by itself: ' + JSON.stringify(result));
}

function testScreenSlideHoldsMoves() {
    // Walking off the edge slides the screen over (Game.Slide, not the run's
    // state): the game screen holds moves until it's over, and it ends by itself.
    const result = run(`
        (function() {
            if (!Game.Areas.outdoors()) Game.Dungeons.exit();
            Game.world.chunkPath = [];
            Game.Slide.reset();
            const W = Game.config.SCREEN_WIDTH;
            const midY = Math.floor(Game.config.SCREEN_HEIGHT / 2);
            Game.Places.showOverworld({x: 1, y: 0});
            Game.world.grid[midY][0] = Game.Tile.grass();
            Game.world.grid[midY][1] = Game.Tile.grass();
            Game.Places.save();
            Game.Places.showOverworld({x: 0, y: 0});
            Game.world.grid[midY][W - 1] = Game.Tile.grass();
            Game.Screens.reset('game');

            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = W - 1; p.y = midY;
            const key = k => Game.Screens.input(k, {key: k, code: k, preventDefault() {}});
            key('d');
            const slide = Game.Slide.current();
            const started = !!slide && slide.direction.x === 1 && slide.toGrid === Game.world.grid &&
                !('overworldTransition' in Game.world);
            const turns = Game.state.turnCount;
            key('d');
            const held = p.x === 0 && Game.state.turnCount === turns;

            slide.startTime -= Game.Slide.DURATION_MS;   // its time is up
            const ended = !Game.Slide.active() && Game.Slide.progress() === 1;
            key('d');
            const movesAgain = p.x === 1;

            Game.Slide.start(Game.world.grid, Game.world.grid, {x: 1, y: 0});
            Game.resetRun();
            const resetClears = !Game.Slide.active();
            Game.Controller.initGame();
            return {started, held, ended, movesAgain, resetClears};
        })();
    `);

    assert(result.started, 'walking off the edge should start a slide in Game.Slide, not in Game.world');
    assert(result.held, 'the game screen should hold moves (and the turn) while the screen slides');
    assert(result.ended, 'a slide should end by itself when its time is up');
    assert(result.movesAgain, 'moves should go through again once the slide is over');
    assert(result.resetClears, 'resetting the run should stop a slide under way');
}

function testOverworldKelp() {
    const result = run(`(() => {
        const previousSeed = Game.world.overworldSeed;
        try {
            Game.world.overworldSeed = 12345;
            const section = {x:4, y:-2};
            const generate = () => Game.OverworldGen.generateOverworldSection(section).grid;
            const grid = generate();
            const beds = grid => grid.map(row => row.map(t =>
                t.features?.includes('weeds') ? (t.weedsThin ? '1' : '2') : '.').join('')).join('|');
            const pattern = beds(grid);
            const kelp = grid.flat().filter(t => t.features?.includes('weeds'));
            const legacy = structuredClone(grid);
            for (const t of legacy.flat()) {
                delete t.features;
                delete t.weedsThin;
                delete t.shoreDistance;
            }
            Game.OverworldGen.restoreOceanKelp(legacy, section);
            return kelp.some(t => t.shoreDistance === 4) && kelp.some(t => t.shoreDistance > 5) &&
                kelp.every(t => t.kind === 'ocean' && !t.walkable && t.shoreDistance >= 4) &&
                pattern === beds(generate()) && pattern === beds(legacy);
        } finally {
            Game.world.overworldSeed = previousSeed;
        }
    })()`);
    assert(result, 'overworld kelp should form reproducible beds on deep ocean tiles, including in old maps');
}

function testOverworldWaterAndBridgeShapes() {
    const result = run(`
        (function() {
            Game.Places.showOverworld({x: 0, y: 0});

            let isolatedWater = 0;
            let invalidBridges = 0;
            let wideBridgeComponents = 0;
            let bridgeComponents = 0;
            const visitedBridge = new Set();

            function isWaterLike(x, y) {
                if (!Game.Util.inBounds(x, y)) return false;
                return Game.Tile.isWater(Game.world.grid[y][x]);
            }

            function isLandLike(x, y) {
                return Game.Util.inBounds(x, y) && !isWaterLike(x, y) &&
                    Game.world.grid[y][x].kind !== 'bridge';
            }

            function isBridgeApproach(x, y) {
                return Game.Util.inBounds(x, y) &&
                    Game.world.grid[y][x].walkable &&
                    !isWaterLike(x, y) &&
                    Game.world.grid[y][x].kind !== 'bridge' &&
                    Game.world.grid[y][x].kind !== 'dungeonEntrance';
            }

            function isBridge(x, y) {
                return Game.Util.inBounds(x, y) && Game.world.grid[y][x].kind === 'bridge';
            }

            for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
                for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                    const kind = Game.world.grid[y][x].kind;
                    if (kind === 'water') {
                        let adjacentWater = 0;
                        for (const dir of [[1,0], [-1,0], [0,1], [0,-1]]) {
                            if (isWaterLike(x + dir[0], y + dir[1])) adjacentWater++;
                        }
                        if (adjacentWater === 0) isolatedWater++;
                    }

                    if (kind === 'bridge') {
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

                    if (kind === 'bridge') {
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

function testHandheldCamera() {
    const result = run(`
        (function() {
            const C = Game.Camera, before = Game.handheld;
            const T = Game.config.TILE_SIZE, W = Game.config.SCREEN_WIDTH, H = Game.config.SCREEN_HEIGHT;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const saved = {x: p.x, y: p.y};
            const at = (x, y) => { p.x = x; p.y = y; Game.Walk.reset(); return C.view(); };
            Game.handheld = () => false;
            const keyboard = C.view();
            Game.handheld = () => true;
            const middle = at(12, 8), corner = at(0, 0), far = at(W - 1, H - 1);
            // A grid smaller than the view is shown whole, in the middle.
            const grid = Game.world.grid;
            Game.world.grid = Array.from({length: 6}, () => Array.from({length: 6}, () => Game.Tile.grass()));
            const small = at(1, 1);
            Game.world.grid = grid;
            // Aiming a cast 8 tiles below: the view eases down to keep the aim
            // in sight, clear of the panel at the bottom; and back once it's put away.
            const realNow = Date.now, t0 = realNow();
            let clockMs = 0;
            Date.now = () => t0 + clockMs;
            const settled = () => { clockMs += 1000; return C.view(); };
            at(12, 4); settled();
            const cast = Game.Screens.open('cast', {target: {x: 12, y: 12}});
            clockMs += 30;
            const easing = C.view();
            const aiming = settled(), focusedAiming = C.focused();
            // The controls line follows the screen: aiming, waiting, a bite.
            const keys = {aiming: Game.Screens.controls(true), aimingKeyboard: Game.Screens.controls(false)};
            const fishing = Game.Screens.open('fishing', {run: {phase: 'wait'}, target: cast.target});
            keys.waiting = Game.Screens.controls(true);
            fishing.run.phase = 'bite';
            keys.bite = Game.Screens.controls(false);
            fishing.run.phase = 'reel';
            keys.reeling = Game.Screens.controls(true);
            Game.Screens.close(fishing);
            Game.Screens.close(cast);
            keys.walking = Game.Screens.controls(true);
            const putAway = settled();
            Game.Screens.open('notice', {pages: [{title: 'x', lines: []}]});
            keys.notice = Game.Screens.controls(true);
            Game.Screens.close('notice');
            Date.now = realNow;
            p.x = saved.x; p.y = saved.y; Game.Walk.reset();
            Game.handheld = before;
            const origin = (g) => Game.Util.gridOrigin(g);
            return {keyboard, middle, corner, far, small, easing, aiming, focusedAiming, putAway, keys, cols: C.COLS, rows: C.ROWS, W: W * T, H: H * T,
                smallOrigin: origin({length: 6, 0: {length: 6}})};
        })();
    `);
    const r = result;
    assert(r.keyboard === null, 'with the keyboard the whole screen should show');
    assert(r.cols === 14 && r.rows === 10, 'the handheld view should be 14 tiles by 10');
    assert(r.middle && r.middle.left === (12 + 1 - r.cols / 2) * 32 && r.middle.top === (8 + 1 - r.rows / 2) * 32,
        'on the handheld the view should be whole tiles, the player just left of and above the middle: ' + JSON.stringify(r.middle));
    assert(r.middle.w === r.middle.scale * r.cols * 32 && r.middle.h === r.middle.scale * r.rows * 32 && Number.isInteger(r.middle.scale * 32),
        'the view should be whole-pixel tiles: ' + JSON.stringify(r.middle));
    assert(r.corner.left === 0 && r.corner.top === 0, 'in a corner the view should stop at the edges: ' + JSON.stringify(r.corner));
    assert(Math.abs(r.far.left - (r.W - r.cols * 32)) <= 1 && Math.abs(r.far.top - (r.H - r.rows * 32)) <= 1, 'in the far corner too: ' + JSON.stringify(r.far));
    assert(r.small && r.small.left < r.smallOrigin.x && r.small.top < r.smallOrigin.y, 'a grid smaller than the view should show whole: ' + JSON.stringify(r));
    const playerTop = (4 + 1 - r.rows / 2) * 32;   // the view's top with the player at row 4
    const aimBottom = 13 * 32, panel = 110 / r.aiming.scale;
    assert(r.focusedAiming && r.aiming.top + r.rows * 32 - panel >= aimBottom - 1,
        'aiming, the view should keep the aim in sight above the panel: ' + JSON.stringify(r.aiming));
    assert(r.easing.top > Math.max(0, playerTop) && r.easing.top < r.aiming.top, 'it should ease over, not jump: ' + JSON.stringify(r.easing));
    assert(r.putAway.top === Math.max(0, playerTop), 'with the pole put away it should go back to the player: ' + JSON.stringify(r.putAway));
    const k = r.keys, has = (list, key) => list.includes(key);
    assert(has(k.aiming, 'STICK AIM') && has(k.aiming, 'A CAST') && has(k.aiming, 'B PUT AWAY') && !has(k.aiming, 'STICK MOVE')
        && has(k.aimingKeyboard, 'ENTER CAST') && has(k.aimingKeyboard, 'ESC PUT AWAY'),
        'aiming, the controls line should give the aiming keys: ' + JSON.stringify(k));
    assert(k.waiting.join() === 'A SET HOOK,B REEL IN' && k.bite.join() === 'SPACE SET HOOK' && k.reeling.length === 0,
        'cast out, the controls line should follow the bite: ' + JSON.stringify(k));
    assert(has(k.walking, 'STICK MOVE') && has(k.walking, 'START MENU') && k.notice.length === 0,
        'walking it should give the walking keys, and nothing under a popup with its own: ' + JSON.stringify(k));
}

function testCottageTrainer() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const s = Game.Screens, c = Game.Combat, ecs = Game.ECS;
        const key = key => s.input(key, {key, preventDefault() {}});
        const menu = s.open('menu');
        menu.showPage('talents');
        const hidden = !menu.pages.some(p => p.id === 'talents') && menu.page() !== 'talents' &&
            !c.learnTalent('bash') && c.talentPoints() === 0;
        s.close();
        const door = cottageDoor();
        const enter = () => Game.Cottage.enter(door.x, door.y);
        const trainers = () => ecs.getEntitiesWith(['npc']).filter(e => ecs.getComponent(e,'npc').id === 'mara');
        enter();
        const trainer = trainers()[0], firstPos = ecs.getComponent(trainer, 'position');
        const cloth = Game.Places.live().layout.furniture.filter(([name]) => name === 'rug' || name === 'runner');
        const clear = p => cloth.every(([name,x,y]) => p.x < Math.floor(x) || p.y < Math.floor(y) ||
            p.x >= Math.ceil(x + (name === 'rug' ? 3 : 1)) || p.y >= Math.ceil(y + (name === 'rug' ? 2 : 3)));
        const startsClear = clear(firstPos);
        // Simulate a trainer placed by an older save, including a partially covered tile.
        if (cloth.length) {
            const [,x,y] = cloth[0];
            Object.assign(firstPos, {x:Math.floor(x), y:Math.floor(y)});
            Game.Cottage.placeTrainer();
        }
        const movedClear = trainers()[0] === trainer && clear(ecs.getComponent(trainer, 'position'));
        // A saved position in solid furniture can be clear of every rug.
        const blocked = Game.Places.live().layout.furniture.find(([kind]) => kind === 'bed');
        Object.assign(firstPos, {x:Math.floor(blocked[1]), y:Math.round(blocked[2])});
        Game.Cottage.placeTrainer();
        Game.Cottage.leave();
        enter();
        const unique = trainers().length === 1;
        const pos = ecs.getComponent(trainers()[0], 'position');
        const player = ecs.getComponent(Game.world.playerEid, 'position');
        // Walk from the actual landing to Mara through the furnished room.
        const queue = [{x:player.x,y:player.y}], visited = new Set([player.x+','+player.y]);
        for (const p of queue) {
            if (p.x === pos.x && p.y === pos.y) {
                const path = [];
                for (let step = p; step.from; step = step.from) path.push(step);
                for (const {x,y} of path.reverse()) Game.Turn.move(Game.world.playerEid,x,y);
                break;
            }
            for (const [dx,dy] of [[1,0],[-1,0],[0,-1],[0,1]]) {
                const x = p.x+dx, y = p.y+dy, tile = Game.world.grid[y]?.[x];
                if (!Game.Tile.canWalk(tile) || tile.kind === 'cottageExit' || visited.has(x+','+y)) continue;
                visited.add(x+','+y);
                queue.push({x,y,from:p});
            }
        }
        const greeted = s.is('trainer') && s.top().say.includes("I'm Mara");
        key('Enter');
        const survival = ['Wet', 'fire', 'hungry', 'cold', 'bed'].every(word => s.top().say.includes(word));
        key('Enter');
        const nightWarning = s.top().say.includes('after dark') && s.top().say.includes('sleeping bag');
        key('Enter');
        const advice = s.top().say.includes('dragon') && s.top().say.includes('gear');
        key('Escape');
        const cancelled = !Game.state.trainedByMara && !c.learnTalent('bash');
        key('f');
        for (const page of s.top().pages) key('Enter');
        const unlocked = s.is('menu') && s.top().page() === 'talents' && c.talentPoints() === 1;
        key('Enter'); key('Enter'); key('Escape');
        key('f'); key('Enter');
        const once = s.is('game') && c.talentPoints() === 0 && Game.state.talents.join() === 'bash';
        const requestReset = () => { key('f'); key('ArrowDown'); key('Enter'); };
        Game.state.playerGold = 4;
        requestReset();
        const tooPoor = s.is('trainer') && Game.state.playerGold === 4 && c.talentResetCost() === 5 &&
            Game.state.talents.join() === 'bash';
        key('Escape');
        Game.state.playerGold = 15;
        requestReset();
        const refunded = s.is('menu') && s.top().page() === 'talents' && c.talentPoints() === 1 &&
            Game.state.playerGold === 10 && c.talentResetCost() === 10;
        key('Escape');
        requestReset();
        const empty = s.is('trainer') && Game.state.playerGold === 10 && c.talentResetCost() === 10;
        key('Escape');
        c.learnTalent('bash');
        requestReset();
        const secondReset = s.is('menu') && Game.state.playerGold === 0 && c.talentResetCost() === 15;
        Game.Controller.initGame();
        return {hidden,startsClear,movedClear,unique,greeted,survival,nightWarning,advice,cancelled,unlocked,once,
            tooPoor,refunded,empty,secondReset};
    })()`);
    assert(Object.values(result).every(Boolean), 'cottage training and talent unlock: ' + JSON.stringify(result));
}

function testMaraFire() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const store = Game.Save.memoryStore();
        const oldStore = Game.Save.useStore(store);
        try {
            const door = cottageDoor();
            Game.Cottage.enter(door.x, door.y);
            Game.state.trainedByMara = true;
            const inv = () => Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            const room = () => Game.Cottage.climate();
            const F = Game.Fishing, S = Game.Screens;
            const key = key => S.input(key, {key, preventDefault() {}});
            const ask = (row = 2) => {
                const screen = S.open('trainer');
                for (let i = 0; i < row; i++) key('ArrowDown');
                key('Enter');
                key('Escape');
                return screen.say;
            };
            inv().items = [];
            F.addFillets(inv(), {species:'perch', lb:0.125, heal:2, cookedHeal:4, value:2});
            room().lit = false;
            const short = ask().includes('4 oz') && !room().lit && inv().items[0].lb === 0.125;
            F.addFillets(inv(), {species:'walleye', lb:0.25, heal:4, cookedHeal:8, value:4});
            F.cookFillets(inv().items[1], inv());
            room().lit = true;
            const burning = ask().includes('still burning') && inv().items.length === 2;
            room().lit = false;
            ask();
            const paid = room().lit && room().burnUntil > room().at && inv().items.length === 1 &&
                inv().items[0].lb === 0.125 && inv().items[0].heal === 4 && inv().items[0].value === 2;
            Game.Save.apply(structuredClone(Object.fromEntries(store.records)));
            const saved = room().lit && inv().items[0].lb === 0.125;
            inv().items.push({...Game.Items.dataFor('gameMeat'), count:2});
            Game.Clock.advance(1439);
            room().lit = false;
            const limited = ask(3).includes("can't spare") && !room().lit && inv().items[1].count === 2;
            Game.Clock.advance(1);
            room().lit = false;
            ask(3);
            return {short, burning, paid, saved, limited, ready: room().lit && inv().items[1].count === 1};
        } finally {
            Game.Save.useStore(oldStore);
        }
    })()`);
    assert(Object.values(result).every(Boolean), 'Mara fireplace trade: ' + JSON.stringify(result));
}

function testStarterCottage() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const outside = Game.world.grid;
        const p = Game.ECS.getComponent(Game.world.playerEid,'position');
        const door = cottageDoor(), cave = Game.Dungeons.entranceHere();
        const wallGap = Math.max(Math.abs(door.x-cave.x)-1,door.y-2-cave.y,cave.y-door.y);
        const spawnGap = Math.max(Math.abs(door.x-p.x)-1,door.y-2-p.y,p.y-door.y);
        const steps = [[door.x,door.y+1,0]];
        const distances = new Map([[door.x+','+(door.y+1),0]]);
        for (const [x,y,d] of steps) {
            for (const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
                const nx=x+dx, ny=y+dy, tile=outside[ny]?.[nx], key=nx+','+ny;
                if (!tile?.walkable || ['cottageDoor','dungeonEntrance'].includes(tile.kind) || distances.has(key)) continue;
                distances.set(key,d+1);
                steps.push([nx,ny,d+1]);
            }
        }
        const spawnWalk = distances.get(p.x+','+p.y);
        const spaced = wallGap >= 7 && spawnGap >= 4 && spawnWalk >= 5 && spawnWalk <= 9 &&
            distances.get(cave.x+','+(cave.y+1)) >= 13;
        const bridge = steps.some(([x,y]) => outside[y][x].kind === 'bridge' &&
            Game.OverworldGen.validBridge(outside,x,y));
        const move = (dx,dy) => Game.Controller.handleMove(dx,dy);
        Object.assign(p,{x:door.x,y:door.y+1});
        move(0,-1);
        const inside = Game.world.grid;
        const entered = Game.Areas.where() === 'cottage';
        const hasHearth = Game.Places.live().layout.furniture.filter(([kind])=>kind === 'wall-fireplace').length === 1;
        move(0,1);
        const exited = Game.world.grid === outside && p.x === door.x && p.y === door.y+1;
        move(0,-1);
        const revisited = entered && Game.world.grid === inside;
        Game.state.timeMinutes = 23 * 60 + 59;
        const clock = Game.Clock, before = clock.totalMinutes();
        const walkUsesRealtime = clock.turnMinutes('walk') === 0;
        Game.Controller.handleWait();
        Game.Screens.update(30);
        const beforeMinute = clock.totalMinutes() === before && clock.text(true) === '23:59:30';
        Game.Screens.update(30);
        const realtime = clock.totalMinutes() === before + 1 && clock.text(true) === '00:00:00';
        Game.Controller.initGame();
        return {spaced,bridge,entered,hasHearth,exited,revisited,walkUsesRealtime,beforeMinute,realtime};
    })()`);
    assert(Object.values(result).every(Boolean),'starter cottage wall, entrance, exit and revisit: '+JSON.stringify(result));
}

function testScreensPreparedAhead() {
    const result = run(`
        (function() {
            const saved = {
                seed: Game.world.overworldSeed, places: Game.world.places,
                grid: Game.world.grid, section: Game.world.overworldSection, area: Game.Areas.where(),
                dungeons: Game.world.dungeons
            };
            const gen = Game.OverworldGen;
            const flat = g => g.map(r => r.map(t => t.kind).join(',')).join('/');
            Game.world.overworldSeed = 2024;
            Game.world.places = {};
            Game.world.dungeons = {};
            const here = {x: -2, y: -1};
            Game.Places.showOverworld(here);
            // A slide an earlier test started (430 ms of real time) would hold the preparing back.
            Game.Slide.reset();
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            p.x = Game.config.SCREEN_WIDTH - 2;
            p.y = 3;
            // The first finished screen is the one by the nearer edge (east).
            const made = [];
            const realBuild = gen.generateOverworldSection;
            gen.generateOverworldSection = section => { made.push(section.x + ',' + section.y); return realBuild(section); };
            let pieces = 0;
            while (Game.Areas.prepareNextScreen() && pieces < 100) pieces++;
            const builtAhead = made.length;
            const placesAhead = Object.keys(Game.world.places);
            const neighbours = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({x: here.x + dx, y: here.y + dy}));
            const grids = {};
            for (const s of neighbours) {
                Game.Places.showOverworld(s);
                grids[s.x + ',' + s.y] = flat(Game.world.grid);
            }
            const builtOnArrival = made.length - builtAhead;
            gen.generateOverworldSection = realBuild;
            // The same screens made the usual way, on arrival, in a fresh world.
            let same = true;
            for (const s of neighbours) {
                const grid = realBuild(s).grid;
                gen.matchOverworldSeams(grid, s);
                if (flat(grid) !== grids[s.x + ',' + s.y]) same = false;
            }
            Game.world.overworldSeed = saved.seed; Game.world.places = saved.places;
            Game.world.grid = saved.grid; Game.world.overworldSection = saved.section; Game.state.area = saved.area;
            Game.world.dungeons = saved.dungeons;
            return {pieces, builtAhead, placesAhead, builtOnArrival, same, firstMade: made[0]};
        })();
    `);
    assert(result.pieces > 4 && result.builtAhead === 4, `the four screens beside this one should be made a piece at a time (${result.pieces} pieces, ${result.builtAhead} screens)`);
    assert(result.firstMade === '-1,-1', `the screen by the nearest edge should be made first (got ${result.firstMade})`);
    assert(result.placesAhead.length === 1, `screens made ahead shouldn't be places (on the map or saved) yet: ${result.placesAhead}`);
    assert(result.builtOnArrival === 0, `walking onto a screen made ahead shouldn't generate it again (${result.builtOnArrival} built)`);
    assert(result.same, 'a screen made ahead should be the same as one made on arrival');
}

module.exports = {
    testScreensPreparedAhead,
    testDungeonConnectivity,
    testDungeonPacks,
    testDragonAtFarthestPoint,
    testStarterCottage,
    testCottageTrainer,
    testMaraFire,
    testScreenSlideHoldsMoves,
    testStairsFade,
    testHeldKeyStepsOncePerGlide,
    testGeneratedDungeon,
    testOverworldSeedChangesBetweenGames,
    testStartIsNeverStranded,
    testStairsReachable,
    testTurnProcessing,
    testOverworldMapToggle,
    testDungeonEntryAndExit,
    testCaveMouths,
    testHandheldCamera,
    testDungeonBacktrackingAndPersistence,
    testDungeonMaxDepthMatchesEntryLevel,
    testDungeonStairsRespectMaxDepth,
    testOldDungeonDepthDoesNotIncreaseAfterLevelUp,
    testAdditionalDungeonEntrancePersistence,
    testOverworldSectionTravelAndPersistence,
    testScreenSeams,
    testForestChunks,
    testOverworldWaterAndBridgeShapes,
    testOverworldKelp
};
