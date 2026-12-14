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

        /**
         * `attackerId` strikes `targetId` (in a battle, see Game.Battle): it
         * may miss; a hit does 3 to 8 plus a third of the attacker's
         * strength, half again on a critical (1 in 10), halved if the target
         * is `guarding`, less what the target's effects take off. Counts the
         * run's tallies, and ends in the player's death or a kill (loot and
         * XP). Says nothing: the caller tells it. Returns {missed, warded,
         * amount, critical, killed}.
         */
        strike(attackerId, targetId, {guarding = false, multiplier = 1} = {}) {
            const result = {missed: false, warded: false, amount: 0, critical: false, killed: false};
            const th = Game.ECS.getComponent(targetId, 'health');
            const tpos = Game.ECS.getComponent(targetId, 'position');
            if (!Game.ECS.getComponent(attackerId, 'stats') || !th || !tpos) return result;
            const playerEid = Game.world.playerEid;

            if (attackerId === playerEid) Game.stats.timesAttacked++;
            if (Math.random() >= hitChance(attackerId, targetId)) {
                result.missed = true;
                return result;
            }

            const dmg = randInt(3, 8) + Math.floor(Game.Effects.stat(attackerId, 'strength') / 3);
            result.critical = Math.random() < 0.1;
            const rolled = result.critical ? Math.floor(dmg * 1.5) : dmg;
            let amount = Game.Effects.takeHit(targetId, Math.floor(rolled * multiplier));
            if (amount === null) {
                result.warded = true;
                return result;
            }
            if (guarding) amount = Math.max(1, Math.floor(amount / 2));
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
