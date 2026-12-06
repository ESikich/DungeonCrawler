/** =========================
 *  Item System - Modular Item Registry
 *  
 *  HOW TO ADD NEW ITEMS:
 *  1. Add to ItemRegistry below, OR
 *  2. Use helper functions + registerItem() for common patterns:
 *     
 *     // Healing potions
 *     registerItem('superHeal', ItemHelpers.healingPotion('Super Potion', 75, 'gold', 'epic'));
 *     
 *     // Temporary boosts
 *     registerItem('ultraSpeed', ItemHelpers.definePotion({
 *         name: 'Ultra Speed', color: 'white', rarity: 'epic',
 *         desc: 'Move faster for 20 turns.', effect: 'tempBoost',
 *         boostType: 'speed', bonus: 5, turns: 20
 *     }));
 *     
 *     // Permanent upgrades  
 *     registerItem('heartStone', ItemHelpers.permanentUpgrade('Heart Stone', 'health', 25, '♥', 'pink', 'epic'));
 *     
 *     // Explosives
 *     registerItem('nuke', ItemHelpers.explosive('Nuclear Bomb', 50, 3, 'yellow', 'epic'));
 *  
 *  3. For custom effects, add to ItemEffects object and reference in item definition
 *  ========================= */

// Item Effect Handlers - Add new effects here
const ItemEffects = {
    // Healing effects
    heal(item, playerEid) {
        const hp = Game.ECS.getComponent(playerEid, 'health');
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!hp) return false;
        
        const before = hp.hp;
        hp.hp = clamp(hp.hp + (item.amount || 0), 0, hp.maxHp);
        const healed = hp.hp - before;

        if (ppos && healed > 0) {
            Game.Events.emit('player.healed', {
                entityId: playerEid,
                position: {x: ppos.x, y: ppos.y},
                amount: healed,
                source: 'item'
            });
        }

        addMessage('You quaff the potion (+' + healed + ' HP).');
        Game.stats.potionsUsed++;
        return true;
    },

    // Temporary stat boosts
    tempBoost(item, playerEid) {
        const status = this.ensureStatus(playerEid);
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        const stats = Game.ECS.getComponent(playerEid, 'stats');
        const hp = Game.ECS.getComponent(playerEid, 'health');
        const turns = item.turns || 15;
        const bonus = item.bonus || 3;
        
        switch (item.boostType) {
            case 'speed':
                status.speedBoost = turns;
                addMessage('You feel much faster! (Extra action every other turn for ' + turns + ' turns)');
                if (ppos) {
                    Game.Events.emit('item.tempBoostApplied', {
                        entityId: playerEid,
                        position: {x: ppos.x, y: ppos.y},
                        boostType: item.boostType,
                        turns
                    });
                }
                break;
            case 'strength':
                if (stats) {
                    status.strengthBoost = turns;
                    status.strengthBonusAmount = bonus;
                    stats.strength += bonus;
                    addMessage('You feel stronger! (+' + bonus + ' STR for ' + turns + ' turns)');
                    if (ppos) {
                        Game.Events.emit('item.tempBoostApplied', {
                            entityId: playerEid,
                            position: {x: ppos.x, y: ppos.y},
                            boostType: item.boostType,
                            turns
                        });
                    }
                }
                break;
            case 'accuracy':
                if (stats) {
                    status.accuracyBoost = turns;
                    status.accuracyBonusAmount = bonus;
                    stats.accuracy += bonus;
                    addMessage('Your focus sharpens! (+' + bonus + ' ACC for ' + turns + ' turns)');
                    this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                }
                break;
            case 'evasion':
                if (stats) {
                    const agilityBonus = item.agilityBonus || 0;
                    status.evasionBoost = turns;
                    status.evasionBonusAmount = bonus;
                    status.agilityBonusAmount = agilityBonus;
                    stats.evasion += bonus;
                    stats.agility += agilityBonus;
                    addMessage('You move with sudden grace! (+' + bonus + ' EVA for ' + turns + ' turns)');
                    this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                }
                break;
            case 'clarity':
                if (stats) {
                    status.clarityBoost = turns;
                    status.clarityAccuracyAmount = item.accuracyBonus || bonus;
                    status.clarityEvasionAmount = item.evasionBonus || bonus;
                    stats.accuracy += status.clarityAccuracyAmount;
                    stats.evasion += status.clarityEvasionAmount;
                    addMessage('Your senses clear! (+' + status.clarityAccuracyAmount + ' ACC, +' + status.clarityEvasionAmount + ' EVA for ' + turns + ' turns)');
                    this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                }
                break;
            case 'damageReduction':
                status.damageReductionBoost = turns;
                status.damageReductionPercent = item.reduction || 0.35;
                addMessage('Your skin hardens like iron! (damage reduced for ' + turns + ' turns)');
                this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                break;
            case 'regen':
                status.regenBoost = turns;
                status.regenAmount = item.regenAmount || bonus;
                addMessage('Mending warmth spreads through you. (healing over ' + turns + ' turns)');
                this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                break;
            case 'maxHealth':
                if (hp) {
                    status.tempMaxHpBoost = turns;
                    status.tempMaxHpAmount = bonus;
                    hp.maxHp += bonus;
                    hp.hp += bonus;
                    addMessage('A guardian force bolsters you! (+' + bonus + ' max HP for ' + turns + ' turns)');
                    this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                }
                break;
            case 'glassFury':
                if (stats) {
                    const evasionPenalty = item.evasionPenalty || 0;
                    status.glassFuryBoost = turns;
                    status.glassFuryStrengthAmount = bonus;
                    status.glassFuryEvasionPenalty = evasionPenalty;
                    stats.strength += bonus;
                    stats.evasion -= evasionPenalty;
                    addMessage('Fury floods your limbs! (+' + bonus + ' STR, -' + evasionPenalty + ' EVA for ' + turns + ' turns)');
                    this.emitTempBoost(playerEid, ppos, item.boostType, turns);
                }
                break;
            case 'light':
                const vision = Game.ECS.getComponent(playerEid, 'vision');
                if (vision) {
                    vision.radius = (vision.baseRadius || vision.radius) + bonus;
                    status.lightBoost = turns;
                    addMessage('A brilliant light surrounds you! (+' + bonus + ' vision for ' + turns + ' turns)');
                    if (ppos) {
                        Game.Events.emit('item.tempBoostApplied', {
                            entityId: playerEid,
                            position: {x: ppos.x, y: ppos.y},
                            boostType: item.boostType,
                            turns
                        });
                    }
                }
                break;
        }
        
        // Track usage based on item kind
        if (item.kind === 'scroll') {
            Game.stats.scrollsUsed++;
        } else {
            Game.stats.potionsUsed++;
        }
        
        return true;
    },

    utility(item, playerEid) {
        switch (item.utilityType) {
            case 'mapping':
                return this.mapFloor(playerEid);
            case 'detection':
                return this.detectNearby(playerEid, item.radius || 8);
            case 'blink':
                return this.blink(playerEid, item.radius || 6);
            case 'silence':
                return this.silenceNearby(playerEid, item.radius || 5, item.turns || 8);
            case 'warding':
                return this.wardPlayer(playerEid, item.radius || 1, item.turns || 5);
            case 'antidote':
                return this.cleanse(playerEid);
        }
        return false;
    },

    // Permanent upgrades
    permanentBoost(item, playerEid) {
        const bonus = item.bonus || 1;
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        
        switch (item.boostType) {
            case 'vision':
                const vision = Game.ECS.getComponent(playerEid, 'vision');
                if (vision) {
                    vision.radius += bonus;
                    vision.baseRadius = vision.radius;
                    addMessage('Your vision expands permanently! (+' + bonus + ' vision radius)');
                    if (ppos) {
                        Game.Events.emit('item.permanentBoostApplied', {
                            entityId: playerEid,
                            position: {x: ppos.x, y: ppos.y},
                            boostType: item.boostType
                        });
                    }
                    return true;
                }
                break;
            case 'health':
                const hp = Game.ECS.getComponent(playerEid, 'health');
                if (hp) {
                    hp.maxHp += bonus;
                    hp.hp += bonus;
                    addMessage('You feel more resilient! (+' + bonus + ' max HP)');
                    if (ppos) {
                        Game.Events.emit('item.permanentBoostApplied', {
                            entityId: playerEid,
                            position: {x: ppos.x, y: ppos.y},
                            boostType: item.boostType,
                            amount: bonus
                        });
                    }
                    return true;
                }
                break;
            case 'strength':
                const stats = Game.ECS.getComponent(playerEid, 'stats');
                if (stats) {
                    stats.strength += bonus;
                    addMessage('You feel permanently stronger! (+' + bonus + ' STR)');
                    if (ppos) {
                        Game.Events.emit('item.permanentBoostApplied', {
                            entityId: playerEid,
                            position: {x: ppos.x, y: ppos.y},
                            boostType: item.boostType
                        });
                    }
                    return true;
                }
                break;
            case 'agility':
                const agilityStats = Game.ECS.getComponent(playerEid, 'stats');
                if (agilityStats) {
                    agilityStats.agility += bonus;
                    agilityStats.evasion += bonus;
                    addMessage('You feel permanently lighter on your feet! (+' + bonus + ' AGI/EVA)');
                    if (ppos) {
                        Game.Events.emit('item.permanentBoostApplied', {
                            entityId: playerEid,
                            position: {x: ppos.x, y: ppos.y},
                            boostType: item.boostType
                        });
                    }
                    return true;
                }
                break;
            case 'goldBonus':
                Game.state.goldMultiplier = (Game.state.goldMultiplier || 1) + bonus;
                addMessage('Gold glints brighter in your eyes. (bonus gold from pickups)');
                if (ppos) {
                    Game.Events.emit('item.permanentBoostApplied', {
                        entityId: playerEid,
                        position: {x: ppos.x, y: ppos.y},
                        boostType: item.boostType
                    });
                }
                return true;
            case 'xpBonus':
                Game.state.xpMultiplier = (Game.state.xpMultiplier || 1) + bonus;
                addMessage('Old lessons settle into your bones. (bonus XP gained)');
                if (ppos) {
                    Game.Events.emit('item.permanentBoostApplied', {
                        entityId: playerEid,
                        position: {x: ppos.x, y: ppos.y},
                        boostType: item.boostType
                    });
                }
                return true;
        }
        return false;
    },

    // Explosive items
    bomb(item, playerEid) {
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!ppos) return false;
        
        const rad = item.radius || 1;
        const dmg = item.damage || 15;
        let hit = 0;
        
        // Create explosion visual effect
        Game.Systems.Effects.createExplosion(ppos.x, ppos.y, rad);
        Game.Events.emit('item.bombUsed', {
            entityId: playerEid,
            position: {x: ppos.x, y: ppos.y},
            radius: rad
        });
        
        for (let dy = -rad; dy <= rad; dy++) {
            for (let dx = -rad; dx <= rad; dx++) {
                if (dx === 0 && dy === 0) continue;
                const tx = ppos.x + dx, ty = ppos.y + dy;
                if (!inBounds(tx, ty)) continue;
                const ents = Game.ECS.getEntitiesAt(tx, ty);
                for (let e = 0; e < ents.length; e++) {
                    const eid = ents[e];
                    if (eid === playerEid) continue;
                    const th = Game.ECS.getComponent(eid, 'health');
                    const td = Game.ECS.getComponent(eid, 'descriptor');
                    if (th && th.hp > 0) {
                        th.hp -= dmg; 
                        hit++;
                        Game.stats.totalDamageDealt += dmg;
                        Game.Events.emit('combat.damage', {
                            attackerId: playerEid,
                            targetId: eid,
                            position: {x: tx, y: ty},
                            amount: dmg,
                            isCritical: false,
                            source: 'bomb'
                        });
                        addMessage('The bomb hits ' + (td ? td.name : 'enemy') + ' for ' + dmg + '!');
                        if (th.hp <= 0) { 
                            addMessage((td ? td.name : 'enemy') + ' defeated!'); 
                            Game.Systems.Combat.onKill(eid, playerEid); 
                        }
                    }
                }
            }
        }
        if (hit > 0) { 
            Game.state.playerAttackedThisTurn = true; 
            addMessage('The explosion hits ' + hit + ' enemies!');
        } else { 
            addMessage('The bomb fizzles harmlessly.'); 
        }
        Game.stats.bombsUsed++;
        return true;
    },

    // Gold collection
    gold(item, playerEid) {
        // Gold is handled in pickupItemsAt, not here
        return false;
    },

    emitTempBoost(playerEid, ppos, boostType, turns) {
        if (!ppos) return;
        Game.Events.emit('item.tempBoostApplied', {
            entityId: playerEid,
            position: {x: ppos.x, y: ppos.y},
            boostType,
            turns
        });
    },

    mapFloor(playerEid) {
        const vision = Game.ECS.getComponent(playerEid, 'vision');
        if (!vision) return false;

        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                if (Game.world.dungeonGrid[y][x].walkable) {
                    vision.seen.add(x + ',' + y);
                }
            }
        }
        addMessage('The floor etches itself into your memory.');
        Game.stats.scrollsUsed++;
        return true;
    },

    detectNearby(playerEid, radius) {
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!ppos) return false;

        let monsterCount = 0;
        let itemCount = 0;
        const entities = Game.ECS.getEntitiesWith(['position']);
        for (const eid of entities) {
            if (eid === playerEid) continue;
            const pos = Game.ECS.getComponent(eid, 'position');
            const dist = Math.abs(pos.x - ppos.x) + Math.abs(pos.y - ppos.y);
            if (dist > radius) continue;
            if (Game.ECS.getComponent(eid, 'health')) monsterCount++;
            if (Game.ECS.getComponent(eid, 'item')) itemCount++;
        }
        addMessage('You sense ' + monsterCount + ' foes and ' + itemCount + ' items nearby.');
        Game.stats.scrollsUsed++;
        return true;
    },

    blink(playerEid, radius) {
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!ppos) return false;

        const candidates = [];
        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                const x = ppos.x + dx;
                const y = ppos.y + dy;
                if (!inBounds(x, y) || !Game.world.dungeonGrid[y][x].walkable) continue;
                if (Game.ECS.getEntitiesAt(x, y).some(eid => {
                    const blocker = Game.ECS.getComponent(eid, 'blocker');
                    return blocker && !blocker.passable;
                })) continue;
                candidates.push({x, y});
            }
        }

        if (candidates.length === 0) {
            addMessage('The blink magic sputters out.');
            return false;
        }

        const target = candidates[randInt(0, candidates.length - 1)];
        ppos.x = target.x;
        ppos.y = target.y;
        Game.Systems.Vision.update(playerEid);
        addMessage('Space folds around you.');
        Game.stats.scrollsUsed++;
        return true;
    },

    silenceNearby(playerEid, radius, turns) {
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!ppos) return false;

        let silenced = 0;
        const aiList = Game.ECS.getEntitiesWith(['ai', 'position']);
        for (const eid of aiList) {
            const pos = Game.ECS.getComponent(eid, 'position');
            const dist = Math.abs(pos.x - ppos.x) + Math.abs(pos.y - ppos.y);
            if (dist <= radius) {
                const ai = Game.ECS.getComponent(eid, 'ai');
                ai.active = false;
                ai.silenced = turns;
                silenced++;
            }
        }
        addMessage('A hush falls over ' + silenced + ' nearby foes.');
        Game.stats.scrollsUsed++;
        return true;
    },

    wardPlayer(playerEid, radius, turns) {
        const status = this.ensureStatus(playerEid);
        const ppos = Game.ECS.getComponent(playerEid, 'position');
        if (!ppos) return false;

        status.wardingBoost = turns;
        const dirs = [[1,0], [-1,0], [0,1], [0,-1]];
        let pushed = 0;
        for (const dir of dirs) {
            const x = ppos.x + dir[0];
            const y = ppos.y + dir[1];
            const tx = ppos.x + dir[0] * (radius + 1);
            const ty = ppos.y + dir[1] * (radius + 1);
            if (!inBounds(x, y) || !inBounds(tx, ty) || !Game.world.dungeonGrid[ty][tx].walkable) continue;
            const ents = Game.ECS.getEntitiesAt(x, y);
            for (const eid of ents) {
                if (eid === playerEid || !Game.ECS.getComponent(eid, 'health')) continue;
                const pos = Game.ECS.getComponent(eid, 'position');
                pos.x = tx;
                pos.y = ty;
                pushed++;
            }
        }
        addMessage('A warding pulse pushes back ' + pushed + ' foes.');
        Game.stats.scrollsUsed++;
        return true;
    },

    cleanse(playerEid) {
        const status = this.ensureStatus(playerEid);
        status.poisoned = 0;
        status.bleeding = 0;
        status.silenced = 0;
        addMessage('You feel cleansed.');
        Game.stats.potionsUsed++;
        return true;
    },

    // The bedroll does two things. At night, camped by water and a tree or
    // rock, sleep until dawn. In the day, in rain, snow or thunder, shelter
    // under a tree until it clears (or night falls).
    sleep(item, playerEid) {
        if (Game.state.area !== 'overworld') {
            addMessage("You can't camp down here! Head back outside.");
            return false;
        }
        const pos = Game.ECS.getComponent(playerEid, 'position');
        const spot = pos ? campSiteAt(pos.x, pos.y) : {tree: false, rock: false, water: false};
        const night = Game.Clock.isNight();
        const stormy = !night && Game.Weather && Game.Weather.isStormy();

        if (!night && !stormy) {
            addMessage("It's still daytime! Your bedroll is for nighttime, or for hiding from storms.");
            return false;
        }
        if (night && !(spot.water && (spot.tree || spot.rock))) {
            const find = !spot.water && !(spot.tree || spot.rock) ? 'water and a tree or rock'
                : (!spot.water ? 'water' : 'a tree or rock');
            addMessage('To camp, you need WATER and a TREE or ROCK right next to you. Go find ' + find + '!');
            return false;
        }
        if (stormy && !spot.tree) {
            const what = Game.Weather.precipType() || 'storm';
            addMessage('Stand right next to a TREE to take shelter from the ' + (what === 'mix' ? 'sleet' : what) + '!');
            return false;
        }
        const vision = Game.ECS.getComponent(playerEid, 'vision');
        const threat = Game.ECS.getEntitiesWith(['ai', 'position']).some(function(eid) {
            const p = Game.ECS.getComponent(eid, 'position');
            const hp = Game.ECS.getComponent(eid, 'health');
            return (!hp || hp.hp > 0) && (!vision || vision.visible.has(p.x + ',' + p.y));
        });
        if (threat) {
            addMessage('Too dangerous! Monsters are close by.');
            return false;
        }
        const kind = night ? 'night' : 'shelter';
        const minutes = Game.Clock.startSleep(Date.now(), kind);
        const hp = Game.ECS.getComponent(playerEid, 'health');
        Game.state.sleep.missingHp = hp ? Math.max(0, hp.maxHp - hp.hp) : 0;
        Game.state.sleep.healed = 0;
        addMessage(night ? 'You roll out your bedroll and snuggle in...'
            : 'You curl up under the tree and wait for the storm to pass...');
        Game.Events.emit('player.sleepStarted', {entityId: playerEid, minutes, kind});
        return true;
    },

    // Beside water, the fishing pole takes you down to the shore (see
    // Game.Forest.enterShore). Fishing itself isn't in yet.
    fish(item, playerEid) {
        if (Game.state.area !== 'overworld') {
            addMessage('Stand right next to WATER to fish!');
            return false;
        }
        if (Game.Forest && Game.Forest.atShore()) {
            // Pick where to cast (see Game.Controller.handleCastInput).
            const target = Game.Fishing && Game.Fishing.startTarget();
            if (!target) {
                addMessage('Stand within ' + Game.Fishing.RANGE + ' steps of the water to cast!');
                return false;
            }
            Game.state.cast = target;
            Game.state.uiMode = 'cast';
            return true;
        }
        const pos = Game.ECS.getComponent(playerEid, 'position');
        const dir = pos && waterDirectionFrom(pos.x, pos.y);
        if (!dir) {
            addMessage('Stand right next to WATER to fish!');
            return false;
        }
        if (!Game.Forest || !Game.Forest.enterShore(dir.x, dir.y, dir.tile)) {
            addMessage("You cast your line... but nothing's biting yet.");
            return false;
        }
        return true;
    },

    // The tackle box: pick a rig, or gather bait (see Game.Tackle).
    tackle(item, playerEid) {
        if (!Game.Tackle) return false;
        Game.state.uiMode = 'tackle';
        return true;
    },

    // A stack of fish fillets (see Game.Fishing): eat a serving to heal.
    // The stack stays until the last of it is eaten.
    eat(item, playerEid) {
        const hp = Game.ECS.getComponent(playerEid, 'health');
        if (!hp || !Game.Fishing) return false;
        const meal = Game.Fishing.eatFillets(item);
        const before = hp.hp;
        hp.hp = clamp(hp.hp + meal.heal, 0, hp.maxHp);
        const healed = hp.hp - before;
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (pos && healed > 0) {
            Game.Events.emit('player.healed', {entityId: playerEid, position: {x: pos.x, y: pos.y}, amount: healed, source: 'fish'});
        }
        item.reusable = meal.left > 0;
        const amount = meal.lb < 1 ? Math.max(1, Math.round(meal.lb * 16)) + ' oz' : meal.lb.toFixed(1) + ' lb';
        const left = meal.left > 0 ? ' ' + (meal.left < 1 ? Math.max(1, Math.round(meal.left * 16)) + ' oz' : meal.left.toFixed(1) + ' lb') + ' left.' : ' That was the last of it.';
        const kind = ((Game.Fishing.BY_ID[item.species] || {}).name || 'fish').toLowerCase();
        addMessage((item.raw ? 'You eat ' + amount + ' of raw ' + kind : 'You cook and eat ' + amount + ' of ' + kind) + ' (+' + healed + ' HP).' + left);
        return true;
    },

    // Helper to ensure status component exists
    ensureStatus(playerEid) {
        let status = Game.ECS.getComponent(playerEid, 'status');
        if (!status) {
            status = {
                lightBoost: 0,
                speedBoost: 0,
                strengthBoost: 0,
                accuracyBoost: 0,
                evasionBoost: 0,
                clarityBoost: 0,
                damageReductionBoost: 0,
                regenBoost: 0,
                tempMaxHpBoost: 0,
                glassFuryBoost: 0,
                wardingBoost: 0
            };
            Game.ECS.addComponent(playerEid, 'status', status);
        }
        return status;
    }
};

