// Items, combat and monsters, and camping on the bedroll.
const {run, assert} = require('./harness');
const fs = require('fs');
const path = require('path');

function testCombatDamageEvent() {
    const result = run(`
        (function() {
            let damageEvents = 0;
            let lastAmount = 0;
            const unsubscribe = Game.Events.on('combat.damage', function(event) {
                damageEvents++;
                lastAmount = event.amount;
            });

            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const targetId = Game.ECS.createEntity();
            Game.ECS.addComponent(targetId, 'position', {x: ppos.x, y: ppos.y});
            Game.ECS.addComponent(targetId, 'health', {hp: 999, maxHp: 999});
            Game.ECS.addComponent(targetId, 'descriptor', {name: 'Training Dummy', glyph: 'd', color: 'gray'});
            Game.ECS.addComponent(targetId, 'blocker', {passable: false});

            // (A blow can miss: one that can't.)
            const stats = Game.ECS.getComponent(Game.world.playerEid, 'stats');
            const accuracy = stats.accuracy;
            stats.accuracy = 999;
            const struck = Game.Combat.strike(Game.world.playerEid, targetId);
            stats.accuracy = accuracy;
            unsubscribe();

            return {
                damageEvents,
                lastAmount,
                struck,
                remainingHp: Game.ECS.getComponent(targetId, 'health').hp
            };
        })();
    `);

    assert(result.damageEvents === 1, 'combat attacks should emit one combat.damage event');
    assert(result.lastAmount > 0, 'combat.damage should include a positive damage amount');
    assert(result.remainingHp < 999, 'combat attack should still apply damage');
    assert(!result.struck.missed && result.struck.amount === result.lastAmount && !result.struck.killed,
        'strike should say what it did: ' + JSON.stringify(result.struck));
}

function testItemCreation() {
    const result = run(`
        (function() {
            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const itemId = Game.Items.create('potion', ppos.x, ppos.y);
            const item = Game.ECS.getComponent(itemId, 'item');
            const out = {name: item && item.name, copied: item !== Game.Items.registry.potion,
                at: JSON.stringify(Game.ECS.getComponent(itemId, 'position')) === JSON.stringify({x: ppos.x, y: ppos.y})};
            Game.ECS.destroyEntity(itemId);
            return out;
        })();
    `);

    assert(result.name === 'Healing Potion' && result.at, 'Game.Items.create should make the item entity where asked');
    assert(result.copied, 'an item entity should hold its own copy of the catalog data');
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

// The same potion, elixir, scroll, bomb or coffee shares a pack slot:
// scrolls up to 10, the rest up to 5.
function testItemStacking() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const I = Game.Items, eid = Game.world.playerEid;
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const pos = Game.ECS.getComponent(eid, 'position');
            inv.items.length = 0;
            const out = {};
            out.limits = ['potion', 'strength', 'scrollMapping', 'bomb', 'thermos', 'sandwich', 'vitality'].map(t => I.stackLimit(I.dataFor(t)));

            // Picking up: six potions are a stack of five and one more.
            for (let i = 0; i < 6; i++) { I.create('potion', pos.x, pos.y); I.pickupAt(pos.x, pos.y); }
            out.potions = inv.items.map(I.countOf);
            // Twelve scrolls of mapping: ten, then two.
            for (let i = 0; i < 12; i++) I.addToPack(inv, I.dataFor('scrollMapping'));
            out.slots = I.packItems(inv).length;
            out.scrolls = inv.items.filter(it => it.utilityType === 'mapping').map(I.countOf);
            // Different potions don't share.
            I.addToPack(inv, I.dataFor('megaHeal'));
            out.mega = inv.items.filter(it => it.name === 'Greater Healing Potion').length;

            // Using one takes one off the stack.
            const hp = Game.ECS.getComponent(eid, 'health');
            hp.hp = 10;
            I.useInventoryItem(0);
            out.afterUse = I.countOf(inv.items[0]);

            // A full pack still tops up the stacks with room (4 + 1 of 5: room for 5), and leaves the rest on the ground.
            while (!I.packFull(inv)) inv.items.push(I.dataFor('sandwich'));
            out.roomForPotion = I.roomFor(inv, I.dataFor('potion'));
            const pile = I.createFromData(Object.assign({}, I.dataFor('potion'), {count: 6}), pos.x, pos.y);
            I.pickupAt(pos.x, pos.y);
            out.topped = I.countOf(inv.items[0]);
            out.leftOnGround = Game.ECS.getComponent(pile, 'item') && I.countOf(Game.ECS.getComponent(pile, 'item'));
            out.roomForSandwich = I.roomFor(inv, I.dataFor('sandwich'));

            // Dropping drops the whole stack, as one pile that picks up again.
            Game.ECS.destroyEntity(pile);
            I.dropInventoryItem(2);   // the ten scrolls
            out.dropped = Game.ECS.getEntitiesAt(pos.x, pos.y).map(e => Game.ECS.getComponent(e, 'item')).filter(Boolean).map(I.nameWithCount);
            Game.Controller.initGame();
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(JSON.stringify(result.limits) === '[5,5,10,5,5,1,1]', 'potions, elixirs, bombs and coffee should stack to 5, scrolls to 10, nothing else: ' + show);
    assert(JSON.stringify(result.potions) === '[5,1]', 'six potions should be a stack of five and one: ' + show);
    assert(JSON.stringify(result.scrolls) === '[10,2]' && result.slots === 4, 'twelve scrolls should take two slots: ' + show);
    assert(result.mega === 1, "different potions shouldn't stack: " + show);
    assert(result.afterUse === 4, 'using one should take one off the stack: ' + show);
    assert(result.roomForPotion === 5 && result.topped === 5 && result.leftOnGround === 1 && result.roomForSandwich === 0,
        'a full pack should top up a stack and leave the rest on the ground: ' + show);
    assert(result.dropped.length === 1 && /x10$/.test(result.dropped[0]), 'dropping a stack should leave one pile of it: ' + show);
}

