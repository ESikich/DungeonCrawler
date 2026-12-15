/** =========================
 *  The clock: time, the calendar, sleep, and the sun and moon's light
 *  ========================= */

(function() {
    const {clamp} = Game.Util;
    const {Tile} = Game;

    /**
     * In-game clock on a real calendar: local time in Minneapolis from Friday,
     * September 6, 2019 (see Game.Astro). Each turn advances time; the sun, the
     * moon and the light outdoors follow the real sky for that date and time.
     */
    Game.Clock = {
        MINUTES_PER_DAY: 24 * 60,
        MINUTES_PER_TURN: 5,              // outdoors
        DUNGEON_MINUTES_PER_TURN: 1,      // underground, where the clock also runs in real time
        START: 8 * 60,
        SUNRISE_ALTITUDE: -0.833,  // degrees: the sun's upper edge on the horizon, with refraction

        // Colour of the ambient light, from the sun's altitude, separately for
        // dawn and dusk. The scene is MULTIPLIED by this, like real coloured light
        // on a surface, so it can only darken: white = untouched midday, warm =
        // golden hour, purple = blue hour, dim blue = night (darker and cooler,
        // the way colour vision fades in low light). Brightness rises with the
        // sun, so it falls steadily from noon to night; a test checks this.
        //
        // Up to golden hour (6 degrees) colours follow fixed altitudes, as the sky
        // does. Above that they follow the share of the way to the day's highest
        // sun, so a low winter sun still gets a morning, a midday and an afternoon.
        NIGHT_LIGHT: [70, 84, 140],
        DAWN_LIGHT: [               // [altitude in degrees, colour]
            [-17, [70, 84, 140]],      // full night (astronomical twilight ends near -18)
            [-10, [110, 120, 172]],    // blue hour
            [-1, [235, 170, 140]],     // sunrise
            [6, [255, 225, 190]]       // golden hour
        ],
        DAWN_DAY: [                 // [share of the way from 6 degrees to the noon sun, colour]
            [0.35, [242, 248, 255]]    // crisp, slightly cool morning
        ],
        DUSK_LIGHT: [
            [-17, [70, 84, 140]],      // full night
            [-12, [85, 95, 150]],      // early night
            [-6, [135, 118, 168]],     // twilight
            [-1, [240, 160, 120]],     // sunset
            [6, [255, 228, 185]]       // golden hour
        ],
        DUSK_DAY: [
            [0.2, [255, 244, 222]],    // warm late afternoon
            [0.5, [255, 252, 244]]
        ],
        // Midday light by season: white under a high summer sun, a little dimmer
        // and warmer under a low winter one (noon sun below ~45 degrees).
        NOON_LIGHT: [255, 255, 255],
        WINTER_NOON_LIGHT: [246, 241, 230],
        WINTER_NOON_ALTITUDE: 20,
        SUMMER_NOON_ALTITUDE: 45,

        minutes() {
            const raw = Number.isFinite(Game.state.timeMinutes) ? Game.state.timeMinutes : this.START;
            return ((raw % this.MINUTES_PER_DAY) + this.MINUTES_PER_DAY) % this.MINUTES_PER_DAY;
        },

        /**
         * Minutes one turn takes where the player is. In a forest each level is
         * the inside of one tile of the level above, so a step there is that
         * tile's walking time split across the chunk's width.
         */
        minutesPerTurn(activity = 'walk') {
            const where = Game.Areas.where();
            if (where === 'cottage') return 0;   // elapsed play time already runs the indoor clock
            if (where === 'dungeon') return this.DUNGEON_MINUTES_PER_TURN;
            if (where === 'shore') return this.shoreStepMinutes();
            return this.MINUTES_PER_TURN * (where === 'forest' && activity === 'walk' ? Game.Areas.stepScale() : 1);
        },

        // At a shore, a step takes as long as the ground it lands on: sand is
        // quick, wading slow, and each darker grass twice the one before.
        SHORE_STEP_MINUTES: {sand: 0.5, lightGrass: 1, grass: 2, darkGrass: 4, wading: 2},

        /** Minutes for a turn at a shore: by the tile the player stands on (after the step). */
        shoreStepMinutes() {
            const m = this.SHORE_STEP_MINUTES;
            const eid = Game.world && Game.world.playerEid;
            const p = eid !== undefined && Game.ECS.getComponent(eid, 'position');
            const grid = Game.world && Game.world.grid;
            const tile = p && grid && grid[p.y] && grid[p.y][p.x];
            if (!tile) return m.lightGrass;
            if (tile.kind === 'sand') return m.sand;
            if (Tile.isWater(tile)) return m.wading;
            if (tile.kind === 'darkGrass') return m.darkGrass;
            if (tile.kind === 'grass') return m.grass;
            return m.lightGrass;
        },

        turnMinutes(activity = 'walk') {
            return this.minutesPerTurn(activity) * Game.Tiredness.stepFactor(activity) * Game.Waders.stepFactor(activity);
        },

        wholeMinutesAfter(minutes) {
            return Math.floor(this._stepCarry + minutes + 1e-9);
        },

        _stepCarry: 0,   // fractions of a minute from short forest steps

        advance(minutes = this.minutesPerTurn()) {
            // The clock shows whole minutes; fractions add up until they make one.
            const whole = this.wholeMinutesAfter(minutes);
            this._stepCarry = Math.max(0, this._stepCarry + minutes - whole);
            minutes = whole;
            if (minutes <= 0) return;
            const next = this.minutes() + minutes;
            if (next >= this.MINUTES_PER_DAY) Game.state.day = this.day() + Math.floor(next / this.MINUTES_PER_DAY);
            Game.state.timeMinutes = next % this.MINUTES_PER_DAY;
        },

        // Forest exploration runs a game minute per second at every depth.
        // On the overworld this rate applies in daylight; shores and interiors
        // use the slower clock around the clock.
        REALTIME_MINUTES_PER_SECOND: 1,
        DUNGEON_MINUTES_PER_SECOND: 1 / 60,
        _realtimeCarry: 0,
        realtimeHeld: false,   // set by the dev panel while it's open with time paused

        /**
         * Run the clock for `seconds` of real time (whole minutes only; the rest
         * carries over). On the overworld only in daylight; `underground` runs at true
         * real time at any hour.
         */
        tick(seconds, underground = false) {
            if (!(seconds > 0) || (!underground && Game.Areas.where() !== 'forest' && this.phase() !== 'day')) { this._realtimeCarry = 0; return; }
            const rate = underground ? this.DUNGEON_MINUTES_PER_SECOND
                : this.REALTIME_MINUTES_PER_SECOND;
            this._realtimeCarry += seconds * rate;
            const whole = Math.floor(this._realtimeCarry);
            if (whole > 0) {
                this._realtimeCarry -= whole;
                this.advance(whole);
            }
        },

        // Sleeping (the bedroll) fast-forwards the clock to dawn over a few real
        // seconds; Game.state.sleep holds it while it runs, and input is ignored.
        SLEEP_SECONDS: 5,

        /**
         * Minutes from now until `done()` is true, stepping the clock `step`
         * minutes at a time, at most `cap`. Leaves the clock as it was.
         */
        minutesUntil(done, step = 1, cap = this.MINUTES_PER_DAY) {
            const saved = {minutes: Game.state.timeMinutes, day: Game.state.day};
            let minutes = 0;
            while (!done() && minutes < cap) {
                this.advance(step);
                minutes += step;
            }
            Game.state.timeMinutes = saved.minutes;
            Game.state.day = saved.day;
            return minutes;
        },

        /** Minutes from now until the sun is up (0 in daylight). */
        minutesUntilMorning() {
            return this.minutesUntil(() => this.phase() === 'day');
        },

        // Sheltering waits out a storm, but never past nightfall or this long.
        SHELTER_MAX_MINUTES: 12 * 60,

        /** Minutes from now until the bad weather clears, or night falls. */
        minutesUntilWeatherClears() {
            return this.minutesUntil(
                () => !Game.Weather.isStormy() || this.phase() !== 'day',
                5, this.SHELTER_MAX_MINUTES);
        },

        // Minutes before sunset to warn the player that night is coming.
        SUNSET_WARNING_MINUTES: 30,

        /** True in the last SUNSET_WARNING_MINUTES of daylight. */
        isNearSunset() {
            const sunset = this.sunset();
            if (sunset === null || this.phase() !== 'day') return false;
            const m = this.minutes();
            return m >= sunset - this.SUNSET_WARNING_MINUTES && m < sunset;
        },

        /** Absolute minutes since the game began. */
        totalMinutes() {
            return this.day() * this.MINUTES_PER_DAY + this.minutes();
        },

        /**
         * totalMinutes() with the fractions still building up toward the next
         * whole minute, so it rises smoothly while the clock runs by itself.
         * For things that move with game time, like the clouds.
         */
        preciseMinutes() {
            return this.totalMinutes() + this._realtimeCarry + this._stepCarry;
        },

        isSleeping() {
            return !!Game.state.sleep;
        },

        /**
         * Start sleeping (now = real ms): kind 'night' sleeps until dawn, kind
         * 'shelter' waits out bad weather; any kind sleeps `minutes` if given
         * (a nap, collapsing). Returns the minutes it will skip.
         */
        startSleep(now = Date.now(), kind = 'night', minutes) {
            if (!(minutes >= 0)) minutes = kind === 'shelter' ? this.minutesUntilWeatherClears() : this.minutesUntilMorning();
            const from = this.totalMinutes();
            Game.state.sleep = {kind, from, to: from + minutes, startMs: now, durationMs: this.SLEEP_SECONDS * 1000};
            this._realtimeCarry = 0;
            return minutes;
        },

        /** Move a running sleep along to real time `now`. Returns its kind on the step it finishes, else false. */
        updateSleep(now = Date.now()) {
            const sleep = Game.state.sleep;
            if (!sleep) return false;
            const t = Math.min(1, Math.max(0, (now - sleep.startMs) / sleep.durationMs));
            const eased = t * t * (3 - 2 * t);   // ease in and out
            const target = t >= 1 ? sleep.to : Math.round(sleep.from + (sleep.to - sleep.from) * eased);
            const ahead = target - this.totalMinutes();
            if (ahead > 0) this.advance(ahead);
            if (t < 1) return false;
            Game.state.sleep = null;
            this._realtimeCarry = 0;
            return sleep.kind || 'night';
        },

        /** End the sleep under way now (one slept through a battle, its time run out by the rounds). */
        wake() {
            Game.state.sleep = null;
            this._realtimeCarry = 0;
        },

        /** Days elapsed since the game began (0 on the first day). */
        day() {
            return Number.isFinite(Game.state.day) ? Game.state.day : 0;
        },

        text(showSeconds = false) {
            const m = this.minutes();
            const hh = String(Math.floor(m / 60)).padStart(2, '0');
            const mm = String(m % 60).padStart(2, '0');
            const time = hh + ':' + mm;
            if (!showSeconds) return time;
            const seconds = Math.floor(this._realtimeCarry * 60);
            return time + ':' + String(seconds).padStart(2, '0');
        },

        /** Today's date, e.g. "Fri Sep 6, 2019". */
        dateText() {
            const d = Game.Astro.date(this.day());
            const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return `${weekdays[d.weekday]} ${months[d.month - 1]} ${d.day}, ${d.year}`;
        },

        /** A moment (absolute game minutes) as e.g. "Sep 7, 2019 07:19". */
        momentText(total) {
            const day = Math.floor(total / this.MINUTES_PER_DAY);
            const m = total - day * this.MINUTES_PER_DAY;
            const d = Game.Astro.date(day);
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return `${months[d.month - 1]} ${d.day}, ${d.year} ` + String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
        },

        // --- The real sky ---

        _skyCache: new Map(),
        _dayCache: new Map(),

        /** Sun and moon at `minutes` today (cached): altitudes/azimuths in degrees, moon fraction lit and phase. */
        sky(minutes) {
            const minute = ((minutes % this.MINUTES_PER_DAY) + this.MINUTES_PER_DAY) % this.MINUTES_PER_DAY;
            const day = this.day();
            const key = day * this.MINUTES_PER_DAY + minute;
            let sky = this._skyCache.get(key);
            if (!sky) {
                const ms = Game.Astro.toUTC(day, minute);
                const sun = Game.Astro.sun(ms);
                const moon = Game.Astro.moon(ms);
                const lit = Game.Astro.moonIllumination(ms);
                sky = {sunAlt: sun.altitude, sunAz: sun.azimuth, moonAlt: moon.altitude, moonAz: moon.azimuth,
                    moonFraction: lit.fraction, moonPhase: lit.phase};
                if (this._skyCache.size > 4000) this._skyCache.clear();
                this._skyCache.set(key, sky);
            }
            return sky;
        },

        /** Today's sunrise, solar noon and sunset (minutes) and the noon sun's altitude. */
        solarDay() {
            const day = this.day();
            let info = this._dayCache.get(day);
            if (info) return info;
            const ms = (m) => Game.Astro.toUTC(day, m);
            const alt = (m) => Game.Astro.sun(ms(m)).altitude;
            let noon = 0, noonAlt = -90;
            for (let m = 0; m <= this.MINUTES_PER_DAY; m += 10) {
                const a = alt(m);
                if (a > noonAlt) { noonAlt = a; noon = m; }
            }
            for (let m = noon - 10; m <= noon + 10; m++) {
                const a = alt(m);
                if (a > noonAlt) { noonAlt = a; noon = m; }
            }
            // Find where the sun crosses the horizon on each side of noon.
            const crossing = (from, to) => {
                const h = this.SUNRISE_ALTITUDE;
                if ((alt(from) - h) * (alt(to) - h) > 0) return null;
                for (let i = 0; i < 30; i++) {
                    const mid = (from + to) / 2;
                    if ((alt(from) - h) * (alt(mid) - h) <= 0) to = mid; else from = mid;
                }
                return (from + to) / 2;
            };
            info = {
                sunrise: crossing(0, noon),
                noon,
                sunset: crossing(noon, this.MINUTES_PER_DAY),
                noonAltitude: noonAlt
            };
            this._dayCache.set(day, info);
            return info;
        },

        sunrise() { return this.solarDay().sunrise; },
        sunset() { return this.solarDay().sunset; },

        phase() {
            return this.sky(this.minutes()).sunAlt > this.SUNRISE_ALTITUDE ? 'day' : 'night';
        },

        isNight() {
            return this.phase() === 'night';
        },

        // Shadow cast by a light at `altitude` and compass `azimuth`: it points
        // away from the light (screen x east, y south) and its true length for a
        // one-tile-tall caster is cot(altitude) tiles. (Altitude is floored at
        // half a degree so it stays finite as the light touches the horizon, where
        // shadows have faded out anyway.)
        _shadow(altitude, azimuth) {
            const a = azimuth * Math.PI / 180;
            return {
                dirX: -Math.sin(a),
                dirY: Math.cos(a),
                length: 1 / Math.tan(Math.max(altitude, 0.5) * Math.PI / 180)
            };
        },

        /**
         * The sun at a given time: up, shadow direction and length, and strength
         * (0-1) fading shadows in over the first few degrees above the horizon.
         */
        sun(minutes) {
            const sky = this.sky(minutes);
            if (sky.sunAlt <= 0) return {up: false, dirX: 0, dirY: 0, length: 0, strength: 0, altitude: sky.sunAlt};
            const fade = clamp(sky.sunAlt / 8, 0, 1);
            return Object.assign({up: true, strength: fade * fade * (3 - 2 * fade), altitude: sky.sunAlt},
                this._shadow(sky.sunAlt, sky.sunAz));
        },

        // --- Moon ---
        MOON_PHASES: ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous',
            'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'],
        MOON_GLOW: [24, 30, 46],   // light a high full moon adds to the night (cool silver)
        NEW_MOON_DIM: 0.18,        // how much darker a moonless night is than the base night colour
        MOON_SHADOW: 1.5,          // full-moon shadow/cloud contrast vs. noon sun (above 1: dark scenes need more to read)

        /** Moon phase now (or at `minutes` today): 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. */
        moonPhase(minutes) {
            return this.sky(minutes === undefined ? this.minutes() : minutes).moonPhase;
        },

        moonPhaseName(minutes) {
            return this.MOON_PHASES[Math.round(this.moonPhase(minutes) * 8) % 8];
        },

        /** Lit fraction of the moon's disc, 0 (new) to 1 (full). */
        moonIllumination(minutes) {
            return this.sky(minutes === undefined ? this.minutes() : minutes).moonFraction;
        },

        /** How dark the sky is (0 day or twilight, 1 full night), from the base light. */
        darkness(minutes) {
            return clamp((0.5 - this.brightness(this.light(minutes))) / 0.17, 0, 1);
        },

        /**
         * The moon at a given time: up, shadow direction and length (as sun()),
         * and strength 0-1 = how much moonlight reaches the ground (fraction lit
         * x height above the horizon x how dark the sky is).
         */
        moon(minutes) {
            const sky = this.sky(minutes);
            if (sky.moonAlt <= 0) return {up: false, dirX: 0, dirY: 0, length: 0, strength: 0, altitude: sky.moonAlt};
            const fade = clamp(sky.moonAlt / 6, 0, 1);
            return Object.assign({
                up: true,
                altitude: sky.moonAlt,
                strength: sky.moonFraction * fade * fade * (3 - 2 * fade) * this.darkness(minutes)
            }, this._shadow(sky.moonAlt, sky.moonAz));
        },

        /**
         * What casts shadows (and lets clouds cast shade) right now: the sun by
         * day, the moon by night. strength 0 means no visible shadows.
         */
        shadowLight(minutes) {
            const sun = this.sun(minutes);
            if (sun.strength > 0) return Object.assign({source: 'sun'}, sun);
            const moon = this.moon(minutes);
            return Object.assign({source: 'moon'}, moon, {strength: moon.strength * this.MOON_SHADOW});
        },

        /**
         * Ambient light including the moon: moonless nights are darker than the
         * base night colour, and a bright moon adds a cool silver glow.
         */
        ambient(minutes, moonScale = 1) {
            const base = this.light(minutes);
            const dark = this.darkness(minutes);
            if (dark <= 0) return base;
            const moon = this.moon(minutes).strength * moonScale;  // clouds can hide the moon (see Game.Weather)
            const dim = 1 - this.NEW_MOON_DIM * dark;
            return base.map((c, j) => Math.min(255, Math.round(c * dim + this.MOON_GLOW[j] * moon)));
        },

        /** Today's midday light colour, by how high the sun gets (the season). */
        noonLight() {
            const noonAltitude = this.solarDay().noonAltitude;
            const winter = clamp((this.SUMMER_NOON_ALTITUDE - noonAltitude) /
                (this.SUMMER_NOON_ALTITUDE - this.WINTER_NOON_ALTITUDE), 0, 1);
            return this.NOON_LIGHT.map((c, j) => Math.round(c + (this.WINTER_NOON_LIGHT[j] - c) * winter));
        },

        /** Ambient light colour [r, g, b] (0-255) at a given time, from the sun's altitude. */
        light(minutes) {
            const minute = ((minutes % this.MINUTES_PER_DAY) + this.MINUTES_PER_DAY) % this.MINUTES_PER_DAY;
            const altitude = this.sky(minute).sunAlt;
            const solar = this.solarDay();
            const morning = minute < solar.noon;
            const points = morning ? this.DAWN_LIGHT : this.DUSK_LIGHT;
            const mix = (from, to, t) => from.map((c, j) => Math.round(c + (to[j] - c) * clamp(t, 0, 1)));
            if (altitude <= points[0][0]) return this.NIGHT_LIGHT.slice();
            for (let i = 0; i < points.length - 1; i++) {
                const [a0, c0] = points[i];
                const [a1, c1] = points[i + 1];
                if (altitude <= a1) return mix(c0, c1, (altitude - a0) / (a1 - a0));
            }
            // Above golden hour: by the share of the way to today's highest sun.
            const [aLast, cLast] = points[points.length - 1];
            const share = clamp((altitude - aLast) / Math.max(0.01, solar.noonAltitude - aLast), 0, 1);
            // Daytime stops are relative to white, so scale them by today's noon light.
            const noon = this.noonLight();
            const stops = (morning ? this.DAWN_DAY : this.DUSK_DAY)
                .map(([t, c]) => [t, c.map((v, j) => Math.round(v * noon[j] / 255))]);
            const day = [[0, cLast]].concat(stops, [[1, noon]]);
            for (let i = 0; i < day.length - 1; i++) {
                const [t0, c0] = day[i];
                const [t1, c1] = day[i + 1];
                if (share <= t1) return mix(c0, c1, (share - t0) / (t1 - t0));
            }
            return noon;
        },

        /** Perceived brightness of a light colour, 0-1 (Rec. 709 luma weights). */
        brightness(color) {
            return (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255;
        }
    };
})();