// Helper functions to easily create consistent item classes
const ItemHelpers = {
    definePotion(options) {
        return Object.assign({
            kind: 'potion',
            glyph: '!',
            rarity: 'common',
            color: 'purple'
        }, options);
    },

    defineElixir(options) {
        return Object.assign({
            kind: 'elixir',
            glyph: '!',
            rarity: 'rare',
            color: 'orange'
        }, options);
    },

    defineScroll(options) {
        return Object.assign({
            kind: 'scroll',
            glyph: '?',
            rarity: 'common',
            color: 'yellow'
        }, options);
    },

    defineRelic(options) {
        return Object.assign({
            kind: 'relic',
            glyph: 'o',
            rarity: 'epic',
            color: 'blue',
            effect: 'permanentBoost'
        }, options);
    },

    defineBomb(options) {
        return Object.assign({
            kind: 'bomb',
            glyph: '*',
            rarity: 'common',
            color: 'red',
            effect: 'bomb'
        }, options);
    },

    defineGold(options) {
        return Object.assign({
            kind: 'gold',
            name: 'Gold Coins',
            glyph: '$',
            color: 'gold',
            rarity: 'common',
            desc: 'Shiny gold coins.',
            effect: 'gold'
        }, options);
    },

    healingPotion(name, amount, color = 'purple', rarity = 'common') {
        return this.definePotion({
            name,
            color,
            rarity,
            desc: `Restore ${amount} HP.`,
            effect: 'heal',
            amount
        });
    },

    tempBoostItem(name, boostType, bonus, turns, glyph = '!', color = 'cyan', rarity = 'rare') {
        const descriptions = {
            speed: `Move faster for ${turns} turns.`,
            strength: `+${bonus} STR for ${turns} turns.`,
            light: `Boost vision radius for ${turns} turns.`
        };
        const define = glyph === '?' ? this.defineScroll : this.definePotion;

        return define.call(this, {
            name,
            glyph,
            color,
            rarity,
            desc: descriptions[boostType] || `Boost ${boostType} for ${turns} turns.`,
            effect: 'tempBoost',
            boostType,
            bonus,
            turns
        });
    },

    permanentUpgrade(name, boostType, bonus, glyph = 'o', color = 'blue', rarity = 'epic') {
        const descriptions = {
            vision: `Permanently increases vision by ${bonus}.`,
            health: `Permanently increases max HP by ${bonus}.`,
            strength: `Permanently increases strength by ${bonus}.`
        };

        return this.defineRelic({
            name,
            glyph,
            color,
            rarity,
            desc: descriptions[boostType] || `Permanently boost ${boostType} by ${bonus}.`,
            boostType,
            bonus
        });
    },

    explosive(name, damage, radius, color = 'red', rarity = 'common') {
        return this.defineBomb({
            name,
            color,
            rarity,
            desc: `Explodes, dealing ${damage} damage in ${radius} tile radius.`,
            damage,
            radius
        });
    }
};

