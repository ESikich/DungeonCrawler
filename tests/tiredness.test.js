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

            // --- Cold, heat and wet (Game.BodyHeat) ---
            mild();
            const B = Game.BodyHeat;
            const tiringAt = (level, wet = 0) => (B.setLevel(level, true), B.setWet(wet, true), T.weatherFactor());
            out.comfortable = tiringAt(0);
            out.cold = tiringAt(-60);
            out.hot = tiringAt(60);
            out.soaked = tiringAt(0, 80);
            out.worst = tiringAt(-100, 100);
            tiringAt(0);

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
            out.exhaustedGlide = Game.Walk.stepMs(eid) / Game.Walk.STEP_MS;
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

    assert(near(result.comfortable, 1), `being comfortable should not add tiredness: ${show}`);
    assert(near(result.cold, 1.3) && near(result.hot, 1.35), `being cold should tire 1.3x, hot 1.35x: ${show}`);
    assert(near(result.soaked, 1.2), `being soaked should tire 1.2x: ${show}`);
    assert(near(result.worst, 2.2), `hypothermic and soaked should tire 2.2x: ${show}`);

    assert(near(result.overworldStep, 0.325), `an overworld step should cost 0.325 (got ${result.overworldStep})`);
    assert(near(result.overworldWait, 0.25) && near(result.overworldFight, 0.5), `waiting and fighting turns: ${show}`);
    assert(near(result.dungeonStep, 0.065), `a dungeon step (a minute) should cost a fifth of an overworld step (got ${result.dungeonStep})`);
    assert(near(result.forestStep, 0.013), `a level-1 forest step (0.2 min) should cost 0.013 (got ${result.forestStep})`);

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
    assert(near(result.exhaustedGlide, 1.5) && result.exhaustedStepMoved && near(result.exhaustedStepMinutes, 7.5), `an exhausted step outdoors should take 7.5 minutes: ${show}`);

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

