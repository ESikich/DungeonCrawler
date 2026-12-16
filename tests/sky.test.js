// Time and weather: the clock, sun and moon, wind, clouds, rain and snow, the seasons' leaves, and fireflies.
const {run, assert} = require('./harness');

function testMoonPhases() {
    const result = run(`
        (function() {
            const C = Game.Clock;
            const savedTime = Game.state.timeMinutes, savedDay = Game.state.day;
            const at = (day, minutes) => { Game.state.day = day; Game.state.timeMinutes = minutes; };
            const moonAt = (day, minutes) => { at(day, minutes); return C.moon(minutes).strength; };
            // Real 2019 dates: day 0 = Sep 6 (first quarter), waxing gibbous Sep 9,
            // full moon Sep 13, last quarter Sep 21, new moon Sep 28.
            const name = (day) => { at(day, 22 * 60); return C.moonPhaseName(); };
            const r = {
                names: [0, 3, 7, 15, 22].map(name).join(','),
                startFraction: (at(0, 22 * 60), C.moonIllumination()),
                advances: (at(0, 22 * 60), C.moonPhase()) < (at(1, 22 * 60), C.moonPhase()),
                fullNight: moonAt(8, 60),
                newMax: Math.max(moonAt(21, 23 * 60), moonAt(22, 60), moonAt(22, 3 * 60)),
                firstQEvening: moonAt(0, 21 * 60 + 30), firstQLate: moonAt(1, 3 * 60),
                lastQEvening: moonAt(15, 21 * 60 + 30), lastQLate: moonAt(16, 4 * 60),
                fullAmbient: (at(8, 60), C.brightness(C.ambient(60))),
                newAmbient: (at(22, 60), C.brightness(C.ambient(60))),
                noonAmbientSame: (at(8, 13 * 60), JSON.stringify(C.ambient(13 * 60)) === JSON.stringify(C.light(13 * 60))),
                noonSource: (at(8, 13 * 60), C.shadowLight(13 * 60).source),
                fullShadow: (at(8, 60), C.shadowLight(60)),
                newShadow: (at(22, 60), C.shadowLight(60).strength)
            };
            Game.state.timeMinutes = savedTime; Game.state.day = savedDay;
            return r;
        })();
    `);

    assert(result.names === 'First quarter,Waxing gibbous,Full moon,Last quarter,New moon',
        `moon phases should follow the real 2019 calendar (got ${result.names})`);
    assert(result.startFraction > 0.5 && result.startFraction < 0.7, `the moon was about 60% lit on the night of Sep 6, 2019 (got ${result.startFraction})`);
    assert(result.advances, 'the phase should advance from night to night');
    assert(result.fullNight > 0.8, 'a full moon should light the night strongly');
    assert(result.newMax === 0, 'a new moon should give no light');
    assert(result.firstQEvening > 0.2 && result.firstQLate === 0, 'a first-quarter moon should light the evening, then set');
    assert(result.lastQEvening === 0 && result.lastQLate > 0.2, 'a last-quarter moon should rise in the small hours');
    assert(result.fullAmbient > result.newAmbient + 0.05, 'full-moon nights should be brighter than moonless ones');
    assert(result.noonAmbientSame, 'the moon should not change daylight');
    assert(result.noonSource === 'sun', 'the sun should cast shadows by day');
    assert(result.fullShadow.source === 'moon' && result.fullShadow.strength > 0.6,
        'a full moon should cast clear shadows at night');
    assert(result.newShadow === 0, 'there should be no shadows on a new-moon night');
}

