/** =========================
 *  Campfires: built with the tinderbox outdoors, on a square of open
 *  ground beside the player that they pick (see buildAt), from deadwood gathered off nearby trees, when it isn't
 *  raining or snowing; or in the forest, deep enough for the weather
 *  (see sheltered: a level in for a drizzle, all the way in for a
 *  thunderstorm). A fire burns a couple of hours (faster in rain or snow,
 *  unless it's sheltered like that) and more wood keeps it going. Next to one, raw fish fillets cook
 *  (see Game.Fishing.cookFillets); near one it's warmer, and wet clothes
 *  dry faster (see Game.BodyHeat); at night it lights up the dark (drawn by the
 *  renderer). Nobody walks into a fire.
 *
 *  Building a fire, putting wood on it and cooking take a while: each is
 *  a job ({kind, minutes, done, carry, ...}) that plays out in real time
 *  on its own screen (see screens/game-screens.js), the clock running with
 *  it, and can be stopped partway (see updateWork, stopWork).
 *
 *  A fire is an entity, so it stays with its place when the player leaves
 *  and is there again (or has burned out) when they come back: position,
 *  descriptor, and campfire {until, at}: the game minute it burns out, and
 *  the last minute it was counted (for the rain).
 *  ========================= */

Game.Campfire = (function() {
    'use strict';
    const {inBounds} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    // --- Tunables ---

    const BUILD_MINUTES = 15;        // gathering wood and getting it going
    const FEED_MINUTES = 5;          // putting more wood on
    const BURN_MINUTES = 120;        // a new fire, and what more wood adds
    const MAX_MINUTES = 240;         // the most a fire can have left
    const WET_BURN = 3;              // in rain or snow a fire burns this many times as fast
    const WOOD_RANGE = 4;            // a tree within this many steps gives deadwood
    // Degrees (°F) a fire adds to how warm it feels (Game.BodyHeat), by steps away: 1, 2, 3, 4.
    const FIRE_WARMTH = [0, 35, 25, 12, 5];
    const COOK_RANGE = 1;            // cooking: right next to it
    const LOW_MINUTES = 20;          // a fire this close to out burns low
    const OUT_SAY_MINUTES = 10;      // burned out longer ago than this (while away): gone without a word
    const LIGHT_RADIUS = 4.5;        // tiles its light reaches at night (see the renderer)
    const MINUTES_PER_SECOND = 2;    // jobs play out at this many game minutes per real second

    // Cooking a stack of fillets: 5 minutes, and 10 more per lb.
    function cookMinutes(lb) {
        return Math.max(5, Math.min(40, Math.round(5 + 10 * lb)));
    }

    // --- The weather ---

    /**
     * Whether a fire can burn here in this weather: the weather is dry, or
     * the player is in the forest at least as many levels deep as the
     * weather is bad (Game.Weather.severity: 1 for a drizzle up to 3 for a
     * thunderstorm, the deepest the forest goes).
     */
    function sheltered() {
        const need = Game.Weather.severity();
        return need === 0 || (Game.Areas.where() === 'forest' && Game.Areas.depth() >= need);
    }

    // --- The fires here ---

    /** The burning fires in the live place: [{eid, x, y, fire}]. */
    function fires() {
        return Game.ECS.getEntitiesWith(['campfire', 'position']).map(eid => {
            const p = Game.ECS.getComponent(eid, 'position');
            return {eid, x: p.x, y: p.y, fire: Game.ECS.getComponent(eid, 'campfire')};
        });
    }

    /** The nearest fire within `range` steps of (x, y), or null. */
    function nearest(x, y, range) {
        let best = null, bestD = Infinity;
        for (const f of fires()) {
            const d = Math.max(Math.abs(f.x - x), Math.abs(f.y - y));
            if (d <= range && d < bestD) { best = f; bestD = d; }
        }
        return best;
    }

    /** Degrees (°F) the warmest fire adds at (x, y), counting only fires still burning at game minute `t` (default now). */
    function warmthAt(x, y, t = Game.Clock.preciseMinutes()) {
        let best = 0;
        for (const f of fires()) {
            if (!(f.fire.until > t)) continue;
            const d = Math.max(Math.abs(f.x - x), Math.abs(f.y - y));
            if (d < FIRE_WARMTH.length) best = Math.max(best, FIRE_WARMTH[d]);
        }
        return best;
    }

    /** The fire right next to the player (to cook on, or feed), or null. */
    function besidePlayer(playerEid) {
        const pos = Game.ECS.getComponent(playerEid, 'position');
        return pos ? nearest(pos.x, pos.y, COOK_RANGE) : null;
    }

    /** Minutes the fire `f` has left. */
    function minutesLeft(f) {
        return Math.max(0, f.fire.until - Game.Clock.preciseMinutes());
    }

    // --- Building ---

    function treeWithin(x, y, range) {
        const grid = Game.world.grid;
        for (let ty = y - range; ty <= y + range; ty++) {
            for (let tx = x - range; tx <= x + range; tx++) {
                if (inBounds(tx, ty) && grid[ty][tx].kind === 'tree') return true;
            }
        }
        return false;
    }

    /** Why a fire can't go at (x, y), or null when it can: open grass or sand with nothing on it. */
    function whyNotHere(x, y) {
        if (!inBounds(x, y)) return "You can't build a fire there.";
        const tile = Game.world.grid[y][x];
        if (Tile.isWater(tile)) return "You can't build a fire on the water!";
        if (tile.kind === 'tree') return 'Not right under a tree! Pick some open ground.';
        if (!tile.walkable || !(Tile.isGrass(tile) || tile.kind === 'sand')) return 'Pick a spot of open grass or sand for the fire.';
        if (Game.ECS.getEntitiesAt(x, y).length) return "There's something in the way there.";
        return null;
    }

    // The 8 squares around a tile: straight neighbours first.
    const AROUND = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

    /** Open ground beside (x, y) to build a fire on (see whyNotHere), or null. Straight neighbours first. */
    function groundBeside(x, y) {
        for (const [dx, dy] of AROUND) {
            if (!whyNotHere(x + dx, y + dy)) return {x: x + dx, y: y + dy};
        }
        return null;
    }

    /** Make a fire at (x, y) with `minutes` to burn. Returns its entity. */
    function place(x, y, minutes = BURN_MINUTES) {
        const eid = Game.ECS.createEntity();
        const now = Game.Clock.preciseMinutes();
        Game.ECS.addComponent(eid, 'position', {x, y});
        Game.ECS.addComponent(eid, 'descriptor', {name: 'Campfire', glyph: '^', color: 'orange'});
        Game.ECS.addComponent(eid, 'campfire', {until: now + minutes, at: now});
        return eid;
    }

    /**
     * Use the tinderbox: next to a fire, start putting more wood on it
     * (see startWork); otherwise, if a fire can be built here, pick the
     * square beside the player to build it on (the 'firePlace' screen,
     * starting at the first open one; then buildAt). Returns whether
     * either started.
     */
    function useTinderbox(playerEid) {
        if (Game.Areas.where() === 'cottage') return Game.Cottage.lightHearth(playerEid);
        if (!Game.Areas.outdoors()) {
            addMessage("You can't build a fire down here! Head back outside.");
            return false;
        }
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (!pos) return false;
        const beside = nearest(pos.x, pos.y, COOK_RANGE);
        const wet = sheltered() ? null : Game.Weather.precipType() || 'storm';
        if (beside) {
            if (minutesLeft(beside) > MAX_MINUTES - BURN_MINUTES / 2) {
                addMessage('The fire is burning well. It doesn\'t need more wood yet.');
                return false;
            }
            if (!treeWithin(pos.x, pos.y, WOOD_RANGE)) {
                addMessage('There\'s no more wood around here. Find some trees!');
                return false;
            }
            return startWork({kind: 'feed', minutes: FEED_MINUTES, fire: beside.eid});
        }
        if (wet) {
            const what = wet === 'snow' ? 'snow' : wet === 'storm' ? 'storm' : 'rain';
            addMessage(Game.Areas.where() === 'forest'
                ? 'Everything is still soaked! Push deeper into the forest to get out of the ' + what + '.'
                : 'Everything is soaked! You can\'t get a fire going in the ' + what + ' out here. Try the shelter of the forest.');
            return false;
        }
        if (!treeWithin(pos.x, pos.y, WOOD_RANGE)) {
            addMessage('There\'s no firewood around here. Find some TREES!');
            return false;
        }
        const spot = groundBeside(pos.x, pos.y);
        if (!spot) {
            addMessage('There\'s no clear ground right here for a fire.');
            return false;
        }
        Game.Events.emit('campfire.placeStarted', {spot});
        return true;
    }

    /**
     * Start building a fire at (x, y), a square beside the player (picked on
     * the 'firePlace' screen). Says why not and returns false when it can't go there.
     */
    function buildAt(playerEid, x, y) {
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (!pos) return false;
        const d = Math.max(Math.abs(x - pos.x), Math.abs(y - pos.y));
        const why = d !== 1 ? 'Build the fire right next to you.' : whyNotHere(x, y);
        if (why) {
            addMessage(why);
            return false;
        }
        return startWork({kind: 'build', minutes: BUILD_MINUTES, spot: {x, y}});
    }

    /**
     * Start cooking the raw fillets `item` on the fire beside the player
     * (see Game.Fishing.cookFillets when it's done). Returns whether it started.
     */
    function startCooking(item, playerEid) {
        if (!item || !item.raw || !(Game.Cottage.besideLitHearth(playerEid) || besidePlayer(playerEid))) return false;
        item.reusable = true;   // the stack stays in the bag while it cooks
        return startWork({kind: 'cook', minutes: cookMinutes(item.lb), item});
    }

    // --- Jobs: building, feeding, cooking, a little at a time ---

    // The job under way (the screen showing it holds it too), or null.
    let current = null;

    function startWork(job) {
        current = Object.assign({done: 0, carry: 0, finished: false}, job);
        Game.Events.emit('campfire.workStarted', {work: current});
        return true;
    }

    /** What the screen says for job `w`: {title, done, minutes, share}. */
    function describe(w) {
        const kind = w.item && ((Game.Fishing.BY_ID[w.item.species] || {}).name || 'fish').toLowerCase();
        const title = w.kind === 'build' ? 'Building a fire'
            : w.kind === 'feed' ? 'Putting wood on the fire'
                : 'Cooking the ' + kind;
        return {title, done: w.done, minutes: w.minutes, share: Math.min(1, (w.done + w.carry) / w.minutes)};
    }

    /**
     * Run job `w` for `seconds` of real time, MINUTES_PER_SECOND game
     * minutes each, the clock moving with it. Returns true when it's done
     * (and finished), else false.
     */
    function updateWork(w, seconds) {
        if (!w || w.finished) return true;
        w.carry += Math.max(0, seconds) * MINUTES_PER_SECOND;
        const step = Math.min(Math.floor(w.carry), w.minutes - w.done);
        if (step > 0) {
            Game.Clock.advance(step);
            w.done += step;
            w.carry -= step;
        }
        if (w.done < w.minutes) return false;
        finishWork(w);
        return true;
    }

    // Job `w` is done: the fire is lit, fed, or the fish cooked.
    function finishWork(w) {
        w.finished = true;
        if (current === w) current = null;
        const fire = w.fire !== undefined && Game.ECS.getComponent(w.fire, 'campfire');
        if (w.kind === 'build') {
            // On the square picked, unless something has moved onto it meanwhile.
            const why = whyNotHere(w.spot.x, w.spot.y);
            if (why) {
                addMessage(why + ' No fire.');
                return;
            }
            place(w.spot.x, w.spot.y);
            addMessage('You gather some deadwood and get a fire going. (' + w.minutes + ' min)');
        } else if (w.kind === 'feed') {
            if (!fire) { addMessage('The fire went out before you could feed it.'); return; }
            fire.until = Math.min(Game.Clock.preciseMinutes() + MAX_MINUTES, fire.until + BURN_MINUTES);
            addMessage('You put more wood on the fire.');
        } else if (w.kind === 'cook') {
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            if (!inv || !inv.items.includes(w.item)) return;
            const kind = ((Game.Fishing.BY_ID[w.item.species] || {}).name || 'fish').toLowerCase();
            const lb = w.item.lb;
            const done = Game.Fishing.cookFillets(w.item, inv);
            // Joined to the cooked stack of its kind: the raw one is used up.
            if (done.merged) inv.items.splice(inv.items.indexOf(w.item), 1);
            addMessage('You cook ' + Game.Fishing.weightText(lb) + ' of ' + kind + ' over the fire (' + w.minutes + ' min). Smells good!');
        }
    }

    /** Stop job `w` partway: the time spent is gone, and nothing comes of it. */
    function stopWork(w) {
        if (!w || w.finished) return;
        w.finished = true;
        if (current === w) current = null;
        addMessage(w.kind === 'build' ? 'You stop. No fire yet.'
            : w.kind === 'feed' ? 'You stop before putting the wood on.'
                : 'You take the fish off the fire, still raw.');
    }

    // --- Burning down ---

    /**
     * Each frame: fires burn down (faster in rain or snow), and go out at
     * the end. Says so when it happens with the player there.
     */
    function update() {
        if (!Game.Areas.outdoors()) return;
        const now = Game.Clock.preciseMinutes();
        // Sheltered deep enough in the forest, the weather doesn't reach it.
        const wet = Game.Weather.precipType() !== null && !sheltered();
        for (const f of fires()) {
            const gap = now - (f.fire.at === undefined ? now : f.fire.at);
            f.fire.at = now;
            // Rain counts only while the player is here to see it (a gap is time away).
            if (wet && gap > 0 && gap < 60) f.fire.until -= gap * (WET_BURN - 1);
            if (now < f.fire.until) continue;
            Game.ECS.destroyEntity(f.eid);
            if (now - f.fire.until <= OUT_SAY_MINUTES) addMessage(wet ? 'The rain puts out the campfire.' : 'The campfire burns out.');
        }
    }

    /**
     * How bright the fire `f`'s glow is at `seconds` (animation time): a slow,
     * uneven breathing between about 0.8 and 1 (a few seconds a swell),
     * each fire at its own pace, for the light it throws (see Game.Draw.softGlow).
     */
    function glowPulse(f, seconds) {
        const phase = f.x * 1.7 + f.y * 2.3;
        return 0.9 + 0.07 * Math.sin(seconds * 1.9 + phase) + 0.03 * Math.sin(seconds * 3.1 + phase * 1.3);
    }

    /** Whether the fire `f` has burned low (nearly out). */
    function burningLow(f) {
        return minutesLeft(f) < LOW_MINUTES;
    }

    return {
        BUILD_MINUTES, FEED_MINUTES, BURN_MINUTES, MAX_MINUTES, WET_BURN, WOOD_RANGE, FIRE_WARMTH, COOK_RANGE, LIGHT_RADIUS,
        MINUTES_PER_SECOND,
        cookMinutes,
        sheltered,
        fires,
        nearest,
        warmthAt,
        besidePlayer,
        minutesLeft,
        burningLow,
        glowPulse,
        place,
        useTinderbox,
        whyNotHere,
        buildAt,
        startCooking,
        /** The job under way (building, feeding, cooking), or null. */
        current: () => current,
        describe,
        updateWork,
        stopWork,
        update
    };
})();

// The tinderbox, used from the inventory: build a campfire, or feed one.
Game.Items.registerEffect('fire', (item, playerEid) => Game.Campfire.useTinderbox(playerEid));
