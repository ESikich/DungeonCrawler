/** =========================
 *  Effects: what's on an entity for a while (the player's potions, elixirs
 *  and scrolls). Its 'status' component is {effects: [{type, turns, ...}]},
 *  each with the amounts it was given (amount, reduction...); TYPES below
 *  says what each type does.
 *
 *  Effects never change the base numbers (stats, health, vision): they add
 *  to them when asked, so ask here for the effective ones (stat, maxHp,
 *  visionRadius). Taking the same kind again replaces it (fresh turns, the
 *  new amounts), so nothing stacks up or is left behind when it wears off.
 *  ========================= */

Game.Effects = (function() {
    'use strict';
    const {add: addMessage} = Game.MessageSystem;

    // Each type: name and tag (the long and short labels, given the
    // effect), mods (what it adds to stats, maxHp or vision), starts and
    // ends (messages), and optional start/turn/end hooks, (eid, effect).
    const TYPES = {
        speed: {
            name: () => 'Speed', tag: () => 'SPD',
            starts: e => 'You feel much faster! (Extra action every other turn for ' + e.turns + ' turns)',
            ends: 'You return to normal speed.'
        },
        strength: {
            name: e => 'Strength +' + e.amount, tag: e => 'STR +' + e.amount,
            mods: e => ({strength: e.amount}),
            starts: e => 'You feel stronger! (+' + e.amount + ' STR for ' + e.turns + ' turns)',
            ends: 'Your strength returns to normal.'
        },
        accuracy: {
            name: e => 'Accuracy +' + e.amount, tag: e => 'ACC +' + e.amount,
            mods: e => ({accuracy: e.amount}),
            starts: e => 'Your focus sharpens! (+' + e.amount + ' ACC for ' + e.turns + ' turns)',
            ends: 'Your focus softens.'
        },
        evasion: {
            name: e => 'Evasion +' + e.amount, tag: e => 'EVA +' + e.amount,
            mods: e => ({evasion: e.amount, agility: e.agility || 0}),
            starts: e => 'You move with sudden grace! (+' + e.amount + ' EVA for ' + e.turns + ' turns)',
            ends: 'Your graceful edge fades.'
        },
        clarity: {
            name: () => 'Clarity', tag: () => 'CLARITY',
            mods: e => ({accuracy: e.accuracy, evasion: e.evasion}),
            starts: e => 'Your senses clear! (+' + e.accuracy + ' ACC, +' + e.evasion + ' EVA for ' + e.turns + ' turns)',
            ends: 'Your clarity fades.'
        },
        damageReduction: {
            // Blows that land do (1 - reduction) of their damage (see Combat).
            name: () => 'Guard', tag: () => 'WARD',
            starts: e => 'Your skin hardens like iron! (damage reduced for ' + e.turns + ' turns)',
            ends: 'Your skin softens.'
        },
        regen: {
            name: () => 'Regen', tag: () => 'REGEN',
            starts: e => 'Mending warmth spreads through you. (healing over ' + e.turns + ' turns)',
            ends: 'The mending warmth fades.',
            turn(eid, e) {
                const hp = Game.ECS.getComponent(eid, 'health');
                const max = maxHp(eid);
                if (!hp || hp.hp >= max) return;
                const before = hp.hp;
                hp.hp = Math.min(max, hp.hp + (e.amount || 1));
                Game.Events.emit('player.healed', {
                    entityId: eid,
                    position: Game.ECS.getComponent(eid, 'position'),
                    amount: hp.hp - before,
                    source: 'regen'
                });
            }
        },
        maxHealth: {
            name: () => 'Max HP', tag: () => 'MAX HP',
            mods: e => ({maxHp: e.amount}),
            starts: e => 'A guardian force bolsters you! (+' + e.amount + ' max HP for ' + e.turns + ' turns)',
            ends: 'The guardian force fades.',
            // The extra health comes filled, and goes with it.
            start(eid, e) {
                const hp = Game.ECS.getComponent(eid, 'health');
                if (hp) hp.hp += e.amount;
            },
            end(eid) {
                const hp = Game.ECS.getComponent(eid, 'health');
                if (hp) hp.hp = Math.min(hp.hp, maxHp(eid));
            }
        },
        glassFury: {
            name: () => 'Fury', tag: () => 'FURY',
            mods: e => ({strength: e.amount, evasion: -(e.penalty || 0)}),
            starts: e => 'Fury floods your limbs! (+' + e.amount + ' STR, -' + (e.penalty || 0) + ' EVA for ' + e.turns + ' turns)',
            ends: 'The glass fury shatters.'
        },
        light: {
            // Adds to whatever the player sees by where they are.
            name: () => 'Vision', tag: () => 'VIS',
            mods: e => ({vision: e.amount}),
            starts: e => 'A brilliant light surrounds you! (+' + e.amount + ' vision for ' + e.turns + ' turns)',
            ends: 'The bright light fades.'
        },
        warding: {
            // Attacks on the player are turned aside (see Combat).
            name: () => 'Warding', tag: () => 'WARDING',
            ends: 'The ward fades.'
        }
    };

    /** The effects on `eid` (the live list), or an empty one if it has none. */
    function list(eid) {
        const status = Game.ECS.getComponent(eid, 'status');
        return status && Array.isArray(status.effects) ? status.effects : [];
    }

    /** What the effects on `eid` add to `key` ('strength', 'maxHp', 'vision'...), together. */
    function bonus(eid, key) {
        let total = 0;
        for (const e of list(eid)) {
            const mods = TYPES[e.type].mods;
            const add = mods && mods(e)[key];
            if (add) total += add;
        }
        return total;
    }

    function maxHp(eid) {
        const hp = Game.ECS.getComponent(eid, 'health');
        return hp ? hp.maxHp + bonus(eid, 'maxHp') : 0;
    }

    function remove(eid, e) {
        const effects = list(eid);
        effects.splice(effects.indexOf(e), 1);
        const type = TYPES[e.type];
        if (type.end) type.end(eid, e);
        if (type.ends) addMessage(type.ends);
    }

    return {
        TYPES,

        /** A new 'status' component: no effects. */
        fresh() {
            return {effects: []};
        },

        /**
         * Put an effect of `type` on `eid` for `turns` turns, with `amounts`
         * (such as {amount: 5}), replacing any of the same type. Says so
         * (the type's starts message). Returns the effect.
         */
        add(eid, type, turns, amounts = {}) {
            if (!TYPES[type]) throw new Error('Unknown effect: ' + type);
            if (!Game.ECS.getComponent(eid, 'status')) Game.ECS.addComponent(eid, 'status', this.fresh());
            const old = this.get(eid, type);
            if (old) {
                // Replaced, not worn off: undo it quietly before the new one.
                list(eid).splice(list(eid).indexOf(old), 1);
                if (TYPES[type].end) TYPES[type].end(eid, old);
            }
            const effect = Object.assign({}, amounts, {type, turns});
            list(eid).push(effect);
            if (TYPES[type].start) TYPES[type].start(eid, effect);
            if (TYPES[type].starts) addMessage(TYPES[type].starts(effect));
            return effect;
        },

        /**
         * The damage `eid` takes from a blow of `damage`, after its effects:
         * a guard (damageReduction) takes off its share, leaving at least 1;
         * a ward turns the blow aside entirely (says so) and gives null.
         */
        takeHit(eid, damage) {
            if (this.has(eid, 'warding')) {
                addMessage('The ward turns the attack aside.');
                return null;
            }
            const guard = this.get(eid, 'damageReduction');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const armor = Game.Items.wornIn(inv, 'body')?.armor;
            if (armor) damage = Math.max(1, damage - armor);
            return guard ? Math.max(1, Math.floor(damage * (1 - guard.reduction))) : damage;
        },

        /** The effect of `type` on `eid`, or null. */
        get(eid, type) {
            return list(eid).find(e => e.type === type) || null;
        },

        has(eid, type) {
            return !!this.get(eid, type);
        },

        bonus,

        /**
         * `eid`'s stat `name` ('strength', 'accuracy', 'evasion', 'agility') with its
         * effects, less what hunger (Game.Hunger) and the cold or heat (Game.BodyHeat) take.
         */
        stat(eid, name) {
            const stats = Game.ECS.getComponent(eid, 'stats');
            const hunger = name === 'strength' ? Game.Hunger.strengthPenalty(eid) : 0;
            return (stats ? stats[name] || 0 : 0) + bonus(eid, name) - hunger - Game.BodyHeat.statPenalty(eid, name);
        },

        /** `eid`'s maximum health with its effects (its health component holds the base). */
        maxHp,

        /** How far `eid` sees: the radius where it is (its vision component) with its effects, less tiredness (Game.Tiredness). */
        visionRadius(eid) {
            const v = Game.ECS.getComponent(eid, 'vision');
            return v ? Math.max(1, v.radius + bonus(eid, 'vision') - Game.Tiredness.visionPenalty(eid)) : 0;
        },

        /** Labels for what's on `eid`, as 'Strength +5 (12t)', or short ('STR +5 (12t)'). */
        labels(eid, short = false) {
            return list(eid).map(e => (short ? TYPES[e.type].tag(e) : TYPES[e.type].name(e)) + ' (' + e.turns + 't)');
        },

        /** A turn passes for `eid`: each effect does its turn, then counts down, and wears off at 0. */
        tick(eid) {
            for (const e of list(eid).slice()) {
                const type = TYPES[e.type];
                if (type.turn) type.turn(eid, e);
                e.turns--;
                if (e.turns <= 0) remove(eid, e);
            }
        },

        /** Take off every effect on `eid` that `test(effect, type)` picks, as if it wore off. */
        removeWhere(eid, test) {
            for (const e of list(eid).slice()) {
                if (test(e, TYPES[e.type])) remove(eid, e);
            }
        }
    };
})();
