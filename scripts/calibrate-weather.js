// Calibrates Game.WeatherSim against the Minneapolis–St. Paul normals.
//
// Simulates many years of weather (hour by hour, over several world seeds),
// compares each month with Game.Climate, nudges the CAL tables and repeats.
//
//   node scripts/calibrate-weather.js            report how the current CAL compares
//   node scripts/calibrate-weather.js --fit      fit CAL and print it
//   node scripts/calibrate-weather.js --write    fit CAL and write it into src/world/climate.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.resolve(__dirname, '..');
const context = vm.createContext({
    console, navigator: {userAgent: 'calibrate'}, window: {},
    document: {addEventListener() {}, getElementById() { return null; }, createElement() { return {}; }}
});
for (const file of ['src/core/globals.js', 'src/core/utils.js', 'src/core/clock.js', 'src/world/astro.js', 'src/world/climate.js']) {
    vm.runInContext(fs.readFileSync(path.join(rootDir, file), 'utf8'), context, {filename: file});
}
const Game = vm.runInContext('Game', context);
const C = Game.Climate, S = Game.WeatherSim;

const SEEDS = [11, 2027, 90001, 444444, 7654321];
const YEARS = 4;                      // per seed
const SNOW_RATIO = 12;                // inches of snow per inch of water

/** Simulate and summarise by month. */
function stats() {
    const m = () => Array.from({length: 12}, () => 0);
    const acc = {high: m(), low: m(), dew: m(), wind: m(), cloudy: m(), hours: m(), days: m(),
        wet: m(), precip: m(), snow: m(), thunder: m(), fog: m(), rh: m()};
    for (const seed of SEEDS) {
        Game.world.overworldSeed = seed;
        for (let day = 0; day < YEARS * 365; day++) {
            const month = C.month(day);
            let hi = -Infinity, lo = Infinity, rain = 0, thunder = false;
            for (let h = 0; h < 24; h++) {
                const w = S.compute(day * 1440 + h * 60 + 30);
                hi = Math.max(hi, w.temp);
                lo = Math.min(lo, w.temp);
                acc.dew[month] += w.dew;
                acc.wind[month] += w.wind;
                acc.rh[month] += w.humidity;
                if (w.cover >= 0.6) acc.cloudy[month]++;
                if (w.fog > 0.5) acc.fog[month]++;
                acc.hours[month]++;
                rain += w.precip;
                acc.snow[month] += w.precip * w.snowShare;
                if (w.thunder > 0.2) thunder = true;
            }
            acc.high[month] += hi;
            acc.low[month] += lo;
            acc.precip[month] += rain;
            if (rain >= 0.25) acc.wet[month]++;
            if (thunder) acc.thunder[month]++;
            acc.days[month]++;
        }
    }
    const daysIn = [31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return Array.from({length: 12}, (_, i) => {
        const perMonth = daysIn[i] / acc.days[i];
        return {
            high: acc.high[i] / acc.days[i],
            low: acc.low[i] / acc.days[i],
            dew: acc.dew[i] / acc.hours[i],
            rh: acc.rh[i] / acc.hours[i],
            wind: acc.wind[i] / acc.hours[i],
            cloudy: acc.cloudy[i] / acc.hours[i],
            wet: acc.wet[i] * perMonth,
            precip: acc.precip[i] * perMonth / 25.4,
            snow: acc.snow[i] * perMonth / 25.4 * SNOW_RATIO,
            thunder: acc.thunder[i] * perMonth,
            fogHours: acc.fog[i] * perMonth
        };
    });
}

function report(s) {
    const pad = (v, n = 6) => String(v).padStart(n);
    const f1 = v => v.toFixed(1);
    console.log('month   high (norm)   low (norm)   dew (norm)  wind (norm)  cloudy (norm)  wet days (norm)  precip in (norm)  snow in (norm)  thunder days  fog h  RH%');
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    s.forEach((r, i) => {
        console.log(`${names[i]}  ${pad(f1(r.high))} ${pad('(' + C.HIGH[i] + ')')}  ${pad(f1(r.low))} ${pad('(' + C.LOW[i] + ')')}  ` +
            `${pad(f1(r.dew))} ${pad('(' + C.DEW[i] + ')')}  ${pad(f1(r.wind))} ${pad('(' + C.WIND_MPH[i] + ')')}  ` +
            `${pad((r.cloudy * 100).toFixed(0) + '%')} ${pad('(' + Math.round(C.CLOUDY_SHARE[i] * 100) + '%)', 7)}  ` +
            `${pad(f1(r.wet))} ${pad('(' + C.WET_DAYS[i] + ')')}      ${pad(r.precip.toFixed(2))} ${pad('(' + C.PRECIP_IN[i] + ')')}    ` +
            `${pad(f1(r.snow))} ${pad('(' + C.SNOW_IN[i] + ')')}   ${pad(f1(r.thunder))}      ${pad(r.fogHours.toFixed(0), 4)}  ${pad(r.rh.toFixed(0), 3)}`);
    });
}

function fit(rounds) {
    const CAL = S.CAL;
    for (let round = 1; round <= rounds; round++) {
        const s = stats();
        for (let i = 0; i < 12; i++) {
            const r = s[i];
            const mean = (r.high + r.low) / 2, range = r.high - r.low;
            CAL.TEMP[i] += (C.HIGH[i] + C.LOW[i]) / 2 - mean;
            CAL.RANGE[i] *= (C.HIGH[i] - C.LOW[i]) / range;
            CAL.DEW[i] += C.DEW[i] - r.dew;
            CAL.WIND[i] *= C.WIND_MPH[i] / r.wind;
            CAL.CLOUD[i] += 0.8 * (C.CLOUDY_SHARE[i] - r.cloudy);
            CAL.WET[i] = Math.min(1, Math.max(0.05, CAL.WET[i] + 1.2 * (C.WET_DAYS[i] - r.wet) / 30));
            CAL.RATE[i] *= Math.pow(C.PRECIP_IN[i] / Math.max(0.01, r.precip), 0.8);
        }
        console.log(`round ${round}/${rounds}`);
    }
    const round2 = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
    for (const k of Object.keys(CAL)) CAL[k] = CAL[k].map(v => round2(v, 2));
}

function calText() {
    const CAL = S.CAL;
    const lines = Object.keys(CAL).map(k => `        ${k}: [${CAL[k].join(', ')}]`);
    return `    CAL: {\n${lines.join(',\n')}\n    },\n`;
}

const args = process.argv.slice(2);
if (args.includes('--fit') || args.includes('--write')) {
    fit(10);
    console.log(calText());
    if (args.includes('--write')) {
        const file = path.join(rootDir, 'src/world/climate.js');
        const src = fs.readFileSync(file, 'utf8');
        const start = src.indexOf('    CAL: {');
        const end = src.indexOf('    },\n', start) + 7;
        fs.writeFileSync(file, src.slice(0, start) + calText() + src.slice(end));
        console.log('Wrote CAL into src/world/climate.js');
    }
}
report(stats());
