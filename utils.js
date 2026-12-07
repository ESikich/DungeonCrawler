/** =========================
 *  Utility Functions - Complete Final Version
 *  ========================= */

/**
 * Generate a random integer between min and max (inclusive)
 */
function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Seconds on the animation clock (real time, kept small so sin() stays
 * precise). Wind, sway, rain and cloud motion all run on it.
 */
function animationSeconds() {
    return (Date.now() % 10000000) / 1000;
}

/**
 * Check if coordinates are within the active grid. Forest chunks can be
 * smaller than the standard dungeon size, so prefer the live grid's shape.
 */
function inBounds(x, y) {
    const grid = Game.world && Game.world.dungeonGrid;
    if (grid && grid.length > 0 && grid[0] && grid[0].length > 0) {
        return x >= 0 && y >= 0 && y < grid.length && x < grid[0].length;
    }
    return x >= 0 && x < Game.config.DUNGEON_WIDTH &&
           y >= 0 && y < Game.config.DUNGEON_HEIGHT;
}

/**
 * Width/height of a grid, falling back to the standard dungeon size.
 */
function gridWidth(grid) {
    return grid && grid.length > 0 && grid[0] ? grid[0].length : Game.config.DUNGEON_WIDTH;
}

function gridHeight(grid) {
    return grid && grid.length > 0 ? grid.length : Game.config.DUNGEON_HEIGHT;
}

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
     * tile's time split across the chunk's width: crossing a level-1 chunk
     * takes as long as one overworld step.
     */
    minutesPerTurn() {
        if (Game.state.area === 'dungeon') return this.DUNGEON_MINUTES_PER_TURN;
        if (this.atShore()) return this.shoreStepMinutes();
        return this.MINUTES_PER_TURN * this.forestTimeScale();
    },

    /** Whether the player is down at a shore (zoomed in by the fishing pole). */
    atShore() {
        return Game.state.area !== 'dungeon' && !!Game.Forest && Game.Forest.atShore();
    },

    // At a shore, a step takes as long as the ground it lands on: sand is
    // quick, wading slow, and each darker grass twice the one before.
    SHORE_STEP_MINUTES: {sand: 0.5, lightGrass: 1, grass: 2, darkGrass: 4, wading: 2},

    /** Minutes for a turn at a shore: by the tile the player stands on (after the step). */
    shoreStepMinutes() {
        const m = this.SHORE_STEP_MINUTES;
        const eid = Game.world && Game.world.playerEid;
        const p = eid !== undefined && Game.ECS.getComponent(eid, 'position');
        const grid = Game.world && Game.world.dungeonGrid;
        const tile = p && grid && grid[p.y] && grid[p.y][p.x];
        if (!tile) return m.lightGrass;
        if (tile.special === 'sand') return m.sand;
        if (tile.special === 'water' || tile.special === 'ocean') return m.wading;
        const same = (c) => tile.color && tile.color[0] === c[0] && tile.color[1] === c[1] && tile.color[2] === c[2];
        if (same(Tile.darkGrass().color)) return m.darkGrass;
        if (same(Tile.grass().color)) return m.grass;
        return m.lightGrass;
    },

    /**
     * How fast time runs where the player is, relative to the overworld (1).
     * Each forest level divides it by the chunk's width, for steps and the
     * real-time clock alike: time slows the deeper you go.
     */
    forestTimeScale() {
        let scale = 1;
        const depth = Game.Forest && Game.state.area !== 'dungeon' ? Game.Forest.depth() : 0;
        for (let level = 1; level <= depth; level++) {
            scale /= Game.Forest.sizeForDepth(level).width;
        }
        return scale;
    },

    _stepCarry: 0,   // fractions of a minute from short forest steps

    advance(minutes = this.minutesPerTurn()) {
        // The clock shows whole minutes; fractions add up until they make one.
        this._stepCarry += minutes;
        minutes = Math.floor(this._stepCarry + 1e-9);
        this._stepCarry = Math.max(0, this._stepCarry - minutes);
        if (minutes <= 0) return;
        const next = this.minutes() + minutes;
        if (next >= this.MINUTES_PER_DAY) Game.state.day = this.day() + Math.floor(next / this.MINUTES_PER_DAY);
        Game.state.timeMinutes = next % this.MINUTES_PER_DAY;
    },

    // On top of each turn's advance the clock also runs by itself: outdoors in
    // daylight a game minute per real second (outdoors at night it moves only
    // with turns; in a forest, slowed by forestTimeScale), and underground and
    // down at a shore at true real time, any hour.
    REALTIME_MINUTES_PER_SECOND: 1,
    DUNGEON_MINUTES_PER_SECOND: 1 / 60,
    _realtimeCarry: 0,
    realtimeHeld: false,   // set by the dev panel while it's open with time paused

    /**
     * Run the clock for `seconds` of real time (whole minutes only; the rest
     * carries over). Outdoors only in daylight; `underground` runs at true
     * real time at any hour.
     */
    tick(seconds, underground = false) {
        if (!(seconds > 0) || (!underground && this.phase() !== 'day')) { this._realtimeCarry = 0; return; }
        const rate = underground ? this.DUNGEON_MINUTES_PER_SECOND
            : this.REALTIME_MINUTES_PER_SECOND * this.forestTimeScale();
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
            () => !Game.Weather || !Game.Weather.isStormy() || this.phase() !== 'day',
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
     * 'shelter' waits out bad weather. Returns the minutes it will skip.
     */
    startSleep(now = Date.now(), kind = 'night') {
        const minutes = kind === 'shelter' ? this.minutesUntilWeatherClears() : this.minutesUntilMorning();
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

    /** Days elapsed since the game began (0 on the first day). */
    day() {
        return Number.isFinite(Game.state.day) ? Game.state.day : 0;
    },

    text() {
        const m = this.minutes();
        const hh = String(Math.floor(m / 60)).padStart(2, '0');
        const mm = String(m % 60).padStart(2, '0');
        return hh + ':' + mm;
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

/**
 * Wind for swaying trees. lean() is how far a tree's canopy shifts, in units
 * of MAX_SHIFT pixels: a slow idle sway (each tree out of step with its
 * neighbours) plus gusts that roll across the map west -> east. Each gust
 * hits each tree with its own strength and timing, so the wind ripples
 * through a forest instead of moving it as one block.
 */
Game.Wind = {
    MAX_SHIFT: 2.2,       // pixels the canopy shifts at lean 1
    GUST_INTERVAL: 4,     // seconds between gust fronts in an average wind
    GUST_SPEED: 9,        // tiles per second the gust fronts travel in an average wind
    GUST_WIDTH: 12,       // tiles from front to tail
    IDLE_STRENGTH: 0.22,
    GUST_STRENGTH: 0.9,
    TIMING_JITTER: 0.15,  // seconds a tree may react early/late to a gust
    // Set from the weather each frame (see drive()). strength: how hard the
    // wind blows (1 = an average 10 mph breeze); gusts: how hard the gusts
    // hit (1 = 10 mph gusts); direction: which way trees lean across the
    // screen (1 east, -1 west); dirX/dirY: where the wind blows to.
    strength: 1,
    gusts: 1,
    direction: 1,
    dirX: 1,
    dirY: 0,
    // How far the train of gust fronts has travelled (tiles), built up frame
    // by frame so the gusts can speed up, slow down and turn with the wind.
    // null: not driven by the weather; the fronts run at GUST_SPEED.
    travel: null,
    travelSeconds: 0,
    travelSpeed: 0,

    /**
     * Follow the weather (call once a frame): the wind blowing towards
     * (dirX, dirY) at `strength`, with gusts of `gusts`. Gust fronts ride the
     * wind, so a stronger wind brings them faster and more often.
     */
    drive(seconds, dirX, dirY, strength, gusts) {
        const length = Math.hypot(dirX, dirY);
        if (length > 1e-6) { this.dirX = dirX / length; this.dirY = dirY / length; }
        this.strength = strength;
        this.gusts = gusts;
        // Trees sway across the screen; a wind straight up or down it shows less.
        this.direction = (this.dirX < 0 ? -1 : 1) * Math.max(0.4, Math.min(1, Math.abs(this.dirX) * 1.5));
        const speed = this.GUST_SPEED * clamp(strength, 0.35, 3);
        if (this.travel === null) this.travel = seconds * this.GUST_SPEED;
        else this.travel += this.travelSpeed * clamp(seconds - this.travelSeconds, 0, 0.25);
        this.travelSeconds = seconds;
        this.travelSpeed = speed;
    },

    /** Stop following the weather (back to steady eastward gusts). */
    undrive() {
        Object.assign(this, {strength: 1, gusts: 1, direction: 1, dirX: 1, dirY: 0, travel: null, travelSeconds: 0, travelSpeed: 0});
    },

    hash(x, y, salt) {
        const n = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
        return n - Math.floor(n);
    },

    phase(x, y) {
        return this.hash(x, y, 0) * Math.PI * 2;
    },

    // How far the gust train has come by `seconds`, minus how far downwind
    // tile (x, y) is (with a slight slant to the fronts).
    travelled(x, y, seconds) {
        const run = this.travel === null
            ? seconds * this.GUST_SPEED
            : this.travel + (seconds - this.travelSeconds) * this.travelSpeed;
        const along = x * this.dirX + y * this.dirY;
        const across = -x * this.dirY + y * this.dirX;
        return run - along - across * 0.35;
    },

    /** Gust strength 0-1 at tile (x, y) at `seconds` (the travelling wave itself). */
    gust(x, y, seconds) {
        const spacing = this.GUST_INTERVAL * this.GUST_SPEED;              // tiles between fronts
        const travelled = this.travelled(x, y, seconds);
        const sinceFront = ((travelled % spacing) + spacing) % spacing;
        if (sinceFront >= this.GUST_WIDTH) return 0;
        const s = Math.sin(Math.PI * sinceFront / this.GUST_WIDTH);
        return s * s;
    },

    /** Which gust (an integer) is passing tile (x, y) at `seconds`. */
    gustIndex(x, y, seconds) {
        const spacing = this.GUST_INTERVAL * this.GUST_SPEED;
        return Math.floor(this.travelled(x, y, seconds) / spacing);
    },

    /** How strongly this tree feels this particular gust (a mild variation). */
    response(x, y, index) {
        const r = this.hash(x, y, 101 + index * 7.31);
        return 0.65 + 0.35 * r;
    },

    lean(x, y, seconds) {
        const p = this.phase(x, y);
        const idle = Math.sin(seconds * 0.9 + p);
        const delay = (this.hash(x, y, 53) - 0.5) * 2 * this.TIMING_JITTER;
        const t = seconds - delay;
        const g = this.gust(x, y, t) * this.response(x, y, this.gustIndex(x, y, t));
        // Calm air barely stirs the trees; strong gusts bend them hard.
        const idleScale = Math.min(1.6, 0.35 + 0.65 * this.strength);
        return clamp((idle * this.IDLE_STRENGTH * idleScale + g * this.GUST_STRENGTH * this.gusts) * this.direction, -1, 1);
    }
};

/**
 * Cloud shapes: cumulus-like patches drifting east with the wind. This only
 * draws the shapes; how much of the sky is clouded, and how dark the clouds
 * are, is up to the weather (Game.Weather.sky).
 *
 * The shape is layered noise (big lumps plus smaller billows, gently warped
 * and stretched along the wind) cut at a threshold, so outlines are
 * irregular with a short soft fringe, and thick cores shade a little darker
 * than thin edges. threshold(share) gives the cut that clouds that share of
 * the sky. The whole field translates with the wind, so clouds keep their
 * shape as they move, and they grow or shrink in place as the cover changes.
 */
Game.Clouds = {
    SPEED_X: 0.8,         // tiles per second (east, with the wind)
    SPEED_Y: 0.2,
    SCALE: 14,            // tiles per base noise cell (roughly cloud size)
    STRETCH: 1.5,         // clouds are this much longer along the wind
    OCTAVES: 4,           // more = more billowy detail on the outline
    WARP: 0.35,           // how much the shapes are twisted and torn
    EDGE: 0.05,           // fringe width in noise units (smaller = harsher edge)
    THIN: 0.7,            // shadow strength at a cloud's thin edge (cores reach 1)
    _levels: null,        // sorted sample of the noise, for threshold()

    // The clouds ride the wind on game time: their offset (in tiles) builds
    // up from the weather's wind for every game minute that passes, so they
    // turn and slow with it, stand still when the clock does (night between
    // turns, menus, deep forest), and race by while you sleep. The shown
    // offset (driftX, driftY) eases after the true one, so a turn's minutes
    // glide rather than jump.
    DRIFT_SPEED: 0.2,         // tiles per game minute in an average (10 mph) wind
    DRIFT_EASE_SECONDS: 0.2,  // how quickly the shown clouds catch up
    DRIFT_SNAP_TILES: 25,     // further behind than this (a long sleep, a time jump): snap
    DRIFT_CARRY_SLACK: 2,     // minutes: a dropped clock fraction (at sunset) is not time running back
    driftX: 0,
    driftY: 0,
    _target: {x: 0, y: 0, minutes: null},
    _lastSeconds: null,

    /** Once a frame: move the clouds with the wind of `sky` (Game.Weather.sky()). */
    drift(seconds, sky) {
        const target = this._target;
        const minutes = Game.Clock.preciseMinutes();
        let dm = target.minutes === null ? 0 : minutes - target.minutes;
        if (dm < 0 && dm > -this.DRIFT_CARRY_SLACK) dm = 0;
        else target.minutes = minutes;
        target.x += sky.windX * this.DRIFT_SPEED * dm;
        target.y += sky.windY * this.DRIFT_SPEED * dm;

        const dt = this._lastSeconds === null ? 0 : clamp(seconds - this._lastSeconds, 0, 0.25);
        this._lastSeconds = seconds;
        const gx = target.x - this.driftX, gy = target.y - this.driftY;
        const k = Math.hypot(gx, gy) > this.DRIFT_SNAP_TILES ? 1 : 1 - Math.exp(-dt / this.DRIFT_EASE_SECONDS);
        this.driftX += gx * k;
        this.driftY += gy * k;
    },

    hash(ix, iy) {
        // Integer hash (much cheaper than a sin hash; this runs ~100k times a rebuild).
        let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul((Game.world && Game.world.overworldSeed) | 0, 2246822519);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    },

    // Smooth value noise.
    noise(x, y) {
        const ix = Math.floor(x), iy = Math.floor(y);
        const fx = x - ix, fy = y - iy;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const a = this.hash(ix, iy), b = this.hash(ix + 1, iy);
        const c = this.hash(ix, iy + 1), d = this.hash(ix + 1, iy + 1);
        return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    },

    // Fractal noise, normalised to roughly 0-1.
    fbm(x, y) {
        let sum = 0, amp = 0.5, total = 0;
        for (let o = 0; o < this.OCTAVES; o++) {
            sum += this.noise(x, y) * amp;
            total += amp;
            x = x * 2.07 + 13.7;
            y = y * 2.07 + 7.1;
            amp *= 0.5;
        }
        return sum / total;
    },

    /**
     * The noise threshold that clouds `share` (0-1) of the sky. Measured once
     * from a sample of the noise, so a share asked for is the share you see.
     * At 1 the whole sky is thick cloud; at 0 there is none.
     */
    threshold(share) {
        const seed = Game.world && Game.world.overworldSeed;
        if (!this._levels || this._levelsSeed !== seed) {
            this._levelsSeed = seed;
            const levels = [];
            for (let y = 0; y < 300; y += 2.3) {
                for (let x = 0; x < 300; x += 2.3) levels.push(this.field(x, y, 0));
            }
            this._levels = levels.sort((a, b) => a - b);
        }
        const levels = this._levels;
        // The noise stays within 0-1, so these are past every possible value.
        const none = 1 + this.EDGE + 0.01;
        const full = levels[0] - this.EDGE - 0.12;  // cores everywhere
        const fullest = Math.min(full, -this.EDGE);
        if (share <= 0) return none;
        if (share >= 1) return fullest;
        const q = levels[Math.min(levels.length - 1, Math.floor((1 - share) * levels.length))];
        // Nearly overcast: close the last gaps and thicken it all smoothly.
        const closing = clamp((share - 0.9) / 0.1, 0, 1);
        return q + (full - q) * closing * closing;
    },

    /** Shadow strength 0-1 at tile position (x, y) at `seconds`, cut at noise `threshold`. */
    density(x, y, seconds, threshold) {
        return this.shape(this.field(x, y, seconds), threshold);
    },

    /** The raw cloud noise (roughly 0-1, higher = thicker) at a tile position and time. */
    field(x, y, seconds) {
        let wx = (x - seconds * this.SPEED_X) / (this.SCALE * this.STRETCH);
        let wy = (y - seconds * this.SPEED_Y) / this.SCALE;
        // Warp the coordinates with a slower noise so outlines curl and tear.
        wx += (this.noise(wx * 0.7 + 31.3, wy * 0.7) - 0.5) * this.WARP * 2;
        wy += (this.noise(wx * 0.7, wy * 0.7 + 47.9) - 0.5) * this.WARP * 2;
        return this.fbm(wx, wy);
    },

    /** Shadow strength 0-1 for cloud noise `n`, with cloud where the noise passes `cover`. */
    shape(n, cover) {
        if (n <= cover - this.EDGE) return 0;
        const edge = clamp((n - cover + this.EDGE) / (2 * this.EDGE), 0, 1);
        const core = clamp((n - cover) / 0.12, 0, 1);
        return edge * edge * (3 - 2 * edge) * (this.THIN + (1 - this.THIN) * core);
    }
};

/**
 * Falling leaves. Trees occasionally drop a leaf; gusts shake many more loose.
 * Leaves ride the wind east, flutter, drift down and fade. Positions are in
 * pixels relative to the active grid's top-left corner. Pure simulation; the
 * renderer only draws `list`.
 */
Game.Leaves = {
    MAX: 90,
    SPAWN_IDLE: 0.004,    // chance per tree per second in calm air
    SPAWN_GUST: 0.3,      // extra chance per second at full gust
    LIFE_MIN: 2.2,        // seconds
    LIFE_MAX: 3.8,
    BASE_DRIFT: 10,       // px/s downwind in an average breeze
    GUST_DRIFT: 42,       // extra px/s at full gust (average gusts)
    SPAWN_RAIN: 0.12,     // extra chance per tree per second in a downpour (rain beats leaves down)
    RAIN_FALL: 2,         // a downpour makes wet leaves fall this much faster...
    RAIN_DRIFT: 0.4,      // ...and drift this much less
    // Deep foliage greens (darker than the grass; the leaf's ground shadow
    // keeps it readable), plus one muted olive for variety.
    COLORS: [
        [52, 112, 34], [44, 98, 30], [62, 126, 40], [38, 88, 28],
        [112, 118, 44]
    ],

    list: [],
    grid: null,
    lastSeconds: null,
    random: Math.random,
    // Optional: (grid, x, y) -> {rate, leaves} for the tree there, or null for
    // the defaults. rate multiplies how often it drops a leaf; leaves is its
    // sprite's leaf pixels, [x, y, r, g, b] in a SPRITE_SIZE sprite: a leaf
    // starts at one of them, in its colour. No leaf pixels, no leaves.
    source: null,
    SPRITE_SIZE: 32,

    reset() {
        this.list = [];
        this.grid = null;
        this.lastSeconds = null;
    },

    /**
     * Advance to `seconds`. Leaves ride Game.Wind (its strength, gusts and
     * direction); `rain` (0-1, rain not snow) knocks more down and drags
     * them to the ground sooner.
     */
    update(grid, seconds, rain = 0) {
        // New area (or first frame): start fresh.
        if (grid !== this.grid || this.lastSeconds === null) {
            this.list = [];
            this.grid = grid;
            this.lastSeconds = seconds;
            return;
        }
        const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
        this.lastSeconds = seconds;
        if (dt <= 0) return;

        const T = Game.config.TILE_SIZE;
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);

        const wind = Game.Wind;
        const heavy = 1 - this.RAIN_DRIFT * rain;
        for (let i = this.list.length - 1; i >= 0; i--) {
            const leaf = this.list[i];
            leaf.age += dt;
            // Blown downwind: a steady drift plus a push from each passing gust.
            const gust = wind.gust(leaf.x / T, leaf.y / T, seconds);
            const speed = (this.BASE_DRIFT * wind.strength + gust * this.GUST_DRIFT * wind.gusts) * heavy;
            const ease = Math.min(1, dt * 1.5);
            leaf.vx += (speed * wind.dirX - leaf.vx) * ease;
            leaf.vy = (leaf.vy || 0) + (speed * wind.dirY - (leaf.vy || 0)) * ease;
            leaf.x += (leaf.vx + Math.sin(seconds * 5 + leaf.phase) * 9) * dt;
            leaf.y += (leaf.vy + leaf.fall * (1 + this.RAIN_FALL * rain) + Math.cos(seconds * 3.7 + leaf.phase) * 5) * dt;
            if (leaf.age >= leaf.life || leaf.x > cols * T + 8 || leaf.x < -8 || leaf.y > rows * T + 8 || leaf.y < -8) {
                this.list.splice(i, 1);
            }
        }

        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                if (this.list.length >= this.MAX) return;
                if (grid[y][x].special !== 'tree') continue;
                const source = this.source ? this.source(grid, x, y) : null;
                if (source && (source.rate <= 0 || (source.leaves && !source.leaves.length))) continue;
                const rate = (this.SPAWN_IDLE + this.SPAWN_GUST * wind.gust(x, y, seconds) * wind.gusts + this.SPAWN_RAIN * rain) *
                    (source ? source.rate : 1);
                if (this.random() >= rate * dt) continue;
                let lx, ly, color;
                if (source && source.leaves) {
                    // From a real leaf of the sprite, in its colour.
                    const leaf = source.leaves[Math.floor(this.random() * source.leaves.length)];
                    lx = (x + (leaf[0] + this.random()) / this.SPRITE_SIZE) * T;
                    ly = (y + (leaf[1] + this.random()) / this.SPRITE_SIZE) * T;
                    color = [leaf[2], leaf[3], leaf[4]];
                } else {
                    lx = (x + 0.2 + this.random() * 0.6) * T;
                    ly = (y + 0.1 + this.random() * 0.4) * T;
                    color = this.COLORS[Math.floor(this.random() * this.COLORS.length)];
                }
                this.list.push({
                    x: lx,
                    y: ly,
                    vx: this.BASE_DRIFT * wind.strength * wind.dirX * heavy,
                    vy: this.BASE_DRIFT * wind.strength * wind.dirY * heavy,
                    fall: 6 + this.random() * 8,
                    age: 0,
                    // Rain brings them down sooner.
                    life: (this.LIFE_MIN + this.random() * (this.LIFE_MAX - this.LIFE_MIN)) * (1 - 0.35 * rain),
                    phase: this.random() * Math.PI * 2,
                    color: color
                });
            }
        }
    },

    /** 0-1 opacity: quick fade in, slow fade out. */
    opacity(leaf) {
        const fadeIn = clamp(leaf.age / 0.3, 0, 1);
        const fadeOut = clamp((leaf.life - leaf.age) / 0.8, 0, 1);
        return Math.min(fadeIn, fadeOut);
    }
};

