// Battles (Game.Battle and the battle screen): how they start, the four
// commands, winning, running, losing.
const {run, assert} = require('./harness');

// A fresh game with the player on open ground and a goblin on the square to
// their right (no other monster about), and helpers to drive the screen.
const ARENA = `
    Game.Controller.initGame();
    var S = Game.Screens, B = Game.Battle;
    var player = Game.world.playerEid;
    var ppos = Game.ECS.getComponent(player, 'position');
    var free = (x, y) => Game.Util.inBounds(x, y) && Game.world.grid[y][x].walkable && !Game.ECS.getEntitiesAt(x, y).length;
    (function() {
        const grid = Game.world.grid;
        for (let y = 1; y < grid.length - 1; y++) {
            for (let x = 1; x < grid[y].length - 2; x++) {
                if (free(x, y) && free(x + 1, y) && free(x - 1, y)) { ppos.x = x; ppos.y = y; return; }
            }
        }
    })();
    var goblin = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), ppos.x + 1, ppos.y);
    var key = k => S.input(k, {key: k, code: k, preventDefault() {}});
    // Press Enter (and let the screen run) until the battle screen closes.
    var playOut = (limit = 400) => {
        for (let i = 0; i < limit && S.has('battle'); i++) {
            key('Enter');
            S.update(0.05, Date.now());
        }
    };
    var stats = Game.ECS.getComponent(player, 'stats');
    var hp = Game.ECS.getComponent(player, 'health');
`;

function testGodMode() {
    const result = run(`(() => {
        ${ARENA}
        B.begin(goblin, 'player');
        hp.hp = 1;
        Game.Hunger.setLevel(100, true);
        Game.Tiredness.setLevel(99, true);
        Game.BodyHeat.setLevel(-100, true);
        Game.BodyHeat.setWet(100, true);
        Game.Creative.setEnabled(true);
        try {
            Game.Controller.handleMove(1, 0);
            Game.Controller.handleWait();
            const safe = !B.current() && S.is('game') && !!Game.ECS.getComponent(goblin, 'health');
            const strike = Game.Combat.strike(goblin, player, {fixedDamage: 999, sureHit: true});
            const hit = Game.Thunderbolts.land(ppos.x, ppos.y);
            const healthy = hp.hp === Game.Effects.maxHp(player) && Game.Hunger.stage().key === 'fed'
                && !Game.Tiredness.level() && !Game.BodyHeat.level() && !Game.BodyHeat.wet();
            Game.Creative.setEnabled(false);
            Game.Controller.handleMove(1, 0);
            return safe && strike.warded && !hit && healthy && !!B.current() && S.is('battle');
        } finally {
            Game.Creative.setEnabled(false);
            Game.Controller.initGame();
        }
    })()`);
    assert(result, 'god mode should end combat, prevent attacks and hazards, heal the player, and toggle off');
}

