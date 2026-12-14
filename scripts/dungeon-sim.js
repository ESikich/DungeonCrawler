// --compare-clears or --progression [trials]: continuous campaigns through a level-10 dungeon.
// --floors: 100 first floors. --xp-audit [trials]: isolated kill rewards at fixed entry levels.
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

// Each order reaches its capstone at six points, then finishes the other branch.
const builds = {
    warrior: ['bash','slam','riposte','pummel','pummel','unbroken','bulwark','secondWind','shieldWall','lastStand'],
    rogue: ['cheapShot','ambush','poisonBlade','poisonBlade','poisonBlade','vanish','precision','sidestep','countercut','countercut'],
    mage: ['firebolt','sear','flashpoint','frostNova','frostNova','meteor','frostNova','ignite','ignite','combustion']
};

function train(build) {
    while (Game.Combat.talentPoints() > 0 && Game.state.talents.length < build.length) {
        const id = build[Game.state.talents.length];
        if (!Game.Combat.learnTalent(id)) throw new Error('Invalid simulated build at ' + id);
    }
}

function attackChoice(battle, hp, build) {
    const living = battle.foes.filter(f => f.alive).sort((a,b) => a.hp - b.hp);
    const weakest = living[0];
    const strike = {type: 'fight', target: battle.foes.indexOf(weakest)};
    if (!build) return strike;
    const ready = (id, foe) => Game.state.talents.includes(id) && !Game.Battle.unavailable(id, foe);
    const use = (id, foe = weakest) => ({type: 'talent', id, target: battle.foes.indexOf(foe)});
    const charging = living.find(f => f.windingUp);
    const hero = Game.world.playerEid;
    switch (build) {
        case 'warrior':
            if (charging) return use('bash', charging);
            if (ready('secondWind') && hp.hp < hp.maxHp * 0.8) return {type:'guard'};
            if (ready('shieldWall') && living.length > 1 && !battle.wall && !Game.Effects.has(hero,'warding')) return use('shieldWall');
            if (Game.state.talents.includes('slam')) return use('bash');
            break;
        case 'rogue':
            if (ready('cheapShot')) return use('cheapShot');
            if (ready('vanish')) return use('vanish');
            if (ready('sidestep') && (charging || Game.state.talents.includes('countercut'))) return use('sidestep');
            break;
        case 'mage': {
            const frozen = living.find(f => f.frozen);
            if (ready('meteor') && (living.length > 1 || weakest.hp > 15)) return use('meteor');
            if (frozen && Game.state.talents.includes('shatter')) return use('firebolt', frozen);
            if (ready('frostNova') && (living.length > 1 || charging || Game.state.talents.includes('shatter'))) return use('frostNova');
            if (ready('combustion', weakest) && weakest.burn.damage * weakest.burn.turns * 3 >= weakest.hp) return use('combustion');
            // Before Sear, preserve the sure finishing hit but swing when the weapon has better expected damage.
            if (!Game.state.talents.includes('sear') && !weakest.braced) {
                const minBolt = Math.floor(0.8 * (3 + Math.floor(Game.Effects.stat(hero, 'strength') / 3)));
                if (weakest.hp > minBolt && Game.Combat.hitChance(hero, weakest.eid) > 0.8) return strike;
            }
            return use('firebolt');
        }
    }
    return strike;
}

