/** =========================
 *  Combat: a blow struck (hit or miss), a kill and its XP, and the player
 *  levelling up. Fights themselves are battles: see Game.Battle.
 *  ========================= */

Game.Combat = (function() {
    'use strict';

    const {randInt, clamp} = Game.Util;
    const {add: addMessage} = Game.MessageSystem;

    // A fixed progression table shared by every XP source.
    const xpForNextLevel = level => 65 + 38 * (level - 1);

    const talents = [
        {id: 'bash', name: 'Shield Bash', tree: 'Warrior', desc: 'A light, sure hit. Interrupts a foe winding up a heavy attack.'},
        {id: 'cheapShot', name: 'Cheap Shot', tree: 'Rogue', desc: 'Deal double strike damage. Only available on your first action.'},
        {id: 'firebolt', name: 'Firebolt', tree: 'Mage', desc: 'A spell that always hits for 80% strike damage and bypasses shields.'},
        {id: 'slam', parent: 'bash', name: 'Shield Slam', desc: 'Shield Bash deals full strike damage, up from 60%.'},
        {id: 'bulwark', parent: 'bash', name: 'Bulwark', desc: 'While guarding, take one third of incoming damage.'},
        {id: 'ambush', parent: 'cheapShot', name: 'Ambush', desc: 'Cheap Shot deals triple strike damage on a hit.'},
        {id: 'precision', parent: 'cheapShot', name: 'Precision', desc: 'Your opening Cheap Shot always hits.'},
        {id: 'sear', parent: 'firebolt', name: 'Sear', desc: 'Firebolt deals full strike damage, up from 80%.'},
        {id: 'flashpoint', parent: 'sear', name: 'Flashpoint', desc: 'Raise Firebolt’s critical hit chance from 10% to 25%.'},
        {id: 'riposte', parent: 'slam', name: 'Riposte', desc: 'Follow a successful interrupt with a free strike.'},
        {id: 'secondWind', parent: 'bulwark', name: 'Second Wind', desc: 'Your first Guard each battle restores 10% of maximum HP.'},
        {id: 'pummel', parent: 'riposte', name: 'Pummel', desc: 'Your first Shield Bash each battle staggers even a foe that is not winding up.'},
        {id: 'shieldWall', parent: 'secondWind', name: 'Shield Wall', action: 'self', desc: 'Block all incoming attacks for one enemy round. Once per battle.'},
        {id: 'executioner', parent: 'pummel', name: 'Executioner', desc: 'Shield Bash deals double damage to foes below 25% HP.'},
        {id: 'lastStand', parent: 'shieldWall', name: 'Last Stand', desc: 'Survive a lethal hit at 1 HP. Once per battle.'},
        {id: 'unbroken', parent: 'executioner', alternate: 'lastStand', name: 'Unbroken', desc: 'Gain one extra action after your first interrupt or fully blocked attack each battle.'},
        {id: 'poisonBlade', parent: 'ambush', name: 'Poisoned Blade', desc: 'Cheap Shot poisons for 3 rounds. Each tick deals a quarter of the hit.'},
        {id: 'sidestep', parent: 'cheapShot', name: 'Sidestep', action: 'self', desc: 'Dodge the next incoming hit. Once per battle.'},
        {id: 'twist', parent: 'poisonBlade', name: 'Twist the Knife', desc: 'Ordinary strikes deal 50% more damage to poisoned foes.'},
        {id: 'countercut', parent: 'sidestep', name: 'Countercut', desc: 'Strike back for free whenever you dodge an attack.'},
        {id: 'quickdraw', parent: 'twist', name: 'Quickdraw', desc: 'Act again when Cheap Shot defeats a foe and another remains.'},
        {id: 'feint', parent: 'countercut', name: 'Feint', desc: 'Dodging a hit with Sidestep readies Cheap Shot again.'},
        {id: 'vanish', parent: 'quickdraw', alternate: 'feint', name: 'Vanish', action: 'self', desc: 'Disappear for one enemy round and ready Cheap Shot. Once per battle.'},
        {id: 'ignite', parent: 'sear', name: 'Ignite', desc: 'Firebolt burns for 2 rounds. Each tick deals a quarter of the hit.'},
        {id: 'frostNova', parent: 'flashpoint', name: 'Frost Nova', action: 'all', desc: 'Freeze all foes for one enemy round. Damage wakes them. Once per battle.'},
        {id: 'wildfire', parent: 'ignite', name: 'Wildfire', desc: 'When a burning foe falls, spread its remaining burn to the surviving foes.'},
        {id: 'shatter', parent: 'frostNova', name: 'Shatter', desc: 'Firebolt always critically hits frozen targets.'},
        {id: 'combustion', parent: 'wildfire', name: 'Combustion', action: 'target', desc: 'Consume a burn and deal triple its remaining damage immediately.'},
        {id: 'coldSnap', parent: 'shatter', name: 'Cold Snap', desc: 'Cast Frost Nova twice per battle.'},
        {id: 'meteor', parent: 'combustion', alternate: 'shatter', name: 'Meteor', action: 'all', desc: 'Call a meteor down on all foes for triple strike damage after the enemy round. Once per battle.'}
    ];

    // Keep the individual effect IDs in saves. Each entry is still one point,
    // including when several effects are learned in order through one icon.
    const rankGroups = [
        ['pummel', 'executioner'],
        ['poisonBlade', 'twist', 'quickdraw'],
        ['countercut', 'feint'],
        ['ignite', 'wildfire'],
        ['frostNova', 'shatter', 'coldSnap']
    ];
    const byId = new Map(talents.map(t => [t.id, t]));
    const ranks = new Map(talents.map(t => [t.id, [t]]));
    for (const ids of rankGroups) {
        const group = ids.map(id => byId.get(id));
        group.forEach(t => ranks.set(t.id, group));
    }
    function rootOf(t) {
        while (t.parent) t = byId.get(t.parent);
        return t;
    }
    function spentInTree(root) {
        return talents.filter(t => rootOf(t) === root && Game.state.talents.includes(t.id)).length;
    }

    function talentPoints() {
        if (!Game.state.trainedByMara) return 0;
        const progress = Game.ECS.getComponent(Game.world.playerEid, 'progress');
        return (progress?.level || 0) + (Game.state.legacyTalentCredit || 0) - Game.state.talents.length;
    }

    /** What reaching `level` gives the player: max HP and stats (agility every other level). */
    function levelGains(level) {
        return {maxHp: 10, strength: 1, accuracy: 1, agility: level % 2 === 0 ? 1 : 0};
    }

    /**
     * The player gains `amount` XP (times the run's multiplier), levelling up
     * as often as it fills. `why` (say 'exploring') goes in the message.
     */
    function gainXP(amount, why) {
        const playerEid = Game.world.playerEid;
        const prog = Game.ECS.getComponent(playerEid, 'progress');
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!prog) return;

        const gained = Math.max(0, Math.floor((amount | 0) * (Game.state.xpMultiplier || 1)));
        prog.xp += gained;
        Game.stats.totalXpGained += gained;
        addMessage('Gained ' + gained + ' XP' + (why ? ' (' + why + ')' : '') + '.');

        while (prog.xp >= prog.next) {
            prog.xp -= prog.next;
            prog.level += 1;
            prog.next = xpForNextLevel(prog.level);

            const gains = levelGains(prog.level);
            const hp = Game.ECS.getComponent(playerEid, 'health');
            const st = Game.ECS.getComponent(playerEid, 'stats');
            if (hp) {
                const oldHp = hp.hp;
                hp.maxHp += gains.maxHp;
                hp.hp = Game.Effects.maxHp(playerEid);

                if (ppos) {
                    Game.Events.emit('player.healed', {
                        entityId: playerEid,
                        position: {x: ppos.x, y: ppos.y},
                        amount: hp.hp - oldHp,
                        source: 'levelUp'
                    });
                }
            }
            if (st) { st.strength += gains.strength; st.accuracy += gains.accuracy; st.agility += gains.agility; }
            addMessage('You are now level ' + prog.level + '! (+stats, HP restored)');

            Game.stats.highestLevel = Math.max(Game.stats.highestLevel, prog.level);
            Game.Events.emit('player.levelUp', {
                entityId: playerEid,
                position: ppos ? {x: ppos.x, y: ppos.y} : null,
                level: prog.level,
                gains
            });
        }
    }

    /**
     * The chance (0 to 1) that a blow from `attackerId` lands on `targetId`:
     * 85%, and 3% more or less for each point of the attacker's accuracy
     * over or under the target's evasion, kept between 50% and 98%.
     */
    function hitChance(attackerId, targetId) {
        const acc = Game.Effects.stat(attackerId, 'accuracy');
        const eva = Game.Effects.stat(targetId, 'evasion');
        return clamp(0.85 + 0.03 * (acc - eva), 0.5, 0.98);
    }

    return {
        gainXP,
        xpForNextLevel,
        levelGains,
        hitChance,
        talents,
        ranksOf: id => ranks.get(id),
        spentInTree,
        talentPoints,
        talentResetCost() {
            return 5 * (Game.state.talentResets + 1);
        },
        resetTalents() {
            const state = Game.state;
            const cost = this.talentResetCost();
            if (!state.trainedByMara || !state.talents.length || state.playerGold < cost) return false;
            state.playerGold -= cost;
            state.talents.length = 0;
            state.talentResets++;
            return true;
        },
        unlocked(t) {
            if (t.alternate && spentInTree(rootOf(t)) < 5) return false;
            return !t.parent || Game.state.talents.includes(t.parent) || Game.state.talents.includes(t.alternate);
        },
        learnableRank(id) {
            const group = ranks.get(id);
            if (!group || talentPoints() <= 0) return null;
            const talent = group.find(t => !Game.state.talents.includes(t.id));
            if (!talent || (id !== group[0].id && id !== talent.id)) return null;
            return this.unlocked(talent) ? talent : null;
        },
        learnTalent(id) {
            const talent = this.learnableRank(id);
            if (!talent) return false;
            Game.state.talents.push(talent.id);
            return true;
        },

        /**
         * `attackerId` strikes `targetId` (in a battle, see Game.Battle): it
         * may miss; a hit does 3 to 8 plus a third of the attacker's
         * strength, half again on a critical (1 in 10), halved if the target
         * is `guarding`, less what the target's effects take off. Counts the
         * run's tallies, and ends in the player's death or a kill (loot and
         * XP). Says nothing: the caller tells it. Returns {missed, warded,
         * amount, critical, killed}.
         */
        strike(attackerId, targetId, {guarding = false, multiplier = 1, sureHit = false, critChance = 0.1,
            fixedDamage, dodge = false, survive = false} = {}) {
            const result = {missed: false, warded: false, amount: 0, critical: false, killed: false};
            const th = Game.ECS.getComponent(targetId, 'health');
            const tpos = Game.ECS.getComponent(targetId, 'position');
            if (!Game.ECS.getComponent(attackerId, 'stats') || !th || !tpos) return result;
            const playerEid = Game.world.playerEid;

            if (Game.Creative.enabled && targetId === playerEid) {
                result.warded = true;
                return result;
            }
            if (attackerId === playerEid && fixedDamage === undefined) Game.stats.timesAttacked++;
            if (dodge || (!sureHit && Math.random() >= hitChance(attackerId, targetId))) {
                result.missed = true;
                return result;
            }

            let damage = fixedDamage;
            if (damage === undefined) {
                const dmg = randInt(3, 8) + Math.floor(Game.Effects.stat(attackerId, 'strength') / 3);
                result.critical = Math.random() < critChance;
                damage = Math.floor((result.critical ? Math.floor(dmg * 1.5) : dmg) * multiplier);
            }
            let amount = Game.Effects.takeHit(targetId, damage);
            if (amount === null) {
                result.warded = true;
                return result;
            }
            if (guarding) {
                const divisor = targetId === playerEid && Game.state.talents.includes('bulwark') ? 3 : 2;
                amount = Math.max(1, Math.floor(amount / divisor));
            }
            if (survive && amount >= th.hp) {
                result.survived = true;
                amount = th.hp - 1;
            }
            result.amount = amount;
            th.hp -= amount;

            Game.Events.emit('combat.damage', {
                attackerId,
                targetId,
                position: {x: tpos.x, y: tpos.y},
                amount,
                isCritical: result.critical
            });

            if (attackerId === playerEid) Game.stats.totalDamageDealt += amount;
            else if (targetId === playerEid) Game.stats.totalDamageTaken += amount;

            if (th.hp <= 0) {
                result.killed = true;
                if (targetId === playerEid) {
                    const ad = Game.ECS.getComponent(attackerId, 'descriptor');
                    Game.stats.deathCause = 'Combat';
                    Game.stats.killedBy = ad ? ad.name : 'attacker';
                    Game.stats.endTime = Date.now();
                    Game.Events.emit('player.death', {
                        attackerId,
                        attackerName: Game.stats.killedBy,
                        targetId
                    });
                } else {
                    this.kill(targetId, attackerId);
                }
            }
            return result;
        },

        /** `victimId` is killed by `killerId`: it drops its loot, and the player gets its XP. */
        kill(victimId, killerId) {
            const vpos = Game.ECS.getComponent(victimId, 'position');

            Game.Items.dropLoot(victimId);

            if (killerId !== Game.world.playerEid) {
                Game.ECS.destroyEntity(victimId);
                return;
            }

            Game.stats.enemiesKilled++;
            if (Game.ECS.getComponent(victimId, 'descriptor')?.sprite === 'dragon' && vpos) {
                Game.Dungeons.dragonDefeated(vpos);
            }

            const xv = Game.ECS.getComponent(victimId, 'xpValue');
            if (xv && typeof xv.xp === 'number') {
                if (vpos) {
                    Game.Events.emit('progression.xpAwarded', {
                        entityId: victimId,
                        position: {x: vpos.x, y: vpos.y},
                        amount: xv.xp
                    });
                }
                gainXP(xv.xp);
            }
            Game.ECS.destroyEntity(victimId);
        }
    };
})();