function testBumpingStartsABattleAndWinningIt() {
    const result = run(`
        (function() {
            ${ARENA}
            const out = {};
            const turns = Game.state.turnCount;
            const xp = Game.ECS.getComponent(player, 'progress').xp;
            const killed = Game.stats.enemiesKilled;
            Game.Controller.handleMove(1, 0);
            out.screen = S.name();
            out.foes = B.current() && B.current().foes.map(f => f.eid);
            out.initiative = B.current() && B.current().initiative;
            out.stayed = ppos.x;
            out.turnsOnBump = Game.state.turnCount - turns;
            out.awake = Game.ECS.getComponent(goblin, 'ai').active;

            // A sure, deadly blow each round.
            stats.strength = 999; stats.accuracy = 999;
            playOut();
            out.after = S.list().join(',');
            out.gone = !Game.ECS.getComponent(goblin, 'position');
            out.xpGained = Game.ECS.getComponent(player, 'progress').xp > xp || Game.ECS.getComponent(player, 'progress').level > 1;
            out.killed = Game.stats.enemiesKilled - killed;
            out.turns = Game.state.turnCount - turns;
            out.battle = B.current();
            out.logClear = !Game.world.messages.some(m => /XP/.test(m.text));
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.screen === 'battle' && result.initiative === 'player', 'walking into a monster should open a battle the player starts: ' + show);
    assert(result.foes && result.foes.length === 1, 'the goblin should be the one foe: ' + show);
    assert(result.turnsOnBump === 0, 'the bump itself should take no turn (the rounds do): ' + show);
    assert(result.awake, 'a monster in a battle is awake: ' + show);
    assert(result.after === 'game' && result.battle === null, 'winning should close the battle and go back to the game: ' + show);
    assert(result.gone && result.killed === 1 && result.xpGained, 'the goblin should be killed, for XP: ' + show);
    assert(result.turns >= 1, 'each round should be a turn: ' + show);
    assert(result.logClear, "what the battle told shouldn't be left in the play area's log: " + show);
}

function testSteppingBesideAMonsterGivesPlayerInitiative() {
    const result = run(`(() => {
        ${ARENA}
        ppos.x--;
        Game.ECS.getComponent(goblin, 'ai').active = true;
        Game.Controller.handleMove(1, 0);
        return B.current()?.initiative === 'player' &&
            !S.top().queue.some(beat => beat.target === 'hero');
    })()`);
    assert(result, 'stepping beside an awake monster should give the player the opening action');
}

function testBattleHungerAndEffects() {
    const result = run(`
        (function() {
            ${ARENA}
            Game.Hunger.setLevel(59.999, true);
            Game.Effects.add(player, 'accuracy', 1, {amount: 2});
            B.begin(goblin, 'player');
            B.opening();
            const beats = B.act({type: 'guard'});
            return {
                hunger: Game.Hunger.tag(),
                lines: beats.map(b => b.text),
                messages: Game.world.messages.map(m => m.text)
            };
        })();
    `);
    assert(result.hunger === 'HUNGRY', 'battle time should still advance hunger');
    assert(!result.lines.concat(result.messages).some(text => text.includes("You're hungry!")),
        'crossing a hunger threshold in combat should stay quiet');
    assert(result.lines.includes('Your focus softens.'), 'an expiring combat effect should still be announced');
}

function testMonstersStartBattlesAndStrikeFirst() {
    const result = run(`
        (function() {
            ${ARENA}
            const out = {};
            Game.ECS.getComponent(goblin, 'ai').active = true;
            hp.hp = hp.maxHp = 9999;
            Game.Controller.handleWait();
            out.screen = S.name();
            out.initiative = B.current() && B.current().initiative;
            const opening = S.top().queue;
            out.kinds = opening.map(b => b.kind);
            out.first = opening[0] && opening[0].text;
            // Every beat says something, and carries everyone's health.
            out.complete = opening.every(b => typeof b.text === 'string' && b.text && b.hp && b.hp.foes.length === 1);

            const screen = S.top();
            let now = screen.start + 5000;
            S.update(0.1, now);
            const first = screen.beat;
            const remaining = screen.queue.length;
            for (let i = 0; i < remaining; i++) S.update(0.1, now += 10000);
            const last = screen.beat;
            S.update(0.1, now + 60000);
            out.paused = first !== last && screen.mode === 'story' && screen.beat === last;
            screen.beatAt = Date.now();
            key('Enter');
            out.revealed = screen.mode === 'story' && screen.beat.rushed;
            key('Enter');
            out.ready = screen.mode === 'command' && screen.battle.round === 0;

            // A second goblin beside the player, awake, joins (a third asleep doesn't).
            B.end(); S.close('battle');
            const two = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), ppos.x - 1, ppos.y);
            Game.ECS.getComponent(two, 'ai').active = true;
            Game.Controller.handleWait();
            out.joined = B.current() && B.current().foes.length;
            B.end(); S.close('battle');

            // Hushed (a scroll, or catching their breath after the player ran), they don't.
            Game.ECS.getComponent(goblin, 'ai').silenced = 3;
            Game.ECS.getComponent(two, 'ai').silenced = 3;
            Game.Controller.handleWait();
            out.hushed = S.name();
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.screen === 'battle' && result.initiative === 'foes', 'an awake monster beside the player should start a battle: ' + show);
    assert(/attacks!$/.test(result.first) && ['strike', 'miss'].indexOf(result.kinds[1]) !== -1,
        'a monster that starts a battle should strike first: ' + show);
    assert(result.complete, 'every beat should have its text and health: ' + show);
    assert(result.paused && result.revealed && result.ready, 'the last line before commands must wait for a fresh input: ' + show);
    assert(result.joined === 2, 'other awake monsters beside the player should join: ' + show);
    assert(result.hushed === 'game', 'hushed monsters should not start a battle: ' + show);
}

