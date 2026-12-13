/**
 * Profile the game in a real Chrome (or Edge) through the DevTools protocol.
 *
 *   node scripts/profile.js [options]
 *
 *   --cpu N          slow the CPU down N times (4-6 is roughly a mid-range laptop from ~2020)
 *   --gpu soft       render with SwiftShader (software GPU): a rough stand-in for a weak
 *                    integrated GPU; fill-rate heavy work (CSS blur, full-screen blends) suffers most
 *   --vsync          keep the 60 Hz cap (default: uncapped, so fps shows the real headroom)
 *   --seconds N      measured seconds per run (default 3; each variant runs twice)
 *   --scenes a,b     only these scenes (day, forest, fall, rain, snow, fog, night, slide, dungeon)
 *   --cpuprofile     also take a JS CPU profile of each scene and list the hottest functions
 *   --quick          baselines only, no feature-off runs
 *   --size WxH       browser window size (default 1600x1000)
 *   --out DIR        where to write results (default perf-results/)
 *   --label NAME     name for this run's files
 *   --shots          only save a screenshot of each scene (to check the scenes look right)
 *   --sleep-weather  compare rendered sleep and morning with weather preparation on/off
 *   --profile-route  capture a CPU profile and trace of the active sleep/weather route
 *   --route-layers   compare the active route with shadows or cloud masks disabled
 *   --cloud-bench    compare JS, Wasm and world-space cloud caching on the active route
 *   --camera-sweep   walk the area with the Pixel viewport and handheld camera at vsync
 *   --desktop-layout use the normal desktop view on that same route
 *   --measure-shadow-changes  write the summer scene's pixel-change schedule to --label.json
 *
 * The same benchmark runs on any machine without this script: npm start, then
 * open http://localhost:8080/?bench and wait for the table.
 */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const {spawn} = require('child_process');

const rootDir = path.resolve(__dirname, '..');

// --- Options ---
const argv = process.argv.slice(2);
function opt(name, fallback) {
    const i = argv.indexOf('--' + name);
    if (i < 0) return fallback;
    const next = argv[i + 1];
    return next === undefined || next.startsWith('--') ? true : next;
}
const cpu = Number(opt('cpu', 1));
const gpu = opt('gpu', 'hw');
const cameraSweep = !!opt('camera-sweep', false);
const emulatePixel = cameraSweep && !opt('desktop-layout', false);
const vsync = cameraSweep || !!opt('vsync', false);
const seconds = Number(opt('seconds', 3));
const scenes = opt('scenes', null);
const cpuProfile = !!opt('cpuprofile', false);
const quick = !!opt('quick', false);
const [winW, winH] = String(opt('size', '1600x1000')).split('x').map(Number);
const outDir = path.resolve(rootDir, opt('out', 'perf-results'));
const shots = !!opt('shots', false);
const label = opt('label', `cpu${cpu}x-${gpu}${vsync ? '-vsync' : ''}`);

// --- Static server on a free port ---
const mimeTypes = {'.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png'};
function startServer() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        const rel = decodeURIComponent(url.pathname) === '/' ? '/index.html' : decodeURIComponent(url.pathname);
        const file = path.resolve(rootDir, '.' + rel);
        if (!file.startsWith(rootDir)) { res.writeHead(403); res.end(); return; }
        fs.readFile(file, (err, data) => {
            if (err) { res.writeHead(404); res.end(); return; }
            res.writeHead(200, {'Content-Type': mimeTypes[path.extname(file).toLowerCase()] || 'application/octet-stream'});
            res.end(data);
        });
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// --- Browser ---
function findBrowser() {
    const candidates = [
        process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium'
    ].filter(Boolean);
    const found = candidates.find(p => fs.existsSync(p));
    if (!found) throw new Error('No Chrome/Edge found; set CHROME_PATH');
    return found;
}

