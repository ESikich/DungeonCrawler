// Run with --cloud-bench on the desktop or phone runner. Build the Wasm module
// with the command in cloud-field.ts first. The regular game loads neither.
const fs = require('node:fs');
const path = require('node:path');
const {sample} = require('./sleep-frames');
const planLeg = require('./overworld-leg');
const root = path.join(__dirname, '..');
function source(mode = 'baseline') {
    const bytes = fs.readFileSync(path.join(root, 'perf-results/cloud-field.wasm')).toString('base64');
    let renderer = fs.readFileSync(path.join(root, 'src/render/weather-view.js'), 'utf8');
    function replace(needle, replacement) {
        if (renderer.split(needle).length !== 2) throw Error('Missing cloud benchmark hook: ' + needle);
        renderer = renderer.replace(needle, replacement);
    }
    replace('        const sampleField = cloudFieldGrid(originX - driftX, originY - driftY, CLOUD_CELL / (2 * T), cols * 2, rows * 2);', `        const started = performance.now();
        const probe = globalThis.cloudBenchmark;
        const samples = probe.mode === 'baseline' ? null : probe.sample(originX-driftX, originY-driftY, CLOUD_CELL/T, cols, rows);`);
    replace('const n = sampleField(x, y);', 'const n = samples ? samples[y*cols+x] : Game.Clouds.field(originX + x*CLOUD_CELL/T - driftX, originY + y*CLOUD_CELL/T - driftY, 0);');
    replace('        return cloudVisible;', `        const group = probe.stats[Game.Slide.active() ? 'slide' : 'walk'];
        group.builds++;
        group.ms += performance.now() - started;
        if (!samples) probe.stats.fieldSamples += cols*rows;
        return cloudVisible;`);
    replace('    function renderClouds(ctx)', `    cloudBenchmark.snapshot = () => {
        cloudKey = null;
        if (!updateCloudField()) throw Error('Expected a visible cloud field');
        return {shade: cloudCtx.getImageData(0,0,cloudCanvas.width,cloudCanvas.height).data,
            mask: cloudMaskCtx.getImageData(0,0,cloudMaskCanvas.width,cloudMaskCanvas.height).data,
            rain: rainCells.slice()};
    };
    function renderClouds(ctx)`);
    return `{
        const bytes = Uint8Array.from(atob('${bytes}'), c => c.charCodeAt(0));
        const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
        globalThis.cloudBenchmark = (${require('./cloud-grid')})(wasm);
        cloudBenchmark.reset(${JSON.stringify(mode)});
    }
    ${renderer}`;
}

// Compare the uploaded canvases and the precipitation map from the real renderer.
function verifyImages() {
    Game.Perf.setupScene('rain');
    const probe = globalThis.cloudBenchmark;
    const results = {};
    for (const mode of ['full-wasm','cached-js','cached-wasm']) {
        const totals = {};
        for (const k of ['shade','mask','rain']) totals[k] = {sum:0, peak:0, count:0, changed:0};
        for (const seed of [0,73294978,-12345]) {
            Game.world.overworldSeed = seed;
            for (const [cover,rain] of [[0.4,0],[0.85,0.55],[1,0.9]]) {
                Game.Weather.force = null;
                Object.assign(Game.Weather.overrides,{cover,precip:rain});
                Game.Weather.shown.lastSeconds = null;
                Game.Weather.tick(0);
                for (const [x,y] of [[0,0],[-0.173,1.142],[48.197,-26.018]]) {
                    Game.Clouds.driftX = x;
                    Game.Clouds.driftY = y;
                    probe.reset('baseline');
                    const ref = probe.snapshot();
                    probe.reset(mode);
                    const test = probe.snapshot();
                    for (const k of Object.keys(totals)) {
                        const t = totals[k];
                        for (let i=0;i<ref[k].length;i++) {
                            // Compare alpha in the white mask, and green in the shade
                            // below separately from blue (sky tint). Skip constant channels.
                            if (k==='mask' && i%4!==3 || k==='shade' && (i%4===0 || i%4===3)) continue;
                            const delta = Math.abs(ref[k][i]-test[k][i]);
                            t.count++; t.changed+=Number(delta!==0); t.sum+=delta; t.peak=Math.max(t.peak,delta);
                        }
                    }
                }
            }
        }
        results[mode]=totals;
    }
    return results;
}

function verify() {
    const probe = globalThis.cloudBenchmark, clouds = Game.Clouds, results = {};
    for (const mode of ['full-wasm','cached-js','cached-wasm']) {
        probe.reset(mode);
        let sum = 0, peak = 0, changed = 0, total = 0, maxNoise = 0;
        // Both directions, fractional drift, large jumps and different aspect ratios.
        for (const [x,y,cols,rows] of [[0,0,81,56],[0.12,-0.07,81,56],[3.4,1.8,81,56],
            [-2.33,0.91,81,56],[123.71,-60.45,81,56],[-61.4,79.8,43,71]]) {
            const step = 10/32, actual = probe.sample(x,y,step,cols,rows);
            for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
                const a = actual[j*cols+i], b = clouds.field(x+i*step,y+j*step,0);
                maxNoise = Math.max(maxNoise,Math.abs(a-b));
                for (const threshold of [0.38,0.5,0.62]) {
                    const delta = Math.abs(Math.round(255*clouds.shape(a,threshold))-Math.round(255*clouds.shape(b,threshold)));
                    sum += delta; peak = Math.max(peak,delta); changed += Number(delta !== 0); total++;
                }
            }
        }
        results[mode] = {tested:total, changed, mean:sum/total, peak, maxNoise};
        if (mode === 'full-wasm' && (peak !== 0 || maxNoise > 1e-10)) throw Error('Wasm noise mismatch');
    }
    return results;
}

async function run(evaluate, file, before, after) {
    await evaluate(source()+'\n;0');
    const validation = await evaluate(`(${verify})()`);
    const replay = () => evaluate(`(${sample})(true,${planLeg})`);
    await replay();
    const modes = ['baseline','full-wasm','cached-js','cached-wasm'];
    const runs = [];
    for (const mode of [...modes,...modes.slice().reverse()]) {
        const start = before && await before();
        await evaluate(`cloudBenchmark.reset(${JSON.stringify(mode)})`);
        const route = await replay();
        const stats = await evaluate('cloudBenchmark.stats');
        const conditions = after ? await after(start) : {};
        runs.push({mode,route,stats,...conditions});
        fs.writeFileSync(file,JSON.stringify({validation,runs},null,2));
        console.log(mode,'morning fps',route.morning.fps.toFixed(1),'slide rebuild ms',(stats.slide.ms/stats.slide.builds).toFixed(2));
    }
}
module.exports = {source, run, verifyImages};
if (require.main === module) {
    const [mode, destination] = process.argv.slice(2);
    if (!['baseline','full-wasm','cached-js','cached-wasm'].includes(mode) || !destination)
        throw Error('Usage: node scripts/profile-clouds.js mode destination.js');
    fs.writeFileSync(destination, source(mode));
}