function testFourEnemiesReachPlayerTogether() {
    const result = run(`(() => {
        ${ARENA}
        Object.assign(ppos, {x: 12, y: 8});
        Object.assign(Game.ECS.getComponent(goblin, 'position'), {x: 13, y: 8});
        const attackers = [goblin];
        for (const [dx, dy] of [[-1,0], [0,1], [0,-1]]) {
            Game.world.grid[8 + dy][12 + dx] = Game.Tile.floor();
            attackers.push(Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), 12 + 2 * dx, 8 + 2 * dy));
        }
        for (const eid of attackers) {
            Object.assign(Game.ECS.getComponent(eid, 'ai'), {active: true, lastPlayerPos: {...ppos}});
        }
        hp.hp = hp.maxHp = 9999;
        Game.Controller.handleWait();
        const foes = B.current().foes;
        const blows = S.top().queue.filter(b => b.target === 'hero');
        return attackers.every(eid => foes.some(f => f.eid === eid)) &&
            new Set(blows.map(b => b.actor)).size === 4 && blows.every(b => b.hp.foes.length === 4);
    })()`);
    assert(result, 'all four attackers should act in the opening, including those still moving when the first makes contact');
}

function testDungeonMoves() {
    const result = run(`(() => {
        ${ARENA}
        Game.ECS.destroyEntity(goblin);
        hp.hp = hp.maxHp = 9999;
        const random = Math.random;
        try {
            Math.random = () => 0.25;
            function rounds(type, actions, pair = false) {
                const data = Game.Monsters.dataFor(type);
                const enemy = Game.Monsters.createFromData(data, ppos.x + 1, ppos.y);
                const mate = pair && Game.Monsters.createFromData(data, ppos.x - 1, ppos.y);
                const health = Game.ECS.getComponent(enemy, 'health');
                health.hp = health.maxHp = 1000;
                B.begin(enemy, 'player');
                const history = actions.map(type => B.act({type}));
                B.end(); S.close('battle');
                Game.ECS.destroyEntity(enemy);
                if (mate) Game.ECS.destroyEntity(mate);
                return history;
            }
            const blows = round => round.filter(b => b.actor === 0 && b.kind === 'strike');
            const damage = round => blows(round)[0]?.amount;
            const fight = ['fight', 'fight', 'fight'];
            const goblin = rounds('goblin', fight);
            const slime = rounds('slime', fight);
            const spider = rounds('spider', ['fight', 'guard', 'fight']);
            const orc = rounds('orc', fight);
            const skeleton = rounds('skeleton', fight);
            const troll = rounds('troll', fight);
            stats.strength = 1540; // Wound the berserker past half HP with one blow.
            const rage = rounds('berserker', ['guard', 'fight']);
            return {
                goblin: blows(goblin[1]).length === 2,
                slime: slime[1].some(b => b.text.includes('absorbs') && b.hp.foes[0] > blows(slime[1])[0].hp.foes[0]),
                spider: !blows(spider[0]).length && !blows(spider[1]).length && damage(spider[2]) > 0,
                orc: !blows(orc[1]).length && damage(orc[2]) === damage(orc[0]) * 2,
                skeleton: skeleton[0][0].amount === skeleton[1][0].amount &&
                    skeleton[1][0].amount === Math.floor(skeleton[2][0].amount / 2),
                troll: damage(troll[1]) > damage(troll[0]) && !blows(troll[2]).length,
                berserker: blows(rage[1])[0].text.includes('frenzy'),
                rat: damage(rounds('rat', ['guard'], true)[0]) > damage(rounds('rat', ['guard'])[0])
            };
        } finally {
            Math.random = random;
        }
    })()`);
    for (const [type, passed] of Object.entries(result)) assert(passed, type + ' should use its dungeon move');
}

