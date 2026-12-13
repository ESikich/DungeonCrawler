/** =========================
 *  Tip-ups: set lines through the ice, sold by Old Nils (see Game.Angler).
 *
 *  Out on the ice at a shore (Game.Areas.enterShore), use one from the pack
 *  to set it in a hole beside you, baited with a minnow from the tackle box.
 *  Up to MAX_OUT can be set at once (Minnesota's two lines through the ice).
 *  Then it's left to fish by itself: jig at your own hole, warm up at a fire,
 *  wander off. When a fish takes the minnow the flag springs up ("A flag's
 *  up!"). Walk into the tip-up while the fish is still on (HOLD_MINUTES or
 *  so) and you fight it as on a cast, with the hook set (Game.Fishing); too
 *  late and it's dropped the bait. Either way the tip-up is left empty.
 *
 *  Walking into a tip-up with no fish on opens its menu (the 'tipUp'
 *  screen): bait it again with a minnow (when it's empty), pull it up, or
 *  leave it be.
 *
 *  When the flag goes up, and on what, is worked out when it's baited: a
 *  quarter hour at a time ahead, by the odds there then (the time of day,
 *  the weather, Game.Fishing.rates for a minnow on a tip-up). So it fishes
 *  just the same whether you're there or not. A tip-up favours the hunters
 *  (pike, walleye, and burbot at night) over the perch that nibble a jig.
 *
 *  Left out when the ice goes out under it (see Game.Ice), a tip-up is lost.
 *  When that happens is worked out when it's set (lostAt), so it's gone
 *  whether you're there or not, and stops counting toward MAX_OUT.
 *
 *  A tip-up is an entity on the ice: {position, descriptor, tipUp}, kept
 *  with its place (Game.Places) like anything else there. Game.state.tipUps
 *  lists every one set, wherever it is ({id, lostAt}).
 *  ========================= */