// Item Registry - Add new items here!
const ItemRegistry = {
    // === POTIONS ===
    'potion': ItemHelpers.healingPotion('Healing Potion', 25, 'purple', 'common'),
    'minorHeal': ItemHelpers.healingPotion('Minor Healing Potion', 15, 'pink', 'common'),
    'megaHeal': ItemHelpers.healingPotion('Greater Healing Potion', 50, 'red', 'rare'),
    'speed': ItemHelpers.definePotion({
        name: 'Speed Potion',
        color: 'cyan',
        rarity: 'rare',
        desc: 'Move faster - enemies act less frequently for 15 turns.',
        effect: 'tempBoost',
        boostType: 'speed',
        bonus: 3,
        turns: 15
    }),
    'ironSkin': ItemHelpers.definePotion({
        name: 'Iron Skin Potion',
        color: 'gray',
        rarity: 'rare',
        desc: 'Reduce incoming damage for 10 turns.',
        effect: 'tempBoost',
        boostType: 'damageReduction',
        reduction: 0.35,
        turns: 10
    }),
    'fleetfoot': ItemHelpers.definePotion({
        name: 'Fleetfoot Potion',
        color: 'white',
        rarity: 'rare',
        desc: 'Move faster for 8 turns.',
        effect: 'tempBoost',
        boostType: 'speed',
        bonus: 4,
        turns: 8
    }),
    'clarity': ItemHelpers.definePotion({
        name: 'Clarity Potion',
        color: 'blue',
        rarity: 'rare',
        desc: '+2 ACC and +2 EVA for 18 turns.',
        effect: 'tempBoost',
        boostType: 'clarity',
        accuracyBonus: 2,
        evasionBonus: 2,
        turns: 18
    }),
    'antidote': ItemHelpers.definePotion({
        name: 'Antidote Potion',
        color: 'green',
        rarity: 'common',
        desc: 'Cleanses harmful status effects.',
        effect: 'utility',
        utilityType: 'antidote'
    }),
    'mending': ItemHelpers.definePotion({
        name: 'Mending Potion',
        color: 'pink',
        rarity: 'rare',
        desc: 'Regain 3 HP per turn for 8 turns.',
        effect: 'tempBoost',
        boostType: 'regen',
        regenAmount: 3,
        bonus: 3,
        turns: 8
    }),

    // === ELIXIRS ===
    'strength': ItemHelpers.defineElixir({
        name: 'Strength Elixir',
        desc: '+5 STR for 20 turns.',
        effect: 'tempBoost',
        boostType: 'strength',
        bonus: 5,
        turns: 20
    }),
    'berserkerRage': ItemHelpers.defineElixir({
        name: 'Berserker Rage',
        color: 'darkred',
        desc: '+8 STR for 12 turns.',
        effect: 'tempBoost',
        boostType: 'strength',
        bonus: 8,
        turns: 12
    }),
    'focusElixir': ItemHelpers.defineElixir({
        name: 'Elixir of Focus',
        color: 'blue',
        desc: '+3 ACC for 20 turns.',
        effect: 'tempBoost',
        boostType: 'accuracy',
        bonus: 3,
        turns: 20
    }),
    'graceElixir': ItemHelpers.defineElixir({
        name: 'Elixir of Grace',
        color: 'cyan',
        desc: '+3 EVA and +1 AGI for 20 turns.',
        effect: 'tempBoost',
        boostType: 'evasion',
        bonus: 3,
        agilityBonus: 1,
        turns: 20
    }),
    'titanElixir': ItemHelpers.defineElixir({
        name: 'Titan Elixir',
        color: 'red',
        rarity: 'epic',
        desc: '+10 STR for 8 turns.',
        effect: 'tempBoost',
        boostType: 'strength',
        bonus: 10,
        turns: 8
    }),
    'guardianElixir': ItemHelpers.defineElixir({
        name: 'Guardian Elixir',
        color: 'green',
        rarity: 'rare',
        desc: '+20 max HP for 16 turns.',
        effect: 'tempBoost',
        boostType: 'maxHealth',
        bonus: 20,
        turns: 16
    }),
    'glassFury': ItemHelpers.defineElixir({
        name: 'Glass Fury Elixir',
        color: 'purple',
        rarity: 'epic',
        desc: '+12 STR but -3 EVA for 10 turns.',
        effect: 'tempBoost',
        boostType: 'glassFury',
        bonus: 12,
        evasionPenalty: 3,
        turns: 10
    }),

    // === SCROLLS ===
    'scroll': ItemHelpers.defineScroll({
        name: 'Scroll of Light',
        desc: 'Boost vision radius temporarily.',
        effect: 'tempBoost',
        boostType: 'light',
        bonus: 3,
        turns: 20
    }),
    'scrollGreaterLight': ItemHelpers.defineScroll({
        name: 'Scroll of Greater Light',
        color: 'gold',
        rarity: 'rare',
        desc: 'Greatly boost vision radius temporarily.',
        effect: 'tempBoost',
        boostType: 'light',
        bonus: 5,
        turns: 25
    }),
    'scrollHaste': ItemHelpers.defineScroll({
        name: 'Scroll of Haste',
        color: 'cyan',
        rarity: 'rare',
        desc: 'Move much faster for 10 turns.',
        effect: 'tempBoost',
        boostType: 'speed',
        bonus: 3,
        turns: 10
    }),
    'scrollMapping': ItemHelpers.defineScroll({
        name: 'Scroll of Mapping',
        color: 'white',
        rarity: 'rare',
        desc: 'Reveal the current floor layout.',
        effect: 'utility',
        utilityType: 'mapping'
    }),
    'scrollDetection': ItemHelpers.defineScroll({
        name: 'Scroll of Detection',
        color: 'orange',
        rarity: 'rare',
        desc: 'Sense nearby foes and items.',
        effect: 'utility',
        utilityType: 'detection',
        radius: 8
    }),
    'scrollBlink': ItemHelpers.defineScroll({
        name: 'Scroll of Blink',
        color: 'purple',
        rarity: 'rare',
        desc: 'Teleport a short distance.',
        effect: 'utility',
        utilityType: 'blink',
        radius: 6
    }),
    'scrollSilence': ItemHelpers.defineScroll({
        name: 'Scroll of Silence',
        color: 'gray',
        rarity: 'rare',
        desc: 'Quiet nearby foes for 8 turns.',
        effect: 'utility',
        utilityType: 'silence',
        radius: 5,
        turns: 8
    }),
    'scrollWarding': ItemHelpers.defineScroll({
        name: 'Scroll of Warding',
        color: 'gold',
        rarity: 'epic',
        desc: 'Push adjacent foes back and block attacks briefly.',
        effect: 'utility',
        utilityType: 'warding',
        radius: 1,
        turns: 5
    }),

    // === RELICS ===
    'vitality': ItemHelpers.permanentUpgrade('Vitality Relic', 'health', 15, 'o', 'green', 'epic'),
    'vision': ItemHelpers.permanentUpgrade('Vision Orb', 'vision', 1, 'o', 'blue', 'epic'),
    'powerStone': ItemHelpers.permanentUpgrade('Power Stone', 'strength', 2, '*', 'red', 'epic'),
    'eyeOfTruth': ItemHelpers.permanentUpgrade('Eye of Truth', 'vision', 2, 'E', 'silver', 'epic'),
    'heartRelic': ItemHelpers.permanentUpgrade('Heart Relic', 'health', 25, 'o', 'pink', 'epic'),
    'lensRelic': ItemHelpers.permanentUpgrade('Lens Relic', 'vision', 2, 'o', 'cyan', 'epic'),
    'bladeRelic': ItemHelpers.permanentUpgrade('Blade Relic', 'strength', 3, '/', 'red', 'epic'),
    'featherRelic': ItemHelpers.permanentUpgrade('Feather Relic', 'agility', 2, 'o', 'white', 'epic'),
    'coinRelic': ItemHelpers.defineRelic({
        name: 'Coin Relic',
        glyph: '$',
        color: 'gold',
        desc: 'Permanently increases gold pickups by 25%.',
        boostType: 'goldBonus',
        bonus: 0.25
    }),
    'scholarRelic': ItemHelpers.defineRelic({
        name: 'Scholar Relic',
        glyph: 'o',
        color: 'blue',
        desc: 'Permanently increases XP gained by 25%.',
        boostType: 'xpBonus',
        bonus: 0.25
    }),

    // === EXPLOSIVES ===
    'bomb': ItemHelpers.explosive('Bomb', 18, 1, 'red', 'common'),
    'bigBomb': ItemHelpers.explosive('Greater Bomb', 25, 2, 'orange', 'rare'),

    // === GEAR (kept after use) ===
    'bedroll': {
        kind: 'gear',
        name: 'Bedroll',
        glyph: '=',
        color: 'green',
        sprite: 'bedroll',
        rarity: 'common',
        desc: 'Sleep safely through the night, or rest until a storm passes.',
        // A general welcome only: the rules (where you can camp, when it
        // works) are learned from the messages when you try to use it.
        notice: {
            title: 'You found a Bedroll!',
            lines: [
                'Nighttime is dangerous out here, and',
                'storms can be rough too.',
                '',
                'Your bedroll can help! Use it to sleep',
                'safely through the night, or to rest',
                'until a storm passes.',
                '',
                'Not every place is a good spot.',
                'Try it out and see!',
                '',
                'Press I to open your bag, pick the',
                'bedroll, and press Enter.'
            ]
        },
        effect: 'sleep',
        reusable: true
    },
    // Left on the shore near the player during their first night's sleep
    // (see deliverFishingPole).
    'fishingPole': {
        kind: 'gear',
        name: 'Fishing Pole',
        glyph: '/',
        color: 'brown',
        sprite: 'fishing_pole',
        rarity: 'common',
        desc: 'A simple pole and line, left on the shore overnight.',
        notice: {
            title: 'You found a Fishing Pole!',
            lines: [
                'Someone left it on the shore',
                'while you were sleeping.',
                '',
                'Stand next to water and use it',
                'to head down to the shore. Use it',
                'again there to cast: pick a spot',
                'in the water up to 4 steps away.'
            ]
        },
        effect: 'fish',
        reusable: true
    },
    // Left beside the fishing pole: rigs, lures and live bait (see Game.Tackle).
    'tackleBox': {
        kind: 'gear',
        name: 'Tackle Box',
        glyph: '=',
        color: 'green',
        rarity: 'common',
        desc: 'Hooks, bobbers, sinkers, a couple of jigs, a spinner and a few worms. Use it to change rigs or gather bait.',
        notice: {
            title: 'You found a Tackle Box!',
            lines: [
                'Bobbers, sinkers and hooks, two jigs,',
                'a spinner, and a few worms.',
                '',
                'Use it to pick how you fish: a bobber,',
                'a bottom rig, a jig, or casting lures.',
                'Different fish want different things.',
                '',
                'Live bait runs out. Use the box to dig',
                'worms in grass, or net minnows and find',
                'leeches in the shallows. Lures can snag.',
                '',
                'While casting, press T to open it.'
            ]
        },
        effect: 'tackle',
        reusable: true
    },
    // Lures go straight into the tackle box when picked up.
    'lureSpoon': {
        kind: 'lure', lure: 'spoon', name: 'Spoon', glyph: '&', color: 'gold', rarity: 'rare',
        desc: 'A wobbling metal spoon. Pike, lake trout and salmon love it.'
    },
    'lureCrankbait': {
        kind: 'lure', lure: 'crankbait', name: 'Crankbait', glyph: '&', color: 'orange', rarity: 'rare',
        desc: 'A diving plug that wiggles like a baitfish.'
    },
    'lureTopwater': {
        kind: 'lure', lure: 'topwater', name: 'Topwater Plug', glyph: '&', color: 'yellow', rarity: 'rare',
        desc: 'A surface lure for calm, warm evenings.'
    },
    'lureSpinner': {
        kind: 'lure', lure: 'spinner', name: 'Spinner', glyph: '&', color: 'silver', rarity: 'rare',
        desc: 'A flashing inline spinner.'
    },
    'lureJig': {
        kind: 'lure', lure: 'jig', name: 'Jig', glyph: '&', color: 'white', rarity: 'rare',
        desc: 'A weighted jig head.'
    },

    // === SPECIAL ===
    'gold': ItemHelpers.defineGold()
};

