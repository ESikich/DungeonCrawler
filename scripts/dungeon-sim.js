// --compare-clears [trials]: play the boss route, a supply hunt, and a full sweep at levels 1 through 10.
// --floors: 100 first floors. --progression [trials]: XP audit and boss route.
const {initializeSession, run} = require('../tests/harness');

function sampleFights() {
    const ecs = Game.ECS;
    const hero = Game.world.playerEid;
    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const baseStats = {...ecs.getComponent(hero, 'stats')};
    Object.assign(ecs.getComponent(hero, 'position'), {x: 12, y: 8});
    const matchups = Object.keys(Game.Monsters.challengeRatings).map(type => [type]);
    matchups.push(['rat', 'rat'], ['rat', 'slime'], ['slime', 'slime'], ['rat', 'rat', 'rat'],
        ['rat', 'rat', 'slime'], ['rat', 'rat', 'rat', 'rat']);
    return matchups.map(types => {
        const losses = [];
        let wins = 0;
        for (let trial = 0; trial < 250; trial++) {
            Game.Battle.end();
            Game.Screens.reset('game');
            Game.Places.clearEntities();
            Object.assign(ecs.getComponent(hero, 'health'), {hp: 100, maxHp: 100});
            Object.assign(ecs.getComponent(hero, 'stats'), baseStats);
            Object.assign(ecs.getComponent(hero, 'progress'), {xp: 0, level: 1, next: Game.Combat.xpForNextLevel(1)});
            ecs.addComponent(hero, 'status', Game.Effects.fresh());
            const foes = types.map((type, i) => {
                const [dx, dy] = directions[i];
                const eid = Game.Monsters.createFromData(Game.Monsters.dataFor(type), 12 + dx, 8 + dy);
                ecs.getComponent(eid, 'ai').active = true;
                return eid;
            });
            const before = Game.stats.totalDamageTaken;
            Game.Battle.begin(foes[0], 'foes');
            const battle = Game.Battle.current();
            while (!battle.over) {
                const weakest = battle.foes.filter(f => f.alive).sort((a, b) => a.hp - b.hp)[0];
                Game.Battle.act({type: 'fight', target: battle.foes.indexOf(weakest)});
            }
            if (battle.over === 'won') wins++;
            losses.push(Game.stats.totalDamageTaken - before);
        }
        losses.sort((a, b) => a - b);
        return {foes: types.join(' + '), wins, fights: losses.length, medianDamage: losses[125], p90Damage: losses[225]};
    });
}

initializeSession();
run(`let balanceSeed = 92711;
    Math.random = () => ((balanceSeed = (Math.imul(balanceSeed, 1664525) + 1013904223) >>> 0) / 4294967296);`);
console.table(run('(' + sampleFights.toString() + ')()'));

// Trace a shortest walk on the current floor, avoiding the up stair after leaving it.
function routeTo(goal, targets) {
    const grid = Game.world.grid;
    const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
    const queue = [{...pos, parent: -1}];
    const seen = new Set([pos.x + ',' + pos.y]);
    for (let i = 0; i < queue.length; i++) {
        const {x, y} = queue[i];
        if (targets ? targets.has(x + ',' + y) : x === goal.x && y === goal.y) {
            const path = [];
            for (let k = i; queue[k].parent !== -1; k = queue[k].parent) path.push(queue[k]);
            return path;
        }
        for (const [dx, dy] of [[1,0], [-1,0], [0,1], [0,-1]]) {
            const nx = x + dx, ny = y + dy, key = nx + ',' + ny;
            const tile = grid[ny]?.[nx];
            if (!tile?.walkable || seen.has(key)) continue;
            // A monster on a stair can be attacked from beside it. Don't step onto
            // an empty stair while hunting, as that would leave this floor early.
            if (targets && !targets.has(key) && ['dungeonExit', 'downStairs'].includes(tile.kind)) continue;
            if (!targets && tile.kind === 'dungeonExit') continue;
            seen.add(key);
            queue.push({x: nx, y: ny, parent: i});
        }
    }
    return [];
}

