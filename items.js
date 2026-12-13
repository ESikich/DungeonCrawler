/** =========================
 *  Item System - Modular Item Registry
 *  
 *  This file is how items work: the effects, the definition helpers,
 *  spawning, pickup and the inventory. The items themselves are listed in
 *  item-catalog.js.
 *
 *  HOW TO ADD NEW ITEMS:
 *  1. Add to the catalog in item-catalog.js, OR
 *  2. Use the helpers + Game.Items.register() for common patterns (from
 *     another file, ItemHelpers is Game.Items.helpers):
 *     
 *     // Healing potions
 *     Game.Items.register('superHeal', ItemHelpers.healingPotion('Super Potion', 75, 'gold', 'epic'));
 *     
 *     // Temporary boosts
 *     Game.Items.register('ultraSpeed', ItemHelpers.definePotion({
 *         name: 'Ultra Speed', color: 'white', rarity: 'epic',
 *         desc: 'Move faster for 20 turns.', effect: 'tempBoost',
 *         boostType: 'speed', bonus: 5, turns: 20
 *     }));
 *     
 *     // Permanent upgrades  
 *     Game.Items.register('heartStone', ItemHelpers.permanentUpgrade('Heart Stone', 'health', 25, '♥', 'pink', 'epic'));
 *     
 *     // Explosives
 *     Game.Items.register('nuke', ItemHelpers.explosive('Nuclear Bomb', 50, 3, 'yellow', 'epic'));
 *  
 *  3. For custom effects, add to ItemEffects here, or from the module that
 *     owns them with Game.Items.registerEffect(name, handler), and reference
 *     it in the item definition (camp.js, tackle.js and fishing-catch.js do)
 *  ========================= */