Game.TipUps = (function() {
    'use strict';
    const {inBounds} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    // --- Tunables ---

    const MAX_OUT = 2;                // tip-ups set at once
    const HORIZON_MINUTES = 24 * 60;  // how far ahead a baited tip-up's bite is looked for
    const SLICE_MINUTES = 15;         // in steps this long
    const HOLD_MINUTES = [10, 25];    // how long a fish keeps the minnow after the flag (least, most)
    const THAW_STEP_MINUTES = 360;    // how finely the ice going out under one is looked for
    const THAW_HORIZON_DAYS = 250;    // (always within the winter)

    // What a tip-up fishes with, for Game.Fishing.rates and Game.Tackle.factor:
    // a live minnow hung near the bottom under the ice.
    const RIG = {id: 'tip-up', method: 'tipup', bait: 'minnow', offer: 'minnow', name: 'Tip-up'};

    // --- Where they are ---

    /** The tip-ups in the live place: [{eid, x, y, tip}]. */
    function here() {
        return Game.ECS.getEntitiesWith(['tipUp', 'position']).map(eid => {
            const p = Game.ECS.getComponent(eid, 'position');
            return {eid, x: p.x, y: p.y, tip: Game.ECS.getComponent(eid, 'tipUp')};
        });
    }

    function registry() {
        if (!Array.isArray(Game.state.tipUps)) Game.state.tipUps = [];
        return Game.state.tipUps;
    }

    /** How many tip-ups are set out now, wherever they are (lost ones don't count). */
    function out(now = Game.Clock.totalMinutes()) {
        const list = registry().filter(r => r.lostAt === null || now < r.lostAt);
        Game.state.tipUps = list;
        return list.length;
    }

    /** Whether the flag on `tip` is up now. */
    function flagUp(tip, now = Game.Clock.totalMinutes()) {
        return !!tip.baited && tip.flagAt !== null && now >= tip.flagAt;
    }

    // --- The bite, and the thaw ---

    /**
     * When a minnow set at (x, y) of `grid` at minute `t0` is taken, and by
     * what: {flagAt, dropAt, species, size, land}, or flagAt null for none
     * within HORIZON_MINUTES (or before the ice goes out under it).
     */
    function plan(grid, x, y, t0, rng = Math.random) {
        const F = Game.Fishing;
        const h = F.habitatAt(grid, x, y);
        const none = {flagAt: null, dropAt: null, species: null, size: null, land: 0};
        if (!h) return none;
        const pressure = F.pressureHere(t0, x, y);
        for (let t = t0; t < t0 + HORIZON_MINUTES; t += SLICE_MINUTES) {
            const env = F.environment(t);
            if (!F.icedAt(env, h)) return none;
            const list = F.rates(env, h, pressure, RIG);
            const perHour = list.reduce((sum, s) => sum + s.rate, 0);
            if (!(perHour > 0) || rng() >= 1 - Math.exp(-perHour * SLICE_MINUTES / 60)) continue;
            let pick = rng() * perHour, s = list[0];
            for (const entry of list) { pick -= entry.rate; if (pick <= 0) { s = entry; break; } }
            const sp = F.BY_ID[s.id];
            const flagAt = Math.round(t + rng() * SLICE_MINUTES);
            const hold = HOLD_MINUTES[0] + rng() * (HOLD_MINUTES[1] - HOLD_MINUTES[0]);
            return {flagAt, dropAt: flagAt + Math.round(hold), species: sp.id, size: F.rollSize(sp, rng), land: F.landMinutes(1)};
        }
        return none;
    }

    /** The first minute after `t0` that the ice at (x, y) of `grid` is gone (null: not this winter). */
    function thawAt(grid, x, y, t0) {
        const h = Game.Fishing.habitatAt(grid, x, y);
        if (!h) return t0;
        for (let t = t0 + THAW_STEP_MINUTES; t < t0 + THAW_HORIZON_DAYS * 1440; t += THAW_STEP_MINUTES) {
            if (Game.Ice.thickness(t, h.depth) <= 0) return t;
        }
        return null;
    }

    /** Bait `tip` (at x, y) with a minnow from the tackle box, and work out its bite from now. */
    function bait(tip, x, y, rng) {
        Game.Tackle.change('bait', 'minnow', -1);
        const now = Game.Clock.totalMinutes();
        Object.assign(tip, {setAt: now, baited: true, said: false}, plan(Game.world.grid, x, y, now, rng));
    }

    /** Leave `tip` empty: the minnow's gone, the flag reset. */
    function empty(tip) {
        Object.assign(tip, {baited: false, flagAt: null, dropAt: null, species: null, size: null});
    }

    function minnowsLeft() {
        return Game.Tackle.count('bait', 'minnow');
    }

    function minnowNote() {
        const left = minnowsLeft();
        return left === 0 ? ' That was your last minnow!' : ' (' + left + ' minnow' + (left === 1 ? '' : 's') + ' left)';
    }

    // --- Setting one ---

    // The 8 squares around a tile: straight neighbours first.
    const AROUND = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

    /** Why a tip-up can't go at (x, y), or null when it can: ice that holds, with nothing on it. */
    function whyNotHere(x, y) {
        if (!inBounds(x, y)) return 'Set it out on the ice.';
        const tile = Game.world.grid[y][x];
        if (!Tile.isIce(tile)) return 'Set it out on the ice.';
        if (!Tile.canWalk(tile)) return 'The ice is too thin there.';
        if (Game.ECS.getEntitiesAt(x, y).length) return "There's something in the way there.";
        return null;
    }

    /** An open spot beside (x, y) for a tip-up, or null. */
    function spotBeside(x, y) {
        for (const [dx, dy] of AROUND) {
            if (!whyNotHere(x + dx, y + dy)) return {x: x + dx, y: y + dy};
        }
        return null;
    }

    let nextId = 1;

    /**
     * Use a tip-up from the pack: set it in the ice beside the player,
     * baited with a minnow. Returns whether it was set (and so leaves the pack).
     */
    function set(playerEid, rng = Math.random) {
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (!pos) return false;
        if (Game.Areas.where() !== 'shore') {
            addMessage('Go down to the shore of a frozen lake to set a tip-up.');
            return false;
        }
        if (out() >= MAX_OUT) {
            addMessage('You already have ' + MAX_OUT + ' tip-ups out. That\'s the limit through the ice.');
            return false;
        }
        if (!(minnowsLeft() > 0)) {
            addMessage('You need a minnow to bait it. Old Nils sells them by the half dozen.');
            return false;
        }
        const spot = spotBeside(pos.x, pos.y);
        if (!spot) {
            addMessage('Stand out on the ice to set a tip-up, with open ice beside you.');
            return false;
        }
        const now = Game.Clock.totalMinutes();
        const id = Date.now().toString(36) + '-' + (nextId++);
        const tip = {id, lostAt: thawAt(Game.world.grid, spot.x, spot.y, now)};
        const eid = Game.ECS.createEntity();
        Game.ECS.addComponent(eid, 'position', {x: spot.x, y: spot.y});
        Game.ECS.addComponent(eid, 'descriptor', {name: 'Tip-up', glyph: '!', color: 'orange'});
        Game.ECS.addComponent(eid, 'tipUp', tip);
        bait(tip, spot.x, spot.y, rng);
        registry().push({id, lostAt: tip.lostAt});
        addMessage('You chip a hole, bait the tip-up with a minnow and set the flag.' + minnowNote());
        return true;
    }

    // --- Tending them ---

    function forget(tip) {
        Game.state.tipUps = registry().filter(r => r.id !== tip.id);
    }

    /** Take tip-up `eid` up out of the ice, back to the pack (a minnow still on it back in the tackle box). */
    function pullUp(eid) {
        const tip = Game.ECS.getComponent(eid, 'tipUp');
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const data = JSON.parse(JSON.stringify(Game.Items.dataFor('tipUp')));
        data.id = 'tipUp';
        if (!inv || Game.Items.roomFor(inv, data) < 1) {
            addMessage('Your pack is too full to carry the tip-up.');
            return false;
        }
        Game.Items.addToPack(inv, data);
        const minnowBack = tip && tip.baited && !flagUp(tip);
        const minnowPacked = minnowBack && Game.Tackle.change('bait', 'minnow', 1);
        if (minnowBack && !minnowPacked) {
            const pos = Game.ECS.getComponent(eid, 'position');
            Game.Items.createFromData(Game.Tackle.supply('bait', 'minnow'), pos.x, pos.y);
        }
        if (tip) forget(tip);
        Game.ECS.destroyEntity(eid);
        addMessage('You pull up the tip-up' + (minnowPacked ? ' and keep the minnow.' : minnowBack ? '. The minnow is on the ice.' : '.'));
        return true;
    }

    /** Bait empty tip-up `eid` again with a minnow. Returns whether it did. */
    function rebait(eid) {
        const tip = Game.ECS.getComponent(eid, 'tipUp');
        const p = Game.ECS.getComponent(eid, 'position');
        if (!tip || !p || tip.baited) return false;
        if (!(minnowsLeft() > 0)) {
            addMessage('You\'re out of minnows. Old Nils sells them by the half dozen.');
            return false;
        }
        bait(tip, p.x, p.y);
        addMessage('You bait the tip-up with a minnow and set the flag.' + minnowNote());
        return true;
    }

    /** What can be done with tip-up `eid` (its menu): [{id, name, ok, why}]. */
    function options(eid) {
        const tip = Game.ECS.getComponent(eid, 'tipUp');
        const rows = [];
        if (tip && !tip.baited) {
            const left = minnowsLeft();
            rows.push({id: 'bait', name: 'Bait it with a minnow', ok: left > 0, why: left > 0 ? left + ' left' : 'no minnows'});
        }
        rows.push({id: 'pull', name: 'Pull it up', ok: true, why: ''});
        rows.push({id: 'leave', name: 'Leave it', ok: true, why: ''});
        return rows;
    }

    /** Do option `id` (see options) with tip-up `eid`. Returns whether it did something. */
    function choose(eid, id) {
        if (id === 'bait') return rebait(eid);
        if (id === 'pull') return pullUp(eid);
        return id === 'leave';
    }

    /** What the menu says about tip-up `eid` now. */
    function status(eid) {
        const tip = Game.ECS.getComponent(eid, 'tipUp');
        if (!tip) return '';
        return tip.baited ? 'Baited with a minnow. No flag yet.' : 'Empty: no bait on it.';
    }

    /**
     * The player walked into tip-up `eid`. A flag with the fish still on:
     * the fight, on the 'fishing' screen ('tipUp.fight'). A flag too late:
     * the bait's gone. No flag: its menu ('tipUp.tend').
     */
    function bump(eid) {
        const tip = Game.ECS.getComponent(eid, 'tipUp');
        const pos = Game.ECS.getComponent(eid, 'position');
        if (!tip || !pos) return;
        const now = Game.Clock.totalMinutes();
        if (!flagUp(tip, now)) {
            Game.Events.emit('tipUp.tend', {eid});
            return;
        }
        if (now >= tip.dropAt) {
            empty(tip);
            addMessage('The flag\'s up, but the minnow is gone. Whatever took it dropped it.');
            return;
        }
        const F = Game.Fishing;
        const sp = F.BY_ID[tip.species];
        const h = F.habitatAt(Game.world.grid, pos.x, pos.y);
        const run = {
            ok: true, phase: 'bite', waited: 0, carry: 0, until: 0,
            plan: {ok: true, x: pos.x, y: pos.y, t: tip.flagAt, h, rig: null, sp, size: tip.size, land: tip.land,
                wait: Math.max(1, Math.round(tip.flagAt - tip.setAt))},
            hook: F.hooksetFor(sp, tip.size)
        };
        empty(tip);
        addMessage('You grab the line on the tip-up. Something\'s on!');
        Game.Events.emit('tipUp.fight', {run, target: {x: pos.x, y: pos.y}});
    }

    /**
     * Once a frame, in the live place: a flag that's just gone up says so,
     * and a tip-up the ice has gone out under is lost.
     */
    function watch() {
        if (!Game.world || !Game.world.grid) return;
        const now = Game.Clock.totalMinutes();
        for (const {eid, tip} of here()) {
            if (tip.lostAt !== null && tip.lostAt !== undefined && now >= tip.lostAt) {
                forget(tip);
                Game.ECS.destroyEntity(eid);
                addMessage('The ice has gone out where you left a tip-up. It\'s gone to the bottom of the lake.');
                continue;
            }
            if (tip.said || !flagUp(tip, now)) continue;
            tip.said = true;
            if (now < tip.dropAt) addMessage('A flag\'s up on your tip-up! Go and get it!');
        }
    }

    return {RIG, MAX_OUT, HOLD_MINUTES, HORIZON_MINUTES, here, out, flagUp, plan, thawAt, set, bump, pullUp, rebait,
        options, choose, status, watch, whyNotHere};
})();

Game.Items.registerEffect('tipUp', (item, playerEid) => Game.TipUps.set(playerEid));
