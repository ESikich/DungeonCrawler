(function() {
    const {clamp} = Game.Util;

    /**
     * Climate and weather simulation for the game's home, Minneapolis–St. Paul.
     *
     * Game.Climate holds the 1991–2020 normals (what an average day looks like
     * through the year). Game.WeatherSim makes the actual weather: a parade of
     * weather systems, one every few days, the way mid-latitude weather works.
     * Each cycle runs from one cold front to the next:
     *
     *   cold front passes -> cold, dry, clear, gusty NW wind, pressure rising
     *   high pressure overhead -> calm, clear, cold nights, wind turning E
     *   high moves off -> wind backs SE/S, high cloud, pressure falling
     *   warm front -> overcast, steady rain or snow if the system is moist
     *   warm sector -> mild and humid, SW wind, pop-up storms on summer afternoons
     *   next cold front -> squall line of showers (thunder when warm and humid)
     *
     * Temperature, dew point, pressure, wind, cloud and precipitation all come
     * from the same place in that cycle, so they agree with each other. On top
     * sit the seasons (from the normals), slow warm and cold spells lasting a week
     * or two, and the daily cycle: coldest near sunrise, warmest mid-afternoon,
     * with a smaller swing under cloud.
     *
     * Everything is a pure function of time and the world seed: the weather at
     * any moment can be asked for directly, past or future, and is always the
     * same. A calibration run (scripts/calibrate-weather.js) tuned the CAL
     * tables so that decades of simulated weather match the normals: monthly
     * highs and lows, dew points, wind, cloudiness, wet days and precipitation.
     *
     * Time is "absolute minutes": game days since the start x 1440 + minutes
     * (local wall time). Temperatures are in °F, precipitation in mm/hour.
     */
    Game.Climate = {
        NAME: 'Minneapolis–St. Paul',
        // 1991–2020 normals by month, Jan..Dec.
        HIGH: [24, 29, 41, 58, 69, 79, 83, 80, 72, 58, 41, 27],        // mean daily high, °F
        LOW: [8, 13, 24, 37, 49, 59, 64, 62, 52, 40, 26, 12],           // mean daily low, °F
        PRECIP_IN: [0.90, 0.77, 1.89, 2.66, 3.36, 4.25, 4.04, 4.30, 3.08, 2.43, 1.77, 1.16], // inches (liquid)
        WET_DAYS: [8, 7, 11, 9, 11, 13, 10, 10, 9, 8, 8, 8],            // days with measurable precipitation
        SNOW_IN: [12, 8, 10, 3, 0, 0, 0, 0, 0, 1, 9, 12],               // snowfall, inches
        DEW: [7, 13, 22, 31, 42, 54, 61, 60, 51, 38, 26, 14],           // mean dew point, °F
        WIND_MPH: [10.9, 10.9, 11.1, 10.9, 9.7, 8.5, 7.7, 7.6, 8.8, 9.6, 9.9, 10.1],
        CLOUDY_SHARE: [0.58, 0.57, 0.56, 0.53, 0.50, 0.43, 0.34, 0.31, 0.36, 0.45, 0.58, 0.59], // share of time mostly cloudy or overcast
        // Middle of each month, as a day of the year (0 = Jan 1).
        MID: [15, 45, 74, 104.5, 135, 165.5, 196, 227, 257.5, 288, 318.5, 349],
    
        _doyCache: new Map(),
    
        /** Day of the year (0 = Jan 1) of game day `day`. */
        dayOfYear(day) {
            let doy = this._doyCache.get(day);
            if (doy === undefined) {
                const d = Game.Astro.date(day);
                doy = (Date.UTC(d.year, d.month - 1, d.day) - Date.UTC(d.year, 0, 1)) / 86400000;
                if (this._doyCache.size > 5000) this._doyCache.clear();
                this._doyCache.set(day, doy);
            }
            return doy;
        },
    
        /** A monthly table's value on day of year `doy`, smoothly through the year. */
        at(table, doy) {
            const year = 365.25;
            const mid = this.MID;
            let i = 11;
            for (let m = 0; m < 12; m++) if (doy >= mid[m]) i = m;
            const a = mid[i];
            const b = i === 11 ? mid[0] + year : mid[i + 1];
            let x = doy;
            if (x < a) x += year;
            const f = (x - a) / (b - a);
            // Catmull-Rom through the neighbouring months, for a smooth year.
            const p0 = table[(i + 11) % 12], p1 = table[i], p2 = table[(i + 1) % 12], p3 = table[(i + 2) % 12];
            return 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
        },
    
        /** Calendar month (0-11) of game day `day`. */
        month(day) {
            return Game.Astro.date(day).month - 1;
        }
    };
    
    Game.WeatherSim = {
        CYCLE_DAYS: 4,          // average time from one cold front to the next
        CYCLE_JITTER: 0.7,      // cycles run from (1 - j/2) to (1 + j/2) of that
        FRONT: 0.05,            // share of a cycle the cold front takes to pass
        SPELL_DAYS: 10,         // warm and cold spells last about this long
    
        // Calibration (scripts/calibrate-weather.js), by month Jan..Dec.
        CAL: {
            TEMP: [0.21, 0.07, 0.13, 0.78, 0.3, 0.53, 1.06, 0.86, 0.71, 1.31, 0.95, -0.52],
            RANGE: [0.92, 0.93, 0.94, 1.08, 1.01, 1.03, 1, 0.96, 1.02, 1.01, 0.95, 0.92],
            DEW: [-1.37, -0.17, -0.99, -1.46, -1.9, -1.96, -0.78, -0.48, -0.2, -0.17, 0.2, 0.1],
            WIND: [0.92, 0.91, 0.93, 0.91, 0.91, 0.92, 0.91, 0.87, 0.92, 0.91, 0.92, 0.91],
            CLOUD: [0.21, 0.2, 0.2, 0.17, 0.13, 0.08, -0.04, -0.08, 0.01, 0.08, 0.23, 0.23],
            WET: [0.45, 0.3, 0.58, 0.51, 0.5, 0.71, 0.34, 0.38, 0.47, 0.36, 0.37, 0.36],
            RATE: [0.41, 0.47, 0.57, 1.32, 1.25, 1.36, 1.34, 1.56, 1.37, 1.23, 0.96, 0.67]
        },
    
        _cache: new Map(),
    
        seed() {
            return (Game.world && Game.world.overworldSeed) | 0;
        },
    
        hash(i, salt) {
            let h = Math.imul(i | 0, 374761393) ^ Math.imul(salt | 0, 668265263) ^ Math.imul(this.seed() + 7, 2246822519);
            h = Math.imul(h ^ (h >>> 13), 1274126177);
            h ^= h >>> 16;
            return (h >>> 0) / 4294967296;
        },
    
        /** Smooth 1D value noise, 0-1. */
        noise(x, salt) {
            const i = Math.floor(x);
            const f = x - i;
            const s = f * f * (3 - 2 * f);
            const a = this.hash(i, salt);
            return a + (this.hash(i + 1, salt) - a) * s;
        },
    
        // --- The parade of weather systems ---
    
        /** When cycle `k` begins (absolute minutes): its cold front passes. */
        cycleStart(k) {
            const period = this.CYCLE_DAYS * 1440;
            return (k + this.CYCLE_JITTER * (this.hash(k, 1) - 0.5)) * period;
        },
    
        /** The cycle at time t: index, phase 0-1 (0 = just after the cold front) and length in minutes. */
        cycle(t) {
            const period = this.CYCLE_DAYS * 1440;
            let k = Math.floor(t / period);
            while (this.cycleStart(k) > t) k--;
            while (this.cycleStart(k + 1) <= t) k++;
            const start = this.cycleStart(k), end = this.cycleStart(k + 1);
            return {k, phase: (t - start) / (end - start), length: end - start};
        },
    
        /** What kind of system cycle k is (fixed per cycle). */
        system(k) {
            return {
                strength: 0.45 + 0.55 * this.hash(k, 2),   // how big the temperature swings are
                moisture: this.hash(k, 3),                 // how much Gulf moisture it pulls north
                warmRoll: this.hash(k, 4),                 // does the warm front bring precipitation?
                coldRoll: this.hash(k, 5),                 // does the cold front?
                warmAmount: 0.5 + this.hash(k, 6),
                coldAmount: 0.5 + this.hash(k, 7),
                stormRoll: this.hash(k, 8)                 // summer afternoon storms in the warm sector
            };
        },
    
        // Temperature through a cycle, -1 (coldest, after the front) to 1 (warm sector), averaging 0.
        tempShape(phase) {
            const f = 1 - this.FRONT;
            if (phase < f) return -Math.cos(Math.PI * phase / f);
            return Math.cos(Math.PI * (phase - f) / this.FRONT);
        },
    
        // Pressure through a cycle: lowest at the front, highest as the high passes.
        pressureShape(phase) {
            if (phase < 0.25) return -Math.cos(Math.PI * phase / 0.25);
            return Math.cos(Math.PI * (phase - 0.25) / 0.75);
        },
    
        // Piecewise-linear lookup in [[x, y], ...].
        curve(points, x) {
            if (x <= points[0][0]) return points[0][1];
            for (let i = 1; i < points.length; i++) {
                if (x <= points[i][0]) {
                    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
                    return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
                }
            }
            return points[points.length - 1][1];
        },
    
        // Wind direction (degrees it blows FROM), veering clockwise through each cycle.
        WIND_DIR: [[0, 315], [0.18, 330], [0.3, 380], [0.38, 470], [0.5, 510], [0.7, 525], [0.8, 565], [0.94, 585], [1, 675]],
        // Wind speed through a cycle, relative to the month's average.
        WIND_SPEED: [[0, 1.6], [0.08, 1.4], [0.2, 0.9], [0.3, 0.55], [0.4, 0.8], [0.6, 1.15], [0.8, 1.0], [0.94, 1.2], [0.97, 1.6], [1, 1.6]],
        // Cloud cover through a cycle for a dry system and for a moist one.
        CLOUD_DRY: [[0, 0.7], [0.04, 0.35], [0.1, 0.12], [0.3, 0.08], [0.42, 0.2], [0.55, 0.45], [0.68, 0.55], [0.78, 0.4], [0.88, 0.35], [0.95, 0.6], [1, 0.7]],
        CLOUD_WET: [[0, 0.95], [0.04, 0.6], [0.1, 0.25], [0.3, 0.12], [0.42, 0.35], [0.55, 0.8], [0.6, 1], [0.76, 1], [0.82, 0.6], [0.92, 0.6], [0.95, 1], [1, 0.95]],
    
        /** Hour of the day (local) of sunrise and of the day's warmest moment, by day of year. */
        diurnalHours(doy) {
            const summer = Math.cos(2 * Math.PI * (doy - 172) / 365.25);   // 1 at the June solstice
            return {rise: 6.63 - 1.2 * summer, peak: 15.2 + 0.5 * summer};
        },
    
        /** Daily temperature cycle at local hour h: -0.5 at sunrise up to +0.5 mid-afternoon. */
        diurnal(h, doy) {
            const {rise, peak} = this.diurnalHours(doy);
            if (h >= rise && h <= peak) return -0.5 + Math.sin(0.5 * Math.PI * (h - rise) / (peak - rise));
            // After the peak: quick cooling in the evening, slowing towards dawn.
            const since = h > peak ? h - peak : h + 24 - peak;
            const f = since / (24 + rise - peak);
            return -0.5 + Math.pow(1 - f, 1.6);
        },
    
        /** Relative humidity (%) from temperature and dew point (°F), Magnus formula. */
        humidity(tempF, dewF) {
            const c = (tempF - 32) / 1.8, d = (dewF - 32) / 1.8;
            return clamp(100 * Math.exp(17.625 * d / (243.04 + d)) / Math.exp(17.625 * c / (243.04 + c)), 0, 100);
        },
    
        /**
         * The weather at absolute minute t:
         *   temp, dew (°F), humidity (%), pressure (hPa), wind (mph), gust (mph),
         *   windDir (degrees it blows from), cover (0-1), precip (mm/hour),
         *   snowShare (0 rain - 1 snow), thunder (0-1), fog (0-1).
         */
        at(t) {
            t = Math.round(t);
            const key = t + '|' + this.seed();
            const cached = this._cache.get(key);
            if (cached) return cached;
            const w = this.compute(t);
            if (this._cache.size >= 4000) this._cache.delete(this._cache.keys().next().value);
            this._cache.set(key, w);
            return w;
        },

        // Fill the normal minute cache in wake-up order. A skipped sleep frame
        // just leaves more weather to be calculated on demand.
        prepareAfterSleep(sleep) {
            const end = sleep.to + Game.Clock.MINUTES_PER_DAY;
            let minute = sleep.nextWeatherMinute ?? sleep.to;
            if (minute >= end) return;
            const stop = Math.min(end, minute + 8);
            const deadline = Date.now() + 1;
            do {
                this.at(minute++);
            } while (minute < stop && Date.now() < deadline);
            sleep.nextWeatherMinute = minute;
        },
    
        compute(t) {
            const C = Game.Climate, CAL = this.CAL;
            const day = Math.floor(t / 1440);
            const hour = (t - day * 1440) / 60;
            const doy = C.dayOfYear(day) + hour / 24;
            const winter = Math.cos(2 * Math.PI * (doy - 15) / 365.25);    // 1 mid-January, -1 mid-July
            const summer = clamp(-winter, 0, 1);
    
            const {k, phase} = this.cycle(t);
            const sys = this.system(k);
    
            // Slow warm/cold and wet/dry spells, and quick hour-to-hour wobble.
            const spell = (this.noise(t / (this.SPELL_DAYS * 1440), 11) - 0.5) * 2;
            const wobble = (this.noise(t / 180, 12) - 0.5) * 2;
    
            // --- Cloud ---
            const moist = sys.moisture;
            const dryCloud = this.curve(this.CLOUD_DRY, phase), wetCloud = this.curve(this.CLOUD_WET, phase);
            let cover = dryCloud + (wetCloud - dryCloud) * moist;
            cover += C.at(CAL.CLOUD, doy) + 0.15 * wobble;
    
            // --- Precipitation ---
            const wetChance = C.at(CAL.WET, doy);
            const rateScale = C.at(CAL.RATE, doy);
            // Showers come and go within a rain band.
            const bursts = (minutes, salt) => clamp(this.noise(t / minutes, salt) * 1.7 - 0.35, 0, 1.3);
            let precip = 0, convective = 0;
            // Warm front: a broad band of steady rain or snow.
            if (sys.warmRoll < wetChance && phase > 0.56 && phase < 0.78) {
                const bump = Math.sin(Math.PI * (phase - 0.56) / 0.22);
                precip += 1.6 * rateScale * sys.warmAmount * (0.4 + moist) * bump * bursts(70, 13);
            }
            // Cold front: a short line of heavier showers.
            if (sys.coldRoll < wetChance * 0.9 && phase > 0.93) {
                const bump = Math.sin(Math.PI * (phase - 0.93) / 0.07);
                const r = 3.2 * rateScale * sys.coldAmount * (0.4 + moist) * bump * bursts(35, 14);
                precip += r;
                convective = Math.max(convective, r);
            }
    
            // --- Temperature (before the daily cycle) and dew point ---
            const amp = 8 + 3 * winter;                                 // winter swings are bigger
            const swing = this.tempShape(phase);
            const anomaly = amp * sys.strength * swing + (4 + 2 * winter) * spell + 1.2 * wobble;
            const high = C.at(C.HIGH, doy), low = C.at(C.LOW, doy);
            const meanToday = (high + low) / 2 + C.at(CAL.TEMP, doy) + anomaly;
    
            // Dew point: dry air behind the front, moist air in the warm sector.
            const moistureSwing = swing > 0 ? swing * (0.4 + 0.9 * moist) : swing;
            let dew = C.at(C.DEW, doy) + C.at(CAL.DEW, doy) + amp * 1.1 * sys.strength * moistureSwing +
                (3 + 1.5 * winter) * spell;
    
            // Summer afternoon storms in humid warm sectors.
            if (summer > 0.2 && phase > 0.68 && phase < 0.93 && hour > 12 && hour < 22 && dew > 56) {
                const chance = clamp((dew - 56) / 12, 0, 1) * 0.6;
                if (sys.stormRoll < chance) {
                    const window = Math.sin(Math.PI * (hour - 12) / 10);
                    const r = 5 * rateScale * window * bursts(25, 15) * bursts(90, 16);
                    precip += r;
                    convective = Math.max(convective, r);
                    cover += 0.5 * window;
                }
            }
            // Fair-weather cumulus on warm, humid afternoons.
            if (hour > 11 && hour < 19) cover += 0.2 * summer * clamp((dew - 50) / 15, 0, 1) * Math.sin(Math.PI * (hour - 11) / 8);
            if (precip > 0.05) cover = Math.max(cover, 0.85 + 0.15 * clamp(precip / 2, 0, 1));
            cover = clamp(cover, 0, 1);
    
            // --- Daily cycle: a smaller swing under cloud, and on windy nights ---
            const rangeNormal = (high - low) * C.at(CAL.RANGE, doy);
            const range = rangeNormal * (1.25 - 0.6 * cover);
            let temp = meanToday + range * this.diurnal(hour, doy);
            if (precip > 0.05) temp -= Math.min(4, precip) * 0.6;      // rain-cooled air
    
            // The air can't hold more water than it is warm: dew point stays at or below
            // the temperature, right at it in rain, snow and fog.
            const minSpread = precip > 0.05 ? 0.5 : 1;
            if (dew > temp - minSpread) dew = temp - minSpread;
            if (precip > 0.05) dew = Math.max(dew, temp - 2.5);        // falling rain moistens the air
    
            // --- Wind ---
            const windDir = ((this.curve(this.WIND_DIR, phase) % 360) + 360) % 360;
            const sunUp = (hour > 8 && hour < 19) ? Math.sin(Math.PI * (hour - 8) / 11) : 0;
            let wind = C.at(C.WIND_MPH, doy) * C.at(CAL.WIND, doy) *
                this.curve(this.WIND_SPEED, phase) * (0.7 + 0.6 * sys.strength) * (0.78 + 0.45 * sunUp) * (1 + 0.15 * wobble);
            if (convective > 0) wind += convective * 2;
            wind = Math.max(0, wind);
            const gust = wind * (1.3 + 0.3 * this.noise(t / 20, 17)) + convective * 3;
    
            // --- Pressure ---
            const pressure = 1016 + 2 * winter + 9 * sys.strength * this.pressureShape(phase) - 2 * spell;
    
            // --- Rain or snow: by the wet-bulb temperature ---
            const wetBulb = temp - (temp - dew) / 3;
            const snowShare = clamp((35 - wetBulb) / 4, 0, 1);
    
            // --- Thunder: heavy showers in warm, humid air ---
            const thunder = convective > 0.5 && temp > 50
                ? clamp((dew - 48) / 14, 0, 1) * clamp(convective / 5, 0, 1) * (1 - snowShare)
                : 0;
    
            // --- Fog: saturated air, light wind, no sun to burn it off ---
            const spread = temp - dew;
            const fog = precip > 0.5 ? 0 : clamp((2.2 - spread) / 1.7, 0, 1) * clamp((9 - wind) / 6, 0, 1) * (1 - 0.7 * sunUp);
    
            return {
                temp, dew, humidity: this.humidity(temp, dew), pressure, wind, gust, windDir,
                cover, precip, snowShare, thunder, fog, phase, cycle: k
            };
        },
    
        /** Compass name of a wind direction (degrees it blows from). */
        compass(deg) {
            const names = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
            return names[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
        }
    };
})();