Game.Items = (function() {
    'use strict';
    const {randInt, inBounds, gridWidth, gridHeight, clamp} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    // What a temporary boost item (effect 'tempBoost') puts on the player:
    // the Game.Effects amounts for its boostType, from the item's own fields.
    const BOOST_AMOUNTS = {
        speed: () => ({}),
        strength: (item, bonus) => ({amount: bonus}),
        accuracy: (item, bonus) => ({amount: bonus}),
        evasion: (item, bonus) => ({amount: bonus, agility: item.agilityBonus || 0}),
        clarity: (item, bonus) => ({accuracy: item.accuracyBonus || bonus, evasion: item.evasionBonus || bonus}),
        damageReduction: (item) => ({reduction: item.reduction || 0.35}),
        regen: (item, bonus) => ({amount: item.regenAmount || bonus}),
        maxHealth: (item, bonus) => ({amount: bonus}),
        glassFury: (item, bonus) => ({amount: bonus, penalty: item.evasionPenalty || 0}),
        light: (item, bonus) => ({amount: bonus})
    };

    // Item Effect Handlers - Add new effects here
    const ItemEffects = {
        material(item) {
            addMessage(item.desc);
            return false;
        },

        skinningKnife(item, playerEid) {
            const inv = Game.ECS.getComponent(playerEid, 'inventory');
            const index = inv.items.findIndex(it => it.effect === 'pelt');
            if (index >= 0) return useInventoryItem(index);
            addMessage('You need a pelt to work with your skinning knife.');
            return false;
        },

        pelt(item, playerEid) {
            const inv = Game.ECS.getComponent(playerEid, 'inventory');
            if (!inv.items.some(it => it.effect === 'skinningKnife')) {
                addMessage('You need a skinning knife. Find Bubba in the woods or Old Nils at the shore.');
                return false;
            }
            const goods = [itemDataFor('leather'), itemDataFor('fur')];
            const slotsNeeded = goods.filter(good => !inv.items.some(it =>
                sameKind(it, good) && countOf(it) < stackLimit(good))).length;
            // useInventoryItem consumes the pelt after this effect succeeds.
            // Its last piece frees one slot for the finished materials.
            const pack = {...inv, capacity: inv.capacity + Number(countOf(item) === 1)};
            if (packItems(pack).length + slotsNeeded > pack.capacity) {
                addMessage('Make room in your pack for the leather and fur first.');
                return false;
            }
            for (const good of goods) addToPack(pack, good);
            addMessage('You work the ' + item.name.toLowerCase() + ' into leather and fur.');
            return true;
        },

        clothing(item) {
            if (!toggleWorn(item)) return false;
            addMessage((item.worn ? 'You put on your ' : 'You take off your ') + item.name.toLowerCase() + '.');
            Game.BodyHeat.update('rest');
            return true;
        },

        // Healing effects
        heal(item, playerEid) {
            const hp = Game.ECS.getComponent(playerEid, 'health');
            const ppos = Game.ECS.getComponent(playerEid, 'position');
            if (!hp) return false;

            const before = hp.hp;
            hp.hp = clamp(hp.hp + (item.amount || 0), 0, Game.Effects.maxHp(playerEid));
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

        // Temporary boosts: an effect on the player for item.turns turns (see
        // Game.Effects), with the amounts taken from the item (BOOST_AMOUNTS).
        tempBoost(item, playerEid) {
            const amounts = BOOST_AMOUNTS[item.boostType];
            if (!amounts) return false;
            const turns = item.turns || 15;
            Game.Effects.add(playerEid, item.boostType, turns, amounts(item, item.bonus || 3));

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

            // (The blast is drawn from this event: see visual-integration.js.)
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
                                Game.Combat.kill(eid, playerEid); 
                            }
                        }
                    }
                }
            }
            if (hit > 0) { 
                Game.Turn.noteAttack(); 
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

        mapFloor(playerEid) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return false;

            const grid = Game.world.grid;
            for (let y = 0; y < gridHeight(grid); y++) {
                for (let x = 0; x < gridWidth(grid); x++) {
                    if (grid[y][x].walkable) {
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
                    if (!inBounds(x, y) || !Game.world.grid[y][x].walkable) continue;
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
            Game.Vision.update(playerEid);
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
            const ppos = Game.ECS.getComponent(playerEid, 'position');
            if (!ppos) return false;

            Game.Effects.add(playerEid, 'warding', turns);
            const dirs = [[1,0], [-1,0], [0,1], [0,-1]];
            let pushed = 0;
            for (const dir of dirs) {
                const x = ppos.x + dir[0];
                const y = ppos.y + dir[1];
                const tx = ppos.x + dir[0] * (radius + 1);
                const ty = ppos.y + dir[1] * (radius + 1);
                if (!inBounds(x, y) || !inBounds(tx, ty) || !Game.world.grid[ty][tx].walkable) continue;
                const ents = Game.ECS.getEntitiesAt(x, y);
                for (const eid of ents) {
                    if (eid === playerEid || !Game.ECS.getComponent(eid, 'health')) continue;
                    if (Game.ECS.getComponent(eid, 'ai')?.behavior === 'stationary') continue;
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

        // Takes off harmful effects (Game.Effects types marked harmful).
        cleanse(playerEid) {
            Game.Effects.removeWhere(playerEid, (effect, type) => type.harmful);
            addMessage('You feel cleansed.');
            Game.stats.potionsUsed++;
            return true;
        }
    };

    // Helper functions to easily create consistent item classes
    const ItemHelpers = {
        definePotion(options) {
            return Object.assign({
                kind: 'potion',
                stack: 5,   // how many of the same share one pack slot (see addToPack)
                sprite: 'potionBottle', tint: true,   // grey, tinted with its colour
                glyph: '!',
                rarity: 'common',
                color: 'purple'
            }, options);
        },

        defineElixir(options) {
            return Object.assign({
                kind: 'elixir',
                stack: 5,
                sprite: 'elixirFlask', tint: true,   // grey, tinted with its colour
                glyph: '!',
                rarity: 'rare',
                color: 'orange'
            }, options);
        },

        defineScroll(options) {
            return Object.assign({
                kind: 'scroll',
                stack: 10,
                sprite: 'scroll', tint: true,   // grey, tinted with its colour
                glyph: '?',
                rarity: 'common',
                color: 'yellow'
            }, options);
        },

        defineRelic(options) {
            return Object.assign({
                kind: 'relic',
                sprite: 'relic', tint: true,   // grey, tinted with its colour
                glyph: 'o',
                rarity: 'epic',
                color: 'blue',
                effect: 'permanentBoost'
            }, options);
        },

        defineBomb(options) {
            return Object.assign({
                kind: 'bomb',
                stack: 5,
                sprite: 'bomb',
                glyph: '*',
                rarity: 'common',
                color: 'red',
                effect: 'bomb'
            }, options);
        },

        defineGold(options) {
            return Object.assign({
                kind: 'gold',
                spawns: false,   // dropped as loot, with its amount
                name: 'Gold Coins',
                sprite: 'goldCoin',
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

    // The items themselves are in item-catalog.js, which registers them (see register).
    const ItemRegistry = {};

    // Easy way to add new items to the registry
    function registerItem(id, itemData) {
        ItemRegistry[id] = itemData;
    }

    /**
     * Add an item effect: items whose `effect` is `name` call
     * handler(item, playerEid) when used, which returns whether the item was
     * used (and so used up, unless it's reusable). The effects of things
     * other modules own (the bedroll, the fishing pole) are added there.
     */
    function registerEffect(name, handler) {
        if (ItemEffects[name]) throw new Error('Item effect already registered: ' + name);
        ItemEffects[name] = handler;
    }

    // What picking up an item of a kind does instead of putting it in the inventory, by kind.
    const pickupHandlers = {};

    /**
     * A handler may store the item itself, or return false for normal pack pickup.
     */
    function registerPickup(kind, handler) {
        if (pickupHandlers[kind]) throw new Error('Item pickup already registered: ' + kind);
        pickupHandlers[kind] = handler;
    }

    // --- The pack: worn gear (waders) is on the player, not in the pack, and
    // fishing storage keeps the pole off the pack page once the player has a tackle box ---

    /** Whether `item` takes a pack slot. */
    function takesSlot(item, inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory')) {
        if (item.effect === 'fish') return !inv?.items.some(it => it.effect === 'tackle');
        return !item.worn && !item.fishingGear;
    }

    /** The items in `inv` that take a pack slot: all but the gear being worn, and the fishing gear. */
    function packItems(inv) {
        return inv ? inv.items.filter(item => takesSlot(item, inv)) : [];
    }

    /** Whether `inv` has no free pack slot. */
    function packFull(inv) {
        return !inv || packItems(inv).length >= inv.capacity;
    }

    // --- Stacks: the same potion, elixir, scroll, bomb or coffee shares a
    // slot, up to the item's `stack` (10 scrolls, 5 of the others). A slot
    // holds `count` of its item (1 if it has none). ---

    /** How many `item` is: its stack's count. */
    function countOf(item) {
        return item && item.count > 1 ? item.count : 1;
    }

    /** How many of `item` one slot holds. */
    function stackLimit(item) {
        return item && item.stack > 1 ? item.stack : 1;
    }

    /** Whether `a` and `b` are the same thing, to share a stack. */
    function sameKind(a, b) {
        return a.name === b.name && a.effect === b.effect && a.kind === b.kind && stackLimit(a) > 1;
    }

    /** How many of `item` `inv` has room for: what its stacks still hold, and the free slots. */
    function roomFor(inv, item) {
        if (!inv) return 0;
        if (!takesSlot(item, inv)) return Infinity;
        const limit = stackLimit(item);
        let room = (inv.capacity - packItems(inv).length) * limit;
        for (const it of packItems(inv)) if (sameKind(it, item)) room += Math.max(0, limit - countOf(it));
        return room;
    }

    /**
     * Put `item` (a copy is kept; its count is how many) in `inv`: topping
     * up its stacks first, then a new slot each. Returns how many went in
     * (fewer when the pack fills).
     */
    function addToPack(inv, item) {
        if (!inv) return 0;
        const limit = stackLimit(item);
        let left = countOf(item);
        for (const it of packItems(inv)) {
            if (!left) break;
            if (!sameKind(it, item)) continue;
            const add = Math.min(left, limit - countOf(it));
            if (add > 0) {
                it.count = countOf(it) + add;
                left -= add;
            }
        }
        while (left > 0 && (!takesSlot(item, inv) || !packFull(inv))) {
            const copy = JSON.parse(JSON.stringify(item));
            const take = Math.min(left, limit);
            if (take > 1) copy.count = take; else delete copy.count;
            inv.items.push(copy);
            left -= take;
        }
        return countOf(item) - left;
    }

    /** Take one from the stack at `index` in `inv` (the slot empties with the last). */
    function takeOne(inv, index) {
        const item = inv.items[index];
        if (!item) return;
        if (countOf(item) > 1) item.count -= 1;
        else inv.items.splice(index, 1);
    }

    /** `item`'s name, with how many there are: 'Healing Potion x3'. */
    function nameWithCount(item) {
        const n = countOf(item);
        return (item.name || 'Item') + (n > 1 ? ' x' + n : '');
    }

    /** The item `inv` has worn in gear slot `slot` ('head', 'body', 'legs', 'feet', 'hands'), or null. */
    function wornIn(inv, slot) {
        return inv ? inv.items.find(it => it.worn && it.slot === slot) || null : null;
    }

    // Equipping from the pack frees the space needed for the old garment.
    function toggleWorn(item) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        if (item.worn && packFull(inv)) {
            addMessage('Your pack is too full to take your ' + item.name.toLowerCase() + ' off.');
            return false;
        }
        const previous = wornIn(inv, item.slot);
        if (previous && previous !== item) previous.worn = false;
        item.worn = !item.worn;
        return true;
    }

    /**
     * Get item data definition for a given item type
     */
    function itemDataFor(type) {
        return ItemRegistry[type] || {
            kind: 'trinket', name: 'Shiny Trinket', effect: 'none', 
            glyph: ')', color: 'gray', desc: 'It shimmers faintly.', rarity: 'common'
        };
    }

    // Rare and epic items on the ground glow in their own colour (a 'glow'
    // component, so it stays with the item when the place is left and come back to).
    const RARITY_GLOW = {
        rare: {speed: 0.0015, intensity: 0.2},
        epic: {speed: 0.002, intensity: 0.3}
    };

    /**
     * Create an item entity from item data
     */
    function createItemFromData(data, x, y) {
        const eid = Game.ECS.createEntity();
        Game.ECS.addComponent(eid, 'position', {x: x, y: y});
        Game.ECS.addComponent(eid, 'item', JSON.parse(JSON.stringify(data)));
        Game.ECS.addComponent(eid, 'descriptor', {name: nameWithCount(data), glyph: data.glyph, color: data.color, sprite: data.sprite,
            tint: data.tint ? data.color : undefined});
        Game.ECS.addComponent(eid, 'blocker', {passable: true});
        const glow = RARITY_GLOW[data.rarity];
        if (glow) Game.ECS.addComponent(eid, 'glow', {color: data.color, ...glow, phase: Math.random() * Math.PI * 2});
        return eid;
    }

    /**
     * Create an item entity of the specified type
     */
    function createItem(type, x, y) {
        return Game.Items.createFromData(Game.Items.dataFor(type), x, y);
    }

    // How often each rarity turns up on a dungeon floor (an item of the
    // rarity picked is then as likely as any other of it).
    const SPAWN_ODDS = [['common', 0.7], ['rare', 0.25], ['epic', 0.05]];

    /**
     * The items that turn up on dungeon floors, by rarity: every registered
     * item but those with spawns: false. {common: [id...], rare: [...], epic: [...]}
     */
    function spawnTable() {
        const table = {};
        for (const [rarity] of SPAWN_ODDS) table[rarity] = [];
        for (const id of Object.keys(ItemRegistry)) {
            const data = ItemRegistry[id];
            if (data.spawns === false) continue;
            const list = table[data.rarity || 'common'];
            if (!list) throw new Error('Item ' + id + ' has a rarity no floor spawns: ' + data.rarity);
            list.push(id);
        }
        return table;
    }

    /** A random item id for a dungeon floor, from `table` (see spawnTable). */
    function rollSpawn(table) {
        let roll = Math.random();
        for (const [rarity, odds] of SPAWN_ODDS) {
            if (roll < odds || rarity === 'epic') {
                const list = table[rarity];
                return list[randInt(0, list.length - 1)];
            }
            roll -= odds;
        }
        return null;
    }

    /**
     * Spawn items randomly in the rooms of `level` ({rooms}: a new dungeon
     * floor), avoiding the player position
     */
    function spawnItemsAvoiding(px, py, level) {
        const table = spawnTable();
        for (let i = 0; i < level.rooms.length; i++) {
            if (Math.random() < 0.5) {
                const r = level.rooms[i];
                const x = randInt(r.x, r.x + r.width - 1);
                const y = randInt(r.y, r.y + r.height - 1);
                if (x === px && y === py) continue;
                Game.Items.create(rollSpawn(table), x, y);
            }
        }
    }

    /**
     * Drop loot when an entity dies
     */
    function dropLoot(victimId) {
        const loot = Game.ECS.getComponent(victimId, 'lootTable');
        const pos = Game.ECS.getComponent(victimId, 'position');
        if (!loot || !pos) return;

        const dropGold = amount => {
            const data = {...Game.Items.dataFor('gold'), amount, name: amount + ' Gold'};
            Game.Items.createFromData(data, pos.x, pos.y);
        };
        if (loot.coins) dropGold(loot.coins);
        const floorBonus = Math.abs(Game.state.floor) * 0.05;

        // Animals already present in older saves have an empty loot table.
        const wildlife = Game.ECS.getComponent(victimId, 'wildlife');
        const drops = wildlife && !loot.drops.length
            ? Game.Monsters.dataFor(wildlife.species).lootTable.drops : loot.drops;
        for (const drop of drops) {
            const chance = Math.min(drop.chance + floorBonus, drop.maxChance ?? 0.95);

            if (Math.random() < chance) {
                if (drop.type === 'gold') {
                    let amount = randInt(drop.amount[0], drop.amount[1]);
                    if (Game.state.floor < 0) {
                        const depth = -Game.state.floor;
                        amount = Math.max(1, Math.floor(amount * (1 + depth * 0.2) / 3));
                    }
                    dropGold(amount);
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
                } else if (pickupHandlers[item.kind] && pickupHandlers[item.kind](item) !== false) {
                    // Kept somewhere other than the inventory (lures go in the tackle box).
                    Game.ECS.destroyEntity(eid);
                } else {
                    // Topping up a stack needs no free slot; what doesn't fit stays on the ground.
                    const took = addToPack(inv, item);
                    if (!took) {
                        addMessage('Inventory full!');
                        continue;
                    }
                    const name = (item.name || 'item') + (took > 1 ? ' x' + took : '');
                    if (took < countOf(item)) {
                        item.count = countOf(item) - took;
                        Game.ECS.getComponent(eid, 'descriptor').name = nameWithCount(item);
                        addMessage('Picked up ' + name + '. No room for the rest.');
                        Game.stats.itemsPickedUp += took;
                        continue;
                    }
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
                    Game.stats.itemsPickedUp += took;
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
        Game.Events.emit('item.notice', {item, pages, sprite: item.sprite});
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

        if (used && !item.reusable) takeOne(inv, inv.items.indexOf(item));
        return used;
    }

    /**
     * Drop an item from the player's inventory
     */
    function dropInventoryItem(index) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        if (!inv || !ppos || index < 0 || index >= inv.items.length) return false;
        const data = inv.items[index];
        if (data.kind === 'catch') {
            inv.items.splice(index, 1);
            if (Game.state.stringer) Game.state.stringer.row = 0;
            addMessage('You let the ' + data.name + ' go.');
            return true;
        }
        data.worn = false;   // worn gear (waders) comes off to be dropped
        Game.Items.createFromData(data, ppos.x, ppos.y);   // (a stack drops as one pile)
        addMessage('Dropped ' + nameWithCount(data) + '.');
        inv.items.splice(index, 1);
        Game.stats.itemsDropped++;
        return true;
    }

    return {
        registry: ItemRegistry,
        effects: ItemEffects,
        helpers: ItemHelpers,
        register: registerItem,
        registerEffect,
        registerPickup,
        dataFor: itemDataFor,
        createFromData: createItemFromData,
        create: createItem,
        spawnTable,
        spawnAvoiding: spawnItemsAvoiding,
        dropLoot,
        pickupAt: pickupItemsAt,
        useInventoryItem,
        dropInventoryItem,
        SLOTS: ['head', 'body', 'hands', 'legs', 'feet'],
        packItems,
        takesSlot,
        packFull,
        wornIn,
        toggleWorn,
        countOf,
        stackLimit,
        roomFor,
        addToPack,
        takeOne,
        nameWithCount,
        /** Show `item`'s notice (how it works), the first time only: for items got some other way than picking up. */
        showNotice(item) {
            if (item && item.notice) showItemNotice(item);
        }
    };
})();