// Easy way to add new items to the registry
function registerItem(id, itemData) {
    ItemRegistry[id] = itemData;
}

// Example of how easy it is to add new items:
// registerItem('superHeal', ItemHelpers.healingPotion('Super Healing Potion', 75, 'gold', 'epic'));
// registerItem('fireBlast', ItemHelpers.explosive('Fire Blast', 30, 2, 'orange', 'rare'));
// registerItem('wisdomScroll', ItemHelpers.defineScroll({
//     name: 'Scroll of Wisdom', color: 'white', rarity: 'epic',
//     desc: 'Boost vision radius for 30 turns.', effect: 'tempBoost',
//     boostType: 'light', bonus: 6, turns: 30
// }));

/**
 * Get item data definition for a given item type
 */
function itemDataFor(type) {
    return ItemRegistry[type] || {
        kind: 'trinket', name: 'Shiny Trinket', effect: 'none', 
        glyph: ')', color: 'gray', desc: 'It shimmers faintly.', rarity: 'common'
    };
}

/**
 * Create an item entity from item data
 */
function createItemFromData(data, x, y) {
    const eid = createEntity();
    addComponent(eid, 'position', {x: x, y: y});
    addComponent(eid, 'item', JSON.parse(JSON.stringify(data)));
    addComponent(eid, 'descriptor', {name: data.name, glyph: data.glyph, color: data.color, sprite: data.sprite});
    addComponent(eid, 'blocker', {passable: true});

    Game.Events.emit('item.created', {
        entityId: eid,
        position: {x, y},
        item: data,
        rarity: data.rarity || 'common'
    });

    return eid;
}