function playDungeon({fullClear = false, huntSupplies = false, allowHealing = true, usePotions = true, audit = false, build}) {
    const ecs = Game.ECS;
    const hero = Game.world.playerEid;
    const killsBefore = Game.stats.enemiesKilled;
    Game.Dungeons.enter();
    const level = Game.Dungeons.active().maxDepth;
    let regularEnemies = 0, talentActions = 0;
    let hadGroup = false, defeatedDragon = false, spawned = 0;
    for (let floor = 1; floor <= level; floor++) {
        const dragon = ecs.getEntitiesWith(['breath'])[0];
        const enemies = ecs.getEntitiesWith(['ai']);
        spawned += enemies.length;
        regularEnemies += enemies.length - (dragon === undefined ? 0 : 1);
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
                        const action = attackChoice(battle, hp, build);
                        if (!Game.Battle.act(action).spent) throw new Error('Unusable simulated action: ' + JSON.stringify(action));
                        if (action.type === 'talent') talentActions++;
                    }
                }
                Game.Battle.end();
                Game.Screens.reset('game');
                defeatedDragon = dragon !== undefined && !ecs.getEntitiesWith(['breath']).length;
                if (battle.over === 'lost') break;
                if (defeatedDragon) path = routeTo(goal);
            } else {
                if (build) train(builds[build]);
                if (defeatedDragon && pos.x === goal.x && pos.y === goal.y &&
                    (!fullClear || !ecs.getEntitiesWith(['ai']).length)) break;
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
                    const regulars = live.filter(e => !ecs.getComponent(e, 'breath'));
                    const stocked = inventory.items.some(it => it.effect === 'heal') &&
                        inventory.items.some(it => it.utilityType === 'warding');
                    const quarry = fullClear || (huntSupplies && !stocked && Game.stats.enemiesKilled - killsAtArrival < 2)
                        ? regulars : [];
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
                            // An exhausted hero can nod off instead of moving. Retry the actual step.
                            for (let attempt = 0; attempt < 20 && Game.state.floor === 1 - floor &&
                                hp.hp > 0 && !Game.Battle.current(); attempt++) {
                                if (pos.x === stair.x && pos.y === stair.y) Game.Controller.handleMove(...away);
                                else Game.Controller.handleMove(stair.x-pos.x, stair.y-pos.y);
                            }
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
    const kills = Game.stats.enemiesKilled - killsBefore;
    const lost = ecs.getComponent(hero, 'health').hp <= 0;
    const won = !lost && defeatedDragon && (!fullClear || (kills === spawned && Game.state.floor === -level));
    return {won, lost, hadGroup, regularEnemies, talentActions};
}