function testStarterTalents() {
    const result = run(`(() => {
        ${ARENA}
        const combat = Game.Combat;
        const out = {};
        Game.state.trainedByMara = true;
        key('i');
        S.top().showPage('talents');
        key('ArrowRight');
        key('ArrowDown');
        key('Enter');
        out.prerequisite = S.top().talent.id === 'precision' && combat.talentPoints() === 1;
        key('ArrowUp');
        key('Enter');
        out.prompt = S.is('confirmTalent') && S.top().talent.id === 'cheapShot' && combat.talentPoints() === 1;
        S.input('Enter', {key:'Enter', repeat:true, preventDefault() {}});
        key('Escape');
        out.cancel = S.is('menu') && combat.talentPoints() === 1;
        key('Enter'); key('Enter');
        out.first = Game.state.talents.join() === 'cheapShot' && combat.talentPoints() === 0;
        out.locked = !combat.learnTalent('bash');
        key('Escape');
        combat.gainXP(combat.xpForNextLevel(1) + combat.xpForNextLevel(2));
        out.levels = combat.talentPoints() === 2 && !combat.learnTalent('cheapShot')
            && combat.learnTalent('bash') && combat.learnTalent('firebolt') && combat.talentPoints() === 0;
        Game.ECS.destroyEntity(goblin);
        const spider = Game.Monsters.createFromData(Game.Monsters.dataFor('spider'), ppos.x + 1, ppos.y);
        Game.ECS.getComponent(spider, 'health').hp = 999;
        const random = Math.random;
        try {
            Math.random = () => 0.5;
            B.begin(spider, 'player');
            const use = id => B.act({type: 'talent', id, target: 0});
            const opening = use('cheapShot');
            const late = use('cheapShot');
            out.opener = opening.spent && !late.spent && B.current().round === 1;
            const bash = use('bash');
            out.interrupt = bash.some(b => b.text.includes('interrupt')) && !bash.some(b => b.target === 'hero');
            const normal = B.act({type: 'fight'});
            out.damage = opening[0].amount === 2 * normal[0].amount;
            Math.random = () => 0.99;
            const screen = S.top();
            screen.afterStory(Date.now());
            key('ArrowUp'); // Wrap from Fight to Firebolt in the first column.
            key('Enter');
            out.cast = screen.beat?.talent === 'firebolt' && screen.beat.amount > 0;
            key('Escape');
            B.end();
            S.close('battle');
            const prog = Game.ECS.getComponent(player, 'progress');
            while (prog.level < 9) combat.gainXP(prog.next - prog.xp);
            key('i');
            S.top().showPage('talents');
            key('ArrowDown');
            for (let i = 0; i < 6; i++) {
                key('Enter'); key('Enter');
                key('ArrowRight');
            }
            // Sidestep is now an opening branch. Learn Flashpoint beyond Sear as well.
            prog.level++;
            key('ArrowDown'); key('ArrowRight'); key('Enter'); key('Enter');
            out.branches = Game.state.talents.length === 10 && combat.talentPoints() === 0;
            key('Escape');
            B.begin(spider, 'player');
            out.passives = !use('ambush').spent && S.top().commands.length === 8;
            const strongOpener = use('cheapShot');
            out.rogue = strongOpener[0].kind === 'strike' && strongOpener[0].amount % 3 === 0;
            Math.random = () => 0.2;
            const upgradedBash = use('bash')[0];
            const upgradedBolt = use('firebolt')[0];
            const plain = B.act({type: 'fight'})[0];
            out.spells = upgradedBash.amount === plain.amount && upgradedBolt.critical
                && upgradedBolt.amount === Math.floor(plain.amount * 1.5);
            const exposed = combat.strike(spider, player).amount;
            out.guard = combat.strike(spider, player, {guarding: true}).amount === Math.max(1, Math.floor(exposed / 3));
        } finally {
            Math.random = random;
            B.end();
            S.close('battle');
        }
        return out;
    })()`);
    for (const [name, passed] of Object.entries(result)) assert(passed, 'starter talents: ' + name);
}