/**
 * Create an item entity of the specified type
 */
function createItem(type, x, y) {
    return Game.Items.createFromData(Game.Items.dataFor(type), x, y);
}

/**
 * Spawn items randomly in rooms, avoiding the player position
 */
function spawnItemsAvoiding(px, py) {
    for (let i = 0; i < Game.world.rooms.length; i++) {
        if (Math.random() < 0.5) {
            const r = Game.world.rooms[i];
            const x = randInt(r.x, r.x + r.width - 1);
            const y = randInt(r.y, r.y + r.height - 1);
            if (x === px && y === py) continue;
            
            // Updated item spawn list with new items
            const commonItems = ['potion', 'bomb', 'scroll', 'minorHeal', 'antidote'];
            const rareItems = [
                'speed', 'strength', 'megaHeal', 'scrollGreaterLight',
                'berserkerRage', 'bigBomb', 'ironSkin', 'fleetfoot',
                'clarity', 'mending', 'focusElixir', 'graceElixir',
                'guardianElixir', 'scrollMapping', 'scrollDetection',
                'scrollBlink', 'scrollSilence',
                'lureSpoon', 'lureCrankbait', 'lureTopwater'
            ];
            const epicItems = [
                'vision', 'vitality', 'powerStone', 'eyeOfTruth',
                'titanElixir', 'glassFury', 'scrollWarding',
                'heartRelic', 'lensRelic', 'bladeRelic',
                'featherRelic', 'coinRelic', 'scholarRelic'
            ];
            
            let itemType;
            const roll = Math.random();
            if (roll < 0.7) {
                itemType = commonItems[randInt(0, commonItems.length - 1)];
            } else if (roll < 0.95) {
                itemType = rareItems[randInt(0, rareItems.length - 1)];
            } else {
                itemType = epicItems[randInt(0, epicItems.length - 1)];
            }
            
            Game.Items.create(itemType, x, y);
        }
    }
}