// Beside a chair, the table or the couch in the cottage, Enter sits a
// quarter of an hour, awake: the clock moves on and tiredness builds as rest.
function testSitAndWait() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const eid = Game.world.playerEid;
        const pos = Game.ECS.getComponent(eid,'position');
        const door = cottageDoor();
        Game.Cottage.enter(door.x,door.y);
        const home = Game.Places.live();
        const out = {seats: {}};
        const key = k => Game.Screens.input(k, {key: k, preventDefault() {}});
        for (const kind of ['chair','table','couch']) {
            const piece = home.layout.furniture.find(([name]) => name === kind);
            if (!piece) continue;
            const left = Math.floor(piece[1]), top = Math.round(piece[2]);
            let found = false;
            for (const [dx,dy] of [[-1,0],[2,0],[1,0],[0,-1],[0,1],[1,-1],[1,1]]) {
                Object.assign(pos,{x:left+dx,y:top+dy});
                if (home.grid[pos.y]?.[pos.x]?.walkable && Game.Cottage.besideSeat(eid) && !Game.Cottage.besideBed(eid)) { found = true; break; }
            }
            out.seats[kind] = found;
        }
        // The threshold faces the reserved landing. The landing itself can
        // have a chair alongside it in a generated layout.
        Object.assign(pos,{x:home.entryX,y:home.grid.length-1});
        out.byDoor = Game.Cottage.besideSeat(eid);
        // Sit by the first seat found and wait it out.
        const kind = Object.keys(out.seats).find(k => out.seats[k]);
        const piece = home.layout.furniture.find(([name]) => name === kind);
        const left = Math.floor(piece[1]), top = Math.round(piece[2]);
        for (const [dx,dy] of [[-1,0],[2,0],[1,0],[0,-1],[0,1],[1,-1],[1,1]]) {
            Object.assign(pos,{x:left+dx,y:top+dy});
            if (home.grid[pos.y]?.[pos.x]?.walkable && Game.Cottage.besideSeat(eid) && !Game.Cottage.besideBed(eid)) break;
        }
        Game.state.timeMinutes = 10 * 60;
        Game.Tiredness.setLevel(20, true);
        Game.Tiredness.update('rest');
        const before = Game.Clock.totalMinutes();
        key('Enter');
        out.opened = Game.Screens.name();
        const screen = Game.Screens.top();
        Game.Screens.update(0.1, screen.startMs + 600);
        out.midway = Game.Clock.totalMinutes() - before;
        Game.Screens.update(0.1, screen.startMs + 5000);
        out.after = Game.Screens.name();
        out.waited = Game.Clock.totalMinutes() - before;
        out.tiredness = Game.Tiredness.level();
        out.said = Game.world.messages.map(m => m.text || m).join(' | ');
        return out;
    })()`);
    const show = JSON.stringify(result);
    assert(Object.keys(result.seats).length > 0 && Object.values(result.seats).every(Boolean), `each seat should offer a wait beside it: ${show}`);
    assert(!result.byDoor, `the doorway isn't beside a seat: ${show}`);
    assert(result.opened === 'wait' && result.midway > 0 && result.midway < 15, `Enter should start the wait, the clock running: ${show}`);
    assert(result.after === 'game' && result.waited === 15, `the wait should take exactly 15 minutes: ${show}`);
    assert(Math.abs(result.tiredness - 20.75) < 0.2, `15 minutes awake should add 0.75 tiredness: ${show}`);
    assert(/quarter of an hour/.test(result.said), `it should say the time passed: ${show}`);

    const hearth = run(`(() => {
        Game.Controller.initGame();
        const door = cottageDoor(), eid = Game.world.playerEid;
        // This layout places a seat beside the left hearth tile.
        Game.Places.add(Game.Cottage.key, {layout:generateCottage(1,{requireFireplace:true})});
        Game.Cottage.enter(door.x,door.y);
        Game.Cottage.climate().lit = false;
        const [,x,y] = Game.Places.live().hearth;
        Object.assign(Game.ECS.getComponent(eid,'position'), {x:Math.floor(x),y:Math.round(y)+1});
        const s = Game.Screens, key = k => s.input(k,{key:k,preventDefault() {}});
        key('Enter');
        const withoutBox = s.is('wait');
        s.close();
        Game.ECS.getComponent(eid,'inventory').items.push(Game.Items.dataFor('tinderbox'));
        key('f'); // Handheld A on the game screen.
        const offered = s.is('hearthActions');
        key('Escape');
        const cancelled = s.is('game') && !Game.Cottage.climate().lit;
        key('Enter'); key('Enter');
        const rested = s.is('wait');
        s.close();
        key('f'); key('ArrowDown'); key('Enter');
        const lit = s.is('game') && Game.Cottage.climate().lit;
        key('Enter');
        const alreadyLit = s.is('wait');
        s.close();
        return {withoutBox, offered, cancelled, rested, lit, alreadyLit};
    })()`);
    assert(Object.values(hearth).every(Boolean), 'seat and hearth actions: ' + JSON.stringify(hearth));
}

