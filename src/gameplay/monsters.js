/** =========================
 *  Monster System - Modular Monster Registry
 *  
 *  HOW TO ADD NEW MONSTERS:
 *  1. Add to MonsterRegistry below, OR
 *  2. Use the helpers + Game.Monsters.register() for common patterns (from
 *     another file, MonsterHelpers is Game.Monsters.helpers):
 *     
 *     // Basic melee monsters
 *     Game.Monsters.register('skeleton', MonsterHelpers.meleeMonster('Skeleton', 20, 10, 7, 6, 3, 'S', 'white', 10));
 *     Game.Monsters.register('zombie', MonsterHelpers.meleeMonster('Zombie', 30, 8, 5, 4, 2, 'z', 'green', 8));
 *     
 *     // Wandering creatures
 *     Game.Monsters.register('rat', MonsterHelpers.wanderingMonster('Giant Rat', 8, 6, 8, 7, 4, 'r', 'brown', 3));
 *     
 *     // Custom behavior monsters
 *     Game.Monsters.register('assassin', MonsterHelpers.customMonster('Shadow Assassin', {
 *         health: {hp: 15, maxHp: 15},
 *         stats: {strength: 12, agility: 16, accuracy: 10, evasion: 8},
 *         behavior: 'stealth',  // Custom AI behavior
 *         moveSpeed: 2          // Special properties
 *     }));
 *  
 *  3. For custom AI behaviors, add to MonsterBehaviors (Game.Monsters.behaviors)
 *  ========================= */

