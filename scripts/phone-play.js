/**
 * Play the game on a phone and time every frame, through Chrome's DevTools
 * protocol over adb. It plays with touches on the on-screen stick, the way a
 * person does, and labels each frame by what was on screen.
 *
 *   node scripts/phone-play.js [options]
 *
 *   --runs N         playthroughs (default 2); each reloads the page first
 *   --sleep-weather  compare rendered sleep and morning with weather preparation on/off
 *   --profile-route  capture a CPU profile and trace of the active sleep/weather route
 *   --route-layers   compare the active route with shadows or cloud masks disabled
 *   --cloud-bench    compare JS, Wasm and world-space cloud caching on the active route
 *   --camera-sweep   profile a continuous walk covering the entire seeded area
 *   --port N         local port for the phone's DevTools (default 9223)
 *   --serial S       adb device (default: adb's only device)
 *   --no-reload      play in the page as it is (no cache-bypassing reload)
 *   --trace          also record a Chrome trace of each run's walk, written to
 *                    perf-results/ (open it at https://ui.perfetto.dev)
 *   --busy           how busy the phone is, which is what heats it: from a light
 *                    trace of the walk and of the dungeon, the ms per second each
 *                    thread spends in tasks (renderer main, its compositor, GPU
 *                    main, viz compositor), wall and CPU. The fps cap hides work
 *                    that this shows. Adds an idle leg (standing still, IDLE_MS)
 *                    after each walk, and the frames the game drew per second.
 *   --url U          play the game at U (the tab is sent there first), e.g. a
 *                    second server with the code to compare against
 *   --label NAME     name for the results file (default phone)
 *   --off a,b        turn Game.Perf features off for the run (Game.Perf.FEATURES)
 *   --eval JS        run this in the page after the seeded game starts (an A/B switch)
 *   --cool C         before each run, wait until the phone's skin is at most C
 *                    degrees (default 38.5; its thermal status goes up at 39).
 *                    0: don't wait
 *
 * Before running: the phone on Wi-Fi debugging with adb connected (`adb
 * devices` lists it), `npm start` on this PC, and the game open in Chrome on
 * the phone at http://<this PC's LAN address>:8080/, in front, screen on, in
 * the handheld layout (one tap on the screen brings it back if it's gone).
 *
 * Results: a table per run, and perf-results/<label>-<time>.json.
 *
 * Every playthrough is the same: a seeded new game (summer noon, clear, the
 * clock set back to noon before each leg), a walk around the overworld across screen
 * edges, the stairs into the first dungeon, and a walk there (its monsters
 * cleared first). No fights anywhere: setupScene stops battles from starting,
 * and monsters and animals are cleared before each leg. Nothing is saved:
 * setupScene turns saving off, so the run saved on the phone is kept.
 *
 * The overworld walk is in legs, each across a screen edge on open ground.
 * Before a leg, with the recorder paused, the player is put at the start of a
 * row (or column) that is clear out to the edge on this screen and on the
 * next one past it (peeked at, then forgotten, so it is still generated
 * during the slide, as in play); then the stick is held until they're a few
 * steps into the next screen. No trees on the way, so no forests.
 *
 * Kept representative on purpose:
 *  - Touch only. Never key events: a keydown is a real keyboard to the game
 *    (src/core/globals.js), and it drops the handheld layout (no controls, no turn
 *    when the phone is upright), so the run would measure another layout.
 *  - The layout and the shader canvas size are read before and after; a run
 *    where they changed is flagged.
 *  - Not ?profile: its panel covers the stick and costs frame time.
 *  - Frames are labelled by what was on screen, not by the leg of the route:
 *    walking into a tree zooms into a forest (and again inside it), and a
 *    dungeon monster can start a fight. Those get their own rows (forest,
 *    battle) instead of mixing into overworld or dungeon.
 *  - A "found an item" notice stops walking; it's closed with A.
 */