/**
 * What's around (x, y) for camping: whether a tree, rock or water is among
 * its 8 neighbours.
 */
function campSiteAt(x, y) {
    const grid = Game.world.dungeonGrid;
    const camp = {tree: false, rock: false, water: false};
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            if ((dx === 0 && dy === 0) || !inBounds(x + dx, y + dy)) continue;
            const special = grid[y + dy][x + dx].special;
            if (special === 'tree') camp.tree = true;
            if (special === 'rock') camp.rock = true;
            if (special === 'water' || special === 'ocean') camp.water = true;
        }
    }
    return camp;
}

/**
 * Which way water lies from (x, y): a straight step {x, y} toward it, and the
 * water tile found, or null if none is beside it. Straight neighbours come
 * first; water only on a diagonal counts as lying to that side.
 */
function waterDirectionFrom(x, y) {
    const grid = Game.world.dungeonGrid;
    const isWater = (tx, ty) => inBounds(tx, ty)
        && (grid[ty][tx].special === 'water' || grid[ty][tx].special === 'ocean');
    const steps = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];
    for (const [dx, dy] of steps) {
        if (isWater(x + dx, y + dy)) {
            return {x: dx, y: dx !== 0 ? 0 : dy, tile: grid[y + dy][x + dx]};
        }
    }
    return null;
}