/**
 * Fireflies: gather in the trees after sunset, wander slowly near a home
 * tree and blink on their own rhythm. Only trees near water host them, in
 * proportion to how much water is within WATER_RANGE (see waterCount). Like real fireflies they are busiest in
 * the first couple of hours after sunset, dwindle towards midnight and are
 * gone well before dawn (see SCHEDULE). Positions are pixels relative to the
 * active grid's top-left; the renderer draws them.
 */
Game.Fireflies = {
    MAX: 160,
    PER_WATER_TILE: 0.1,  // fireflies at peak activity (before the cap) per water tile near a tree, summed over trees
    WATER_RANGE: 4,       // tiles: water this close to a tree counts towards its fireflies
    LIFE_MIN: 12,         // seconds each one lingers before fading away
    LIFE_MAX: 26,
    SPEED_MIN: 2,         // px/s
    SPEED_MAX: 5,
    HOME_RANGE: 0.42,     // tiles a firefly strays from its tree's canopy centre
    CANOPY_Y: 0.38,       // canopy centre, as a fraction of the tile height
    // Activity through the night: [minutes after sunset, share of the full swarm].
    // With sunset at 20:00: first ones 20:15, full 20:45-22:30, a few
    // stragglers at midnight, none from 01:00.
    SCHEDULE: [
        [15, 0],
        [45, 1],
        [150, 1],
        [240, 0.15],
        [300, 0]
    ],
    BLINK_ON: 1.1,        // seconds a blink lasts
    PERIOD_MIN: 1.8,      // seconds between blinks
    PERIOD_MAX: 3.4,

    list: [],
    grid: null,
    lastSeconds: null,
    random: Math.random,

    reset() {
        this.list = [];
        this.grid = null;
        this.lastSeconds = null;
        this._treeCache = null;
    },

    /** Share of the full swarm (0-1) out at a given time, from SCHEDULE. */
    activity(minutes) {
        const day = Game.Clock.MINUTES_PER_DAY;
        const sinceSunset = ((minutes - Game.Clock.sunset()) % day + day) % day;
        const points = this.SCHEDULE;
        if (sinceSunset <= points[0][0] || sinceSunset >= points[points.length - 1][0]) return 0;
        for (let i = 0; i < points.length - 1; i++) {
            const [m0, a0] = points[i];
            const [m1, a1] = points[i + 1];
            if (sinceSunset >= m0 && sinceSunset <= m1) {
                const t = (sinceSunset - m0) / Math.max(1, m1 - m0);
                const eased = t * t * (3 - 2 * t);
                return a0 + (a1 - a0) * eased;
            }
        }
        return 0;
    },

    /** Water tiles within WATER_RANGE tiles (straight-line) of (x, y). */
    waterCount(grid, x, y) {
        const r = this.WATER_RANGE;
        const cols = gridWidth(grid), rows = gridHeight(grid);
        let count = 0;
        for (let dy = -r; dy <= r; dy++) {
            const ty = y + dy;
            if (ty < 0 || ty >= rows) continue;
            for (let dx = -r; dx <= r; dx++) {
                const tx = x + dx;
                if (tx < 0 || tx >= cols || dx * dx + dy * dy > r * r) continue;
                const special = grid[ty][tx].special;
                if (special === 'water' || special === 'ocean') count++;
            }
        }
        return count;
    },

    /** Trees that can host fireflies, each weighted by its water count (cached per grid). */
    treesIn(grid) {
        if (this._treeCache && this._treeCache.grid === grid) return this._treeCache.trees;
        const trees = [];
        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < gridWidth(grid); x++) {
                if (grid[y][x].special !== 'tree') continue;
                const weight = this.waterCount(grid, x, y);
                if (weight > 0) trees.push({x, y, weight});
            }
        }
        this._treeCache = {grid, trees};
        return trees;
    },

    /** Trees' total weight (a tree without one counts as 1). */
    treeWeight(trees) {
        let total = 0;
        for (const t of trees) total += t.weight === undefined ? 1 : t.weight;
        return total;
    },

    /** Pick a tree at random, in proportion to its weight. */
    pickTree(trees) {
        let r = this.random() * this.treeWeight(trees);
        for (const t of trees) {
            r -= t.weight === undefined ? 1 : t.weight;
            if (r < 0) return t;
        }
        return trees[trees.length - 1];
    },

    /** How many should be out; `shelter` (0-1) is the share kept in by rain or cold. */
    targetCount(trees, minutes, shelter = 0) {
        return Math.min(this.MAX, Math.round(this.treeWeight(trees) * this.PER_WATER_TILE * this.activity(minutes) * clamp(1 - shelter, 0, 1)));
    },

    /** Shelter from the weather: even a drizzle keeps most in; they don't fly below about 55°F. */
    shelter(rain, tempF) {
        return Math.max(clamp(rain * 4, 0, 1), clamp((62 - tempF) / 8, 0, 1));
    },

    update(grid, seconds, minutes, shelter = 0) {
        if (grid !== this.grid || this.lastSeconds === null) {
            // New screen: it's already been dark here, so the fireflies are
            // already out. Fill to the full population at once, at staggered
            // points in their lives so they don't all fade in together.
            this.list = [];
            this.grid = grid;
            this.lastSeconds = seconds;
            const trees = this.treesIn(grid);
            const target = this.targetCount(trees, minutes, shelter);
            for (let i = 0; i < target; i++) {
                const f = this.spawn(grid, trees);
                if (!f) break;
                f.age = 1.5 + this.random() * (f.life * 0.7 - 1.5);
            }
            return;
        }
        const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
        this.lastSeconds = seconds;
        if (dt <= 0) return;

        const T = Game.config.TILE_SIZE;
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);

        // Move and age.
        for (let i = this.list.length - 1; i >= 0; i--) {
            const f = this.list[i];
            f.age += dt;
            // Wander: heading drifts smoothly; steer home if straying too far.
            f.heading += Math.sin(seconds * 0.8 + f.phase) * 1.4 * dt;
            const dxHome = f.homeX - f.x;
            const dyHome = f.homeY - f.y;
            if (Math.hypot(dxHome, dyHome) > this.HOME_RANGE * T) {
                const toHome = Math.atan2(dyHome, dxHome);
                let turn = toHome - f.heading;
                turn = Math.atan2(Math.sin(turn), Math.cos(turn));
                f.heading += clamp(turn, -3 * dt, 3 * dt);
            }
            f.x = clamp(f.x + Math.cos(f.heading) * f.speed * dt, 2, cols * T - 2);
            f.y = clamp(f.y + Math.sin(f.heading) * f.speed * dt, 2, rows * T - 2);
            if (f.age >= f.life) this.list.splice(i, 1);
        }

        // Keep the population in step with the darkness and the trees nearby.
        const trees = this.treesIn(grid);
        const target = this.targetCount(trees, minutes, shelter);
        // Too many (dawn coming): let the extras fade out soon.
        let excess = this.list.length - target;
        for (let i = 0; i < this.list.length && excess > 0; i++) {
            const f = this.list[i];
            if (f.life - f.age > 1.5) { f.life = f.age + 1.5; excess--; }
        }
        // Too few (dusk, or old ones expiring): new ones appear, faster the
        // further below the target we are.
        const deficit = target - this.list.length;
        if (deficit > 0 && this.random() < dt * Math.max(3, deficit)) {
            this.spawn(grid, trees);
        }
    },

    /** Add one firefly in a canopy, at a tree picked at random by its water (see pickTree). */
    spawn(grid, trees) {
        if (!trees.length) return null;
        const T = Game.config.TILE_SIZE;
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);

        const home = this.pickTree(trees);
        const homeX = (home.x + 0.5) * T;
        const homeY = (home.y + this.CANOPY_Y) * T;
        const angle = this.random() * Math.PI * 2;
        const dist = this.random() * this.HOME_RANGE * 0.8 * T;
        const firefly = {
            homeX, homeY,
            x: clamp(homeX + Math.cos(angle) * dist, 2, cols * T - 2),
            y: clamp(homeY + Math.sin(angle) * dist, 2, rows * T - 2),
            heading: this.random() * Math.PI * 2,
            speed: this.SPEED_MIN + this.random() * (this.SPEED_MAX - this.SPEED_MIN),
            phase: this.random() * Math.PI * 2,
            period: this.PERIOD_MIN + this.random() * (this.PERIOD_MAX - this.PERIOD_MIN),
            blinkOffset: this.random() * 10,
            tree: home.x + ',' + home.y,
            age: 0,
            life: this.LIFE_MIN + this.random() * (this.LIFE_MAX - this.LIFE_MIN)
        };
        this.list.push(firefly);
        return firefly;
    },

    /** 0-1 glow right now: a soft blink, faded in/out over the firefly's life. */
    glow(f, seconds) {
        const u = ((seconds + f.blinkOffset) % f.period + f.period) % f.period;
        const blink = u < this.BLINK_ON ? Math.sin(Math.PI * u / this.BLINK_ON) : 0;
        const fade = Math.min(clamp(f.age / 1.5, 0, 1), clamp((f.life - f.age) / 1.5, 0, 1));
        return blink * fade;
    }
};

/**
 * Parse a color name into RGB array
 */
function parseColor(name) {
    if (Array.isArray(name)) return name;
    const rgbMatch = typeof name === 'string' ? name.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/) : null;
    if (rgbMatch) {
        return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
    }

    const colors = {
        white: [255, 255, 255],
        black: [0, 0, 0],
        red: [255, 100, 100],
        green: [100, 255, 100],
        blue: [100, 100, 255],
        yellow: [255, 255, 100],
        gray: [128, 128, 128],
        brown: [139, 69, 19],
        purple: [128, 0, 128],
        cyan: [100, 255, 255],
        royalBlue: [65, 105, 225],
        orange: [255, 165, 0],
        gold: [255, 215, 0]
    };
    return colors[name] || [255, 255, 255];
}

/**
 * Clamp a value between a minimum and maximum
 */
function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
