/** =========================
 *  Performance profiler
 *
 *  Off unless the page URL has ?profile or ?bench; then:
 *  - Every frame records the rAF interval and the main-thread time of each
 *    instrumented section (Game.Perf.begin / lap / end in the render code).
 *  - F8 toggles a live overlay (fps, frame times, top sections).
 *  - Game.Perf.skip.<feature> = true turns a feature off, to measure what it
 *    costs (see FEATURES). Game.Perf.set({...}) sets several at once.
 *  - ?bench runs the benchmark: fixed scenes (seeded world, frozen clock,
 *    forced weather), each with the features that matter there turned off one
 *    at a time, and shows a table of the results (also on window.__perfResults,
 *    with a button to download them as JSON). ?benchSeconds=N per run.
 *
 *  Section times are main-thread JavaScript only. Canvas drawing is mostly
 *  done later on the GPU (and the CSS filters entirely so), which never shows
 *  in a section: the frame interval and the "feature off" runs catch that.
 *  ========================= */

Game.Perf = (function() {
    'use strict';

    const params = typeof location !== 'undefined' && typeof URLSearchParams !== 'undefined'
        ? new URLSearchParams(location.search) : {has() { return false; }, get() { return null; }};
    const enabled = params.has('profile') || params.has('bench');
    const now = () => performance.now();

    // Features the benchmark can turn off, with what each one covers.
    const FEATURES = {
        cssFilters: 'CSS filter: blur/brightness/saturate on the screen and canvases, and the flicker animation',
        cssOverlays: 'CSS scanline + vignette overlays, starfield, power LED',
        crt: 'WebGL CRT shader (canvas upload + full-screen pass); the plain canvas shows instead',
        noise: 'TV static canvas (random pixels every frame)',
        shadows: 'Cast shadows of trees and rocks',
        sway: 'Trees bending in the wind (drawn in 4 slices); drawn whole instead',
        clouds: 'Cloud shadows (multiply layer, and fading cast shadows under clouds)',
        grey: 'Overcast colour drain (full-screen saturation blend)',
        fog: 'Fog veil and banks',
        rain: 'Rain, snow and splashes',
        leaves: 'Falling leaves',
        fireflies: 'Fireflies',
        tint: 'Time-of-day tint (full-screen multiply)',
        lighting: 'Dungeon light/vision layer',
        hud: 'HUD and messages'
    };

    const skip = {};
    for (const name in FEATURES) skip[name] = false;
    // ?off=crt,shadows: those features off from the start, without the
    // profiler (which draws every frame): what each costs, measured on a phone.
    const offAtStart = (params.get('off') || '').split(',').filter(name => name in skip);
    for (const name of offAtStart) skip[name] = true;

    // --- Frame accounting ---
    const MAX_FRAMES = 4000;
    let frames = [];           // closed frames: {dt, total, s: {section: ms}}
    let current = {s: {}};     // sections recorded since the last frame boundary
    let lastFrameTime = null;
    const listeners = [];

    function add(name, ms) {
        current.s[name] = (current.s[name] || 0) + ms;
    }

    // Registered first (this script runs before any other loop starts), so
    // it runs first every frame: it closes the frame before.
    function frameBoundary(t) {
        if (lastFrameTime !== null) {
            let total = 0;
            for (const name in current.s) if (name.indexOf('.') < 0) total += current.s[name];
            const frame = {dt: t - lastFrameTime, total: total, s: current.s};
            frames.push(frame);
            if (frames.length > MAX_FRAMES) frames.splice(0, frames.length - MAX_FRAMES);
            for (const fn of listeners) fn(frame);
        }
        lastFrameTime = t;
        current = {s: {}};
        requestAnimationFrame(frameBoundary);
    }

    // --- Stats ---
    function percentile(sorted, p) {
        if (!sorted.length) return 0;
        return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    }

    function summarize(list) {
        const dts = list.map(f => f.dt).sort((a, b) => a - b);
        const totals = list.map(f => f.total).sort((a, b) => a - b);
        const span = list.reduce((sum, f) => sum + f.dt, 0);
        const sections = {};
        for (const f of list) for (const name in f.s) sections[name] = (sections[name] || 0) + f.s[name];
        for (const name in sections) sections[name] /= list.length || 1;
        const median = percentile(dts, 0.5);
        return {
            frames: list.length,
            fps: span > 0 ? 1000 * list.length / span : 0,
            dtMean: span / (list.length || 1),
            dtP50: median,
            dtP95: percentile(dts, 0.95),
            dtP99: percentile(dts, 0.99),
            // Frames that took over 1.5x a 60 Hz frame: visible stutter.
            slowPct: 100 * list.filter(f => f.dt > 25).length / (list.length || 1),
            jsMean: totals.reduce((a, b) => a + b, 0) / (totals.length || 1),
            jsP95: percentile(totals, 0.95),
            sections: sections
        };
    }

    // --- CSS and post-processing switches ---
    let cssStyle = null;
    let savedCanvasFilter = null;
    function applyCss() {
        if (typeof document === 'undefined') return;
        if (!cssStyle) {
            cssStyle = document.createElement('style');
            cssStyle.textContent = `
                body.perf-no-css-filters .game-container,
                body.perf-no-css-filters canvas { filter: none !important; animation: none !important; }
                body.perf-no-css-overlays .crt-screen::before,
                body.perf-no-css-overlays .crt-screen::after,
                body.perf-no-css-overlays::before,
                body.perf-no-css-overlays .crt-container::after { display: none !important; animation: none !important; }
            `;
            document.head.appendChild(cssStyle);
        }
        document.body.classList.toggle('perf-no-css-filters', skip.cssFilters);
        document.body.classList.toggle('perf-no-css-overlays', skip.cssOverlays);
        // The game canvas's inline filter (set by crt-shader.js) beats the stylesheet.
        const gameCanvas = document.getElementById('gameCanvas');
        if (gameCanvas) {
            if (skip.cssFilters) {
                if (savedCanvasFilter === null) savedCanvasFilter = gameCanvas.style.filter;
                gameCanvas.style.filter = 'none';
            } else if (savedCanvasFilter !== null) {
                gameCanvas.style.filter = savedCanvasFilter;
                savedCanvasFilter = null;
            }
        }
        const noise = document.getElementById('noiseCanvas');
        if (noise) noise.style.visibility = skip.noise ? 'hidden' : '';
        const shader = document.getElementById('crtShaderCanvas');
        if (shader) shader.style.visibility = skip.crt ? 'hidden' : '';
    }

    if (offAtStart.length) applyCss();

    function set(flags) {
        for (const name in skip) skip[name] = !!(flags && flags[name]);
        applyCss();
    }

    // --- Live overlay (F8) ---
    let overlay = null;
    let overlayTimer = null;
    function toggleOverlay() {
        if (!overlay) {
            overlay = document.createElement('pre');
            overlay.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2000;margin:0;padding:6px 8px;' +
                'background:rgba(0,0,0,0.85);color:#9f9;font:11px monospace;pointer-events:none;white-space:pre';
            document.body.appendChild(overlay);
        }
        if (overlayTimer) {
            clearInterval(overlayTimer);
            overlayTimer = null;
            overlay.style.display = 'none';
            return;
        }
        overlay.style.display = 'block';
        const update = () => {
            const s = summarize(frames.slice(-120));
            const top = Object.entries(s.sections).sort((a, b) => b[1] - a[1]).slice(0, 14);
            const off = Object.keys(skip).filter(k => skip[k]);
            overlay.textContent =
                `fps ${s.fps.toFixed(1)}   frame p50 ${s.dtP50.toFixed(1)} p95 ${s.dtP95.toFixed(1)} ms\n` +
                `main-thread JS ${s.jsMean.toFixed(2)} ms/frame (p95 ${s.jsP95.toFixed(2)})\n` +
                `canvases made ${canvasesMade}\n` +
                (off.length ? `off: ${off.join(', ')}\n` : '') +
                top.map(([k, v]) => `${k.padEnd(22)} ${v.toFixed(3)}`).join('\n');
        };
        update();
        overlayTimer = setInterval(update, 500);
    }

    // --- Seeded Math.random, so every run of the benchmark sees the same world ---
    let savedRandom = null;
    function seedRandom(seed) {
        if (!savedRandom) savedRandom = Math.random;
        let s = seed >>> 0;
        Math.random = function() {   // mulberry32
            s = (s + 0x6D2B79F5) >>> 0;
            let t = s;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }
    function restoreRandom() {
        if (savedRandom) Math.random = savedRandom;
        savedRandom = null;
    }

    // --- Benchmark scenes ---
    function dayOf(month, day) {
        // The first such date on or after game day 0 (read here: astro.js loads after this file).
        const START = Game.Astro.START_DATE;
        const START_DATE = Date.UTC(START.year, START.month - 1, START.day);
        let year = START.year;
        let d = Math.round((Date.UTC(year, month - 1, day) - START_DATE) / 86400000);
        if (d < 0) d = Math.round((Date.UTC(year + 1, month - 1, day) - START_DATE) / 86400000);
        return d;
    }

    function setWeather(w) {
        const W = Game.Weather;
        W.force = w.force === undefined ? null : w.force;
        W.forceCover = w.cover === undefined ? null : w.cover;
        W.forceSnow = w.snow === undefined ? null : w.snow;
        W.forceFog = w.fog === undefined ? null : w.fog;
    }

    let savedTick = null;
    let savedBegin = null;
    function newGame(seed) {
        seedRandom(seed);
        // Never save: a bench game would replace the player's run. Saving
        // stays off for the rest of the tab (a reload brings it back), so a
        // scene left running after the bench isn't saved either.
        Game.Save.useStore(null);
        Game.Controller.initGame();
        // Freeze the clock: the same light all run. (realtimeHeld is the dev
        // panel's to set, every second, so stub the tick instead.)
        if (!savedTick) {
            savedTick = Game.Clock.tick;
            Game.Clock.tick = function() {};
        }
        // No fights: a monster or animal that reaches the player would start
        // a battle and put a different screen in the measurement. Every
        // battle starts in Game.Battle.begin (engageAdjacent goes through it).
        if (!savedBegin) {
            savedBegin = Game.Battle.begin;
            Game.Battle.begin = function() {};
        }
    }

    function setTime(day, minutes) {
        Game.state.day = day;
        Game.state.timeMinutes = minutes;
    }

    // Move the player next to a tree and walk into it: a dense forest chunk.
    function enterForest() {
        Game.state.forestPass = true;
        // Luna already met and not camped today: her introduction would
        // otherwise open over the forest, and the scene would measure that.
        Game.state.luna = {met: true, introduced: true, camp: null, day: Game.Clock.day()};
        const grid = Game.world.grid;
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        for (let y = 1; y < grid.length - 1; y++) {
            for (let x = 1; x < grid[0].length - 1; x++) {
                if (grid[y][x].kind === 'tree' && grid[y][x - 1].walkable) {
                    p.x = x - 1;
                    p.y = y;
                    if (Game.Areas.enterForest(x, y, 1, 0)) return true;
                }
            }
        }
        return false;
    }

    // Walk off the screen edge back and forth: the slide renders two grids.
    let slideTimer = null;
    function startSliding() {
        let dir = 1;
        const step = () => {
            if (Game.Slide.active()) return;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            Game.Areas.changeOverworldSection(dir > 0 ? Game.config.SCREEN_WIDTH : -1, p.y);
            dir = -dir;
        };
        step();
        slideTimer = setInterval(step, 50);
    }
    function stopSliding() {
        if (slideTimer) clearInterval(slideTimer);
        slideTimer = null;
        Game.Slide.reset();
    }

    const POST = ['cssFilters', 'cssOverlays', 'crt', 'noise'];

    // Each scene: setup, then the features to turn off one at a time.
    const SCENES = [
        {name: 'day', note: 'summer noon, clear: cast shadows, swaying trees',
            setup() { newGame(1234); setTime(dayOf(7, 1), 12 * 60); setWeather({force: 0, cover: 0}); },
            ablate: ['cssFilters', 'cssOverlays', 'crt', 'noise', 'shadows', 'sway', 'hud']},
        {name: 'forest', note: 'inside a forest chunk (dense trees), summer noon',
            setup() { newGame(1234); setTime(dayOf(7, 1), 12 * 60); setWeather({force: 0, cover: 0}); enterForest(); },
            ablate: ['shadows', 'sway']},
        {name: 'fall', note: 'mid October afternoon, partly cloudy: leaves falling, autumn trees',
            setup() { newGame(1234); setTime(dayOf(10, 15), 14 * 60); setWeather({force: 0, cover: 0.4}); },
            ablate: ['leaves', 'shadows', 'clouds']},
        {name: 'rain', note: 'heavy rain with thunder, overcast',
            setup() { newGame(1234); setTime(dayOf(7, 1), 13 * 60); setWeather({force: 0.8}); },
            ablate: ['rain', 'clouds', 'grey', 'tint']},
        {name: 'snow', note: 'January afternoon, snowing',
            setup() { newGame(1234); setTime(dayOf(1, 15), 13 * 60); setWeather({force: 0.6, snow: 1}); },
            ablate: ['rain', 'clouds', 'grey']},
        {name: 'fog', note: 'foggy morning',
            setup() { newGame(1234); setTime(dayOf(9, 20), 8 * 60); setWeather({force: 0, cover: 0.6, fog: 1}); },
            ablate: ['fog', 'clouds']},
        {name: 'night', note: 'summer night, clear: moon shadows, fireflies, night tint',
            setup() { newGame(1234); setTime(dayOf(7, 1), 23 * 60); setWeather({force: 0, cover: 0}); },
            ablate: ['fireflies', 'shadows', 'tint']},
        {name: 'slide', note: 'walking between screens: the slide draws two screens at once',
            setup() { newGame(1234); setTime(dayOf(7, 1), 12 * 60); setWeather({force: 0, cover: 0}); startSliding(); },
            teardown: stopSliding,
            ablate: ['shadows']},
        {name: 'dungeon', note: 'first dungeon floor: vision/lighting layer, no sky',
            setup() { newGame(1234); setWeather({force: 0, cover: 0}); Game.Dungeons.enter(); },
            ablate: ['lighting', 'crt']}
    ];

    function wait(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function collect(ms) {
        return new Promise(resolve => {
            const list = [];
            const fn = f => list.push(f);
            listeners.push(fn);
            setTimeout(() => {
                listeners.splice(listeners.indexOf(fn), 1);
                resolve(list);
            }, ms);
        });
    }

    function environment() {
        const env = {
            userAgent: navigator.userAgent,
            devicePixelRatio: window.devicePixelRatio,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
            screen: `${screen.width}x${screen.height}`,
            cores: navigator.hardwareConcurrency,
            memoryGB: navigator.deviceMemory,
            gpu: null
        };
        try {
            const gl = document.createElement('canvas').getContext('webgl');
            const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
            if (info) env.gpu = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
        } catch (e) { /* no WebGL */ }
        const shown = document.getElementById('gameCanvas');
        if (shown) {
            const r = shown.getBoundingClientRect();
            env.canvasCss = `${Math.round(r.width)}x${Math.round(r.height)}`;
        }
        return env;
    }

    /**
     * Run the benchmark. Options: seconds (measured per run), rounds,
     * warmup (ms), scenes (names), variants ('all' | 'baseline'), onProgress(text).
     */
    async function bench(options = {}) {
        const seconds = options.seconds || 3;
        const rounds = options.rounds || 2;
        const warmup = options.warmup === undefined ? 1000 : options.warmup;
        const scenes = SCENES.filter(s => !options.scenes || options.scenes.includes(s.name));
        const progress = options.onProgress || (() => {});
        const results = {env: environment(), seconds: seconds, startedAt: new Date().toISOString(), runs: []};

        for (const scene of scenes) {
            const variants = [{label: 'baseline', off: []}];
            if (options.variants !== 'baseline') {
                for (const f of scene.ablate) variants.push({label: '-' + f, off: [f]});
                variants.push({label: '-post', off: POST});
                variants.push({label: '-all', off: Object.keys(FEATURES)});
            }
            // Each variant runs `rounds` times, every other round in reverse
            // order, and the frames are pooled: the machine drifts (turbo,
            // heat, JIT) over a run, and this evens it out across variants.
            const lists = variants.map(() => []);
            const perRound = variants.map(() => []);
            for (let round = 0; round < rounds; round++) {
                const order = variants.map((_, i) => i);
                if (round % 2) order.reverse();
                for (const i of order) {
                    const variant = variants[i];
                    progress(`${scene.name} ${variant.label} (round ${round + 1}/${rounds})`);
                    const flags = {};
                    for (const f of variant.off) flags[f] = true;
                    set(flags);
                    scene.setup();
                    await wait(warmup);
                    const list = await collect(seconds * 1000);
                    if (scene.teardown) scene.teardown();
                    lists[i].push(...list);
                    const s = summarize(list);
                    perRound[i].push({dtMean: +s.dtMean.toFixed(3), jsMean: +s.jsMean.toFixed(3)});
                }
            }
            variants.forEach((variant, i) => {
                const summary = summarize(lists[i]);
                const r = perRound[i];
                // Half the spread between rounds: a rough error bar.
                summary.noise = r.length > 1 ? (Math.max(...r.map(x => x.dtMean)) - Math.min(...r.map(x => x.dtMean))) / 2 : 0;
                summary.rounds = r;
                results.runs.push(Object.assign({scene: scene.name, variant: variant.label}, summary));
            });
        }
        set({});
        restoreRandom();
        Game.Weather.force = null;
        if (savedTick) Game.Clock.tick = savedTick;
        savedTick = null;
        if (savedBegin) Game.Battle.begin = savedBegin;
        savedBegin = null;
        results.finishedAt = new Date().toISOString();
        return results;
    }

    // --- Results table ---
    function costTable(results) {
        // For each run, the cost of what was turned off: baseline ms/frame
        // (1000 / fps) minus this run's, and the main-thread JS it saved.
        const rows = [];
        const base = {};
        for (const r of results.runs) if (r.variant === 'baseline') base[r.scene] = r;
        for (const r of results.runs) {
            const b = base[r.scene];
            rows.push({
                scene: r.scene,
                variant: r.variant,
                fps: +r.fps.toFixed(1),
                'frame p50': +r.dtP50.toFixed(2),
                'frame p95': +r.dtP95.toFixed(2),
                'slow %': +r.slowPct.toFixed(1),
                'JS ms': +r.jsMean.toFixed(2),
                '± ms': +(r.noise || 0).toFixed(2),
                'saves ms': r.variant === 'baseline' || !b ? '' : +(b.dtMean - r.dtMean).toFixed(2),
                'saves JS': r.variant === 'baseline' || !b ? '' : +(b.jsMean - r.jsMean).toFixed(2)
            });
        }
        return rows;
    }

    function showResults(results) {
        const rows = costTable(results);
        console.table(rows);
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;inset:20px;z-index:3000;overflow:auto;background:rgba(0,0,0,0.95);' +
            'color:#cfe;font:12px monospace;padding:12px;border:1px solid #2f6';
        const cols = Object.keys(rows[0]);
        const env = results.env;
        box.innerHTML = `<div style="margin-bottom:8px">Benchmark done. ${env.gpu || 'GPU unknown'} | ${env.cores} cores |
            viewport ${env.viewport} @${env.devicePixelRatio}x | canvas ${env.canvasCss}<br>
            <button id="perfDownload">Download JSON</button> <button id="perfCopy">Copy JSON</button>
            <button id="perfClose">Close</button></div>
            <table style="border-collapse:collapse">
            <tr>${cols.map(c => `<th style="text-align:right;padding:2px 8px;border-bottom:1px solid #2f6">${c}</th>`).join('')}</tr>
            ${rows.map(r => `<tr${r.variant === 'baseline' ? ' style="color:#fff;border-top:1px solid #234"' : ''}>${cols.map(c =>
                `<td style="text-align:right;padding:1px 8px">${r[c]}</td>`).join('')}</tr>`).join('')}
            </table>`;
        document.body.appendChild(box);
        const json = JSON.stringify(results, null, 1);
        box.querySelector('#perfDownload').onclick = () => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([json], {type: 'application/json'}));
            a.download = `perf-${(env.gpu || 'unknown').replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.json`;
            a.click();
        };
        box.querySelector('#perfCopy').onclick = () => navigator.clipboard.writeText(json);
        box.querySelector('#perfClose').onclick = () => box.remove();
    }

    // On a phone there's no F8: with ?profile the overlay opens by itself, with
    // a row of buttons to turn features off, to see on the device what costs.
    // It also counts the canvases made, since a count that keeps climbing
    // while you play means something is being made and thrown away.
    let canvasesMade = 0;
    function touchPanel() {
        const bar = document.createElement('div');
        bar.style.cssText = 'position:fixed;right:8px;top:8px;z-index:2001;display:flex;flex-wrap:wrap;gap:4px;max-width:46vw;justify-content:flex-end';
        for (const name of ['shadows', 'sway', 'clouds', 'leaves', 'tint', 'grey', 'fog', 'rain', 'fireflies', 'hud']) {
            const b = document.createElement('button');
            b.type = 'button';
            const show = () => {
                b.textContent = name;
                b.style.cssText = 'font:12px monospace;padding:6px 8px;border-radius:6px;border:1px solid #555;' +
                    (skip[name] ? 'background:#622;color:#fcc;text-decoration:line-through' : 'background:#123;color:#9f9');
            };
            b.addEventListener('click', () => { skip[name] = !skip[name]; applyCss(); show(); });
            show();
            bar.appendChild(b);
        }
        document.body.appendChild(bar);
    }

    if (enabled && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(frameBoundary);
        const makeElement = Document.prototype.createElement;
        Document.prototype.createElement = function(tag, options) {
            if (String(tag).toLowerCase() === 'canvas') canvasesMade++;
            return makeElement.call(this, tag, options);
        };
        document.addEventListener('keydown', e => {
            if (e.key === 'F8') { toggleOverlay(); e.preventDefault(); }
        });
        window.addEventListener('load', () => {
            if (params.has('bench') || !(Game.handheld && Game.handheld())) return;
            toggleOverlay();
            touchPanel();
        });
        if (params.has('bench')) {
            window.addEventListener('load', () => {
                // Let the page settle (images, shaders) first.
                setTimeout(async () => {
                    const status = document.createElement('div');
                    status.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:3000;background:#000;color:#9f9;font:12px monospace;padding:4px 8px';
                    document.body.appendChild(status);
                    const seconds = Number(params.get('benchSeconds')) || 3;
                    const results = await bench({seconds: seconds, onProgress: text => { status.textContent = 'benchmark: ' + text; }});
                    status.remove();
                    window.__perfResults = results;
                    showResults(results);
                }, 1500);
            });
        }
    }

    return {
        enabled: enabled,
        FEATURES: FEATURES,
        skip: skip,
        set: set,
        // Section timing: const t = P.begin(); ...; t = P.lap('render.x', t); ...; P.end('render.y', t)
        begin() { return enabled ? now() : 0; },
        lap(name, t0) {
            if (!enabled) return 0;
            const t = now();
            add(name, t - t0);
            return t;
        },
        end(name, t0) { if (enabled) add(name, now() - t0); },
        frames() { return frames; },
        summarize: summarize,
        bench: bench,
        costTable: costTable,
        showResults: showResults,
        toggleOverlay: toggleOverlay,
        scenes: SCENES.map(s => ({name: s.name, note: s.note, ablate: s.ablate})),
        // Set a scene up without measuring (to look at it); returns its teardown.
        setupScene(name) {
            const scene = SCENES.find(s => s.name === name);
            scene.setup();
            return scene.teardown || (() => {});
        }
    };
})();