/**
 * While carrying the bedroll outdoors: a hint when the player is standing
 * where it would work (shown as a badge on screen), else null.
 */
function campHint(playerEid) {
    if (Game.state.area !== 'overworld') return null;
    const inv = Game.ECS.getComponent(playerEid, 'inventory');
    if (!inv || !inv.items.some(item => item.effect === 'sleep')) return null;
    const pos = Game.ECS.getComponent(playerEid, 'position');
    if (!pos) return null;
    const spot = campSiteAt(pos.x, pos.y);
    if (spot.tree && !Game.Clock.isNight() && Game.Weather && Game.Weather.isStormy()) {
        return 'Good spot to wait out the storm!';
    }
    if (spot.water && (spot.tree || spot.rock)) return 'Good camping spot!';
    return null;
}

// Sleep heals at a steady rate: this long heals half the health that was
// missing at bedtime. Shorter sleeps heal less and longer ones more (long
// winter nights heal more, to balance the harder winter), never past max HP.
const HALF_HEAL_SLEEP_MINUTES = 8 * 60;

/** HP a night's sleep has healed after `minutesSlept`, for `missingHp` missing at bedtime. */
function sleepHealing(missingHp, minutesSlept) {
    const share = Math.max(0, minutesSlept) / HALF_HEAL_SLEEP_MINUTES;
    return Math.min(missingHp, Math.ceil(missingHp / 2 * share - 1e-9));
}

/**
 * While a night's sleep runs, raise health along with the clock (call after
 * each Game.Clock.updateSleep with the sleep it was given).
 */
function healWhileSleeping(sleep, playerEid) {
    if (!sleep || sleep.kind !== 'night' || !sleep.missingHp) return;
    const slept = Math.min(Game.Clock.totalMinutes(), sleep.to) - sleep.from;
    const target = sleepHealing(sleep.missingHp, slept);
    const hp = Game.ECS.getComponent(playerEid, 'health');
    if (!hp || target <= (sleep.healed || 0)) return;
    const before = hp.hp;
    hp.hp = Math.min(hp.maxHp, hp.hp + target - (sleep.healed || 0));
    sleep.healed = target;
    const pos = Game.ECS.getComponent(playerEid, 'position');
    if (pos && hp.hp > before) {
        Game.Events.emit('player.healed', {
            entityId: playerEid, position: {x: pos.x, y: pos.y}, amount: hp.hp - before, source: 'sleep'
        });
    }
}

/** When a bedroll sleep ends (kind 'night' or 'shelter'). */
function wakeUp(kind, playerEid, sleep) {
    if (kind === 'shelter') {
        addMessage(Game.Clock.isNight()
            ? "It's getting dark! Time to find a camping spot."
            : (Game.Weather && Game.Weather.isStormy()
                ? 'The storm is still going. Time to move on!'
                : 'The storm is over. You pack up your bedroll.'));
        Game.Events.emit('player.slept', {entityId: playerEid, kind, healed: 0});
        return;
    }
    const healed = sleep && sleep.healed || 0;
    addMessage(healed > 0
        ? 'Good morning! You made it through the night and feel better. (+' + healed + ' HP)'
        : 'Good morning! You made it through the night.');
    if (sleep && sleep.fishingPoleLeft) addMessage('Something is lying on the shore nearby...');
    Game.Events.emit('player.slept', {entityId: playerEid, kind, healed});
}

/**
 * Put the bedroll on the ground a couple of steps from the start spawn, off
 * the trail to the dungeon (which runs straight up from the spawn), on a
 * tile the player can walk to: found by walking out from the spawn, so a
 * walkable pocket boxed in by rocks or trees is never chosen.
 */
function placeStartBedroll(spawn) {
    const grid = Game.world.dungeonGrid;
    const steps = new Map([[spawn.x + ',' + spawn.y, 0]]);
    const queue = [{x: spawn.x, y: spawn.y, d: 0}];
    let best = null;
    while (queue.length) {
        const {x, y, d} = queue.shift();
        if (d > 0 && x !== spawn.x && grid[y][x].special !== 'dungeonEntrance') {
            const score = Math.abs(d - 2) * 10 + (x < spawn.x ? 1 : 0);  // 2 steps away, east first
            if (!best || score < best.score) best = {x, y, score};
        }
        if (d >= 6) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
            if (!inBounds(nx, ny) || steps.has(k) || !grid[ny][nx].walkable) continue;
            steps.set(k, d + 1);
            queue.push({x: nx, y: ny, d: d + 1});
        }
    }
    if (!best) best = {x: spawn.x, y: Math.max(0, spawn.y - 1)};
    return Game.Items.create('bedroll', best.x, best.y);
}

/**
 * The first time the player sleeps through a night, a fishing pole turns up
 * on the shore near their camp, halfway through the night (call after each
 * Game.Clock.updateSleep with the sleep it was given). Returns its entity on
 * the step it's left, else null.
 */