function testDeepTalents() {
    const result = run(`(() => {
        ${ARENA}
        const C = Game.Combat, out = {};
        Game.state.trainedByMara = true;
        const prog = Game.ECS.getComponent(player, 'progress');
        const routes = [
            ['bash','slam','riposte','pummel','pummel','unbroken'],
            ['bash','bulwark','secondWind','shieldWall','lastStand','unbroken'],
            ['cheapShot','ambush','poisonBlade','poisonBlade','poisonBlade','vanish'],
            ['cheapShot','sidestep','countercut','countercut','precision','vanish'],
            ['firebolt','sear','ignite','ignite','combustion','meteor'],
            ['firebolt','sear','flashpoint','frostNova','frostNova','meteor']
        ];
        out.paths = routes.every(route => {
            Game.state.talents = [];
            prog.level = 6;
            const cap = route.at(-1);
            for (const id of route.slice(0,-1)) {
                if (C.learnTalent(cap) || !C.learnTalent(id)) return false;
            }
            if (!C.learnTalent(cap) || C.talentPoints() !== 0) return false;
            prog.level = 10;
            const root = C.talents.find(t => t.id === route[0]);
            for (const other of routes.filter(r => r[0] === root.id)) {
                for (const id of other) C.learnTalent(id);
            }
            if (root.id === 'firebolt') C.learnTalent('frostNova');
            return C.spentInTree(root) === 10 && C.talentPoints() === 0;
        });
        Game.state.talents = C.talents.map(t => t.id);
        Game.ECS.destroyEntity(goblin);
        hp.hp = hp.maxHp = 1000;
        const random = Math.random;
        Math.random = () => 0.5;
        function start(type, pair = false) {
            const create = dx => {
                const eid = Game.Monsters.createFromData(Game.Monsters.dataFor(type), ppos.x + dx, ppos.y);
                Object.assign(Game.ECS.getComponent(eid,'health'), {hp:1000,maxHp:1000});
                return eid;
            };
            const first = create(1), other = pair && create(-1);
            B.begin(first,'player');
            if (other) B.begin(other,'player');
            return B.current();
        }
        function stop() {
            for (const f of B.current().foes) Game.ECS.destroyEntity(f.eid);
            B.end(); S.close('battle');
        }
        const use = (id, target=0) => B.act({type:'talent', id, target});
        const heroHit = beats => beats.find(b => b.actor === 'hero' && b.kind === 'strike');
        const guard = () => B.act({type:'guard'});
        try {
            let b = start('goblin',true);
            const frost = use('frostNova');
            const frozen = b.foes.every(f => f.frozen);
            const shatter = heroHit(use('firebolt'));
            const burn = b.foes[0].burn;
            const wasted = use('combustion',1);
            const blast = heroHit(use('combustion'));
            out.mage = frost.spent && frozen && shatter.critical && burn.turns === 1 &&
                !wasted.spent && blast.amount === burn.damage * 3 && !b.foes[0].burn;
            out.coldSnap = use('frostNova').spent && !use('frostNova').spent;
            const meteor = use('meteor');
            out.meteor = meteor.filter(hit => hit.talent === 'meteor').length === 2 && !use('meteor').spent;
            Game.ECS.getComponent(b.foes[0].eid,'health').hp = 1;
            use('firebolt');
            out.wildfire = !b.foes[0].alive && !!b.foes[1].burn;
            stop();

            b = start('goblin', true);
            const opening = heroHit(use('cheapShot'));
            const poisoned = b.foes[0].poison?.turns === 2;
            const twisted = heroHit(B.act({type:'fight'}));
            const dodge = use('sidestep');
            out.rogue = poisoned && twisted.amount === Math.floor(opening.amount / 3 * 1.5) &&
                dodge.some(hit => hit.text.includes('Countercut')) && b.opener && !use('sidestep').spent;
            Game.ECS.getComponent(b.foes[0].eid,'health').hp = 1;
            const round = b.round;
            out.quickdraw = use('cheapShot').spent && b.round === round && !b.foes[0].alive;
            const vanish = use('vanish');
            out.vanish = vanish.some(hit => hit.text.includes('loses track')) && b.opener && !use('vanish').spent;
            stop();

            b = start('goblin');
            out.pummel = use('bash').some(hit => hit.text.includes('staggers'));
            hp.hp = 500;
            const wind = guard();
            out.secondWind = wind.some(hit => hit.kind === 'heal' && hit.amount === 100) &&
                !guard().some(hit => hit.text.includes('Second Wind'));
            stop();
            b = start('spider');
            guard();
            const before = b.round, interrupt = use('bash');
            out.riposte = interrupt.some(hit => hit.text.includes('Riposte')) && before === b.round;
            const enemyHP = Game.ECS.getComponent(b.foes[0].eid,'health');
            enemyHP.hp = b.foes[0].hp = 200;
            out.executioner = heroHit(use('bash')).amount === 2 * heroHit(interrupt).amount;
            stop();
            b = start('goblin',true);
            const healthBefore = hp.hp, wall = use('shieldWall');
            const interrupted = b.round === 0 && b.foes[1].turnsTaken === 0;
            guard();
            out.wall = interrupted && wall.some(hit => hit.text.includes('Unbroken')) &&
                hp.hp >= healthBefore && b.round === 1 && !use('shieldWall').spent;
            hp.hp = 1;
            const last = B.act({type:'fight'});
            out.lastStand = last.some(hit => hit.text.includes('Last Stand')) && b.over === 'lost';
            stop();
            hp.hp = hp.maxHp;
            b = start('goblin');
            use('firebolt');
            Game.ECS.getComponent(b.foes[0].eid,'health').hp = 1;
            const kills = Game.stats.enemiesKilled;
            guard();
            out.burnVictory = b.over === 'won' && Game.stats.enemiesKilled === kills + 1;
            stop();
            const ambusher = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), ppos.x + 1, ppos.y);
            Game.ECS.getComponent(ambusher,'health').hp = 1;
            // The opening swing misses, then Countercut hits.
            let firstRoll = true;
            Math.random = () => { if (firstRoll) { firstRoll = false; return 0.99; } return 0.5; };
            B.begin(ambusher,'foes');
            out.openingCounter = B.current().over === 'won';
        } finally {
            Math.random = random;
            if (B.current()) stop();
            Game.Controller.initGame();
        }
        return out;
    })()`);
    for (const [name, passed] of Object.entries(result)) assert(passed, 'deep talents: ' + name);
}