function testNewItemEffects() {
    const result = run(`
        (function() {
            const eid = Game.world.playerEid;
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const E = Game.Effects;
            const before = {
                accuracy: E.stat(eid, 'accuracy'),
                evasion: E.stat(eid, 'evasion'),
                agility: E.stat(eid, 'agility'),
                strength: E.stat(eid, 'strength'),
                maxHp: E.maxHp(eid),
                vision: E.visionRadius(eid),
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
                damageReduction: E.has(eid, 'damageReduction'),
                regen: E.has(eid, 'regen'),
                accuracyDelta: E.stat(eid, 'accuracy') - before.accuracy,
                evasionDelta: E.stat(eid, 'evasion') - before.evasion,
                agilityDelta: E.stat(eid, 'agility') - before.agility,
                strengthDelta: E.stat(eid, 'strength') - before.strength,
                maxHpDelta: E.maxHp(eid) - before.maxHp,
                warding: E.has(eid, 'warding'),
                goldMultiplier: Game.state.goldMultiplier,
                xpMultiplier: Game.state.xpMultiplier
            };
        })();
    `);

    assert(Object.values(result.used).every(Boolean), 'new representative items should be usable');
    assert(result.damageReduction, 'Iron Skin should set damage reduction');
    assert(result.regen, 'Mending should set regeneration');
    assert(result.accuracyDelta >= 3, 'Focus should increase accuracy');
    assert(result.evasionDelta >= 0, 'Grace/Glass Fury/Feather combined should not break evasion');
    assert(result.agilityDelta >= 2, 'Feather/Grace should increase agility');
    assert(result.strengthDelta >= 12, 'Glass Fury should increase strength');
    assert(result.maxHpDelta >= 20, 'Guardian should increase max HP temporarily');
    assert(result.warding, 'Warding should set warding status');
    assert(result.goldMultiplier > 1, 'Coin Relic should increase gold multiplier');
    assert(result.xpMultiplier > 1, 'Scholar Relic should increase XP multiplier');
}