function deliverFishingPole(sleep, playerEid) {
    if (!sleep || sleep.kind !== 'night' || Game.state.fishingPoleGiven) return null;
    if (Game.state.area !== 'overworld') return null;
    if (Game.Clock.totalMinutes() < (sleep.from + sleep.to) / 2) return null;
    const pos = Game.ECS.getComponent(playerEid, 'position');
    if (!pos) return null;
    const spot = shoreSpotNear(pos.x, pos.y, playerEid);
    if (!spot) return null;   // nowhere fitting: try again another night
    Game.state.fishingPoleGiven = true;
    sleep.fishingPoleLeft = true;
    Game.Items.create('tackleBox', spot.x, spot.y);
    return Game.Items.create('fishingPole', spot.x, spot.y);
}

/**
 * Open ground beside water a few steps from (x, y), for leaving something
 * on the shore: sand first, then in sight of the player, then about 3 steps
 * away. Null if there's none within 6 steps.
 */
function shoreSpotNear(x, y, playerEid) {
    const grid = Game.world.dungeonGrid;
    const vision = Game.ECS.getComponent(playerEid, 'vision');
    const R = 6;
    let best = null;
    for (let ty = y - R; ty <= y + R; ty++) {
        for (let tx = x - R; tx <= x + R; tx++) {
            if (!inBounds(tx, ty) || (tx === x && ty === y)) continue;
            const tile = grid[ty][tx];
            if (!tile.walkable) continue;
            const sand = tile.special === 'sand';
            if (!sand && tile.special && tile.special !== 'grass') continue;
            if (!campSiteAt(tx, ty).water) continue;
            if (Game.ECS.getEntitiesAt(tx, ty).length) continue;
            const d = Math.max(Math.abs(tx - x), Math.abs(ty - y));
            const seen = !vision || !vision.visible || vision.visible.has(tx + ',' + ty);
            const score = (sand ? 0 : 100) + (seen ? 0 : 50) + Math.abs(d - 3) * 5 + Math.abs(tx - x) + Math.abs(ty - y);
            if (!best || score < best.score) best = {x: tx, y: ty, score};
        }
    }
    return best;
}

/**
 * Drop loot when an entity dies
 */
function dropLoot(victimId) {
    const loot = getComponent(victimId, 'lootTable');
    const pos = getComponent(victimId, 'position');
    if (!loot || !pos) return;
    
    const floorBonus = Math.abs(Game.state.floor) * 0.05;
    
    for (let i = 0; i < loot.drops.length; i++) {
        const drop = loot.drops[i];
        const chance = Math.min(drop.chance + floorBonus, 0.95);
        
        if (Math.random() < chance) {
            if (drop.type === 'gold') {
                let amount = randInt(drop.amount[0], drop.amount[1]);
                amount = Math.floor(amount * (1 + Math.abs(Game.state.floor) * 0.2));
                const goldData = Game.Items.dataFor('gold');
                goldData.amount = amount;
                goldData.name = amount + ' Gold';
                Game.Items.createFromData(goldData, pos.x, pos.y);
            } else {
                Game.Items.create(drop.type, pos.x, pos.y);
            }
        }
    }
}

/**
 * Pick up all items at the specified position
 */
function pickupItemsAt(x, y) {
    const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
    if (!inv) return;
    const here = Game.ECS.getEntitiesAt(x, y);
    for (let i = 0; i < here.length; i++) {
        const eid = here[i];
        if (eid === Game.world.playerEid) continue;
        const item = Game.ECS.getComponent(eid, 'item');
        if (item) {
            if (item.effect === 'gold') {
                const amount = Math.max(1, Math.floor((item.amount || 1) * (Game.state.goldMultiplier || 1)));
                Game.state.playerGold += amount;
                Game.stats.goldCollected += amount;

                Game.Events.emit('item.goldPickedUp', {
                    entityId: eid,
                    position: {x, y},
                    amount
                });

                addMessage('Picked up ' + amount + ' gold! (Total: ' + Game.state.playerGold + ')');
                Game.ECS.destroyEntity(eid);
            } else if (item.kind === 'lure' && Game.Tackle) {
                // Lures don't take a slot: they go in the tackle box.
                Game.Tackle.addLure(item.lure);
                Game.ECS.destroyEntity(eid);
                addMessage('Picked up a ' + item.name.toLowerCase() + ' for your tackle box.');
            } else {
                if (inv.items.length >= inv.capacity) { 
                    addMessage('Inventory full!'); 
                    continue; 
                }
                inv.items.push(JSON.parse(JSON.stringify(item)));
                const name = item.name || 'item';
                const rarity = item.rarity || 'common';
                const color = rarity === 'epic' ? 'Epic ' : rarity === 'rare' ? 'Rare ' : '';

                Game.Events.emit('item.pickedUp', {
                    entityId: eid,
                    position: {x, y},
                    item,
                    rarity
                });

                Game.ECS.destroyEntity(eid);
                addMessage('Picked up ' + color + name + '.');
                Game.stats.itemsPickedUp++;
                // Core items explain themselves the first time they're found.
                if (item.notice) showItemNotice(item);
            }
        }
    }
}

function showItemNotice(item) {
    if (!Game.state.noticesSeen) Game.state.noticesSeen = {};
    if (Game.state.noticesSeen[item.name]) return;
    Game.state.noticesSeen[item.name] = true;
    const pages = item.notice.pages || [item.notice];
    Game.state.notice = {pages: JSON.parse(JSON.stringify(pages)), page: 0, sprite: item.sprite};
    Game.state.uiMode = 'notice';
}

/**
 * Use an item from the player's inventory
 */
function useInventoryItem(index) {
    const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
    if (!inv || index < 0 || index >= inv.items.length) return false;
    
    const item = inv.items[index];
    let used = false;
    
    // Use the modular effect system
    const effectHandler = ItemEffects[item.effect];
    if (effectHandler) {
        used = effectHandler.call(ItemEffects, item, Game.world.playerEid);
    } else {
        addMessage('Nothing happens.');
        used = true;
    }
    
    if (used && !item.reusable) {
        inv.items.splice(index, 1);
    }
    return used;
}

/**
 * Drop an item from the player's inventory
 */
function dropInventoryItem(index) {
    const inv = getComponent(Game.world.playerEid, 'inventory');
    const ppos = getComponent(Game.world.playerEid, 'position');
    if (!inv || !ppos || index < 0 || index >= inv.items.length) return false;
    const data = inv.items[index];
    Game.Items.createFromData(data, ppos.x, ppos.y);
    addMessage('Dropped ' + (data.name || 'item') + '.');
    inv.items.splice(index, 1);
    Game.stats.itemsDropped++;
    return true;
}

Game.Items = {
    registry: ItemRegistry,
    effects: ItemEffects,
    helpers: ItemHelpers,
    register: registerItem,
    dataFor: itemDataFor,
    createFromData: createItemFromData,
    create: createItem,
    spawnAvoiding: spawnItemsAvoiding,
    placeStartBedroll,
    campSiteAt,
    waterDirectionFrom,
    campHint,
    sleepHealing,
    healWhileSleeping,
    wakeUp,
    deliverFishingPole,
    dropLoot,
    pickupAt: pickupItemsAt,
    useInventoryItem,
    dropInventoryItem
};
