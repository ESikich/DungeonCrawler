// node scripts/profile-sleep-weather.js
// Replay identical weather reads during a five-second night and the 12 hours
// after dawn. Timings cover weather only, without the renderer or other systems.
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {run} = require('../tests/harness');

const Game = run('Game');
const sim = Game.WeatherSim;
const weather = Game.Weather;
const compute = sim.compute;
let misses = 0;
sim.compute = function(minute) {
    misses++;
    return compute.call(this, minute);
};

function sample(seed, prepare) {
    Game.world.overworldSeed = seed;
    sim._cache.clear();
    Game.Climate._doyCache.clear();
    weather._wetCache.key = null;
    Game.state.day = 0;
    Game.state.timeMinutes = 20 * 60;
    Game.Clock.startSleep(0);
    const sleep = Game.state.sleep;
    const readings = [];
    let prepMs = 0;
    for (let frame = 1; frame <= 300; frame++) {
        const woke = Game.Clock.updateSleep(frame * sleep.durationMs / 300);
        if (prepare && !woke) {
            const start = performance.now();
            sim.prepareAfterSleep(sleep);
            prepMs += performance.now() - start;
        }
        readings.push(weather.wetness());
    }
    misses = 0;
    const start = performance.now();
    for (let minute = sleep.to; minute < sleep.to + 720; minute++) {
        readings.push(weather.conditions(minute).temp, weather.wetness(minute));
    }
    return {dayMs: performance.now() - start, prepMs, misses, readings};
}

const results = {baseline: [], prepared: []};
for (let i = 0; i < 7; i++) {
    const order = i % 2 ? ['prepared', 'baseline'] : ['baseline', 'prepared'];
    const pair = {};
    for (const mode of order) {
        pair[mode] = sample(2027 + i, mode === 'prepared');
        if (i) results[mode].push(pair[mode]);
    }
    assert.deepEqual(pair.prepared.readings, pair.baseline.readings);
}
function median(rows, key) {
    const values = rows.map(row => row[key]).sort((a, b) => a - b);
    return (values[2] + values[3]) / 2;
}
for (const [mode, rows] of Object.entries(results)) {
    console.log(mode, 'median daylight ms', median(rows, 'dayMs').toFixed(2),
        'daylight cache misses', median(rows, 'misses'),
        'sleep preparation ms', median(rows, 'prepMs').toFixed(2));
}
