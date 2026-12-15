// Hunger (Game.Hunger), campfires (Game.Campfire) and cooking: how hunger
// builds and what it does, eating, building and feeding a fire, cooking
// fillets on it, and Nils's food.
const {run, assert} = require('./harness');

function testHunger() {
    const result = run(`
        (function() {
            const H = Game.Hunger, C = Game.Clock, W = Game.Weather, F = Game.Fishing;
            const out = {};
            const mild = () => { W.releaseOverrides(); W.force = 0; Object.assign(W.overrides, {temp: 65, wind: 5}); };
            const texts = () => Game.world.messages.map(m => m.text);
            const last = () => texts().pop();
            // Building, feeding and cooking play out on their own screen: run it to the end.
            const finishWork = () => { const s = Game.Screens.find('campfireWork'); if (s) s.update(1000); };
            const press = (screen, key) => screen.input(key, {key, preventDefault() {}});

            Game.Controller.initGame();
            out.fresh = H.level() === H.START && H.stage().key === 'fed' && H.tag() === null;
            let eid, pos, grid, ring, inv, hp;
            const findPlayer = () => {
                eid = Game.world.playerEid;
                pos = Game.ECS.getComponent(eid, 'position');
                grid = Game.world.grid;
                inv = Game.ECS.getComponent(eid, 'inventory');
                hp = Game.ECS.getComponent(eid, 'health');
                ring = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
                    .filter(([dx, dy]) => Game.Util.inBounds(pos.x + dx, pos.y + dy));
            };
            // Clear ground all around the player, out to 5 steps (no trees for firewood).
            const clearAround = () => {
                for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
                    if ((dx || dy) && Game.Util.inBounds(pos.x + dx, pos.y + dy)) grid[pos.y + dy][pos.x + dx] = Game.Tile.grass();
                }
                for (const other of Game.ECS.getAllEntities()) if (other !== eid) Game.ECS.destroyEntity(other);
            };
            findPlayer();
            mild();

            // --- Being cold (Game.BodyHeat) makes you hungry faster ---
            const coldAt = level => (Game.BodyHeat.setLevel(level, true), H.coldFactor());
            out.coldFactors = [0, -30, -60, -80, -100, 80].map(coldAt);
            coldAt(0);

            // --- What a step costs ---
            const stepCost = (activity = 'walk') => {
                H.update('rest');
                const before = H.level();
                C.advance();
                H.update(activity);
                return H.level() - before;
            };
            H.setLevel(10, true);
            C._stepCarry = 0;
            out.overworldStep = stepCost();
            Game.BodyHeat.setWet(100, true);
            out.soakedStep = stepCost();
            Game.BodyHeat.setWet(0, true);
            out.overworldWait = stepCost('rest');
            out.overworldFight = stepCost('fight');
            Game.state.area = 'dungeon';
            out.dungeonStep = stepCost();
            Game.state.area = 'outdoors';

            // --- Example first day: Sept 6, mild, exploring until sunset, then a night's sleep ---
            Game.Controller.initGame();
            findPlayer();
            mild();
            Game.world.messages = [];
            H.update('rest');
            Game.Tiredness.update('rest');
            let hours = 0;
            while (!C.isNight() && hours < 20) {
                for (let i = 0; i < 6; i++) {
                    C.advance(C.minutesPerTurn() * Game.Tiredness.stepFactor('walk'));
                    H.update('walk'); Game.Tiredness.update('walk');
                }
                C.advance(30); H.update('rest'); Game.Tiredness.update('rest');
                hours++;
            }
            out.sunsetLevel = H.level();
            out.sunsetStage = H.stage().key;
            out.saidPeckish = texts().includes(H.STAGES[1].message);
            Game.Camp.collapse(eid);   // any sleep: the clock and hunger don't mind which
            const night = Game.state.sleep;
            night.to = night.from + C.minutesUntilMorning();
            C.updateSleep(night.startMs + C.SLEEP_SECONDS * 1000);
            H.whileSleeping(night);
            out.dawnLevel = H.level();
            out.dawnStage = H.stage().key;

            // --- What each stage does ---
            const strengthAt = level => (H.setLevel(level, true), Game.Effects.stat(eid, 'strength'));
            out.strength = [0, 50, 70, 90, 100].map(strengthAt);
            out.tiring = [0, 40, 70, 85, 100].map(level => (H.setLevel(level, true), H.tirednessFactor()));
            out.healShare = [0, 70, 85].map(level => (H.setLevel(level, true), H.sleepHealShare()));
            out.otherStrength = (H.setLevel(90, true), H.strengthPenalty(eid + 999));
            out.halfHeal = Game.Camp.sleepHealing(40, 8 * 60, 0.5);
            out.noHeal = Game.Camp.sleepHealing(40, 8 * 60, 0);
            out.fullHeal = Game.Camp.sleepHealing(40, 8 * 60);
            H.setLevel(70, true);
            Game.Camp.collapse(eid);
            out.bedShare = Game.state.sleep.healShare;
            Game.state.sleep = null;

            // --- Starving: health drains, to death ---
            H.setLevel(100, true);
            H.update('rest');
            hp.hp = 50;
            for (let i = 0; i < 12; i++) { C.advance(5); H.update('rest'); }
            out.starvedHourHp = hp.hp;
            out.starvingTag = H.tag();
            hp.hp = 2;
            let died = 0;
            const onDeath = () => died++;
            Game.Events.on('player.death', onDeath);
            for (let i = 0; i < 24; i++) { C.advance(5); H.update('rest'); }
            Game.Events.off('player.death', onDeath);
            out.starvedFloor = hp.hp;
            out.starvedDeaths = died;
            out.deathCause = Game.stats.deathCause;
            hp.hp = 50;
            Game.Screens.reset('game');

            // --- Food ---
            const use = item => { inv.items.push(item); return Game.Items.useInventoryItem(inv.items.length - 1); };
            const ration = () => JSON.parse(JSON.stringify(Game.Items.dataFor('ration')));
            H.setLevel(60, true);
            hp.hp = 50;
            out.ateRation = use(ration());
            out.afterRation = H.level();
            out.rationHp = hp.hp;
            out.rationGone = !inv.items.some(it => it.effect === 'food');
            H.setLevel(2, true);
            out.tooFull = use(ration());
            out.tooFullSays = last();
            out.tooFullKept = inv.items.some(it => it.effect === 'food');
            inv.items = inv.items.filter(it => it.effect !== 'food');

            // --- Fish: a serving of raw fillets fills you up; sometimes it turns your stomach ---
            const fillets = (species = 'walleye', lb = 2) => {
                inv.items = inv.items.filter(it => it.id !== 'fillets');
                F.addFillets(inv, F.fishItem(F.BY_ID[species], {inches: 18, lb}));
                return inv.items.find(it => it.id === 'fillets');
            };
            const eat = (item, roll) => Game.Items.effects.eat(item, eid, roll);
            let fish = fillets();
            H.setLevel(60, true);
            hp.hp = 50;
            const rawHeal = fish.heal;
            eat(fish, 0.99);
            out.rawFill = 60 - H.level();
            out.rawHealed = hp.hp - 50 === rawHeal;
            fish = fillets();
            H.setLevel(60, true);
            hp.hp = 50;
            const lbBefore = fish.lb;
            eat(fish, 0);
            out.sick = {hp: hp.hp, level: H.level(), eaten: lbBefore - fish.lb, says: last()};

            // --- Campfires ---
            Game.Controller.initGame();
            findPlayer();
            mild();
            clearAround();
            Game.world.messages = [];
            const t0 = C.preciseMinutes();
            Game.state.area = 'dungeon';
            out.fireUnderground = Game.Campfire.useTinderbox(eid);
            Game.state.area = 'outdoors';
            out.fireNoWood = Game.Campfire.useTinderbox(eid);
            out.fireNoWoodSays = last();
            // A tree a few steps off gives the wood.
            const treeAt = {x: pos.x + (pos.x > 3 ? -3 : 3), y: pos.y};
            grid[treeAt.y][treeAt.x] = Game.Tile.tree();
            W.force = 0.6;
            out.fireRain = Game.Campfire.useTinderbox(eid);
            out.fireRainSays = last();
            mild();
            out.noTimeYet = C.preciseMinutes() - t0;
            // Picking the square: it starts on the first open one (straight up),
            // moves around the player (over them to the far side), and won't
            // build on water or under a tree.
            grid[pos.y][pos.x - 1] = Game.Tile.water();
            out.built = Game.Campfire.useTinderbox(eid);
            const placing = Game.Screens.find('firePlace');
            out.placeStart = placing && {dx: placing.spot.x - pos.x, dy: placing.spot.y - pos.y};
            press(placing, 'ArrowDown');
            out.placeOver = {dx: placing.spot.x - pos.x, dy: placing.spot.y - pos.y};
            press(placing, 'ArrowDown');
            out.placeEdge = {dx: placing.spot.x - pos.x, dy: placing.spot.y - pos.y};
            press(placing, 'ArrowLeft');
            press(placing, 'ArrowUp');
            out.onWater = {dx: placing.spot.x - pos.x, dy: placing.spot.y - pos.y};
            press(placing, 'Enter');
            out.waterRefused = /water/.test(last()) && !!Game.Screens.find('firePlace') && !Game.Screens.find('campfireWork');
            const again = Game.Screens.find('firePlace');
            press(again, 'ArrowRight');
            press(again, 'ArrowRight');
            press(again, 'Enter');
            out.buildScreen = Game.Screens.name() === 'campfireWork' && Game.Campfire.fires().length === 0;
            finishWork();
            out.buildScreenClosed = Game.Screens.name() !== 'campfireWork';
            out.builtSays = last();
            out.buildMinutes = C.preciseMinutes() - t0;
            const fires = Game.Campfire.fires();
            out.fireCount = fires.length;
            const fire = fires[0];
            out.fireBeside = !!fire && fire.x === pos.x + 1 && fire.y === pos.y;   // where it was put
            out.minutesLeft = fire && Math.round(Game.Campfire.minutesLeft(fire));
            out.beside = !!Game.Campfire.besidePlayer(eid);
            // It keeps the cold off: right beside it, 30°F in a 15 mph wind feels comfortable.
            W.overrides.temp = 30; W.overrides.wind = 15;
            out.fireWarmth = Game.Campfire.warmthAt(pos.x, pos.y);
            out.warmTarget = Game.BodyHeat.targetFor(Game.BodyHeat.feelsLike());
            mild();
            // Feeding it: not while it's burning well (over 3 hours left).
            fire.fire.until = C.preciseMinutes() + 200;
            out.feedFull = Game.Campfire.useTinderbox(eid);
            fire.fire.until = C.preciseMinutes() + 30;
            out.fed = Game.Campfire.useTinderbox(eid);
            finishWork();
            out.fedLeft = Math.round(Game.Campfire.minutesLeft(fire));
            // Nobody walks into it.
            const before = pos.x + ',' + pos.y;
            Game.Controller.handleMove(fire.x - pos.x, fire.y - pos.y);
            out.blocked = pos.x + ',' + pos.y === before && /hot/.test(texts().join(' '));

            // --- Cooking: raw fillets next to the fire cook, the whole stack ---
            // Partway (2 seconds: 4 of 13 minutes), and stopped: still raw.
            fish = fillets('walleye', 2);
            Game.Items.useInventoryItem(inv.items.indexOf(fish));
            const job = Game.Screens.find('campfireWork');
            job.update(2);
            const partway = Game.Campfire.describe(job.work);
            out.partway = {title: partway.title, done: partway.done, minutes: partway.minutes, raw: fish.raw, kept: inv.items.includes(fish)};
            job.input('Escape', {preventDefault() {}});
            out.stopped = {raw: fish.raw, kept: inv.items.includes(fish), closed: !Game.Screens.find('campfireWork'), says: last()};
            const cookedHp = fish.cookedHp;
            const lb = fish.lb;
            const c0 = C.preciseMinutes();
            const index = inv.items.indexOf(fish);
            out.cookUsed = Game.Items.useInventoryItem(index);
            finishWork();
            out.cooked = {raw: fish.raw, hp: fish.hp, cookedHp, kept: inv.items.includes(fish), name: fish.name,
                minutes: Math.round(C.preciseMinutes() - c0), expectMinutes: Game.Campfire.cookMinutes(lb), lb: fish.lb === lb};
            // A second raw stack of the same kind joins the cooked one.
            F.addFillets(inv, F.fishItem(F.BY_ID.walleye, {inches: 15, lb: 1}));
            const second = inv.items.find(it => it.id === 'fillets' && it.raw);
            const addLb = second.lb;
            Game.Items.useInventoryItem(inv.items.indexOf(second));
            finishWork();
            out.merged = {rawGone: !inv.items.includes(second), stacks: inv.items.filter(it => it.id === 'fillets').length,
                lb: Math.abs(fish.lb - (lb + addLb)) < 1e-9};
            // Cooked fish heals what cooked fish does, and never upsets you.
            H.setLevel(60, true);
            hp.hp = 50;
            const cookedServing = fish.heal;
            eat(fish, 0);
            out.cookedAte = {healed: hp.hp - 50, expected: cookedServing, filled: H.level() < 60, says: last()};

            // --- Burning down: out at the end; in rain or snow, faster ---
            fire.fire.until = C.preciseMinutes() + 30;
            fire.fire.at = C.preciseMinutes();
            W.force = 0.6;
            for (let i = 0; i < 5; i++) { C.advance(1); Game.Campfire.update(); }
            out.rainBurned = Math.round(Game.Campfire.minutesLeft(fire));
            mild();
            C.advance(20);
            Game.Campfire.update();
            out.burnedOut = Game.Campfire.fires().length === 0 && /burns out/.test(last());

            // --- Nils: a sandwich, with the tinderbox reserved for the dragon ---
            Game.Controller.initGame();
            findPlayer();
            Game.state.playerGold = 100;
            out.sellsTinderbox = Game.Angler.stock().some(s => s.id === 'tinderbox');
            out.boughtTinderbox = Game.Angler.buy('tinderbox').ok && inv.items.some(it => it.effect === 'fire');
            if (Game.Screens.find('notice')) Game.Screens.close('notice');
            out.boughtSandwich = Game.Angler.buy('sandwich').ok;
            const sandwich = inv.items.find(it => it.id === 'sandwich');
            H.setLevel(50, true);
            out.sandwichAte = !!sandwich && Game.Items.useInventoryItem(inv.items.indexOf(sandwich)) && H.level() === 20;

            W.releaseOverrides(); W.force = null;
            Game.Controller.initGame();
            return out;
        })();
    `);

    const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
    const show = JSON.stringify(result);

    assert(result.fresh, 'a new run should start a little hungry (15), fed');

    assert(JSON.stringify(result.coldFactors) === JSON.stringify([1, 1.15, 1.3, 1.5, 1.5, 1]),
        `being cold should make you hungry faster: 1.15x chilly, 1.3x cold, 1.5x freezing, not when hot: ${show}`);

    assert(near(result.overworldStep, 1.25 / 12 * 1.3) && near(result.overworldWait, 1.25 / 12) && near(result.overworldFight, 1.25 / 12 * 1.6),
        `an overworld step, wait and fight should cost 0.27 / 0.21 / 0.33: ${show}`);
    assert(near(result.dungeonStep, 1.25 / 12 * 1.3 / 5), `a dungeon step should cost a fifth of an overworld step: ${show}`);

    assert(result.sunsetLevel >= 28 && result.sunsetLevel <= 36 && result.sunsetStage === 'fed' && !result.saidPeckish,
        `a mild first day exploring should end still fed at sunset: ${show}`);
    assert(result.dawnStage === 'fed' && result.dawnLevel - result.sunsetLevel > 4.5 && result.dawnLevel - result.sunsetLevel < 7,
        `after the first night (about 11 hours, 0.5 an hour asleep) you should wake up nearly peckish: ${show}`);

    assert(JSON.stringify(result.strength) === JSON.stringify([14, 14, 13, 12, 11]), `hunger should cost strength by stage: ${show}`);
    assert(near(result.soakedStep, result.overworldStep * 1.5), 'soaked walking should build hunger 50% faster');
    assert(JSON.stringify(result.tiring) === JSON.stringify([1, 1.1, 1.25, 1.5, 1.75]), `each hunger stage should tire the player faster: ${show}`);
    assert(JSON.stringify(result.healShare) === JSON.stringify([1, 0.5, 0]), `sleep should heal half when hungry, none when ravenous: ${show}`);
    assert(result.otherStrength === 0, 'only the player gets hungry');
    assert(result.halfHeal === 10 && result.noHeal === 0 && result.fullHeal === 20 && result.bedShare === 0.5,
        `going to bed hungry should halve a night's healing: ${show}`);

    assert(result.starvedHourHp === 47 && result.starvingTag === 'STARVING', `starving should cost 3 HP an hour: ${show}`);
    assert(result.starvedFloor === 0 && result.starvedDeaths === 1 && result.deathCause === 'Starvation',
        `starving should drain the last HP and kill, once: ${show}`);

    assert(result.ateRation && result.afterRation === 25 && result.rationHp === 55 && result.rationGone,
        `a trail ration should take 35 off and heal 5: ${show}`);
    assert(!result.tooFull && /too full/.test(result.tooFullSays) && result.tooFullKept, `you can't eat when full: ${show}`);

    assert(near(result.rawFill, 0.25 * 120) && result.rawHealed, `a raw serving (4 oz) should take 30 off and heal: ${show}`);
    assert(result.sick.hp === 47 && result.sick.level === 60 && near(result.sick.eaten, 0.25) && /stomach/.test(result.sick.says),
        `a bad raw serving should cost 3 HP and do no good: ${show}`);

    assert(!result.fireUnderground, 'no fires underground');
    assert(!result.fireNoWood && /firewood/.test(result.fireNoWoodSays), `a fire needs trees nearby: ${show}`);
    assert(!result.fireRain && /soaked/.test(result.fireRainSays) && result.noTimeYet === 0, `no fire in the rain, and no time lost trying: ${show}`);
    assert(result.built && /fire going/.test(result.builtSays) && near(result.buildMinutes, 15) && result.fireCount === 1 && result.fireBeside,
        `a fire should go on the ground beside you in 15 minutes: ${show}`);
    assert(JSON.stringify(result.placeStart) === '{"dx":0,"dy":-1}' && JSON.stringify(result.placeOver) === '{"dx":0,"dy":1}'
        && JSON.stringify(result.placeEdge) === '{"dx":0,"dy":1}' && JSON.stringify(result.onWater) === '{"dx":-1,"dy":0}',
        `picking the square should start straight up, step over the player and stay beside them: ${show}`);
    assert(result.waterRefused, `a fire shouldn't go on the water, and you get to pick again: ${show}`);
    assert(result.buildScreen && result.buildScreenClosed, `building should play out on its own screen, the fire lit at the end: ${show}`);
    assert(result.minutesLeft === 120 && result.beside, `a new fire burns 2 hours: ${show}`);
    assert(result.fireWarmth === 35 && result.warmTarget === 0, `a fire should keep the cold off: ${show}`);
    assert(!result.feedFull && result.fed && result.fedLeft === 145, `feeding a low fire should add 2 hours (less the 5 minutes it takes): ${show}`);
    assert(result.blocked, `walking into the fire shouldn't work: ${show}`);

    assert(result.partway.title === 'Cooking the walleye' && result.partway.done === 4 && result.partway.minutes === 13
        && result.partway.raw && result.partway.kept, `cooking should take its time, 2 minutes a second: ${show}`);
    assert(result.stopped.raw && result.stopped.kept && result.stopped.closed && /still raw/.test(result.stopped.says),
        `stopping partway should leave the fish raw: ${show}`);
    const c = result.cooked;
    assert(result.cookUsed && c.raw === false && near(c.hp, c.cookedHp) && c.kept && /^Cooked walleye/.test(c.name) && c.lb,
        `raw fillets used next to a fire should cook, the whole stack: ${show}`);
    assert(c.minutes === c.expectMinutes && c.minutes === 13, `cooking 0.8 lb should take 13 minutes: ${show}`);
    assert(result.merged.rawGone && result.merged.stacks === 1 && result.merged.lb, `cooking more of a kind should join the cooked stack: ${show}`);
    assert(result.cookedAte.healed === result.cookedAte.expected && result.cookedAte.healed > 0 && result.cookedAte.filled
        && /cooked walleye/.test(result.cookedAte.says), `cooked fish should heal and fill, never upset you: ${show}`);

    assert(result.rainBurned === 15, `in the rain a fire should burn 3x as fast: ${show}`);
    assert(result.burnedOut, `a fire should burn out and say so: ${show}`);

    assert(!result.sellsTinderbox && !result.boughtTinderbox, 'the tinderbox is a dragon reward');
    assert(result.boughtSandwich && result.sandwichAte, `Nils's sandwich should take 30 off: ${show}`);
}

