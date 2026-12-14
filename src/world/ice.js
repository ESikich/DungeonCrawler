/** =========================
 *  Lake ice: when the lakes freeze over and thaw, and how thick the ice is.
 *
 *  It runs on the simulated weather (Game.WeatherSim), a day at a time
 *  through each winter (October 1 to June 1):
 *    - open water cools toward the air, and once it's down to freezing a
 *      cold day skims it over;
 *    - ice thickens with the cold (Stefan's law: thickness grows with the
 *      square root of the freezing degree-days), and melts on warm days and,
 *      from March, in the strengthening sun.
 *  So a warm December stays open longer, and a cold spring keeps the ice.
 *
 *  That's the ice over middling water. A tile's own ice (thickness) depends
 *  on its depth too: deep water holds its heat, so it freezes over last; in
 *  spring the shallows thaw first, leaving open water along the shore.
 *  Ice HOLD inches thick or more holds you up; under SAFE it may give way.
 *  The ocean never freezes.
 *  ========================= */

Game.Ice = (function() {
    'use strict';

    // --- Tunables ---

    const SEASON_START_DOY = 273;   // October 1 (day of year)
    const SEASON_DAYS = 243;        // ...to June 1
    const OCTOBER_WATER_F = 57;     // lake surface water on October 1
    const COOL_RATE = 0.065;        // share of the air-water gap open water closes each day
    const SKIM_F = 30;              // a day's mean air (°F) cold enough to skim over water at freezing
    const FIRST_ICE = 0.5;          // inches of ice the first cold day makes
    const GROWTH = 0.62;            // Stefan coefficient: inches per square root of °F-day below freezing
    const MELT = 0.06;              // inches melted per °F-day above freezing
    const SUN_MELT = 0.32;          // inches the sun melts a day, at most (late April on)
    const DEEP_LAG = 3;             // inches thinner over the deepest water while it builds
    const SHORE_MOAT = 3.5;         // inches thinner in the shallows while it melts
    const HOLD = 2;                 // inches: thinner won't hold you up
    const SAFE = 4;                 // inches: thinner may give way under you
    const BREAK_CHANCE = 0.3;       // chance a step through at HOLD inches breaks through (less, thicker)

    // --- A winter, day by day ---

    const seasons = new Map();

    function dailyMean(day) {
        let sum = 0;
        for (let h = 1; h < 24; h += 3) sum += Game.WeatherSim.at(day * 1440 + h * 60).temp;
        return sum / 8;
    }

    /** Game day the winter holding game day `day` starts (October 1). */
    function seasonStart(day) {
        const doy = Game.Climate.dayOfYear(day);
        let start = day - doy + SEASON_START_DOY;
        if (start > day) start -= 365;
        // (A leap year moves October 1 a day; close enough for where a winter starts.)
        return start;
    }

    // How much the sun melts on day of year `doy` (0 before March).
    function sunMelt(doy) {
        const d = doy > 200 ? doy - 365 : doy;   // (fall days are before New Year)
        return SUN_MELT * Math.max(0, Math.min(1, (d - 60) / 55));
    }

    function season(start) {
        const key = Game.WeatherSim.seed() + '|' + start;
        let s = seasons.get(key);
        if (s) return s;
        const thick = new Float32Array(SEASON_DAYS);
        const doy0 = Game.Climate.dayOfYear(start);
        let water = OCTOBER_WATER_F;
        let h = 0;
        for (let i = 0; i < SEASON_DAYS; i++) {
            const air = dailyMean(start + i);
            const doy = (doy0 + i) % 365;
            if (h <= 0) {
                water = Math.max(32, water + COOL_RATE * (air - water));
                h = water <= 32.5 && air <= SKIM_F && doy > 200 ? FIRST_ICE : 0;
            } else {
                if (air < 32) h = Math.sqrt(h * h + GROWTH * GROWTH * (32 - air));
                else h -= MELT * (air - 32);
                h -= sunMelt(doy);
                if (h <= 0) { h = 0; water = 36; }
            }
            thick[i] = h;
        }
        // Past the thickest it gets, it's on its way out (the shallows go first).
        let peak = 0;
        for (let i = 1; i < SEASON_DAYS; i++) if (thick[i] > thick[peak]) peak = i;
        s = {start, thick, peak};
        if (seasons.size > 6) seasons.clear();
        seasons.set(key, s);
        return s;
    }

    /** The ice at absolute minute `t` over middling water: {inches, melting}. */
    function lake(t) {
        const day = Math.floor(t / 1440);
        const s = season(seasonStart(day));
        const i = day - s.start;
        if (i < 0 || i >= SEASON_DAYS) return {inches: 0, melting: false};
        // Ease between one day and the next.
        const f = (t - day * 1440) / 1440;
        const a = s.thick[i], b = i + 1 < SEASON_DAYS ? s.thick[i + 1] : a;
        return {inches: a + (b - a) * f, melting: i >= s.peak};
    }

    /**
     * The ice (inches) at minute `t` over water `depth` (the tiles' depth
     * steps: 1 the shallows, 14 the deepest holes); 0 or less is open water.
     */
    function thickness(t, depth) {
        const ice = lake(t);
        if (ice.inches <= 0) return 0;
        const d = depth === undefined || depth === null ? 3 : depth;
        const thinner = ice.melting
            ? SHORE_MOAT * Math.max(0, Math.min(1, (3 - d) / 2))
            : DEEP_LAG * Math.max(0, Math.min(1, (d - 1) / 13));
        return ice.inches - thinner;
    }

    /** The ice (inches) on `tile` now: 0 if it isn't lake water outdoors, or isn't frozen. */
    function onTile(tile) {
        if (!tile || tile.kind !== 'water' || !Game.Areas || !Game.Areas.outdoors()) return 0;
        const depth = tile.depth ?? tile.shoreDistance ?? (tile.walkable ? 1 : 4);   // (as Game.Fishing.habitatAt)
        return Math.max(0, thickness(Game.Clock.totalMinutes(), depth));
    }

    /** The chance a step onto ice `inches` thick breaks through it. */
    function breakChance(inches) {
        if (inches >= SAFE) return 0;
        if (inches < HOLD) return 1;
        return BREAK_CHANCE * (SAFE - inches) / (SAFE - HOLD);
    }

    return {HOLD, SAFE, SEASON_DAYS, lake, thickness, onTile, breakChance, seasonStart, season};
})();
