/** =========================
 *  Combat: a blow struck, a kill and its XP, the monsters next to the
 *  player striking, and the player levelling up.
 *  ========================= */

Game.Combat = (function() {
    'use strict';

    const {randInt, inBounds} = Game.Util;
    const {add: addMessage} = Game.MessageSystem;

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
            prog.next = Math.floor(prog.next * 1.5) + 10;

            const hp = Game.ECS.getComponent(playerEid, 'health');
            const st = Game.ECS.getComponent(playerEid, 'stats');
            if (hp) {
                const oldHp = hp.hp;
                hp.maxHp += 10;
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
            if (st) { st.strength += 1; st.accuracy += 1; if (prog.level % 2 === 0) st.agility += 1; }
            addMessage('You are now level ' + prog.level + '! (+stats, HP restored)');

            Game.stats.highestLevel = Math.max(Game.stats.highestLevel, prog.level);
            Game.Events.emit('player.levelUp', {
                entityId: playerEid,
                position: ppos ? {x: ppos.x, y: ppos.y} : null,
                level: prog.level
            });
        }
    }

    return {
        gainXP,

        /** `attackerId` strikes `targetId`: damage, the run's tallies, and a death or kill. */
        attack(attackerId, targetId) {
            const as = Game.ECS.getComponent(attackerId, 'stats');
            const th = Game.ECS.getComponent(targetId, 'health');
            const td = Game.ECS.getComponent(targetId, 'descriptor');
            const ad = Game.ECS.getComponent(attackerId, 'descriptor');
            const tpos = Game.ECS.getComponent(targetId, 'position');
            if (!as || !th || !tpos) return;

            const dmg = randInt(3, 8) + Math.floor(Game.Effects.stat(attackerId, 'strength') / 3);
            const isCritical = Math.random() < 0.1;
            const finalDamage = Game.Effects.takeHit(targetId, isCritical ? Math.floor(dmg * 1.5) : dmg);
            if (finalDamage === null) return;

            th.hp -= finalDamage;

            Game.Events.emit('combat.damage', {
                attackerId,
                targetId,
                position: {x: tpos.x, y: tpos.y},
                amount: finalDamage,
                isCritical
            });

            // Track stats
            if (attackerId === Game.world.playerEid) {
                Game.Turn.noteAttack();
                Game.stats.totalDamageDealt += finalDamage;
                Game.stats.timesAttacked++;
            } else if (targetId === Game.world.playerEid) {
                Game.stats.totalDamageTaken += finalDamage;
            }

            const targetName = td ? td.name : 'enemy';
            const attackerName = ad ? ad.name : 'attacker';
            const critText = isCritical ? ' CRITICAL!' : '';
            addMessage(`Dealt ${finalDamage} damage to ${targetName}!${critText}`);

            if (th.hp <= 0) {
                addMessage(targetName + ' defeated!');

                if (targetId === Game.world.playerEid) {
                    Game.stats.deathCause = 'Combat';
                    Game.stats.killedBy = attackerName;
                    Game.stats.endTime = Date.now();
                    addMessage('You have died! Press R to restart.');
                    Game.Events.emit('player.death', {
                        attackerId,
                        attackerName,
                        targetId
                    });
                } else {
                    this.kill(targetId, attackerId);
                }
            }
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
        },

        /** Each live monster next to the player (and awake, or seeing them) strikes. */
        enemyAttacks() {
            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!ppos) return;
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (let i = 0; i < dirs.length; i++) {
                const nx = ppos.x + dirs[i][0];
                const ny = ppos.y + dirs[i][1];
                if (!inBounds(nx, ny)) continue;

                const ents = Game.ECS.getEntitiesAt(nx, ny);
                for (let j = 0; j < ents.length; j++) {
                    const eid = ents[j];
                    if (eid === Game.world.playerEid) continue;

                    const hp = Game.ECS.getComponent(eid, 'health');
                    if (!hp || hp.hp <= 0) continue;

                    const ai = Game.ECS.getComponent(eid, 'ai');
                    if (ai && !(ai.active || Game.Vision.canSeePlayer(eid))) continue;

                    this.attack(eid, Game.world.playerEid);
                }
            }
        }
    };
})();
