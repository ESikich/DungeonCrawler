/** =========================
 *  Battle: a fight between the player and the monsters beside them, round
 *  by round, on its own screen (screens/battle-screen.js).
 *
 *  A battle starts when the player bumps a monster or steps beside an awake
 *  one (the player has the first move), or an awake monster reaches the player (the monsters
 *  strike first): begin(), from Game.Turn. Every other awake monster
 *  beside the player joins in, up to MAX_FOES. The world waits meanwhile.
 *
 *  Each round the player picks one action, act():
 *    fight   strike one foe (Game.Combat.strike: it can miss)
 *    item    use something from the pack (potions, elixirs, scrolls, bombs, food)
 *    guard   brace: the foes' blows do half this round
 *    run     try to get away: likelier the quicker the player is than the
 *            quickest foe, and likelier each time it's tried
 *  then each foe still standing strikes, and a turn's time passes
 *  (Game.Turn.battleRound: effects, the clock, tiredness, hunger). With a
 *  speed boost the player acts twice before the foes do, as on the map.
 *
 *  What happens comes back as beats, for the screen to play one at a time:
 *    {text, kind, actor, target, amount, critical, item, hp}
 *  kind: 'strike', 'miss', 'warded', 'heal', 'die', 'levelUp', 'item', 'guard', 'flee',
 *  'fall' (the player beaten) or 'info'; actor and target: 'hero' or a foe's
 *  index; guarded: a foe's strike taken on the player's guard (half
 *  the harm); hp: everyone's health once the beat has happened,
 *  {hero, foes: [...]}, so the screen's bars follow the story.
 *
 *  The battle is over (battle.over) once it's 'won', 'fled' (ran),
 *  'escaped' (an item carried the player or the foes apart) or 'lost'. The
 *  screen then calls end(). The rules emit 'battle.started' and leave the
 *  screen to the screens.
 *  ========================= */