const {execFileSync, spawn} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const argv = process.argv.slice(2);
const opt = (name, fallback) => {
    const i = argv.indexOf('--' + name);
    if (i === -1) return fallback;
    const next = argv[i + 1];
    return next === undefined || next.startsWith('--') ? true : next;
};
const runs = Number(opt('runs', 2));
const port = Number(opt('port', 9223));
const serial = opt('serial', null);
const reload = !opt('no-reload', false);
const trace = !!opt('trace', false);
const busy = !!opt('busy', false);
const gameUrl = typeof opt('url', '') === 'string' ? opt('url', '') : '';
const label = opt('label', 'phone');
const setup = typeof opt('eval', '') === 'string' ? opt('eval', '') : '';
const off = typeof opt('off', '') === 'string' ? opt('off', '').split(',').filter(Boolean) : [];
const cool = Number(opt('cool', 38.5));
const outDir = path.resolve(__dirname, '..', 'perf-results');

// The overworld walk: legs across screen edges, each the first of these
// directions (from the next one round) that has a clear way across.
const OVERWORLD_DIRECTIONS = ['right', 'down', 'left', 'up'];
const OVERWORLD_LEGS = 10;
// How many steps of a leg to take on each side of the edge, at most.
const LEG_STEPS = 9;
const DUNGEON_ROUTE = [['right', 2000], ['down', 2000], ['left', 2000], ['up', 2000]];
// --busy: how long to stand still after each walk (no touch, nothing moving
// but the scenery), where drawing only what changed saves the most.
const IDLE_MS = 20000;
// Frames the game drew (Game.Frame.drawn, where the page has it).
// (Game is a const of the page's scripts, not a property of window.)
const DRAWN = `typeof Game !== 'undefined' && Game.Frame ? Game.Frame.drawn : 0`;

// --- adb ---
function findAdb() {
    const candidates = [process.env.ADB,
        path.join(os.homedir(), 'AppData/Local/Microsoft/WinGet/Packages/Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe/platform-tools/adb.exe')];
    for (const c of candidates) if (c && fs.existsSync(c)) return c;
    return 'adb';
}
function adb(args, opts) {
    return execFileSync(findAdb(), (serial ? ['-s', serial] : []).concat(args), opts);
}
// The GPU's clock (MHz), sampled 10 times a second from start until the
// returned stop() (which resolves to the average). Mali's governor raises the
// clock with the load, and the power with it, so this follows the work the
// GPU itself does (the shader's pixels), which no Chrome thread's busy time
// shows. null if the phone doesn't let it be read.
const GPU_FREQ = '/sys/devices/platform/1c500000.mali/cur_freq';
function sampleGpuClock() {
    const child = spawn(findAdb(), (serial ? ['-s', serial] : []).concat(['shell',
        `while true; do cat ${GPU_FREQ} || exit; sleep 0.1; done`]), {stdio: ['ignore', 'pipe', 'ignore']});
    let text = '';
    child.stdout.on('data', d => { text += d; });
    const exited = new Promise(r => child.on('exit', r));
    return async () => {
        child.kill();
        await exited;
        const khz = text.split(/\s+/).map(Number).filter(n => n > 0);
        return khz.length ? Math.round(khz.reduce((a, b) => a + b, 0) / khz.length / 1000) : null;
    };
}

function forward() {
    adb(['forward', 'tcp:' + port, 'localabstract:chrome_devtools_remote'], {stdio: 'inherit'});
}
// The phone's skin temperature now (degrees C) and its thermal status (0
// none, 1 light throttling, ...). A hot phone throttles and drops frames
// whatever the game does, so runs are only comparable at like temperatures.
function thermal() {
    const out = adb(['shell', 'dumpsys', 'thermalservice'], {encoding: 'utf8'});
    const live = out.slice(out.indexOf('Current temperatures from HAL'));
    const skin = /mValue=([\d.]+), mType=3, mName=VIRTUAL-SKIN/.exec(live);
    const status = /Thermal Status: (\d)/.exec(out);
    return {skin: skin ? +(+skin[1]).toFixed(1) : null, status: status ? +status[1] : null};
}
// Waits for the phone to cool. Gives up after 10 minutes: on the charger it
// may not get there. (Not with the tab frozen over DevTools: unfreezing it
// left the page "hidden" and black until it was switched away from and back.)
async function coolDown(cdp) {
    if (!cool) return;
    let t = thermal();
    if (t.skin === null || t.skin <= cool) return;
    process.stdout.write(`Cooling: skin ${t.skin} C, waiting for ${cool}`);
    const giveUp = Date.now() + 10 * 60000;
    while (t.skin > cool && Date.now() < giveUp) {
        await sleep(20000);
        t = thermal();
        process.stdout.write(` ${t.skin}`);
    }
    console.log(t.skin > cool ? ' (gave up)' : '');
}