function sampleDungeons(level, trials, audit, usePotions = true) {
    const ecs = Game.ECS;
    const row = {level, trials, won: 0, lost: 0, unfinished: 0, groupRuns: 0, regularEnemies: 0,
        xpOnWin: 0, threshold: 0, minLevels: Infinity, maxLevels: 0, kills: 0, lostBeforeLevelUp: 0,
        killsOnWin: 0, potions: 0, scrolls: 0};
    for (let trial = 1; trial <= trials; trial++) {
        balanceSeed = trial * 99991 + level - 1;
        Game.Controller.initGame();
        const hero = Game.world.playerEid;
        const prog = ecs.getComponent(hero, 'progress');
        while (prog.level < level) Game.Combat.gainXP(prog.next - prog.xp);
        row.threshold = prog.next;
        const before = Game.stats.totalXpGained;
        const result = playDungeon({usePotions, audit});
        row.regularEnemies += result.regularEnemies;
        row.kills += Game.stats.enemiesKilled;
        row.potions += Game.stats.potionsUsed;
        row.scrolls += Game.stats.scrollsUsed;
        if (result.hadGroup) row.groupRuns++;
        if (result.lost) {
            row.lost++;
            if (prog.level === level) row.lostBeforeLevelUp++;
        }
        else if (result.won) {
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

// Skip overworld travel between dungeons. Use real entrances on the hero's seeded map.
function visitNextEntrance() {
    Game.Dungeons.exit();
    Game.Places.save();
    const section = {...Game.world.overworldSection};
    do {
        section.x++;
    } while (!Game.OverworldGen.sectionHasDungeon(section));
    Game.Places.showOverworld(section);
    const entrance = Game.Dungeons.entranceHere();
    if (!entrance) throw new Error('Missing dungeon entrance in section ' + section.x + ',' + section.y);
    Object.assign(Game.ECS.getComponent(Game.world.playerEid, 'position'), entrance);
}

function playCampaign(seed, options) {
    balanceSeed = seed * 99991;
    Game.Controller.initGame();
    const progress = Game.ECS.getComponent(Game.world.playerEid, 'progress');
    if (options.build) {
        Game.state.trainedByMara = true;
        train(builds[options.build]);
    }
    let cleared = 0, talentActions = 0;
    let outcome = 'unfinished';
    while (true) {
        const entryLevel = progress.level;
        const result = playDungeon(options);
        talentActions += result.talentActions;
        if (!result.won) {
            if (result.lost) outcome = 'died';
            break;
        }
        cleared++;
        if (entryLevel >= 10) {
            outcome = 'completed';
            break;
        }
        visitNextEntrance();
    }
    return {seed, outcome, cleared, finalLevel: progress.level, xp: Game.stats.totalXpGained, ranks: Game.state.talents.length, talentActions,
        potions: Game.stats.potionsUsed, scrolls: Game.stats.scrollsUsed};
}

function compareCampaigns(strategies, trials, offset) {
    const rows = [];
    for (const [strategy, options] of strategies) {
        const runs = [];
        for (let i = 1; i <= trials; i++) {
            runs.push(run('playCampaign(' + (i + offset) + ',' + JSON.stringify(options) + ')'));
        }
        const count = outcome => runs.filter(r => r.outcome === outcome).length;
        rows.push({strategy, trials, completed: count('completed'), died: count('died'), unfinished: count('unfinished'),
            reachedLevel10: runs.filter(r => r.finalLevel >= 10).length,
            highestLevel: Math.max(...runs.map(r => r.finalLevel)),
            dungeonsCleared: runs.reduce((total, r) => total + r.cleared, 0)});
        console.table(runs.map(r => ({strategy, ...r})));
    }
    console.table(rows);
}

run('const builds = ' + JSON.stringify(builds));
run(train.toString());
run(attackChoice.toString());
run(routeTo.toString());
run(playDungeon.toString());
run(visitNextEntrance.toString());
run(playCampaign.toString());
const campaignFlag = ['--compare-clears', '--progression', '--compare-healing'].find(flag => process.argv.includes(flag));
if (campaignFlag) {
    const readNumber = (flag, fallback) => {
        const index = process.argv.indexOf(flag);
        const value = process.argv[index + 1];
        return index < 0 || !value || value.startsWith('--') ? fallback : Number(value);
    };
    const trials = readNumber(campaignFlag, campaignFlag === '--compare-healing' ? 4 : 12);
    const offset = readNumber('--seed-offset', 0);
    if (!Number.isSafeInteger(trials) || trials < 1 || !Number.isSafeInteger(offset) || offset < 0) {
        throw new Error('Expected positive trials and a nonnegative seed offset');
    }
    const strategies = campaignFlag === '--compare-healing'
        ? [['supply hunt with healing', {huntSupplies: true}], ['supply hunt without healing', {huntSupplies: true, allowHealing: false}]]
        : [['boss route', {}], ['supply hunt', {huntSupplies: true}], ['full clear', {fullClear: true}]];
    const buildIndex = process.argv.indexOf('--build');
    if (buildIndex !== -1) {
        const build = process.argv[buildIndex + 1];
        if (!Object.hasOwn(builds, build)) throw new Error('Expected --build warrior, rogue or mage');
        for (const entry of strategies) {
            entry[0] += ' / ' + build;
            entry[1].build = build;
        }
    }
    compareCampaigns(strategies, trials, offset);
} else if (process.argv.includes('--xp-audit')) {
    const trials = Number(process.argv[process.argv.indexOf('--xp-audit') + 1]) || 12;
    console.log('Isolated full-clear XP audit');
    const rows = [];
    for (let level = 1; level <= 10; level++) {
        rows.push(run('(' + sampleDungeons.toString() + ')(' + [level, trials, true].join(',') + ')'));
    }
    console.table(rows);
} else if (process.argv.includes('--floors')) console.table([run('(' + sampleDungeons.toString() + ')(1, 100, false, false)')]);
