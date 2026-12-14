/** =========================
 *  Item catalog: every item in the game, by id, registered with
 *  Game.Items.register. How items work (effects, the helpers used here,
 *  spawning and pickup) is items.js.
 *
 *  Every item turns up on dungeon floors as often as its rarity says
 *  (see Game.Items.spawnAvoiding), unless it has spawns: false.
 *  ========================= */

(function() {
    'use strict';

    const ItemHelpers = Game.Items.helpers;

    function clothing(slot, name, sprite, glyph, desc) {
        return {kind: 'gear', slot, name, sprite, glyph, desc, color: 'silver', rarity: 'common',
            reusable: true, spawns: false, effect: 'clothing'};
    }

    function pelt(name, color, desc) {
        return {kind: 'material', name, glyph: '~', color, desc: desc + ' Use with a skinning knife for leather and fur.', effect: 'pelt',
            stack: 5, rarity: 'common', spawns: false};
    }

    const catalog = {
        leatherArmor: {
            ...clothing('body', 'Fur-lined Leather Armor', null, ']', 'Fur lines the stitched hide. Wear it to absorb 3 damage from each combat hit.'),
            armor: 3
        },
        skinningKnife: {
            kind: 'gear', name: 'Skinning Knife', effect: 'skinningKnife', reusable: true, price: 18,
            glyph: '/', color: 'silver', rarity: 'common', spawns: false,
            desc: 'Use a pelt to work it into leather and fur, or use the knife to work the first pelt in your pack.'
        },
        leather: {
            kind: 'material', name: 'Leather', effect: 'material', glyph: '~', color: 'sienna',
            desc: 'A supple piece of hide.', stack: 10, rarity: 'common', spawns: false
        },
        fur: {
            kind: 'material', name: 'Fur', effect: 'material', glyph: '~', color: 'tan',
            desc: 'A bundle of soft fur.', stack: 10, rarity: 'common', spawns: false
        },
        bearPelt: pelt('Bear Pelt', 'sienna', 'A heavy hide with a thick coat of brown fur.'),
        wolfPelt: pelt('Wolf Pelt', 'silver', 'Long silver guard hairs cover the dense underfur.'),
        coyotePelt: pelt('Coyote Pelt', 'tan', 'A light, sandy pelt with a dark stripe down the back.'),
        bobcatPelt: pelt('Bobcat Pelt', 'peru', 'Soft tawny fur flecked with dark spots.'),
        travelHood: clothing('head', 'Faded Hood', 'travelHood', 'H', 'A soft purple hood, faded along the folds.'),
        travelCape: clothing('body', 'Travel Cape', 'travelCape', 'C', 'An ochre cape tied at the throat over a plain shirt.'),
        handWraps: clothing('hands', 'Cloth Wraps', 'handWraps', 'W', 'Short strips of cloth that leave your fingers free.'),
        trousers: clothing('legs', 'Worn Trousers', 'trousers', 'T', 'Plain brown trousers tucked into your boots.'),
        travelBoots: clothing('feet', 'Scuffed Boots', 'travelBoots', 'B', 'Soft leather boots with well-worn soles.'),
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

        // === GEAR (kept after use; given, never found in the dungeons) ===
        'bedroll': {
            kind: 'gear',
            spawns: false,
            name: 'Sleeping Bag',
            price: 15,
            glyph: '=',
            color: 'green',
            sprite: 'bedroll',
            rarity: 'common',
            desc: 'Sleep safely through the night, rest until a storm passes, or nap when sleepy.',
            // A general welcome only: the rules (where you can camp, when it
            // works) are learned from the messages when you try to use it.
            notice: {
                title: 'Your Sleeping Bag',
                lines: [
                    'Nighttime is dangerous out here, and',
                    'storms can be rough too.',
                    '',
                    'Your sleeping bag can help! Use it to sleep',
                    'safely through the night, or to rest',
                    'until a storm passes.',
                    '',
                    'Not every place is a good spot.',
                    'Try it out and see!',
                    '',
                    Game.controlHint('Press I to open your bag, pick the', 'Press Start to open your bag, pick the'),
                    Game.controlHint('sleeping bag, and press Enter.', 'sleeping bag, and press A.')
                ]
            },
            effect: 'sleep',
            reusable: true
        },
        'fishingPole': {
            kind: 'gear',
            spawns: false,
            name: 'Fishing Pole',
            glyph: '/',
            color: 'brown',
            sprite: 'fishing_pole',
            rarity: 'common',
            desc: 'A simple pole and line for fishing from shore.',
            notice: {
                title: 'You found a Fishing Pole!',
                lines: [
                    'Stand next to water and press',
                    Game.controlHint('F to head down to the shore. Press', 'A to head down to the shore. Press'),
                    Game.controlHint('F again there to cast: pick a spot', 'A again there to cast: pick a spot'),
                    'in the water up to 4 steps away.'
                ]
            },
            effect: 'fish',
            fishingGear: true,   // kept on the menu's fishing page, not in the pack
            reusable: true
        },
        'stringer': {
            kind: 'gear', spawns: false, effect: 'stringer', reusable: true, fishingGear: true,
            name: 'Stringer', glyph: '~', color: 'silver',
            desc: 'Holds your current catches outside the pack until you clean or release them.',
            notice: {title: 'You found a Stringer!', lines: ['Keep whole fish together on your stringer.', 'Only the cleaned fillets take pack space.']}
        },
        'tackleBox': {
            kind: 'gear',
            spawns: false,
            name: 'Tackle Box',
            sprite: 'tackleBox',
            glyph: '=',
            color: 'green',
            rarity: 'common',
            desc: 'Hooks, bobbers, sinkers, a couple of jigs, a spinner and a few worms. It also holds ordinary pack items. Switch to storage with Left or Right.',
            notice: {
                title: 'You found a Tackle Box!',
                lines: [
                    'Your pole, bait and lures now fit here.',
                    'Inside are jigs, a spinner and worms.',
                    '',
                    'Open it to pick how you fish: a bobber,',
                    'a bottom rig, a jig, or casting lures.',
                    'Different fish want different things.',
                    '',
                    'Live bait runs out. Open the box to dig',
                    'worms in grass, or net minnows and find',
                    'leeches in the shallows. Lures can snag.',
                    '',
                    Game.controlHint('Press T to open it: in the menu, or', 'Press Select to open it'),
                    Game.controlHint('while casting.', 'while aiming your cast.')
                ]
            },
            effect: 'tackle',
            fishingGear: true,   // kept on the menu's fishing page, not in the pack
            reusable: true
        },
        'tinderbox': {
            kind: 'gear',
            spawns: false,
            name: 'Tinderbox',
            sprite: 'tinderbox',
            glyph: '*',
            color: 'orange',
            rarity: 'common',
            desc: 'Flint, steel and dry tinder. Light a cottage hearth, or build and feed a campfire near trees.',
            notice: {
                title: 'Your new Tinderbox!',
                lines: [
                    'Flint, steel and a little dry tinder.',
                    '',
                    'Use it outdoors with trees nearby to',
                    'build a campfire. It won\'t light in',
                    'the rain or snow.',
                    '',
                    'Stand next to the fire and use your',
                    'raw fish fillets to cook them. Cooked',
                    'fish heals more, and raw fish can',
                    'upset your stomach.',
                    '',
                    'A fire keeps you warm and lights up',
                    'the night. Use the tinderbox again',
                    'beside it to add more wood.'
                ]
            },
            effect: 'fire',
            reusable: true
        },
        // Sold by Nils (see Game.Angler): set out on the ice, baited
        // with a minnow, to fish by themselves (see Game.TipUps).
        'tipUp': {
            kind: 'gear',
            spawns: false,
            name: 'Tip-up',
            sprite: 'tipUp',
            glyph: '!',
            color: 'orange',
            rarity: 'common',
            stack: 2,
            desc: 'A wooden cross with a spool and a spring flag. Set it in the ice with a minnow; the flag pops up on a bite.',
            notice: {
                title: 'Your new Tip-up!',
                lines: [
                    'A line through the ice that fishes',
                    'by itself.',
                    '',
                    'Out on the ice at a shore, use it to',
                    'set it in a hole beside you, baited',
                    'with a minnow. You can have two out.',
                    '',
                    'When a fish takes the minnow, the',
                    'orange flag springs up. Hurry over',
                    'and walk into it to fight the fish',
                    'before it drops the bait.',
                    '',
                    'Walk into it with no flag to bait it',
                    'again or pull it up. Don\'t leave it',
                    'out at the thaw: it goes down with',
                    'the ice.'
                ]
            },
            effect: 'tipUp'
        },
        // Lures go straight into the tackle box when picked up. Spinners and
        // jigs come in the starter box, so only the others turn up in the dungeons.
        'lureSpoon': {
            kind: 'lure', effect: 'tieLoose', stack: 99, reusable: true, lure: 'spoon', sprite: 'lure.spoon', name: 'Spoon', glyph: '&', color: 'gold', rarity: 'rare',
            desc: 'A wobbling metal spoon. Pike, lake trout and salmon love it.'
        },
        'lureCrankbait': {
            kind: 'lure', effect: 'tieLoose', stack: 99, reusable: true, lure: 'crankbait', sprite: 'lure.crankbait', name: 'Crankbait', glyph: '&', color: 'orange', rarity: 'rare',
            desc: 'A diving plug that wiggles like a baitfish.'
        },
        'lureTopwater': {
            kind: 'lure', effect: 'tieLoose', stack: 99, reusable: true, lure: 'topwater', sprite: 'lure.topwater', name: 'Topwater Plug', glyph: '&', color: 'yellow', rarity: 'rare',
            desc: 'A surface lure for calm, warm evenings.'
        },
        'lureSpinner': {
            kind: 'lure', effect: 'tieLoose', stack: 99, reusable: true, lure: 'spinner', sprite: 'lure.spinner', name: 'Spinner', glyph: '&', color: 'silver', rarity: 'rare', spawns: false,
            desc: 'A flashing inline spinner.'
        },
        'lureJig': {
            kind: 'lure', effect: 'tieLoose', stack: 99, reusable: true, lure: 'jig', sprite: 'lure.jig', name: 'Jig', glyph: '&', color: 'white', rarity: 'rare', spawns: false,
            desc: 'A weighted jig head.'
        },

        // === FOOD (see Game.Hunger) ===
        gameMeat: {
            kind: 'food', name: 'Game Meat', glyph: '%', color: 'salmon',
            desc: 'A portion of game meat. Reduces hunger by 20.',
            effect: 'food', fill: 20, stack: 5, rarity: 'common', spawns: false
        },
        'ration': {
            kind: 'food',
            name: 'Trail Ration',
            sprite: 'trailRation',
            glyph: '%',
            color: 'brown',
            rarity: 'common',
            desc: 'Dried meat, nuts and hard bread, wrapped in waxed cloth. Fills you up.',
            effect: 'food',
            fill: 35,
            heal: 5
        },

        // === SPECIAL ===
        'gold': ItemHelpers.defineGold()
    };

    for (const id of Object.keys(catalog)) Game.Items.register(id, catalog[id]);
})();