// --- DevTools ---
async function findGameTab() {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    // With --url, any page on that host is the game (on another port, from
    // an earlier comparison run); the user's own tabs are elsewhere.
    const host = gameUrl ? new URL(gameUrl).hostname : null;
    const onHost = url => { try { return new URL(url).hostname === host; } catch (e) { return false; } };
    const tabs = (await res.json()).filter(t => t.type === 'page' && (/:8080\//.test(t.url) || (host && onHost(t.url))));
    if (!tabs.length) throw new Error('No game tab (a page on port 8080' + (host ? ' or on ' + host : '') + ') open in Chrome on the phone.');
    if (tabs.length > 1) console.warn('Several game tabs; using the first:', tabs[0].url);
    return tabs[0];
}

function connect(tab) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(tab.webSocketDebuggerUrl);
        let n = 0;
        const pending = {};
        const listeners = [];
        ws.onmessage = e => {
            const m = JSON.parse(e.data);
            if (m.id && pending[m.id]) {
                const {res, rej} = pending[m.id];
                delete pending[m.id];
                if (m.error) rej(new Error(m.error.message)); else res(m.result);
            } else if (m.method) for (const l of listeners) l(m);
        };
        ws.onerror = reject;
        ws.onopen = () => resolve({
            send(method, params = {}) {
                return new Promise((res, rej) => { const i = ++n; pending[i] = {res, rej}; ws.send(JSON.stringify({id: i, method, params})); });
            },
            async eval(expression) {
                const r = await this.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true});
                if (r.exceptionDetails) throw new Error('In the page: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
                return r.result.value;
            },
            on(fn) { listeners.push(fn); },
            close() { ws.close(); }
        });
    });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// --- In the page ---
const LAYOUT = `[document.documentElement.className, crtShaderCanvas.width, crtShaderCanvas.height, crtScreen.className].join(' ')`;

// Where the stick's touch area is, and each direction as a screen vector (the
// controller is turned a quarter when the phone is upright).
const GEOMETRY = `(() => {
    const shell = document.querySelector('.handheld');
    const pane = document.querySelector('.left-pane').getBoundingClientRect();
    const a = document.querySelector('[data-control="A"]').getBoundingClientRect();
    const t = getComputedStyle(shell).transform;
    const m = !t || t === 'none' ? new DOMMatrix() : new DOMMatrix(t);
    const v = (x, y) => [m.a * x + m.c * y, m.b * x + m.d * y];
    return {cx: pane.left + pane.width / 2, cy: pane.top + pane.height / 2, a: [a.left + a.width / 2, a.top + a.height / 2],
        right: v(1, 0), down: v(0, 1), left: v(-1, 0), up: v(0, -1)};
})()`;