Game.Battle = (function() {
    'use strict';

    const {clamp} = Game.Util;

    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const MAX_FOES = DIRS.length;

    // What a battle can use from the pack: by the item's effect.
    const USABLE = new Set(['heal', 'tempBoost', 'utility', 'permanentBoost', 'bomb', 'food', 'eat', 'coffee']);

    // The battle under way, or null.
    let battle = null;

    const health = eid => Game.ECS.getComponent(eid, 'health');
    const hpOf = eid => { const h = health(eid); return h ? Math.max(0, h.hp) : 0; };
    const alive = () => battle.foes.filter(f => f.alive);
    const knows = id => Game.state.talents.includes(id);
    const burnPower = burn => burn ? burn.turns * burn.damage : 0;

    function extraAction(beats, source) {
        battle.extraActions++;
        beat(beats, {text: source + ' grants you another action!'});
    }

    function unbroken(beats, blockingFoe) {
        if (!knows('unbroken') || battle.used.unbroken) return;
        battle.used.unbroken = true;
        if (blockingFoe === undefined) extraAction(beats, 'Unbroken');
        else {
            // This entire volley is blocked. Let the hero act before the next foe.
            battle.resumeAt = blockingFoe + 1;
            beat(beats, {text: 'Unbroken! Take an extra action now.'});
        }
    }

    function unavailable(id, foe) {
        if (id === 'cheapShot' && !battle.opener) return 'Cheap Shot needs an opening.';
        if (id === 'combustion' && !(foe ? foe.burn : alive().some(f => f.burn))) return 'Combustion needs a burning foe.';
        const limit = id === 'frostNova' && knows('coldSnap') ? 2 : 1;
        if ((battle.used[id] || 0) >= limit) return 'No uses left this battle.';
        return null;
    }
    // 'a goblin', 'an orc'; a counted thing ('3 Gold') takes none.
    const article = name => (/^\d/.test(name) ? '' : /^[aeiou]/i.test(name) ? 'an ' : 'a ') + name;
    const the = name => 'the ' + name;
    const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

    /** Names joined as English: 'a, b and c'. */
    function listed(names) {
        return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
    }

    // Whether monster `eid` is up for a fight: alive, not hushed by a
    // scroll (or still catching its breath after the player ran), and awake.
    function ready(eid) {
        if (hpOf(eid) <= 0) return false;
        const ai = Game.ECS.getComponent(eid, 'ai');
        if (!ai) return false;
        if (ai.silenced > 0) return false;
        return !!(ai.active || Game.Vision.canSeePlayer(eid));
    }

    // The monsters (with health) on the four squares beside the player.
    function beside() {
        const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        if (!ppos) return [];
        const out = [];
        for (const [dx, dy] of DIRS) {
            for (const eid of Game.ECS.getEntitiesAt(ppos.x + dx, ppos.y + dy)) {
                if (eid !== Game.world.playerEid && Game.ECS.getComponent(eid, 'ai') && hpOf(eid) > 0) out.push(eid);
            }
        }
        return out;
    }

    function isBeside(eid) {
        return beside().indexOf(eid) !== -1;
    }

    function join(eid) {
        if (!battle || battle.foes.length >= MAX_FOES || battle.foes.some(f => f.eid === eid)) return;
        const desc = Game.ECS.getComponent(eid, 'descriptor') || {};
        const wildlife = Game.Monsters.wildlifeForBattle(eid);
        const h = health(eid);
        const ai = Game.ECS.getComponent(eid, 'ai');
        if (ai) ai.active = true;
        battle.foes.push({
            eid,
            name: desc.name || 'Monster',
            portrait: desc.portrait,
            species: wildlife?.species,
            level: wildlife?.level,
            sprite: desc.sprite || null,
            braced: desc.sprite === 'skeletonWarrior',
            tint: desc.tint,
            turnsTaken: 0,
            glyph: desc.glyph || '?',
            color: desc.color || 'white',
            maxHp: h ? h.maxHp : 1,
            hp: hpOf(eid),
            alive: true
        });
    }

    // Everyone's health now, for a beat.
    function snapshot() {
        for (const f of battle.foes) if (f.alive) f.hp = hpOf(f.eid);
        return {hero: hpOf(Game.world.playerEid), foes: battle.foes.map(f => f.hp)};
    }

    function beat(beats, fields) {
        beats.push(Object.assign({kind: 'info'}, fields, {hp: snapshot()}));
    }

    /**
     * Run `fn`, keeping the messages it adds (Game.MessageSystem) out of the
     * play area's log: they're told in the battle instead. Returns
     * {result, lines}.
     */
    function heard(fn) {
        const before = new Set(Game.world.messages);
        const result = fn();
        const lines = Game.world.messages.filter(m => !before.has(m)).map(m => m.text);
        Game.world.messages = Game.world.messages.filter(m => before.has(m));
        return {result, lines};
    }

    // Tell the lines `heard` kept, each a beat.
    function tell(beats, lines) {
        for (const text of lines) {
            const level = /^You are now level (\d+)/.exec(text);
            beat(beats, level ? {kind: 'levelUp', level: Number(level[1]), text} : {text});
        }
    }

    // A foe that fell (to a blow or a bomb): it's down, and the XP the kill
    // gave (`lines`, from Game.Combat.gainXP). What it dropped isn't told:
    // it's there on the ground after.
    function fell(beats, i, lines) {
        const f = battle.foes[i];
        f.alive = false;
        f.hp = 0;
        beat(beats, {kind: 'die', target: i, text: capital(the(f.name)) + ' is defeated!'});
        if (f.burn?.turns && knows('wildfire') && alive().length) {
            for (const other of alive()) {
                if (burnPower(other.burn) < burnPower(f.burn)) other.burn = {...f.burn};
            }
            beat(beats, {text: 'Wildfire spreads the flames to the remaining foes.'});
        }
        tell(beats, lines);
    }

    // The player strikes foe `i`.
    function playerStrikes(beats, i, talent, fixedDamage) {
        const f = battle.foes[i];
        const id = talent?.id;
        const learned = Game.state.talents;
        const power = {
            bash: (learned.includes('slam') ? 1 : 0.6) * (knows('executioner') && f.hp < f.maxHp / 4 ? 2 : 1),
            cheapShot: learned.includes('ambush') ? 3 : 2,
            firebolt: learned.includes('sear') ? 1 : 0.8,
            meteor: 3
        };
        const options = {
            guarding: !!f.braced && !['firebolt','meteor'].includes(id) && fixedDamage === undefined,
            multiplier: power[id] ?? (!id && f.poison && knows('twist') ? 1.5 : 1),
            fixedDamage,
            sureHit: fixedDamage !== undefined || ['bash','firebolt','meteor'].includes(id) || (id === 'cheapShot' && knows('precision')),
            critChance: id === 'firebolt' && f.frozen && knows('shatter') ? 1 : id === 'firebolt' && knows('flashpoint') ? 0.25 : 0.1
        };
        const {result: r, lines} = heard(() => Game.Combat.strike(Game.world.playerEid, f.eid, options));
        const name = the(f.name);
        const attack = talent ? 'Your ' + talent.name : 'Your attack';
        if (r.missed) {
            beat(beats, {kind: 'miss', actor: 'hero', target: i, text: attack + ' misses ' + name + '!'});
            return;
        }
        if (r.warded) {
            beat(beats, {kind: 'warded', actor: 'hero', target: i, text: 'A ward turns aside your blow.'});
            return;
        }
        beat(beats, {
            kind: 'strike', actor: 'hero', target: i, amount: r.amount, critical: r.critical, talent: id,
            text: (r.critical ? 'A critical hit! ' : '') + attack + ' hits ' + name + (f.braced ? ' through its shield' : '') + ' for ' + r.amount + '.'
        });
        f.frozen = false;
        if (id === 'firebolt' && knows('ignite')) {
            f.burn = {turns: 2, damage: Math.max(1, Math.floor(r.amount / 4))};
        }
        if (id === 'cheapShot' && knows('poisonBlade')) {
            f.poison = {turns: 3, damage: Math.max(1, Math.floor(r.amount / 4))};
        }
        const stagger = id === 'bash' && knows('pummel') && !battle.used.pummel;
        if (id === 'bash') battle.used.pummel = true;
        if (r.killed) {
            fell(beats, i, lines);
            if (id === 'cheapShot' && knows('quickdraw') && alive().length) extraAction(beats, 'Quickdraw');
        } else if (id === 'bash' && (f.windingUp || stagger)) {
            const interrupt = f.windingUp;
            f.interrupted = true;
            f.windingUp = false;
            beat(beats, {text: interrupt ? 'You interrupt ' + name + ' mid-windup!' : 'Pummel staggers ' + name + '!'});
            if (interrupt) {
                unbroken(beats);
                if (knows('riposte')) playerStrikes(beats, i, {name: 'Riposte'});
            }
        }
    }

    function dungeonMove(f) {
        const turn = f.turnsTaken;
        switch (f.sprite) {
            case 'slime':
                return turn % 2 ? {attack: 'splashes you'} : {attack: 'drains you', drain: true};
            case 'giantRat':
                return alive().some(other => other !== f && other.sprite === 'giantRat')
                    ? {attack: 'bites at your heels with its pack', power: 1.25} : {attack: 'gnaws at you'};
            case 'goblin':
                return turn % 2 ? {attack: 'jabs with its knife'} : {attack: 'slashes in a knife flurry', power: 0.6, hits: 2};
            case 'giantSpider':
                if (turn % 3 === 1) return {windup: true, message: 'anchors a web. Guard to fend off its lunge!'};
                if (turn % 3 === 2) return battle.guarding ? {blocked: true, message: 'lunges down the web into your guard. You push it away!'}
                    : {attack: 'lunges down the web', power: 1.75};
                return {attack: 'nips with its fangs'};
            case 'skeletonWarrior':
                f.braced = turn % 3 === 1;
                return f.braced ? {message: 'holds its shield high. Your next blows will deal half damage.'}
                    : {attack: turn % 3 === 2 ? 'bashes you with its shield' : 'cuts with its sword', power: turn % 3 === 2 ? 1.5 : 1};
            case 'orcWarrior':
                if (turn % 3 === 2) return {windup: true, message: 'raises its axe overhead. Guard against the cleave!'};
                return turn % 3 ? {attack: 'hacks with its axe'} : {attack: 'cleaves downward', power: 2};
            case 'berserker':
                return hpOf(f.eid) <= f.maxHp / 2 ? {attack: 'lashes out in a frenzy', power: 1.5}
                    : {attack: 'swings its blade'};
            case 'caveTroll':
                if (turn % 3 === 0) return {message: 'wrenches its club free of the floor.'};
                return turn % 3 === 1 ? {attack: 'sweeps its club'} : {attack: 'smashes its club into the floor', power: 1.75};
        }
    }

    function foeStrike(beats, i, attack, multiplier, fire) {
        const f = battle.foes[i];
        const playerEid = Game.world.playerEid;
        if (battle.wall) {
            beat(beats, {kind: 'guard', actor: 'hero', text: 'Shield Wall blocks the attack.'});
            unbroken(beats, i);
            return {};
        }
        const r = Game.Combat.strike(f.eid, playerEid, {
            guarding: battle.guarding, multiplier, dodge: battle.sidestepping,
            survive: knows('lastStand') && !battle.used.lastStand
        });
        if (r.missed) {
            beat(beats, {kind: 'miss', breath: fire, actor: i, target: 'hero', text: attack + '... you dodge!'});
            if (battle.sidestepping && knows('feint')) {
                battle.opener = true;
                beat(beats, {text: 'Feint readies Cheap Shot.'});
            }
            battle.sidestepping = false;
            if (knows('countercut')) playerStrikes(beats, i, {name: 'Countercut'});
        } else if (r.warded) {
            beat(beats, {kind: 'warded', breath: fire, actor: i, target: 'hero', text: attack + ', but the ward turns it aside.'});
            unbroken(beats, i);
        } else {
            beat(beats, {
                kind: 'strike', actor: i, target: 'hero', amount: r.amount, critical: r.critical, guarded: battle.guarding,
                breath: fire,
                text: (r.critical ? 'A savage blow! ' : '') + attack + ' for ' + r.amount + '.'
            });
        }
        if (r.survived) {
            battle.used.lastStand = true;
            beat(beats, {text: 'Last Stand keeps you at 1 HP!'});
        }
        if (r.killed) {
            battle.over = 'lost';
            beat(beats, {kind: 'fall', target: 'hero', text: 'You collapse...'});
        }
        return r;
    }

    // Each foe still standing strikes the player (one hushed by a scroll
    // loses its turn). Ends the battle if the player falls.
    function foesTurn(beats) {
        const start = battle.resumeAt ?? 0;
        battle.resumeAt = null;
        battle.foes.forEach((f, i) => {
            if (i < start || battle.resumeAt !== null || !f.alive || battle.over) return;
            if (battle.hidden || f.frozen === 'fresh') {
                if (f.frozen) f.frozen = 'thawing';
                beat(beats, {text: capital(the(f.name)) + (battle.hidden ? ' loses track of you.' : ' is frozen solid.')});
                return;
            }
            f.frozen = false;
            const ai = Game.ECS.getComponent(f.eid, 'ai');
            if (ai && ai.silenced > 0) {
                ai.silenced--;
                beat(beats, {text: capital(the(f.name)) + ' stands dazed in the hush.'});
                return;
            }
            const name = capital(the(f.name));
            const breath = Game.ECS.getComponent(f.eid, 'breath');
            f.turnsTaken++;
            f.windingUp = false;
            if (f.interrupted) {
                f.interrupted = false;
                beat(beats, {actor: i, text: name + ' staggers and loses its attack.'});
                return;
            }
            if (breath && f.turnsTaken % breath.interval === 0) {
                f.windingUp = true;
                beat(beats, {actor: i, text: name + ' draws a deep breath. Guard against the flames next turn!'});
                return;
            }
            const exhaling = !!breath && f.turnsTaken > 1 && (f.turnsTaken - 1) % breath.interval === 0;
            let multiplier = exhaling ? breath.multiplier : 1;
            let attack = exhaling ? name + ' breathes fire' : name + ' attacks';
            if (f.species === 'bear') {
                if (f.turnsTaken % 3 === 1) {
                    f.windingUp = true;
                    beat(beats, {actor: i, text: name + ' rears up. Guard against its next swipe!'});
                    return;
                }
                if (f.turnsTaken % 3 === 2) {
                    attack = name + ' swipes with both paws';
                    multiplier = 2;
                }
            } else if (f.species === 'wolf' && alive().some(other => other !== f && other.species === 'wolf')) {
                attack = name + ' bites from the flank';
                multiplier = 1.5;
            } else if (f.species === 'bobcat' && f.turnsTaken === 1 && battle.initiative === 'foes') {
                attack = name + ' pounces from ambush';
                multiplier = 1.75;
            }
            const move = dungeonMove(f);
            if (move?.message) {
                f.windingUp = !!move.windup;
                beat(beats, {actor: i, text: name + ' ' + move.message});
                if (move.blocked) unbroken(beats, i);
                return;
            }
            if (move) {
                attack = name + ' ' + move.attack;
                multiplier = move.power ?? 1;
            }
            for (let hit = 0; hit < (move?.hits ?? 1) && f.alive && !battle.over; hit++) {
                const r = foeStrike(beats, i, attack, multiplier, exhaling);
                if (move?.drain && r.amount && !r.killed) {
                    const h = health(f.eid);
                    const restored = Math.min(h.maxHp - h.hp, Math.ceil(r.amount / 2));
                    if (restored > 0) {
                        h.hp += restored;
                        beat(beats, {actor: i, text: name + ' absorbs ' + restored + ' HP.'});
                    }
                }
            }
        });
    }

    // The round is over: a turn's time passes (its messages told: an
    // effect wearing off, a potion's regeneration).
    function endRound(beats) {
        battle.wall = battle.hidden = false;
        battle.guarding = false;
        battle.actions = 0;
        battle.round++;
        const hpBefore = hpOf(Game.world.playerEid);
        const {lines} = heard(() => Game.Turn.battleRound());
        const healed = hpOf(Game.world.playerEid) - hpBefore;
        tell(beats, lines);
        if (healed > 0) beat(beats, {kind: 'heal', target: 'hero', amount: healed, text: 'You regain ' + healed + ' HP.'});
        // Hunger can finish the player between blows.
        if (!battle.over && hpOf(Game.world.playerEid) <= 0) {
            battle.over = 'lost';
            beat(beats, {kind: 'fall', target: 'hero', text: 'You collapse...'});
        }
    }

    // Foes no longer beside the player (a scroll blinked them away, a ward
    // pushed the foes back) are out of the battle.
    function dropFoesApart(beats) {
        let gone = 0;
        battle.foes.forEach(f => {
            if (!f.alive || isBeside(f.eid)) return;
            f.alive = false;
            f.gone = true;
            gone++;
        });
        if (!gone) return;
        if (!alive().length) {
            battle.over = 'escaped';
            beat(beats, {kind: 'flee', actor: 'hero', text: 'You are out of reach. The fight is over.'});
        } else {
            beat(beats, {text: gone === 1 ? 'One foe is out of reach.' : gone + ' foes are out of reach.'});
        }
    }

    function useItem(beats, index) {
        const playerEid = Game.world.playerEid;
        const inv = Game.ECS.getComponent(playerEid, 'inventory');
        const item = inv && inv.items[index];
        if (!item) return false;
        const hpBefore = hpOf(playerEid);
        const foesBefore = battle.foes.map(f => (f.alive ? hpOf(f.eid) : 0));
        const {result: used, lines} = heard(() => Game.Items.useInventoryItem(index));
        if (!used) {
            // Couldn't be used (too full to eat...): say why, and the turn isn't spent.
            tell(beats, lines.length ? lines : ["That won't help here."]);
            return false;
        }
        beat(beats, {kind: 'item', actor: 'hero', item, text: 'You use ' + article(item.name) + '.'});
        // The XP for any foe it killed is told once they've fallen.
        const xpLines = lines.filter(t => /\bXP\b|level/.test(t));
        const said = lines.filter(t => xpLines.indexOf(t) === -1);
        const healed = hpOf(playerEid) - hpBefore;
        if (healed > 0) beat(beats, {kind: 'heal', target: 'hero', amount: healed, text: said.shift() || 'You regain ' + healed + ' HP.'});
        // What it did to the foes (a bomb): each hit, told here in place of
        // the item's own lines, then who fell.
        const hits = [];
        battle.foes.forEach((f, i) => {
            if (f.alive && hpOf(f.eid) < foesBefore[i]) hits.push(i);
        });
        if (!hits.length) tell(beats, said);
        const fallen = [];
        for (const i of hits) {
            const f = battle.foes[i];
            f.frozen = false;
            const lost = foesBefore[i] - hpOf(f.eid);
            beat(beats, {kind: 'strike', actor: 'item', target: i, amount: lost,
                text: capital(the(f.name)) + ' takes ' + lost + ' damage!'});
            if (hpOf(f.eid) <= 0) fallen.push(i);
        }
        fallen.forEach((i, k) => fell(beats, i, k === fallen.length - 1 ? xpLines : []));
        if (!fallen.length) tell(beats, xpLines);
        dropFoesApart(beats);
        return true;
    }

    function tryToRun(beats) {
        const playerEid = Game.world.playerEid;
        const quickest = Math.max(...alive().map(f => Game.Effects.stat(f.eid, 'agility')));
        const chance = clamp(0.5 + 0.05 * (Game.Effects.stat(playerEid, 'agility') - quickest) + 0.15 * battle.runs, 0.25, 0.95);
        battle.runs++;
        if (Math.random() < chance) {
            // The foes take a couple of turns to give chase (see Game.Monsters).
            for (const f of alive()) {
                const ai = Game.ECS.getComponent(f.eid, 'ai');
                if (ai) ai.silenced = Math.max(ai.silenced || 0, 2);
            }
            battle.over = 'fled';
            beat(beats, {kind: 'flee', actor: 'hero', text: 'You got away safely!'});
            return true;
        }
        beat(beats, {text: "You try to run, but can't get away!"});
        return false;
    }

    function guard(beats) {
        battle.guarding = true;
        beat(beats, {kind: 'guard', actor: 'hero', text: 'You raise your guard.'});
        if (!knows('secondWind') || battle.used.secondWind) return;
        battle.used.secondWind = true;
        const eid = Game.world.playerEid, h = health(eid), max = Game.Effects.maxHp(eid);
        const amount = Math.min(max - h.hp, Math.ceil(max * 0.1));
        if (amount > 0) {
            h.hp += amount;
            Game.Events.emit('player.healed', {entityId: eid, position: Game.ECS.getComponent(eid, 'position'), amount, source: 'secondWind'});
            beat(beats, {kind: 'heal', target: 'hero', amount, text: 'Second Wind restores ' + amount + ' HP.'});
        }
    }

    function useTalent(beats, t, i) {
        const f = battle.foes[i];
        if (!t || (t.parent && !t.action) || !knows(t.id) || unavailable(t.id, f)) return false;
        if (t.action && t.id !== 'combustion') battle.used[t.id] = (battle.used[t.id] || 0) + 1;
        switch (t.id) {
            case 'shieldWall': battle.wall = true; break;
            case 'sidestep': battle.sidestepping = true; break;
            case 'vanish': battle.hidden = true; break;
            case 'frostNova': alive().forEach(foe => { foe.frozen = 'fresh'; }); break;
            case 'meteor': battle.meteor = true; break;
            case 'combustion': {
                const damage = 3 * burnPower(f.burn);
                f.burn = null;
                playerStrikes(beats, i, t, damage);
                return true;
            }
            default: playerStrikes(beats, i, t); return true;
        }
        beat(beats, {text: 'You use ' + t.name + '. ' + t.desc});
        return true;
    }

    function lingeringDamage(beats) {
        // Snapshot the effects so a newly spread Wildfire starts ticking next round.
        const effects = battle.foes.map(f => [f.burn, f.poison]);
        battle.foes.forEach((f, i) => {
            for (const [j, key] of ['burn', 'poison'].entries()) {
                const effect = effects[i][j];
                if (!f.alive || !effect || effect !== f[key]) continue;
                if (--effect.turns === 0) f[key] = null;
                playerStrikes(beats, i, {name: key, id: key}, effect.damage);
            }
        });
        if (battle.meteor) {
            battle.meteor = false;
            battle.foes.forEach((f, i) => {
                if (f.alive) playerStrikes(beats, i, {name: 'Meteor', id: 'meteor'});
            });
        }
    }

    return {
        MAX_FOES,
        unavailable,

        /** The battle under way ({foes, over, round, guarding, ...}), or null. */
        current() {
            return battle;
        },

        /** Whether the player is asleep in the battle (collapsed): their turns pass until they wake. */
        asleep() {
            return !!battle && !battle.over && Game.Clock.isSleeping();
        },

        /**
         * A battle with monster `eid` starts (or it joins the one starting
         * this turn): `initiative` 'player' if the player approached it,
         * 'foes' if it came at the player. The other awake monsters beside
         * the player join in.
         */
        begin(eid, initiative) {
            if (Game.Creative.enabled) return;
            if (battle) {
                join(eid);
                return;
            }
            if (hpOf(Game.world.playerEid) <= 0) return;
            battle = {foes: [], initiative, round: 0, actions: 0, runs: 0, guarding: false, over: null,
                opened: false, opener: true, used: {}, extraActions: 0};
            join(eid);
            for (const other of beside()) if (ready(other)) join(other);
            Game.Events.emit('battle.started', {initiative, foes: battle.foes.map(f => f.eid)});
        },

        /** Start a battle with nearby awake monsters. The approaching side acts first. */
        engageAdjacent(initiative) {
            if (Game.Creative.enabled) return;
            const first = beside().find(ready);
            if (first !== undefined) this.begin(first, initiative);
        },

        /** The first beats: who's here, and the foes' first blows if they came at the player. */
        opening() {
            if (!battle || battle.opened) return [];
            battle.opened = true;
            const beats = [];
            const names = listed(battle.foes.map(f => article(f.name)));
            if (battle.initiative === 'foes') {
                beat(beats, {text: capital(names) + (battle.foes.length > 1 ? ' attack!' : ' attacks!')});
                foesTurn(beats);
                if (!battle.over && !alive().length) {
                    battle.over = 'won';
                    endRound(beats);
                }
            } else {
                beat(beats, {text: 'You face ' + names + '!'});
                if (battle.foes.some(f => f.braced)) beat(beats, {text: 'The skeleton meets you with its shield raised.'});
            }
            return beats;
        },

        /** What the player can use here: [{index, item}], index into the pack. */
        usableItems() {
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            if (!inv) return [];
            const out = [];
            inv.items.forEach((item, index) => {
                if (!item.worn && !item.fishingGear && USABLE.has(item.effect)) out.push({index, item});
            });
            return out;
        },

        /**
         * The player acts: {type: 'fight', target} (a foe's index), {type:
         * 'item', index} (into the pack), {type: 'guard'} or {type: 'run'}.
         * Asleep (see asleep()), whatever the action, the turn passes.
         * Then, unless it's over or the player gets another action, the foes
         * act and the round ends. Returns the beats; beats.spent is false if
         * the action couldn't be taken (the item couldn't be used), and the
         * player chooses again.
         */
        act(action) {
            const beats = [];
            beats.spent = false;
            if (!battle || battle.over) return beats;
            const playerEid = Game.world.playerEid;

            if (Game.Clock.isSleeping()) {
                beat(beats, {text: "You're fast asleep..."});
                action = {type: 'sleep'};
            }
            switch (action.type) {
                case 'sleep':
                    if (!Game.Clock.isSleeping()) return beats;
                    break;
                case 'talent':
                case 'fight': {
                    let i = action.target | 0;
                    if (!battle.foes[i] || !battle.foes[i].alive) i = battle.foes.indexOf(alive()[0]);
                    if (i < 0) return beats;
                    if (action.type === 'talent') {
                        const talent = Game.Combat.talents.find(t => t.id === action.id);
                        if (!useTalent(beats, talent, i)) return beats;
                    } else playerStrikes(beats, i);
                    break;
                }
                case 'item':
                    if (!useItem(beats, action.index)) return beats;
                    break;
                case 'guard':
                    guard(beats);
                    break;
                case 'run':
                    tryToRun(beats);
                    break;
                default:
                    return beats;
            }
            beats.spent = true;
            battle.opener = action.type === 'talent' && action.id === 'vanish';

            if (!battle.over && !alive().length) battle.over = 'won';
            if (battle.over === 'won') {
                endRound(beats);   // (no "Victory!": the last foe falling says it)
                return beats;
            }
            if (battle.over) {
                if (battle.over !== 'lost') endRound(beats);
                return beats;
            }

            if (battle.extraActions > 0) {
                battle.extraActions--;
                return beats;
            }
            // A speed boost: a second action before the foes move.
            if (Game.Effects.has(playerEid, 'speed') && battle.actions === 0) {
                battle.actions = 1;
                beat(beats, {text: "You're quick! You act again."});
                return beats;
            }
            foesTurn(beats);
            if (battle.resumeAt !== null) return beats;
            if (battle.over !== 'lost') {
                lingeringDamage(beats);
                if (!alive().length) battle.over = 'won';
                endRound(beats);
            }
            return beats;
        },

        /** The battle is done with (the screen has shown how it ended). */
        end() {
            battle = null;
        },

        /** A new game: no battle. */
        reset() {
            battle = null;
        }
    };
})();
