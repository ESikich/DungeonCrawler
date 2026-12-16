/** =========================
 *  Fishing: a cast and what comes of it. Casting (at once, for the
 *  simulation and tests, or in real time: the wait, the hook set, reeling
 *  in), the fish landed and the choice to keep it or let it go, the
 *  stringer, cleaning, the fillets in the bag, and the catch log.
 *
 *  What bites, where and when, and how big, is the model in fishing.js;
 *  this adds to the same Game.Fishing. The state of a cast or a cleaning
 *  in progress belongs to its screen (see screens/fishing-screens.js) and
 *  is passed in; only the stringer, which outlasts those screens, is kept
 *  in Game.state.
 *  ========================= */

Object.assign(Game.Fishing, (function() {
    'use strict';
    const {inBounds, clamp} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const {RANGE, MAX_WAIT, BY_ID, GUIDE, whenItBites, isWater, environment, habitatAt, rates,
        pressureHere, addPressure, rollSize, bignessOf, landChance} = Game.Fishing;

    // Landing a fish, unhooking it and baiting up again: longer the farther
    // out it was hooked (about 8 minutes at 3 tiles, 11 at a lure's full reach).
    const LAND_BASE_MINUTES = 6;
    const LAND_MINUTES_PER_TILE = 0.6;
    /** Minutes to land a fish hooked `tiles` from the angler. */
    function landMinutes(tiles) {
        return Math.max(1, Math.round(LAND_BASE_MINUTES + LAND_MINUTES_PER_TILE * tiles));
    }
    const LOST_MINUTES = 3;       // baiting up again after one gets away
    // Cleaning a fish: minutes = 3 + 4·√lb, times how fiddly the kind is
    // (pike and muskie have Y-bones to cut around; bullheads and burbot are
    // skinned; carp and suckers are bony). A bluegill takes about 5 minutes,
    // a 2 lb walleye 9, a 4 lb pike 17.
    const CLEAN_FUSS = {pike: 1.7, muskie: 1.5, burbot: 1.4, bullhead: 1.4, carp: 1.5, sucker: 1.5};
    const FILLET_YIELD = 0.4;     // share of a fish's weight that ends up as fillets
    const RAW_HEAL = 0.6;         // raw fillets heal this share of what cooked ones would
    const SERVING_LB = 0.25;      // eating fillets: a serving (4 oz) at a time
    const RAW_SICK_CHANCE = 0.15; // a serving of raw fish upsets your stomach this often...
    const RAW_SICK_HP = 3;        // ...costing this much health (never the last), and it does you no good
    // XP, under a monster's (3-20 a kill): landing a fish is CATCH_XP, plus
    // one for every CATCH_XP_LB pounds (up to CATCH_XP_SIZE_MAX more), plus
    // NEW_SPECIES_XP the first time you land its kind, whether you keep it or
    // not. Cleaning one is 1, and one more for every CLEAN_XP_MINUTES it takes
    // (a bluegill 1, a 4 lb pike 2, the biggest muskie 4).
    const CATCH_XP = 2, CATCH_XP_LB = 2, CATCH_XP_SIZE_MAX = 4, NEW_SPECIES_XP = 3;
    const CLEAN_XP_MINUTES = 15;
    /** XP for landing a fish `size` ({lb}); `isNew`: the first of its kind. */
    function catchXP(size, isNew) {
        return CATCH_XP + Math.min(CATCH_XP_SIZE_MAX, Math.floor(size.lb / CATCH_XP_LB)) + (isNew ? NEW_SPECIES_XP : 0);
    }
    /** XP for cleaning a fish that takes `minutes`. */
    function cleanXP(minutes) {
        return 1 + Math.floor(minutes / CLEAN_XP_MINUTES);
    }
    const CLEAN_MINUTES_PER_SECOND = 2;   // cleaning plays out at this many game minutes per real second


    function weightText(lb) {
        return lb < 1 ? Math.max(1, Math.round(lb * 16)) + ' oz' : lb.toFixed(1) + ' lb';
    }

    /** Game minutes to clean a fish of species `sp` and `size`. */
    function cleanMinutes(sp, size) {
        return clamp(Math.round((3 + 4 * Math.sqrt(size.lb)) * (CLEAN_FUSS[sp.id] || 1)), 2, 45);
    }

    /**
     * The fillets from a cleaned fish of species `sp` and `size`: their
     * weight (lb), the HP they heal raw (heal) and cooked (cookedHeal, for
     * when there's a fire to cook on), and what they're worth.
     */
    function fishItem(sp, size) {
        const cookedHeal = clamp(Math.round((3 + 6 * Math.sqrt(size.lb)) * sp.food), 1, 40);
        return {
            species: sp.id, lb: size.lb * FILLET_YIELD, heal: Math.max(1, Math.round(cookedHeal * RAW_HEAL)), cookedHeal,
            value: Math.max(1, Math.round(sp.value[0] + sp.value[1] * size.lb))
        };
    }

    // --- The fillets in the bag: a stack for each kind, a running total of weight ---

    // Raw and cooked fillets of a kind are separate stacks.
    function filletsInBag(inv, species, raw = true) {
        return inv ? inv.items.find(it => it.id === 'fillets' && it.species === species && !!it.raw === raw) : null;
    }

    /**
     * Whether the fillets of all of `species` (ids, repeats fine) fit in the
     * bag: a kind already there stacks onto it; each new kind takes a slot.
     */
    function filletsFit(species) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        if (!inv) return false;
        const newKinds = new Set(species.filter(id => !filletsInBag(inv, id)));
        return Game.Items.packItems(inv).filter(it => it.kind !== 'catch').length + newKinds.size <= inv.capacity;
    }

    /** Whether there's room for one more fish of species `id`, with what's marked to clean on the stringer. */
    function canStoreFillets(id) {
        return filletsFit(stringerFish().filter(f => f.choice === 'clean').map(f => f.species).concat(id));
    }

    /** Bring the fillets item's name, next serving and description up to date with its totals. */
    function refreshFillets(item) {
        const share = Math.min(1, SERVING_LB / item.lb);
        item.heal = Math.max(1, Math.round(item.hp * share));
        const kind = (BY_ID[item.species] || {name: 'Fish'}).name;
        // Raw, the fish they came from (assets/sprites/fish); cooked, a fillet off the fire.
        item.sprite = item.raw ? 'fish.' + item.species : 'cookedFishFillet';
        const serving = ' Eat a serving (' + weightText(Math.min(SERVING_LB, item.lb)) + ') to fill up and heal ' + item.heal + ' HP';
        if (item.raw) {
            item.name = kind + ' fillets (' + weightText(item.lb) + ')';
            item.desc = weightText(item.lb) + ' of raw ' + kind.toLowerCase() + ' fillets.' + serving + ', or cook them by a campfire first.';
        } else {
            item.name = 'Cooked ' + kind.toLowerCase() + ' (' + weightText(item.lb) + ')';
            item.desc = weightText(item.lb) + ' of ' + kind.toLowerCase() + ', cooked over a fire.' + serving + '.';
        }
        return item;
    }

    /** Add the fillets of a fish (fishItem) to its kind's stack in the bag. Returns false with nowhere to put them. */
    function addFillets(inv, part) {
        let item = filletsInBag(inv, part.species);
        if (!item) {
            if (Game.Items.packFull(inv)) return false;
            const sp = BY_ID[part.species] || {};
            item = {id: 'fillets', species: part.species, kind: 'fish', glyph: 'f', color: sp.color || '#f9b',
                rarity: sp.rarity || 'common', effect: 'eat', raw: true, lb: 0, hp: 0, cookedHp: 0, value: 0};
            inv.items.push(item);
        }
        item.lb += part.lb;
        item.hp += part.heal;
        item.cookedHp += part.cookedHeal;
        item.value += part.value;
        refreshFillets(item);
        return true;
    }

    /**
     * Cook the raw fillets `item` (in the bag `inv`): they heal what cooked
     * fish does, and join the cooked stack of their kind if there is one.
     * Returns {minutes, merged} (merged: the raw stack is used up).
     */
    function cookFillets(item, inv) {
        const minutes = Game.Campfire.cookMinutes(item.lb);
        const cooked = filletsInBag(inv, item.species, false);
        if (cooked) {
            cooked.lb += item.lb;
            cooked.hp += item.cookedHp;
            cooked.cookedHp += item.cookedHp;
            cooked.value += item.value;
            refreshFillets(cooked);
            return {minutes, merged: true, item: cooked};
        }
        item.raw = false;
        item.hp = item.cookedHp;
        refreshFillets(item);
        return {minutes, merged: false, item};
    }

    function removeFillets(item, lb, heal) {
        const share = lb / item.lb;
        item.hp = Math.max(0, item.hp - heal);
        item.cookedHp *= 1 - share;
        item.value = Math.round(item.value * (1 - share));
        item.lb = Math.max(0, item.lb - lb);
        if (item.lb > 0) refreshFillets(item);
    }

    /** Eat a serving (or what's left). At zero pounds left the item is used up. */
    function eatFillets(item) {
        const lb = Math.min(SERVING_LB, item.lb);
        const heal = item.heal;
        removeFillets(item, lb, heal);
        if (item.lb < 0.01) item.lb = 0;
        return {lb, heal, left: item.lb};
    }

    /** Give away one full serving, combining raw or cooked stacks in pack order. */
    function giveFilletServing(inv) {
        const stacks = inv.items.filter(item => item.id === 'fillets' && item.lb > 0);
        if (stacks.reduce((sum, item) => sum + item.lb, 0) < SERVING_LB) return false;
        let left = SERVING_LB;
        for (const item of stacks) {
            const lb = Math.min(item.lb, left);
            removeFillets(item, lb, item.hp * (lb / item.lb));
            if (!item.lb) inv.items.splice(inv.items.indexOf(item), 1);
            left -= lb;
            if (left <= 0) break;
        }
        return true;
    }

    function logCatch(sp, size) {
        if (!Game.state.fishLog) Game.state.fishLog = {};
        const entry = Game.state.fishLog[sp.id];
        const isNew = !entry;
        const now = Game.Clock.totalMinutes();
        const e = entry || {caught: 0, bestLb: 0, bestInches: 0, firstDay: Game.Clock.day(), firstAt: now};
        e.caught++;
        e.lastAt = now;
        const best = size.lb > e.bestLb;
        if (best) { e.bestLb = size.lb; e.bestInches = size.inches; e.bestAt = now; }
        Game.state.fishLog[sp.id] = e;
        return {isNew, best: best && !isNew};
    }

    /** Whether (x, y) is within `range` tiles of (px, py) (default RANGE; see rangeFor for each rig). */
    function inRange(px, py, x, y, range = RANGE) {
        return Math.hypot(x - px, y - py) <= range + 1e-9;
    }

    /**
     * Get a cast from the player to (x, y) ready: what bites and when,
     * drawn from the odds there now. {ok: false, reason} when it can't be
     * done, else {ok: true, x, y, wait (minutes, Infinity for none), sp,
     * size}. Nothing happens to the clock yet.
     *
     * A casting lure fishes its retrieve (plan.retrieve, see
     * Game.Fishing.retrieveFrom): the odds are those along the way, and a
     * bite or snag happens on one tile of it (plan.at), at a minute the lure
     * is there.
     */
    function planCast(x, y, rng, rig = null) {
        const eid = Game.world.playerEid;
        const p = Game.ECS.getComponent(eid, 'position');
        const grid = Game.world.grid;
        const h = habitatAt(grid, x, y);
        if (!p || !inRange(p.x, p.y, x, y, Game.Fishing.rangeFor(rig))) return {ok: false, reason: 'range'};
        if (!h) return {ok: false, reason: 'land'};
        const env = environment();
        if (env.thunder > 0.3) {
            addMessage("Lightning! It's not safe to fish in a thunderstorm.");
            return {ok: false, reason: 'thunder'};
        }
        const iced = Game.Fishing.icedAt(env, h);
        if (rig) {
            const u = Game.Tackle.usable(rig, iced);
            if (!u.ok) {
                addMessage(rig.name + ': ' + u.why + '. Press T for your tackle box.');
                return {ok: false, reason: 'rig', why: u.why};
            }
        }
        const retrieve = Game.Fishing.fishesRetrieve(rig) ? Game.Fishing.retrieveFrom(grid, p.x, p.y, x, y) : null;
        const along = retrieve ? Game.Fishing.retrieveRates(env, retrieve, (tx, ty) => pressureHere(env.t, tx, ty), rig) : null;
        const list = along ? along.list : rates(env, h, pressureHere(env.t, x, y), rig);
        const perHour = list.reduce((sum, s) => sum + s.rate, 0);
        const wait = perHour > 0 ? -Math.log(Math.max(1e-9, rng())) / perHour * 60 : Infinity;
        addMessage(iced ? 'You chip a hole in the ice and drop your line...'
            : rig ? 'You cast your ' + rig.name.toLowerCase() + '...' : 'You cast your line...');
        const maxWait = Game.Fishing.maxWaitFor(rig);
        const base = {ok: true, x, y, t: env.t, h, rig, retrieve, maxWait};
        // Snags: somewhere in the wait, rocks and weeds may catch the line
        // first (along a retrieve: on one of its tiles, the snaggier the likelier).
        const snagOdds = !rig ? 0 : retrieve ? Game.Fishing.retrieveSnagChance(rig, retrieve) : Game.Tackle.snagChance(rig, h);
        const before = Math.min(maxWait, wait);
        if (snagOdds && rng() < snagOdds) {
            let snagAt = 1 + Math.floor(rng() * before * 0.999), at = null;
            if (retrieve) {
                at = pickWeighted(retrieve.tiles, tile => tile.w * Game.Tackle.snagChance(rig, tile.h), rng);
                snagAt = Game.Fishing.minuteOnTile(retrieve, at, snagAt, before);
            }
            if (snagAt !== null && snagAt < before) {
                const tile = retrieve ? retrieve.tiles[at] : null;
                return Object.assign(base, {snagAt, wait: snagAt, rng, at: tile ? {x: tile.x, y: tile.y, i: at} : null, h: tile ? tile.h : h});
            }
        }
        if (wait > maxWait) return Object.assign(base, {wait: Infinity});
        // Which fish: by its share of the bites.
        const sp = BY_ID[list[pickWeighted(list, s => s.rate, rng)].id];
        if (!retrieve) {
            return Object.assign(base, {wait: Math.max(1, Math.round(wait)), sp, size: rollSize(sp, rng),
                land: landMinutes(Math.hypot(x - p.x, y - p.y))});
        }
        // Along a retrieve: on which tile (by how much it bites there, and
        // how long the lure spends there), at the nearest minute it's there.
        const rateOn = tileList => (tileList.find(s => s.id === sp.id) || {rate: 0}).rate;
        const at = pickWeighted(retrieve.tiles, (tile, i) => tile.w * rateOn(along.perTile[i]), rng);
        const minute = Game.Fishing.minuteOnTile(retrieve, at, Math.max(1, wait), maxWait);
        if (minute === null) return Object.assign(base, {wait: Infinity});
        const tile = retrieve.tiles[at];
        const lure = Game.Fishing.lureAt(retrieve, minute);   // where it is when it's hit
        return Object.assign(base, {wait: minute, sp, size: rollSize(sp, rng), at: {x: tile.x, y: tile.y, i: at}, h: tile.h,
            land: landMinutes(Math.hypot(lure.x - p.x, lure.y - p.y))});
    }

    /** Index of an entry of `list` drawn by `weight(entry, i)`. */
    function pickWeighted(list, weight, rng) {
        const w = list.map(weight);
        let pick = rng() * w.reduce((a, b) => a + b, 0);
        for (let i = 0; i < list.length; i++) {
            pick -= w[i];
            if (pick <= 0 && w[i] > 0) return i;
        }
        for (let i = list.length - 1; i >= 0; i--) if (w[i] > 0) return i;
        return list.length - 1;
    }

    /**
     * Fishing pressure from the cast `plan`: on the tile a fish bit on (or
     * the one aimed at); with nothing biting along a retrieve, spread along it.
     */
    function pressPlan(plan, amount) {
        const r = plan.retrieve;
        if (plan.at || !r) {
            const at = plan.at || plan;
            addPressure(plan.t, at.x, at.y, amount);
            return;
        }
        const weight = r.tiles.reduce((sum, tile) => sum + tile.w, 0);
        for (const tile of r.tiles) addPressure(plan.t, tile.x, tile.y, amount * tile.w / weight);
    }

    /** The line snagged after plan.snagAt minutes (the clock already ran): maybe lost tackle. */
    function snagged(plan) {
        addMessage(Game.Tackle.snag(plan.rig, plan.h, plan.rng));
        return {ok: true, waited: plan.snagAt, bite: false, snag: true};
    }

    /**
     * A fish took the bait: live bait is gone whether it's hooked or not.
     * What's left is told at the end of the bite's message (plan.baitNote).
     */
    function biteTakesBait(plan) {
        plan.baitNote = plan.rig ? Game.Tackle.spendBait(plan.rig) : '';
    }

    /** A cast that reached its wait limit for nothing (the clock already ran). */
    function noBite(plan) {
        pressPlan(plan, 0.1 * plan.maxWait / MAX_WAIT);
        addMessage(plan.maxWait + ' minutes pass without a bite.');
        return {ok: true, waited: plan.maxWait, bite: false};
    }

    /**
     * The bite on `plan` (after its wait) got away: the clock runs while
     * baiting up again. `how` is the message's reason.
     */
    function lostBite(plan, how) {
        const {sp, size} = plan;
        pressPlan(plan, 0.4);
        Game.Clock.advance(LOST_MINUTES);
        const when = 'After ' + plan.wait + ' minute' + (plan.wait === 1 ? '' : 's') + ', a bite! ';
        const text = how || (bignessOf(sp, size) > 0.6 ? 'Something big pulls hard... and it gets away.' : 'It shakes the hook and gets away.');
        addMessage(when + text + (plan.rig && plan.rig.bait ? Game.Tackle.baitTakenNote(plan.rig.bait) : ''));
        return {ok: true, waited: plan.wait, bite: true, species: sp.id, size, caught: false};
    }

    /**
     * The fish on `plan` is landed (the landing time already ran, or runs
     * here with `runClock`): logged, and waiting on keep or let go. The
     * result's `catch` is that choice, for decide (and the 'catch' screen).
     */
    function landBite(plan, runClock) {
        const {sp, size} = plan;
        pressPlan(plan, 1);
        if (runClock) Game.Clock.advance(plan.land);
        const eid = Game.world.playerEid;
        const item = fishItem(sp, size);
        const record = logCatch(sp, size);
        const when = 'After ' + plan.wait + ' minute' + (plan.wait === 1 ? '' : 's') + ', a bite! ';
        addMessage(when + 'You land a ' + sp.name + ': ' + size.inches + ' in, ' + weightText(size.lb) + '.'
            + (record.best ? ' A new personal best!' : '') + (plan.baitNote || ''));
        Game.Combat.gainXP(catchXP(size, record.isNew), 'a catch');
        // Keep it or let it go: the player decides (see decide). The rules
        // (season, size, today's limit) and room in the bag (for the fillets
        // of everything on the stringer) can rule out keeping.
        const rule = Game.FishingRules.verdict(sp.id, size.inches, Game.Astro.date(Game.Clock.day()), Game.FishingRules.todaysTally());
        const mustRelease = rule.keep ? null : 'You have to let it go: ' + rule.why + '.';
        const pending = {
            species: sp.id, size, item, isNew: record.isNew, best: record.best,
            mustRelease, choice: mustRelease ? 'release' : 'keep',
            page: record.isNew ? 'guide' : 'choice'
        };
        return {ok: true, waited: plan.wait, bite: true, species: sp.id, size, caught: true, legal: rule.keep, mustRelease, item, catch: pending};
    }

    /**
     * Cast from the player to (x, y) and see it through at once: wait for
     * a bite (the clock runs), and land the fish or lose it by the odds
     * (landChance). For the simulation and tests; in play, startCast runs
     * it in real time with the hook set by hand. Returns what happened:
     * {ok, reason} when it can't be done, else {waited, bite, species,
     * size, caught, item, catch (a landed fish's choice, for decide)}.
     */
    function cast(x, y, rng = Math.random, rig = null) {
        const plan = planCast(x, y, rng, rig);
        if (!plan.ok) return plan;
        if (plan.snagAt) {
            Game.Clock.advance(plan.snagAt);
            return snagged(plan);
        }
        if (plan.wait === Infinity) {
            Game.Clock.advance(plan.maxWait);
            return noBite(plan);
        }
        Game.Clock.advance(plan.wait);
        biteTakesBait(plan);
        return rng() < landChance(plan.sp, plan.size) ? landBite(plan, true) : lostBite(plan);
    }

    // --- Fishing in real time: waiting, the hook set, reeling in ---

    // How each kind takes the bait, for the hook set: `speed` of the marker
    // (times HOOK_SPEED), `zone` (width of the target, times the usual),
    // `window` (times HOOK_WINDOW seconds before it lets go). Sunfish nibble fast; bullheads
    // swallow it and wait; crappie have paper mouths and muskie bony ones.
    const HOOKSET = {
        bluegill: {speed: 1.4}, pumpkinseed: {speed: 1.4}, rockbass: {speed: 1.2, zone: 1.2},
        perch: {speed: 1.25}, crappie: {zone: 0.7}, walleye: {zone: 0.8, window: 2},
        largemouth: {speed: 1.2, zone: 1.1}, smallmouth: {speed: 1.3}, pike: {speed: 1.3, zone: 1.1},
        muskie: {speed: 1.5, zone: 0.7}, bullhead: {speed: 0.7, zone: 1.3, window: 3.5},
        burbot: {speed: 0.8, zone: 1.2, window: 3}, carp: {speed: 0.8, zone: 0.9}, sucker: {speed: 0.7, zone: 1.2, window: 3},
        sturgeon: {speed: 0.6, zone: 0.9, window: 3}, cisco: {speed: 1.2, zone: 0.8}, laketrout: {speed: 1.1},
        coho: {speed: 1.4}, chinook: {speed: 1.4, zone: 0.8}
    };
    const HOOK_SPEED = 0.4;      // bar widths a second for a usual fish (2.5 s across)
    const HOOK_WINDOW = 1.8;     // times each kind's window: time for about two passes
    const WAIT_MINUTES_PER_SECOND = 4;    // the wait for a bite plays out this fast (30 minutes in 7.5 s)
    const REEL_MINUTES_PER_SECOND = 4;    // and landing a fish (8 minutes in 2 s)

    /**
     * The hook set for a bite from `sp` of `size`: the target zone (share
     * of the bar, as wide as the odds of landing it allow: smaller for big
     * fish), how fast the marker sweeps (faster for big ones) and how long
     * there is to strike.
     */
    function hooksetFor(sp, size, rng = Math.random) {
        const k = HOOKSET[sp.id] || {};
        const width = clamp(0.32 * landChance(sp, size) * (k.zone || 1), 0.08, 0.4);
        return {
            width, start: 0.1 + rng() * (0.8 - width),
            speed: HOOK_SPEED * (k.speed || 1) * (0.8 + 0.5 * bignessOf(sp, size)),
            window: HOOK_WINDOW * (k.window || 2.5), pos: 0, dir: 1, left: HOOK_WINDOW * (k.window || 2.5),
            heavy: bignessOf(sp, size) > 0.6
        };
    }

    /**
     * Cast to (x, y), to play out in real time (see updateFishing). Returns
     * planCast's {ok: false, reason} when it can't be done, else the cast
     * in progress, {ok: true, phase, plan, ...}: the 'fishing' screen holds
     * it and passes it to updateFishing, setHook and reelIn.
     */
    function startCast(x, y, rng = Math.random, rig = Game.Tackle.current()) {
        const plan = planCast(x, y, rng, rig);
        if (!plan.ok) return plan;
        return {ok: true, phase: 'wait', plan, waited: 0, carry: 0,
            until: plan.wait === Infinity ? plan.maxWait : plan.wait};
    }

    /** The cast `f` is over: phase 'done', with what happened in f.result (its `catch` when a fish was landed). */
    function finish(f, result) {
        f.phase = 'done';
        f.result = result;
        return 'done';
    }

    /** Run the clock `rate` game minutes a second for `seconds`, up to `limit` minutes in all. */
    function runFor(f, seconds, rate, limit) {
        f.carry += seconds * rate;
        const step = Math.min(Math.floor(f.carry), limit - f.waited);
        if (step > 0) {
            Game.Clock.advance(step);
            f.waited += step;
            f.carry -= step;
        }
        return f.waited >= limit;
    }

    /**
     * Move the cast `f` (from startCast) along by `seconds` of real time:
     * the wait (the clock runs), then on a bite the marker sweeps until the
     * hook is set (see setHook) or the fish lets go, then reeling in.
     * Returns the phase it's in, or 'done' when the cast is over.
     */
    function updateFishing(f, seconds) {
        if (!f || f.phase === 'done') return 'done';
        const dt = Math.max(0, seconds);
        if (f.phase === 'wait') {
            if (!runFor(f, dt, WAIT_MINUTES_PER_SECOND, f.until)) return 'wait';
            if (f.plan.snagAt) return finish(f, snagged(f.plan));
            if (f.plan.wait === Infinity) return finish(f, noBite(f.plan));
            f.phase = 'bite';
            biteTakesBait(f.plan);
            f.hook = hooksetFor(f.plan.sp, f.plan.size);
            return 'bite';
        }
        if (f.phase === 'bite') {
            const h = f.hook;
            h.pos += h.dir * h.speed * dt;
            while (h.pos > 1 || h.pos < 0) {
                if (h.pos > 1) { h.pos = 2 - h.pos; h.dir = -1; }
                if (h.pos < 0) { h.pos = -h.pos; h.dir = 1; }
            }
            h.left -= dt;
            if (h.left > 0) return 'bite';
            return finish(f, lostBite(f.plan, 'You were too slow: it drops the bait.'));
        }
        if (f.phase === 'reel') {
            f.reeled = (f.reeled || 0);
            f.carry += dt * REEL_MINUTES_PER_SECOND;
            const step = Math.min(Math.floor(f.carry), f.plan.land - f.reeled);
            if (step > 0) { Game.Clock.advance(step); f.reeled += step; f.carry -= step; }
            if (f.reeled < f.plan.land) return 'reel';
            return finish(f, landBite(f.plan, false));
        }
        return 'done';
    }

    /**
     * Strike! On a bite, with the marker in the zone the fish is hooked
     * (reeling in starts); outside it, it gets away. Returns 'hooked',
     * 'missed', or null when there's no bite to strike at.
     */
    function setHook(f) {
        if (!f || f.phase !== 'bite') return null;
        const h = f.hook;
        if (h.pos >= h.start && h.pos <= h.start + h.width) {
            f.phase = 'reel';
            f.carry = 0;
            f.reeled = 0;
            return 'hooked';
        }
        finish(f, lostBite(f.plan, h.pos < h.start ? 'You struck too soon: it spits the hook.' : 'You struck too late: it spits the hook.'));
        return 'missed';
    }

    /** Reel in before a bite: the time waited is spent, and the spot rests a little. */
    function reelIn(f) {
        if (!f || f.phase !== 'wait') return false;
        pressPlan(f.plan, 0.1 * f.waited / MAX_WAIT);
        addMessage('You reel in after ' + f.waited + ' minute' + (f.waited === 1 ? '' : 's') + '.');
        finish(f, {ok: true, waited: f.waited, bite: false, reeledIn: true});
        return true;
    }

    /**
     * The player's choice for the fish just landed (`c`, a cast result's
     * `catch`): keep it on the stringer (if allowed) or let it go. Returns
     * {kept}, or null with no fish.
     *
     * A kept fish counts toward today's limit at once: Minnesota doesn't
     * allow culling, so letting it go later doesn't give the place back.
     */
    function decide(c, keep) {
        if (!c || c.decided) return null;
        c.decided = true;
        const sp = BY_ID[c.species];
        let kept = false;
        if (keep && !c.mustRelease) {
            if (!Game.state.stringer) Game.state.stringer = {fish: [], row: 0};
            Game.state.stringer.fish.push({species: sp.id, size: c.size, choice: canStoreFillets(sp.id) ? 'clean' : 'release'});
            Game.FishingRules.count(sp.id, c.size.inches, Game.FishingRules.todaysTally());
            kept = true;
            addMessage('You put the ' + sp.name + ' on your stringer.');
        } else {
            addMessage('You let the ' + sp.name + ' go.');
        }
        return {kept};
    }

    /** What the catch screen shows for the fish waiting on a choice (`c`, see decide). */
    function catchCard(c) {
        const sp = BY_ID[c.species];
        const entry = (Game.state.fishLog || {})[sp.id] || {caught: 1, bestInches: c.size.inches};
        const weight = weightText(c.size.lb);
        if (c.page === 'guide') {
            const guide = GUIDE[sp.id] || {};
            const rules = Game.FishingRules.describe(sp.id, Game.Astro.date(Game.Clock.day()));
            return {
                species: sp.id,
                title: 'New fish: ' + sp.name + '!',
                sections: [
                    {heading: null, lines: wrapText(sp.desc, 56)},
                    {heading: 'Where and when', lines: wrapText((guide.where || '') + ' ' + whenItBites(sp)
                        + (Game.Tackle.bestFor(sp.id) ? ' Takes ' + Game.Tackle.bestFor(sp.id) + ' best.' : ''), 56)},
                    {heading: 'Eating', lines: wrapText(guide.eating || '', 56)},
                    {heading: 'Minnesota rules', lines: [].concat(...rules.map(r => wrapText(r, 56)))}
                ]
            };
        }
        const lines = [
            c.size.inches + ' in, ' + weight + (c.best ? '  (a new personal best!)' : ''),
            '',
            'Cleaned (' + cleanMinutes(sp, c.size) + ' min): ' + weightText(c.item.lb) + ' of fillets, +' + c.item.heal + ' HP raw.',
            'Caught so far: ' + entry.caught + '. Best: ' + entry.bestInches + ' in.'
        ];
        const held = stringerFish();
        if (held.length) {
            lines.push('On your stringer: ' + held.length + ' (' + stringerMinutes(held) + ' min to clean).');
        }
        if (c.mustRelease) lines.push('', ...wrapText(c.mustRelease, 44));
        return {species: sp.id, title: 'You caught a ' + sp.name + '!', lines, canKeep: !c.mustRelease, choice: c.choice, meter: sizeMeter(sp, c.size.inches),
            cleanMinutes: cleanMinutes(sp, c.size), stringerMinutes: stringerMinutes(held)};
    }

    // --- The stringer: kept fish, alive until you're done fishing ---

    function hasStringer() {
        return Game.ECS.getComponent(Game.world.playerEid, 'inventory')?.items.some(it => it.effect === 'stringer');
    }

    function stringerFish() {
        return Game.state.stringer?.fish || [];
    }

    function stowLegacyCatches() {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const loose = inv?.items.filter(it => it.kind === 'catch');
        if (!loose?.length) return;
        if (!Game.state.stringer) Game.state.stringer = {fish: [], row: 0};
        Game.state.stringer.fish.push(...loose);
        inv.items = inv.items.filter(it => it.kind !== 'catch');
    }

    function removeCatch(fish) {
        const list = stringerFish();
        list.splice(list.indexOf(fish), 1);
    }

    function stringerMinutes(fish) {
        return fish.reduce((sum, f) => sum + cleanMinutes(BY_ID[f.species], f.size) - (f.cleaned || 0), 0);
    }

    /**
     * Mark fish `row` on the stringer to be cleaned or let go (`choice`,
     * or the other one when left out). Cleaning is refused with nowhere in
     * the bag for fillets. Returns whether it changed.
     */
    function markStringer(row, choice) {
        const s = Game.state.stringer;
        const f = s && stringerFish()[row];
        if (!f) return false;
        const want = choice || (f.choice === 'clean' ? 'release' : 'clean');
        if (want === f.choice) return false;
        if (want === 'clean' && !canStoreFillets(f.species)) return false;
        f.choice = want;
        return true;
    }

    /** What the stringer screen shows, when putting the pole away. */
    function stringerCard() {
        const s = Game.state.stringer;
        const fish = stringerFish();
        const cleaning = fish.filter(f => f.choice === 'clean');
        const minutes = stringerMinutes(cleaning);
        const rows = fish.map(f => {
            const sp = BY_ID[f.species];
            return {name: sp.name, size: f.size.inches + ' in, ' + weightText(f.size.lb), minutes: cleanMinutes(sp, f.size) - (f.cleaned || 0),
                heal: fishItem(sp, f.size).heal, choice: f.choice};
        });
        const done = Game.Clock.totalMinutes() + minutes;
        const hh = String(Math.floor(done % 1440 / 60)).padStart(2, '0'), mm = String(done % 60).padStart(2, '0');
        return {
            title: 'Done fishing?', rows, row: s ? s.row : 0,
            summary: cleaning.length
                ? 'Cleaning ' + cleaning.length + ' takes ' + minutes + ' min, until ' + hh + ':' + mm + '.'
                : 'Letting them all go takes no time.',
            note: 'Fish let go now still count toward today\'s limit.'
        };
    }

    /**
     * Put the pole away: let go the fish marked 'release' at once, then
     * start cleaning the rest, one at a time, as real time passes (see
     * updateCleaning); with nothing to clean, it's done here. Returns the
     * cleaning in progress (the 'cleaning' screen holds it), or null when
     * there's nothing to clean.
     */
    function startCleaning() {
        const s = Game.state.stringer;
        const fish = stringerFish();
        // The ones to clean, as long as their kinds fit in the bag; the rest go back.
        const toClean = [];
        for (const f of fish) {
            if (f.choice === 'clean' && filletsFit(toClean.map(x => x.species).concat(f.species))) toClean.push(f);
        }
        for (const f of fish) if (!toClean.includes(f)) removeCatch(f);
        const goBack = fish.length - toClean.length;
        if (goBack) addMessage('You let ' + goBack + ' fish go.');
        if (!toClean.length) {
            Game.state.stringer = null;
            return null;
        }
        s.row = 0;
        return {carry: 0, cleaned: 0, minutes: 0};
    }

    /** With cleaning `c` under way: the fish being cleaned now (the first on the stringer), with its minutes done and needed. */
    function cleaningNow(c) {
        const f = stringerFish()[0];
        if (!c || !f) return null;
        return {fish: f, species: BY_ID[f.species], done: f.cleaned || 0, needed: cleanMinutes(BY_ID[f.species], f.size)};
    }

    /**
     * Run the cleaning `c` (from startCleaning) for `seconds` of real time, CLEAN_MINUTES_PER_SECOND
     * game minutes each: the clock moves with it, and each fish's fillets
     * go in the bag when it's done. Returns 'done' when the last one is
     * finished (the stringer is empty), else false. Stopping partway is
     * just not running it any more: the fish left stay on the stringer (a
     * half-cleaned one keeps its progress).
     */
    function updateCleaning(c, seconds) {
        if (!c) return false;
        c.carry += Math.max(0, seconds) * CLEAN_MINUTES_PER_SECOND;
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        let now;
        while ((now = cleaningNow(c)) && c.carry >= 1) {
            const step = Math.min(Math.floor(c.carry), now.needed - now.done);
            Game.Clock.advance(step);
            c.carry -= step;
            c.minutes += step;
            now.fish.cleaned = now.done + step;
            if (now.fish.cleaned < now.needed) continue;
            removeCatch(now.fish);
            addFillets(inv, fishItem(now.species, now.fish.size));   // (room was checked in startCleaning)
            c.cleaned++;
            addMessage('You clean the ' + now.species.name.toLowerCase() + ' (' + now.needed + ' min).');
            Game.Combat.gainXP(cleanXP(now.needed), 'cleaning');
        }
        if (stringerFish().length) return false;
        if (c.cleaned > 1) addMessage('All cleaned: ' + c.cleaned + ' fish in ' + c.minutes + ' minutes.');
        Game.state.stringer = null;
        return 'done';
    }

    /**
     * For the size meter on the catch card: the lengths a catch of species
     * `sp` runs to (most of them), the typical middle 80% and the median,
     * the size rules along it, and where a fish `inches` long falls.
     */
    function sizeMeter(sp, inches) {
        const m = sp.size.inches, sd = sp.size.spread;
        const zones = Game.FishingRules.sizeZones(sp.id, Game.Astro.date(Game.Clock.day()));
        const marks = zones.map(z => z.from).filter(x => x > 0);
        const lo = Math.min(m * Math.exp(-2.4 * sd), inches * 0.95);
        const hi = Math.min(sp.size.max, Math.max(m * Math.exp(2.6 * sd), inches * 1.05, ...marks.map(x => x * 1.08)));
        return {lo, hi, median: m, p10: m * Math.exp(-1.2816 * sd), p90: m * Math.exp(1.2816 * sd), inches, zones};
    }

    function wrapText(text, width) {
        const lines = [];
        let line = '';
        for (const word of text.split(' ')) {
            if ((line + ' ' + word).trim().length > width) { lines.push(line); line = word; }
            else line = (line + ' ' + word).trim();
        }
        if (line) lines.push(line);
        return lines;
    }

    // --- Choosing where to cast ---

    /** Where the cast cursor starts: the nearest water in range of the player (or null). */
    function startTarget() {
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const grid = Game.world.grid;
        // Out on the ice, fish a hole right where you stand.
        if (inBounds(p.x, p.y) && Tile.isIce(grid[p.y][p.x])) return {x: p.x, y: p.y};
        let best = null;
        for (let y = p.y - RANGE; y <= p.y + RANGE; y++) {
            for (let x = p.x - RANGE; x <= p.x + RANGE; x++) {
                if (!inBounds(x, y) || !inRange(p.x, p.y, x, y) || !isWater(grid[y][x])) continue;
                const d = Math.hypot(x - p.x, y - p.y);
                // A couple of tiles out reads best as a first cast.
                const score = Math.abs(d - 2);
                if (!best || score < best.score) best = {x, y, score};
            }
        }
        return best ? {x: best.x, y: best.y} : null;
    }

    // --- The fishing pole: kept on the menu's fishing page (it takes no pack
    // slot), and fished with by pressing F ---

    function inventory() {
        return Game.world && Game.ECS.getComponent(Game.world.playerEid, 'inventory');
    }

    /** The fishing pole the player has, or null. */
    function pole() {
        const inv = inventory();
        return inv ? inv.items.find(it => it.effect === 'fish') || null : null;
    }

    /**
     * Fish with the pole (F): beside water, down to the shore; at the shore,
     * aim a cast. Returns whether it did anything (nothing without a pole).
     */
    function usePole() {
        const p = pole();
        return !!p && Game.Items.useInventoryItem(inventory().items.indexOf(p));
    }

    return {
        landMinutes, LOST_MINUTES, SERVING_LB, CLEAN_MINUTES_PER_SECOND, WAIT_MINUTES_PER_SECOND, HOOKSET,
        RAW_SICK_CHANCE, RAW_SICK_HP,
        weightText, cleanMinutes, fishItem, addFillets, cookFillets, eatFillets, giveFilletServing, inRange, startTarget,
        cast, hooksetFor, startCast, updateFishing, setHook, reelIn, decide, catchCard,
        hasStringer, stowLegacyCatches, stringerFish, markStringer, stringerCard, startCleaning, cleaningNow, updateCleaning,
        pole, usePole
    };
})());