function testGlowSurvivesLeavingAPlace() {
    // A glow is the entity's own 'glow' component, so it goes with the
    // entity when the place is left and comes back (with a new entity id).
    const result = run(`
        (function() {
            const rareType = Object.keys(Game.Items.registry).find(k => Game.Items.registry[k].rarity === 'rare');
            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const item = Game.Items.create(rareType, ppos.x, ppos.y);
            const troll = Game.Monsters.createFromData(Game.Monsters.dataFor('troll'), ppos.x, ppos.y);
            const before = [item, troll].map(e => Game.ECS.getComponent(e, 'glow'));

            Game.Places.save();
            Game.Places.show(Game.Places.liveKey());
            const named = name => Game.ECS.getEntitiesWith(['descriptor'])
                .find(e => e !== Game.world.playerEid && Game.ECS.getComponent(e, 'descriptor').name === name);
            const after = [Game.Items.registry[rareType].name, 'Cave Troll']
                .map(name => named(name)).map(e => e && Game.ECS.getComponent(e, 'glow'));
            Game.Places.clearEntities();
            return {before, after, newIds: named('Cave Troll') !== troll};
        })();
    `);

    const [item, troll] = result.before;
    assert(item && Number.isFinite(item.phase) && troll === null,
        'rare items should get a glow component, monsters none: ' + JSON.stringify(result.before));
    assert(JSON.stringify(result.after) === JSON.stringify(result.before),
        'glows should come back with the place: ' + JSON.stringify(result));
}

function testSpawnTableFromCatalog() {
    // What turns up on dungeon floors comes from the catalog: every item by
    // its rarity, except those marked spawns: false (gear, gold, starter lures).
    const result = run(`
        (function() {
            const table = Game.Items.spawnTable();
            Game.Items.register('smokeRareThing', {kind: 'trinket', name: 'Smoke Thing', rarity: 'rare', effect: 'none'});
            const withNew = Game.Items.spawnTable();
            delete Game.Items.registry.smokeRareThing;
            return {table, newSpawns: withNew.rare.includes('smokeRareThing')};
        })();
    `);
    const {table} = result;
    const all = [].concat(table.common, table.rare, table.epic);
    for (const id of ['bedroll', 'fishingPole', 'tackleBox', 'tinderbox', 'sandwich', 'thermos', 'gold', 'lureSpinner', 'lureJig']) {
        assert(!all.includes(id), id + ' should not turn up on dungeon floors');
    }
    for (const [id, rarity] of [['potion', 'common'], ['bomb', 'common'], ['ration', 'common'], ['scrollHaste', 'rare'],
        ['lureSpoon', 'rare'], ['bigBomb', 'rare'], ['scholarRelic', 'epic'], ['glassFury', 'epic']]) {
        assert(table[rarity].includes(id), id + ' should turn up as a ' + rarity + ' item');
    }
    assert(table.common.length === 6 && table.rare.length === 21 && table.epic.length === 13,
        'spawn table sizes changed: ' + [table.common.length, table.rare.length, table.epic.length].join('/'));
    assert(result.newSpawns, 'a newly registered item should spawn without editing a list');
}