Game.Monsters = (function() {
    'use strict';
    const {randInt} = Game.Util;

    // Monster AI Behaviors - Add new behaviors here
    const MonsterBehaviors = {
        // Stationary monsters still fight through the usual adjacent encounter.
        stationary: {
            process() {}
        },
        // Standard chase behavior
        chase: {
            needsActivation: true,
            process(eid, ai, pos, ppos, desc) {
                if (Game.Vision.canSeePlayer(eid)) {
                    ai.lastPlayerPos = {x: ppos.x, y: ppos.y};
                }

                if (ai.lastPlayerPos) {
                    const tx = ai.lastPlayerPos.x, ty = ai.lastPlayerPos.y;
                    const dx = tx - pos.x, dy = ty - pos.y;
                    let mx = 0, my = 0;

                    if (Math.abs(dx) > Math.abs(dy)) mx = dx > 0 ? 1 : -1;
                    else if (dy !== 0) my = dy > 0 ? 1 : -1;

                    if (mx !== 0 || my !== 0) {
                        Game.Turn.queueMove(eid, pos.x + mx, pos.y + my);
                    }
                }
            }
        },

        // Random wandering behavior
        random: {
            needsActivation: false,
            process(eid, ai, pos, ppos, desc) {
                if (Math.random() < 0.7) { // 70% chance to move
                    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                    const randomDir = directions[Math.floor(Math.random() * directions.length)];
                    const newX = pos.x + randomDir[0];
                    const newY = pos.y + randomDir[1];

                    Game.Turn.queueMove(eid, newX, newY);
                }
            }
        },

        // Cautious behavior - moves away if player gets too close
        cautious: {
            needsActivation: true,
            process(eid, ai, pos, ppos, desc) {
                const dx = ppos.x - pos.x;
                const dy = ppos.y - pos.y;
                const distance = Math.abs(dx) + Math.abs(dy);

                if (distance <= 2) {
                    // Run away!
                    let mx = dx > 0 ? -1 : dx < 0 ? 1 : 0;
                    let my = dy > 0 ? -1 : dy < 0 ? 1 : 0;

                    // If can't move directly away, try perpendicular
                    if (mx === 0 && my === 0) {
                        const perpendicular = [[0, 1], [0, -1], [1, 0], [-1, 0]];
                        const randomDir = perpendicular[Math.floor(Math.random() * perpendicular.length)];
                        mx = randomDir[0];
                        my = randomDir[1];
                    }

                    Game.Turn.queueMove(eid, pos.x + mx, pos.y + my);
                } else if (distance <= 4 && Math.random() < 0.3) {
                    // Sometimes move randomly when nearby
                    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                    const randomDir = directions[Math.floor(Math.random() * directions.length)];
                    Game.Turn.queueMove(eid, pos.x + randomDir[0], pos.y + randomDir[1]);
                }
            }
        },

        // Aggressive behavior - always moves toward player when active
        aggressive: {
            needsActivation: true,
            process(eid, ai, pos, ppos, desc) {
                // Always move toward player, no memory needed
                const dx = ppos.x - pos.x;
                const dy = ppos.y - pos.y;
                let mx = 0, my = 0;

                if (Math.abs(dx) > Math.abs(dy)) mx = dx > 0 ? 1 : -1;
                else if (dy !== 0) my = dy > 0 ? 1 : -1;

                if (mx !== 0 || my !== 0) {
                    Game.Turn.queueMove(eid, pos.x + mx, pos.y + my);
                }
            }
        }
    };

    // Monster Registry - Add new monsters here!
    const MonsterRegistry = {
        // === ORIGINAL MONSTERS ===
        'slime': {
            name: 'Green Slime', glyph: 's', color: 'green', sprite: 'slime',
            health: {hp: 15, maxHp: 15},
            stats: {strength: 8, agility: 6, accuracy: 5, evasion: 2},
            behavior: 'random',
            xpValue: {xp: 5},
            lootTable: {
                drops: [
                    {type: 'gold', amount: [2, 8], chance: 0.6},
                    {type: 'potion', chance: 0.3},
                    {type: 'scroll', chance: 0.1},
                    {type: 'scrollWarding', chance: 0.20}
                ]
            }
        },

        'orc': {
            name: 'Orc Warrior', glyph: 'o', color: 'red', sprite: 'orcWarrior',
            health: {hp: 25, maxHp: 25},
            stats: {strength: 12, agility: 8, accuracy: 8, evasion: 4},
            behavior: 'chase',
            xpValue: {xp: 12},
            lootTable: {
                drops: [
                    {type: 'gold', amount: [5, 15], chance: 0.7},
                    {type: 'potion', chance: 0.4},
                    {type: 'strength', chance: 0.2},
                    {type: 'bomb', chance: 0.3}
                ]
            }
        },

        'goblin': {
            name: 'Goblin', glyph: 'g', color: 'brown', sprite: 'goblin',
            health: {hp: 12, maxHp: 12},
            stats: {strength: 6, agility: 12, accuracy: 7, evasion: 6},
            behavior: 'chase',
            xpValue: {xp: 8},
            lootTable: {
                drops: [
                    {type: 'gold', amount: [3, 10], chance: 0.65},
                    {type: 'speed', chance: 0.25},
                    {type: 'scroll', chance: 0.2},
                    {type: 'scrollWarding', chance: 0.15},
                    {type: 'vision', chance: 0.15}
                ]
            }
        },

        // === NEW MONSTERS (examples) ===
        'rat': {
            name: 'Giant Rat', glyph: 'r', color: 'brown', sprite: 'giantRat',
            health: {hp: 8, maxHp: 8},
            stats: {strength: 4, agility: 10, accuracy: 6, evasion: 7},
            behavior: 'cautious',
            xpValue: {xp: 3},
            lootTable: {
                drops: [
                    {type: 'gold', amount: [1, 3], chance: 0.4},
                    {type: 'potion', chance: 0.18}
                ]
            }
        },

        'berserker': {
            name: 'Berserker', glyph: 'B', color: 'red', sprite: 'berserker',
            health: {hp: 35, maxHp: 35},
            stats: {strength: 16, agility: 6, accuracy: 9, evasion: 2},
            behavior: 'aggressive',
            xpValue: {xp: 20},
            lootTable: {
                drops: [
                    {type: 'gold', amount: [10, 25], chance: 0.8},
                    {type: 'strength', chance: 0.5},
                    {type: 'megaHeal', chance: 0.3}
                ]
            }
        }
    };

    // Helper functions to easily create new monsters
    const MonsterHelpers = {
        // Create a basic melee monster with chase behavior
        meleeMonster(name, hp, str, agi, acc, eva, glyph, color, xp, lootChance = 0.6) {
            return {
                name, glyph, color,
                health: {hp, maxHp: hp},
                stats: {strength: str, agility: agi, accuracy: acc, evasion: eva},
                behavior: 'chase',
                xpValue: {xp},
                lootTable: {
                    drops: [
                        {type: 'gold', amount: [Math.floor(xp * 0.5), Math.floor(xp * 1.5)], chance: lootChance},
                        {type: 'potion', chance: lootChance * 0.5}
                    ]
                }
            };
        },

        // Create a wandering monster with random movement
        wanderingMonster(name, hp, str, agi, acc, eva, glyph, color, xp) {
            return {
                name, glyph, color,
                health: {hp, maxHp: hp},
                stats: {strength: str, agility: agi, accuracy: acc, evasion: eva},
                behavior: 'random',
                xpValue: {xp},
                lootTable: {
                    drops: [
                        {type: 'gold', amount: [1, Math.floor(xp * 0.8)], chance: 0.4}
                    ]
                }
            };
        },

        // Create a cautious monster that runs away
        cautiousMonster(name, hp, str, agi, acc, eva, glyph, color, xp) {
            return {
                name, glyph, color,
                health: {hp, maxHp: hp},
                stats: {strength: str, agility: agi, accuracy: acc, evasion: eva},
                behavior: 'cautious',
                xpValue: {xp},
                lootTable: {
                    drops: [
                        {type: 'gold', amount: [Math.floor(xp * 0.3), Math.floor(xp * 1.2)], chance: 0.5}
                    ]
                }
            };
        },

        // Create a custom monster with any properties
        customMonster(name, properties) {
            const defaults = {
                name,
                glyph: 'm',
                color: 'white',
                health: {hp: 10, maxHp: 10},
                stats: {strength: 8, agility: 8, accuracy: 6, evasion: 4},
                behavior: 'chase',
                xpValue: {xp: 5},
                lootTable: {
                    drops: [{type: 'gold', amount: [1, 5], chance: 0.5}]
                }
            };

            return Object.assign(defaults, properties);
        }
    };

    // Easy way to add new monsters to the registry
    function registerMonster(id, monsterData) {
        MonsterRegistry[id] = monsterData;
    }

    function wildlife(species, name, hp, strength, agility, accuracy, evasion, behavior, glyph, color, xp, meatChance, peltChance) {
        registerMonster(species, {
            name, sprite: species, glyph, color, behavior,
            health: {hp, maxHp: hp}, stats: {strength, agility, accuracy, evasion},
            wildlife: {species, level: 5}, xpValue: {xp},
            lootTable: {drops: [
                {type: 'gameMeat', chance: meatChance},
                {type: species + 'Pelt', chance: peltChance}
            ]}
        });
    }
    wildlife('bear', 'Brown Bear', 105, 30, 6, 12, 4, 'chase', 'B', 'brown', 42, 0.90, 0.65);
    wildlife('wolf', 'Timber Wolf', 82, 21, 13, 10, 7, 'chase', 'w', 'silver', 34, 0.65, 0.50);
    wildlife('coyote', 'Coyote', 85, 21, 14, 12, 9, 'cautious', 'c', 'tan', 30, 0.45, 0.35);
    wildlife('bobcat', 'Bobcat', 82, 24, 15, 12, 9, 'chase', 'b', 'peru', 36, 0.50, 0.60);

    function wildlifeForBattle(eid) {
        const animal = Game.ECS.getComponent(eid, 'wildlife');
        if (animal && !animal.level) {
            // Wildlife already on the map in an older save keeps its share of health.
            const data = MonsterRegistry[animal.species];
            const health = Game.ECS.getComponent(eid, 'health');
            health.hp = Math.ceil(health.hp / health.maxHp * data.health.maxHp);
            health.maxHp = data.health.maxHp;
            Object.assign(Game.ECS.getComponent(eid, 'stats'), data.stats);
            Object.assign(Game.ECS.getComponent(eid, 'xpValue'), data.xpValue);
            animal.level = data.wildlife.level;
        }
        return animal;
    }

    // Example of how easy it is to add new monsters:
    registerMonster('skeleton', Object.assign(
        MonsterHelpers.meleeMonster('Skeleton Warrior', 18, 10, 7, 6, 3, 'S', 'white', 10),
        {sprite: 'skeletonWarrior'}
    ));
    registerMonster('spider', Object.assign(
        MonsterHelpers.cautiousMonster('Giant Spider', 10, 6, 14, 8, 9, 'x', 'purple', 6),
        {sprite: 'giantSpider'}
    ));
    registerMonster('troll', Object.assign(
        MonsterHelpers.meleeMonster('Cave Troll', 45, 18, 4, 10, 1, 'T', 'green', 25, 0.9),
        {sprite: 'caveTroll'}
    ));
    registerMonster('dragon', Object.assign(
        MonsterHelpers.meleeMonster('Dragon', 60, 15, 7, 8, 3, 'D', 'crimson', 30, 1),
        {sprite: 'dragon', behavior: 'stationary', breath: {interval: 3, multiplier: 2}}
    ));

    /**
     * Get monster data definition for a given monster type
     */
    function monsterDataFor(type) {
        return MonsterRegistry[type] || MonsterRegistry['goblin']; // Default fallback
    }

    /**
     * Apply floor-based scaling to monster stats
     */
    function scaleMonsterForFloor(monsterData, floor) {
        const scaledData = JSON.parse(JSON.stringify(monsterData)); // Deep copy

        const floorDepth = Math.abs(floor);
        if (floorDepth <= 1) {
            return scaledData; // No scaling on first floor
        }

        const extraDepth = floorDepth - 1;
        const scalingFactor = 1 + 0.07 * extraDepth / (1 + 0.05 * extraDepth);

        // Lock the reward to the same strength multiplier as the monster, at spawn.
        if (scaledData.xpValue) {
            scaledData.xpValue.xp = Math.round(scaledData.xpValue.xp * scalingFactor);
        }

        // Scale health
        if (scaledData.health) {
            scaledData.health.hp = Math.floor(scaledData.health.hp * scalingFactor);
            scaledData.health.maxHp = scaledData.health.hp;
        }

        // Scale combat stats
        if (scaledData.stats) {
            scaledData.stats.strength = Math.floor(scaledData.stats.strength * scalingFactor);
            scaledData.stats.accuracy = Math.floor(scaledData.stats.accuracy * scalingFactor);
            // Agility and evasion scale more slowly to avoid making monsters too hard to hit
            scaledData.stats.agility = Math.floor(scaledData.stats.agility * Math.sqrt(scalingFactor));
            scaledData.stats.evasion = Math.floor(scaledData.stats.evasion * Math.sqrt(scalingFactor));
        }

        // Scale gold drops
        if (scaledData.lootTable && scaledData.lootTable.drops) {
            for (const drop of scaledData.lootTable.drops) {
                if (drop.type === 'gold' && drop.amount) {
                    drop.amount = drop.amount.map(amount => Math.floor(amount * scalingFactor));
                }
            }
        }

        // Update name to reflect scaling on deeper floors
        if (floorDepth >= 5) {
            const prefixes = ['Elite', 'Veteran', 'Ancient', 'Cursed', 'Shadow'];
            const prefix = prefixes[Math.min(Math.floor((floorDepth - 5) / 2), prefixes.length - 1)];
            scaledData.name = `${prefix} ${scaledData.name}`;
        }

        return scaledData;
    }

    /**
     * Create a monster entity from monster data with floor scaling
     */
    function createMonsterFromData(data, x, y, ecs = Game.ECS) {
        const floor = Game.state.floor;
        const scaledData = scaleMonsterForFloor(data, floor);

        const eid = ecs.createEntity();
        ecs.addComponent(eid, 'position', {x: x, y: y});
        ecs.addComponent(eid, 'vision', {radius: 6});   // (just how far it sees: see Game.Vision)
        ecs.addComponent(eid, 'blocker', {passable: false});
        ecs.addComponent(eid, 'ai', {
            behavior: scaledData.behavior || 'chase',
            lastPlayerPos: null,
            active: false
        });
        ecs.addComponent(eid, 'descriptor', {
            name: scaledData.name,
            glyph: scaledData.glyph,
            color: scaledData.color,
            portrait: scaledData.wildlife ? scaledData.sprite + 'Portrait' : undefined,
            sprite: scaledData.sprite
        });

        // Add all other components from the scaled monster data
        for (const [componentType, componentData] of Object.entries(scaledData)) {
            if (componentType !== 'name' && componentType !== 'glyph' && componentType !== 'color' && componentType !== 'sprite' && componentType !== 'behavior') {
                ecs.addComponent(eid, componentType, JSON.parse(JSON.stringify(componentData)));
            }
        }

        return eid;
    }

    // Relative encounter costs, calibrated against a fresh 100-HP hero with the foes striking first.
    const challengeRatings = Object.freeze({
        rat: 1, slime: 2, goblin: 2, spider: 2, skeleton: 3, orc: 4, berserker: 6, dragon: 9, troll: 8
    });
    const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const pick = choices => choices[randInt(0, choices.length - 1)];

    function populateDungeon(px, py, level, ecs) {
        const depth = Math.max(1, Math.abs(Game.state.floor));
        const entry = {x: px, y: py};
        const reachable = Game.DungeonGen.reachableTilesFrom(level, px, py);
        const far = reachable[reachable.length - 1]; // the far stair or the dragon's lair
        const tileKey = p => p.y * level.grid[0].length + p.x;
        const sidePassages = new Set();
        if (far) {
            const toExit = new Map(Game.DungeonGen.reachableTilesFrom(level, far.x, far.y)
                .map(p => [tileKey(p), p.distance]));
            for (const tile of reachable) {
                const key = tileKey(tile);
                // Four extra walking steps mean a detour of at least two tiles each way.
                if (tile.distance + toExit.get(key) >= far.distance + 4) sidePassages.add(key);
            }
        }
        const floor = reachable.filter(p => level.grid[p.y][p.x].kind === 'floor' &&
            distance(p, entry) >= 4 && distance(p, far) >= 3 && !ecs.getEntitiesAt(p.x, p.y).length);
        const walls = floor.filter(({x, y}) => [level.grid[y][x - 1], level.grid[y][x + 1],
            level.grid[y - 1]?.[x], level.grid[y + 1]?.[x]].some(tile => tile?.kind === 'wall'));
        let ratsLeft = Math.min(10, Math.ceil(walls.length / 13));
        const packBudget = Math.min(8, Math.max(4, depth + 1));
        const placed = [];
        // A long descent already contains more packs. Add at most one specialist per floor.
        let specialist = depth === 1 ? (Math.random() < 0.35 ? 'skeleton' : 'goblin') : null;
        if (depth > 1 && (depth % 2 === 0 || Math.random() < 0.35)) {
            specialist = pick(['spider', 'skeleton', 'orc', 'berserker', 'troll']
                .filter(type => challengeRatings[type] <= packBudget));
        }

        // A pack can gather around one hero. Give separate packs a few steps of breathing room.
        function placePack(type, habitat) {
            const free = p => placed.every(other => distance(p, other) >= 4);
            const sites = habitat.filter(free);
            if (!sites.length) return false;
            const leader = pick(sites);
            const pack = [leader];
            const types = [type];
            let cost = challengeRatings[type];
            if (type === 'rat') ratsLeft--;
            if (type === 'slime' && specialist && cost + challengeRatings[specialist] <= packBudget && Math.random() < 0.6) {
                const nearby = habitat.filter(p => p !== leader && free(p) && distance(p, leader) <= 2);
                if (nearby.length) {
                    pack.push(pick(nearby));
                    types.push(specialist);
                    cost += challengeRatings[specialist];
                    specialist = null;
                }
            }
            const limit = depth < 4 ? 2 : 3;
            while (ratsLeft > 0 && pack.length < limit && cost + challengeRatings.rat <= packBudget) {
                const nearby = walls.filter(p => free(p) && !pack.includes(p) && distance(p, leader) <= 2);
                if (!nearby.length) break;
                pack.push(pick(nearby));
                types.push('rat');
                ratsLeft--;
                cost += challengeRatings.rat;
            }
            pack.forEach((p, i) => {
                const data = monsterDataFor(types[i]);
                const eid = createMonsterFromData(data, p.x, p.y, ecs);
                const loot = ecs.getComponent(eid, 'lootTable');
                loot.drops = loot.drops.filter(drop => drop.type !== 'potion' && drop.type !== 'scrollWarding');
                if (sidePassages.has(tileKey(p))) {
                    loot.drops.push({type: 'potion', chance: 0.70}, {type: 'scrollWarding', chance: 0.35});
                } else if (types[i] === 'rat') {
                    loot.drops.push({type: 'potion', chance: 0.28, maxChance: 0.45});
                }
            });
            placed.push(...pack);
            return true;
        }

        // Room inhabitants: one slime in each selected room, with more rooms supporting more slimes.
        const rooms = level.rooms.slice();
        const slimeTarget = Math.ceil(rooms.length / 2);
        for (let count = 0; count < slimeTarget && rooms.length;) {
            const room = rooms.splice(randInt(0, rooms.length - 1), 1)[0];
            const habitat = floor.filter(p => p.x >= room.x && p.x < room.x + room.width &&
                p.y >= room.y && p.y < room.y + room.height);
            if (placePack('slime', habitat)) count++;
        }
        if (specialist) {
            const approach = depth === 1 ? floor.filter(p => !sidePassages.has(tileKey(p)) &&
                p.distance >= far.distance / 2) : [];
            if (!approach.length || !placePack(specialist, approach)) placePack(specialist, floor);
        }
        while (ratsLeft > 0) {
            if (!placePack('rat', walls)) break;
        }
    }

    /**
     * Spawn monsters in the rooms of `level` ({rooms}: a new dungeon floor),
     * avoiding the player position
     */
    function spawnMonstersModular(px, py, level, ecs = Game.ECS, customMonsterPool = null) {
        if (!customMonsterPool) {
            populateDungeon(px, py, level, ecs);
            return;
        }
        const monsterPool = customMonsterPool;
        const floor = Math.abs(Game.state.floor);

        // Spawn more monsters on deeper floors
        const baseMonsterCount = Math.min(level.rooms.length, 6);
        const extraMonsters = Math.floor(floor / 3); // +1 monster every 3 floors
        const totalMonsters = Math.min(baseMonsterCount + extraMonsters, level.rooms.length);

        for (let i = 0; i < totalMonsters; i++) {
            if (Math.random() < 0.7) {
                const r = level.rooms[i];
                const x = randInt(r.x, r.x + r.width - 1);
                const y = randInt(r.y, r.y + r.height - 1);
                if (x === px && y === py) continue;

                // Choose monster type based on rarity
                let monsterType;
                const roll = Math.random();

                if (roll < 0.6 && monsterPool.common) {
                    monsterType = monsterPool.common[randInt(0, monsterPool.common.length - 1)];
                } else if (roll < 0.9 && monsterPool.uncommon) {
                    monsterType = monsterPool.uncommon[randInt(0, monsterPool.uncommon.length - 1)];
                } else if (monsterPool.rare) {
                    monsterType = monsterPool.rare[randInt(0, monsterPool.rare.length - 1)];
                } else {
                    // Fallback to common if no rare/uncommon available
                    monsterType = monsterPool.common[randInt(0, monsterPool.common.length - 1)];
                }

                Game.Monsters.createFromData(Game.Monsters.dataFor(monsterType), x, y, ecs);
            }
        }
    }

    // A place remembers its group even after the player defeats it. Midnight
    // belongs to the night that started the previous evening.
    function updateWildlife() {
        if (!Game.Areas.outdoors() || Game.Battle.current()) return;
        const place = Game.Places.live();
        if (!place) return;
        const night = Game.Clock.isNight()
            ? Game.Clock.day() - (Game.Clock.minutes() < 720 ? 1 : 0) : null;
        if ((place.wildlifeNight ?? null) === night) return;
        for (const eid of Game.ECS.getEntitiesWith(['wildlife'])) Game.ECS.destroyEntity(eid);
        place.wildlifeNight = night;
        if (night === null) return;

        const origin = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const depth = Game.Areas.where() === 'forest' ? Game.Areas.depth() : 0;
        // Smaller inner clearings can fit a stalking animal, with at least
        // one tile between it and the player on arrival.
        const minDistance = Math.min(4, 5 - depth);
        const sites = [];
        const queue = [{...origin, steps: 0}];
        const seen = new Set([origin.x + ',' + origin.y]);
        for (let i = 0; i < queue.length; i++) {
            const p = queue[i];
            const tile = Game.world.grid[p.y][p.x];
            if (distance(origin, p) >= minDistance && (Game.Tile.isGrass(tile) || tile.kind === 'sand')) sites.push(p);
            if (p.steps === 7) continue;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const x = p.x + dx, y = p.y + dy, key = x + ',' + y;
                if (seen.has(key)) continue;
                seen.add(key);
                const next = Game.world.grid[y]?.[x];
                if (!next?.walkable || Game.Tile.isWater(next) || Game.ECS.getEntitiesAt(x, y).length) continue;
                queue.push({x, y, steps: p.steps + 1});
            }
        }
        if (!sites.length) {
            delete place.wildlifeNight; // Try again when the player reaches open ground.
            return;
        }
        const species = pick(['bear', 'wolf', 'coyote', 'bobcat', ...Array(depth * 2).fill('bobcat')]);
        const site = pick(sites);
        createMonsterFromData(MonsterRegistry[species], site.x, site.y);
        if (species === 'wolf') {
            const neighbors = sites.filter(p => distance(p, site) === 1);
            if (neighbors.length) {
                const mate = pick(neighbors);
                createMonsterFromData(MonsterRegistry.wolf, mate.x, mate.y);
            }
        }
    }

    // One monster turn. (A speed boost is the turn processor's: the player
    // gets two actions for each of these; see Game.Turn.)
    function processMonsterAI() {
        if (Game.Creative.enabled) return;
        const aiList = Game.ECS.getEntitiesWith(['ai', 'position', 'health']);
        const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');

        for (let i = 0; i < aiList.length; i++) {
            const eid = aiList[i];
            const hp = Game.ECS.getComponent(eid, 'health');
            if (!hp || hp.hp <= 0) continue;

            const ai = Game.ECS.getComponent(eid, 'ai');
            const pos = Game.ECS.getComponent(eid, 'position');
            const desc = Game.ECS.getComponent(eid, 'descriptor');

            if (ai.silenced > 0) {
                ai.silenced--;
                continue;
            }

            // Get behavior handler
            const behaviorName = ai.behavior || 'chase';
            const behavior = MonsterBehaviors[behaviorName];

            if (!behavior) {
                console.warn(`Unknown monster behavior: ${behaviorName}`);
                continue;
            }

            // Handle activation for behaviors that need it
            if (behavior.needsActivation && !ai.active) {
                if (Game.Vision.canSeePlayer(eid)) {
                    ai.active = true;
                    ai.lastPlayerPos = {x: ppos.x, y: ppos.y};
                }
                continue;
            }

            // Process the behavior
            behavior.process(eid, ai, pos, ppos, desc);
        }
    }

    return {
        registry: MonsterRegistry,
        challengeRatings,
        behaviors: MonsterBehaviors,
        helpers: MonsterHelpers,
        register: registerMonster,
        dataFor: monsterDataFor,
        scaleForFloor: scaleMonsterForFloor,
        createFromData: createMonsterFromData,
        spawnAvoiding: spawnMonstersModular,
        updateWildlife,
        wildlifeForBattle,
        processAI: processMonsterAI
    };
})();
