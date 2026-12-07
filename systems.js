/** =========================
 *  Game Systems Module - Updated AI for Random Slime Movement
 *  ========================= */

Game.Systems = (function() {
    'use strict';
    
    return {
        // Movement System
        Movement: {
            process() {
                const events = Game.ECS.drainEvents();
                for (let i = 0; i < events.length; i++) {
                    if (events[i].type === 'move') {
                        this.handleMove(events[i].entityId, events[i].toX, events[i].toY);
                    }
                }
            },
            
            handleMove(eid, toX, toY) {
                const pos = Game.ECS.getComponent(eid, 'position');
                if (!pos) return;
                if (eid === Game.world.playerEid && Game.world.overworldTransition) return;

                const playerOutdoors = eid === Game.world.playerEid && Game.state.area === 'overworld';
                const stepX = Math.sign(toX - pos.x);
                const stepY = Math.sign(toY - pos.y);

                if (playerOutdoors && Game.Areas.leaveOutdoors(toX, toY, stepX, stepY)) return;
                if (!inBounds(toX, toY)) {
                    if (eid === Game.world.playerEid) addMessage("Can't go that way!");
                    return;
                }
                if (!Game.world.grid[toY][toX].walkable) return;
                const fromX = pos.x;
                const fromY = pos.y;

                const at = Game.ECS.getEntitiesAt(toX, toY);
                for (let i = 0; i < at.length; i++) {
                    const tid = at[i];
                    if (tid === eid) continue;
                    const blocker = Game.ECS.getComponent(tid, 'blocker');
                    if (blocker && !blocker.passable) {
                        const th = Game.ECS.getComponent(tid, 'health');
                        if (th && th.hp > 0) {
                            Game.Systems.Combat.handleAttack(eid, tid);
                            return;
                        }
                    }
                }

                pos.x = toX;
                pos.y = toY;

                if (eid === Game.world.playerEid) {
                    Game.Items.pickupAt(toX, toY);
                    Game.Areas.arriveAt(toX, toY, fromX, fromY);
                }
            }
        },

        // Combat System
        Combat: {
            handleAttack(attackerId, targetId) {
                const as = Game.ECS.getComponent(attackerId, 'stats');
                const th = Game.ECS.getComponent(targetId, 'health');
                const td = Game.ECS.getComponent(targetId, 'descriptor');
                const ad = Game.ECS.getComponent(attackerId, 'descriptor');
                const tpos = Game.ECS.getComponent(targetId, 'position');
                if (!as || !th || !tpos) return;

                const dmg = randInt(3, 8) + Math.floor(as.strength / 3);
                const isCritical = Math.random() < 0.1;
                let finalDamage = isCritical ? Math.floor(dmg * 1.5) : dmg;

                if (targetId === Game.world.playerEid) {
                    const status = Game.ECS.getComponent(targetId, 'status');
                    if (status && status.wardingBoost > 0) {
                        addMessage('The ward turns the attack aside.');
                        return;
                    }
                    if (status && status.damageReductionBoost > 0) {
                        finalDamage = Math.max(1, Math.floor(finalDamage * (1 - (status.damageReductionPercent || 0.35))));
                    }
                }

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
                    Game.Systems.TurnProcessor.noteAttack();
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
                        this.onKill(targetId, attackerId);
                    }
                }
            },
            
            onKill(victimId, killerId) {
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
                    Game.Systems.Progression.gainXP(xv.xp); 
                }
                Game.ECS.destroyEntity(victimId);
            },
            
            processEnemyAttacks() {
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
                        if (ai && !(ai.active || Game.Systems.Vision.canSeePlayer(eid))) continue;

                        this.handleAttack(eid, Game.world.playerEid);
                    }
                }
            }
        },
        
        // AI System - UPDATED with random movement for slimes
        AI: {
            process() {
                const aiList = Game.ECS.getEntitiesWith(['ai', 'position', 'health']);
                const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
                
                for (let i = 0; i < aiList.length; i++) {
                    const eid = aiList[i];
                    const hp = Game.ECS.getComponent(eid, 'health');
                    if (!hp || hp.hp <= 0) continue;

                    const ai = Game.ECS.getComponent(eid, 'ai');
                    const pos = Game.ECS.getComponent(eid, 'position');
                    const desc = Game.ECS.getComponent(eid, 'descriptor');

                    // Check if this is a slime
                    const isSlime = desc && desc.name && desc.name.toLowerCase().includes('slime');

                    // Handle slime behavior (random movement) - slimes are always active
                    if (isSlime) {
                        // Move randomly every turn with 70% probability
                        if (Math.random() < 0.7) { // 70% chance to move each turn
                            const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                            const randomDir = directions[Math.floor(Math.random() * directions.length)];
                            const newX = pos.x + randomDir[0];
                            const newY = pos.y + randomDir[1];
                            
                            Game.ECS.postEvent({
                                type: 'move', 
                                entityId: eid, 
                                toX: newX, 
                                toY: newY
                            });
                        }
                        // Skip the rest of the AI logic for slimes
                        continue;
                    }

                    // Handle other monsters (chase behavior) - need to see player first
                    if (!ai.active) {
                        if (Game.Systems.Vision.canSeePlayer(eid)) {
                            ai.active = true;
                            ai.lastPlayerPos = {x: ppos.x, y: ppos.y};
                        }
                        continue;
                    }

                    if (Game.Systems.Vision.canSeePlayer(eid)) {
                        ai.lastPlayerPos = {x: ppos.x, y: ppos.y};
                    }

                    if (ai.lastPlayerPos) {
                        const tx = ai.lastPlayerPos.x, ty = ai.lastPlayerPos.y;
                        const dx = tx - pos.x, dy = ty - pos.y;
                        let mx = 0, my = 0;

                        if (Math.abs(dx) > Math.abs(dy)) mx = dx > 0 ? 1 : -1;
                        else if (dy !== 0)               my = dy > 0 ? 1 : -1;

                        if (mx !== 0 || my !== 0) {
                            Game.ECS.postEvent({type: 'move', entityId: eid, toX: pos.x + mx, toY: pos.y + my});
                        }
                    }
                }
            }
        },
        
        // Vision System
        Vision: {
            canSeePlayer(eid) {
                const mpos = Game.ECS.getComponent(eid, 'position');
                const v = Game.ECS.getComponent(eid, 'vision');
                const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
                if (!mpos || !v || !ppos) return false;
                const dx = ppos.x - mpos.x, dy = ppos.y - mpos.y;
                if (dx * dx + dy * dy > v.radius * v.radius) return false;
                const canSee = this.hasLineOfSight(mpos.x, mpos.y, ppos.x, ppos.y);
                if (canSee) Game.stats.timesSeen++;
                return canSee;
            },

            update(eid) {
                const pos = Game.ECS.getComponent(eid, 'position');
                const v = Game.ECS.getComponent(eid, 'vision');
                if (!pos || !v) return;
                v.visible.clear();
                v.visible.add(pos.x + ',' + pos.y);
                v.seen.add(pos.x + ',' + pos.y);
                const r = v.radius;
                for (let dy = -r; dy <= r; dy++) {
                    for (let dx = -r; dx <= r; dx++) {
                        if (dx === 0 && dy === 0) continue;
                        const tx = pos.x + dx, ty = pos.y + dy;
                        if (!inBounds(tx, ty) || dx * dx + dy * dy > r * r) continue;
                        if (this.hasLineOfSight(pos.x, pos.y, tx, ty)) {
                            v.visible.add(tx + ',' + ty);
                            v.seen.add(tx + ',' + ty);
                        }
                    }
                }
            },

            hasLineOfSight(x0, y0, x1, y1) {
                const pts = this.bresenhamLine(x0, y0, x1, y1);
                for (let i = 1; i < pts.length - 1; i++) {
                    const p = pts[i];
                    if (!inBounds(p.x, p.y)) return false;
                    if (Game.world.grid[p.y][p.x].opaque) return false;
                }
                return true;
            },

            bresenhamLine(x0, y0, x1, y1) {
                const pts = [];
                const dx = Math.abs(x1 - x0);
                const dy = Math.abs(y1 - y0);
                const sx = x0 < x1 ? 1 : -1;
                const sy = y0 < y1 ? 1 : -1;
                let err = dx - dy;
                let x = x0, y = y0;
                
                while (true) {
                    pts.push({x: x, y: y});
                    if (x === x1 && y === y1) break;
                    const e2 = 2 * err;
                    if (e2 > -dy) { err -= dy; x += sx; }
                    if (e2 < dx) { err += dx; y += sy; }
                }
                return pts;
            }
        },
        
        // Progression System
        Progression: {
            gainXP(amount) {
                const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
                const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
                if (!prog) return;

                const gained = Math.max(0, Math.floor((amount | 0) * (Game.state.xpMultiplier || 1)));
                prog.xp += gained;
                Game.stats.totalXpGained += gained;
                addMessage('Gained ' + gained + ' XP.');

                while (prog.xp >= prog.next) {
                    prog.xp -= prog.next;
                    prog.level += 1;
                    prog.next = Math.floor(prog.next * 1.5) + 10;

                    const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
                    const st = Game.ECS.getComponent(Game.world.playerEid, 'stats');
                    if (hp) {
                        const oldHp = hp.hp;
                        hp.maxHp += 10;
                        hp.hp = hp.maxHp;

                        if (ppos) {
                            Game.Events.emit('player.healed', {
                                entityId: Game.world.playerEid,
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
                        entityId: Game.world.playerEid,
                        position: ppos ? {x: ppos.x, y: ppos.y} : null,
                        level: prog.level
                    });
                }
            }
        },
        
        // Status Effects System
        StatusEffects: {
            update() {
                const st = Game.ECS.getComponent(Game.world.playerEid, 'status');
                const stats = Game.ECS.getComponent(Game.world.playerEid, 'stats');
                if (!st) return;
                
                if (st.lightBoost > 0) {
                    st.lightBoost--;
                    if (st.lightBoost === 0) {
                        const v = Game.ECS.getComponent(Game.world.playerEid, 'vision');
                        if (v) v.radius = v.baseRadius || v.radius;
                        addMessage('The bright light fades.');
                    }
                }
                if (st.speedBoost > 0) {
                    st.speedBoost--;
                    if (st.speedBoost === 0) {
                        addMessage('You return to normal speed.');
                    }
                }
                if (st.strengthBoost > 0) {
                    st.strengthBoost--;
                    if (st.strengthBoost === 0 && stats && st.strengthBonusAmount) {
                        stats.strength -= st.strengthBonusAmount;
                        addMessage('Your strength returns to normal.');
                        st.strengthBonusAmount = 0;
                    }
                }
                if (st.accuracyBoost > 0) {
                    st.accuracyBoost--;
                    if (st.accuracyBoost === 0 && stats && st.accuracyBonusAmount) {
                        stats.accuracy -= st.accuracyBonusAmount;
                        addMessage('Your focus softens.');
                        st.accuracyBonusAmount = 0;
                    }
                }
                if (st.evasionBoost > 0) {
                    st.evasionBoost--;
                    if (st.evasionBoost === 0 && stats) {
                        if (st.evasionBonusAmount) stats.evasion -= st.evasionBonusAmount;
                        if (st.agilityBonusAmount) stats.agility -= st.agilityBonusAmount;
                        addMessage('Your graceful edge fades.');
                        st.evasionBonusAmount = 0;
                        st.agilityBonusAmount = 0;
                    }
                }
                if (st.clarityBoost > 0) {
                    st.clarityBoost--;
                    if (st.clarityBoost === 0 && stats) {
                        if (st.clarityAccuracyAmount) stats.accuracy -= st.clarityAccuracyAmount;
                        if (st.clarityEvasionAmount) stats.evasion -= st.clarityEvasionAmount;
                        addMessage('Your clarity fades.');
                        st.clarityAccuracyAmount = 0;
                        st.clarityEvasionAmount = 0;
                    }
                }
                if (st.damageReductionBoost > 0) {
                    st.damageReductionBoost--;
                    if (st.damageReductionBoost === 0) {
                        addMessage('Your skin softens.');
                        st.damageReductionPercent = 0;
                    }
                }
                if (st.regenBoost > 0) {
                    const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
                    if (hp && hp.hp < hp.maxHp) {
                        const before = hp.hp;
                        hp.hp = Math.min(hp.maxHp, hp.hp + (st.regenAmount || 1));
                        Game.Events.emit('player.healed', {
                            entityId: Game.world.playerEid,
                            position: Game.ECS.getComponent(Game.world.playerEid, 'position'),
                            amount: hp.hp - before,
                            source: 'regen'
                        });
                    }
                    st.regenBoost--;
                    if (st.regenBoost === 0) {
                        addMessage('The mending warmth fades.');
                        st.regenAmount = 0;
                    }
                }
                if (st.tempMaxHpBoost > 0) {
                    st.tempMaxHpBoost--;
                    if (st.tempMaxHpBoost === 0) {
                        const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
                        if (hp && st.tempMaxHpAmount) {
                            hp.maxHp = Math.max(1, hp.maxHp - st.tempMaxHpAmount);
                            hp.hp = Math.min(hp.hp, hp.maxHp);
                            addMessage('The guardian force fades.');
                        }
                        st.tempMaxHpAmount = 0;
                    }
                }
                if (st.glassFuryBoost > 0) {
                    st.glassFuryBoost--;
                    if (st.glassFuryBoost === 0 && stats) {
                        if (st.glassFuryStrengthAmount) stats.strength -= st.glassFuryStrengthAmount;
                        if (st.glassFuryEvasionPenalty) stats.evasion += st.glassFuryEvasionPenalty;
                        addMessage('The glass fury shatters.');
                        st.glassFuryStrengthAmount = 0;
                        st.glassFuryEvasionPenalty = 0;
                    }
                }
                if (st.wardingBoost > 0) {
                    st.wardingBoost--;
                    if (st.wardingBoost === 0) {
                        addMessage('The ward fades.');
                    }
                }
            }
        },
        
        // Effects System
        Effects: {
            createExplosion(x, y, radius) {
                Game.effects.explosions.push({
                    x: x,
                    y: y,
                    radius: radius,
                    startTime: Date.now(),
                    duration: 600,
                    maxRadius: radius + 0.5
                });
            },
            
            update() {
                const now = Date.now();
                Game.effects.explosions = Game.effects.explosions.filter(function(explosion) {
                    return (now - explosion.startTime) < explosion.duration;
                });
            }
        },

        // Turn Processing System
        TurnProcessor: {
            // The turn under way: whether the player attacked (the monsters
            // don't strike back on that turn), whether they changed area (the
            // monsters there get no free hit on arrival), and their actions
            // so far with a speed boost.
            playerAttacked: false,
            changedArea: false,
            speedActions: 0,

            /** The player attacked this turn. */
            noteAttack() {
                this.playerAttacked = true;
            },

            /** The player moved to another area (a dungeon floor, or back outside) this turn. */
            noteAreaChange() {
                this.changedArea = true;
            },

            /** A new game: no turn under way. */
            reset() {
                this.playerAttacked = false;
                this.changedArea = false;
                this.speedActions = 0;
            },

            // One player action. With a speed boost the player acts twice
            // per turn: the first action returns true (the monsters wait),
            // the second runs the rest of the turn. Returns whether the
            // player gets another action before the monsters move.
            process() {
                this.playerAttacked = false;
                Game.Systems.Movement.process();

                const st = Game.ECS.getComponent(Game.world.playerEid, 'status');
                if (st && st.speedBoost > 0) {
                    this.speedActions++;
                    this.updateVision();
                    if (this.speedActions < 2) return true;
                }
                this.speedActions = 0;

                Game.Monsters.processAI();
                Game.Systems.Movement.process();
                this.updateVision();

                if (!this.playerAttacked && !this.changedArea) {
                    Game.Systems.Combat.processEnemyAttacks();
                }

                Game.Systems.StatusEffects.update();
                this.changedArea = false;
                Game.state.turnCount++;
                Game.Clock.advance();
                if (Game.Weather) Game.Weather.afterTurn();
                return false;
            },

            updateVision() {
                const seers = Game.ECS.getEntitiesWith(['vision', 'position']);
                for (let i = 0; i < seers.length; i++) {
                    Game.Systems.Vision.update(seers[i]);
                }
            }
        }
    };
})();
