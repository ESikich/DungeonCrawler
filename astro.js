/**
 * Real sky for the game's calendar: sun and moon positions and the moon's
 * phase for a place on Earth, from the standard low-precision formulas
 * (as in SunCalc; good to about a minute for sunrise/sunset). Angles are in
 * degrees; azimuth is a compass bearing (0 north, 90 east).
 *
 * The game clock runs on local wall time at LOCATION, starting START_DATE.
 */
Game.Astro = (function() {
    const LOCATION = {name: 'Minneapolis', lat: 44.9778, lng: -93.2650};
    const START_DATE = {year: 2019, month: 9, day: 6};   // Friday, September 6, 2019
    const UTC_OFFSET = -6;                               // US Central standard time; daylight time adds an hour

    const rad = Math.PI / 180;
    const DAY_MS = 86400000;
    const J1970 = 2440588;
    const J2000 = 2451545;
    const OBLIQUITY = rad * 23.4397;

    function toDays(ms) { return ms / DAY_MS - 0.5 + J1970 - J2000; }
    function rightAscension(l, b) { return Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l)); }
    function declination(l, b) { return Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l)); }
    function siderealTime(d, lw) { return rad * (280.16 + 360.9856235 * d) - lw; }

    // Altitude and compass azimuth (degrees) of an object at hour angle H.
    function horizon(H, phi, dec) {
        const altitude = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
        const fromSouth = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
        return {altitude: altitude / rad, azimuth: ((fromSouth / rad + 180) % 360 + 360) % 360};
    }

    function sunCoords(d) {
        const M = rad * (357.5291 + 0.98560028 * d);
        const C = rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
        const L = M + C + rad * 102.9372 + Math.PI;
        return {dec: declination(L, 0), ra: rightAscension(L, 0)};
    }

    function moonCoords(d) {
        const L = rad * (218.316 + 13.176396 * d);
        const M = rad * (134.963 + 13.064993 * d);
        const F = rad * (93.272 + 13.229350 * d);
        const l = L + rad * 6.289 * Math.sin(M);
        const b = rad * 5.128 * Math.sin(F);
        return {ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(M)};
    }

    function position(coords, ms) {
        const lw = rad * -LOCATION.lng;
        const phi = rad * LOCATION.lat;
        const H = siderealTime(toDays(ms), lw) - coords.ra;
        return horizon(H, phi, coords.dec);
    }

    return {
        LOCATION,
        START_DATE,

        /** Sun altitude/azimuth (degrees) at a UTC timestamp (ms). */
        sun(ms) {
            return position(sunCoords(toDays(ms)), ms);
        },

        /** Moon altitude/azimuth (degrees) at a UTC timestamp (ms). */
        moon(ms) {
            return position(moonCoords(toDays(ms)), ms);
        },

        /**
         * The moon's phase at a UTC timestamp: fraction lit (0-1) and phase
         * (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter).
         */
        moonIllumination(ms) {
            const d = toDays(ms);
            const s = sunCoords(d);
            const m = moonCoords(d);
            const sunDist = 149598000;
            const elongation = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
            const inc = Math.atan2(sunDist * Math.sin(elongation), m.dist - sunDist * Math.cos(elongation));
            const angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra),
                Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
            return {
                fraction: (1 + Math.cos(inc)) / 2,
                phase: 0.5 + 0.5 * inc * (angle < 0 ? -1 : 1) / Math.PI
            };
        },

        /** Calendar date of game day `day` (0 = START_DATE): {year, month (1-12), day, weekday (0 Sun)}. */
        date(day) {
            const d = new Date(Date.UTC(START_DATE.year, START_DATE.month - 1, START_DATE.day + day));
            return {year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay()};
        },

        /**
         * US daylight saving time: from 02:00 on the second Sunday in March
         * to 02:00 on the first Sunday in November (local wall time).
         */
        isDaylightTime(date, minutes) {
            const nthSunday = (month, n) => {
                const firstWeekday = new Date(Date.UTC(date.year, month - 1, 1)).getUTCDay();
                return 1 + (7 - firstWeekday) % 7 + (n - 1) * 7;
            };
            const start = nthSunday(3, 2), end = nthSunday(11, 1);
            const key = date.month * 100 + date.day;
            if (key > 300 + start && key < 1100 + end) return true;
            if (key === 300 + start) return minutes >= 120;
            if (key === 1100 + end) return minutes < 120;
            return false;
        },

        /** UTC timestamp (ms) of local wall time `minutes` on game day `day`. */
        toUTC(day, minutes) {
            const date = this.date(day);
            const offset = UTC_OFFSET + (this.isDaylightTime(date, minutes) ? 1 : 0);
            return Date.UTC(date.year, date.month - 1, date.day) + (minutes - offset * 60) * 60000;
        }
    };
})();