function testDragonBreath() {
    const result = run(`(() => {
        ${ARENA}
        Game.ECS.destroyEntity(goblin);
        const dragon = Game.Monsters.createFromData(Game.Monsters.dataFor('dragon'), ppos.x + 1, ppos.y);
        const random = Math.random;
        try {
            Math.random = () => 0.25;
            hp.hp = hp.maxHp = 9999;
            Game.ECS.getComponent(dragon, 'health').hp = 9999;
            B.begin(dragon, 'player');
            const rounds = [];
            for (let i = 1; i <= 7; i++) {
                const beats = B.act({type: i === 7 ? 'guard' : 'fight'});
                rounds.push(beats.find(b => b.actor === 0));
            }
            const normal = rounds[0].amount;
            return normal > 0 && [2,5].every(i => rounds[i].text.includes('draws a deep breath') && !rounds[i].amount) &&
                rounds[3].breath && rounds[3].amount === 2 * normal &&
                rounds[6].breath && rounds[6].guarded && rounds[6].amount === normal;
        } finally {
            Math.random = random;
        }
    })()`);
    assert(result, 'the dragon should warn every third action, then breathe for double damage, halved by Guard');
}

function testNightWildlife() {
    const result = run(`(() => {
        ${ARENA}
        Game.ECS.destroyEntity(goblin);
        const wild = () => Game.ECS.getEntitiesWith(['wildlife']);
        for (const row of Game.world.grid) row.fill(Game.Tile.grass());
        ppos.x = 8; ppos.y = 6;
        const random = Math.random;
        try {
            Game.state.timeMinutes = 23 * 60;
            Math.random = () => 0.3; // timber wolves
            Game.Monsters.updateWildlife();
            const pack = wild();
            if (pack.length !== 2) return false;
            Game.Clock.advance(120);
            Game.Monsters.updateWildlife();
            if (wild().join() !== pack.join()) return false;
            for (const eid of pack) Game.ECS.destroyEntity(eid);
            Game.Monsters.updateWildlife();
            if (wild().length) return false;
            Game.Clock.advance(24 * 60);
            Game.Monsters.updateWildlife();
            if (wild().length !== 2) return false;
            Game.Clock.advance(10 * 60);
            Game.Monsters.updateWildlife();
            return wild().length === 0;
        } finally {
            Math.random = random;
        }
    })()`);
    assert(result, 'a wolf pair should persist across midnight, repopulate the next night and leave at dawn');
}