// Times every frame, labelled by what's on screen.
const RECORDER = `(() => {
    const S = Game.Screens;
    const what = () => {
        if (S.has('battle')) return 'battle';
        if (S.name() === 'notice') return 'notice';
        if (Game.Stairs.active()) return 'stairs';
        if (Game.Slide.active()) return 'slide';
        if (!Game.Areas.outdoors()) return 'dungeon';
        if (Game.Chunks.atShore()) return 'shore';
        return Game.Areas.depth() > 0 ? 'forest' : 'overworld';
    };
    const rec = window.__phonePlay = {frames: [], on: false, slides: 0, forests: 0, battles: 0, maxDepth: 0};
    let last = performance.now(), prev = '', depth = Game.Areas.depth();
    (function frame(t) {
        if (rec.on) {
            const now = what();
            if (now !== prev) {
                if (now === 'slide') rec.slides++;
                if (now === 'battle') rec.battles++;
            }
            const d = Game.Areas.depth();
            if (d > depth) rec.forests++;    // into a forest (or a shore), or deeper
            depth = d;
            rec.maxDepth = Math.max(rec.maxDepth, d);
            const v = Game.Camera.view();
            rec.frames.push([now, t - last, v ? v.left : null, v ? v.top : null]);
            prev = now;
        }
        last = t;
        requestAnimationFrame(frame);
    })(last);
    return 0;
})()`;

const planLeg = require('./overworld-leg');
// Monsters and animals out of the way (setupScene already stops any fight).
const CLEAR_FOES = `Game.ECS.getEntitiesWith(['ai']).forEach(e => Game.ECS.destroyEntity(e)), 0`;
// Back to noon before each leg. Each step still moves the clock 5 minutes
// (and the sun and its shadows with it, as in play), but a whole walk would
// otherwise run from noon to past midnight: dusk light, night sounds loading,
// night animals.
const NOON = `Game.state.timeMinutes = 12 * 60, 0`;
const PLAN_LEG = (dir, most) => `(${planLeg})(${JSON.stringify(dir)}, ${most})`;

// Besides frame times, how smoothly the camera moved, per screen kind:
// camMoving: frames where the view moved; camStall: frames where it stood
// still between two that moved (a hitch mid-walk); camUneven: moving frames
// whose move was over 1.5x or under half the median move (a jump or a crawl).
const SUMMARY = `(() => {
    const rec = window.__phonePlay, by = {}, cam = {};
    for (const [what, dt] of rec.frames) (by[what] = by[what] || []).push(dt);
    const F = rec.frames, move = i => i > 0 && F[i][2] !== null && F[i - 1][2] !== null && F[i][0] === F[i - 1][0]
        ? Math.hypot(F[i][2] - F[i - 1][2], F[i][3] - F[i - 1][3]) : null;
    const moves = F.map((_, i) => move(i));
    for (let i = 1; i < F.length - 1; i++) {
        const c = cam[F[i][0]] = cam[F[i][0]] || {moving: 0, stall: 0, uneven: 0, list: []};
        if (moves[i] > 0) { c.moving++; c.list.push(moves[i]); }
        else if (moves[i] === 0 && moves[i - 1] > 0 && moves[i + 1] > 0) c.stall++;
    }
    for (const what in cam) {
        const c = cam[what], sorted = c.list.slice().sort((a, b) => a - b), med = sorted[sorted.length >> 1];
        c.uneven = c.list.filter(m => m > med * 1.5 || m < med * 0.5).length;
        c.median = med ? +med.toFixed(2) : 0;
        delete c.list;
    }
    const out = {};
    for (const what in by) {
        const g = by[what].slice().sort((a, b) => a - b), total = g.reduce((a, b) => a + b, 0);
        out[what] = {seconds: +(total / 1000).toFixed(1), fps: +(g.length * 1000 / total).toFixed(1),
            p95: +g[Math.floor(g.length * 0.95)].toFixed(1), over20: g.filter(x => x > 20).length,
            over34: g.filter(x => x > 34).length, max: +g[g.length - 1].toFixed(1)};
        const c = cam[what];
        if (c && c.moving) Object.assign(out[what], {camMoving: c.moving, camStall: c.stall, camUneven: c.uneven, camMedianPx: c.median});
    }
    // Every frame, compact: what was on screen (first letter) and ms.
    const raw = rec.frames.map(f => f[0][0] + Math.round(f[1]));
    return {byScreen: out, raw, slides: rec.slides, forests: rec.forests, battles: rec.battles, maxDepth: rec.maxDepth};
})()`;