function testMonsterCreation() {
    const result = run(`
        (function() {
            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const monsterId = Game.Monsters.createFromData(Game.Monsters.dataFor('slime'), ppos.x, ppos.y);
            const out = {name: Game.ECS.getComponent(monsterId, 'descriptor').name,
                hasAi: !!Game.ECS.getComponent(monsterId, 'ai')};
            Game.ECS.destroyEntity(monsterId);
            return out;
        })();
    `);

    assert(result.name === 'Green Slime', 'Game.Monsters.createFromData should name the monster');
    assert(result.hasAi, 'Game.Monsters.createFromData should create an AI entity');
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
                        if (!Game.Util.inBounds(nx, ny) || seen.has(k) || !grid[ny][nx].walkable) continue;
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
            const bedrolls = () => Game.ECS.getEntitiesWith(['item', 'position'])
                .filter(eid => Game.ECS.getComponent(eid, 'item').effect === 'sleep');
            const start = bedrolls();
            const pos = start.length ? Game.ECS.getComponent(start[0], 'position') : null;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const near = pos && Math.abs(pos.x - p.x) + Math.abs(pos.y - p.y) <= 6;
            const onWalkable = pos && Game.world.grid[pos.y][pos.x].walkable;

            const homeSection = Game.world.overworldSection;
            // It stays on the first screen when the player travels away and back.
            Game.Places.save();
            Game.Places.showOverworld({x: homeSection.x+1, y: homeSection.y});
            const awayCount = bedrolls().length;
            Game.Places.save();
            Game.Places.showOverworld(homeSection);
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
                .filter(([dx, dy]) => Game.Util.inBounds(p.x + dx, p.y + dy));
            const setRing = (make) => ring.forEach(([dx, dy]) => { grid[p.y + dy][p.x + dx] = make(); });
            setRing(Game.Tile.grass);

            Game.Weather.force = 0;   // clear skies
            Game.state.timeMinutes = 12 * 60;
            const dayUse = Game.Items.useInventoryItem(index);
            const dayTime = Game.state.timeMinutes;
            // From the inventory screen: it stays open and shows why.
            const invScreen = Game.Screens.open('menu');
            invScreen.selectIndex(index);
            invScreen.use();
            const invFail = {mode: Game.Screens.name(), notice: invScreen.notice};
            invScreen.move(1, 0);
            invFail.clearedOnMove = invScreen.notice === null;
            Game.Screens.reset('game');

            // Storm shelter: in the day, in rain, a tree is enough (no water).
            Game.Weather.force = 0.6;
            const stormNoTree = Game.Items.useInventoryItem(index);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.tree();
            const stormUse = Game.Items.useInventoryItem(index);
            const shelter = Game.state.sleep;
            Game.Clock.updateSleep(shelter.startMs + Game.Clock.SLEEP_SECONDS * 1000);
            // Forced rain never clears, so it waits until nightfall.
            const storm = {noTree: stormNoTree, used: stormUse, kind: shelter && shelter.kind,
                endedAtNight: Game.Clock.isNight(), sleeping: Game.Clock.isSleeping()};
            Game.Weather.force = 0.6; Game.state.timeMinutes = 12 * 60;
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.rock();
            storm.rockOnly = Game.Items.useInventoryItem(index);
            Game.state.sleep = null;
            Game.Weather.force = 0;
            setRing(Game.Tile.grass);

            Game.state.timeMinutes = 23 * 60;
            const noCampUse = Game.Items.useInventoryItem(index);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.tree();
            const treeOnlyUse = Game.Items.useInventoryItem(index);
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Game.Tile.water();
            const camp = Game.Camp.campSiteAt(p.x, p.y);
            const noSleepYet = !Game.state.sleep;
            const ground = grid[p.y][p.x];
            const waterBlocked = [Game.Tile.shallowWater(), Game.Tile.shallowOcean()].every(tile => {
                grid[p.y][p.x] = tile;
                return Game.Camp.campHint(Game.world.playerEid) === null
                    && !Game.Items.useInventoryItem(index) && !Game.state.sleep;
            });
            grid[p.y][p.x] = ground;
            // A rock does as well as a tree for a night camp.
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.rock();
            const rockCamp = Game.Items.useInventoryItem(index) && Game.state.sleep && Game.state.sleep.kind === 'night';
            Game.state.sleep = null;
            Game.state.timeMinutes = 23 * 60;
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.tree();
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
            setRing(Game.Tile.grass);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.tree();
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Game.Tile.water();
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
            setRing(Game.Tile.grass);
            grid[p.y + ring[0][1]][p.x + ring[0][0]] = Game.Tile.tree();
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Game.Tile.water();
            const hint = {camp: Game.Camp.campHint(Game.world.playerEid)};
            grid[p.y + ring[1][1]][p.x + ring[1][0]] = Game.Tile.grass();
            hint.none = Game.Camp.campHint(Game.world.playerEid);
            Game.state.timeMinutes = 12 * 60; Game.Weather.force = 0.6;
            hint.storm = Game.Camp.campHint(Game.world.playerEid);
            Game.Weather.force = null;

            // Sunset warning: once, in the last half hour of daylight.
            Game.world.messages = [];
            Game.state.sunsetWarnedDay = null;
            Game.state.timeMinutes = Math.round(Game.Clock.sunset()) - 15;
            Game.Camp.checkSunsetWarning();
            Game.Camp.checkSunsetWarning();
            const sunsetWarnings = Game.world.messages.filter(m => /sun is getting low/.test(m.text)).length;

            // Underground there's nowhere to camp.
            Game.state.area = 'dungeon';
            Game.state.timeMinutes = 23 * 60;
            Game.world.messages = [];
            const dungeonUse = Game.Items.useInventoryItem(index);
            const dungeonMsg = (Game.world.messages[Game.world.messages.length - 1] || {}).text || '';
            Game.state.area = 'outdoors';

            // Picked up, it's gone from the screen for good.
            Game.Places.save();
            Game.Places.showOverworld({x: homeSection.x+1, y: homeSection.y});
            Game.Places.save();
            Game.Places.showOverworld(homeSection);
            const leftBehind = bedrolls().length;

            return {startCount: start.length, near, onWalkable, awayCount, backCount, index, notice,
                noCampUse, treeOnlyUse, camp, noSleepYet, waterBlocked, storm, rockCamp, invFail,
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
    assert(result.waterBlocked, 'standing in lake or ocean water should block camping and hide the camp hint');
    assert(!result.dayUse && result.dayTime === 12 * 60, 'the bedroll should not work during the day');
    assert(result.invFail.mode === 'menu' && result.invFail.notice && /daytime/.test(result.invFail.notice.text),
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

function testEffectsAddUpAndWearOff() {
    const result = run(`
        (function() {
            const eid = Game.world.playerEid;
            const E = Game.Effects;
            const hp = Game.ECS.getComponent(eid, 'health');
            const stats = Game.ECS.getComponent(eid, 'stats');
            const vision = Game.ECS.getComponent(eid, 'vision');
            const savedHp = hp.hp, savedRadius = vision.radius;
            E.removeWhere(eid, () => true);
            const base = {strength: stats.strength, evasion: stats.evasion, maxHp: hp.maxHp};
            const out = {};

            // The same kind again replaces it: fresh turns, the new amount, no stacking.
            E.add(eid, 'strength', 3, {amount: 5});
            E.add(eid, 'strength', 4, {amount: 8});
            out.strengthOnce = E.stat(eid, 'strength') - base.strength;
            out.oneStrength = E.labels(eid).join();
            for (let i = 0; i < 4; i++) E.tick(eid);
            out.strengthBack = E.stat(eid, 'strength') === base.strength && stats.strength === base.strength;

            // Glass fury: strength up, evasion down, both back after.
            E.add(eid, 'glassFury', 1, {amount: 12, penalty: 3});
            out.fury = [E.stat(eid, 'strength') - base.strength, E.stat(eid, 'evasion') - base.evasion];
            E.tick(eid);
            out.furyBack = E.stat(eid, 'evasion') === base.evasion && !E.has(eid, 'glassFury');

            // Light adds to the radius where the player is, through an area change, and wears off to it.
            vision.radius = 8;
            E.add(eid, 'light', 2, {amount: 3});
            out.lit = E.visionRadius(eid);
            Game.Vision.resetPlayer(8);
            out.litAfterMove = E.visionRadius(eid);
            E.tick(eid); E.tick(eid);
            out.dark = E.visionRadius(eid);

            // Guardian: the extra health comes filled, re-drinking doesn't add more, and it goes after.
            hp.hp = hp.maxHp;
            E.add(eid, 'maxHealth', 2, {amount: 20});
            E.add(eid, 'maxHealth', 2, {amount: 20});
            out.guarded = [hp.hp - base.maxHp, E.maxHp(eid) - base.maxHp];
            E.tick(eid); E.tick(eid);
            out.unguarded = [hp.hp, E.maxHp(eid), hp.maxHp].every(v => v === base.maxHp);

            // Regen heals each turn, up to the maximum.
            hp.hp = base.maxHp - 10;
            E.add(eid, 'regen', 2, {amount: 3});
            E.tick(eid); E.tick(eid);
            out.regen = hp.hp - (base.maxHp - 10);
            out.allGone = E.labels(eid).length === 0;

            hp.hp = savedHp;
            Game.ECS.getComponent(eid, 'vision').radius = savedRadius;
            return out;
        })();
    `);

    assert(result.strengthOnce === 8 && result.oneStrength === 'Strength +8 (4t)', 'taking a boost again should replace it, not stack: ' + JSON.stringify(result));
    assert(result.strengthBack, 'strength should be back to base when the boost wears off');
    assert(result.fury[0] === 12 && result.fury[1] === -3 && result.furyBack, 'glass fury should add strength, take evasion and give both back: ' + result.fury);
    assert(result.lit === 11 && result.litAfterMove === 11 && result.dark === 8, 'light should add to the outdoor radius, survive an area change and wear off to it: ' + [result.lit, result.litAfterMove, result.dark]);
    assert(result.guarded[0] === 20 && result.guarded[1] === 20 && result.unguarded, 'guardian should fill its extra health once and take it away after: ' + result.guarded);
    assert(result.regen === 6 && result.allGone, 'regen should heal each turn and every effect should wear off: ' + result.regen);
}

// Every sprite an item names is a file in assets/sprites ('lure.x' in
// lures/, the rest in items/), and every fish has its pack and
// catch-screen art (fish/, fishLarge/), loaded by the renderer.
// A monster's gold drop writes its amount on its own pile, not on the
// registered gold item every drop is made from.
function testGoldDropLeavesRegistryAlone() {
    const result = run(`(function() {
        const before = JSON.stringify(Game.Items.dataFor('gold'));
        const loot = {drops: [{type: 'gold', chance: 1, amount: [7, 7]}]};
        const eid = Game.ECS.createEntity();
        Game.ECS.addComponent(eid, 'position', {x: 2, y: 2});
        Game.ECS.addComponent(eid, 'lootTable', loot);
        const random = Math.random;
        Math.random = () => 0;   // drops are capped at 95%: make sure this one drops
        try { Game.Items.dropLoot(eid); } finally { Math.random = random; }
        const piles = Game.ECS.getEntitiesWith(['item', 'position']).map(e => Game.ECS.getComponent(e, 'item')).filter(i => i.kind === 'gold');
        return JSON.stringify({same: JSON.stringify(Game.Items.dataFor('gold')) === before, pile: piles.some(p => p.amount >= 7 && /Gold$/.test(p.name))});
    })()`);
    const r = JSON.parse(result);
    assert(r.same && r.pile, 'a gold drop should make its own pile and leave the registered gold item unchanged: ' + result);
}

function testItemSpritesExist() {
    const result = run(`JSON.stringify({
        sprites: Object.values(Game.Items.registry).map(d => d.sprite).filter(Boolean),
        species: Game.Fishing.SPECIES.map(s => s.id)
    })`);
    const {sprites, species} = JSON.parse(result);
    const root = path.join(__dirname, '..', 'assets', 'sprites');
    const fileFor = name => name.startsWith('lure.') ? path.join('lures', name.slice(5) + '.png') : path.join('items', name + '.png');
    const missing = sprites.map(fileFor).concat(cookedAndFish(species)).filter(f => !fs.existsSync(path.join(root, f)));
    assert(missing.length === 0, 'item and fish sprites should all exist; missing: ' + missing.join(', '));
    const renderer = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
    const unloaded = species.filter(id => !renderer.includes("'" + id + "'"));
    assert(unloaded.length === 0, 'the renderer should load art for every fish (FISH_ART); missing: ' + unloaded.join(', '));
}

function cookedAndFish(species) {
    const files = [path.join('items', 'cookedFishFillet.png')];
    for (const id of species) {
        files.push(path.join('fish', id + '.png'), path.join('fishLarge', id + '.png'));
    }
    return files;
}

module.exports = {
    testGoldDropLeavesRegistryAlone,
    testItemSpritesExist,
    testSpawnTableFromCatalog,
    testCombatDamageEvent,
    testItemCreation,
    testItemTaxonomy,
    testItemStacking,
    testNewItemEffects,
    testEffectsAddUpAndWearOff,
    testMonsterCreation,
    testGlowSurvivesLeavingAPlace,
    testStartBedrollReachable,
    testBedroll
};