function sampleDungeons(level, trials, audit, usePotions = true, fullClear = false, huntSupplies = false, allowHealing = true, seedOffset = 0) {
    const ecs = Game.ECS;
    const row = {level, trials, won: 0, lost: 0, unfinished: 0, groupRuns: 0, regularEnemies: 0,
        xpOnWin: 0, threshold: 0, minLevels: Infinity, maxLevels: 0, kills: 0, lostBeforeLevelUp: 0,
        killsOnWin: 0, potions: 0, scrolls: 0};
    for (let trial = 1; trial <= trials; trial++) {
        balanceSeed = (trial + seedOffset) * 99991 + level - 1;
        Game.Controller.initGame();
        const hero = Game.world.playerEid;
        const prog = ecs.getComponent(hero, 'progress');
        while (prog.level < level) Game.Combat.gainXP(prog.next - prog.xp);
        row.threshold = prog.next;
        const before = Game.stats.totalXpGained;
        Game.Dungeons.enter();
        let hadGroup = false, defeatedDragon = false, spawned = 0;
        for (let floor = 1; floor <= level; floor++) {
            const dragon = ecs.getEntitiesWith(['breath'])[0];
            const enemies = ecs.getEntitiesWith(['ai']);
            spawned += enemies.length;
            row.regularEnemies += enemies.length - (dragon === undefined ? 0 : 1);
            if (audit) {
                // Account for every generated kill through its real XP award, without simulating survival.
                for (const eid of enemies) if (eid !== dragon) Game.Combat.kill(eid, hero);
                if (dragon !== undefined) {
                    Game.Combat.kill(dragon, hero);
                    defeatedDragon = true;
                }
                else {
                    Object.assign(ecs.getComponent(hero, 'position'), Game.Dungeons.downStairs());
                    Game.Dungeons.descend();
                }
                continue;
            }
            const pos = ecs.getComponent(hero, 'position');
            const hp = ecs.getComponent(hero, 'health');
            const inventory = ecs.getComponent(hero, 'inventory');
            const goal = dragon === undefined ? Game.Dungeons.downStairs() : ecs.getComponent(dragon, 'position');
            const killsAtArrival = Game.stats.enemiesKilled;
            let path = routeTo(goal);
            const usablePotion = () => usePotions && allowHealing ? inventory.items.findIndex(item =>
                item.effect === 'heal' && hp.hp <= hp.maxHp - item.amount) : -1;
            for (let turn = 0; turn < (fullClear || huntSupplies ? 1200 : 300); turn++) {
                const battle = Game.Battle.current();
                if (battle) {
                    if (battle.foes.length > 1) hadGroup = true;
                    while (!battle.over) {
                        const potion = usablePotion();
                        const scroll = inventory.items.findIndex(item => item.utilityType === 'warding');
                        const threatened = battle.foes.filter(f => f.alive).length > 1 ||
                            hp.hp < hp.maxHp * 0.65 || battle.foes.some(f => ecs.getComponent(f.eid, 'breath'));
                        if (scroll >= 0 && threatened && !Game.Effects.has(hero, 'warding')) Game.Battle.act({type: 'item', index: scroll});
                        else if (potion >= 0) Game.Battle.act({type: 'item', index: potion});
                        else {
                            const weakest = battle.foes.filter(f => f.alive).sort((a,b) => a.hp - b.hp)[0];
                            Game.Battle.act({type: 'fight', target: battle.foes.indexOf(weakest)});
                        }
                    }
                    Game.Battle.end();
                    Game.Screens.reset('game');
                    defeatedDragon = dragon !== undefined && !ecs.getEntitiesWith(['breath']).length;
                    if (battle.over === 'lost' || (defeatedDragon && (!fullClear || !ecs.getEntitiesWith(['ai']).length))) break;
                } else {
                    const potion = usablePotion();
                    if (potion >= 0 && Game.Items.useInventoryItem(potion)) {
                        Game.Controller.handleWait();
                        continue;
                    }
                    // Collect usable supplies within one step, then resume the route.
                    const drop = usePotions && ecs.getEntitiesWith(['item', 'position']).find(eid => {
                        const at = ecs.getComponent(eid, 'position');
                        const item = ecs.getComponent(eid, 'item');
                        return (item.effect === 'heal' || item.utilityType === 'warding') &&
                            Game.Items.roomFor(inventory, item) > 0 &&
                            Math.abs(pos.x-at.x) + Math.abs(pos.y-at.y) === 1 &&
                            Game.world.grid[at.y][at.x].kind === 'floor' &&
                            !ecs.getEntitiesAt(at.x, at.y).some(e => ecs.getComponent(e, 'blocker')?.passable === false);
                    });
                    if (drop) {
                        const at = ecs.getComponent(drop, 'position');
                        Game.Controller.handleMove(at.x - pos.x, at.y - pos.y);
                        if (!fullClear && !huntSupplies) path = routeTo(goal);
                        continue;
                    }
                    if (fullClear || huntSupplies) {
                        const live = ecs.getEntitiesWith(['ai']);
                        if (defeatedDragon && !live.length) break;
                        const regulars = live.filter(e => !ecs.getComponent(e, 'breath'));
                        const stocked = inventory.items.some(it => it.effect === 'heal') &&
                            inventory.items.some(it => it.utilityType === 'warding');
                        const quarry = fullClear || (huntSupplies && !stocked && Game.stats.enemiesKilled - killsAtArrival < 2)
                            ? regulars : [];
                        if (pos.x === goal.x && pos.y === goal.y && defeatedDragon && !quarry.length) break;
                        const targets = quarry.map(e => ecs.getComponent(e, 'position')).map(p => p.x + ',' + p.y);
                        path = routeTo(goal, targets.length ? new Set(targets) : null);
                        if (!path.length) {
                            // The up stair can be the only doorway between two rooms.
                            // Walk upstairs and back down to enter from that doorway.
                            const up = Game.Util.findTile(Game.world.grid, tile => tile.kind === 'dungeonExit');
                            const toUp = routeTo(up, new Set([up.x + ',' + up.y]));
                            const step = toUp.pop();
                            if (!step) break;
                            Game.Controller.handleMove(step.x - pos.x, step.y - pos.y);
                            if (Game.state.floor === -floor) continue;
                            if (floor === 1) {
                                Game.Controller.handleMove(0, -1);
                            } else {
                                const stair = {...pos};
                                const away = [[1,0], [-1,0], [0,1], [0,-1]].find(([dx,dy]) =>
                                    Game.world.grid[pos.y+dy]?.[pos.x+dx]?.kind === 'floor');
                                if (!away) break;
                                Game.Controller.handleMove(...away);
                                if (pos.x !== stair.x || pos.y !== stair.y) Game.Controller.handleMove(stair.x-pos.x, stair.y-pos.y);
                            }
                            if (Game.state.floor !== -floor) break;
                            continue;
                        }
                    }
                    const next = path[path.length - 1];
                    if (!next) break;
                    Game.Controller.handleMove(next.x - pos.x, next.y - pos.y);
                    if (Game.state.floor !== -floor) break;
                    if (pos.x === next.x && pos.y === next.y) path.pop();
                }
            }
            if (hp.hp <= 0 || Game.state.floor !== -(floor + 1)) break;
        }
        row.kills += Game.stats.enemiesKilled;
        row.potions += Game.stats.potionsUsed;
        row.scrolls += Game.stats.scrollsUsed;
        if (hadGroup) row.groupRuns++;
        if (ecs.getComponent(hero, 'health').hp <= 0) {
            row.lost++;
            if (prog.level === level) row.lostBeforeLevelUp++;
        }
        else if (defeatedDragon && (!fullClear || (spawned === Game.stats.enemiesKilled && Game.state.floor === -level))) {
            row.won++;
            row.killsOnWin += Game.stats.enemiesKilled - 1;
            row.xpOnWin += Game.stats.totalXpGained - before;
            row.minLevels = Math.min(row.minLevels, prog.level - level);
            row.maxLevels = Math.max(row.maxLevels, prog.level - level);
        } else row.unfinished++;
    }
    row.xpOnWin = row.won ? Math.round(row.xpOnWin / row.won * 10) / 10 : null;
    if (!row.won) row.minLevels = null;
    return row;
}