function testGuardRunAndSpeed() {
    const result = run(`
        (function() {
            ${ARENA}
            const out = {};
            const random = Math.random;
            hp.hp = hp.maxHp = 9999;
            const gstats = Game.ECS.getComponent(goblin, 'stats');
            gstats.accuracy = 999;
            Game.ECS.getComponent(goblin, 'health').hp = 9999;

            // Guarding halves the blows that land (the same roll each time).
            Math.random = () => 0.3;
            const open = Game.Combat.strike(goblin, player).amount;
            const guarded = Game.Combat.strike(goblin, player, {guarding: true}).amount;
            out.halved = guarded === Math.max(1, Math.floor(open / 2));
            B.begin(goblin, 'player');
            B.opening();
            const beats = B.act({type: 'guard'});
            const blow = beats.find(b => b.kind === 'strike' && b.target === 'hero');
            out.guardBlow = blow && blow.amount === guarded;
            out.guardOff = B.current().guarding === false;
            Math.random = random;

            // A speed boost: two actions before the foes act.
            Game.Effects.add(player, 'speed', 100);
            const first = B.act({type: 'guard'});
            const second = B.act({type: 'guard'});
            out.speedFirst = first.some(b => b.actor === 0);
            out.speedSecond = second.some(b => b.actor === 0);
            Game.Effects.removeWhere(player, e => e.type === 'speed');

            // Running: a quick player gets away; the goblin waits a couple of turns.
            stats.agility = 999;
            for (let i = 0; i < 20 && !B.current().over; i++) B.act({type: 'run'});
            out.fled = B.current().over;
            out.silenced = Game.ECS.getComponent(goblin, 'ai').silenced;
            playOut();
            out.after = S.name();
            out.goblinLives = !!Game.ECS.getComponent(goblin, 'position');
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.halved, 'a guarded blow should do half: ' + show);
    assert(result.guardBlow && result.guardOff, "GUARD should halve the foes' blows for the round, then drop: " + show);
    assert(!result.speedFirst && result.speedSecond, 'with a speed boost the foes should act after every second action: ' + show);
    assert(result.fled === 'fled' && result.silenced >= 2, 'RUN should get a quick player away, and the foe should wait: ' + show);
    assert(result.after === 'game' && result.goblinLives, 'running should go back to the world with the goblin still there: ' + show);
}

function testItemsInBattle() {
    const result = run(`
        (function() {
            ${ARENA}
            const out = {};
            const inv = Game.ECS.getComponent(player, 'inventory');
            inv.items.length = 0;
            inv.items.push(Game.Items.dataFor('potion'), Game.Items.dataFor('bomb'), Game.Items.dataFor('bedroll'));
            hp.hp = 10;
            // Its blows all miss: a hit's chance never falls under 50%, however poor its aim, so the dice are fixed.
            const random = Math.random;
            Math.random = () => 0.99;
            B.begin(goblin, 'player');
            B.opening();
            out.usable = B.usableItems().map(u => u.item.name);

            const potion = B.usableItems().find(u => u.item.effect === 'heal');
            const drink = B.act({type: 'item', index: potion.index});
            out.healed = hp.hp > 10 && drink.some(b => b.kind === 'heal');
            out.drunk = !inv.items.some(i => i.effect === 'heal');
            out.spent = drink.spent;

            Game.ECS.getComponent(goblin, 'health').hp = 1;
            const bomb = B.usableItems().find(u => u.item.effect === 'bomb');
            const boom = B.act({type: 'item', index: bomb.index});
            out.boomKinds = boom.map(b => b.kind);
            out.over = B.current().over;
            Math.random = random;
            playOut();
            out.after = S.name();
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.usable.length === 2 && result.usable.indexOf('Bedroll') === -1, 'only what helps in a fight should be offered: ' + show);
    assert(result.healed && result.drunk && result.spent, 'a healing potion should heal, be used up and take the turn: ' + show);
    assert(result.boomKinds.indexOf('strike') !== -1 && result.boomKinds.indexOf('die') !== -1 && result.over === 'won',
        'a bomb should hit the foe, and killing the last one should win: ' + show);
    assert(result.after === 'game', 'the battle should close once won: ' + show);
}

function testLosingABattle() {
    const result = run(`
        (function() {
            ${ARENA}
            const out = {};
            hp.hp = 1;
            const g = Game.ECS.getComponent(goblin, 'stats');
            g.strength = 999;
            // Its blow lands: a hit's chance never passes 98%, however good its aim, so the dice are fixed.
            const random = Math.random;
            Math.random = () => 0;
            B.begin(goblin, 'player');
            const s = S.top();
            for (let i = 0; i < 6 && s.mode !== 'command'; i++) { key('Enter'); S.update(0.05, Date.now()); }
            key('ArrowDown');   // GUARD
            key('Enter');
            out.over = B.current() && B.current().over;
            out.held = S.list().join(',');
            Math.random = random;
            playOut();
            out.after = S.list().join(',');
            out.killedBy = Game.stats.killedBy;
            Game.Controller.initGame();
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.over === 'lost', 'falling to 0 HP should lose the battle: ' + show);
    assert(result.held === 'game,battle', 'game over should wait until the battle has shown the fall: ' + show);
    assert(result.after === 'game,gameOver' && result.killedBy === 'Goblin', 'then game over should open: ' + show);
}

module.exports = {
    testGodMode,
    testDeepTalents,
    testStarterTalents,
    testSteppingBesideAMonsterGivesPlayerInitiative,
    testBattleHungerAndEffects,
    testFourEnemiesReachPlayerTogether,
    testDungeonMoves,
    testDragonBreath,
    testNightWildlife,
    testBumpingStartsABattleAndWinningIt,
    testMonstersStartBattlesAndStrikeFirst,
    testGuardRunAndSpeed,
    testItemsInBattle,
    testLosingABattle
};
