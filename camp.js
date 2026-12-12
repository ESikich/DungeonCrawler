/** =========================
 *  Camping: the bedroll's rules (sleep through the night by water and a
 *  tree or rock; shelter under a tree from a storm; nap under a tree when
 *  sleepy; in the forest it keeps the rain and lightning off, see
 *  bedrollShelters), collapsing from tiredness (Game.Tiredness), healing while asleep
 *  (less when hungry, see Game.Hunger), waking up, the warning that night is coming, and what turns up around
 *  camp (the start bedroll, the first night's fishing pole). The clock
 *  side of sleeping is Game.Clock.
 *  ========================= */

Game.Camp = (function() {
    'use strict';
    const {inBounds} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    // The bedroll does three things. At night, camped by water and a tree or
    // rock, sleep until dawn. In the day, in rain, snow or thunder, shelter
    // under a tree until it clears (or night falls). In fair daylight, when
    // sleepy, nap under a tree for a while.
    function sleepIndoors(playerEid, bed) {
        if (monsterInSight(playerEid)) {
            addMessage('Too dangerous! Monsters are close by.');
            return false;
        }
        const night = Game.Clock.isNight();
        addMessage(bed ? 'You settle into the cottage bed.' : 'You roll out your bedroll on the cottage floor.');
        startSleeping(playerEid, night ? 'night' : 'nap', night ? undefined : Game.Tiredness.NAP_MINUTES);
        Game.state.sleep.inBed = bed;
        return true;
    }

    function useBed(playerEid) {
        return Game.Cottage.besideBed(playerEid) && sleepIndoors(playerEid,true);
    }

    function inOpenWater(pos) {
        const tile = pos && Game.world.grid[pos.y][pos.x];
        return Tile.isWater(tile) && !Tile.isIce(tile);
    }

    function useBedroll(playerEid) {
        if (Game.Areas.where() === 'cottage') return sleepIndoors(playerEid,false);
        if (!Game.Areas.outdoors()) {
            addMessage("You can't camp down here! Head back outside.");
            return false;
        }
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (inOpenWater(pos)) {
            addMessage('Head to shore to roll out your bedroll.');
            return false;
        }
        const spot = pos ? campSiteAt(pos.x, pos.y) : {tree: false, rock: false, water: false};
        const night = Game.Clock.isNight();
        const stormy = !night && Game.Weather.isStormy();
        const nap = !night && !stormy;

        if (nap && !Game.Tiredness.canNap()) {
            addMessage("It's still daytime, and you're not sleepy! Your bedroll is for nighttime, for hiding from storms, or for a nap when you're sleepy.");
            return false;
        }
        if (nap && !spot.tree) {
            addMessage('Stand right next to a TREE to take a nap in its shade!');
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
        if (monsterInSight(playerEid)) {
            addMessage('Too dangerous! Monsters are close by.');
            return false;
        }
        const kind = night ? 'night' : (stormy ? 'shelter' : 'nap');
        addMessage(night ? 'You roll out your bedroll and snuggle in...'
            : stormy ? 'You curl up under the tree and wait for the storm to pass...'
                : 'You lie down in the shade for a nap...');
        // Only the forest keeps the weather off a bedroll (see bedrollShelters).
        if (Game.Weather.isStormy() && Game.Areas.where() !== 'forest') {
            addMessage("Out here in the open, it won't keep the weather off. The forest would.");
        }
        startSleeping(playerEid, kind, kind === 'nap' ? Game.Tiredness.NAP_MINUTES : undefined);
        return true;
    }

    /** Whether a living monster is in the player's sight. */
    function monsterInSight(playerEid) {
        const vision = Game.ECS.getComponent(playerEid, 'vision');
        return Game.ECS.getEntitiesWith(['ai', 'position']).some(function(eid) {
            const p = Game.ECS.getComponent(eid, 'position');
            const hp = Game.ECS.getComponent(eid, 'health');
            return (!hp || hp.hp > 0) && (!vision || vision.visible.has(p.x + ',' + p.y));
        });
    }

    /**
     * Fall asleep (kind 'night', 'shelter', 'nap' or 'collapse'; see
     * Game.Clock.startSleep), for `minutes` if given. Returns the minutes.
     */
    function startSleeping(playerEid, kind, minutes) {
        minutes = Game.Clock.startSleep(Date.now(), kind, minutes);
        const hp = Game.ECS.getComponent(playerEid, 'health');
        Game.state.sleep.missingHp = hp ? Math.max(0, Game.Effects.maxHp(playerEid) - hp.hp) : 0;
        Game.state.sleep.healed = 0;
        // Hungry, sleep heals less; ravenous, not at all (Game.Hunger).
        Game.state.sleep.healShare = Game.Hunger.sleepHealShare();
        Game.Tiredness.startRest(Game.state.sleep);
        Game.Hunger.startRest(Game.state.sleep);
        Game.BodyHeat.startRest(Game.state.sleep);
        Game.Events.emit('player.sleepStarted', {entityId: playerEid, minutes, kind});
        return minutes;
    }

    /** Too tired to stay awake: fall asleep right here, anywhere, for a few hours. */
    function collapse(playerEid) {
        addMessage("You can't keep your eyes open... You fall asleep right where you are!");
        return startSleeping(playerEid, 'collapse', Game.Tiredness.COLLAPSE_MINUTES);
    }

    /**
     * What's around (x, y) for camping: whether a tree, rock or water is among
     * its 8 neighbours.
     */
    function campSiteAt(x, y) {
        const grid = Game.world.grid;
        const camp = {tree: false, rock: false, water: false};
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if ((dx === 0 && dy === 0) || !inBounds(x + dx, y + dy)) continue;
                const kind = grid[y + dy][x + dx].kind;
                if (kind === 'tree') camp.tree = true;
                if (kind === 'rock') camp.rock = true;
                if (Tile.isWater(grid[y + dy][x + dx])) camp.water = true;
            }
        }
        return camp;
    }

    /**
     * While carrying the bedroll outdoors: a hint when the player is standing
     * where it would work (shown as a badge on screen), else null.
     */
    function campHint(playerEid) {
        if (!Game.Areas.outdoors()) return null;
        const inv = Game.ECS.getComponent(playerEid, 'inventory');
        if (!inv || !inv.items.some(item => item.effect === 'sleep')) return null;
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (!pos || inOpenWater(pos)) return null;
        const spot = campSiteAt(pos.x, pos.y);
        if (spot.tree && !Game.Clock.isNight() && Game.Weather.isStormy()) {
            return 'Good spot to wait out the storm!';
        }
        if (spot.water && (spot.tree || spot.rock)) return 'Good camping spot!';
        if (spot.tree && !Game.Clock.isNight() && !Game.Weather.isStormy() && Game.Tiredness.canNap()) {
            return 'Good spot for a nap!';
        }
        return null;
    }

    // Sleep heals at a steady rate: this long heals half the health that was
    // missing at bedtime. Shorter sleeps heal less and longer ones more (long
    // winter nights heal more, to balance the harder winter), never past max HP.
    const HALF_HEAL_SLEEP_MINUTES = 8 * 60;

    /**
     * HP a night's sleep has healed after `minutesSlept`, for `missingHp`
     * missing at bedtime, and `healShare` of the usual healing (less when
     * hungry, see Game.Hunger).
     */
    function sleepHealing(missingHp, minutesSlept, healShare = 1) {
        const share = Math.max(0, minutesSlept) / HALF_HEAL_SLEEP_MINUTES * Math.max(0, healShare);
        return Math.min(missingHp, Math.ceil(missingHp / 2 * share - 1e-9));
    }

    /**
     * While a night's sleep runs, raise health along with the clock (call after
     * each Game.Clock.updateSleep with the sleep it was given).
     */
    function healWhileSleeping(sleep, playerEid) {
        if (!sleep || sleep.kind !== 'night' || !sleep.missingHp) return;
        const slept = Math.min(Game.Clock.totalMinutes(), sleep.to) - sleep.from;
        const target = sleepHealing(sleep.missingHp, slept, sleep.healShare === undefined ? 1 : sleep.healShare);
        const hp = Game.ECS.getComponent(playerEid, 'health');
        if (!hp || target <= (sleep.healed || 0)) return;
        const before = hp.hp;
        hp.hp = Math.min(Game.Effects.maxHp(playerEid), hp.hp + target - (sleep.healed || 0));
        sleep.healed = target;
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (pos && hp.hp > before) {
            Game.Events.emit('player.healed', {
                entityId: playerEid, position: {x: pos.x, y: pos.y}, amount: hp.hp - before, source: 'sleep'
            });
        }
    }

    /** When a sleep ends (kind 'night', 'shelter', 'nap' or 'collapse'). */
    function wakeUp(kind, playerEid, sleep) {
        if (kind === 'nap') {
            addMessage(Game.Tiredness.canNap()
                ? 'You wake up from your nap. Still a little sleepy.'
                : 'You wake up from your nap feeling refreshed!');
            return;
        }
        if (kind === 'collapse') {
            addMessage('You wake up on the ground, stiff and still tired. Find a real camping spot!');
            return;
        }
        if (kind === 'shelter') {
            addMessage(Game.Clock.isNight()
                ? "It's getting dark! Time to find a camping spot."
                : (Game.Weather.isStormy()
                    ? 'The storm is still going. Time to move on!'
                    : 'The storm is over. You pack up your bedroll.'));
            return;
        }
        const healed = sleep && sleep.healed || 0;
        addMessage(healed > 0
            ? 'Good morning! You made it through the night and feel better. (+' + healed + ' HP)'
            : 'Good morning! You made it through the night.');
        if (Game.Tiredness.canNap()) addMessage("You didn't get much sleep. You're still tired.");
        if (sleep && sleep.healShare < 1 && sleep.missingHp > 0) {
            addMessage(sleep.healShare > 0 ? 'You were too hungry to rest well.' : 'Your empty stomach kept you from resting.');
        }
        if (Game.Hunger.stage().from >= 60) addMessage('You wake up hungry. Find something to eat!');
        const chilled = Game.BodyHeat.wakeNote();
        if (chilled) addMessage(chilled);
        if (kind === 'night' && Game.Areas.where() === 'cottage' && !Game.state.fishingPoleGiven) {
            Game.Places.live().fishingGearDue = true;
        }
        if (sleep && sleep.fishingPoleLeft) addMessage('Something is lying on the shore nearby...');
    }

    /**
     * Put the bedroll on the ground a couple of steps from the start spawn, off
     * the trail to the dungeon (which runs straight up from the spawn), on a
     * tile the player can walk to: found by walking out from the spawn, so a
     * walkable pocket boxed in by rocks or trees is never chosen.
     */
    function placeStartBedroll(spawn) {
        const grid = Game.world.grid;
        const steps = new Map([[spawn.x + ',' + spawn.y, 0]]);
        const queue = [{x: spawn.x, y: spawn.y, d: 0}];
        let best = null;
        while (queue.length) {
            const {x, y, d} = queue.shift();
            if (d > 0 && x !== spawn.x && grid[y][x].kind !== 'dungeonEntrance') {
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
     * The first time the player sleeps through a night, a fishing pole (with a
     * tackle box) turns up on the shore near their camp, halfway through the night (call after each
     * Game.Clock.updateSleep with the sleep it was given). Returns its entity on
     * the step it's left, else null.
     */
    function deliverFishingPole(sleep, playerEid) {
        if (!sleep || sleep.kind !== 'night' || Game.state.fishingPoleGiven) return null;
        if (!Game.Areas.outdoors()) return null;
        if (Game.Clock.totalMinutes() < (sleep.from + sleep.to) / 2) return null;
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (!pos) return null;
        const spot = shoreSpotNear(pos.x, pos.y, playerEid);
        if (!spot) return null;   // nowhere fitting: try again another night
        sleep.fishingPoleLeft = true;
        return leaveFishingGear(spot);
    }

    function leaveFishingGear(spot) {
        Game.state.fishingPoleGiven = true;
        Game.Items.create('tackleBox', spot.x, spot.y);
        return Game.Items.create('fishingPole', spot.x, spot.y);
    }

    /**
     * Open ground beside water a few steps from (x, y), for leaving something
     * on the shore: sand first, then in sight of the player, then about 3 steps
     * away. Null if there's none within 6 steps.
     */
    function shoreSpotNear(x, y, playerEid) {
        const grid = Game.world.grid;
        const vision = Game.ECS.getComponent(playerEid, 'vision');
        const R = 6;
        let best = null;
        for (let ty = y - R; ty <= y + R; ty++) {
            for (let tx = x - R; tx <= x + R; tx++) {
                if (!inBounds(tx, ty) || (tx === x && ty === y)) continue;
                const tile = grid[ty][tx];
                if (!tile.walkable) continue;
                const sand = tile.kind === 'sand';
                if (!sand && !Tile.isGrass(tile)) continue;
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
     * Once a day, outdoors, shortly before dark: warn that night is coming
     * (to find a camping spot, if the player has the bedroll). Checked each
     * frame while the game is in play.
     */
    function checkSunsetWarning() {
        if (!Game.Areas.outdoors()) return;
        if (Game.Clock.isSleeping() || Game.state.sunsetWarnedDay === Game.Clock.day()) return;
        if (!Game.Clock.isNearSunset()) return;
        Game.state.sunsetWarnedDay = Game.Clock.day();
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const hasBedroll = inv && inv.items.some(item => item.effect === 'sleep');
        addMessage(hasBedroll
            ? 'The sun is getting low! Find a camping spot soon.'
            : 'The sun is getting low. Night is coming!');
    }

    /**
     * Whether the player is in the bedroll now: asleep for the night,
     * sheltering from bad weather, or napping (not out cold where they fell).
     */
    function inBedroll() {
        const sleep = Game.state.sleep;
        return !!sleep && !sleep.inBed && sleep.kind !== 'collapse';
    }

    /**
     * Whether the bedroll is keeping the weather off: in it, in the forest
     * (under the trees, any level in). Then the rain doesn't wet you further
     * (Game.BodyHeat) and the lightning can't hit you (Game.Thunderbolts).
     * Out in the open, or at the shore, it does neither.
     */
    function bedrollShelters() {
        return inBedroll() && Game.Areas.where() === 'forest';
    }

    return {
        useBedroll, useBed,
        inBedroll,
        bedrollShelters,
        monsterInSight,
        collapse,
        checkSunsetWarning,
        campSiteAt,
        campHint,
        sleepHealing,
        healWhileSleeping,
        wakeUp,
        placeStartBedroll,
        deliverFishingPole,
        leaveFishingGear
    };
})();

// The bedroll, used from the inventory: sleep through the night or shelter from a storm.
Game.Items.registerEffect('sleep', (item, playerEid) => Game.Camp.useBedroll(playerEid));