// --- Touch ---
async function touch(cdp, type, points) {
    await cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points});
}
async function tapA(cdp, geo) {
    await touch(cdp, 'touchStart', [{x: geo.a[0], y: geo.a[1], id: 2}]);
    await sleep(80);
    await touch(cdp, 'touchEnd', []);
    await sleep(400);
}
// Hold the stick toward dir for ms; a notice popup is closed with A on the way.
async function hold(cdp, geo, dir, ms, stats) {
    const [vx, vy] = geo[dir];
    const at = k => [{x: geo.cx + vx * k, y: geo.cy + vy * k, id: 1}];
    const press = async () => {
        await touch(cdp, 'touchStart', at(0));
        for (const k of [8, 16, 24, 30]) { await sleep(16); await touch(cdp, 'touchMove', at(k)); }
    };
    const lift = async () => { await touch(cdp, 'touchEnd', []); await sleep(150); };
    await press();
    const end = Date.now() + ms;
    while (Date.now() < end) {
        await sleep(300);
        if (await cdp.eval('Game.Screens.name()') === 'notice') {
            stats.notices++;
            await lift();
            for (let i = 0; i < 5 && await cdp.eval('Game.Screens.name()') === 'notice'; i++) await tapA(cdp, geo);
            await press();
        }
    }
    await lift();
}

// Walk one planned leg: hold the stick toward dir until the player reaches
// leg's end tile (or a notice, a forest or a timeout stops them).
async function walkLeg(cdp, geo, dir, leg, stats) {
    const [vx, vy] = geo[dir];
    const at = k => [{x: geo.cx + vx * k, y: geo.cy + vy * k, id: 1}];
    await touch(cdp, 'touchStart', at(0));
    for (const k of [8, 16, 24, 30]) { await sleep(16); await touch(cdp, 'touchMove', at(k)); }
    const horizontal = dir === 'left' || dir === 'right', sign = dir === 'right' || dir === 'down' ? 1 : -1;
    const deadline = Date.now() + leg.steps * 300 + 2000;
    let why = 'timeout';
    while (Date.now() < deadline) {
        await sleep(60);
        const s = await cdp.eval(`(() => { const p = Game.ECS.getComponent(Game.world.playerEid, 'position'), s = Game.world.overworldSection;
            return {x: p.x, y: p.y, sx: s.x, sy: s.y, screen: Game.Screens.name(), depth: Game.Areas.depth()}; })()`);
        if (s.screen === 'notice') { why = 'notice'; stats.notices++; break; }
        if (s.depth > 0) { why = 'forest'; break; }
        if (s.sx === leg.section.x && s.sy === leg.section.y &&
            sign * ((horizontal ? s.x : s.y) - (horizontal ? leg.x : leg.y)) >= 0) { why = 'done'; break; }
    }
    await touch(cdp, 'touchEnd', []);
    await sleep(300);
    if (why === 'notice') for (let i = 0; i < 5 && await cdp.eval('Game.Screens.name()') === 'notice'; i++) await tapA(cdp, geo);
    return why;
}

// --- Tracing ---
// Enough for frames, main-thread tasks and the GPU thread; 'blink' and
// 'v8.execute' as well made a 20 s trace about 250 MB.
const FULL_TRACE = ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
    'cc', 'gpu', 'viz', 'toplevel', 'disabled-by-default-gpu.service'];
// Just the top-level tasks of every thread, for --busy: light, so the
// tracing itself adds little to what it measures.
const BUSY_TRACE = ['toplevel'];

async function startTrace(cdp, categories = FULL_TRACE) {
    const events = [];
    let done = null, active = true;
    cdp.on(m => {
        if (!active) return;
        if (m.method === 'Tracing.dataCollected') events.push(...m.params.value);
        if (m.method === 'Tracing.tracingComplete' && done) { active = false; done(); }
    });
    await cdp.send('Tracing.start', {transferMode: 'ReportEvents', traceConfig: {includedCategories: categories}});
    const stopClock = sampleGpuClock();
    /** Stop; write the trace to `file` if given; the events (and events.gpuMHz: the GPU's average clock). */
    return async file => {
        const finished = new Promise(r => { done = r; });
        await cdp.send('Tracing.end');
        await finished;
        events.gpuMHz = await stopClock();
        if (file) fs.writeFileSync(file, JSON.stringify({traceEvents: events}));
        return events;
    };
}