function testDragonRewards() {
    const rewards = run(`(() => {
        Game.Controller.initGame();
        const results = [];
        for (let i = 0; i < 6; i++) {
            Game.Places.showOverworld({x: i, y: 0});
            Game.ECS.getComponent(Game.world.playerEid, 'progress').level = 1;
            Game.Dungeons.enter();
            const dragon = Game.ECS.getEntitiesWith(['breath'])[0];
            const pos = Game.ECS.getComponent(dragon, 'position');
            Game.Combat.kill(dragon, Game.world.playerEid);
            const items = Game.ECS.getEntitiesAt(pos.x, pos.y).map(e => Game.ECS.getComponent(e, 'item'));
            results.push(items.filter(it => it?.kind === 'gear').map(it => it.name));
            Game.Dungeons.exit();
            if (i === 0) {
                if (Game.world.messages.some(m => /tinderbox/i.test(m.text))) throw Error('First victory revealed the tinderbox');
                for (const trained of [false, true]) {
                    Game.state.trainedByMara = trained;
                    Game.state.heardTinderboxHint = false;
                    const talk = () => Game.Events.emit('npc.talked', {npc:'mara'});
                    talk();
                    if (!/tinderbox/i.test(Game.Screens.top().say)) throw Error('Mara missed the tinderbox hint');
                    Game.Screens.close();
                    talk();
                    if (/tinderbox/i.test(Game.Screens.top().say)) throw Error('Mara repeated the tinderbox hint');
                    Game.Screens.close();
                }
            }
        }
        return results;
    })()`);
    assert(JSON.stringify(rewards) === JSON.stringify([['Fishing Pole'], ['Tinderbox'],
        ['Tackle Box'], [], [], []]), 'dragon rewards follow defeat order: ' + JSON.stringify(rewards));
}

