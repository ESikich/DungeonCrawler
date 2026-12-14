/** =========================
 *  Tackle - how you fish, and what's on the hook.
 *
 *  Four ways to fish, each with its own baits or lures:
 *  - Bobber: live bait (worm, leech, minnow) hung under a float, fished
 *    shallow to mid-depth; fine over weeds. Panfish, perch, walleye.
 *  - Bottom rig: a sinker holds live bait on the bottom. Bullhead, carp,
 *    suckers, sturgeon, burbot; poor in thick weeds, snags in rocks.
 *  - Jig: a weighted hook worked along the bottom, with a soft plastic or
 *    tipped with live bait. Walleye, perch, crappie; best on drop-offs, in
 *    cold water and through the ice.
 *  - Casting lures (spinner, spoon, crankbait, topwater): cover water for
 *    the hunters (pike, bass, muskie, trout and salmon). Poor in cold
 *    water, impossible through ice; topwater wants calm, low light and
 *    warm water.
 *
 *  Live bait is gathered (dig worms, net minnows, find leeches: each takes
 *  time) and runs out: one goes on every bite and snag. Lures last, but a
 *  snag in rocks or weeds can break one off. The starter tackle box has a
 *  few worms, two jigs and a spinner; other lures turn up (lost ones in the
 *  shallows, and in the dungeons).
 *
 *  Game.Fishing asks factor() for each species and rig in its odds, and
 *  snagChance() for each cast.
 *  ========================= */