// Threads that do the game's work, by their trace names. The renderer ones
// are the busiest renderer's (the game tab's; others are idle tabs).
const BUSY_THREADS = {
    CrRendererMain: 'renderer main (JS, canvas)',
    Compositor: 'renderer compositor',
    CrGpuMain: 'GPU main (draws the canvas)',
    VizCompositorThread: 'viz compositor'
};

/** Busy time while standing still for IDLE_MS, and the frames drawn per second. */
async function idleBusy(cdp) {
    await sleep(1500);      // the last step's glide and the camera settle
    const stop = await startTrace(cdp, BUSY_TRACE);
    const drawn = await cdp.eval(DRAWN), at = Date.now();
    await sleep(IDLE_MS);
    const drew = await cdp.eval(DRAWN) - drawn, seconds = (Date.now() - at) / 1000;
    const out = busyFromTrace(await stop());
    out.drawnPerSecond = Math.round(drew / seconds * 10) / 10;
    return out;
}

/**
 * Busy ms per second of each of BUSY_THREADS over a trace: the time inside
 * top-level tasks (nested ones counted once), on the wall clock and in CPU
 * time (where the trace has thread times). The span is the trace's.
 */
function busyFromTrace(events) {
    const names = new Map();
    for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') names.set(e.pid + ':' + e.tid, e.args.name);
    const tasks = new Map();
    let first = Infinity, last = -Infinity;
    for (const e of events) {
        if (e.ph !== 'X' || !e.dur || !(e.cat || '').includes('toplevel')) continue;
        const key = e.pid + ':' + e.tid;
        if (!BUSY_THREADS[names.get(key)]) continue;
        if (!tasks.has(key)) tasks.set(key, []);
        tasks.get(key).push(e);
        first = Math.min(first, e.ts);
        last = Math.max(last, e.ts + e.dur);
    }
    const seconds = (last - first) / 1e6;
    const byName = {};
    for (const [key, list] of tasks) {
        list.sort((a, b) => a.ts - b.ts);
        let wall = 0, cpu = 0, timed = 0, end = -Infinity;
        for (const e of list) {
            if (e.ts >= end) {
                // Outermost task.
                wall += e.dur;
                if (e.tdur !== undefined) { cpu += e.tdur; timed++; }
                end = e.ts + e.dur;
            } else if (e.ts + e.dur > end) {
                wall += e.ts + e.dur - end;
                end = e.ts + e.dur;
            }
        }
        const name = names.get(key);
        const row = {wall: wall / 1000 / seconds, cpu: timed ? cpu / 1000 / seconds : null};
        // Several renderers: keep the busiest (the game's).
        if (!byName[name] || byName[name].wall < row.wall) byName[name] = row;
    }
    const out = {seconds: Math.round(seconds * 10) / 10, gpuMHz: events.gpuMHz ?? null};
    for (const name in BUSY_THREADS) {
        const row = byName[name];
        out[BUSY_THREADS[name]] = row ? {wallMsPerS: Math.round(row.wall * 10) / 10, cpuMsPerS: row.cpu === null ? null : Math.round(row.cpu * 10) / 10} : null;
    }
    return out;
}