function testDayNightClock() {
    const result = run(`
        (function() {
            const C = Game.Clock;
            const savedTime = Game.state.timeMinutes, savedDay = Game.state.day;
            const at = (day, minutes) => { Game.state.day = day; Game.state.timeMinutes = minutes; };
            at(0, 8 * 60);
            const startText = C.text(), startDate = C.dateText(), startPhase = C.phase();
            const turnBefore = Game.state.turnCount;
            Game.Turn.process();
            const afterTurn = Game.state.timeMinutes;
            const turnAdvanced = Game.state.turnCount === turnBefore + 1;

            const solar = C.solarDay();
            const sunsetMinute = Math.round(solar.sunset);
            const beforeSunset = (at(0, sunsetMinute - 5), C.phase());
            const afterSunset = (at(0, sunsetMinute + 5), C.phase());

            at(0, 24 * 60 - C.MINUTES_PER_TURN);
            C.advance();
            const wrapped = C.text(), nextDate = C.dateText(), nextDay = C.day();

            // Real time: a minute per second in daylight, carrying fractions; none at night.
            at(0, 10 * 60);
            C._realtimeCarry = 0;
            C.tick(0.6); const tickPartial = Game.state.timeMinutes;
            C.tick(0.6); const tickWhole = Game.state.timeMinutes;
            C.tick(3); const tickMore = Game.state.timeMinutes;
            at(0, 23 * 60);
            C.tick(10); const tickNight = Game.state.timeMinutes;
            C._realtimeCarry = 0;
            C.tick(30, true); const tickBelowHalf = Game.state.timeMinutes;
            C.tick(30, true); const tickNightBelow = Game.state.timeMinutes;
            const realtime = {tickPartial, tickWhole, tickMore, tickNight, tickBelowHalf, tickNightBelow};

            // A turn takes 5 minutes outdoors, 1 underground.
            const savedArea = Game.state.area;
            at(0, 12 * 60);
            Game.state.area = 'dungeon'; C.advance(); const dungeonTurn = Game.state.timeMinutes - 12 * 60;
            Game.state.area = 'outdoors'; C.advance(); const outdoorTurn = Game.state.timeMinutes - 12 * 60 - dungeonTurn;

            // One chunk spans one parent tile. Only walking uses the smaller scale.
            const savedPath = Game.world.chunkPath;
            Game.world.chunkPath = [{key: 'smoke', treeX: 0, treeY: 0}];
            at(0, 12 * 60); C._stepCarry = 0;
            const width1 = Game.Areas.chunkSize(1).width;
            for (let i = 0; i < width1 - 1; i++) C.advance();
            const forestAlmost = Game.state.timeMinutes - 12 * 60;
            C.advance();
            const forestCrossed = Game.state.timeMinutes - 12 * 60;
            at(0, 12 * 60); C._realtimeCarry = 0;
            C.tick(width1 - 1); const forestTickAlmost = Game.state.timeMinutes - 12 * 60;
            C.tick(1); const forestTick = Game.state.timeMinutes - 12 * 60;
            Game.world.chunkPath = [{key: 'a'}, {key: 'b'}];
            const forest2Step = C.minutesPerTurn();
            const forest2Scale = Game.Areas.stepScale();
            const forestNight = [1, 2, 3].map(depth => {
                Game.world.chunkPath = Array.from({length: depth}, () => ({key: 'forest'}));
                at(0, 23 * 60);
                C.tick(2);
                return Game.state.timeMinutes - 23 * 60;
            });
            Game.world.chunkPath = savedPath; C._stepCarry = 0;
            Game.state.area = savedArea;

            // The real calendar: daylight saving ends Nov 3, 2019; solstices.
            const solarOn = (day) => { at(day, 12 * 60); return C.solarDay(); };
            const nov3 = solarOn(58), dec21 = solarOn(106), jun20 = solarOn(288);
            // Every season: brighter toward noon, darker after it, no jumps.
            const seasonsSmooth = [58, 106, 196, 288].every(day => {
                at(day, 12 * 60);
                const noonM = C.solarDay().noon;
                const Bs = (m) => C.brightness(C.light(m));
                const rounding = 1 / 255; // channels are whole numbers
                for (let m = 3 * 60; m + 5 <= noonM; m += 5) if (Bs(m + 5) < Bs(m) - rounding) return false;
                for (let m = noonM; m + 5 < 24 * 60; m += 5) if (Bs(m + 5) > Bs(m) + rounding) return false;
                for (let m = 0; m + 5 < 24 * 60; m += 5) {
                    const c0 = C.light(m), c1 = C.light(m + 5);
                    if (c0.some((v, j) => Math.abs(v - c1[j]) > 40)) return false;
                }
                return true;
            });
            const winterNoon = (at(106, 12 * 60), C.light(C.solarDay().noon));
            const dec21Date = (at(106, 0), C.dateText());

            at(0, 8 * 60);
            const B = (m) => C.brightness(C.light(m));
            const noon = solar.noon;
            const noonLight = C.light(noon);
            const midnightLight = C.light(0);
            const sunsetLight = C.light(sunsetMinute);
            // Brightness only falls from noon to midnight and only rises from
            // the small hours to noon - never "lighter at dusk".
            let fallsAfterNoon = true;
            for (let m = noon; m < 24 * 60 - 1; m += 5) {
                if (B(Math.min(m + 5, 24 * 60 - 1)) > B(m) + 1e-9) fallsAfterNoon = false;
            }
            let risesBeforeNoon = true;
            for (let m = 3 * 60; m + 5 <= noon; m += 5) {
                if (B(m + 5) < B(m) - 1e-9) risesBeforeNoon = false;
            }
            const lighting = {
                noonUntouched: noonLight.every(c => c >= 254),
                inRange: Array.from({length: 288}, (_, i) => C.light(i * 5)).every(c => c.every(v => v >= 0 && v <= 255)),
                fallsAfterNoon,
                risesBeforeNoon,
                nightDark: B(0) < 0.4,
                nightCool: midnightLight[2] > midnightLight[0] && midnightLight[2] > midnightLight[1],
                sunsetWarm: sunsetLight[0] > sunsetLight[1] && sunsetLight[1] > sunsetLight[2],
                morningCool: (() => { const c = C.light(10 * 60); return c[2] > c[0]; })(),
                afternoonWarm: (() => { const c = C.light(16 * 60 + 30); return c[0] > c[2]; })(),
                daytimeSubtle: [9, 10, 11, 12, 13, 14, 15, 16, 17].every(h => B(h * 60) > 0.95),
                duskDarkens: B(sunsetMinute - 60) < B(15 * 60) && B(sunsetMinute + 45) < B(sunsetMinute)
                    && B(sunsetMinute + 120) < B(sunsetMinute + 45)
            };

            const morning = C.sun(8 * 60), noonSun = C.sun(noon), evening = C.sun(17 * 60);
            const nightSun = C.sun(23 * 60), dawnSun = C.sun(Math.round(solar.sunrise) + 20);
            const shadows = {
                morningWest: morning.dirX < -0.4,
                eveningEast: evening.dirX > 0.4,
                noonShortest: noonSun.length < morning.length && noonSun.length < evening.length,
                noonNorth: noonSun.dirY < -0.95,
                nightNone: !nightSun.up && nightSun.strength === 0,
                dawnFaint: dawnSun.strength > 0 && dawnSun.strength < 0.5,
                middayFull: noonSun.strength === 1
            };

            Game.state.timeMinutes = savedTime; Game.state.day = savedDay;
            return {realtime, dungeonTurn, outdoorTurn, forestAlmost, forestCrossed, forest2Step, width1,
                forestTickAlmost, forestTick, forest2Scale, forestNight, shadows, lighting, startText, startDate, startPhase, afterTurn, turnAdvanced, solar,
                beforeSunset, afterSunset, wrapped, nextDate, nextDay, nov3, dec21, jun20, dec21Date, seasonsSmooth, winterNoon};
        })();
    `);

    const hm = (m) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`;
    assert(result.startText === '08:00' && result.startPhase === 'day', 'clock should start at 08:00 during the day');
    assert(result.startDate === 'Fri Sep 6, 2019', `the game should start on Fri Sep 6, 2019 (got ${result.startDate})`);
    assert(result.turnAdvanced && result.afterTurn === 8 * 60 + 5, 'each turn should advance the clock 5 minutes');
    const rt = result.realtime;
    assert(rt.tickPartial === 600 && rt.tickWhole === 601 && rt.tickMore === 604,
        `in daylight the clock should run a minute per real second (got ${JSON.stringify(rt)})`);
    assert(rt.tickNight === 23 * 60, 'at night the clock should not run in real time outdoors');
    assert(rt.tickBelowHalf === 23 * 60 && rt.tickNightBelow === 23 * 60 + 1,
        `underground the clock should run at true real time (a minute per minute), at night too (got ${JSON.stringify(rt)})`);
    assert(result.forestAlmost === 4 && result.forestCrossed === 5,
        `crossing a level-1 forest chunk should take one overworld step, 5 minutes (got ${result.forestAlmost}, ${result.forestCrossed})`);
    assert(Math.abs(result.forest2Step - 5 / result.width1 / 13) < 1e-9, 'a level-2 forest step should be a level-1 step split across 13');
    assert(result.forestTickAlmost === result.width1 - 1 && result.forestTick === result.width1,
        `in a level-1 forest the real-time clock should keep the overworld pace (got ${result.forestTickAlmost}, ${result.forestTick})`);
    assert(Math.abs(result.forest2Scale - 1 / result.width1 / 13) < 1e-12, 'walking distances should shrink again at forest level 2');
    assert(result.forestNight.every(minutes => minutes === 2), 'two seconds at night should advance two minutes at every forest depth');
    assert(result.dungeonTurn === 1 && result.outdoorTurn === 5, `a turn should take 1 minute underground and 5 outdoors (got ${result.dungeonTurn}, ${result.outdoorTurn})`);
    const sol = result.solar;
    assert(sol.sunrise > 6 * 60 + 35 && sol.sunrise < 6 * 60 + 50, `Minneapolis sunrise on Sep 6, 2019 is about 6:41 (got ${hm(sol.sunrise)})`);
    assert(sol.sunset > 19 * 60 + 35 && sol.sunset < 19 * 60 + 50, `Minneapolis sunset on Sep 6, 2019 is about 7:43pm (got ${hm(sol.sunset)})`);
    assert(sol.noon > 13 * 60 + 5 && sol.noon < 13 * 60 + 20, `solar noon should be about 13:12 in daylight time (got ${hm(sol.noon)})`);
    assert(result.beforeSunset === 'day' && result.afterSunset === 'night', 'night should begin at sunset');
    assert(result.wrapped === '00:00' && result.nextDay === 1 && result.nextDate === 'Sat Sep 7, 2019', 'midnight should roll over to the next date');
    assert(result.nov3.noon > 11 * 60 + 50 && result.nov3.noon < 12 * 60 + 5, `daylight saving should end on Nov 3, 2019 (noon ${hm(result.nov3.noon)})`);
    assert(result.dec21Date === 'Sat Dec 21, 2019', `the calendar should run on (got ${result.dec21Date})`);
    assert(result.dec21.sunset > 16 * 60 + 25 && result.dec21.sunset < 16 * 60 + 40, `winter solstice sunset is about 4:32pm (got ${hm(result.dec21.sunset)})`);
    assert(result.jun20.sunset > 20 * 60 + 55 && result.jun20.sunset < 21 * 60 + 10, `summer solstice sunset is about 9:03pm (got ${hm(result.jun20.sunset)})`);
    assert(result.seasonsSmooth, 'lighting should rise to noon and fall after it, without jumps, in every season');
    assert(result.winterNoon[0] > result.winterNoon[2] && result.winterNoon[0] < 255,
        'a low winter noon sun should be slightly dimmer and warmer than summer');
    for (const [name, ok] of Object.entries(result.lighting)) {
        assert(ok, `day/night lighting check failed: ${name}`);
    }
    for (const [name, ok] of Object.entries(result.shadows)) {
        assert(ok, `sun/shadow check failed: ${name}`);
    }
}

function testWindSway() {
    const result = run(`
        (function() {
            let bounded = true;
            let maxLean = 0;
            for (let t = 0; t < 30; t += 0.05) {
                for (let x = 0; x < 25; x += 3) {
                    const lean = Game.Wind.lean(x, 4, t);
                    if (!(lean >= -1 && lean <= 1)) bounded = false;
                    maxLean = Math.max(maxLean, lean);
                }
            }
            const deterministic = Game.Wind.lean(5, 6, 12.34) === Game.Wind.lean(5, 6, 12.34);
            const neighboursDiffer = Game.Wind.lean(5, 6, 3) !== Game.Wind.lean(6, 6, 3);

            // A gust front should reach a western tree before an eastern one.
            const peakTime = (x) => {
                let best = 0, bestT = 0;
                for (let t = 0; t < Game.Wind.GUST_INTERVAL; t += 0.01) {
                    const g = Game.Wind.gust(x, 0, t);
                    if (g > best) { best = g; bestT = t; }
                }
                return bestT;
            };
            const westPeak = peakTime(2);
            const eastPeak = peakTime(12);
            const travelsEast = eastPeak > westPeak &&
                Math.abs((eastPeak - westPeak) - 10 / Game.Wind.GUST_SPEED) < 0.05;

            // Within one gust, trees should react with different strengths
            // (no single block of trees moving together like jelly).
            let patchy = 0;
            for (let x = 0; x < 25; x++) {
                const responses = [];
                for (let y = 0; y < 17; y++) responses.push(Game.Wind.response(x, y, 3));
                if (Math.max(...responses) - Math.min(...responses) > 0.2) patchy++;
            }
            const gustsPatchy = patchy >= 20;

            return {bounded, maxLean, deterministic, neighboursDiffer, travelsEast, gustsPatchy};
        })();
    `);

    assert(result.bounded, 'wind lean should stay within -1..1');
    assert(result.maxLean > 0.8, 'gusts should bend trees noticeably');
    assert(result.deterministic, 'wind should be a pure function of position and time');
    assert(result.neighboursDiffer, 'neighbouring trees should sway out of step');
    assert(result.travelsEast, 'gusts should roll across the map from west to east');
    assert(result.gustsPatchy, 'trees in the same gust should react with different strengths');
}

function testCloudShadows() {
    const result = run(`
        (function() {
            const C = Game.Clouds;
            // A fixed world, so the patch of sky measured is always the same.
            const savedSeed = Game.world.overworldSeed;
            Game.world.overworldSeed = 424242;
            const th = C.threshold(0.35);
            let bounded = true, covered = 0, samples = 0, maxStep = 0;
            for (let y = 0; y < 60; y += 0.5) {
                let prev = null;
                for (let x = 0; x < 120; x += 0.5) {
                    const d = C.density(x, y, 0, th);
                    if (!(d >= 0 && d <= 1)) bounded = false;
                    if (d > 0.05) covered++;
                    samples++;
                    if (prev !== null) maxStep = Math.max(maxStep, Math.abs(d - prev));
                    prev = d;
                }
            }
            // The pattern drifts with the wind without changing shape.
            let drifts = true;
            for (let i = 0; i < 50; i++) {
                const x = i * 1.7, y = i * 0.9, t = 3 + i;
                const later = C.density(x + C.SPEED_X * 10, y + C.SPEED_Y * 10, t + 10, th);
                if (Math.abs(C.density(x, y, t, th) - later) > 1e-9) drifts = false;
            }
            // And it actually moves: a spot's shadow changes over half a minute.
            let changes = 0;
            for (let i = 0; i < 50; i++) if (Math.abs(C.density(i * 2, 5, 0, th) - C.density(i * 2, 5, 30, th)) > 0.1) changes++;
            // The weather picks the cover: a share asked for is the share that's clouded.
            const coverFor = (share) => {
                const t = C.threshold(share);
                let c = 0, m = 0;
                for (let y = 1000; y < 1600; y += 3.1) for (let x = 1000; x < 1600; x += 3.1) { m++; if (C.density(x, y, 11, t) >= C.THIN * 0.5) c++; }  // inside the outline (mid-fringe)
                return c / m;
            };
            const shares = [0, 0.2, 0.5, 0.8, 1].map(coverFor);
            Game.world.overworldSeed = savedSeed;
            return {bounded, coverage: covered / samples, maxStep, drifts, changes, shares};
        })();
    `);

    assert(result.bounded, 'cloud density should stay within 0..1');
    assert(result.coverage > 0.15 && result.coverage < 0.6,
        `clouds should cover part of the sky with clear gaps (coverage ${result.coverage.toFixed(2)})`);
    assert(result.maxStep < 0.8, 'cloud shadow edges should have a soft fringe, not a hard cut');
    assert(result.drifts, 'cloud shadows should drift with the wind, keeping their shape');
    assert(result.changes >= 10, 'cloud shadows should visibly move over time');
    const [none, fifth, half, most, all] = result.shares;
    assert(none === 0 && all === 1, `no cloud at cover 0, all cloud at cover 1 (${none}, ${all})`);
    assert(Math.abs(fifth - 0.2) < 0.1 && Math.abs(half - 0.5) < 0.1 && Math.abs(most - 0.8) < 0.1,
        `clouds should cover the share of sky asked for (${result.shares.map(s => s.toFixed(2)).join(', ')})`);
}

function testWeatherRain() {
    const result = run(`
        (function() {
            const W = Game.Weather, R = Game.Rain;
            const savedSeed = Game.world.overworldSeed;
            const savedDay = Game.state.day, savedTime = Game.state.timeMinutes, savedArea = Game.state.area;
            W.force = null;
            // Rain over 30 days on a few worlds: some, not constant, in spells.
            let raining = 0, samples = 0, spells = 0, bounded = true, overcastWhenRaining = true, deterministic = true;
            for (let seed = 1; seed <= 4; seed++) {
                Game.world.overworldSeed = seed * 104729;
                let prev = false;
                for (let t = 0; t < 30 * 1440; t += 5) {
                    const r = W.rain(t);
                    if (!(r >= 0 && r <= 1)) bounded = false;
                    if (r > 0 && W.cover(t) < 0.85) overcastWhenRaining = false;
                    if (r > 0) raining++;
                    if (r > 0 && !prev) spells++;
                    prev = r > 0;
                    samples++;
                }
                if (W.rain(12345) !== W.rain(12345)) deterministic = false;
            }
            // Clouds build before the rain: over every rain that follows a dry
            // half day, the sky an hour before is cloudier than half a day before.
            Game.world.overworldSeed = 104729;
            let onsets = 0, coverEarly = 0, coverLate = 0;
            for (let t = 720; t < 120 * 1440; t += 15) {
                if (W.rain(t) === 0 || W.rain(t - 15) > 0) continue;
                let dry = true;
                for (let k = 15; k <= 720; k += 15) if (W.rain(t - k) > 0) { dry = false; break; }
                if (!dry) continue;
                onsets++;
                coverEarly += W.cover(t - 720);
                coverLate += W.cover(t - 60);
            }
            const buildsUp = onsets >= 5 && coverLate / onsets > coverEarly / onsets + 0.15;
            // The ground stays wet for a while after rain stops.
            let staysWet = null;
            for (let t = 60; t < 30 * 1440 && staysWet === null; t += 5) {
                if (W.rain(t - 5) > 0 && W.rain(t) === 0 && W.wetness(t - 5) > 0.5) {
                    let dryAfter = true;
                    for (let k = 0; k <= 600; k += 5) if (W.rain(t + k) > 0) dryAfter = false;
                    if (!dryAfter) continue;
                    staysWet = W.wetness(t + 30) > 0.3 && W.wetness(t + 30) < W.wetness(t - 5) && W.wetness(t + 600) < 0.05;
                }
            }

            // The weather drives the clouds: clear sky, no cloud; rain, full cover with rain cells.
            Game.state.day = 26; Game.state.timeMinutes = 13 * 60;
            W.force = 0;
            const clearSky = W.sky();
            const clearBright = Game.Clock.brightness(W.ambient(13 * 60));
            const clearLabel = W.label();
            W.forceCover = 0.3;
            const partlyLabel = W.label(), partlyCover = W.sky().cover;
            W.forceCover = null;
            W.force = 1;
            const rainSky = W.sky();
            const rainBright = Game.Clock.brightness(W.ambient(13 * 60));
            const rainLabel = W.label();
            W.force = 0.2;
            const drizzleCells = W.sky().rainCells;
            // Labels follow the cover the weather gives the clouds.
            W.force = null;
            let labelsMatch = true;
            for (let t = 0; t < 5 * 1440; t += 15) {
                const c = W.cover(t), l = W.label(t);
                if (l === 'Clear' && c >= 0.1) labelsMatch = false;
                if (l === 'Overcast' && c < 0.85) labelsMatch = false;
                if (W.rain(t) > 0 && c < 0.85) labelsMatch = false;
            }
            // Full moon at 01:00: an overcast hides the moonlight.
            Game.state.timeMinutes = 60;
            W.force = 0; const clearNight = Game.Clock.brightness(W.ambient(60));
            W.force = 1; const cloudyNight = Game.Clock.brightness(W.ambient(60));

            // Rain particles: fill to the target, land as splashes / ripples, fade with the weather.
            R.reset();
            let rnd = 1;
            R.random = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
            const width = 800, height = 544;
            const water = (x, y) => x < 100;
            R.update(0, 1, width, height, () => 0, water);
            const filled = R.drops.length === R.targetCount(1);
            let t = 0, sawSplash = false, sawRipple = false, splashOnWaterIsRipple = true, slantEast = true;
            for (let i = 0; i < 60; i++) {
                t += 1 / 60;
                R.update(t, 1, width, height, () => 0.5, water);
                for (const s of R.splashes) {
                    if (s.water) sawRipple = true; else sawSplash = true;
                    if (s.water !== (s.x < 100)) splashOnWaterIsRipple = false;
                }
                for (const d of R.drops) { const p = R.position(d); if (p.tailX > 0) slantEast = false; }
            }
            for (let i = 0; i < 60; i++) { t += 1 / 60; R.update(t, 0, width, height, () => 0, water); }
            const afterLong = R.drops.length;
            // Light rain keeps to the rain cells (left half here); heavy rain falls everywhere.
            const cells = (x) => x < width / 2 ? 1 : 0;
            const leftShare = (rain) => {
                R.reset();
                R.update(0, rain, width, height, () => 0, water, cells);
                return R.drops.filter(d => d.landX < width / 2).length / R.drops.length;
            };
            const lightLeft = leftShare(0.2), heavyLeft = leftShare(1);
            R.random = Math.random;
            R.reset();

            // The shown sky follows the weather smoothly, and rain never shows from a bright sky.
            W.reset();
            W.force = 0; W.tick(0);
            W.force = 1;
            let rainFromBrightSky = false, maxRain = 0, rainAfterHalfSecond = null;
            for (let i = 1; i <= 600; i++) {
                W.tick(i / 30);
                const c = W.sky();
                if (c.rain > 0 && c.cover < W.RAIN_NEEDS_COVER) rainFromBrightSky = true;
                if (i === 15) rainAfterHalfSecond = c.rain;
                maxRain = Math.max(maxRain, c.rain);
            }
            W.force = 0;
            let clearingRainFromBrightSky = false;
            for (let i = 601; i <= 1200; i++) {
                W.tick(i / 30);
                const c = W.sky();
                if (c.rain > 0 && c.cover < W.RAIN_NEEDS_COVER) clearingRainFromBrightSky = true;
            }
            const clearedRain = W.sky().rain, clearedOvercast = W.sky().cover;
            W.reset();
            // Natural weather: whenever it rains the sky is overcast.
            W.force = null;
            Game.world.overworldSeed = 104729;
            let naturalRainBright = false;
            for (let t = 0; t < 10 * 1440; t += 5) if (W.rain(t) > 0 && W.cover(t) < 0.85) naturalRainBright = true;

            // Lightning: only in storms; flickers, then fades; a close strike waits for its square
            // (Game.Thunderbolts gives it one), and its bolt comes down to the point it's given.
            const L = Game.Lightning;
            L.reset();
            let lr = 7;
            L.random = () => { lr = (lr * 16807) % 2147483647; return lr / 2147483647; };
            let calmStrikes = 0, stormStrikes = 0, close = 0, boltOnScreen = true, flashBounded = true;
            L.update(0, 0, width, height);
            for (let i = 1; i <= 60 * 600; i++) {
                const s = L.update(i / 60, 0, width, height);
                if (s) calmStrikes++;
            }
            L.reset();
            L.update(0, 1, width, height);
            for (let i = 1; i <= 60 * 600; i++) {
                const now = i / 60;
                const s = L.update(now, 1, width, height);
                if (s) {
                    stormStrikes++;
                    if (s.close) {
                        close++;
                        if (s.tile !== null || s.bolt !== null) boltOnScreen = false;
                        const b = L.makeBolt(width / 2, height / 2);
                        const end = b.main[b.main.length - 1];
                        if (!(b.x === width / 2 && end.x === width / 2 && end.y === height / 2 && b.main[0].y < 0)) boltOnScreen = false;
                    }
                    if (L.flash(now) < 0.3) flashBounded = false;
                }
                const f = L.flash(now);
                if (!(f >= 0 && f <= 1)) flashBounded = false;
            }
            L.random = Math.random;
            L.reset();
            W.force = 1; const storm = W.storminess();
            W.force = 0.3; const drizzleStorm = W.storminess();
            W.force = null;

            // Fireflies shelter from the rain.
            const F = Game.Fireflies;
            const trees = new Array(40).fill({x: 0, y: 0});
            const peak = (Game.Clock.sunset() + 90) % 1440;
            const fireflyDry = F.targetCount(trees, peak, 0), fireflyWet = F.targetCount(trees, peak, 1);

            W.force = null;
            Game.world.overworldSeed = savedSeed;
            Game.state.day = savedDay; Game.state.timeMinutes = savedTime; Game.state.area = savedArea;
            return {
                share: raining / samples, spellsPerDay: spells / 120, bounded, overcastWhenRaining, deterministic,
                buildsUp, staysWet, clearSky, rainSky, clearBright, rainBright, clearLabel, rainLabel, partlyLabel, partlyCover, drizzleCells, labelsMatch,
                clearNight, cloudyNight, filled, sawSplash, sawRipple, splashOnWaterIsRipple, slantEast,
                afterLong, fireflyDry, fireflyWet, lightLeft, heavyLeft,
                rainFromBrightSky, clearingRainFromBrightSky, maxRain, rainAfterHalfSecond, clearedRain, clearedOvercast,
                naturalRainBright, calmStrikes, stormStrikes, close, boltOnScreen, flashBounded, storm, drizzleStorm
            };
        })();
    `);

    assert(result.bounded, 'rain intensity should stay within 0..1');
    assert(result.deterministic, 'the weather should be the same for the same world and time');
    assert(result.share > 0.05 && result.share < 0.25,
        `it should rain some of the time, not most of it (raining ${(result.share * 100).toFixed(1)}%)`);
    assert(result.spellsPerDay > 0.4 && result.spellsPerDay < 3,
        `rain should come in spells (${result.spellsPerDay.toFixed(2)} a day)`);
    assert(result.overcastWhenRaining, 'the sky should be overcast whenever it rains');
    assert(result.buildsUp === true, 'the weather should build up clouds before the rain starts');
    assert(result.staysWet === true, 'the ground should stay wet for a while after rain, then dry');
    assert(result.clearSky.cover === 0 && result.clearSky.rainCells === 0, 'a clear day should have no clouds');
    assert(result.rainSky.cover === 1 && result.rainSky.rainCells > 0.5 && result.rainSky.shade > result.clearSky.shade,
        'heavy rain should close the sky with darker clouds and wide rain cells');
    assert(result.drizzleCells > 0 && result.drizzleCells < result.rainSky.rainCells, 'a drizzle should have smaller rain cells');
    assert(result.partlyLabel === 'Partly cloudy' && result.partlyCover === 0.3, 'the weather should set the cloud cover');
    assert(result.labelsMatch, 'the weather label should match the cloud cover');
    assert(result.rainBright < result.clearBright, 'rainy days should be dimmer');
    assert(result.clearLabel === 'Clear' && result.rainLabel === 'Thunderstorm', `weather labels (${result.clearLabel}, ${result.rainLabel})`);
    assert(result.cloudyNight < result.clearNight, 'clouds should hide the full moon');
    assert(result.filled, 'rain should already be falling at full strength when it starts on screen');
    assert(result.sawSplash && result.sawRipple, 'drops should splash on land and ripple on water');
    assert(result.splashOnWaterIsRipple, 'ripples only on water, splashes only on land');
    assert(result.slantEast, 'rain should slant east with the wind');
    assert(result.afterLong === 0, 'rain should stop entirely once the weather clears');
    assert(result.lightLeft > 0.75, `light rain should keep to the rain cells (${(result.lightLeft * 100).toFixed(0)}% under them)`);
    assert(result.heavyLeft > 0.4 && result.heavyLeft < 0.6, 'heavy rain should fall everywhere');
    assert(!result.rainFromBrightSky && !result.clearingRainFromBrightSky,
        'rain should only show once the sky is mostly overcast, as it starts and as it clears');
    assert(result.rainAfterHalfSecond < 0.05 && result.maxRain > 0.95, 'rain should build up gradually after the clouds');
    assert(result.clearedRain === 0 && result.clearedOvercast < 0.05, 'the sky should clear fully after the rain');
    assert(!result.naturalRainBright, 'natural rain should always fall from an overcast sky');
    assert(result.calmStrikes === 0, 'no lightning without a storm');
    assert(result.stormStrikes > 20 && result.stormStrikes < 200, `storms should flash now and then (${result.stormStrikes} in 10 minutes)`);
    assert(result.close > 0 && result.close < result.stormStrikes, 'some strikes should be close (with a bolt), most distant');
    assert(result.boltOnScreen, 'close strikes should wait for their square, and bolts come down from the sky to the point given');
    assert(result.flashBounded, 'lightning flashes should be bright at the strike and stay within 0..1');
    assert(result.storm > 0.999 && result.drizzleStorm === 0, 'thunderstorms only in heavy rain');
    assert(result.fireflyDry > 0 && result.fireflyWet === 0, 'fireflies should shelter from the rain');
}

function testWeatherSimulation() {
    const result = run(`
        (function() {
            const C = Game.Climate, S = Game.WeatherSim;
            const savedSeed = Game.world.overworldSeed;
            const m = () => new Array(12).fill(0);
            const acc = {high: m(), low: m(), dew: m(), wind: m(), cloudy: m(), hours: m(), days: m(), wet: m(), precip: m(), snow: m()};
            let dewAboveTemp = 0, rhBad = 0, snowWhenWarm = 0, rainWhenFrigid = 0, samples = 0;
            for (const seed of [31, 977]) {
                Game.world.overworldSeed = seed;
                for (let day = 0; day < 2 * 365; day++) {
                    const month = C.month(day);
                    let hi = -1e9, lo = 1e9, wet = 0;
                    for (let h = 0; h < 24; h++) {
                        const w = S.compute(day * 1440 + h * 60 + 30);
                        samples++;
                        if (w.dew > w.temp + 1e-9) dewAboveTemp++;
                        if (!(w.humidity >= 0 && w.humidity <= 100)) rhBad++;
                        if (w.precip > 0.05 && w.snowShare > 0.5 && w.temp > 40) snowWhenWarm++;
                        if (w.precip > 0.05 && w.snowShare < 0.5 && w.temp < 25) rainWhenFrigid++;
                        hi = Math.max(hi, w.temp); lo = Math.min(lo, w.temp);
                        acc.dew[month] += w.dew; acc.wind[month] += w.wind; acc.hours[month]++;
                        if (w.cover >= 0.6) acc.cloudy[month]++;
                        wet += w.precip;
                        acc.snow[month] += w.precip * w.snowShare;
                    }
                    acc.high[month] += hi; acc.low[month] += lo; acc.days[month]++;
                    acc.precip[month] += wet;
                    if (wet >= 0.25) acc.wet[month]++;
                }
            }
            const months = [];
            const daysIn = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
            for (let i = 0; i < 12; i++) {
                const per = daysIn[i] / acc.days[i];
                months.push({
                    high: acc.high[i] / acc.days[i], low: acc.low[i] / acc.days[i],
                    dew: acc.dew[i] / acc.hours[i], wind: acc.wind[i] / acc.hours[i], cloudy: acc.cloudy[i] / acc.hours[i],
                    wet: acc.wet[i] * per, precip: acc.precip[i] * per / 25.4, snow: acc.snow[i] * per / 25.4 * 12
                });
            }

            // A cold front: across the end of a cycle the temperature drops,
            // the dew point drops and the wind swings round to the northwest.
            Game.world.overworldSeed = 31;
            let fronts = 0, colder = 0, drier = 0, northwest = 0, pressureRises = 0;
            for (let k = 5; k < 60; k++) {
                const t = S.cycleStart(k);
                const before = S.compute(t - 360), after = S.compute(t + 360);
                fronts++;
                // Compare at the same time of day to leave out the daily cycle.
                const b = S.compute(t - 1440 + 0), a = S.compute(t + 1440);
                if (a.temp < b.temp) colder++;
                if (after.dew < before.dew) drier++;
                if (after.windDir > 270 && after.windDir < 350) northwest++;
                if (S.compute(t + 1440).pressure > S.compute(t).pressure) pressureRises++;
            }
            // The daily cycle: colder before dawn than mid-afternoon, most days.
            let warmerAfternoons = 0;
            for (let day = 0; day < 200; day++) {
                if (S.compute(day * 1440 + 15 * 60).temp > S.compute(day * 1440 + 5 * 60).temp) warmerAfternoons++;
            }
            // Deterministic: the same world and time give the same weather.
            const same = JSON.stringify(S.compute(123456)) === JSON.stringify(S.compute(123456));
            Game.world.overworldSeed = savedSeed;
            return {months, dewAboveTemp, rhBad, snowWhenWarm, rainWhenFrigid, samples,
                fronts, colder, drier, northwest, pressureRises, warmerAfternoons, same};
        })();
    `);
    const C = run('Game.Climate');
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    result.months.forEach((r, i) => {
        const at = names[i];
        assert(Math.abs(r.high - C.HIGH[i]) < 3, `${at} mean high ${r.high.toFixed(1)} should be near the normal ${C.HIGH[i]}`);
        assert(Math.abs(r.low - C.LOW[i]) < 3, `${at} mean low ${r.low.toFixed(1)} should be near the normal ${C.LOW[i]}`);
        assert(Math.abs(r.dew - C.DEW[i]) < 3.5, `${at} dew point ${r.dew.toFixed(1)} should be near the normal ${C.DEW[i]}`);
        assert(Math.abs(r.wind - C.WIND_MPH[i]) < 1.5, `${at} wind ${r.wind.toFixed(1)} should be near the normal ${C.WIND_MPH[i]}`);
        assert(Math.abs(r.cloudy - C.CLOUDY_SHARE[i]) < 0.12, `${at} cloudiness ${(r.cloudy * 100).toFixed(0)}% should be near ${C.CLOUDY_SHARE[i] * 100}%`);
        assert(Math.abs(r.wet - C.WET_DAYS[i]) < 3.5, `${at} wet days ${r.wet.toFixed(1)} should be near the normal ${C.WET_DAYS[i]}`);
        assert(r.precip > C.PRECIP_IN[i] * 0.55 && r.precip < C.PRECIP_IN[i] * 1.6,
            `${at} precipitation ${r.precip.toFixed(2)} in should be near the normal ${C.PRECIP_IN[i]}`);
    });
    const snow = result.months.reduce((s, r) => s + r.snow, 0);
    const normalSnow = C.SNOW_IN.reduce((s, v) => s + v, 0);
    assert(snow > normalSnow * 0.5 && snow < normalSnow * 1.5, `yearly snowfall ${snow.toFixed(0)} in should be near the normal ${normalSnow}`);
    assert(result.months[6].snow === 0, 'no snow in July');
    assert(result.dewAboveTemp === 0, 'the dew point should never exceed the temperature');
    assert(result.rhBad === 0, 'relative humidity should stay within 0-100%');
    assert(result.snowWhenWarm === 0, 'no snow above 40°F');
    assert(result.rainWhenFrigid === 0, 'no rain below 25°F');
    assert(result.colder > result.fronts * 0.7, `the day after a cold front should be colder (${result.colder}/${result.fronts})`);
    assert(result.drier > result.fronts * 0.7, `the air should dry out behind a cold front (${result.drier}/${result.fronts})`);
    assert(result.northwest > result.fronts * 0.8, `the wind should turn northwest behind a cold front (${result.northwest}/${result.fronts})`);
    assert(result.pressureRises > result.fronts * 0.8, 'pressure should rise behind a cold front');
    assert(result.warmerAfternoons > 160, `afternoons should be warmer than dawn (${result.warmerAfternoons}/200)`);
    assert(result.same, 'the weather should be the same for the same world and time');
}

function testSnowAndWind() {
    const result = run(`
        (function() {
            const R = Game.Rain, W = Game.Weather;
            let rnd = 3;
            R.random = () => { rnd = (rnd * 16807) % 2147483647; return rnd / 2147483647; };
            R.reset();
            R.update(0, 0.6, 800, 544, () => 0, () => false, null, {snow: 1, windX: 1});
            const allFlakes = R.drops.length > 0 && R.drops.every(d => d.flake);
            let t = 0, splashes = 0, maxFlakeSpeed = 0, maxDropSpeed = 0;
            for (let i = 0; i < 120; i++) { t += 1 / 60; R.update(t, 0.6, 800, 544, () => 0, () => false, null, {snow: 1, windX: 1}); splashes += R.splashes.length; }
            for (const d of R.drops) maxFlakeSpeed = Math.max(maxFlakeSpeed, d.speed);
            // Half and half: both kinds fall.
            R.reset();
            R.update(0, 0.6, 800, 544, () => 0, () => false, null, {snow: 0.5, windX: 1});
            const mixFlakes = R.drops.filter(d => d.flake).length, mixDrops = R.drops.filter(d => !d.flake).length;
            for (const d of R.drops) if (!d.flake) maxDropSpeed = Math.max(maxDropSpeed, d.speed);
            // A west wind: rain slants west.
            R.reset();
            R.update(0, 1, 800, 544, () => 0, () => false, null, {snow: 0, windX: -1});
            const slantsWest = R.drops.every(d => R.position(d).tailX >= 0);
            R.random = Math.random;
            R.reset();

            // Trees: stronger wind, bigger sway; a west wind leans them west.
            const lean = (strength, direction) => {
                Game.Wind.strength = strength; Game.Wind.gusts = strength * 1.3; Game.Wind.direction = direction;
                let sum = 0;
                for (let s = 0; s < 40; s += 0.1) sum += Game.Wind.lean(3, 4, s);
                return sum;
            };
            const calm = Math.abs(lean(0.3, 1)), windy = Math.abs(lean(2, 1)), westward = lean(1, -1);
            Game.Wind.undrive();

            // Gust fronts ride the wind: a north wind sends them down the screen...
            const Wd = Game.Wind;
            Wd.drive(0, 0, 1, 1, 1.3);
            // A spot 10 tiles downwind (south) sees each gust 10/9 s later; one 10 tiles east doesn't.
            let southward = true, eastSame = true;
            for (let s = 0.2; s < 6; s += 0.37) {
                if (Math.abs(Wd.gust(0, 10, s + 10 / Wd.GUST_SPEED) - Wd.gust(0, 0, s)) > 1e-9) southward = false;
                if (Math.abs(Wd.gust(10, 0, s + 10 / Wd.GUST_SPEED) - Wd.gust(0, 0, s)) > 1e-3) eastSame = false;
            }
            southward = southward && !eastSame;
            // ...a strong wind brings them past a spot more often than a light one...
            const frontsPerMinute = (strength) => {
                Wd.undrive();
                let fronts = 0, prev = null;
                for (let s = 0; s <= 60; s += 0.05) {
                    Wd.drive(s, 1, 0, strength, strength * 1.3);
                    const i = Wd.gustIndex(5, 5, s);
                    if (prev !== null && i !== prev) fronts++;
                    prev = i;
                }
                return fronts;
            };
            const lightFronts = frontsPerMinute(0.5), galeFronts = frontsPerMinute(2.5);
            // ...and when the wind picks up, the gusts speed up without jumping.
            Wd.undrive();
            let smooth = true, before = null;
            for (let s = 0; s <= 10; s += 1 / 60) {
                Wd.drive(s, 1, 0, s < 5 ? 0.5 : 2.5, 1);
                const now = Wd.travelled(0, 0, s);
                if (before !== null && (now < before || now - before > 1)) smooth = false;
                before = now;
            }
            Wd.undrive();

            // Leaves: rain knocks more down and they fall faster; a west wind blows them west.
            const L = Game.Leaves;
            const forest = [];
            for (let y = 0; y < 17; y++) { const row = []; for (let x = 0; x < 25; x++) row.push({kind: (x + y) % 3 === 0 ? 'tree' : 'grass'}); forest.push(row); }
            const leafRun = (rain, dirX) => {
                let lr = 5;
                L.random = () => { lr = (lr * 16807) % 2147483647; return lr / 2147483647; };
                L.reset();
                Wd.undrive();
                let spawned = 0, seen = new Set(), drift = 0, drop = 0, samples = 0;
                L.update(forest, 0, rain);
                for (let i = 1; i <= 600; i++) {
                    const s = i / 60;
                    Wd.drive(s, dirX, 0, 1, 1.3);
                    const before = new Map(L.list.map(l => [l, [l.x, l.y]]));
                    L.update(forest, s, rain);
                    for (const l of L.list) {
                        if (!seen.has(l)) { seen.add(l); spawned++; continue; }
                        const b = before.get(l);
                        if (b) { drift += l.x - b[0]; drop += l.y - b[1]; samples++; }
                    }
                }
                L.random = Math.random;
                L.reset();
                Wd.undrive();
                return {spawned, drift: drift / samples, drop: drop / samples};
            };
            const dryLeaves = leafRun(0, 1), wetLeaves = leafRun(1, 1), westLeaves = leafRun(0, -1);

            // Fireflies stay in when it's cold, come out on a warm dry night.
            const F = Game.Fireflies;
            const cold = F.shelter(0, 45), warm = F.shelter(0, 72), wet = F.shelter(0.5, 72);

            // Labels for snow and fog.
            W.force = 0.2; W.forceSnow = 1; const flurries = W.label();
            W.force = 0.9; const heavySnow = W.label();
            W.forceSnow = 0.5; const mix = W.label();
            W.force = 0; W.forceSnow = null; W.forceFog = 1; const fog = W.label();
            W.forceFog = null; W.force = null;
            return {allFlakes, splashes, maxFlakeSpeed, maxDropSpeed, mixFlakes, mixDrops, slantsWest,
                calm, windy, westward, cold, warm, wet, flurries, heavySnow, mix, fog,
                southward, lightFronts, galeFronts, smooth, dryLeaves, wetLeaves, westLeaves};
        })();
    `);
    assert(result.allFlakes, 'snow should fall as flakes');
    assert(result.splashes === 0, 'snowflakes should settle without splashing');
    assert(result.maxFlakeSpeed < result.maxDropSpeed / 3, 'snow should fall much slower than rain');
    assert(result.mixFlakes > 0 && result.mixDrops > 0, 'a mix should have both flakes and drops');
    assert(result.slantsWest, 'rain should slant with the wind, west in a west-blowing wind');
    assert(result.windy > result.calm * 2, 'trees should sway more in a strong wind');
    assert(result.westward < 0, 'trees should lean west in a wind blowing west');
    assert(result.southward, 'gust fronts should travel with the wind (down the screen in a north wind)');
    assert(result.galeFronts > result.lightFronts * 3, `a strong wind should bring gusts more often (${result.lightFronts} vs ${result.galeFronts} a minute)`);
    assert(result.smooth, 'gusts should speed up smoothly when the wind picks up');
    assert(result.wetLeaves.spawned > result.dryLeaves.spawned * 1.5, `rain should knock more leaves down (${result.dryLeaves.spawned} dry, ${result.wetLeaves.spawned} in rain)`);
    assert(result.wetLeaves.drop > result.dryLeaves.drop * 1.5, 'wet leaves should fall faster');
    assert(result.dryLeaves.drift > 0 && result.westLeaves.drift < 0, 'leaves should blow downwind, west in a west-blowing wind');
    assert(result.cold === 1 && result.warm === 0 && result.wet === 1, 'fireflies should stay in when cold or wet');
    assert(result.flurries === 'Flurries' && result.heavySnow === 'Heavy snow' && result.mix === 'Sleet' && result.fog === 'Fog',
        `snow, mix and fog labels (${result.flurries}, ${result.heavySnow}, ${result.mix}, ${result.fog})`);
}

function testFallingLeaves() {
    const result = run(`
        (function() {
            const L = Game.Leaves;
            const savedRandom = L.random;
            let seed = 12345;
            L.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

            // A field of trees.
            const grid = [];
            for (let y = 0; y < 17; y++) {
                grid[y] = [];
                for (let x = 0; x < 25; x++) grid[y][x] = (x + y) % 2 ? Game.Tile.tree() : Game.Tile.grass();
            }

            // Leaves shaken loose in one second of calm air vs. a full gust.
            const realGust = Game.Wind.gust;
            const countFor = (strength) => {
                Game.Wind.gust = () => strength;
                L.reset();
                L.update(grid, 50);
                for (let s = 50; s < 51; s += 1 / 60) L.update(grid, s);
                return L.list.length;
            };
            const calmCount = countFor(0);
            const gustCount = countFor(1);
            Game.Wind.gust = realGust;

            // Through real gusts, the cap must hold.
            L.reset();
            let peak = 0;
            L.update(grid, 100);
            for (let s = 100; s < 100 + Game.Wind.GUST_INTERVAL; s += 1 / 60) {
                L.update(grid, s);
                peak = Math.max(peak, L.list.length);
            }

            // Track one leaf: it should drift east and eventually disappear.
            const leaf = L.list[0];
            const startX = leaf ? leaf.x : 0;
            let s = 100 + Game.Wind.GUST_INTERVAL;
            for (let i = 0; i < 30; i++) { s += 1 / 60; L.update(grid, s); }
            const driftedEast = leaf && leaf.x > startX;
            for (let i = 0; i < 60 * 5; i++) { s += 1 / 60; L.update(grid, s); }
            // Spent leaves are pooled: if the object is back in the list it
            // must be a new leaf, younger than the 5 s just run.
            const leafGone = !L.list.includes(leaf) || leaf.age < 5;

            // Changing area clears leaves.
            const otherGrid = grid.map(row => row.slice());
            L.update(otherGrid, s + 0.016);
            const clearedOnAreaChange = L.list.length === 0;

            L.random = savedRandom;
            L.reset();
            return {calmCount, gustCount, peak, max: L.MAX, driftedEast, leafGone, clearedOnAreaChange};
        })();
    `);

    assert(result.calmCount <= 5, `calm air should only drop the odd leaf (got ${result.calmCount})`);
    assert(result.gustCount > result.calmCount * 4 && result.gustCount >= 10,
        `gusts should shake many leaves loose (calm ${result.calmCount}, gust ${result.gustCount})`);
    assert(result.peak <= result.max, 'leaf count should respect the cap');
    assert(result.driftedEast, 'leaves should drift downwind (east)');
    assert(result.leafGone, 'leaves should fade out and be removed');
    assert(result.clearedOnAreaChange, 'leaves should clear when the area changes');
}

function testFireflies() {
    const result = run(`
        (function() {
            const F = Game.Fireflies;
            const savedRandom = F.random;
            let seed = 777;
            F.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

            const forest = [];
            const field = [];
            for (let y = 0; y < 17; y++) {
                forest[y] = []; field[y] = [];
                for (let x = 0; x < 25; x++) {
                    // Streams every 8 columns keep the whole forest near water; the field is dry.
                    forest[y][x] = x % 8 === 4 ? Game.Tile.water() : (x + y) % 3 === 0 ? Game.Tile.tree() : Game.Tile.grass();
                    field[y][x] = (x + y) % 3 === 0 ? Game.Tile.tree() : Game.Tile.grass();
                }
            }
            const simulate = (grid, minutes, secondsLong) => {
                F.reset();
                F.update(grid, 0, minutes);
                for (let s = 0; s < secondsLong; s += 1 / 30) F.update(grid, s, minutes);
                return F.list.length;
            };

            const noon = simulate(forest, 12 * 60, 20);

            // Arriving on a screen at night: the fireflies are already out,
            // and visible within a moment (not all fading in from zero).
            const PEAK = 21 * 60 + 30;
            F.reset();
            F.update(forest, 0, PEAK);
            const onArrival = F.list.length;
            const expectedOnArrival = F.targetCount(F.treesIn(forest), PEAK);
            const visibleOnArrival = F.list.filter(f => f.age >= 1.5).length;

            const peakCount = simulate(forest, PEAK, 20);

            // Over a few minutes the fireflies move around: most eligible trees get a turn.
            const visited = new Set();
            F.reset();
            for (let t = 0; t < 240; t += 1 / 30) {
                F.update(forest, t, PEAK);
                for (const f of F.list) visited.add(f.homeX + ',' + f.homeY);
            }
            const coverage = visited.size / F.treesIn(forest).length;
            simulate(forest, PEAK, 20);

            // While it's dark: they stay on the map and near their home tree.
            let inBounds = true, nearHome = true;
            for (const f of F.list) {
                if (f.x < 0 || f.y < 0 || f.x > 25 * 32 || f.y > 17 * 32) inBounds = false;
                if (Math.hypot(f.x - f.homeX, f.y - f.homeY) > (F.HOME_RANGE + 1.5) * 32) nearHome = false;
            }

            // They blink: dark most of the time, bright now and then.
            const f0 = {period: 3, blinkOffset: 0.4, age: 6, life: 20};
            let litFrames = 0, frames = 0, peak = 0;
            for (let s = 30; s < 40; s += 1 / 30) {
                const g = F.glow(f0, s);
                frames++; if (g > 0.05) litFrames++; peak = Math.max(peak, g);
            }
            const blinks = peak > 0.9 && litFrames / frames < 0.5 && litFrames > 0;

            // After midnight the swarm dwindles away.
            let s = 20;
            for (; s < 30; s += 1 / 30) F.update(forest, s, 1 * 60 + 30);
            const lateNight = F.list.length;

            const noWater = simulate(field, PEAK, 20);

            // Each tree counts the water tiles within 4 tiles. A one-tile pond
            // with trees 1-5 tiles away: the four in range count 1 each.
            const pond = [];
            for (let y = 0; y < 17; y++) { pond[y] = []; for (let x = 0; x < 25; x++) pond[y][x] = Game.Tile.grass(); }
            pond[8][2] = Game.Tile.water();
            for (const d of [1, 2, 3, 4, 5]) pond[8][2 + d] = Game.Tile.tree();
            F.reset();
            const pondHosts = F.treesIn(pond);
            const pondTrees = pondHosts.filter(p => pond[p.y][p.x].kind === 'tree');
            const plants = new Set();
            for (let y = 0; y < forest.length; y++) for (let x = 0; x < forest[y].length; x++) {
                if (!Game.Tile.isGrass(forest[y][x])) continue;
                const clump = Game.Foliage.meadowClump(forest,x,y);
                const actual = F.treesIn(forest).some(p => p.x === x && p.y === y);
                const visible = !!clump && (!clump.needsTree || Game.Foliage.besideTree(forest,x,y));
                if (actual !== (visible && F.waterCount(forest,x,y) > 0)) throw Error('Wrong firefly habitat at ' + x + ',' + y);
                if (actual) plants.add(clump.needsTree && clump.scatter < 0.7 ? 'fern' : 'grass');
            }
            if (plants.size !== 2) throw Error('Expected grass and fern firefly habitat');
            const pondWeights = pondTrees.map(t => t.weight);
            // A lake down the left edge, trees in every column right of it:
            // trees nearer the shore see more water and are picked more often.
            const lake = [];
            for (let y = 0; y < 17; y++) { lake[y] = []; for (let x = 0; x < 25; x++) lake[y][x] = x < 3 ? Game.Tile.water() : Game.Tile.tree(); }
            F.reset();
            const lakeTrees = F.treesIn(lake);
            const lakeWeights = [3, 4, 5, 6, 7].map(x => (lakeTrees.find(t => t.x === x && t.y === 8) || {weight: 0}).weight);
            const homes = [0, 0, 0, 0, 0];
            for (let i = 0; i < 20000; i++) {
                const t = F.pickTree(lakeTrees);
                if (t.x <= 7) homes[t.x - 3]++;
            }
            const water = {pondDistances: pondTrees.map(t => t.x - 2), pondWeights, lakeWeights, homes};
            const A = (h, m) => F.activity(h * 60 + m);
            const S = Game.Clock.sunset();
            const afterSunset = (m) => F.activity((S + m) % (24 * 60));
            const activity = {
                noon: A(12, 0), beforeSunset: afterSunset(-15), justAfterSunset: afterSunset(10),
                twilight: afterSunset(30), peakStart: afterSunset(45), peakEnd: afterSunset(150),
                midnight: afterSunset(240), oneAm: afterSunset(300), preDawn: A(4, 30), dawn: A(6, 0)
            };

            F.random = savedRandom;
            F.reset();
            return {onArrival, expectedOnArrival, visibleOnArrival, noon, peakCount, inBounds, nearHome, blinks, lateNight, noWater, water, coverage, activity, max: F.MAX};
        })();
    `);

    assert(result.noon === 0, 'there should be no fireflies at midday');
    assert(result.expectedOnArrival >= 10 && result.onArrival === result.expectedOnArrival,
        `entering a screen at night should show its fireflies immediately (got ${result.onArrival}/${result.expectedOnArrival})`);
    assert(result.visibleOnArrival === result.onArrival, 'fireflies on a new screen should not all be fading in');
    assert(result.peakCount >= 10 && result.peakCount <= result.max, `fireflies should gather around trees in the evening (got ${result.peakCount})`);
    assert(result.coverage > 0.6, `fireflies should move between trees over time, not stay in the same few (visited ${Math.round(result.coverage * 100)}%)`);
    assert(result.inBounds, 'fireflies should stay on the map');
    assert(result.nearHome, 'fireflies should stay near their tree');
    assert(result.blinks, 'fireflies should blink rather than glow constantly');
    assert(result.lateNight === 0, `fireflies should be gone in the small hours (got ${result.lateNight})`);
    assert(result.noWater === 0, 'trees with no water nearby should have no fireflies');
    const wt = result.water;
    assert(JSON.stringify(wt.pondDistances) === '[1,2,3,4]', `only trees within 4 tiles of water should host fireflies (got ${wt.pondDistances})`);
    assert(wt.pondWeights.every(w => w === 1), `a tree's weight should be the water tiles within 4 tiles (got ${wt.pondWeights})`);
    const lw = wt.lakeWeights, hm = wt.homes;
    assert(lw[0] > lw[1] && lw[1] > lw[2] && lw[2] > lw[3] && lw[3] > 0 && lw[4] === 0,
        `trees nearer a lake should count more water, none beyond 4 tiles (got ${lw})`);
    assert(hm[0] > hm[1] && hm[1] > hm[2] && hm[2] > hm[3] && hm[4] === 0,
        `fireflies should pick trees with more water nearby more often (got ${hm})`);
    const a = result.activity;
    assert(a.noon === 0 && a.beforeSunset === 0 && a.justAfterSunset === 0, 'fireflies should wait until a little after sunset');
    assert(a.twilight > 0 && a.twilight < 1, 'fireflies should come out gradually during twilight');
    assert(a.peakStart === 1 && a.peakEnd === 1, 'the full swarm should be out from 45 minutes to 2.5 hours after sunset');
    assert(a.midnight > 0 && a.midnight < 0.3, 'only a few stragglers should remain four hours after sunset');
    assert(a.oneAm === 0 && a.preDawn === 0 && a.dawn === 0, 'fireflies should be gone five hours after sunset and absent at dawn');
}

