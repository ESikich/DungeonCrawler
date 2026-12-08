/** =========================
 *  Hunger: how empty the player's stomach is, 0 (full) to 100 (starving).
 *  Like tiredness (Game.Tiredness) it builds with game time, so it follows
 *  the clock wherever the player is: faster walking or fighting, and
 *  outdoors in the cold unless they're warming up by a fire
 *  (Game.Campfire). Asleep it builds slowly. Eating takes it off (fish
 *  fillets, cooked or raw, and other food). Hungry, the player is weaker
 *  and sleep heals less; ravenous, sleep doesn't heal at all and they tire
 *  faster; starving, they lose health, though hunger alone never takes the
 *  last of it.
 *
 *  Game.state.hunger holds it: {level, at, stage, nextGrowl, starveCarry,
 *  starveSaidAt}, `at` being the game minute (Game.Clock.preciseMinutes)
 *  last counted.
 *  ========================= */

Game.Hunger = (function() {
    'use strict';
    const {add: addMessage} = Game.MessageSystem;

    // --- Tunables ---

    const PER_MINUTE = 1.25 / 60;               // awake and resting: 1.25 an hour
    const ASLEEP_PER_MINUTE = 0.5 / 60;         // asleep: 0.5 an hour
    const ACTIVITY = {rest: 1, walk: 1.3, fight: 1.6};
    const START = 15;                           // a new run: breakfast was a while ago
    const STARVING = 100;
    const FULL = 5;                             // below this, too full to eat

    // From `from` up. strength: STR lost; sleepHeal: share of the usual
    // healing a night's sleep gives; tiring: how much faster tiredness builds.
    const STAGES = [
        {key: 'fed', from: 0, strength: 0, sleepHeal: 1, tiring: 1},
        {key: 'peckish', from: 40, strength: 0, sleepHeal: 1, tiring: 1, tag: 'PECKISH',
            message: "Your stomach growls. You're getting hungry."},
        {key: 'hungry', from: 60, strength: 1, sleepHeal: 0.5, tiring: 1, tag: 'HUNGRY',
            message: "You're hungry! Time to find something to eat."},
        {key: 'ravenous', from: 80, strength: 2, sleepHeal: 0, tiring: 1.25, tag: 'RAVENOUS',
            message: "You're ravenous! You need to eat, soon."},
        {key: 'starving', from: STARVING, strength: 3, sleepHeal: 0, tiring: 1.25, tag: 'STARVING',
            message: "You're starving! You're getting weaker by the minute."}
    ];

    // Outdoors, below `below` °F and not warmed by a fire, hunger builds
    // faster: +perDegree for each degree colder, at most `max` times.
    const COLD = {below: 50, perDegree: 0.015, max: 1.5};

    // Starving: 1 HP lost for each minutesPerHp awake, never the last one;
    // said at most once every sayEveryMinutes.
    const STARVE = {minutesPerHp: 20, sayEveryMinutes: 60};

    // How much eating takes off: fish fillets per lb (cooked or raw).
    const FISH_PER_LB = 120;           // a bluegill is about 12, a bass about 55

    const GROWL_MINUTES = [60, 150];   // between growls, while peckish or worse
    const GROWLS = ['Your stomach growls.', 'Your stomach rumbles loudly.', 'You think about food.', 'Your belly feels empty.'];

    // A jump bigger than this (the dev panel setting the time) isn't counted.
    const MAX_GAP_MINUTES = 6 * 60;

    // --- State ---

    function fresh() {
        return {level: START, at: null, stage: 0, nextGrowl: null, starveCarry: 0, starveSaidAt: null};
    }

    function state() {
        if (!Game.state.hunger) Game.state.hunger = fresh();
        return Game.state.hunger;
    }

    function stageIndex(level) {
        let index = 0;
        for (let i = 0; i < STAGES.length; i++) if (level >= STAGES[i].from) index = i;
        return index;
    }

    function stage() {
        return STAGES[stageIndex(state().level)];
    }

    // Set the level; going up a stage says so, and starts the growls.
    function setLevel(level, quiet = false) {
        const s = state();
        s.level = Math.max(0, Math.min(STARVING, level));
        const index = stageIndex(s.level);
        if (index > s.stage && !quiet) addMessage(STAGES[index].message);
        if (index > 0 && (s.stage === 0 || s.nextGrowl === null)) scheduleGrowl(s);
        if (index === 0) s.nextGrowl = null;
        if (index < STAGES.length - 1) s.starveCarry = 0;
        s.stage = index;
    }

    function scheduleGrowl(s) {
        const [lo, hi] = GROWL_MINUTES;
        s.nextGrowl = Game.Clock.preciseMinutes() + lo + Math.random() * (hi - lo);
    }

    // --- Building up ---

    function playerPos() {
        const eid = Game.world.playerEid;
        return eid !== null && eid !== undefined ? Game.ECS.getComponent(eid, 'position') : null;
    }

    /** How much faster than usual hunger builds in the cold where the player is (1 underground, or by a fire). */
    function coldFactor() {
        if (Game.Areas.where() === 'dungeon') return 1;
        const pos = playerPos();
        if (pos && Game.Campfire.warmAt(pos.x, pos.y)) return 1;
        const temp = Game.Weather.conditions().temp;
        if (!(temp < COLD.below)) return 1;
        return Math.min(COLD.max, 1 + (COLD.below - temp) * COLD.perDegree);
    }

    /**
     * Count the game time since last asked, at `activity`'s rate ('rest',
     * 'walk' or 'fight'). Asleep, it's counted by whileSleeping instead.
     */
    function update(activity = 'rest') {
        const s = state();
        const now = Game.Clock.preciseMinutes();
        const gap = s.at === null ? 0 : now - s.at;
        s.at = now;
        if (Game.Clock.isSleeping() || !(gap > 0) || gap > MAX_GAP_MINUTES) return;
        const wasStarving = s.level >= STARVING;
        setLevel(s.level + gap * PER_MINUTE * (ACTIVITY[activity] || 1) * coldFactor());
        if (wasStarving) starve(gap);
        if (s.stage > 0 && s.stage < STAGES.length - 1 && s.nextGrowl !== null && now >= s.nextGrowl) {
            addMessage(GROWLS[Math.floor(Math.random() * GROWLS.length)]);
            scheduleGrowl(s);
        }
    }

    // `minutes` awake while starving: health goes, 1 HP at a time, but not the last.
    function starve(minutes) {
        const s = state();
        const eid = Game.world.playerEid;
        const hp = eid !== null && Game.ECS.getComponent(eid, 'health');
        if (!hp) return;
        s.starveCarry += minutes;
        let lost = 0;
        while (s.starveCarry >= STARVE.minutesPerHp) {
            s.starveCarry -= STARVE.minutesPerHp;
            if (hp.hp > 1) { hp.hp--; lost++; }
        }
        if (!lost) return;
        const now = Game.Clock.preciseMinutes();
        if (s.starveSaidAt === null || now - s.starveSaidAt >= STARVE.sayEveryMinutes) {
            s.starveSaidAt = now;
            addMessage(hp.hp <= 1 ? "You're faint with hunger. Eat something!" : 'Hunger gnaws at you. You feel weaker.');
        }
    }

    /** After time has passed (a turn, or the clock running by itself): count it. */
    function afterTime(activity) {
        update(activity);
    }

    // --- What it does ---

    /** The strength `eid` loses to hunger: only the player. */
    function strengthPenalty(eid) {
        return eid === Game.world.playerEid ? stage().strength : 0;
    }

    /** How much faster tiredness builds for being hungry. */
    function tirednessFactor() {
        return stage().tiring;
    }

    /** The share of its usual healing a night's sleep gives, going to bed this hungry. */
    function sleepHealShare() {
        return stage().sleepHeal;
    }

    // --- Eating ---

    /** Whether there's room to eat. */
    function canEat() {
        return state().level >= FULL;
    }

    /** Eat something worth `points`: takes that much off. Returns what it took off. */
    function eat(points) {
        const before = state().level;
        setLevel(before - Math.max(0, points), true);
        return before - state().level;
    }

    /** A few words on how full the player is after eating, or ''. */
    function afterMeal() {
        const level = state().level;
        return level < FULL ? " You're stuffed!" : level < 20 ? " You're full." : '';
    }

    // --- Asleep ---

    /** A sleep has begun: remember how hungry the player went to bed. */
    function startRest(sleep) {
        if (sleep) sleep.hungerAtBed = state().level;
    }

    /** While a sleep runs, hunger builds slowly with the clock (call after each Game.Clock.updateSleep). */
    function whileSleeping(sleep) {
        if (!sleep || sleep.hungerAtBed === undefined) return;
        const slept = Math.min(Game.Clock.totalMinutes(), sleep.to) - sleep.from;
        setLevel(sleep.hungerAtBed + Math.max(0, slept) * ASLEEP_PER_MINUTE, true);
        state().at = Game.Clock.preciseMinutes();
    }

    return {
        STAGES, ACTIVITY, COLD, STARVE, PER_MINUTE, ASLEEP_PER_MINUTE, START, STARVING, FULL, FISH_PER_LB,
        fresh,
        level: () => state().level,
        setLevel,
        stage,
        /** The short label for the HUD ('PECKISH'...), or null when fed. */
        tag: () => stage().tag || null,
        coldFactor,
        update,
        afterTime,
        strengthPenalty,
        tirednessFactor,
        sleepHealShare,
        canEat,
        eat,
        afterMeal,
        startRest,
        whileSleeping
    };
})();

// Food (a trail ration, Old Nils's sandwich): eat it to fill up, and heal a little.
// The item says how much: fill (hunger taken off) and heal (HP).
Game.Items.registerEffect('food', (item, playerEid) => {
    if (!Game.Hunger.canEat()) {
        Game.MessageSystem.add("You're too full to eat anything right now.");
        return false;
    }
    Game.Hunger.eat(item.fill || 0);
    const hp = Game.ECS.getComponent(playerEid, 'health');
    let healed = 0;
    if (hp && item.heal) {
        const before = hp.hp;
        hp.hp = Math.min(Game.Effects.maxHp(playerEid), hp.hp + item.heal);
        healed = hp.hp - before;
        const pos = Game.ECS.getComponent(playerEid, 'position');
        if (pos && healed > 0) {
            Game.Events.emit('player.healed', {entityId: playerEid, position: {x: pos.x, y: pos.y}, amount: healed, source: 'food'});
        }
    }
    Game.MessageSystem.add('You eat the ' + item.name.toLowerCase() + '.' + (healed > 0 ? ' (+' + healed + ' HP)' : '') + Game.Hunger.afterMeal());
    return true;
});
