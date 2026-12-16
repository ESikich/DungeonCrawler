/** =========================
 *  Body heat and wetness: how warm the player is, -100 (hypothermic) to
 *  +100 (heatstroke), 0 comfortable; and how wet, 0 (dry) to 100 (soaked).
 *
 *  Body heat never jumps to the weather: it drifts toward a target (an
 *  hour or so to get most of the way there), so a short walk in a
 *  blizzard is fine and a night out in one isn't. The target comes from
 *  how warm it feels where the player is (feelsLike):
 *
 *    the air temperature, outdoors (cave air follows a small share of the surface temperature swing)
 *    - wind chill when it's cold (less in a forest, or behind a tree or rock
 *      on the side the wind blows from)
 *    + heat index when it's hot and muggy
 *    + sun: strong midday sun through a clear sky, less in shade
 *    + a campfire, the closer the warmer (too close on a hot day is too hot)
 *    + walking or fighting (bodies make heat)
 *    - being wet, more in the wind
 *
 *  Wetness builds in rain or snow (less under a tree or in a forest),
 *  and all at once wading into water; it dries off with time, faster in
 *  warm sun and wind, fastest by a fire. In the bedroll in the forest
 *  (Game.Camp.bedrollShelters) it stays as it is: no wetter, and no drier.
 *
 *  Like hunger (Game.Hunger) it follows the game clock wherever the player
 *  is, and asleep too. Stages each side do more the further out they go:
 *  chilly or warm, a little more tiring (and the cold a little hungrier);
 *  cold or hot, more so; freezing or overheated also sap strength;
 *  hypothermic or heatstroke cost health, though never the last of it.
 *  Being wet tires you too.
 *
 *  Game.state.bodyHeat holds it: {level, wet, at, stage, wetStage,
 *  hurtCarry, hurtSaidAt, nextMutter}, `at` being the game minute
 *  (Game.Clock.preciseMinutes) last counted.
 *  ========================= */