// --- One playthrough ---
async function play(cdp, run, stamp) {
    await coolDown(cdp);
    const heatBefore = thermal();
    if (reload) {
        await cdp.send('Page.reload', {ignoreCache: true});
        await sleep(9000);
    }
    const before = await cdp.eval(LAYOUT);
    if (!before.startsWith('touch-layout')) throw new Error('The phone is not in the handheld layout (tap its screen once): ' + before);
    const geo = await cdp.eval(GEOMETRY);
    await cdp.eval(RECORDER);
    await cdp.eval(`Game.Perf.setupScene('day'), 0`);
    if (setup) console.log('  eval:', JSON.stringify(await cdp.eval(`(${setup})`)));
    // A tap on the middle of the stick (no direction, so no step), as a
    // player taps the title screen: the browser only lets a page start sound
    // once a touch ends, and the walk's first touch is held for a whole leg.
    await touch(cdp, 'touchStart', [{x: geo.cx, y: geo.cy, id: 1}]);
    await sleep(80);
    await touch(cdp, 'touchEnd', []);
    if (off.length) await cdp.eval(`Game.Perf.set(${JSON.stringify(Object.fromEntries(off.map(f => [f, true])))}), 0`);
    await sleep(1500);
    const stats = {notices: 0, legs: []};

    const stopTrace = trace || busy ? await startTrace(cdp, trace ? FULL_TRACE : BUSY_TRACE) : null;
    let turn = 0;
    for (let n = 0; n < OVERWORLD_LEGS; n++) {
        let dir = null, leg = null;
        await cdp.eval(NOON);
        await cdp.eval(CLEAR_FOES);
        for (let i = 0; i < OVERWORLD_DIRECTIONS.length && !leg; i++) {
            dir = OVERWORLD_DIRECTIONS[(turn + i) % OVERWORLD_DIRECTIONS.length];
            leg = await cdp.eval(PLAN_LEG(dir, LEG_STEPS));
            if (leg) turn += i + 1;
        }
        if (!leg) { stats.legs.push('stuck'); break; }
        await sleep(400);    // the jump to the leg's start, unrecorded
        await cdp.eval('window.__phonePlay.on = true');
        stats.legs.push(dir[0] + leg.steps + (await walkLeg(cdp, geo, dir, leg, stats) === 'done' ? '' : '!'));
        await cdp.eval('window.__phonePlay.on = false');
    }
    if (stopTrace) {
        const file = trace ? path.join(outDir, `${label}-${stamp}-run${run}-walk.trace.json`) : null;
        const events = await stopTrace(file);
        if (file) stats.trace = file;
        if (busy) stats.busy = {overworld: busyFromTrace(events)};
    }
    if (busy) {
        await cdp.eval(NOON);
        await cdp.eval(CLEAR_FOES);
        stats.busy.overworldIdle = await idleBusy(cdp);
    }
    // Into the dungeon by its own stairs (the fade), wherever the walk ended.
    await cdp.eval('window.__phonePlay.on = true');
    await cdp.eval('Game.Stairs.take(() => Game.Dungeons.enter()), 0');
    await sleep(2500);
    // No battles in the numbers: the floor's monsters go before the walk.
    await cdp.eval(CLEAR_FOES);
    const stopBusy = busy ? await startTrace(cdp, BUSY_TRACE) : null;
    for (const [dir, ms] of DUNGEON_ROUTE) await hold(cdp, geo, dir, ms, stats);
    if (stopBusy) stats.busy.dungeon = busyFromTrace(await stopBusy());
    if (busy) stats.busy.dungeonIdle = await idleBusy(cdp);
    await cdp.eval('window.__phonePlay.on = false');

    const after = await cdp.eval(LAYOUT);
    stats.thermal = {before: heatBefore, after: thermal()};
    const summary = await cdp.eval(SUMMARY);
    return Object.assign({run, layoutBefore: before, layoutAfter: after, layoutHeld: before === after}, stats, summary);
}