async function launch() {
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dungeon-perf-'));
    const args = [
        `--user-data-dir=${profileDir}`,
        '--remote-debugging-port=0',
        '--no-first-run', '--no-default-browser-check',
        `--window-size=${winW},${winH}`,
        // Keep rAF running at full speed even if the window is covered.
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--enable-precise-memory-info',
        'about:blank'
    ];
    if (!vsync) args.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
    if (gpu === 'soft') args.push('--use-angle=swiftshader', '--enable-unsafe-swiftshader');
    const proc = spawn(findBrowser(), args, {stdio: 'ignore'});
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
    const [port, wsPath] = fs.readFileSync(portFile, 'utf8').split('\n');
    return {proc, profileDir, ws: `ws://127.0.0.1:${port}${wsPath.trim()}`};
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// --- Minimal CDP client ---
function connect(url) {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = msg => {
        const data = JSON.parse(msg.data);
        if (data.id && pending.has(data.id)) {
            const {resolve, reject} = pending.get(data.id);
            pending.delete(data.id);
            data.error ? reject(new Error(data.error.message)) : resolve(data.result);
        } else if (data.method) {
            for (const fn of events) fn(data);
        }
    };
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
        const msgId = ++id;
        pending.set(msgId, {resolve, reject});
        ws.send(JSON.stringify({id: msgId, method, params, sessionId}));
    });
    return new Promise((resolve, reject) => {
        ws.onopen = () => resolve({send, on: fn => events.push(fn), close: () => ws.close()});
        ws.onerror = reject;
    });
}

// --- CPU profile summary: self time by function and by file ---
function summarizeProfile(profile) {
    const byId = new Map(profile.nodes.map(n => [n.id, n]));
    const self = new Map();
    for (let i = 0; i < profile.samples.length; i++) {
        const id = profile.samples[i];
        self.set(id, (self.get(id) || 0) + (profile.timeDeltas[i] || 0) / 1000);
    }
    const fns = new Map();
    const files = new Map();
    let busy = 0;
    for (const [id, ms] of self) {
        const cf = byId.get(id).callFrame;
        if (cf.functionName === '(idle)') continue;
        busy += ms;
        const file = cf.url ? cf.url.replace(/^.*\//, '').replace(/\?.*$/, '') : '';
        const key = `${cf.functionName || '(anonymous)'} ${file ? file + ':' + (cf.lineNumber + 1) : ''}`.trim();
        fns.set(key, (fns.get(key) || 0) + ms);
        const fileKey = file || cf.functionName;
        files.set(fileKey, (files.get(fileKey) || 0) + ms);
    }
    const duration = (profile.endTime - profile.startTime) / 1000;
    const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n)
        .map(([name, ms]) => ({name, ms: +ms.toFixed(1), pctOfBusy: +(100 * ms / busy).toFixed(1)}));
    return {durationMs: +duration.toFixed(0), busyMs: +busy.toFixed(0), busyPct: +(100 * busy / duration).toFixed(1),
        functions: top(fns, 25), files: top(files, 15)};
}

// --- Report ---
function report(results, profiles) {
    const lines = [];
    const env = results.env;
    lines.push(`# Perf run: ${label}`, '');
    lines.push(`- GPU: ${env.gpu}`, `- CPU throttle: ${cpu}x, frame cap: ${vsync ? '60 Hz vsync' : 'uncapped'}`,
        `- Viewport ${env.viewport} @${env.devicePixelRatio}x, game canvas shown at ${env.canvasCss} CSS px`,
        `- ${results.seconds}s per run, ${results.startedAt}`, '');
    lines.push('`saves ms` = baseline frame time minus this run\'s (all costs, GPU included); `saves JS` = main-thread JS saved;',
        '`± ms` = half the spread between the two rounds of a run (treat smaller savings as noise).', '');
    const rows = costTable(results);
    const cols = Object.keys(rows[0]);
    lines.push('| ' + cols.join(' | ') + ' |', '|' + cols.map(() => '---:').join('|') + '|');
    for (const r of rows) lines.push('| ' + cols.map(c => r[c]).join(' | ') + ' |');
    lines.push('');
    lines.push('## Main-thread JS by section (baseline, ms/frame)', '');
    const baselines = results.runs.filter(r => r.variant === 'baseline');
    const names = [...new Set(baselines.flatMap(r => Object.keys(r.sections)))].sort();
    lines.push('| section | ' + baselines.map(r => r.scene).join(' | ') + ' |', '|---|' + baselines.map(() => '---:').join('|') + '|');
    for (const n of names) lines.push(`| ${n} | ` + baselines.map(r => (r.sections[n] || 0).toFixed(3)).join(' | ') + ' |');
    lines.push('');
    for (const [scene, p] of Object.entries(profiles)) {
        lines.push(`## CPU profile: ${scene} (main thread ${p.busyPct}% busy)`, '');
        lines.push('| self ms | % busy | function |', '|---:|---:|---|');
        for (const f of p.functions.slice(0, 15)) lines.push(`| ${f.ms} | ${f.pctOfBusy} | ${f.name} |`);
        lines.push('');
    }
    return lines.join('\n');
}