function testFallFoliage() {
    const result = run(`
        (function() {
            const F = Game.Foliage;
            const start = Game.Astro.START_DATE;
            const dayOf = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(start.year, start.month - 1, start.day)) / 86400000);
            const year = start.year + 1;
            const trees = [];
            for (let i = 0; i < 300; i++) trees.push(F.genes(i * 2.3, i * 1.7, i, 99));
            const share = (m, d, test) => trees.filter(g => test(F.state(dayOf(year, m, d) + 0.5, g), g)).length / trees.length;

            const season = F.season(dayOf(year, 8, 1));
            const peakDate = (name) => season.species[name].peak;   // days after Aug 1

            const genesA = F.genes(10, 20, 10, 20), genesB = F.genes(10, 20, 10, 20);

            // Trees know which grid they belong to.
            if (!Game.Areas.outdoors()) Game.Dungeons.exit();
            Game.world.chunkPath = [];
            Game.Places.showOverworld({x: 0, y: 0});
            const grid = Game.world.grid;
            let tx = -1, ty = -1;
            for (let y = 0; y < grid.length && tx < 0; y++) for (let x = 0; x < grid[0].length; x++) if (grid[y][x].kind === 'tree') { tx = x; ty = y; break; }
            const sameTree = tx < 0 || F.treeAt(grid, tx, ty) === F.treeAt(grid, tx, ty);
            const strangerUnknown = F.treeAt(grid.map(r => r.slice()), 0, 0) === null;
            const copy = grid.map(row => row.slice()); copy.place = grid.place;
            const cloneSame = tx < 0 || F.treeAt(copy, tx, ty) === F.treeAt(grid, tx, ty);

            // Screen slides: both sides show the same trees as the screens they slide between.
            const genesOf = (g) => {
                const out = [];
                for (let y = 0; y < g.length; y++) for (let x = 0; x < g[0].length; x++) if (g[y][x].kind === 'tree') out.push(F.treeAt(g, x, y));
                return out;
            };
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const W = Game.config.SCREEN_WIDTH;
            // Cross where the right edge is open land: its seam partner is open too.
            let crossY = -1;
            for (let y = 1; y < Game.world.grid.length - 1 && crossY < 0; y++) {
                if (Game.OverworldGen.seamKind(Game.world.grid[y][W - 1]) === 'open') crossY = y;
            }
            const before = genesOf(Game.world.grid);
            p.x = W - 1; p.y = crossY;
            Game.Turn.move(Game.world.playerEid, W, crossY);
            const slide = Game.Slide.current();
            const slideOk = !!slide && slide.fromGrid.place && slide.toGrid.place &&
                JSON.stringify(genesOf(slide.fromGrid)) === JSON.stringify(before) &&
                JSON.stringify(genesOf(slide.toGrid)) === JSON.stringify(genesOf(Game.world.grid)) &&
                genesOf(slide.fromGrid).every(g => g !== null);

            // Into a forest chunk: the slide's far side is the chunk, with its own place.
            Game.state.forestPass = true;
            const g2 = Game.world.grid;
            g2[8][12] = Game.Tile.tree(); g2[8][11] = Game.Tile.grass();
            p.x = 11; p.y = 8;
            Game.Turn.move(Game.world.playerEid, 12, 8);
            const fslide = Game.Slide.current();
            const forestOk = !!fslide && fslide.toGrid.place && fslide.toGrid.place.kind === 'forest' &&
                fslide.fromGrid.place && fslide.fromGrid.place.kind === 'overworld' &&
                JSON.stringify(genesOf(fslide.toGrid)) === JSON.stringify(genesOf(Game.world.grid));
            Game.world.chunkPath = [];
            Game.Places.showOverworld({x: 0, y: 0});

            // A source with rate 0 (a bare tree) drops no leaves.
            const L = Game.Leaves;
            const forest = [];
            for (let y = 0; y < 10; y++) { const row = []; for (let x = 0; x < 10; x++) row.push({kind: 'tree'}); forest.push(row); }
            L.reset();
            L.source = () => ({rate: 0, colors: null});
            L.update(forest, 0, 1);
            for (let i = 1; i <= 120; i++) { Game.Wind.drive(i / 60, 1, 0, 1, 1.5); L.update(forest, i / 60, 1); }
            const bareLeaves = L.list.length;

            // Leaves start on the sprite's leaf pixels, in their colours; none from an empty sprite.
            const run = (source) => {
                let r = 7;
                L.random = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
                L.reset();
                L.source = source;
                L.update(forest, 0, 0);
                const seen = new Set();
                let spawned = 0, onPixel = true, colourOk = true;
                for (let i = 1; i <= 3600; i++) {
                    Game.Wind.drive(i / 60, 1, 0, 1, 1.5);
                    L.update(forest, i / 60, 0);
                    for (const l of L.list) {
                        if (seen.has(l)) continue;
                        seen.add(l);
                        spawned++;
                        const T = Game.config.TILE_SIZE;
                        const px = ((l.x / T) % 1) * 32, py = ((l.y / T) % 1) * 32;
                        const hit = source(forest, 0, 0).leaves.find(p => p[0] === Math.floor(px + 1e-6) && p[1] === Math.floor(py + 1e-6));
                        if (!hit) onPixel = false;
                        else if (l.color.join() !== [hit[2], hit[3], hit[4]].join()) colourOk = false;
                    }
                }
                L.random = Math.random;
                return {spawned, onPixel, colourOk};
            };
            const fullLeaves = [], thirdLeaves = [];
            for (let i = 0; i < 300; i++) fullLeaves.push([4 + (i % 24), 2 + Math.floor(i / 24), 200, 100 + (i % 50), 30]);
            for (let i = 0; i < 100; i++) thirdLeaves.push(fullLeaves[i * 3]);
            const full = run(() => ({rate: 1, leaves: fullLeaves}));
            const third = run(() => ({rate: thirdLeaves.length / fullLeaves.length, leaves: thirdLeaves}));
            const empty = run(() => ({rate: 1, leaves: []}));
            L.source = null;
            L.reset();
            Game.Wind.undrive();

            return {
                julySummer: share(7, 15, st => st.summer),
                sep1Summer: share(9, 1, st => st.summer),
                oct15Coloured: share(10, 15, st => !st.summer && st.stage <= 1),
                nov25BareNonMarcescent: share(11, 25, (st, g) => g.marcescent || st.bare),
                marcescentHold: trees.filter(g => g.marcescent).every(g => { const st = F.state(dayOf(year, 12, 20), g); return st.stage === 2 && st.wither > 0.5; }),
                anyMarcescent: trees.some(g => g.marcescent),
                maplePeak: peakDate('sugarMaple'),
                redMaplePeak: peakDate('redMaple'),
                oakPeak: peakDate('oak'),
                deterministic: JSON.stringify(genesA) === JSON.stringify(genesB),
                rampGreen: JSON.stringify(F.rampAt(0)) === JSON.stringify(F.RAMPS.green),
                rampGold: JSON.stringify(F.rampAt(1)) === JSON.stringify(F.RAMPS.gold),
                grassJuly: F.grassFade(dayOf(year, 7, 15)),
                grassDec: F.grassFade(dayOf(year, 12, 5)),
                sameTree, strangerUnknown, cloneSame, slideOk, forestOk, bareLeaves, full, third, empty
            };
        })()
    `);
    assert(result.julySummer === 1, 'Every tree should be in summer leaf in mid-July');
    assert(result.sep1Summer > 0.95, 'Almost no trees should have turned by Sep 1');
    assert(result.oct15Coloured > 0.5, 'Most trees should show fall colour with leaves on in mid-October');
    assert(result.nov25BareNonMarcescent > 0.95, 'Trees other than marcescent oaks should be bare by late November');
    assert(result.anyMarcescent && result.marcescentHold, 'Marcescent oaks should keep withered leaves into winter');
    // Days after Aug 1: Oct 1 = 61.
    assert(result.maplePeak >= 61 && result.maplePeak <= 85, 'Sugar maples should reach full colour in October (got day ' + result.maplePeak + ')');
    assert(result.redMaplePeak < result.oakPeak && result.maplePeak < result.oakPeak, 'Maples should peak before oaks');
    assert(result.deterministic, 'A tree\'s traits should depend only on where it stands');
    assert(result.rampGreen && result.rampGold, 'Colour positions 0 and 1 should be the green and gold ramps');
    assert(result.grassJuly === 0 && result.grassDec > 0.6, 'Grass should be green in July and dormant by December');
    assert(result.sameTree, 'treeAt should return the same tree each time');
    assert(result.strangerUnknown, 'A grid with no place should have no tree identities');
    assert(result.cloneSame, 'A copy of a grid should show the same trees');
    assert(result.slideOk, 'Both sides of an overworld screen slide should show the same trees as before and after');
    assert(result.forestOk, 'Entering a forest should slide from the overworld grid to the chunk, each with its own trees');
    assert(result.bareLeaves === 0, 'A bare tree (leaf rate 0) should drop no leaves');
    assert(result.empty.spawned === 0, 'A sprite with no leaf pixels should drop no leaves');
    assert(result.full.spawned > 20 && result.full.onPixel && result.full.colourOk, "Falling leaves should start on the sprite's leaf pixels, in their colours");
    const ratio = result.third.spawned / result.full.spawned;
    assert(ratio > 0.2 && ratio < 0.5, 'A sprite with a third of the leaves should drop about a third as many (got ' + ratio.toFixed(2) + ')');
}