Game.Tackle = (function() {
    'use strict';
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const BAIT = {
        worm: {name: 'Worms', one: 'worm'},
        leech: {name: 'Leeches', one: 'leech'},
        minnow: {name: 'Minnows', one: 'minnow'}
    };
    const LURES = {
        jig: {name: 'Jigs', one: 'jig'},
        spinner: {name: 'Spinners', one: 'spinner'},
        spoon: {name: 'Spoons', one: 'spoon'},
        crankbait: {name: 'Crankbaits', one: 'crankbait'},
        topwater: {name: 'Topwater plugs', one: 'topwater plug'}
    };

    // What goes on the line. `offer` is what the fish sees (see LIKES).
    // `feet`: how far down the bait rides (under a bobber, or where a lure
    // runs on the retrieve), for the water temperature it's fished in;
    // without it, on the bottom (bottom rigs and jigs).
    const RIGS = [
        {id: 'bobber-worm', method: 'bobber', feet: 5, bait: 'worm', offer: 'worm', name: 'Bobber + worm',
            desc: 'A worm under a float. Panfish, perch and bullheads can\'t resist it.'},
        {id: 'bobber-leech', method: 'bobber', feet: 5, bait: 'leech', offer: 'leech', name: 'Bobber + leech',
            desc: 'A leech under a float: a walleye and smallmouth favourite.'},
        {id: 'bobber-minnow', method: 'bobber', feet: 5, bait: 'minnow', offer: 'minnow', name: 'Bobber + minnow',
            desc: 'A live minnow under a float, for crappie, walleye and pike.'},
        {id: 'bottom-worm', method: 'bottom', bait: 'worm', offer: 'worm', name: 'Bottom rig + worm',
            desc: 'A gob of worms on the bottom: bullheads, carp, suckers, sturgeon.'},
        {id: 'bottom-minnow', method: 'bottom', bait: 'minnow', offer: 'minnow', name: 'Bottom rig + minnow',
            desc: 'A minnow on the bottom, best at night: burbot and walleye.'},
        {id: 'jig', method: 'jig', lure: 'jig', offer: 'plastic', name: 'Jig + plastic',
            desc: 'A soft plastic on a jig, hopped along the bottom. Bass, walleye, crappie.'},
        {id: 'jig-minnow', method: 'jig', lure: 'jig', bait: 'minnow', offer: 'minnow', name: 'Jig + minnow',
            desc: 'A jig tipped with a minnow: the classic for walleye, and through the ice.'},
        {id: 'jig-leech', method: 'jig', lure: 'jig', bait: 'leech', offer: 'leech', name: 'Jig + leech',
            desc: 'A jig tipped with a leech, for summer walleye and smallmouth.'},
        {id: 'spinner', method: 'cast', feet: 4, lure: 'spinner', offer: 'spinner', name: 'Spinner',
            desc: 'Flash and thump. Pike, bass and almost anything that hunts.'},
        {id: 'spoon', method: 'cast', feet: 6, lure: 'spoon', offer: 'spoon', name: 'Spoon',
            desc: 'A wobbling spoon: pike, lake trout and salmon.'},
        {id: 'crankbait', method: 'cast', feet: 8, lure: 'crankbait', offer: 'crankbait', name: 'Crankbait',
            desc: 'Dives and wiggles like a baitfish: walleye, bass, pike, muskie.'},
        {id: 'topwater', method: 'cast', feet: 0, lure: 'topwater', offer: 'topwater', name: 'Topwater plug',
            desc: 'Walked across the surface. Explosive bass and pike strikes on calm, warm evenings.'}
    ];
    const RIG = Object.fromEntries(RIGS.map(r => [r.id, r]));

    // How much each kind likes each offering (1 is ordinary).
    const LIKES = {
        bluegill:   {worm: 1.5, leech: 0.6, minnow: 0.2, plastic: 0.5, spinner: 0.4, spoon: 0.1, crankbait: 0.1, topwater: 0.3},
        pumpkinseed:{worm: 1.5, leech: 0.6, minnow: 0.2, plastic: 0.5, spinner: 0.4, spoon: 0.1, crankbait: 0.1, topwater: 0.3},
        rockbass:   {worm: 1.2, leech: 1.0, minnow: 1.0, plastic: 0.9, spinner: 0.8, spoon: 0.3, crankbait: 0.6, topwater: 0.4},
        largemouth: {worm: 1.0, leech: 1.0, minnow: 1.1, plastic: 1.4, spinner: 1.2, spoon: 0.8, crankbait: 1.2, topwater: 1.4},
        smallmouth: {worm: 0.8, leech: 1.3, minnow: 1.2, plastic: 1.3, spinner: 1.1, spoon: 0.6, crankbait: 1.3, topwater: 1.1},
        bullhead:   {worm: 1.5, leech: 0.5, minnow: 0.8, plastic: 0.1, spinner: 0.05, spoon: 0.05, crankbait: 0.05, topwater: 0.02},
        perch:      {worm: 1.3, leech: 1.0, minnow: 1.2, plastic: 1.0, spinner: 0.5, spoon: 0.4, crankbait: 0.2, topwater: 0.02},
        crappie:    {worm: 0.5, leech: 0.6, minnow: 1.5, plastic: 1.2, spinner: 0.6, spoon: 0.2, crankbait: 0.2, topwater: 0.05},
        pike:       {worm: 0.3, leech: 0.4, minnow: 1.4, plastic: 0.6, spinner: 1.3, spoon: 1.5, crankbait: 1.2, topwater: 1.0},
        muskie:     {worm: 0.05, leech: 0.1, minnow: 1.0, plastic: 0.4, spinner: 1.4, spoon: 0.6, crankbait: 1.3, topwater: 1.2},
        walleye:    {worm: 1.0, leech: 1.4, minnow: 1.4, plastic: 0.9, spinner: 0.7, spoon: 0.4, crankbait: 1.0, topwater: 0.02},
        cisco:      {worm: 0.3, leech: 0.2, minnow: 0.6, plastic: 1.0, spinner: 0.3, spoon: 0.8, crankbait: 0.1, topwater: 0.02},
        burbot:     {worm: 0.6, leech: 0.3, minnow: 1.5, plastic: 0.6, spinner: 0.05, spoon: 0.5, crankbait: 0.05, topwater: 0.01},
        laketrout:  {worm: 0.2, leech: 0.2, minnow: 1.2, plastic: 1.0, spinner: 0.6, spoon: 1.4, crankbait: 0.9, topwater: 0.02},
        coho:       {worm: 0.4, leech: 0.2, minnow: 1.0, plastic: 0.5, spinner: 1.3, spoon: 1.3, crankbait: 1.0, topwater: 0.05},
        chinook:    {worm: 0.2, leech: 0.2, minnow: 1.1, plastic: 0.4, spinner: 1.0, spoon: 1.4, crankbait: 1.2, topwater: 0.02},
        sturgeon:   {worm: 1.5, leech: 0.3, minnow: 0.6, plastic: 0.02, spinner: 0.02, spoon: 0.02, crankbait: 0.02, topwater: 0.01},
        carp:       {worm: 1.3, leech: 0.2, minnow: 0.1, plastic: 0.05, spinner: 0.02, spoon: 0.02, crankbait: 0.02, topwater: 0.01},
        sucker:     {worm: 1.5, leech: 0.2, minnow: 0.05, plastic: 0.05, spinner: 0.01, spoon: 0.01, crankbait: 0.01, topwater: 0.01}
    };

    // Who feeds where: on the bottom (FEEDERS root along it; the rest of
    // BOTTOM keep near it but come up for a bait), suspended up in the water,
    // picking at whatever's going (sunfish, on the bottom as well), or hunting.
    const BOTTOM = new Set(['walleye', 'burbot', 'bullhead', 'sturgeon', 'carp', 'sucker', 'laketrout', 'perch']);
    const FEEDERS = new Set(['bullhead', 'carp', 'sucker', 'sturgeon', 'burbot']);
    const SUSPENDED = new Set(['crappie', 'cisco']);
    const SUNFISH = new Set(['bluegill', 'pumpkinseed']);
    const HUNTERS = new Set(['pike', 'muskie', 'largemouth', 'smallmouth', 'rockbass', 'coho', 'chinook', 'laketrout']);

    const smooth = (x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

    /** The tackle in the game state (the starter box until changed). */
    function state() {
        if (!Game.state.tackle) Game.state.tackle = fresh();
        return Game.state.tackle;
    }

    function fresh() {
        return {rig: 'bobber-worm', bait: {worm: 6, leech: 0, minnow: 0},
            lures: {jig: 2, spinner: 1, spoon: 0, crankbait: 0, topwater: 0}, row: 0};
    }

    /** Whether the player owns the tackle box. */
    function owned() {
        const inv = Game.world && Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        return !!inv && inv.items.some(it => it.effect === 'tackle');
    }

    function inventory() {
        return Game.ECS.getComponent(Game.world.playerEid, 'inventory');
    }

    function supply(kind, id) {
        if (kind === 'bait') return {kind, effect: 'tieLoose', bait: id, name: BAIT[id].name, stack: 99, reusable: true,
            glyph: '~', color: 'brown', desc: 'Use to bait your fishing line.'};
        const item = Game.Items.dataFor('lure' + id[0].toUpperCase() + id.slice(1));
        return {...item, stack: 99, reusable: true};
    }

    function count(kind, id) {
        if (owned()) return state()[kind === 'bait' ? 'bait' : 'lures'][id] || 0;
        return inventory()?.items.filter(it => it[kind] === id).reduce((n, it) => n + Game.Items.countOf(it), 0) || 0;
    }

    function change(kind, id, amount) {
        if (!amount) return 0;
        if (owned()) {
            const counts = state()[kind === 'bait' ? 'bait' : 'lures'];
            counts[id] = Math.max(0, (counts[id] || 0) + amount);
        } else if (amount > 0) {
            return Game.Items.addToPack(inventory(), {...supply(kind, id), count: amount});
        } else {
            const inv = inventory();
            const index = inv.items.findIndex(it => it[kind] === id);
            if (index >= 0) Game.Items.takeOne(inv, index);
        }
        return amount;
    }

    function stow(inv) {
        if (state().looseRig) state().rig = state().looseRig;
        inv.items = inv.items.filter(it => {
            if (it.kind !== 'bait' && it.kind !== 'lure') return true;
            change(it.kind, it[it.kind], Game.Items.countOf(it));
            return false;
        });
    }

    function tieLoose(item) {
        const rig = RIGS.find(r => r[item.kind] === item[item.kind]);
        if (!rig) return false;
        state().looseRig = rig.id;
        addMessage('On your line: ' + rig.name + '.');
        return true;
    }

    /** The rig on the line now, or null for a bare hook. */
    function current() {
        if (owned()) return RIG[state().rig] || RIG['bobber-worm'];
        const rig = RIG[state().looseRig];
        return rig && usable(rig, false).ok ? rig : null;
    }

    /** Whether `rig` can be fished now ({ok} or {ok: false, why}); `iced`: the water's frozen over. */
    function usable(rig, iced) {
        if (rig.lure && !count('lure', rig.lure)) return {ok: false, why: 'no ' + LURES[rig.lure].name.toLowerCase()};
        if (rig.bait && !count('bait', rig.bait)) return {ok: false, why: 'no ' + BAIT[rig.bait].name.toLowerCase()};
        if (iced && rig.method === 'cast') return {ok: false, why: "can't cast through the ice"};
        return {ok: true};
    }

    // --- The odds ---

    /**
     * How much `rig` changes the bite rate of species `sp` at habitat `h`
     * in environment `env` (water: the temperature where it's fished, °F;
     * iced: under ice). 1 is the plain odds.
     */
    function factor(rig, sp, env, h, water, iced) {
        if (!rig) return 1;
        const likes = (LIKES[sp.id] || {})[rig.offer];
        let f = likes === undefined ? 0.5 : likes;
        const feet = h.depth * Game.Fishing.FEET_PER_DEPTH;
        const weedy = h.layers.some(k => k === 'weeds' || k === 'lilyPad');
        const structure = Game.Fishing.structureOf(h);
        if (rig.method === 'bobber') {
            // Set shallow: bottom fish in deep water swim under it, and the
            // ones that root along the bottom seldom come up to it.
            if (feet > 12 && BOTTOM.has(sp.id)) f *= 0.35;
            if (FEEDERS.has(sp.id)) f *= 0.6;
            if (iced) f *= 0.8;   // a tip-up or a deadstick
            else f *= 1 - 0.35 * env.night;   // a float is hard to watch in the dark
        } else if (rig.method === 'bottom') {
            f *= FEEDERS.has(sp.id) ? 1.5 : BOTTOM.has(sp.id) ? 1.1 : SUNFISH.has(sp.id) ? 0.8 : SUSPENDED.has(sp.id) ? 0.4 : 0.8;
            if (weedy) f *= 0.6;   // the bait sinks out of sight in the weeds
            if (iced) f *= 0.6;
            // Night: bullheads, walleye and carp work the bottom of the
            // shallows, and a bite comes up the line to the rod tip.
            else f *= 1 + 0.5 * env.night;
        } else if (rig.method === 'jig') {
            f *= 1 + 0.8 * structure;            // worked down a drop-off
            if (water < 50) f *= 1.3;            // slow and close: what cold fish take
            if (iced) f *= 1.2;                  // the way to fish through the ice
            if (weedy) f *= 0.6;                 // it fouls in the weeds
        } else if (rig.method === 'tipup') {
            // A minnow hung near the bottom under the ice (Game.TipUps): what
            // trips the flag is a hunter running off with it; perch and
            // panfish mostly peck at it.
            if (!iced) return 0;
            f *= HUNTERS.has(sp.id) || sp.id === 'walleye' || sp.id === 'burbot' ? 2.1
                : SUNFISH.has(sp.id) || SUSPENDED.has(sp.id) || sp.id === 'perch' ? 0.45 : 0.8;
        } else if (rig.method === 'cast') {
            if (iced) return 0;
            f *= HUNTERS.has(sp.id) ? 1.3 * (1 + 0.5 * (h.edge || 0)) : 0.7;   // covering water, along the edges
            f *= 0.25 + 0.75 * smooth((water - 40) / 15);                       // fish too cold to chase
            if (weedy) f *= rig.offer === 'spinner' || rig.offer === 'topwater' ? 0.9 : 0.7;
            if (rig.offer === 'topwater') {
                const light = env.low + 0.6 * env.night + env.day * (0.25 + 0.4 * env.cover);
                const calm = 1 - smooth((env.wind - 6) / 10);
                f *= Math.min(1, light) * calm * smooth((water - 58) / 10) * (feet > 15 ? 0.5 : 1);
            }
        }
        return f;
    }

    /** The chance a cast with `rig` at habitat `h` snags (in rocks or weeds). */
    function snagChance(rig, h) {
        if (!rig) return 0;
        const rock = h.layers.includes('rock') ? 1 : 0;
        const weeds = h.layers.some(k => k === 'weeds' || k === 'lilyPad' || k === 'reeds') ? 1 : 0;
        if (rig.method === 'bobber') return 0.01 + 0.02 * weeds;
        if (rig.method === 'bottom') return 0.03 + 0.15 * rock + 0.05 * weeds;
        if (rig.method === 'jig') return 0.02 + 0.12 * rock + 0.06 * weeds;
        if (rig.offer === 'topwater') return 0.005 + 0.03 * weeds;
        return 0.02 + 0.08 * rock + 0.10 * weeds;
    }

    /**
     * Use up the live bait on `rig` (a fish took it, or it snagged).
     * Returns a note of what's left, to end the message with ('' for a lure
     * alone), so running out never comes as a surprise.
     */
    function spendBait(rig) {
        if (!rig || !rig.bait) return '';
        change('bait', rig.bait, -1);
        const left = count('bait', rig.bait);
        return baitLeftNote(rig.bait, left);
    }

    /**
     * For a fish that got away with the bait, after spendBait: e.g.
     * ' It took your worm (4 left).', ' It took your worm: only 1 left!',
     * ' It took your last worm!'
     */
    function baitTakenNote(id) {
        const one = BAIT[id].one, left = count('bait', id);
        if (left === 0) return ' It took your last ' + one + '!';
        return left <= 2 ? ' It took your ' + one + ': only ' + left + ' left!' : ' It took your ' + one + ' (' + left + ' left).';
    }

    /** E.g. ' (4 worms left)', ' Only 1 worm left!', ' That was your last worm!' */
    function baitLeftNote(id, left) {
        const b = BAIT[id];
        if (left === 0) return ' That was your last ' + b.one + '!';
        const words = left + ' ' + (left === 1 ? b.one : b.name.toLowerCase()) + ' left';
        return left <= 2 ? ' Only ' + words + '!' : ' (' + words + ')';
    }

    /** A snag with `rig`: maybe it comes free; else the lure (and bait) is lost. Returns the message. */
    function snag(rig, h, rng = Math.random) {
        const where = h.layers.includes('rock') ? 'the rocks' : h.layers.some(k => k !== 'open') ? 'the weeds' : 'something on the bottom';
        if (rng() < 0.3) return 'Snagged on ' + where + '... you work it free.';
        const note = spendBait(rig);
        if (rig.lure) {
            change('lure', rig.lure, -1);
            return 'Snagged on ' + where + '! The line breaks and your ' + LURES[rig.lure].one + ' is gone.' + note;
        }
        return 'Snagged on ' + where + '! You break off the hook' + (rig.bait ? ' and ' + BAIT[rig.bait].one : '') + '.' + note;
    }

    /** For the field guide: what species `id` takes best, e.g. 'minnows, leeches and jigs'. */
    function bestFor(id) {
        const likes = LIKES[id];
        if (!likes) return '';
        const words = {worm: 'worms', leech: 'leeches', minnow: 'minnows', plastic: 'jigs and plastics', spinner: 'spinners',
            spoon: 'spoons', crankbait: 'crankbaits', topwater: 'topwater plugs'};
        const top = Object.keys(likes).filter(k => likes[k] >= 1.2).sort((a, b) => likes[b] - likes[a]).slice(0, 3).map(k => words[k]);
        if (!top.length) return '';
        return top.length === 1 ? top[0] : top.slice(0, -1).join(', ') + ' and ' + top[top.length - 1];
    }

    // --- Gathering live bait ---

    const GATHER = {
        worm: {name: 'Dig for worms', minutes: 20},
        minnow: {name: 'Net minnows', minutes: 30},
        leech: {name: 'Look for leeches', minutes: 30}
    };
    const GATHER_MINUTES_PER_SECOND = 2;
    const LOST_LURE_CHANCE = 0.12;   // turning up a lost lure, netting or wading the shallows

    function playerTile() {
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const g = Game.world.grid;
        return p ? {p, tile: g[p.y] && g[p.y][p.x], grid: g} : null;
    }

    const isWater = Tile.isWater;

    /** Water at or beside the player: {cover (0-1, rocks and weeds around), ocean} or null. */
    // The water right around the player: how much cover, whether it's the
    // ocean, and whether any of it is open (not iced over).
    function waterBy(at) {
        let water = 0, cover = 0, ocean = false, open = false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const t = at.grid[at.p.y + dy] && at.grid[at.p.y + dy][at.p.x + dx];
            if (!isWater(t)) continue;
            water++;
            if (t.kind === 'ocean') ocean = true;
            if (!Tile.isIce(t)) open = true;
            if ((t.features || []).some(k => k === 'rock' || k === 'weeds' || k === 'lilyPad' || k === 'reeds')) cover++;
        }
        return water ? {cover: cover / water, ocean, open} : null;
    }

    /** Whether there's open water (not iced over) within casting reach of the player. */
    function openWaterInReach() {
        const at = playerTile();
        if (!at) return false;
        const R = Game.Fishing.LURE_RANGE;
        for (let y = at.p.y - R; y <= at.p.y + R; y++) {
            for (let x = at.p.x - R; x <= at.p.x + R; x++) {
                const t = at.grid[y] && at.grid[y][x];
                if (isWater(t) && !Tile.isIce(t) && Math.hypot(x - at.p.x, y - at.p.y) <= R) return true;
            }
        }
        return false;
    }

    function rainedLately(t) {
        let wet = 0;
        for (let h = 0; h <= 12; h += 2) wet = Math.max(wet, Game.Weather.rain(t - h * 60) * (1 - h / 16));
        return wet;
    }

    /**
     * What can be gathered where the player stands: each option with
     * {id, name, minutes, ok, why, mean} (mean: how many a full go turns up).
     */
    function gatherOptions() {
        const at = playerTile();
        const env = Game.Fishing.environment();
        const water = env.water.lake;
        const out = [];
        const add = (id, ok, why, mean) => {
            if (ok && !owned() && Game.Items.roomFor(inventory(), supply('bait', id)) < 1) {
                ok = false;
                why = 'your pack is full';
            }
            out.push({id, name: GATHER[id].name, minutes: GATHER[id].minutes, ok, why: ok ? '' : why, mean: ok ? mean : 0});
        };
        if (!at || !Game.Areas.outdoors()) {
            for (const id of Object.keys(GATHER)) add(id, false, 'only outdoors');
            return out;
        }
        // Worms: dig in grass; more after rain, at night (nightcrawlers come up), in damp dark grass.
        const grassy = Tile.isGrass(at.tile);
        const frozen = env.iced || water < 38;
        const ground = !at.tile ? 0 : at.tile.color && at.tile.color[1] <= 110 ? 1.3 : at.tile.color && at.tile.color[1] >= 150 ? 0.8 : 1;
        add('worm', true, '',
            (grassy && !frozen ? 5 : 1) * (1 + 1.5 * rainedLately(env.t)) * (1 + 0.6 * env.night) * ground);
        // Starting in open freshwater improves the minnow haul. Leeches need warm shallows.
        const by = waterBy(at);
        const ok = !!by && by.open && !by.ocean;
        const why = !by ? 'stand by shallow water' : by.ocean ? 'not in the big water' : 'the water is frozen';
        add('minnow', true, '', (ok ? 7 : 1) * (0.3 + 0.7 * smooth((water - 40) / 20)) * (1 + 0.3 * (by ? by.cover : 0)));
        add('leech', ok && water >= 55, ok ? 'leeches hide when the water is cold' : why,
            4 * (by && by.cover > 0 ? 1.4 : 0.6) * (1 + 0.5 * env.night));
        return out;
    }

    /**
     * Start gathering `id`. It plays out in real time (see updateGather):
     * returns the gathering in progress, which the 'gather' screen holds,
     * or null when it can't be done here.
     */
    function startGather(id) {
        const opt = gatherOptions().find(o => o.id === id);
        if (!opt || !opt.ok) {
            if (opt) addMessage("You can't " + opt.name.toLowerCase() + ' here: ' + opt.why + '.');
            return null;
        }
        return {id, name: opt.name, minutes: opt.minutes, mean: opt.mean, done: 0, carry: 0, got: 0};
    }

    function poisson(mean, rng) {
        let k = 0, p = Math.exp(-mean), sum = p;
        const u = rng();
        while (u > sum && k < 60) { k++; p *= mean / k; sum += p; }
        return k;
    }

    /** Finish gathering `g` (or stop partway): what turned up, for the time spent. Once only. */
    function finishGather(g, rng = Math.random) {
        if (!g || g.finished) return null;
        g.finished = true;
        const share = g.done / g.minutes;
        if (g.done >= g.minutes && !g.got && (g.id === 'worm' || g.id === 'minnow')) {
            g.got = change('bait', g.id, 1);
        }
        const got = g.got;
        const words = {worm: ['worm', 'worms'], minnow: ['minnow', 'minnows'], leech: ['leech', 'leeches']}[g.id];
        addMessage(got ? 'After ' + g.done + ' minutes you have ' + got + ' more ' + words[got === 1 ? 0 : 1] + ' (' + count('bait', g.id) + ' in all).'
            : 'After ' + g.done + ' minutes: not a single ' + words[0] + '.');
        // Wading the shallows, now and then a lure someone lost.
        let lure = null;
        const at = g.id !== 'worm' && playerTile();
        const by = at && waterBy(at);
        if (by && by.open && !by.ocean && rng() < LOST_LURE_CHANCE * share) {
            lure = pickLostLure(rng);
            if (addLure(lure)) addMessage('In the shallows you find a lost ' + LURES[lure].one + '!');
            else {
                Game.Items.createFromData(supply('lure', lure), at.p.x, at.p.y);
                addMessage('Your pack is full. The ' + LURES[lure].one + ' lies at your feet.');
            }
        }
        return {id: g.id, got, lure, minutes: g.done};
    }

    function pickLostLure(rng) {
        const weights = [['jig', 3], ['spinner', 3], ['spoon', 2], ['crankbait', 2], ['topwater', 1]];
        let r = rng() * weights.reduce((s, w) => s + w[1], 0);
        for (const [id, w] of weights) { r -= w; if (r <= 0) return id; }
        return 'jig';
    }

    /** Run gathering `g` for `seconds` of real time (the clock runs). Returns the result when it's done, else null. */
    function updateGather(g, seconds, rng = Math.random) {
        if (!g || g.finished) return null;
        g.carry += Math.max(0, seconds) * GATHER_MINUTES_PER_SECOND;
        const step = Math.min(Math.floor(g.carry), g.minutes - g.done);
        if (step > 0) {
            Game.Clock.advance(step);
            g.done += step;
            g.carry -= step;
            const found = poisson(g.mean * step / g.minutes, rng);
            const kept = change('bait', g.id, found);
            g.got += kept;
            if (kept < found) {
                addMessage('Your pack is full.');
                return finishGather(g, rng);
            }
        }
        return g.done >= g.minutes ? finishGather(g, rng) : null;
    }

    // --- The tackle box screen ---

    /** Rows of the tackle box screen: the rigs, then gathering. */
    function rows() {
        const iced = Game.Fishing.environment().iced && !openWaterInReach();
        const out = RIGS.map(r => {
            const u = usable(r, iced);
            const stock = r.bait ? count('bait', r.bait) : count('lure', r.lure);
            return {kind: 'rig', id: r.id, name: r.name, desc: r.desc, ok: u.ok, why: u.why || '', selected: current()?.id === r.id, count: stock};
        });
        for (const o of gatherOptions()) {
            out.push({kind: 'gather', id: o.id, name: o.name + ' (' + o.minutes + ' min)', ok: o.ok, why: o.why,
                desc: {worm: 'Search for worms. Damp grass after rain gives the best yield.',
                    minnow: 'Look for a minnow pool. Starting by open freshwater gives you more time to net them.',
                    leech: 'Turn over rocks and weeds in warm shallows; best at night.'}[o.id]});
        }
        return out;
    }

    function card() {
        const s = state();
        const list = rows();
        const row = Math.max(0, Math.min(s.row || 0, list.length - 1));
        return {
            title: owned() ? 'Tackle box' : 'Fishing rigs and bait', rows: list, row,
            bait: Object.keys(BAIT).map(k => BAIT[k].name + ' ' + count('bait', k)).join('   '),
            lures: Object.keys(LURES).map(k => LURES[k].name + ' ' + count('lure', k)).join('   '),
            rig: current()?.name || 'Bare hook'
        };
    }

    /**
     * Pick the row under the cursor: put that rig on, or start gathering.
     * Returns {rig: id}, {gather} (the gathering started: see startGather),
     * or null when the row can't be picked.
     */
    function choose() {
        const list = rows();
        const r = list[Math.min(state().row || 0, list.length - 1)];
        if (!r) return null;
        if (!r.ok) {
            addMessage(r.name.replace(/ \(.*/, '') + ': ' + r.why + '.');
            return null;
        }
        if (r.kind === 'rig') {
            state()[owned() ? 'rig' : 'looseRig'] = r.id;
            addMessage('You tie on: ' + r.name + '.');
            return {rig: r.id};
        }
        const gather = startGather(r.id);
        return gather ? {gather} : null;
    }

    function moveRow(d) {
        const n = rows().length;
        state().row = ((state().row || 0) + d + n) % n;
    }

    function storageRows() {
        const inv = inventory(), box = inv.items.find(item => item.effect === 'tackle');
        const rows = [];
        if (box) {
            box.contents ||= [];
            const items = Game.Items;
            for (const item of items.packItems(inv)) {
                rows.push({name: 'Stow ' + items.nameWithCount(item), ok: true, move() {
                    box.contents.push(item);
                    inv.items.splice(inv.items.indexOf(item), 1);
                }});
            }
            for (const item of box.contents) {
                const ok = !items.packFull(inv);
                rows.push({name: 'Unpack ' + items.nameWithCount(item), ok, why: 'Pack full', move() {
                    if (!ok) return;
                    inv.items.push(item);
                    box.contents.splice(box.contents.indexOf(item),1);
                }});
            }
        }
        const catches = Game.Fishing.stringerFish().length;
        rows.push({name: 'Stringer (' + catches + ' fish)', ok: !!catches, why: 'Empty', move() {
            Game.Events.emit('fishing.reviewCatch');
        }});
        return rows;
    }

    /** A found lure (an item of kind 'lure'): into the tackle box. */
    function addLure(id, n = 1) {
        if (!LURES[id]) return false;
        return change('lure', id, n) === n;
    }

    return {
        BAIT, LURES, RIGS, RIG, LIKES, GATHER, GATHER_MINUTES_PER_SECOND,
        supply, count, change, stow, storageRows, tieLoose, state, fresh, owned, current, usable, factor, snagChance, spendBait, baitTakenNote, snag, bestFor,
        gatherOptions, startGather, updateGather, finishGather, rows, card, choose, moveRow, addLure
    };
})();

// The tackle box, used from the inventory: pick a rig, or gather bait (the 'tackle' screen).
Game.Items.registerEffect('tackle', () => {
    Game.Events.emit('tackle.opened');
    return true;
});

Game.Events.on('item.pickedUp', ({item}) => {
    if (item.effect === 'tackle') Game.Tackle.stow(Game.ECS.getComponent(Game.world.playerEid, 'inventory'));
});
Game.Items.registerEffect('tieLoose', item => Game.Tackle.tieLoose(item));

for (const kind of ['bait', 'lure']) {
    Game.Items.registerPickup(kind, item => {
        if (!Game.Tackle.owned()) {
            // Lures already on the ground in older saves predate loose rigs and stacks.
            if (!item.effect) Object.assign(item, Game.Tackle.supply(kind, item[kind]));
            return false;
        }
        Game.Tackle.change(kind, item[kind], Game.Items.countOf(item));
        Game.MessageSystem.add('Stowed ' + item.name.toLowerCase() + ' in your tackle box.');
        return true;
    });
}
