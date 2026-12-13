/** =========================
 *  Waders: rubber chest waders, sold by Old Nils (see Game.Angler). Use
 *  them from the pack to pull them on, and again to take them off. Worn,
 *  wading into water doesn't get you wet (see Game.BodyHeat), but they're
 *  heavy and clumsy: walking and fighting tire you faster
 *  (Game.Tiredness), each step takes longer (Game.Turn), and the hero
 *  plods along visibly slower (Game.Walk).
 *
 *  Whether they're on is the item's own `worn` flag, so dropping them
 *  takes them off. Worn, they're in the legs slot (see the menu screen)
 *  and don't take a pack slot, so they can't come off with the pack full.
 *  ========================= */

Game.Waders = (function() {
    'use strict';
    const {add: addMessage} = Game.MessageSystem;

    // --- Tunables ---

    const TIRING = {rest: 1, walk: 1.3, fight: 1.3};   // how much faster tiredness builds
    const STEP = {rest: 1, walk: 1.3, fight: 1.2};     // how many times longer a turn takes
    const PACE = 1.4;                                  // how many times longer a step's glide looks

    // --- Wearing them ---

    function pack() {
        const eid = Game.world.playerEid;
        const inv = eid !== null && eid !== undefined ? Game.ECS.getComponent(eid, 'inventory') : null;
        return inv ? inv.items : [];
    }

    /** Whether the player has waders on. */
    function worn() {
        return pack().some(it => it.effect === 'waders' && it.worn);
    }

    /** Pull `item` (a pair of waders) on, or take it off. Returns whether it did. */
    function toggle(item) {
        if (!Game.Items.toggleWorn(item)) return false;
        if (!item.worn) {
            addMessage(standingInWater()
                ? 'You peel off your waders, right there in the water. Cold water rushes in!'
                : 'You peel off your waders. Your legs feel light again.');
        } else {
            addMessage('You pull on your waders. Now you can walk in the shallows and stay dry, but they\'re heavy going.');
        }
        Game.BodyHeat.update('rest');   // took them off in the water: soaked now
        return true;
    }

    function standingInWater() {
        const eid = Game.world.playerEid;
        const pos = eid !== null && eid !== undefined ? Game.ECS.getComponent(eid, 'position') : null;
        return !!pos && Game.Util.inBounds(pos.x, pos.y) && Game.Tile.isWater(Game.world.grid[pos.y][pos.x])
            && !Game.Tile.isIce(Game.world.grid[pos.y][pos.x]);
    }

    // --- What they do ---

    /** How much faster tiredness builds doing `activity` in waders (1 without them). */
    function tiringFactor(activity) {
        return worn() ? TIRING[activity] || 1 : 1;
    }

    /** How many times longer a turn of `activity` takes in waders (1 without them). */
    function stepFactor(activity) {
        return worn() ? STEP[activity] || 1 : 1;
    }

    // Held movement and the walking animation share the player's pace.
    Game.Walk.setPace(eid => eid === Game.world.playerEid
        ? Game.Tiredness.stepFactor('walk') * (worn() ? PACE : 1) : 1);

    return {TIRING, STEP, PACE, worn, toggle, tiringFactor, stepFactor};
})();

Game.Items.register('waders', {
    kind: 'gear', slot: 'legs', spawns: false, name: 'Waders', sprite: 'waders', glyph: 'W', color: 'rgb(96, 120, 60)', rarity: 'common',
    desc: 'Rubber chest waders. Wear them to walk in the water and stay dry. Heavy going, though.',
    effect: 'waders', reusable: true,
    notice: {
        title: 'Your new Waders!',
        lines: [
            'Rubber chest waders, patched twice.',
            '',
            'Use them from your pack to pull them',
            'on, and again to take them off.',
            '',
            'With them on you can walk into the',
            'shallows and stay dry.',
            '',
            'But they\'re heavy: you walk slower',
            'and tire faster while you wear them.'
        ]
    }
});

Game.Items.registerEffect('waders', item => Game.Waders.toggle(item));