Game.BodyHeat = (function() {
    'use strict';
    const {inBounds, clamp} = Game.Util;
    const {Tile} = Game;
    const {addAmbient: addMessage} = Game.MessageSystem;

    // --- Tunables ---

    const TAU_MINUTES = 60;            // body heat gets ~63% of the way to its target in this long
    const UNDERGROUND_F = 24;          // cave air before surface weather

    // Feeling this warm (°F) is comfortable; past either edge the target
    // moves `perDegree` for each degree further out.
    const COMFORT = {low: 50, high: 85, coldPerDegree: 1.6, hotPerDegree: 3};

    const ACTIVITY_F = {rest: 0, walk: 8, fight: 12};
    const SUN_F = 12;                  // the high summer sun through a clear sky
    const SHADE = {forest: 0.3, tree: 0.6};        // share of the sun left
    const SHELTER = {forest: 0.4, lee: 0.5};       // share of the wind left
    const WET_CHILL = {base: 15, perMph: 0.5, maxMph: 20};   // °F off when soaked

    // Wetness per game minute.
    const WET = {
        rain: 2.5,                     // in a downpour; scaled by how hard it falls
        snow: 0.4,                     // snow wets this share as much as rain
        under: {tree: 0.3, forest: 0.5},
        dry: 0.2,                      // drying, at 60°F in still shade
        dryUnderground: 0.15,
        fire: 2.5,                     // more drying right by a fire
        wading: 100                    // stepping into water
    };

    // From `from` (how far from 0) out. hunger, tiring: how much faster
    // they build; strength: STR lost; hurtMinutes:
    // 1 HP lost each this many minutes awake (never the last).
    const COLD = [
        {key: 'comfortable', from: 0},
        {key: 'chilly', from: 25, hunger: 1.15, tiring: 1.1, tag: 'CHILLY',
            message: "You're getting chilly."},
        {key: 'cold', from: 50, hunger: 1.3, tiring: 1.3, tag: 'COLD',
            message: "You're cold! Find somewhere warm, or build a fire."},
        {key: 'freezing', from: 75, hunger: 1.5, tiring: 1.6, strength: 2, tag: 'FREEZING',
            message: "You're freezing! Your fingers are going numb."},
        {key: 'hypothermic', from: 95, hunger: 1.5, tiring: 2, strength: 3, hurtMinutes: 20, tag: 'HYPOTHERMIC',
            message: "You're shaking uncontrollably. You need warmth, NOW."}
    ];
    const HOT = [
        {key: 'comfortable', from: 0},
        {key: 'warm', from: 25, tiring: 1.1, tag: 'WARM',
            message: "You're getting warm."},
        {key: 'hot', from: 50, tiring: 1.35, tag: 'HOT',
            message: "You're hot! Find some shade, or cool off in the water."},
        {key: 'overheated', from: 75, tiring: 1.7, strength: 2, tag: 'OVERHEATED',
            message: "You're overheating! Sweat stings your eyes."},
        {key: 'heatstroke', from: 95, tiring: 2, strength: 3, hurtMinutes: 20, tag: 'HEATSTROKE',
            message: "Your head is pounding and the world swims. Get out of the heat, NOW."}
    ];
    const WET_STAGES = [
        {key: 'dry', from: 0},
        {key: 'damp', from: 10, hunger: 1.1, tag: 'DAMP', message: "You're getting damp."},
        {key: 'wet', from: 40, hunger: 1.25, tiring: 0.1, tag: 'WET', message: "You're getting wet."},
        {key: 'soaked', from: 75, hunger: 1.5, tiring: 0.2, tag: 'SOAKED', message: "You're soaked to the skin!"}
    ];
    const TIRING_MAX = 2.5;

    const HURT = {sayEveryMinutes: 60};
    const MUTTER_MINUTES = [45, 120];  // between shivers (or sweats), while cold or hot
    const SHIVERS = ['You shiver.', 'Your teeth chatter.', 'You rub your arms for warmth.', 'Your breath fogs in the air.'];
    const SWEATS = ['You wipe the sweat from your brow.', 'The heat presses down on you.', 'Your shirt clings to your back.'];

    const STEP_MINUTES = 10;           // long gaps are counted in steps this long
    const MAX_GAP_MINUTES = 6 * 60;    // a bigger jump (the dev panel) isn't counted

    // --- State ---

    function fresh() {
        return {level: 0, wet: 0, at: null, stage: 0, wetStage: 0, hurtCarry: 0, hurtSaidAt: null, nextMutter: null};
    }

    function state() {
        if (!Game.state.bodyHeat) Game.state.bodyHeat = fresh();
        return Game.state.bodyHeat;
    }

    function indexIn(stages, amount) {
        let index = 0;
        for (let i = 0; i < stages.length; i++) if (amount >= stages[i].from) index = i;
        return index;
    }

    // Stages as one signed number: -4 (hypothermic) .. 0 .. +4 (heatstroke).
    function signedStage(level) {
        return level < 0 ? -indexIn(COLD, -level) : indexIn(HOT, level);
    }

    function stageFor(signed) {
        return signed < 0 ? COLD[-signed] : HOT[signed];
    }

    /** The player's stage now: {key, tag, ...} (key 'comfortable' in between). */
    function stage() {
        return stageFor(signedStage(state().level));
    }

    function wetStage() {
        return WET_STAGES[indexIn(WET_STAGES, state().wet)];
    }

    /** Set body heat; going further out a stage says so, and coming back to comfortable too. */
    function setLevel(level, quiet = false) {
        const s = state();
        s.level = Game.Creative.enabled ? 0 : clamp(level, -100, 100);
        const signed = signedStage(s.level);
        if (!quiet) {
            if (signed !== 0 && (Math.sign(signed) !== Math.sign(s.stage) || Math.abs(signed) > Math.abs(s.stage))) {
                addMessage(stageFor(signed).message);
            } else if (signed === 0 && Math.abs(s.stage) >= 2) {
                addMessage(s.stage < 0 ? "You've warmed up." : "You've cooled off.");
            }
        }
        if (Math.abs(signed) >= 2 && s.nextMutter === null) scheduleMutter(s);
        if (Math.abs(signed) < 2) s.nextMutter = null;
        if (Math.abs(signed) < 4 || Math.sign(signed) !== Math.sign(s.stage)) s.hurtCarry = 0;
        s.stage = signed;
    }

    /** Set wetness; getting wetter a stage says so, and drying off too. */
    function setWet(wet, quiet = false) {
        const s = state();
        s.wet = Game.Creative.enabled ? 0 : clamp(wet, 0, 100);
        const index = indexIn(WET_STAGES, s.wet);
        if (!quiet) {
            if (index > s.wetStage) addMessage(WET_STAGES[index].message);
            else if (index === 0 && s.wetStage > 0) addMessage("You've dried off.");
        }
        s.wetStage = index;
    }

    function scheduleMutter(s) {
        const [lo, hi] = MUTTER_MINUTES;
        s.nextMutter = Game.Clock.preciseMinutes() + lo + Math.random() * (hi - lo);
    }

    // --- Where the player is ---

    function playerPos() {
        const eid = Game.world.playerEid;
        return eid !== null && eid !== undefined ? Game.ECS.getComponent(eid, 'position') : null;
    }

    function tileAt(x, y) {
        return inBounds(x, y) ? Game.world.grid[y][x] : null;
    }

    function treeBeside(pos) {
        return !!pos && Game.Camp.campSiteAt(pos.x, pos.y).tree;
    }

    // A tree or rock right next to the player on the side the wind blows from.
    function inLee(pos, windDir) {
        if (!pos) return false;
        const rad = windDir * Math.PI / 180;
        const dx = Math.round(Math.sin(rad)), dy = Math.round(-Math.cos(rad));
        const tile = tileAt(pos.x + dx, pos.y + dy);
        return !!tile && (tile.kind === 'tree' || tile.kind === 'rock');
    }

    // --- How warm it feels ---

    /** NWS wind chill (°F), for `temp` at or below 50°F and wind over 3 mph; otherwise `temp`. */
    function windChill(temp, mph) {
        if (temp > 50 || mph <= 3) return temp;
        const v = Math.pow(mph, 0.16);
        return Math.min(temp, 35.74 + 0.6215 * temp - 35.75 * v + 0.4275 * temp * v);
    }

    /** NWS heat index (°F) from `temp` and relative humidity `rh` (0-100); `temp` below 80°F. */
    function heatIndex(temp, rh) {
        if (temp < 80) return temp;
        const T = temp, R = rh;
        const hi = -42.379 + 2.04901523 * T + 10.14333127 * R - 0.22475541 * T * R - 0.00683783 * T * T
            - 0.05481717 * R * R + 0.00122874 * T * T * R + 0.00085282 * T * R * R - 0.00000199 * T * T * R * R;
        return Math.max(temp, hi);
    }

    /**
     * How warm it feels to the player (°F), doing `activity` ('rest',
     * 'walk' or 'fight'), at game minute `t` (default now), with the parts
     * that make it up: {air, wind, chill, heat, sun, fire, wetChill, activity, feels}.
     */
    function breakdown(activity = 'rest', t) {
        if (t === undefined) t = Game.Clock.preciseMinutes();
        const pos = playerPos();
        const s = state();
        const parts = {air: UNDERGROUND_F, wind: 0, chill: 0, heat: 0, sun: 0, fire: 0, wetChill: 0,
            activity: ACTIVITY_F[activity] || 0, feels: 0};
        if (Game.Areas.outdoors()) {
            const c = Game.Weather.conditions(Math.round(t));
            const forest = Game.Areas.where() === 'forest';
            let wind = c.wind;
            if (forest) wind *= SHELTER.forest ** Game.Areas.depth();
            else if (inLee(pos, c.windDir)) wind *= SHELTER.lee;
            parts.air = c.temp;
            parts.wind = wind;
            parts.chill = windChill(c.temp, wind) - c.temp;
            parts.heat = heatIndex(c.temp, c.humidity) - c.temp;
            const sunAlt = Game.Clock.sky(Math.round(t) % Game.Clock.MINUTES_PER_DAY).sunAlt;
            const shade = forest ? SHADE.forest : treeBeside(pos) ? SHADE.tree : 1;
            parts.sun = SUN_F * Math.max(0, Math.sin(sunAlt * Math.PI / 180)) * (1 - 0.75 * c.cover) * shade;
            if (pos) parts.fire = Game.Campfire.warmthAt(pos.x, pos.y, t);
        } else if (Game.Areas.where() === 'cottage') {
            const room = Game.Cottage.climate(t);
            parts.air = room.temp;
            if (room.lit) parts.fire = Game.Cottage.hearthWarmth(pos);
        } else {
            const surface = Game.Weather.conditions(Math.round(t)).temp;
            parts.air += clamp((surface - 50) * 0.08, -3, 1);
        }
        parts.wetChill = -(s.wet / 100) * (WET_CHILL.base + WET_CHILL.perMph * Math.min(parts.wind, WET_CHILL.maxMph));
        parts.feels = parts.air + parts.chill + parts.heat + parts.sun + parts.fire + parts.activity + parts.wetChill;
        return parts;
    }

    function feelsLike(activity = 'rest', t) {
        return breakdown(activity, t).feels;
    }

    /** Where body heat heads, feeling `feels` °F. */
    function targetFor(feels) {
        if (feels < COMFORT.low) return Math.max(-100, -(COMFORT.low - feels) * COMFORT.coldPerDegree);
        if (feels > COMFORT.high) return Math.min(100, (feels - COMFORT.high) * COMFORT.hotPerDegree);
        return 0;
    }

    // --- Wetness ---

    /** How wetness changes per minute at game minute `t` (positive: getting wetter). */
    function wetRate(t) {
        // In the bedroll in the forest, no wetter, and no drier either.
        if (Game.Camp.bedrollShelters()) return 0;
        const pos = playerPos();
        if (!Game.Areas.outdoors()) {
            // Indoors, a lit hearth dries you as it warms you: like a campfire, at its share.
            const hearth = pos && Game.Areas.where() === 'cottage' && Game.Cottage.climate(t).lit
                ? WET.fire * Game.Cottage.hearthWarmth(pos) / Game.Campfire.FIRE_WARMTH[1] : 0;
            return -WET.dryUnderground - hearth;
        }
        const c = Game.Weather.conditions(Math.round(t));
        const forest = Game.Areas.where() === 'forest';
        const under = forest ? WET.under.forest ** Game.Areas.depth() : treeBeside(pos) ? WET.under.tree : 1;
        const rain = Game.Weather.rain(Math.round(t));
        const snow = Game.Weather.snow(Math.round(t));
        const wetting = rain * WET.rain * (1 - (1 - WET.snow) * snow) * under;

        const warmth = c.temp < 32 ? 0.3 : clamp(0.6 + (c.temp - 32) / 60, 0.3, 1.8);
        const sunAlt = Game.Clock.sky(Math.round(t) % Game.Clock.MINUTES_PER_DAY).sunAlt;
        const sun = Math.max(0, Math.sin(sunAlt * Math.PI / 180)) * (1 - 0.75 * c.cover) * (forest ? SHADE.forest : 1);
        // Nothing dries in the open while rain or snow is still landing on you; a fire still helps.
        let drying = wetting > 0 ? 0 : WET.dry * warmth * (1 + c.wind / 20) * (1 + 0.8 * sun);
        if (pos) drying += WET.fire * Game.Campfire.warmthAt(pos.x, pos.y, t) / Game.Campfire.FIRE_WARMTH[1];
        return wetting - drying;
    }

    // --- Counting time ---

    // Body heat and wetness from `from` to `to` (game minutes), in steps.
    function integrate(from, to, activity) {
        const s = state();
        let t = from;
        let wetHungerMinutes = 0;
        let level = s.level, wet = s.wet;
        while (t < to) {
            const dt = Math.min(STEP_MINUTES, to - t);
            const mid = t + dt / 2;
            const nextWet = clamp(wet + wetRate(mid) * dt, 0, 100);
            const midStage = WET_STAGES[indexIn(WET_STAGES, (wet + nextWet) / 2)];
            wetHungerMinutes += dt * ((midStage.hunger || 1) - 1);
            wet = nextWet;
            s.wet = wet;   // feelsLike reads it
            const target = targetFor(feelsLike(activity, mid));
            level = target + (level - target) * Math.exp(-dt / TAU_MINUTES);
            t += dt;
        }
        return {level, wet, wetHungerMinutes};
    }

    /** Standing in water (not on the ice over it): soaked. */
    function wade() {
        const pos = playerPos();
        const tile = pos && tileAt(pos.x, pos.y);
        if (tile && Tile.isWater(tile) && !Tile.isIce(tile) && state().wet < WET.wading && !Game.Waders.worn()) {
            if (state().wet < WET_STAGES[3].from) addMessage('You wade into the water.');
            setWet(WET.wading);
        }
    }

    /**
     * Count the game time since last asked, at `activity`'s rate ('rest',
     * 'walk' or 'fight'). Asleep, it's counted by whileSleeping instead.
     */
    function update(activity = 'rest') {
        const s = state();
        const now = Game.Clock.preciseMinutes();
        const gap = s.at === null ? 0 : now - s.at;
        const from = s.at;
        s.at = now;
        if (Game.Creative.enabled || Game.Clock.isSleeping()) return;
        wade();
        if (!(gap > 0) || gap > MAX_GAP_MINUTES) return;
        const wetBefore = s.wet;
        const next = integrate(from, now, activity);
        s.wet = wetBefore;   // so setWet sees the change, and says so
        setWet(next.wet);
        const wasHurting = Math.abs(s.stage) === 4;
        const side = Math.sign(s.stage);
        setLevel(next.level);
        if (wasHurting && Math.sign(s.stage) === side && Math.abs(s.stage) === 4) hurt(gap);
        if (Math.abs(s.stage) >= 2 && s.nextMutter !== null && now >= s.nextMutter) {
            const lines = s.stage < 0 ? SHIVERS : SWEATS;
            addMessage(lines[Math.floor(Math.random() * lines.length)]);
            scheduleMutter(s);
        }
    }

    // `minutes` awake at the far end: health goes, 1 HP at a time, but not the last.
    function hurt(minutes) {
        const s = state();
        const st = stage();
        const eid = Game.world.playerEid;
        const hp = eid !== null && Game.ECS.getComponent(eid, 'health');
        if (!hp || !st.hurtMinutes) return;
        s.hurtCarry += minutes;
        let lost = 0;
        while (s.hurtCarry >= st.hurtMinutes) {
            s.hurtCarry -= st.hurtMinutes;
            if (hp.hp > 1) { hp.hp--; lost++; }
        }
        if (!lost) return;
        const now = Game.Clock.preciseMinutes();
        if (s.hurtSaidAt === null || now - s.hurtSaidAt >= HURT.sayEveryMinutes) {
            s.hurtSaidAt = now;
            const cold = s.stage < 0;
            addMessage(hp.hp <= 1
                ? (cold ? "You can barely feel your body. Get warm!" : "You're about to pass out from the heat. Cool off!")
                : (cold ? 'The cold cuts into you. You feel weaker.' : 'The heat is wearing you down. You feel weaker.'));
        }
    }

    /** After time has passed (a turn, or the clock running by itself): count it. */
    function afterTime(activity) {
        update(activity);
    }

    // --- What it does ---

    /** How much faster hunger builds: cold and wetness both burn food. */
    function hungerFactor() {
        return (stage().hunger || 1) * (wetStage().hunger || 1);
    }

    /** How much faster tiredness builds: cold, heat and being wet all wear you out. */
    function tiringFactor() {
        return Math.min(TIRING_MAX, (stage().tiring || 1) + (wetStage().tiring || 0));
    }

    /** What the cold or heat takes off `eid`'s stat `name` (only strength, and only the player). */
    function statPenalty(eid, name) {
        if (eid !== Game.world.playerEid) return 0;
        return stage()[name] || 0;
    }

    // --- Asleep ---

    /** A sleep has begun: start counting it from now. */
    function startRest(sleep) {
        if (sleep) sleep.bodyHeatAt = Game.Clock.preciseMinutes();
        state().at = Game.Clock.preciseMinutes();
    }

    /** While a sleep runs, body heat and wetness follow the clock (call after each Game.Clock.updateSleep). */
    function whileSleeping(sleep) {
        if (!sleep || sleep.bodyHeatAt === undefined) return;
        const s = state();
        const now = Math.min(Game.Clock.preciseMinutes(), sleep.to);
        if (Game.Creative.enabled) {
            sleep.bodyHeatAt = now;
            s.at = now;
            return;
        }
        if (!(now > sleep.bodyHeatAt)) return;
        const next = integrate(sleep.bodyHeatAt, now, 'rest');
        sleep.bodyHeatAt = now;
        sleep.wetHungerMinutes = (sleep.wetHungerMinutes || 0) + next.wetHungerMinutes;
        setWet(next.wet, true);
        setLevel(next.level, true);
        s.at = Game.Clock.preciseMinutes();
    }

    /** A line for waking up cold, hot or wet, or null. */
    function wakeNote() {
        const st = stage();
        const wet = wetStage().key;
        if (st.key === 'hypothermic' || st.key === 'freezing') return 'You wake up stiff and shaking with cold. Get warm!';
        if (st.key === 'cold') return 'You wake up cold.' + (wet === 'wet' || wet === 'soaked' ? ' And wet.' : wet === 'damp' ? ' And damp.' : '');
        if (st.key === 'heatstroke' || st.key === 'overheated') return 'You wake up drenched in sweat, your head pounding.';
        if (st.key === 'hot') return 'You wake up sweaty and hot.';
        if (wet === 'soaked') return 'You wake up soaked.';
        return null;
    }

    return {
        COLD, HOT, WET_STAGES, COMFORT, ACTIVITY_F, SUN_F, SHADE, SHELTER, WET_CHILL, WET, TAU_MINUTES, UNDERGROUND_F,
        fresh,
        level: () => state().level,
        wet: () => state().wet,
        setLevel,
        setWet,
        stage,
        wetStage,
        /** The short label for the HUD ('CHILLY', 'HOT'...), or null when comfortable. */
        tag: () => stage().tag || null,
        /** 'DAMP', 'WET' or 'SOAKED' for the HUD, or null when dry. */
        wetTag: () => wetStage().tag || null,
        windChill,
        heatIndex,
        breakdown,
        feelsLike,
        targetFor,
        wetRate,
        update,
        afterTime,
        hungerFactor,
        tiringFactor,
        statPenalty,
        startRest,
        whileSleeping,
        wakeNote
    };
})();