// The forecast: five days of four parts each, matching what the weather then does.
function testWeatherForecast() {
    const result = run(`
        (function() {
            const W = Game.Weather;
            const days = W.forecast(5);
            const out = {days: days.length, parts: days.every(d => d.periods.length === 4)};
            out.consecutive = days.every((d, i) => d.day === days[0].day + i);
            out.allNamed = days.every(d => d.periods.every(p => W.FORECAST_WORDS[p.kind] === p.word && p.low <= p.temp && p.temp <= p.high));
            out.cached = W.forecast(5) === days;
            // The night runs from midnight into the next morning.
            const night = days[0].periods[3];
            out.nightSpan = night.to - night.from === 360 && night.from === (days[0].day + 1) * 1440;
            // Summaries: rain all afternoon, one passing shower, a snowy spell, thunder, a clear sky.
            const hour = (o) => Object.assign({rain: 0, snow: 0, storm: 0, fog: 0, cover: 0, temp: 50}, o);
            const six = (o, wetHours = 6) => [0, 1, 2, 3, 4, 5].map(i => hour(i < wetHours ? o : {cover: 0.9}));
            out.kinds = [
                W.summarize(six({rain: 0.4, cover: 1})).kind,
                W.summarize(six({rain: 0.2, cover: 1}, 1)).kind,
                W.summarize(six({rain: 0.4, snow: 1, cover: 1})).kind,
                W.summarize(six({rain: 0.5, storm: 0.6, cover: 1}, 2)).kind,
                W.summarize(six({cover: 0}, 0).map(h => Object.assign(h, {cover: 0}))).kind
            ].join(',');
            return out;
        })()
    `);
    assert(result.days === 5 && result.parts && result.consecutive, 'the forecast should be five days in a row of four parts each: ' + JSON.stringify(result));
    assert(result.allNamed, 'each part of the forecast should have a word for its weather and a temperature in its range');
    assert(result.cached, 'the forecast should be worked out once an hour, not every frame');
    assert(result.nightSpan, 'the night should run from midnight to six the next morning');
    assert(result.kinds === 'rain,overcast,snow,storm,clear', 'forecast summaries should read rain, snow, storms and clear skies: ' + result.kinds);
}

module.exports = {
    testWeatherForecast,
    testMoonPhases,
    testDayNightClock,
    testWindSway,
    testCloudShadows,
    testWeatherRain,
    testWeatherSimulation,
    testSnowAndWind,
    testFallingLeaves,
    testFireflies,
    testFallFoliage
};