(async () => {
    forward();
    const tab = await findGameTab();
    const cdp = await connect(tab);
    await cdp.send('Page.bringToFront');
    await sleep(1000);
    if (gameUrl && !tab.url.startsWith(gameUrl)) {
        await cdp.send('Page.navigate', {url: gameUrl});
        await sleep(9000);
        tab.url = gameUrl;
    }
    fs.mkdirSync(outDir, {recursive: true});
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const env = await cdp.eval(`({userAgent: navigator.userAgent, dpr: devicePixelRatio, viewport: innerWidth + 'x' + innerHeight})`);
    console.log(`${tab.url} | ${env.viewport} @${env.dpr}x`);
    if (opt('sleep-weather', false) || opt('profile-route', false) || opt('route-layers', false) || opt('camera-sweep', false) || opt('cloud-bench', false)) {
        try {
            await cdp.send('Page.reload', {ignoreCache: true});
            await sleep(3000);
            const before = async () => {
                await coolDown(cdp);
                const layout = await cdp.eval(LAYOUT);
                if (!layout.startsWith('touch-layout')) throw new Error('Missing handheld layout: ' + layout);
                return {layout, thermal: thermal()};
            };
            const after = async start => {
                if (await cdp.eval(LAYOUT) !== start.layout) throw new Error('Handheld layout changed');
                return {layout: start.layout, thermal: {before: start.thermal, after: thermal()}};
            };
            if (opt('cloud-bench', false)) {
                await require('./profile-clouds').run(expr=>cdp.eval(expr),path.join(outDir,label+'-'+stamp+'.json'),before,after);
                return;
            }
            if (opt('profile-route', false) || opt('camera-sweep', false)) {
                const start = await before();
                const prefix = path.join(outDir, label + '-' + stamp);
                await require('./profile-route')(cdp.send, cdp.on, expr => cdp.eval(expr), prefix,
                    !!opt('camera-sweep', false), opt('shadow-source', null));
                fs.writeFileSync(prefix + '.env.json', JSON.stringify({env, ...await after(start)}, null, 2));
                return;
            }
            const workload = require('./sleep-frames');
            const results = opt('route-layers', false)
                ? await workload.compareLayers(expr => cdp.eval(expr), before, after)
                : await workload.run(expr => cdp.eval(expr), runs, before, after);
            fs.writeFileSync(path.join(outDir, label + '-' + stamp + '.json'), JSON.stringify({env, results}, null, 2));
        } finally {
            await cdp.send('Page.reload', {ignoreCache: true});
            cdp.close();
        }
        return;
    }
    const results = [];
    for (let run = 1; run <= runs; run++) {
        const r = await play(cdp, run, stamp);
        results.push(r);
        console.log(`\nRun ${run}: layout ${r.layoutHeld ? 'held' : 'CHANGED, discard this run'} (${r.layoutAfter}); ` +
            `${r.slides} slides, ${r.forests} times into a forest or shore (deepest ${r.maxDepth}), ${r.battles} battles, ${r.notices} notices` +
            `\n  skin ${r.thermal.before.skin} -> ${r.thermal.after.skin} C (thermal status ${r.thermal.before.status} -> ${r.thermal.after.status})` +
            `\n  legs (direction, steps; ! = cut short): ${r.legs.join(' ')}` + (off.length ? `\n  off: ${off.join(', ')}` : '') +
            (r.trace ? `\n  trace: ${r.trace}` : ''));
        console.table(r.byScreen);
        if (r.busy) for (const area in r.busy) {
            const {seconds, drawnPerSecond, gpuMHz, ...threads} = r.busy[area];
            console.log(`  busy, ${area} (${seconds} s${drawnPerSecond ? ', ' + drawnPerSecond + ' frames drawn/s' : ''}` +
                `${gpuMHz ? ', GPU clock ' + gpuMHz + ' MHz on average' : ''}), ms per second:`);
            console.table(Object.fromEntries(Object.entries(threads).map(([k, v]) => [k, v || {wallMsPerS: '-', cpuMsPerS: '-'}])));
        }
    }
    const file = path.join(outDir, `${label}-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify({env, url: tab.url, off, eval: setup, results}, null, 1));
    console.log('\nWritten:', file);
    cdp.close();
    // Back to the title screen, so the phone isn't left in the seeded test
    // game, nor with features turned off (?off=) for the measurement.
    if (reload) {
        const again = await connect(tab);
        const shown = new URL(gameUrl || tab.url);
        if (shown.searchParams.has('off')) {
            shown.searchParams.delete('off');
            await again.send('Page.navigate', {url: shown.href});
        } else {
            await again.send('Page.reload', {ignoreCache: true});
        }
        again.close();
    }
})().catch(e => { console.error(e.message || e); process.exit(1); });