// Collapsed where you stood, the monsters keep moving: one that reaches you
// starts a battle with its blow, and you sleep through your turns until the
// collapse runs out. With none about, you sleep it off. Collapsing mid-battle
// is the same.
function testCollapsedHeroIsFound() {
    const result = run(`
        (function() {
            const out = {};
            Game.Controller.initGame();
            Game.ECS.getComponent(Game.world.playerEid, 'progress').level = 3;
            Game.Dungeons.enter();
            const eid = Game.world.playerEid;
            const pos = Game.ECS.getComponent(eid, 'position');
            const grid = Game.world.grid;
            // A floor tile a few steps' walk away.
            const seen = new Set([pos.x + ',' + pos.y]);
            let ring = [{x: pos.x, y: pos.y}], spot = null;
            for (let d = 1; d <= 4 && ring.length; d++) {
                const next = [];
                for (const p of ring) for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
                    const q = {x: p.x + dx, y: p.y + dy};
                    if (seen.has(q.x + ',' + q.y) || grid[q.y]?.[q.x]?.kind !== 'floor') continue;
                    seen.add(q.x + ',' + q.y);
                    next.push(q);
                }
                ring = next;
                if (d === 4 && ring.length) spot = ring[0];
            }
            out.spot = !!spot;
            const sleepThrough = () => {
                const fell = Game.state.sleep;
                let found = false;
                for (let i = 1; i <= 24 && Game.state.sleep && !found; i++) {
                    Game.Clock.updateSleep(fell.startMs + fell.durationMs * i / 24);
                    found = Game.Camp.stirWhileCollapsed(fell, eid);
                }
                return found;
            };

            // Alone: the collapse runs its course.
            Game.Places.clearEntities();
            Game.Camp.collapse(eid);
            out.aloneFound = sleepThrough();
            out.aloneAsleep = Game.Clock.isSleeping();
            out.aloneBattle = !!Game.Battle.current();

            // A goblin on your trail finds you.
            Game.Places.clearEntities();
            const foe = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), spot.x, spot.y);
            Object.assign(Game.ECS.getComponent(foe, 'ai'), {active: true, lastPlayerPos: {x: pos.x, y: pos.y}});
            Game.Tiredness.setLevel(100, true);
            Game.Camp.collapse(eid);
            const fell = Game.state.sleep;
            out.found = sleepThrough();
            out.foundAsleep = Game.Battle.asleep();
            const battle = Game.Battle.current();
            out.foundBattle = !!battle && battle.initiative === 'foes' && battle.foes.some(f => f.eid === foe);
            // Asleep, a chosen attack is a turn passed: the goblin's health is untouched.
            const foeHp = Game.ECS.getComponent(foe, 'health');
            Object.assign(foeHp, {hp: 999, maxHp: 999});
            const heroHp = Game.ECS.getComponent(eid, 'health');
            Object.assign(heroHp, {hp: 100000, maxHp: 100000});
            Game.Battle.opening();
            const beats = Game.Battle.act({type: 'fight', target: 0});
            out.passed = beats.spent && beats.some(b => /fast asleep/.test(b.text)) && foeHp.hp === 999;
            // ...until the collapse's time is up.
            let rounds = 0;
            while (Game.Battle.asleep() && rounds < 1000) { Game.Battle.act({type: 'fight', target: 0}); rounds++; }
            out.wokeInBattle = !Game.Clock.isSleeping() && !!Game.Battle.current() && !Game.Battle.current().over;
            out.wokeAtEnd = Game.Clock.totalMinutes() >= fell.to;
            out.awakeHits = Game.Battle.act({type: 'fight', target: 0}).some(b => b.actor === 'hero' && b.target === 0);
            Game.Battle.end();
            Game.Screens.reset('game');

            // Collapsing mid-battle: asleep at once, with the foes around.
            Game.Places.clearEntities();
            const rat = Game.Monsters.createFromData(Game.Monsters.dataFor('rat'), spot.x, spot.y);
            Game.Battle.begin(rat, 'player');
            Game.Tiredness.setLevel(100, true);
            out.collapsedInBattle = Game.Tiredness.afterTime('fight', eid) && Game.Battle.asleep();
            Game.Clock.wake();
            Game.Battle.end();
            Game.Screens.reset('game');
            Object.assign(heroHp, {hp: 100, maxHp: 100});

            return out;
        })()
    `);
    const show = JSON.stringify(result);
    assert(result.spot, 'the test needs a floor tile 4 steps away: ' + show);
    assert(!result.aloneFound && !result.aloneAsleep && !result.aloneBattle, 'with no monster about, a collapse should be slept off: ' + show);
    assert(result.found && result.foundAsleep && result.foundBattle, 'a monster that reaches a collapsed player should open a battle they sleep in: ' + show);
    assert(result.passed, 'asleep in a battle, the player\'s turn should pass: ' + show);
    assert(result.wokeInBattle && result.wokeAtEnd && result.awakeHits, 'the player should wake when the collapse runs out, and fight again: ' + show);
    assert(result.collapsedInBattle, 'at 100 the player should collapse mid-battle, foes or not: ' + show);
}

module.exports = {testTiredness, testSitAndWait, testCollapsedHeroIsFound};