function testOpeningDungeonGold() {
    const totals = run(`(() => {
        const spawn = Game.Monsters.spawnAvoiding;
        const roll = Game.Util.randInt;
        const random = Math.random;
        const totals = [];
        try {
            for (const guarded of [true, false]) {
                Game.Controller.initGame();
                Game.Monsters.spawnAvoiding = (x, y) => {
                    if (guarded) Game.Monsters.createFromData(Game.Monsters.dataFor('rat'), x + 1, y);
                };
                Game.Util.randInt = (min, max) => min;
                Game.Dungeons.enter();
                Game.Dungeons.exit();
                Game.Dungeons.enter();
                // Fail every ordinary loot roll. Collect only what the inhabitants carried.
                Math.random = () => 0.9999;
                const hero = Game.world.playerEid;
                for (const eid of Game.ECS.getEntitiesWith(['ai'])) {
                    const pos = Game.ECS.getComponent(eid, 'position');
                    Game.Combat.kill(eid, hero);
                    Game.Items.pickupAt(pos.x, pos.y);
                }
                totals.push(Game.Angler.buy('bedroll').ok);
                Math.random = random;
                Game.Util.randInt = roll;
            }
        } finally {
            Math.random = random;
            Game.Util.randInt = roll;
            Game.Monsters.spawnAvoiding = spawn;
            Game.Controller.initGame();
        }
        return totals;
    })()`);
    assert(totals.every(Boolean), 'clearing the opening dungeon must pay for the sleeping bag even on the lowest rolls');
}

module.exports = {testHunger, testDragonRewards, testOpeningDungeonGold};
