/**
 * Dev panel: text, weather and date controls for testing. Toggle with the
 * backquote key (`).
 *
 * Text: the font's weight and size, and the CRT blur (Game.Display),
 * changed live and kept between visits.
 *
 * Date & time: pick a date, slide the time, step by hours or days, jump to a
 * season or a time of day, or fast-forward to watch the weather evolve.
 *
 * Weather: every value has a lock. Unlocked, its slider follows the
 * simulation live; drag it (or tick the lock) to hold that value while the
 * rest stays simulated. Presets lock several at once; "Release all" goes
 * back to the simulation. "Snap" skips the sky's easing so changes show at
 * once.
 *
 * The readout shows the simulated weather and where it is in the current
 * weather system's cycle.
 */
(function() {
    const {gridWidth, gridHeight} = Game.Util;
    if (typeof document === 'undefined' || !document.body) return;

    const W = () => Game.Weather;
    const S = () => Game.WeatherSim;
    const START = Date.UTC(Game.Astro.START_DATE.year, Game.Astro.START_DATE.month - 1, Game.Astro.START_DATE.day);   // game day 0
    const DAY = 1440;

    // --- Time helpers ---
    function absolute() {
        return Game.Clock.day() * DAY + Game.Clock.minutes();
    }
    function setAbsolute(t) {
        t = Math.round(t);
        Game.state.day = Math.floor(t / DAY);
        Game.state.timeMinutes = t - Game.state.day * DAY;
    }
    function dayFromDate(value) {
        const [y, m, d] = value.split('-').map(Number);
        return Math.round((Date.UTC(y, m - 1, d) - START) / 86400000);
    }
    function dateValue(day) {
        const d = Game.Astro.date(day);
        return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
    }
    function hhmm(m) {
        m = ((Math.round(m) % DAY) + DAY) % DAY;
        return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    }

    // --- Building the panel ---
    const style = document.createElement('style');
    style.textContent = `
        #devPanel { position: fixed; top: 8px; right: 8px; width: 310px; max-height: calc(100vh - 16px); overflow-y: auto;
            background: rgba(8, 14, 20, 0.94); border: 1px solid #2f6; border-radius: 6px; padding: 8px 10px 10px;
            font: 12px 'Azeret Mono', monospace; color: #bfe; z-index: 1000; display: none; box-shadow: 0 0 12px rgba(0,255,100,0.2); }
        #devPanel.open { display: block; }
        #devPanel:has(#devMixer[open]) { width: min(430px, calc(100vw - 40px)); }
        #devMixer summary { cursor: pointer; padding: 4px; }
        #devMixer iframe { display: block; width: 100%; height: min(75vh, 720px); border: 0; }
        #devPanel h3 { margin: 10px 0 4px; font-size: 12px; color: #6f9; letter-spacing: 1px; border-bottom: 1px solid #234; }
        #devPanel h3:first-child { margin-top: 0; }
        #devPanel .row { display: flex; align-items: center; gap: 5px; margin: 3px 0; }
        #devPanel .row label.name { width: 62px; flex: none; }
        #devPanel .row input[type=range] { flex: 1; min-width: 0; accent-color: #2f6; }
        #devPanel .row .val { width: 62px; flex: none; text-align: right; color: #fff; }
        #devPanel .row .val.live { color: #8ab; }
        #devPanel button, #devPanel select, #devPanel input[type=date] { background: #102018; color: #cfe; border: 1px solid #2a5;
            border-radius: 3px; font: 11px 'Azeret Mono', monospace; padding: 2px 5px; cursor: pointer; }
        #devPanel button:hover { background: #1a3a28; }
        #devPanel .buttons { display: flex; flex-wrap: wrap; gap: 3px; margin: 3px 0; }
        #devPanel .readout { white-space: pre; color: #9cd; line-height: 1.35; background: rgba(0,0,0,0.3); padding: 4px 6px; border-radius: 3px; }
        #devPanel .hint { color: #688; font-size: 11px; }
        #devPanel input[type=checkbox] { accent-color: #2f6; margin: 0; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement('div');
    panel.id = 'devPanel';
    document.body.appendChild(panel);

    function el(tag, attrs = {}, children = []) {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs)) {
            if (k === 'text') e.textContent = v;
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
            else e.setAttribute(k, v);
        }
        for (const c of children) e.appendChild(c);
        return e;
    }
    function button(text, onclick, title) {
        const b = el('button', {text, title: title || ''});
        b.addEventListener('click', () => { onclick(); b.blur(); });
        return b;
    }
    function heading(text) { panel.appendChild(el('h3', {text})); }

    const godMode = el('input', {type: 'checkbox', role: 'switch'});
    godMode.checked = Game.Creative.enabled;
    godMode.addEventListener('change', () => Game.Creative.setEnabled(godMode.checked));
    Game.Events.on('creative.changed', ({enabled}) => { godMode.checked = enabled; });
    panel.appendChild(el('label', {class: 'row', title: 'Full health and peaceful monsters'}, [
        godMode, el('span', {text: 'God mode'})
    ]));

    const mixer = el('details', {id: 'devMixer'}, [el('summary', {text: 'Live sound mixer'})]);
    panel.appendChild(mixer);
    mixer.addEventListener('toggle', () => {
        if (!mixer.open || mixer.querySelector('iframe')) return;
        const frame = el('iframe', {title: 'Live sound mixer', src: 'mixer.html?live'});
        frame.addEventListener('mixchange', event => Game.Sound.applyMix(event.detail));
        mixer.appendChild(frame);
    });
    if (new URLSearchParams(location.search).has('mixer')) {
        panel.classList.add('open');
        mixer.open = true;
    }

    // ---------- Text (Game.Display) ----------
    heading('TEXT');
    const D = Game.Display;
    // A slider for each of the other settings: name, label, min, max, step, format.
    const textFields = [
        ['weight', 'Weight', 300, 900, 100, v => String(v)],
        ['scale', 'Size', 0.8, 1.5, 0.05, v => Math.round(v * 100) + '%'],
        ['blur', 'CRT blur', 0, 1.5, 0.05, v => v.toFixed(2) + ' px']
    ];
    const textControls = textFields.map(([key, label, min, max, stepSize, format]) => {
        const slider = el('input', {type: 'range', min, max, step: stepSize});
        const val = el('span', {class: 'val'});
        slider.addEventListener('input', () => D.set(key, Number(slider.value)));
        slider.addEventListener('change', () => slider.blur());
        panel.appendChild(el('div', {class: 'row'}, [el('label', {class: 'name', text: label}), slider, val]));
        return {key, slider, val, format};
    });
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('Default text', () => D.reset(), 'Weight 600, 100%, blur 1'),
        button('Open menu', () => { if (Game.Screens.is('game')) Game.Screens.open('menu'); }, 'To see lots of text at once')
    ]));
    panel.appendChild(el('div', {class: 'hint', text: 'Sizes over 100% can crowd some screens.'}));
    function refreshText() {
        for (const c of textControls) {
            if (document.activeElement !== c.slider) c.slider.value = D.settings[c.key];
            c.val.textContent = c.format(Number(D.settings[c.key]));
        }
    }

    // ---------- Drawing (Game.Frame) ----------
    heading('DRAWING');
    const frames = Game.Frame;
    const onDemand = el('input', {type: 'checkbox', title: 'Unticked: draw every refresh, as before'});
    onDemand.addEventListener('change', () => { frames.enabled = onDemand.checked; frames.invalidate(); onDemand.blur(); });
    panel.appendChild(el('div', {class: 'row'}, [onDemand, el('label', {class: 'name', text: 'On demand'})]));
    // The scenery's clock: 0 is the usual (by where you are), else a fixed rate.
    const hzSlider = el('input', {type: 'range', min: 0, max: 60, step: 1});
    const hzVal = el('span', {class: 'val'});
    hzSlider.addEventListener('input', () => { frames.hz = Number(hzSlider.value) || null; });
    hzSlider.addEventListener('change', () => hzSlider.blur());
    panel.appendChild(el('div', {class: 'row'}, [el('label', {class: 'name', text: 'Scenery'}), hzSlider, hzVal]));
    const drawnLabel = el('span', {class: 'hint'});
    panel.appendChild(el('div', {class: 'row'}, [drawnLabel]));
    let drawnAt = performance.now(), drawnBefore = frames.drawn, sceneryBefore = frames.sceneryDrawn;
    function refreshDrawing() {
        onDemand.checked = frames.enabled;
        if (document.activeElement !== hzSlider) hzSlider.value = frames.hz || 0;
        const {outdoors, falling, indoors} = frames.SCENERY_HZ;
        hzVal.textContent = frames.hz ? frames.hz + ' Hz' : `auto (${outdoors}/${falling}/${indoors})`;
        const now = performance.now(), seconds = (now - drawnAt) / 1000;
        if (seconds < 1) return;
        drawnLabel.textContent = `drawn ${Math.round((frames.drawn - drawnBefore) / seconds)}/s, scenery ${Math.round((frames.sceneryDrawn - sceneryBefore) / seconds)}/s`;
        drawnAt = now;
        drawnBefore = frames.drawn;
        sceneryBefore = frames.sceneryDrawn;
    }

    // ---------- Date & time ----------
    heading('DATE & TIME');
    const dateInput = el('input', {type: 'date'});
    dateInput.addEventListener('change', () => {
        if (!dateInput.value) return;
        setAbsolute(dayFromDate(dateInput.value) * DAY + Game.Clock.minutes());
        jumped();
    });
    const dateLabel = el('span', {class: 'hint'});
    panel.appendChild(el('div', {class: 'row'}, [dateInput, dateLabel]));

    const timeSlider = el('input', {type: 'range', min: 0, max: DAY - 5, step: 5});
    const timeVal = el('span', {class: 'val'});
    timeSlider.addEventListener('input', () => {
        setAbsolute(Game.Clock.day() * DAY + Number(timeSlider.value));
        jumped(false);
    });
    timeSlider.addEventListener('change', () => { snapIfWanted(); timeSlider.blur(); });
    panel.appendChild(el('div', {class: 'row'}, [el('label', {class: 'name', text: 'Time'}), timeSlider, timeVal]));

    const step = (minutes) => () => { setAbsolute(absolute() + minutes); jumped(); };
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('−1d', step(-DAY)), button('−1h', step(-60)), button('−5m', step(-5)),
        button('+5m', step(5)), button('+1h', step(60)), button('+1d', step(DAY)), button('+1w', step(7 * DAY))
    ]));

    // Jump to a time of day (today's real sunrise/sunset) or a season.
    const toTime = (fn) => () => { setAbsolute(Game.Clock.day() * DAY + Math.round(fn() / 5) * 5); jumped(); };
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('Dawn', toTime(() => Game.Clock.sunrise() - 20), 'Twenty minutes before sunrise'),
        button('Sunrise', toTime(() => Game.Clock.sunrise())),
        button('Noon', toTime(() => Game.Clock.solarDay().noon), 'Solar noon'),
        button('Sunset', toTime(() => Game.Clock.sunset())),
        button('Dusk', toTime(() => Game.Clock.sunset() + 40)),
        button('Midnight', toTime(() => 0))
    ]));
    const toDate = (month, day) => () => {
        // This year's, or next year's if that would be before the game began.
        const year = Game.Astro.date(Game.Clock.day()).year;
        const on = (y) => dayFromDate(`${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
        const target = on(year) >= 0 ? on(year) : on(year + 1);
        setAbsolute(target * DAY + Game.Clock.minutes());
        jumped();
    };
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('Jan 15', toDate(1, 15)), button('Apr 15', toDate(4, 15)), button('Jul 15', toDate(7, 15)),
        button('Oct 15', toDate(10, 15)), button('Dec 21', toDate(12, 21))
    ]));
    // Fall foliage: first colour, maples peaking, metro peak, oaks peaking, mostly bare.
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('Sep 25', toDate(9, 25)), button('Oct 8', toDate(10, 8)), button('Oct 15', toDate(10, 15)),
        button('Oct 25', toDate(10, 25)), button('Nov 5', toDate(11, 5))
    ]));

    // Fast-forward: game minutes per real second.
    const speed = el('select', {}, [
        ['0', 'Paused'], ['5', '5 min/s'], ['30', '30 min/s'], ['120', '2 h/s'], ['360', '6 h/s'], ['1440', '1 day/s']
    ].map(([v, t]) => el('option', {value: v, text: t})));
    speed.addEventListener('change', () => speed.blur());
    const snapBox = el('input', {type: 'checkbox'});
    snapBox.checked = true;
    panel.appendChild(el('div', {class: 'row'}, [
        el('label', {class: 'name', text: 'Run time'}), speed,
        el('label', {class: 'hint', title: 'Skip the sky\'s easing when jumping in time or changing a value'}, [snapBox, document.createTextNode(' snap')])
    ]));

    // ---------- Weather ----------
    heading('WEATHER');
    const fields = [
        // name, label, min, max, step, format, live value from the weather
        ['precip', 'Precip', 0, 1, 0.01, v => v.toFixed(2), () => W().rain()],
        ['snow', 'Snow', 0, 1, 0.01, v => Math.round(v * 100) + '%', () => W().snow()],
        ['cover', 'Clouds', 0, 1, 0.01, v => Math.round(v * 100) + '%', () => W().cover()],
        ['fog', 'Fog', 0, 1, 0.01, v => v.toFixed(2), () => W().fog()],
        ['storm', 'Thunder', 0, 1, 0.01, v => v.toFixed(2), () => W().storminess()],
        ['temp', 'Temp', -30, 105, 1, v => Math.round(v) + '°F', () => W().conditions().temp],
        ['wind', 'Wind', 0, 50, 1, v => Math.round(v) + ' mph', () => W().conditions().wind],
        ['gust', 'Gusts', 0, 70, 1, v => Math.round(v) + ' mph', () => W().conditions().gust],
        ['windDir', 'From', 0, 359, 5, v => Math.round(v) + '° ' + S().compass(v), () => W().conditions().windDir]
    ];
    const controls = {};
    for (const [name, label, min, max, stepSize, format, live] of fields) {
        const lock = el('input', {type: 'checkbox', title: 'Lock this value (unticked: simulated)'});
        const slider = el('input', {type: 'range', min, max, step: stepSize});
        const val = el('span', {class: 'val live'});
        lock.addEventListener('change', () => {
            W().overrides[name] = lock.checked ? Number(slider.value) : null;
            snapIfWanted();
            lock.blur();
        });
        slider.addEventListener('input', () => {
            lock.checked = true;
            W().overrides[name] = Number(slider.value);
        });
        slider.addEventListener('change', () => { snapIfWanted(); slider.blur(); });
        controls[name] = {lock, slider, val, format, live};
        panel.appendChild(el('div', {class: 'row'}, [lock, el('label', {class: 'name', text: label}), slider, val]));
    }

    function applyPreset(values) {
        W().releaseOverrides();
        W().force = null;
        Object.assign(W().overrides, values);
        snapIfWanted();
    }
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('Clear', () => applyPreset({precip: 0, cover: 0, fog: 0, storm: 0})),
        button('Partly', () => applyPreset({precip: 0, cover: 0.35, fog: 0, storm: 0})),
        button('Overcast', () => applyPreset({precip: 0, cover: 1, fog: 0, storm: 0})),
        button('Drizzle', () => applyPreset({precip: 0.2, snow: 0, storm: 0})),
        button('Downpour', () => applyPreset({precip: 0.85, snow: 0, storm: 0, wind: 18})),
        button('T-storm', () => applyPreset({precip: 0.95, snow: 0, storm: 1, wind: 22, gust: 45})),
        button('Snow', () => applyPreset({precip: 0.5, snow: 1, storm: 0, temp: 25})),
        button('Blizzard', () => applyPreset({precip: 0.95, snow: 1, storm: 0, temp: 12, wind: 35, gust: 50, windDir: 315})),
        button('Sleet', () => applyPreset({precip: 0.6, snow: 0.5, storm: 0, temp: 33})),
        button('Fog', () => applyPreset({precip: 0, cover: 0.9, fog: 1, storm: 0, wind: 2})),
        button('Gale', () => applyPreset({precip: 0, wind: 40, gust: 60})),
        button('Calm', () => applyPreset({wind: 0, gust: 0}))
    ]));
    panel.appendChild(el('div', {class: 'buttons'}, [
        button('Release all', () => { W().releaseOverrides(); W().force = null; snapIfWanted(); }, 'Back to the simulated weather'),
        button('Snap', () => W().reset(), 'Show the current weather at once (skip easing)'),
        button('Lightning!', () => {
            const L = Game.Lightning;
            L.begin(L.lastSeconds === null ? 0 : L.lastSeconds, true, Game.config.SCREEN_PIXEL_WIDTH, Game.config.SCREEN_PIXEL_HEIGHT);
        }, 'A close strike now')
    ]));

    // ---------- Readout ----------
    heading('NOW');
    const readout = el('div', {class: 'readout'});
    panel.appendChild(readout);
    panel.appendChild(el('div', {class: 'hint', text: '` toggles this panel. Unticked values follow the simulation.'}));

    // --- Behaviour ---
    function snapIfWanted() {
        if (snapBox.checked && W()) W().reset();
    }
    function jumped(snap = true) {
        if (snap) snapIfWanted();
        refresh();
    }

    function phaseName(phase) {
        if (phase < 0.1) return 'behind a cold front';
        if (phase < 0.4) return 'high pressure';
        if (phase < 0.56) return 'ahead of a warm front';
        if (phase < 0.78) return 'warm front';
        if (phase < 0.93) return 'warm sector';
        return 'cold front arriving';
    }

    function refresh() {
        if (!panel.classList.contains('open')) return;
        refreshText();
        refreshDrawing();
        if (!W() || !Game.Screens.has('game')) return;
        const day = Game.Clock.day();
        if (document.activeElement !== dateInput) dateInput.value = dateValue(day);
        dateLabel.textContent = `day ${day} · ${Game.Clock.dateText()}`;
        if (document.activeElement !== timeSlider) timeSlider.value = Game.Clock.minutes();
        timeVal.textContent = Game.Clock.text();

        for (const name of Object.keys(controls)) {
            const c = controls[name];
            const locked = W().overrides[name] !== null && W().overrides[name] !== undefined;
            if (c.lock.checked !== locked) c.lock.checked = locked;
            const value = locked ? W().overrides[name] : c.live();
            if (document.activeElement !== c.slider) c.slider.value = value;
            c.val.textContent = c.format(Number(value));
            c.val.classList.toggle('live', !locked);
        }

        const w = W().conditions();
        const sim = S().at(absolute());
        const type = W().precipType();
        const sky = W().sky();
        readout.textContent = [
            `${W().label()}  ${Math.round(w.temp)}°F`,
            `dew ${Math.round(w.dew)}°F  RH ${Math.round(w.humidity)}%  ${Math.round(w.pressure)} hPa`,
            `wind ${S().compass(w.windDir)} ${Math.round(w.wind)} mph, gusts ${Math.round(w.gust)}`,
            `clouds ${Math.round(w.cover * 100)}%  fog ${w.fog.toFixed(2)}  thunder ${w.thunder.toFixed(2)}`,
            `precip ${w.precip.toFixed(2)} mm/h${type ? ' (' + type + ')' : ''}  wet ground ${W().wetness().toFixed(2)}`,
            `shown: rain ${sky.rain.toFixed(2)} snow ${sky.snow.toFixed(2)} cover ${sky.cover.toFixed(2)}`,
            `system #${sim.cycle}: ${phaseName(sim.phase)} (${sim.phase.toFixed(2)})`,
            `sun ${hhmm(Game.Clock.sunrise())}–${hhmm(Game.Clock.sunset())}  moon ${Game.Clock.moonPhaseName().toLowerCase()}`,
            `normals: ${Math.round(Game.Climate.at(Game.Climate.HIGH, Game.Climate.dayOfYear(day)))}/${Math.round(Game.Climate.at(Game.Climate.LOW, Game.Climate.dayOfYear(day)))}°F`,
            foliageLine(),
            bodyLine()
        ].join('\n');
    }

    // How warm it feels and why, where body heat is headed, and how wet the player is (Game.BodyHeat).
    function bodyLine() {
        const B = Game.BodyHeat;
        if (!B || !Game.world.playerEid) return '';
        const p = B.breakdown();
        const r = v => (v >= 0 ? '+' : '') + Math.round(v);
        const wetRate = B.wetRate(Game.Clock.preciseMinutes());
        return `feels ${Math.round(p.feels)}°F = air ${Math.round(p.air)} chill ${r(p.chill)} heat ${r(p.heat)} sun ${r(p.sun)} fire ${r(p.fire)} wet ${r(p.wetChill)}\n`
            + `body ${B.level().toFixed(0)} → ${B.targetFor(p.feels).toFixed(0)} (${B.stage().key})  wet ${B.wet().toFixed(0)} (${r(wetRate * 60)}/h)`;
    }

    // Trees on this screen by look, and how dormant the grass is.
    function foliageLine() {
        const F = Game.Foliage, grid = Game.world.grid;
        if (!F || !Game.Areas.outdoors()|| !grid) return 'trees: (indoors)';
        const today = F.today();
        const n = {green: 0, turning: 0, full: 0, thinning: 0, bare: 0};
        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < gridWidth(grid); x++) {
                if (grid[y][x].kind !== 'tree') continue;
                const g = F.treeAt(grid, x, y);
                if (!g) continue;
                const st = F.state(today, g);
                if (st.summer) n.green++;
                else if (st.bare) n.bare++;
                else if (st.stage > 0) n.thinning++;
                else if (st.progress >= 1) n.full++;
                else n.turning++;
            }
        }
        return `trees: ${n.green} green ${n.turning} turning ${n.full} full ${n.thinning} thinning ${n.bare} bare  grass ${F.grassFade(today).toFixed(2)}`;
    }

    // Fast-forward and refresh, a few times a second.
    let carry = 0, last = performance.now();
    setInterval(() => {
        const now = performance.now();
        const dt = Math.min(0.5, (now - last) / 1000);
        last = now;
        const perSecond = Number(speed.value);
        // Open and set to Paused: hold the game's real-time clock too,
        // so a time picked here stays put while tuning the sky.
        Game.Clock.realtimeHeld = perSecond === 0 && panel.classList.contains('open');
        if (perSecond > 0 && Game.Screens.has('game')) {
            carry += perSecond * dt;
            const whole = Math.floor(carry);
            if (whole > 0) {
                carry -= whole;
                setAbsolute(absolute() + whole);
            }
        }
        refresh();
    }, 100);

    // Toggle with ` (in the capture phase, before the game sees it).
    window.addEventListener('keydown', (e) => {
        if (e.key === '`' || e.code === 'Backquote') {
            panel.classList.toggle('open');
            if (document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
            refresh();
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);
    // Keys typed into the panel's inputs (arrows on a slider, digits in the
    // date) stay in the panel instead of moving the player.
    panel.addEventListener('keydown', (e) => {
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'SELECT') e.stopPropagation();
    });
})();
