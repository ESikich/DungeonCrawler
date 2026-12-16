(function() {
    const {clamp} = Game.Util;
    const {addAmbient: addMessage} = Game.MessageSystem;

    /**
     * Weather as the game sees it: the bridge between the simulation
     * (Game.WeatherSim, which works out temperature, wind, cloud, rain, snow and
     * so on for Minneapolis through the year) and what's drawn. It decides how
     * much of the sky is clouded, how heavily the clouds shade the ground, what
     * is falling and how hard, which way and how strongly the wind blows, and
     * whether there is fog or a thunderstorm. Game.Clouds only draws cloud
     * shapes to match (see sky()); the renderer, Game.Rain and Game.Lightning
     * follow it.
     *
     * The simulation moves with game time (turns). What you see follows it
     * smoothly in real time (tick()), and rain or snow only shows once the
     * clouds have closed over, so it never falls from a sunny sky.
     *
     * Time is "absolute minutes": days since the start x 1440 + minutes today.
     * For testing: set Game.Weather.force to a precipitation intensity 0-1
     * (0 = clear and dry), with optional forceCover (cloud cover 0-1),
     * forceSnow (0 rain - 1 snow) and forceFog (0-1); force = null for the
     * simulated weather.
     *
     * Finer control (used by the dev panel, devpanel.js): Game.Weather.overrides
     * holds one value per field; any that isn't null replaces the simulation's
     * value and the rest stay live, so e.g. locking the temperature below
     * freezing turns the simulated rain to snow.
     */
    Game.Weather = {
        HEAVY_MM: 8,            // mm/hour of rain shown as a downpour (snow: a fifth of that)
        CLOUD_SHADE: 0.42,      // fraction of the sun a fair-weather cloud blocks
        RAIN_CLOUD_SHADE: 0.5,  // ...and a full overcast in heavy rain
        RAIN_CELL_SHADE: 0.32,  // extra shade under rain cells in heavy rain
        RAIN_CELLS_MIN: 0.2,    // share of the sky with rain cells in a drizzle...
        RAIN_CELLS_MAX: 0.7,    // ...and in a downpour
        OVERCAST_TINT: [236, 240, 252], // diffuse light under a full overcast (multiplied in): a little cool
        OVERCAST_GREY: 0.5,     // how much colour a full overcast drains from the scene
        RAIN_NEEDS_COVER: 0.75, // rain starts to show past this much cloud, and is full at 1
        EASE_PER_SECOND: 0.4,   // how fast the shown sky follows the weather (real time)
        WET_LIGHT: [226, 230, 238],      // wet ground is a little darker
        WET_HOURS: 2,           // how long the ground takes to dry (e-folding)

        force: null,
        forceCover: null,
        forceSnow: null,
        forceFog: null,
        // Per-field overrides (null = simulated). precip is an intensity 0-1;
        // temp in °F; wind and gust in mph; windDir in degrees it blows from.
        overrides: {precip: null, snow: null, cover: null, fog: null, storm: null, temp: null, wind: null, gust: null, windDir: null},
        shown: {rain: 0, cover: 0, storm: 0, snow: 0, fog: 0, windX: 1, windY: 0, gusts: 1.3, lastSeconds: null},

        forced() {
            return this.force !== null && this.force !== undefined;
        },

        smooth(x) {
            x = clamp(x, 0, 1);
            return x * x * (3 - 2 * x);
        },

        /** Absolute minutes now. */
        now() {
            return Game.Clock.day() * Game.Clock.MINUTES_PER_DAY + Game.Clock.minutes();
        },

        /** The simulated weather at absolute minute `t` (default: now); see Game.WeatherSim.at. */
        conditions(t) {
            const w = Game.WeatherSim.at(t === undefined ? this.now() : t);
            const o = this.overrides;
            const set = (name) => o[name] !== null && o[name] !== undefined;
            if (!Object.keys(o).some(set)) return w;
            const c = Object.assign({}, w);
            if (set('temp')) {
                c.temp = o.temp;
                c.dew = Math.min(w.dew, c.temp - 1);
                c.humidity = Game.WeatherSim.humidity(c.temp, c.dew);
                // Rain or snow follows the new temperature, as in the simulation.
                c.snowShare = clamp((35 - (c.temp - (c.temp - c.dew) / 3)) / 4, 0, 1);
            }
            if (set('snow')) c.snowShare = clamp(o.snow, 0, 1);
            if (set('precip')) {
                const intensity = clamp(o.precip, 0, 1);
                c.precip = intensity * intensity * this.HEAVY_MM * (1 - 0.8 * c.snowShare);  // the inverse of rain()
                if (intensity > 0 && !set('cover')) c.cover = 1;   // it can't rain from a clear sky
                if (intensity === 0) c.thunder = 0;
            }
            if (set('cover')) c.cover = clamp(o.cover, 0, 1);
            if (set('fog')) c.fog = clamp(o.fog, 0, 1);
            if (set('storm')) c.thunder = clamp(o.storm, 0, 1);
            if (set('windDir')) c.windDir = ((o.windDir % 360) + 360) % 360;
            if (set('wind')) c.wind = Math.max(0, o.wind);
            if (set('gust')) c.gust = Math.max(c.wind, o.gust);
            else if (set('wind')) c.gust = Math.max(c.gust, c.wind * 1.3);
            return c;
        },

        /** Clear every per-field override. */
        releaseOverrides() {
            for (const k of Object.keys(this.overrides)) this.overrides[k] = null;
        },

        /** Share of the sky clouded, 0 (clear) to 1 (overcast). */
        cover(t) {
            if (this.forced()) {
                if (this.force > 0) return 1;
                return this.forceCover === null || this.forceCover === undefined ? 0 : clamp(this.forceCover, 0, 1);
            }
            return this.conditions(t).cover;
        },

        /** Precipitation intensity 0 (dry) to 1 (downpour), rain or snow. */
        rain(t) {
            if (this.forced()) return clamp(this.force, 0, 1);
            const w = this.conditions(t);
            if (w.precip < 0.05) return 0;
            // Snow piles up from little water: an inch of water is about a foot of snow.
            const heavy = this.HEAVY_MM * (1 - 0.8 * w.snowShare);
            return clamp(Math.sqrt(w.precip / heavy), 0.05, 1);
        },

        /** Share of the precipitation falling as snow, 0-1. */
        snow(t) {
            if (this.forced()) return this.forceSnow === null || this.forceSnow === undefined ? 0 : clamp(this.forceSnow, 0, 1);
            return this.conditions(t).snowShare;
        },

        /** How stormy, 0-1 (thunder and lightning). */
        storminess(t) {
            if (this.forced()) return clamp(1 - 2 * this.snow(t), 0, 1) * clamp((this.force - 0.55) / 0.45, 0, 1);
            return this.conditions(t).thunder;
        },

        /** Fog, 0-1. */
        fog(t) {
            if (this.forced()) return this.forceFog === null || this.forceFog === undefined ? 0 : clamp(this.forceFog, 0, 1);
            return this.conditions(t).fog;
        },

        /**
         * The wind as a direction on screen (x east, y south: where it blows TO),
         * a strength (1 = an average 10 mph breeze) and how hard the gusts hit
         * (1 = 10 mph gusts).
         */
        wind(t) {
            if (this.forced()) return {x: 1, y: 0, strength: 1, gusts: 1.3};
            const w = this.conditions(t);
            const rad = w.windDir * Math.PI / 180;   // the direction it blows from
            return {x: -Math.sin(rad), y: Math.cos(rad), strength: w.wind / 10, gusts: w.gust / 10};
        },

        _wetCache: {key: null, value: 0},

        /** How wet the ground is, 0-1: soaked in rain, drying over a few hours after. */
        wetness(t) {
            if (t === undefined) t = this.now();
            const key = t + '|' + this.force + '|' + JSON.stringify(this.overrides) + '|' + (Game.world && Game.world.overworldSeed);
            if (this._wetCache.key === key) return this._wetCache.value;
            let wet = 0;
            const step = 15;
            for (let ago = 0; ago <= this.WET_HOURS * 60 * 3; ago += step) {
                const r = this.rain(t - ago) * (1 - this.snow(t - ago));
                if (r <= 0) continue;
                wet = Math.max(wet, Math.min(1, r * 4) * Math.exp(-ago / (this.WET_HOURS * 60)));
            }
            this._wetCache = {key, value: wet};
            return wet;
        },

        /** What's falling, as a word: 'rain', 'snow' or 'mix' (null when dry). */
        precipType(t) {
            if (this.rain(t) <= 0) return null;
            const s = this.snow(t);
            return s > 0.75 ? 'snow' : s < 0.25 ? 'rain' : 'mix';
        },

        /** Rain, snow or thunder now (or at `t`): weather worth taking shelter from. */
        isStormy(t) {
            return this.precipType(t) !== null || this.storminess(t) > 0.2;
        },

        // The parts of a day in the forecast: hours from midnight (night runs into the next morning).
        FORECAST_PERIODS: [
            {id: 'morning', name: 'Morning', from: 6, to: 12},
            {id: 'afternoon', name: 'Afternoon', from: 12, to: 18},
            {id: 'evening', name: 'Evening', from: 18, to: 24},
            {id: 'night', name: 'Night', from: 24, to: 30}
        ],
        // Short, to fit a forecast cell: few clouds is partly cloudy, cloudy is mostly cloudy.
        FORECAST_WORDS: {
            clear: 'Clear', partly: 'Few clouds', mostly: 'Cloudy', overcast: 'Overcast', fog: 'Fog',
            showers: 'Showers', rain: 'Rain', flurries: 'Flurries', snow: 'Snow', mix: 'Sleet', storm: 'Storms'
        },
        _forecastCache: {key: null, value: null},

        /**
         * The weather for `days` days from today, a day at a time, each in
         * four parts (FORECAST_PERIODS): {day, periods: [{id, name, from, to
         * (absolute minutes), kind (a FORECAST_WORDS key), word, heavy, temp
         * (the average, °F), high, low, past (over already)}]}. It's the
         * simulation itself, read ahead an hour at a time, so it comes true.
         * Worked out again once an hour of game time.
         */
        forecast(days = 5) {
            const now = this.now();
            const today = Math.floor(now / 1440);
            const key = Math.floor(now / 60) + '|' + days + '|' + this.force + '|' + this.forceCover + '|' + this.forceSnow +
                '|' + this.forceFog + '|' + JSON.stringify(this.overrides) + '|' + Game.WeatherSim.seed();
            if (this._forecastCache.key === key) return this._forecastCache.value;
            const out = [];
            for (let d = 0; d < days; d++) {
                const day = today + d;
                const periods = this.FORECAST_PERIODS.map(p => {
                    const from = day * 1440 + p.from * 60, to = day * 1440 + p.to * 60;
                    const hours = [];
                    for (let t = from + 30; t < to; t += 60) {
                        hours.push({rain: this.rain(t), snow: this.snow(t), storm: this.storminess(t), fog: this.fog(t),
                            cover: this.cover(t), temp: this.conditions(t).temp});
                    }
                    return Object.assign({id: p.id, name: p.name, from, to, past: to <= now}, this.summarize(hours));
                });
                out.push({day, periods});
            }
            this._forecastCache = {key, value: out};
            return out;
        },

        /** A few hours' weather (from forecast) in a word: {kind, word, heavy, temp, high, low}. */
        summarize(hours) {
            const n = hours.length;
            const avg = f => hours.reduce((s, h) => s + f(h), 0) / n;
            const temps = hours.map(h => h.temp);
            const wet = hours.filter(h => h.rain > 0);
            const maxRain = Math.max(0, ...hours.map(h => h.rain));
            const storm = Math.max(0, ...hours.map(h => h.storm));
            let kind;
            if (wet.length && storm > 0.2) kind = 'storm';
            else if (wet.length >= 2 || maxRain > 0.3) {
                const snow = wet.reduce((s, h) => s + h.snow, 0) / wet.length;
                const brief = wet.length <= n / 3 && maxRain <= 0.5;   // a shower or two, not a rainy spell
                kind = snow > 0.75 ? (brief ? 'flurries' : 'snow') : snow < 0.25 ? (brief ? 'showers' : 'rain') : 'mix';
            } else if (avg(h => h.fog) > 0.5) kind = 'fog';
            else {
                const cover = avg(h => h.cover);
                kind = cover < 0.15 ? 'clear' : cover < 0.5 ? 'partly' : cover < 0.85 ? 'mostly' : 'overcast';
            }
            return {
                kind, word: this.FORECAST_WORDS[kind], heavy: maxRain > 0.6,
                temp: Math.round(avg(h => h.temp)), high: Math.round(Math.max(...temps)), low: Math.round(Math.min(...temps))
            };
        },

        /**
         * How bad the weather is now (or at `t`), 0-3, in step with label():
         *   0  dry (fog, cloud and wind don't count)
         *   1  drizzle, flurries
         *   2  rain, snow, rain and snow
         *   3  heavy rain, heavy snow, sleet, a thunderstorm
         * How deep into the forest you need to be to light a fire in it
         * (Game.Campfire.sheltered).
         */
        severity(t) {
            if (!this.isStormy(t)) return 0;
            if (this.storminess(t) > 0.2) return 3;
            const r = this.rain(t);
            const type = this.precipType(t);
            if (type === 'mix') return r > 0.5 ? 3 : 2;
            if (type === 'snow') return r > 0.7 ? 3 : r > 0.3 ? 2 : 1;
            return r > 0.7 ? 3 : r > 0.25 ? 2 : 1;
        },

        /** Words for the weather now (or at `t`). */
        label(t) {
            const r = this.rain(t);
            const type = this.precipType(t);
            if (type) {
                if (this.storminess(t) > 0.2) return 'Thunderstorm';
                if (type === 'mix') return r > 0.5 ? 'Sleet' : 'Rain and snow';
                if (type === 'snow') return r > 0.7 ? 'Heavy snow' : r > 0.3 ? 'Snow' : 'Flurries';
                return r > 0.7 ? 'Heavy rain' : r > 0.25 ? 'Rain' : 'Drizzle';
            }
            if (this.fog(t) > 0.5) return 'Fog';
            const c = this.cover(t);
            if (c >= 0.85) return 'Overcast';
            if (c >= 0.5) return 'Mostly cloudy';
            if (c >= 0.1) return 'Partly cloudy';
            return 'Clear';
        },

        /**
         * Ease the shown sky towards the weather (call once a frame with real
         * seconds). The first call, or the first after reset(), jumps straight there.
         */
        tick(seconds) {
            const s = this.shown;
            const wind = this.wind();
            const target = {
                rain: this.rain(), cover: this.cover(), storm: this.storminess(), snow: this.snow(), fog: this.fog(),
                windX: wind.x * wind.strength, windY: wind.y * wind.strength, gusts: wind.gusts
            };
            if (s.lastSeconds === null) {
                Object.assign(s, target, {lastSeconds: seconds});
                return;
            }
            const dt = clamp(seconds - s.lastSeconds, 0, 0.25);
            s.lastSeconds = seconds;
            const k = Math.min(1, dt * this.EASE_PER_SECOND);
            for (const name of Object.keys(target)) {
                const from = s[name] || 0, to = target[name];
                s[name] = Math.abs(to - from) < 0.002 ? to : from + (to - from) * k;
            }
        },

        /**
         * The sky as shown (smoothed while tick() runs, otherwise right now):
         *   cover      share of the sky clouded, 0-1
         *   overcast   how fully closed over it is, 0-1 (for the flat grey light)
         *   shade      fraction of direct light a cloud blocks (scaled by the sun's strength by the renderer)
         *   rain       precipitation intensity, 0-1 (only once the clouds have closed over)
         *   snow       share of it falling as snow, 0-1
         *   rainCells  share of the sky with darker rain cells (0 when dry)
         *   cellShade  extra shade under a rain cell
         *   storm      thunderstorm strength, 0-1
         *   fog        0-1
         *   windX, windY  where the wind blows to, scaled by strength (1 = 10 mph)
         *   gusts      how hard the gusts hit (1 = 10 mph gusts)
         */
        sky() {
            const s = this.shown.lastSeconds === null
                ? Object.assign({}, this.shown, {rain: this.rain(), cover: this.cover(), storm: this.storminess(), snow: this.snow(), fog: this.fog()},
                    (w => ({windX: w.x * w.strength, windY: w.y * w.strength, gusts: w.gusts}))(this.wind()))
                : this.shown;
            const gate = this.smooth((s.cover - this.RAIN_NEEDS_COVER) / (1 - this.RAIN_NEEDS_COVER));
            const rain = s.rain * gate;
            return {
                cover: s.cover,
                overcast: this.smooth((s.cover - 0.6) / 0.4),
                shade: this.CLOUD_SHADE + (this.RAIN_CLOUD_SHADE - this.CLOUD_SHADE) * rain,
                rain,
                snow: s.snow || 0,
                rainCells: rain > 0 ? this.RAIN_CELLS_MIN + (this.RAIN_CELLS_MAX - this.RAIN_CELLS_MIN) * rain : 0,
                cellShade: this.RAIN_CELL_SHADE * rain,
                storm: (s.storm || 0) * gate,
                fog: s.fog || 0,
                windX: s.windX === undefined ? 1 : s.windX,
                windY: s.windY || 0,
                gusts: s.gusts === undefined ? 1.3 : s.gusts
            };
        },

        /** How much colour to drain from the scene (0-1) under the clouds. */
        grey() {
            return this.OVERCAST_GREY * this.sky().overcast;
        },

        /**
         * Ambient light on the ground (see Game.Clock.ambient): clouds hide the
         * moon's glow in proportion to the cover, an overcast gives flat, cool
         * light, and wet ground is darker. Direct sunlight is blocked cloud by
         * cloud by the cloud layer itself.
         */
        ambient(minutes) {
            const sky = this.sky();
            const wet = this.wetness();
            const base = Game.Clock.ambient(minutes, 1 - sky.cover);
            if (sky.overcast <= 0 && wet <= 0) return base;
            return base.map((c, j) => {
                const cloud = 1 + (this.OVERCAST_TINT[j] / 255 - 1) * sky.overcast;
                const damp = 1 + (this.WET_LIGHT[j] / 255 - 1) * wet;
                return Math.round(c * cloud * damp);
            });
        },

        /** Temperature as text, e.g. "54°F". */
        tempText(t) {
            return Math.round(this.conditions(t).temp) + '°F';
        },

        /** Called after each turn: mention the weather changing when outdoors. */
        afterTurn() {
            const type = this.precipType();
            const stormy = this.storminess() > 0.2;
            const outdoors = Game.Areas.outdoors();
            if (outdoors && this._lastType !== undefined) {
                if (type !== this._lastType) {
                    if (!type) addMessage(this._lastType === 'snow' ? 'The snow stops.' : 'The rain stops.');
                    else if (type === 'snow') addMessage('It starts to snow.');
                    else if (type === 'mix') addMessage('Sleet and wet snow begin to fall.');
                    else addMessage(this._lastType === 'snow' ? 'The snow turns to rain.' : 'It starts to rain.');
                }
                if (stormy && !this._lastStormy) addMessage('Thunder rumbles.');
            }
            this._lastType = type;
            this._lastStormy = stormy;
        },

        reset() {
            this._lastType = undefined;
            this._lastStormy = undefined;
            this._wetCache = {key: null, value: 0};
            this.shown = {rain: 0, cover: 0, storm: 0, snow: 0, fog: 0, windX: 1, windY: 0, gusts: 1.3, lastSeconds: null};
            Game.Rain.reset();
            Game.Lightning.reset();
        }
    };

    /**
     * Falling rain, in screen pixels over the play area. Each drop appears in
     * the air, falls a short way as a streak slanted by the wind, and lands at a
     * random spot: a little splash on the ground, a ripple ring on water. Drops
     * have a depth (0.4 far - 1 near) that scales their speed, length and
     * brightness. Light rain falls mostly under the darker rain cells (`cellAt`, which
     * the weather sizes),
     * heavy rain everywhere. The intensity passed in is already smoothed (see
     * Game.Weather.sky), so rain fades in and out. Pure simulation; the
     * renderer draws `drops` and `splashes`.
     */
    Game.Rain = {
        MAX_DROPS: 420,
        SPEED: 640,           // px/s for a near drop
        FLIGHT_MIN: 0.18,     // seconds a drop is visible before it lands
        FLIGHT_MAX: 0.45,
        SLANT: 0.16,          // horizontal drift per unit fall in calm air (east, with the wind)
        GUST_SLANT: 0.3,      // extra at full gust
        SPLASH_LIFE: 0.2,
        RIPPLE_LIFE: 0.55,
        // Snowflakes drift down slowly, swaying, and ride the wind further.
        MAX_FLAKES: 650,
        FLAKE_SPEED: 95,      // px/s for a near flake
        FLAKE_FLIGHT_MIN: 1.4,
        FLAKE_FLIGHT_MAX: 3,
        FLAKE_SLANT: 0.6,     // drift per unit fall at an average wind
        FLAKE_SWAY: 5,        // px side to side

        drops: [],
        splashes: [],
        intensity: 0,
        snow: 0,
        windX: 1,
        lastSeconds: null,
        random: Math.random,

        // Landed drops, settled flakes and faded splashes, kept to be used
        // again: steady rain makes no new objects (see spawn, splash).
        dropPool: [],
        flakePool: [],
        splashPool: [],

        reset() {
            this.drops = [];
            this.splashes = [];
            this.intensity = 0;
            this.snow = 0;
            this.windX = 1;
            this.lastSeconds = null;
        },

        /** How many raindrops should be in the air at a shown intensity (and share of snow). */
        targetCount(intensity, snow = 0) {
            if (intensity <= 0.005) return 0;
            return Math.round(this.MAX_DROPS * (0.08 + 0.92 * intensity) * (1 - snow));
        },

        /** How many snowflakes should be in the air. */
        flakeCount(intensity, snow) {
            if (intensity <= 0.005 || snow <= 0) return 0;
            return Math.round(this.MAX_FLAKES * (0.1 + 0.9 * intensity) * snow);
        },

        /**
         * Advance to `seconds`. `rain` is the shown intensity, `width`/`height`
         * the play area, `gustAt(x, y)` the wind gust 0-1 at a pixel,
         * `isWater(x, y)` whether a pixel is water (for ripples), optional
         * `cellAt(x, y)` how thick the rain cloud is overhead (0-1) and optional
         * `options`: {snow: share falling as snow 0-1, windX: the wind's push
         * east (negative = west), 1 = an average breeze}.
         */
        update(seconds, rain, width, height, gustAt, isWater, cellAt, options = {}) {
            this.cellAt = cellAt || null;
            this.snow = options.snow || 0;
            this.windX = options.windX === undefined ? 1 : clamp(options.windX, -2.5, 2.5);
            if (this.lastSeconds === null) {
                // First frame (or back outdoors): it's already raining this hard.
                this.lastSeconds = seconds;
                this.intensity = rain;
                this.drops.length = 0;
                this.splashes.length = 0;
                const drops = this.targetCount(rain, this.snow), flakes = this.flakeCount(rain, this.snow);
                for (let i = 0; i < drops + flakes; i++) {
                    const d = this.spawn(width, height, gustAt, i >= drops);
                    d.age = this.random() * d.flight;
                }
                return;
            }
            const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
            this.lastSeconds = seconds;
            if (dt <= 0) return;

            this.intensity = rain;

            // Faded splashes go back to their pool; the rest keep their order.
            const splashes = this.splashes;
            let kept = 0;
            for (let i = 0; i < splashes.length; i++) {
                const s = splashes[i];
                s.age += dt;
                if (s.age >= s.life) this.splashPool.push(s);
                else splashes[kept++] = s;
            }
            splashes.length = kept;

            // Landings, last drop first (the order splashes were always made in),
            // then the landed taken out with the rest kept in order.
            const all = this.drops;
            for (let i = all.length - 1; i >= 0; i--) {
                const d = all[i];
                d.age += dt;
                if (d.age >= d.flight && !d.flake) {   // (flakes just settle)
                    const water = isWater ? isWater(d.landX, d.landY) : false;
                    this.splash(d.landX, d.landY, water, d.depth,
                        water ? this.RIPPLE_LIFE : this.SPLASH_LIFE * (0.8 + 0.4 * this.random()));
                }
            }
            kept = 0;
            for (let i = 0; i < all.length; i++) {
                const d = all[i];
                if (d.age >= d.flight) (d.flake ? this.flakePool : this.dropPool).push(d);
                else all[kept++] = d;
            }
            all.length = kept;

            // Replace landed drops and flakes, staggered so they don't arrive in waves.
            let drops = 0, flakes = 0;
            for (const d of all) d.flake ? flakes++ : drops++;
            const wantDrops = this.targetCount(this.intensity, this.snow);
            const wantFlakes = this.flakeCount(this.intensity, this.snow);
            for (let n = wantDrops - drops; n > 0; n--) this.spawn(width, height, gustAt, false).age = -this.random() * dt * 2;
            for (let n = wantFlakes - flakes; n > 0; n--) this.spawn(width, height, gustAt, true).age = -this.random() * dt * 2;
            // Too many (it's easing off): drop the extras of each kind, from the end.
            let extraDrops = drops - wantDrops, extraFlakes = flakes - wantFlakes;
            if (extraDrops > 0 || extraFlakes > 0) {
                for (let i = all.length - 1; i >= 0 && (extraDrops > 0 || extraFlakes > 0); i--) {
                    const d = all[i];
                    if (d.flake && extraFlakes > 0) { d.age = Infinity; extraFlakes--; }
                    else if (!d.flake && extraDrops > 0) { d.age = Infinity; extraDrops--; }
                }
                kept = 0;
                for (let i = 0; i < all.length; i++) {
                    const d = all[i];
                    if (d.age === Infinity) (d.flake ? this.flakePool : this.dropPool).push(d);
                    else all[kept++] = d;
                }
                all.length = kept;
            }
        },

        /** A splash (or ripple) where a drop landed: from the pool if there's one. */
        splash(x, y, water, depth, life) {
            const s = this.splashPool.pop() || {x: 0, y: 0, water: false, depth: 0, age: 0, life: 0};
            s.x = x; s.y = y; s.water = water; s.depth = depth; s.age = 0; s.life = life;
            this.splashes.push(s);
            return s;
        },

        spawn(width, height, gustAt, flake = false) {
            const depth = 0.4 + 0.6 * this.random();
            let landX = this.random() * width;
            let landY = this.random() * height;
            if (this.cellAt) {
                // Pick a spot under the rain: the lighter the rain, the more it
                // keeps to the thick cells (heavy rain falls everywhere).
                const everywhere = this.intensity * this.intensity;
                for (let tries = 0; tries < 6; tries++) {
                    const cell = this.cellAt(landX, landY);
                    if (this.random() < everywhere + (1 - everywhere) * (0.08 + 0.92 * cell)) break;
                    landX = this.random() * width;
                    landY = this.random() * height;
                }
            }
            const gust = gustAt ? gustAt(landX, landY) : 0;
            // (From the pools, each kind keeping one shape; the random numbers
            // drawn in the same order as ever.)
            let d;
            if (flake) {
                d = this.flakePool.pop() || {landX: 0, landY: 0, depth: 0, flake: true, speed: 0, slant: 0, flight: 0, phase: 0, size: 1, age: 0};
                d.landX = landX; d.landY = landY; d.depth = depth;
                d.speed = this.FLAKE_SPEED * (0.5 + 0.5 * depth);
                d.slant = this.FLAKE_SLANT * this.windX * (1 + gust);
                d.flight = this.FLAKE_FLIGHT_MIN + this.random() * (this.FLAKE_FLIGHT_MAX - this.FLAKE_FLIGHT_MIN);
                d.phase = this.random() * Math.PI * 2;
                d.size = depth < 0.55 ? 1 : (depth > 0.9 && this.random() < 0.4 ? 3 : 2);  // far flakes are specks
            } else {
                d = this.dropPool.pop() || {landX: 0, landY: 0, depth: 0, speed: 0, slant: 0, flight: 0, age: 0};
                d.landX = landX; d.landY = landY; d.depth = depth;
                d.speed = this.SPEED * (0.55 + 0.45 * depth);
                d.slant = (this.SLANT + this.GUST_SLANT * gust) * this.windX;
                d.flight = this.FLIGHT_MIN + this.random() * (this.FLIGHT_MAX - this.FLIGHT_MIN);
            }
            d.age = 0;
            this.drops.push(d);
            return d;
        },

        /** How visible a flake is (fades in, and out as it settles), 0-1. */
        flakeAlpha(d) {
            const age = Math.max(0, d.age);
            return Math.min(1, age / 0.3, (d.flight - age) / 0.4);
        },

        /** Where a drop is now: its head (x, y) and the streak's offset back along its path. */
        position(d) {
            return this.positionInto(d, {x: 0, y: 0, tailX: 0, tailY: 0});
        },

        /** position(d), written into `out` (the renderer's one object, so drawing makes none). */
        positionInto(d, out) {
            const fallLeft = (d.flight - Math.max(0, d.age)) * d.speed;
            if (d.flake) {
                const sway = Math.sin(Math.max(0, d.age) * 2.2 + d.phase) * this.FLAKE_SWAY * d.depth;
                out.x = d.landX - fallLeft * d.slant + sway;
                out.y = d.landY - fallLeft;
                out.tailX = 0;
                out.tailY = 0;
                return out;
            }
            const length = 6 + 10 * d.depth;
            out.x = d.landX - fallLeft * d.slant;
            out.y = d.landY - fallLeft;
            out.tailX = -length * d.slant;
            out.tailY = -length;
            return out;
        }
    };

    /**
     * Lightning in thunderstorms (Game.Weather.sky().storm). Most strikes are
     * distant: the whole sky flickers. Some are close: a forked bolt hits the
     * ground on screen with a brighter flash and a jolt. Each strike flickers a
     * few times (return strokes) over a fraction of a second. Pure simulation in
     * real seconds; the renderer draws flash() and `bolt`.
     */
    Game.Lightning = {
        RATE: 0.12,           // strikes per second at full storm
        CLOSE_SHARE: 0.35,    // share of strikes that land on screen
        MIN_GAP: 2.5,         // seconds between strikes at least

        strike: null,
        lastSeconds: null,
        lastStrike: -Infinity,
        random: Math.random,

        reset() {
            this.strike = null;
            this.lastSeconds = null;
            this.lastStrike = -Infinity;
        },

        /**
         * Advance to `seconds` with storminess 0-1. Returns a new strike, if
         * one began. A close one lands on screen: whoever drives this gives
         * it its square (strike.tile, see Game.Thunderbolts), and the view
         * draws its bolt there (strike.bolt, from makeBolt).
         */
        update(seconds, storm) {
            if (this.lastSeconds === null) { this.lastSeconds = seconds; return null; }
            const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
            this.lastSeconds = seconds;
            if (this.strike && seconds - this.strike.start > this.strike.length) this.strike = null;
            if (storm <= 0 || dt <= 0 || this.strike || seconds - this.lastStrike < this.MIN_GAP) return null;
            if (this.random() >= this.RATE * storm * dt) return null;
            return this.begin(seconds, this.random() < this.CLOSE_SHARE);
        },

        begin(seconds, close) {
            // Return strokes: 1-4 flickers, each a quick rise and fall.
            const strokes = [];
            let t = 0;
            const n = 1 + Math.floor(this.random() * 4);
            for (let i = 0; i < n; i++) {
                strokes.push({at: t, length: 0.06 + this.random() * 0.08, power: i === 0 ? 1 : 0.5 + 0.5 * this.random()});
                t += 0.07 + this.random() * 0.12;
            }
            const last = strokes[strokes.length - 1];
            this.strike = {
                start: seconds,
                close,
                power: close ? 1 : 0.35 + 0.35 * this.random(),
                strokes,
                length: last.at + last.length + 0.25,  // plus a short afterglow
                tile: null,   // where a close one lands: {x, y}
                bolt: null    // its bolt, drawn down to that square
            };
            this.lastStrike = seconds;
            return this.strike;
        },

        /** A forked bolt from above the screen down to (x, y) on the ground, in pixels. */
        makeBolt(x, y) {
            const main = this.zigzag(x + (this.random() - 0.5) * 120, -20, x, y, 7);
            const branches = [];
            const count = 1 + Math.floor(this.random() * 3);
            for (let i = 0; i < count; i++) {
                const from = main[1 + Math.floor(this.random() * (main.length - 3))];
                const len = 30 + this.random() * 70;
                const dir = this.random() < 0.5 ? -1 : 1;
                branches.push(this.zigzag(from.x, from.y, from.x + dir * len * 0.7, from.y + len, 4));
            }
            return {x, y, main, branches};
        },

        // Jagged line by midpoint displacement: `levels` halvings.
        zigzag(x0, y0, x1, y1, levels) {
            let pts = [{x: x0, y: y0}, {x: x1, y: y1}];
            let spread = Math.hypot(x1 - x0, y1 - y0) * 0.25;
            for (let l = 0; l < levels; l++) {
                const next = [pts[0]];
                for (let i = 1; i < pts.length; i++) {
                    const a = pts[i - 1], b = pts[i];
                    next.push({x: (a.x + b.x) / 2 + (this.random() - 0.5) * spread, y: (a.y + b.y) / 2 + (this.random() - 0.5) * spread * 0.3}, b);
                }
                pts = next;
                spread *= 0.55;
            }
            return pts;
        },

        /** Sky brightness from the strike, 0-1, at `seconds`. */
        flash(seconds) {
            const s = this.strike;
            if (!s) return 0;
            const t = seconds - s.start;
            let v = 0;
            for (const k of s.strokes) {
                const u = (t - k.at) / k.length;
                if (u < 0) continue;
                // Instant rise, quick fall, then a faint lingering glow.
                const f = u <= 1 ? 1 - u * u * 0.85 : 0.15 * Math.exp(-(u - 1) * 3);
                v = Math.max(v, f * k.power);
            }
            return clamp(v * s.power, 0, 1);
        },

        /** How bright the bolt itself is, 0-1 (it shows only during the strokes). */
        boltBrightness(seconds) {
            const s = this.strike;
            if (!s || !s.bolt) return 0;
            const t = seconds - s.start;
            let v = 0;
            for (const k of s.strokes) {
                const u = (t - k.at) / k.length;
                if (u >= 0 && u <= 1.4) v = Math.max(v, (1 - u / 1.4) * k.power);
            }
            return v;
        }
    };
})();
