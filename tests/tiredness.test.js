// Tiredness (Game.Tiredness): how it builds with game time, the weather,
// the stages and what they do, and resting it off.
const {run, assert} = require('./harness');

function testTiredness() {
    const result = run(`
        (function() {
            const T = Game.Tiredness, C = Game.Clock, W = Game.Weather;
            const out = {};
            const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
            const mild = () => { W.releaseOverrides(); W.force = 0; Object.assign(W.overrides, {temp: 65, wind: 5}); };
            const texts = () => Game.world.messages.map(m => m.text);

            Game.Controller.initGame();
            out.fresh = T.level() === 0 && Game.state.tiredness.stage === 0;
            // The player, where they are, and the 8 tiles around them: taken
            // again after each new game.
            let eid, pos, grid, ring;
            const findPlayer = () => {
                eid = Game.world.playerEid;
                pos = Game.ECS.getComponent(eid, 'position');
                grid = Game.world.grid;
                ring = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
                    .filter(([dx, dy]) => Game.Util.inBounds(pos.x + dx, pos.y + dy));
            };
            findPlayer();
            const setRing = (make) => ring.forEach(([dx, dy]) => { grid[pos.y + dy][pos.x + dx] = make(); });
            setRing(Game.Tile.grass);

            // --- The weather ---
            mild();
            out.mild = T.weatherFactor();
            W.overrides.temp = 30; W.overrides.wind = 15;
            out.cold = T.weatherFactor();
            W.overrides.temp = 95; W.overrides.wind = 5;
            out.hot = T.weatherFactor();
            W.overrides.temp = -40; W.overrides.wind = 40;
            out.capped = T.weatherFactor();
            mild(); W.force = 0.6;
            out.rainOpen = T.weatherFactor();
            grid[pos.y + ring[0][1]][pos.x + ring[0][0]] = Game.Tile.tree();
            out.rainTree = T.weatherFactor();
            setRing(Game.Tile.grass);
            W.overrides.temp = 10;
            Game.state.area = 'dungeon';
            out.dungeonWeather = T.weatherFactor();
            Game.state.area = 'outdoors';
            mild();

            // --- What a step costs: it follows the clock wherever you are ---
            const stepCost = (activity = 'walk') => {
                T.update('rest');
                const before = T.level();
                C.advance();
                T.update(activity);
                return T.level() - before;
            };
            T.setLevel(0, true);
            C._stepCarry = 0;
            out.overworldStep = stepCost();
            out.overworldWait = stepCost('rest');
            out.overworldFight = stepCost('fight');
            Game.state.area = 'dungeon';
            out.dungeonStep = stepCost();
            Game.state.area = 'outdoors';
            const savedPath = Game.world.chunkPath;
            Game.world.chunkPath = [{key: 'smoke', treeX: 0, treeY: 0}];
            out.forestStep = stepCost();
            Game.world.chunkPath = savedPath;
            C._stepCarry = 0;

            // --- Example day: Sept 6, mild, exploring (6 steps an hour, the rest idle) until sunset ---
            Game.Controller.initGame();
            findPlayer();
            mild();
            Game.world.messages = [];
            T.update('rest');
            let hours = 0;
            while (!C.isNight() && hours < 20) {
                for (let i = 0; i < 6; i++) { C.advance(C.minutesPerTurn() * T.stepFactor('walk')); T.update('walk'); }
                C.advance(30); T.update('rest');
                hours++;
            }
            out.sunsetLevel = T.level();
            out.sunsetStage = T.stage().key;
            out.saidSleepy = texts().includes("You're getting sleepy...");
            out.tag = T.tag();

            // --- Dungeon dive from Sleepy (40): steps to each stage ---
            Game.state.area = 'dungeon';
            T.setLevel(40, true);
            T.update('rest');
            const stepsTo = {};
            for (let steps = 1; steps < 2000 && T.level() < 100; steps++) {
                C.advance(C.minutesPerTurn() * T.stepFactor('walk')); T.update('walk');
                const key = T.stage().key;
                if (!stepsTo[key]) stepsTo[key] = steps;
                if (T.level() >= 100 && !stepsTo.collapse) stepsTo.collapse = steps;
            }
            out.stepsTo = stepsTo;
            Game.state.area = 'outdoors';

            // --- Vision: tired cuts sight at night and underground, not in daylight ---
            Game.state.timeMinutes = 12 * 60;
            T.setLevel(70, true);
            out.visionDayTired = T.visionPenalty(eid);
            Game.state.timeMinutes = 23 * 60;
            out.visionNightTired = T.visionPenalty(eid);
            T.setLevel(90, true);
            out.visionNightExhausted = Game.Effects.visionRadius(eid);
            Game.state.timeMinutes = 12 * 60;
            Game.state.area = 'dungeon';
            out.visionDungeonExhausted = T.visionPenalty(eid);
            Game.state.area = 'outdoors';
            out.visionOthers = T.visionPenalty(eid + 999);

            // --- Slowing down: a tired player's steps take longer, resting doesn't ---
            out.stepFactors = [0, 50, 70, 90].map(level => (T.setLevel(level, true), [T.stepFactor('walk'), T.stepFactor('fight'), T.stepFactor('rest')]));
            // A real step outdoors, exhausted (no nodding off): 5 minutes x 1.5.
            setRing(Game.Tile.grass);
            T.setLevel(90, true);
            Game.state.tiredness.graceUntil = C.preciseMinutes() + 1e6;
            C._stepCarry = 0;
            const t0 = C.preciseMinutes();
            const x0 = pos.x;
            Game.Controller.handleMove(pos.x > 1 ? -1 : 1, 0);
            out.exhaustedStepMoved = pos.x !== x0;
            out.exhaustedStepMinutes = C.preciseMinutes() - t0;
            Game.Controller.handleMove(pos.x > x0 ? -1 : 1, 0);

            // --- Nodding off ---
            out.nodOutdoors = T.nodChance(95, 5);
            out.nodDungeon = T.nodChance(95, 1);
            out.nodBelow = T.nodChance(85, 5);
            T.setLevel(95, true);
            Game.state.tiredness.graceUntil = null;
            out.nods = T.nodsOff(5, 0.01);
            out.nodGrace = T.nodsOff(5, 0);
            // In a turn, a nod drops the player's move.
            Game.state.tiredness.graceUntil = null;
            setRing(Game.Tile.grass);
            const savedRandom = Math.random;
            Math.random = () => 0;
            const startX = pos.x;
            Game.Controller.handleMove(pos.x > 1 ? -1 : 1, 0);
            Math.random = savedRandom;
            out.nodHeldStill = pos.x === startX;

            // --- Collapse: at 100 you sleep where you stand, unless a monster is in sight ---
            const vision = Game.ECS.getComponent(eid, 'vision');
            const foe = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), pos.x + ring[4][0], pos.y + ring[4][1]);
            vision.visible.add((pos.x + ring[4][0]) + ',' + (pos.y + ring[4][1]));
            T.setLevel(100, true);
            out.collapseWithFoe = T.afterTime('rest', eid);
            Game.ECS.destroyEntity(foe);
            out.collapsed = T.afterTime('rest', eid);
            const fell = Game.state.sleep;
            out.collapseKind = fell && fell.kind;
            out.collapseMinutes = fell && fell.to - fell.from;
            C.updateSleep(fell.startMs + C.SLEEP_SECONDS * 1000);
            T.restWhileSleeping(fell);
            out.afterCollapse = T.level();

            // --- Resting ---
            out.shortNight = T.rested(80, 'night', 228);
            out.fullNight = T.rested(100, 'night', 7 * 60);
            out.shelterHour = T.rested(50, 'shelter', 60);

            // --- Naps: by day, under a tree, only when sleepy ---
            Game.Controller.initGame();
            mild();
            const p2 = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const g2 = Game.world.grid;
            const ring2 = ring.filter(([dx, dy]) => Game.Util.inBounds(p2.x + dx, p2.y + dy));
            ring2.forEach(([dx, dy]) => { g2[p2.y + dy][p2.x + dx] = Game.Tile.grass(); });
            Game.ECS.getComponent(Game.world.playerEid, 'inventory').items.push({name: 'Bedroll', effect: 'sleep'});
            Game.state.timeMinutes = 12 * 60;
            Game.world.messages = [];
            out.napRested = Game.Camp.useBedroll(Game.world.playerEid);
            out.napRestedSays = texts().pop();
            T.setLevel(50, true);
            out.napNoTree = Game.Camp.useBedroll(Game.world.playerEid);
            out.napNoTreeSays = texts().pop();
            g2[p2.y + ring2[0][1]][p2.x + ring2[0][0]] = Game.Tile.tree();
            out.napHint = Game.Camp.campHint(Game.world.playerEid);
            out.napped = Game.Camp.useBedroll(Game.world.playerEid);
            const nap = Game.state.sleep;
            out.napKind = nap && nap.kind;
            out.napMinutes = nap && nap.to - nap.from;
            const woke = C.updateSleep(nap.startMs + C.SLEEP_SECONDS * 1000);
            T.restWhileSleeping(nap);
            Game.Camp.wakeUp(woke, Game.world.playerEid, nap);
            out.afterNap = T.level();
            out.napWakeSays = texts().pop();

            W.releaseOverrides(); W.force = null;
            Game.Controller.initGame();
            return out;
        })();
    `);

    const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
    const show = JSON.stringify(result);

    assert(result.fresh, 'a new run should start rested');

    assert(near(result.mild, 1), `mild weather should not add tiredness (got ${result.mild})`);
    assert(near(result.cold, 1.45), `30°F with a 15 mph wind should tire 1.45x (got ${result.cold})`);
    assert(near(result.hot, 1.45), `95°F should tire 1.45x (got ${result.hot})`);
    assert(near(result.capped, 2.5), `the weather should tire at most 2.5x (got ${result.capped})`);
    assert(near(result.rainOpen, 1.25) && near(result.rainTree, 1), `rain should add 0.25 unless next to a tree: ${show}`);
    assert(near(result.dungeonWeather, 1), 'the weather should not reach underground');

    assert(near(result.overworldStep, 0.325), `an overworld step should cost 0.325 (got ${result.overworldStep})`);
    assert(near(result.overworldWait, 0.25) && near(result.overworldFight, 0.5), `waiting and fighting turns: ${show}`);
    assert(near(result.dungeonStep, 0.065), `a dungeon step (a minute) should cost a fifth of an overworld step (got ${result.dungeonStep})`);
    assert(near(result.forestStep, 0.026), `a level-1 forest step (0.4 min, with the thicker forest) should cost 0.026 (got ${result.forestStep})`);

    assert(result.sunsetLevel >= 38 && result.sunsetLevel <= 46 && result.sunsetStage === 'sleepy' && result.saidSleepy,
        `a mild first day exploring should end just sleepy at sunset: ${show}`);
    assert(result.tag === 'SLEEPY', 'the HUD should show SLEEPY');

    const s = result.stepsTo;
    // Slower steps tire more: 25 / (0.065 x 1.1), then 20 / (0.065 x 1.25), then 15 / (0.065 x 1.5).
    assert(Math.abs(s.tired - 350) <= 2 && Math.abs(s.exhausted - 596) <= 2 && Math.abs(s.collapse - 750) <= 2,
        `a dive from 40 should take ~350/596/750 dungeon steps to tired/exhausted/collapse: ${JSON.stringify(s)}`);

    assert(result.visionDayTired === 0 && result.visionNightTired === 1, `tired should cost a tile of sight at night only: ${show}`);
    assert(result.visionNightExhausted === 6 && result.visionDungeonExhausted === 2, `exhausted should cost 2 at night and underground: ${show}`);
    assert(result.visionOthers === 0, 'only the player gets tired');

    assert(JSON.stringify(result.stepFactors) === JSON.stringify([[1, 1, 1], [1.1, 1.1, 1], [1.25, 1.25, 1], [1.5, 1.5, 1]]),
        `steps should slow by stage, resting shouldn't: ${JSON.stringify(result.stepFactors)}`);
    assert(result.exhaustedStepMoved && near(result.exhaustedStepMinutes, 7.5), `an exhausted step outdoors should take 7.5 minutes: ${show}`);

    assert(near(result.nodOutdoors, 0.04) && near(result.nodDungeon, 0.008) && result.nodBelow === 0,
        `nodding off should go by game minutes: ${show}`);
    assert(result.nods && !result.nodGrace, 'after nodding off there should be a grace period');
    assert(result.nodHeldStill, 'nodding off should lose the move');

    assert(!result.collapseWithFoe, 'a monster in sight should keep the player from collapsing');
    assert(result.collapsed && result.collapseKind === 'collapse' && result.collapseMinutes === 240,
        `at 100 the player should collapse for 4 hours: ${show}`);
    assert(near(result.afterCollapse, 68), `collapsing should leave the player at 68 (got ${result.afterCollapse})`);

    assert(near(result.shortNight, 23), `camping at 80 for 3.8 hours should leave 23 (got ${result.shortNight})`);
    assert(result.fullNight === 0 && near(result.shelterHour, 42), `resting: ${show}`);

    assert(!result.napRested && /not sleepy/.test(result.napRestedSays), `no nap when rested: ${show}`);
    assert(!result.napNoTree && /TREE/.test(result.napNoTreeSays), `a nap needs a tree: ${show}`);
    assert(result.napHint === 'Good spot for a nap!', `the badge should offer a nap: ${show}`);
    assert(result.napped && result.napKind === 'nap' && result.napMinutes === 90, `napping by a tree when sleepy: ${show}`);
    assert(near(result.afterNap, 35) && /nap/.test(result.napWakeSays), `a nap should take off 15: ${show}`);
}

module.exports = {testTiredness};