run(routeTo.toString());
if (process.argv.includes('--compare-clears')) {
    const trials = Number(process.argv[process.argv.indexOf('--compare-clears') + 1]) || 12;
    const seedArg = process.argv.indexOf('--seed-offset');
    const seedOffset = seedArg < 0 ? 0 : Number(process.argv[seedArg + 1]);
    if (!Number.isSafeInteger(seedOffset) || seedOffset < 0) throw new Error('--seed-offset needs a nonnegative integer');
    const rows = [];
    for (let level = 1; level <= 10; level++) {
        for (const strategy of ['boss route', 'supply hunt', 'full clear']) {
            const result = run('(' + sampleDungeons.toString() + ')(' +
                [level, trials, false, true, strategy === 'full clear', strategy === 'supply hunt', true, seedOffset].join(',') + ')');
            rows.push({strategy, ...result});
        }
    }
    console.table(rows);
} else if (process.argv.includes('--compare-healing')) {
    const trials = Number(process.argv[process.argv.indexOf('--compare-healing') + 1]) || 4;
    const rows = [];
    for (let level = 1; level <= 10; level++) {
        for (const allowHealing of [false, true]) {
            const result = run('(' + sampleDungeons.toString() + ')(' +
                [level, trials, false, true, false, true, allowHealing].join(',') + ')');
            rows.push({allowHealing, ...result});
        }
    }
    console.table(rows);
} else if (process.argv.includes('--progression')) {
    const trials = Number(process.argv[process.argv.indexOf('--progression') + 1]) || 12;
    for (const audit of [true, false]) {
        console.log(audit ? 'Full-clear XP audit' : 'Shortest route, using found potions and scrolls');
        const rows = [];
        for (let level = 1; level <= 10; level++) {
            rows.push(run('(' + sampleDungeons.toString() + ')(' + [level, trials, audit].join(',') + ')'));
        }
        console.table(rows);
    }
} else if (process.argv.includes('--floors')) console.table([run('(' + sampleDungeons.toString() + ')(1, 100, false, false)')]);