function costTable(results) {
    const base = {};
    for (const r of results.runs) if (r.variant === 'baseline') base[r.scene] = r;
    return results.runs.map(r => {
        const b = base[r.scene];
        const diff = r.variant !== 'baseline' && b;
        return {
            scene: r.scene, variant: r.variant, fps: r.fps.toFixed(1),
            'frame p50': r.dtP50.toFixed(2), 'frame p95': r.dtP95.toFixed(2), 'slow %': r.slowPct.toFixed(1),
            'JS ms': r.jsMean.toFixed(2),
            '± ms': (r.noise || 0).toFixed(2),
            'saves ms': diff ? (b.dtMean - r.dtMean).toFixed(2) : '',
            'saves JS': diff ? (b.jsMean - r.jsMean).toFixed(2) : ''
        };
    });
}

// --- Main ---
(async () => {
    const server = await startServer();
    const port = server.address().port;
    const browser = await launch();
    let cdp;
    try {
        cdp = await connect(browser.ws);
        const {targetId} = await cdp.send('Target.createTarget', {url: `http://127.0.0.1:${port}/?profile`});
        const {sessionId} = await cdp.send('Target.attachToTarget', {targetId, flatten: true});
        const send = (m, p) => cdp.send(m, p, sessionId);
        await send('Page.enable');
        await send('Runtime.enable');
        if (emulatePixel) {
            await send('Emulation.setDeviceMetricsOverride', {width:411, height:809, deviceScaleFactor:2.625, mobile:true});
            await send('Emulation.setTouchEmulationEnabled', {enabled:true});
            await send('Page.navigate', {url: `http://127.0.0.1:${port}/`});
        }
        cdp.on(msg => {
            if (msg.method === 'Runtime.exceptionThrown') console.error('page error:', msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
        });
        if (cpu > 1) await send('Emulation.setCPUThrottlingRate', {rate: cpu});
        await send('Target.activateTarget', {targetId});

        const evaluate = async expr => {
            const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true});
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
            return r.result.value;
        };
        // Wait for the game and its images to be ready.
        for (let i = 0; i < 100; i++) {
            if (await evaluate(`document.readyState === 'complete' && !!(window.Game && Game.Controller && ${emulatePixel ? 'Game.handheld()' : 'Game.Perf.enabled'})`)) break;
            await sleep(100);
        }
        await sleep(2000);
        if (opt('cloud-bench', false)) {
            fs.mkdirSync(outDir, {recursive: true});
            await require('./profile-clouds').run(evaluate, path.join(outDir,label+'.json'));
            return;
        }
        if (opt('measure-shadow-changes', false)) {
            await evaluate(require('./profile-shadow-day') + '\n;0');
            await evaluate("Game.Perf.setupScene('day'); 0");
            const schedule = await evaluate('Game.Shadows.measureDay()');
            fs.mkdirSync(outDir, {recursive: true});
            fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(schedule));
            return;
        }
        if (opt('route-layers', false)) {
            fs.mkdirSync(outDir, {recursive: true});
            const results = await require('./sleep-frames').compareLayers(evaluate);
            fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify(results, null, 2));
            return;
        }
        if (opt('profile-route', false) || cameraSweep) {
            fs.mkdirSync(outDir, {recursive: true});
            await require('./profile-route')(send, cdp.on, evaluate, path.join(outDir, label), cameraSweep, opt('shadow-source', null));
            return;
        }
        if (opt('sleep-weather', false)) {
            const results = await require('./sleep-frames').run(evaluate, Number(opt('runs', 4)));
            const env = await evaluate('({userAgent:navigator.userAgent, viewport:[innerWidth,innerHeight], dpr:devicePixelRatio})');
            fs.mkdirSync(outDir, {recursive: true});
            fs.writeFileSync(path.join(outDir, label + '.json'), JSON.stringify({env, cpu, gpu, vsync, results}, null, 2));
            return;
        }
        const sceneList = scenes ? JSON.stringify(String(scenes).split(',')) : 'undefined';
        console.log(`Profiling (${label}) in`, await evaluate('Game.Perf.bench.length >= 0 && navigator.userAgent.match(/(Chrome|Edg)\\/[\\d.]+/)[0]'));

        if (shots) {
            fs.mkdirSync(outDir, {recursive: true});
            for (const name of scenes ? String(scenes).split(',') : await evaluate('Game.Perf.scenes.map(s => s.name)')) {
                await evaluate(`window.__teardown = Game.Perf.setupScene('${name}')`);
                await sleep(name === 'slide' ? 250 : 1500);
                const {data} = await send('Page.captureScreenshot', {format: 'png'});
                fs.writeFileSync(path.join(outDir, `shot-${name}.png`), Buffer.from(data, 'base64'));
                await evaluate('window.__teardown()');
            }
            console.log('Screenshots in', outDir);
            return;
        }

        const profiles = {};
        if (cpuProfile) {
            await send('Profiler.enable');
            await send('Profiler.setSamplingInterval', {interval: 200});
            const names = scenes ? String(scenes).split(',') : await evaluate('Game.Perf.scenes.map(s => s.name)');
            for (const name of names) {
                process.stdout.write(`  cpu profile: ${name}\n`);
                await send('Profiler.start');
                await evaluate(`Game.Perf.bench({scenes: ['${name}'], variants: 'baseline', rounds: 1, seconds: ${seconds}, warmup: 1000})`);
                const {profile} = await send('Profiler.stop');
                profiles[name] = summarizeProfile(profile);
                fs.mkdirSync(outDir, {recursive: true});
                fs.writeFileSync(path.join(outDir, `${label}-${name}.cpuprofile`), JSON.stringify(profile));
            }
            await send('Profiler.disable');
        }

        console.log('  benchmark...');
        const results = await evaluate(`Game.Perf.bench({scenes: ${sceneList}, seconds: ${seconds}${quick ? ", variants: 'baseline'" : ''}})`);
        results.cpuThrottle = cpu;
        results.gpuMode = gpu;
        results.vsync = vsync;
        results.profiles = profiles;

        fs.mkdirSync(outDir, {recursive: true});
        fs.writeFileSync(path.join(outDir, `${label}.json`), JSON.stringify(results, null, 1));
        const md = report(results, profiles);
        fs.writeFileSync(path.join(outDir, `${label}.md`), md);
        console.table(costTable(results));
        console.log(`\nWrote ${path.join(outDir, label + '.md')} (and .json${cpuProfile ? ', .cpuprofile files' : ''})`);
    } finally {
        if (cdp) { try { await cdp.send('Browser.close'); } catch (e) { /* already gone */ } cdp.close(); }
        browser.proc.kill();
        server.close();
        await sleep(500);
        try { fs.rmSync(browser.profileDir, {recursive: true, force: true}); } catch (e) { /* locked; leave it */ }
    }
})().catch(err => {
    console.error(err);
    process.exit(1);
});
