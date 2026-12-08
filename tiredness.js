/** =========================
 *  Tiredness: how worn out the player is, 0 (rested) to 100 (collapse).
 *  It builds with game time awake, so it follows the clock wherever the
 *  player is (a dungeon step, a minute, costs a fifth of an overworld step,
 *  five minutes): faster walking or fighting, when ravenous (Game.Hunger),
 *  and outdoors in cold (unless by a campfire), wind, heat or rain. Sleep takes it off (see Game.Camp). It slows the player
 *  (each step takes longer); tired, they see less far at night and
 *  underground; exhausted, they nod off now and then; at 100 they fall
 *  asleep where they stand.
 *
 *  Game.state.tiredness holds it: {level, at, stage, nextYawn, graceUntil},
 *  `at` being the game minute (Game.Clock.preciseMinutes) last counted.
 *  ========================= */

Game.Tiredness = (function() {
    'use strict';
    const {add: addMessage} = Game.MessageSystem;

    // --- Tunables ---

    const PER_MINUTE = 3 / 60;                  // awake and resting: 3 an hour
    const ACTIVITY = {rest: 1, walk: 1.3, fight: 2};
    const COLLAPSE = 100;

    // From `from` up. vision: sight lost at night and underground; step: how
    // many times longer a step (walking or fighting) takes.
    const STAGES = [
        {key: 'rested', from: 0, vision: 0, step: 1},
        {key: 'sleepy', from: 40, vision: 0, step: 1.1, tag: 'SLEEPY',
            message: "You're getting sleepy..."},
        {key: 'tired', from: 65, vision: 1, step: 1.25, tag: 'TIRED',
            message: "You're really tired. Find a place to camp!"},
        {key: 'exhausted', from: 85, vision: 2, step: 1.5, tag: 'EXHAUSTED',
            message: "You're exhausted! You need to sleep, NOW."}
    ];

    // Outdoors only (underground it's always 1). Temperatures in °F, wind in mph.
    const WEATHER = {
        comfyLow: 50, comfyHigh: 80,
        coldPerDegree: 0.02,     // below comfyLow
        windFrom: 10, windPerMph: 0.01,   // wind over windFrom, when it's cold
        heatPerDegree: 0.03,     // above comfyHigh
        wet: 0.25,               // rain or snow falling, not next to a tree
        max: 2.5
    };

    // Taken off per hour asleep, by kind of sleep (see Game.Clock.startSleep).
    const REST_PER_HOUR = {night: 15, shelter: 8, nap: 10, collapse: 8};
    const NAP_MINUTES = 90;
    const COLLAPSE_MINUTES = 4 * 60;

    // Nodding off: (level - from) x perPointPerMinute per game minute of the
    // turn, and not again for graceMinutes after.
    const NOD = {from: 85, perPointPerMinute: 0.0008, graceMinutes: 50};

    const YAWN_MINUTES = [60, 120];   // between yawns, while sleepy or worse
    const YAWNS = ['*Yaaawn*', 'Your eyelids feel heavy.', 'You rub your eyes.', 'You stifle a big yawn.'];

    // A jump bigger than this (the dev panel setting the time) isn't counted.
    const MAX_GAP_MINUTES = 6 * 60;

    // --- State ---

    function fresh() {
        return {level: 0, at: null, stage: 0, nextYawn: null, graceUntil: null};
    }

    function state() {
        if (!Game.state.tiredness) Game.state.tiredness = fresh();
        return Game.state.tiredness;
    }

    function stageIndex(level) {
        let index = 0;
        for (let i = 0; i < STAGES.length; i++) if (level >= STAGES[i].from) index = i;
        return index;
    }

    function stage() {
        return STAGES[stageIndex(state().level)];
    }

    // Set the level; going up a stage says so, and starts the yawns.
    function setLevel(level, quiet = false) {
        const s = state();
        s.level = Math.max(0, Math.min(COLLAPSE, level));
        const index = stageIndex(s.level);
        if (index > s.stage && !quiet) addMessage(STAGES[index].message);
        if (index > 0 && (s.stage === 0 || s.nextYawn === null)) scheduleYawn(s);
        s.stage = index;
    }

    function scheduleYawn(s) {
        const [lo, hi] = YAWN_MINUTES;
        s.nextYawn = Game.Clock.preciseMinutes() + lo + Math.random() * (hi - lo);
    }

    // --- Building up ---

    let weatherCache = {key: null, cold: 0, heat: 0};

    /**
     * How much faster than usual tiredness builds in the weather where the
     * player is (1 underground). A campfire nearby (Game.Campfire) keeps
     * the cold off.
     */
    function weatherFactor() {
        if (Game.Areas.where() === 'dungeon') return 1;
        const key = Game.Clock.totalMinutes() + '|' + Game.Weather.force + '|' + JSON.stringify(Game.Weather.overrides);
        if (weatherCache.key !== key) {
            const c = Game.Weather.conditions();
            const W = WEATHER;
            let cold = 0, heat = 0;
            if (c.temp < W.comfyLow) {
                cold = (W.comfyLow - c.temp) * W.coldPerDegree + Math.max(0, c.wind - W.windFrom) * W.windPerMph;
            } else if (c.temp > W.comfyHigh) {
                heat = (c.temp - W.comfyHigh) * W.heatPerDegree;
            }
            weatherCache = {key, cold, heat};
        }
        const pos = playerPos();
        let factor = 1 + weatherCache.heat;
        if (!(pos && Game.Campfire.warmAt(pos.x, pos.y))) factor += weatherCache.cold;
        if (Game.Weather.precipType() !== null && !(pos && Game.Camp.campSiteAt(pos.x, pos.y).tree)) factor += WEATHER.wet;
        return Math.min(WEATHER.max, factor);
    }

    function playerPos() {
        const eid = Game.world.playerEid;
        return eid !== null && eid !== undefined ? Game.ECS.getComponent(eid, 'position') : null;
    }

    /**
     * Count the game time since last asked, at `activity`'s rate ('rest',
     * 'walk' or 'fight'), faster when ravenous (Game.Hunger). Asleep,
     * nothing builds (see restWhileSleeping).
     */
    function update(activity = 'rest') {
        const s = state();
        const now = Game.Clock.preciseMinutes();
        const gap = s.at === null ? 0 : now - s.at;
        s.at = now;
        if (Game.Clock.isSleeping() || !(gap > 0) || gap > MAX_GAP_MINUTES) return;
        setLevel(s.level + gap * PER_MINUTE * (ACTIVITY[activity] || 1) * weatherFactor() * Game.Hunger.tirednessFactor());
        if (s.stage > 0 && s.nextYawn !== null && now >= s.nextYawn) {
            addMessage(YAWNS[Math.floor(Math.random() * YAWNS.length)]);
            scheduleYawn(s);
        }
    }

    /**
     * After time has passed (a turn, or the clock running by itself): count
     * it, and at 100 fall asleep on the spot, unless a monster is in sight.
     * Returns true if the player collapsed.
     */
    function afterTime(activity, playerEid) {
        update(activity);
        if (state().level < COLLAPSE || Game.Clock.isSleeping() || Game.Camp.monsterInSight(playerEid)) return false;
        Game.Camp.collapse(playerEid);
        return true;
    }

    // --- What it does ---

    /** How much less far `eid` sees for being tired: only the player, at night outdoors or underground. */
    function visionPenalty(eid) {
        if (eid !== Game.world.playerEid) return 0;
        const lost = stage().vision;
        if (!lost) return 0;
        const dark = Game.Areas.where() === 'dungeon' || Game.Clock.isNight();
        return dark ? lost : 0;
    }

    /** How many times longer a turn of `activity` takes for being tired: walking and fighting slow down, resting doesn't. */
    function stepFactor(activity) {
        return activity === 'walk' || activity === 'fight' ? stage().step : 1;
    }

    /** The chance of nodding off on a turn of `minutes` at `level`. */
    function nodChance(level, minutes) {
        return Math.max(0, level - NOD.from) * NOD.perPointPerMinute * minutes;
    }

    /**
     * Whether the player nods off and loses this turn (of `minutes`), rolled
     * with `roll` (0-1). Says so; not again for a while after.
     */
    function nodsOff(minutes, roll = Math.random()) {
        const s = state();
        const now = Game.Clock.preciseMinutes();
        if (s.graceUntil !== null && now < s.graceUntil) return false;
        if (roll >= nodChance(s.level, minutes)) return false;
        s.graceUntil = now + NOD.graceMinutes;
        addMessage('You nod off for a moment...');
        return true;
    }

    /** Sleepy enough for a nap. */
    function canNap() {
        return state().level >= STAGES[1].from;
    }

    // --- Resting ---

    /** A sleep has begun: remember how tired the player went to bed. */
    function startRest(sleep) {
        if (sleep) sleep.tiredAtBed = state().level;
    }

    /** What's left of `level` after `minutes` of a `kind` sleep. */
    function rested(level, kind, minutes) {
        return Math.max(0, level - (REST_PER_HOUR[kind] || 0) * Math.max(0, minutes) / 60);
    }

    /** While a sleep runs, take tiredness off along with the clock (call after each Game.Clock.updateSleep). */
    function restWhileSleeping(sleep) {
        if (!sleep || sleep.tiredAtBed === undefined) return;
        const slept = Math.min(Game.Clock.totalMinutes(), sleep.to) - sleep.from;
        setLevel(rested(sleep.tiredAtBed, sleep.kind, slept), true);
        const s = state();
        s.at = Game.Clock.preciseMinutes();
        s.graceUntil = null;
        if (s.stage === 0) s.nextYawn = null;
    }

    return {
        STAGES, ACTIVITY, WEATHER, REST_PER_HOUR, NOD, PER_MINUTE,
        NAP_MINUTES, COLLAPSE_MINUTES, COLLAPSE,
        fresh,
        level: () => state().level,
        setLevel,
        stage,
        /** The short label for the HUD ('SLEEPY'...), or null when rested. */
        tag: () => stage().tag || null,
        weatherFactor,
        update,
        afterTime,
        visionPenalty,
        stepFactor,
        nodChance,
        nodsOff,
        canNap,
        startRest,
        rested,
        restWhileSleeping
    };
})();