// The fishing pole and fillets, used from the inventory.
(function() {
    'use strict';
    const {inBounds, clamp} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    /**
     * Which way water lies from (x, y): a straight step {x, y} toward it, and the
     * water tile found, or null if none is beside it. Straight neighbours come
     * first; water only on a diagonal counts as lying to that side.
     */
    function waterDirectionFrom(x, y) {
        const grid = Game.world.grid;
        const isWater = (tx, ty) => inBounds(tx, ty) && Tile.isWater(grid[ty][tx]);
        const steps = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]];
        for (const [dx, dy] of steps) {
            if (isWater(x + dx, y + dy)) {
                return {x: dx, y: dx !== 0 ? 0 : dy, tile: grid[y + dy][x + dx]};
            }
        }
        return null;
    }

    /**
     * Whether the pole would do something where the player stands: beside
     * water outdoors (down to the shore), or at the shore within casting range
     * of it. (The HUD offers F/A FISH only then.)
     */
    Game.Fishing.canFish = function(playerEid = Game.world.playerEid) {
        if (!Game.Fishing.pole() || !Game.Areas.outdoors()) return false;
        if (Game.Areas.where() === 'shore') return !!Game.Fishing.startTarget();
        const pos = Game.ECS.getComponent(playerEid, 'position');
        return !!(pos && waterDirectionFrom(pos.x, pos.y));
    };

    // Beside water, the fishing pole takes you down to the shore (see
    // Game.Areas.enterShore); at the shore, it aims a cast.
    Game.Items.registerEffect('stringer', () => {
        if (Game.Fishing.stringerFish().length) Game.Events.emit('fishing.reviewCatch');
        else addMessage('Your stringer is empty.');
        return true;
    });

    Game.Items.registerEffect('manageCatch', () => {
        Game.Events.emit('fishing.reviewCatch');
        return true;
    });

    Game.Items.registerEffect('fish', (item, playerEid) => {
        if (!Game.Areas.outdoors()) {
            addMessage('Stand right next to WATER to fish!');
            return false;
        }
        if (Game.Areas.where() === 'shore') {
            // Pick where to cast, starting from `target` (the 'cast' screen).
            const target = Game.Fishing.startTarget();
            if (!target) {
                addMessage('Stand within ' + Game.Fishing.RANGE + ' steps of the water to cast!');
                return false;
            }
            Game.Events.emit('fishing.aimStarted', {target});
            return true;
        }
        const pos = Game.ECS.getComponent(playerEid, 'position');
        const dir = pos && waterDirectionFrom(pos.x, pos.y);
        if (!dir) {
            addMessage('Stand right next to WATER to fish!');
            return false;
        }
        if (!Game.Areas.enterShore(dir.x, dir.y, dir.tile)) {
            addMessage("You cast your line... but nothing's biting yet.");
            return false;
        }
        return true;
    });

    // A stack of fish fillets. Raw, right next to a campfire: cook the lot
    // (it takes a while: see Game.Campfire.startCooking).
    // Otherwise eat a serving, to fill up and heal; a raw serving can turn
    // your stomach instead. The stack stays until the last of it is eaten.
    Game.Items.registerEffect('eat', (item, playerEid, roll = Math.random()) => {
        const hp = Game.ECS.getComponent(playerEid, 'health');
        if (!hp) return false;
        const weight = Game.Fishing.weightText;
        const kind = ((Game.Fishing.BY_ID[item.species] || {}).name || 'fish').toLowerCase();
        if (item.raw && Game.Campfire.startCooking(item, playerEid)) return true;
        if (!Game.Hunger.canEat()) {
            addMessage("You're too full to eat any more.");
            return false;
        }
        const meal = Game.Fishing.eatFillets(item);
        item.reusable = meal.left > 0;
        const left = meal.left > 0 ? ' ' + weight(meal.left) + ' left.' : ' That was the last of it.';
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (item.raw && !Game.Creative.enabled && roll < Game.Fishing.RAW_SICK_CHANCE) {
            const lost = Math.min(Game.Fishing.RAW_SICK_HP, hp.hp - 1);
            hp.hp -= Math.max(0, lost);
            addMessage('You eat ' + weight(meal.lb) + ' of raw ' + kind + '... and your stomach turns. Ugh!' + (lost > 0 ? ' (-' + lost + ' HP)' : '') + left);
            return true;
        }
        Game.Hunger.eat(meal.lb * Game.Hunger.FISH_PER_LB);
        const before = hp.hp;
        hp.hp = clamp(hp.hp + meal.heal, 0, Game.Effects.maxHp(playerEid));
        const healed = hp.hp - before;
        if (pos && healed > 0) {
            Game.Events.emit('player.healed', {entityId: playerEid, position: {x: pos.x, y: pos.y}, amount: healed, source: 'fish'});
        }
        addMessage('You eat ' + weight(meal.lb) + ' of ' + (item.raw ? 'raw ' : 'cooked ') + kind + ' (+' + healed + ' HP).' + Game.Hunger.afterMeal() + left);
        return true;
    });
})();
