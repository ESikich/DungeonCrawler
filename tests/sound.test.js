// Sound: the volume settings, the settings (a menu page, and a panel from the start screen), and when rain is heard.
// Headless there's no Web Audio, so these check the decisions, not the noise.
const fs = require('fs');
const path = require('path');
const {run, assert, rootDir} = require('./harness');

function testSoundSettings() {
    const result = run(`(function() {
        const S = Game.Sound, Screens = Game.Screens;
        S.reset();
        const defaults = Object.assign({}, S.settings);
        S.set('music', 1.7);
        const clampedHigh = S.settings.music;
        S.set('sfx', -1);
        const clampedLow = S.settings.sfx;
        S.set('nonsense', 0.5);
        const ignored = S.settings.nonsense === undefined;
        S.reset();

        // The settings page of the menu: down to Ambient, left twice, then right past full.
        Screens.reset('game');
        const key = k => Screens.input(k, {key: k, code: k, preventDefault() {}});
        key('Escape');
        const menu = Screens.top();
        menu.showPage('settings');
        const page = menu.page();
        key('ArrowDown');
        key('ArrowLeft');
        key('ArrowLeft');
        const ambient = S.settings.ambient;
        for (let i = 0; i < 15; i++) key('ArrowRight');
        const full = S.settings.ambient;
        const stillSettings = menu.page() === 'settings';
        // Down to the layout: right and left step through its options, stopping at the ends.
        const L = Game.Layout, layoutBefore = L.mode();
        L.set('auto');
        key('ArrowDown'); key('ArrowDown');
        const layouts = [];
        for (const k of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) { key(k); layouts.push(L.mode() + ':' + Game.handheld()); }
        L.set('nonsense');
        const ignoresNonsense = L.mode() === 'keyboard';
        // What auto takes devices to be, from what browsers report of their pointers.
        const C = p => L.classify(Object.assign({coarse: false, noHover: false, anyFine: false, anyCoarse: false, touchPoints: 0}, p));
        const devices = {
            phone: C({coarse: true, noHover: true, anyCoarse: true, touchPoints: 5}),
            hoverlessNoMouse: C({noHover: true, touchPoints: 1}),
            touchLaptop: C({anyFine: true, anyCoarse: true, touchPoints: 10}),
            touchLaptopNoCoarseQuery: C({anyFine: true, touchPoints: 10}),
            twoInOneKeyboardOff: C({coarse: true, noHover: true, anyCoarse: true, touchPoints: 10}),
            laptop: C({anyFine: true}),
            desktop: C({anyFine: true})
        };
        const A = L.autoHandheld;
        const auto = {phone: A('mobile', null), phoneTouched: A('mobile', 'touch'), phoneKeyboard: A('mobile', 'keys'),
            touchLaptop: A('touchscreen', null), touchLaptopTapped: A('touchscreen', 'touch'), desktop: A('desktop', null)};
        const note = Game.Settings.ROWS.find(r => r.note).note();
        L.set(layoutBefore);
        key('Escape');
        const closed = Screens.list().join('>');
        // From the start screen, O opens them on a panel of their own; Esc goes back.
        Screens.reset('start');
        key('o');
        const fromStart = Screens.list().join('>');
        key('Escape');
        const backToStart = Screens.list().join('>');
        Screens.reset('game');
        S.reset();
        return {defaults, clampedHigh, clampedLow, ignored, page, ambient, full, stillSettings, layouts, ignoresNonsense, closed, fromStart, backToStart, devices, auto, note};
    })()`);
    assert(result.clampedHigh === 1 && result.clampedLow === 0, 'volumes should stay within 0-1: ' + JSON.stringify(result));
    assert(result.ignored, 'only music, ambient and sfx are channels');
    assert(result.page === 'settings', 'the menu should have a settings page, got ' + result.page);
    assert(Math.abs(result.ambient - (result.defaults.ambient - 0.2)) < 1e-9, 'left should turn the picked volume down a tenth: ' + JSON.stringify(result));
    assert(result.full === 1 && result.stillSettings, 'right should turn it up, to no more than full, without turning the page');
    assert(result.layouts.join(',') === 'keyboard:false,touch:true,touch:true,keyboard:false' && result.ignoresNonsense,
        'the layout should step auto, keyboard, touch, and say whether the controls are the handheld: ' + JSON.stringify(result.layouts));
    const d = result.devices;
    assert(d.phone === 'mobile' && d.hoverlessNoMouse === 'mobile' && d.twoInOneKeyboardOff === 'mobile',
        'phones and tablets should be taken for mobile: ' + JSON.stringify(d));
    assert(d.touchLaptop === 'touchscreen' && d.touchLaptopNoCoarseQuery === 'touchscreen', 'a laptop with a touchscreen should be a touchscreen computer: ' + JSON.stringify(d));
    assert(d.laptop === 'desktop' && d.desktop === 'desktop', 'a computer without touch should be desktop: ' + JSON.stringify(d));
    const a = result.auto;
    assert(a.phone && a.phoneTouched && !a.phoneKeyboard, 'auto on a phone: touch, until a real keyboard is used: ' + JSON.stringify(a));
    assert(!a.touchLaptop && !a.touchLaptopTapped && !a.desktop, 'auto on a computer: the keyboard, even after its touchscreen is tapped: ' + JSON.stringify(a));
    assert(/computer: Auto uses the keyboard/.test(result.note), 'the layout setting should say what the device was taken for: ' + result.note);
    assert(result.closed === 'game', 'Esc should close the menu, got ' + result.closed);
    assert(result.fromStart === 'start>settings' && result.backToStart === 'start', 'from the start screen O should open the settings and Esc go back: ' + JSON.stringify(result));
}

function testRainSoundscape() {
    const result = run(`(function() {
        const W = Game.Weather, SS = Game.Soundscape;
        const saved = {force: W.force, forceSnow: W.forceSnow, forceCover: W.forceCover};
        const rainAt = (force, snow) => {
            W.force = force; W.forceSnow = snow; W.forceCover = force > 0 ? 1 : null;
            W.reset();   // the shown sky jumps straight to it
            return SS.rain();
        };
        const dry = rainAt(0, 0);
        const drizzle = rainAt(0.2, 0);
        const downpour = rainAt(0.9, 0);
        const stormy = SS.storm();
        rainAt(0.5, 0);
        const calm = SS.storm();
        const snowing = rainAt(0.9, 1);
        Game.Dungeons.enter();
        const underground = rainAt(0.9, 0);
        const stormUnderground = SS.storm();
        Game.Dungeons.exit();
        Game.Screens.reset('start');
        const noGame = rainAt(0.9, 0);
        Game.Screens.reset('game');
        // The rain music: on in a rain, kept through a lull, off once it's dry or underground.
        const musicAt = force => { rainAt(force, 0); SS.update(); return Game.Sound.music(); };
        Game.Sound.stopMusic();
        const musicDry = musicAt(0);
        const musicRain = musicAt(0.5);
        const musicLull = musicAt(0.05);
        const musicStopped = musicAt(0);
        musicAt(0.5);
        Game.Dungeons.enter();
        SS.update();
        const musicUnderground = Game.Sound.music();
        Game.Dungeons.exit();
        Game.Sound.stopMusic();
        Object.assign(W, saved);
        W.reset();
        // The mix: which loops play at a few intensities, and the power they add up to.
        const mix = r => SS.rainMix(r);
        const power = r => mix(r).reduce((sum, g) => sum + g * g, 0);
        let steady = true, smoothMix = true, prev = mix(0.15);
        for (let r = 0.15; r <= 1; r += 0.001) {   // past the onset
            if (Math.abs(power(r) - 1) > 1e-6) steady = false;
            const m = mix(r);
            if (m.some((g, i) => Math.abs(g - prev[i]) > 0.05)) smoothMix = false;
            prev = m;
        }
        return {dry, drizzle, downpour, snowing, underground, noGame, steady, smoothMix,
            stormy, calm, stormUnderground,
            stormMix: [0, 0.15, 0.2, 0.25, 1].map(s => SS.mix(0.5, s)),
            musicDry, musicRain, musicLull, musicStopped, musicUnderground, rainMusic: SS.RAIN_MUSIC, dungeonMusic: SS.DUNGEON_MUSIC,
            light: mix(0.15), middle: mix(0.45), heavy: mix(0.9), handover: mix(SS.HANDOVERS[0]), onset: power(0.01)};
    })()`);
    assert(result.dry === 0, 'no rain sound when dry');
    assert(result.drizzle > 0 && result.downpour > result.drizzle, 'harder rain should be heard as harder: ' + JSON.stringify(result));
    const only = (m, i) => m.every((g, k) => k === i ? Math.abs(g - 1) < 1e-9 : g === 0);
    assert(only(result.light, 0) && only(result.middle, 1) && only(result.heavy, 2),
        'drizzle, rain and heavy rain should each play alone away from the handovers: ' + JSON.stringify(result));
    assert(result.handover[0] > 0 && result.handover[1] > 0, 'at a handover the two loops should share: ' + JSON.stringify(result.handover));
    assert(result.steady, 'the loops should add up to the same power through every handover');
    assert(result.smoothMix, 'the mix should change smoothly with the rain, never jump');
    assert(result.onset < 0.05, 'the first rain should fade in from silence');
    assert(result.musicDry === null && result.musicRain === result.rainMusic, 'rain music should start in a rain: ' + JSON.stringify(result));
    assert(result.musicLull === result.rainMusic, 'a lull in the rain should not stop the music');
    assert(result.musicStopped === null, 'the rain music should stop once dry');
    assert(result.musicUnderground === result.dungeonMusic, 'underground, the dungeon music should take over from the rain\'s: ' + JSON.stringify(result));
    assert(result.stormy > 0 && result.calm === 0 && result.stormUnderground === 0, 'a storm should be heard outdoors only: ' + JSON.stringify(result));
    const [none, , middle, , full] = result.stormMix;
    assert(none.storm === 0 && Math.abs(none.rain[1] - 1) < 1e-9, 'no storm: the rain plays alone');
    assert(full.storm === 1 && full.rain.every(g => g < 1e-9), 'a full storm should play in place of the rain');
    assert(middle.storm > 0 && middle.rain[1] > 0, 'mid-way, the storm and the rain should share');
    const powerOk = result.stormMix.every(m => Math.abs(m.rain.reduce((s, g) => s + g * g, 0) + m.storm * m.storm - 1) < 1e-9);
    assert(powerOk, 'the storm and rain should add up to the same power as it builds: ' + JSON.stringify(result.stormMix));
    assert(result.snowing < 0.05, 'snow is quiet: ' + JSON.stringify(result));
    assert(result.underground === 0, 'rain is not heard underground');
    assert(result.noGame === 0, 'rain is not heard on the start screen');
    // The loops the soundscape plays are in the repo.
    const urls = run('Game.Soundscape.RAIN.map(l => l.url).concat(Game.Soundscape.STORM.url, Game.Soundscape.RAIN_MUSIC, Game.Soundscape.DUNGEON_MUSIC)');
    const missing = urls.filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(missing.length === 0, 'missing sound loops (node scripts/build-sound-loops.js): ' + missing.join(', '));
    // Each loop's true length is noted, so it loops round without the decoder's padding.
    const unmeasured = run('Game.Soundscape.RAIN.map(l => l.url).concat(Game.Soundscape.STORM.url).filter(url => !(Game.SoundLoops[url] && Game.SoundLoops[url].frames > 0))');
    assert(unmeasured.length === 0, 'loops missing from sound-loops.js (node scripts/build-sound-loops.js): ' + unmeasured.join(', '));
}

function testCampfireSound() {
    const result = run(`(function() {
        const SS = Game.Soundscape, C = Game.Campfire;
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const none = SS.campfire().gain;
        const eid = C.place(pos.x + 1, pos.y, 120);
        const fire = Game.ECS.getComponent(eid, 'position');
        const at = dx => { fire.x = pos.x + dx; return SS.campfire(); };
        const beside = at(1), right = at(4), left = at(-4), far = at(SS.FIRE_HEAR + 1);
        at(1);
        Game.ECS.getComponent(eid, 'campfire').until = Game.Clock.preciseMinutes() + 5;
        const low = SS.campfire();
        Game.ECS.getComponent(eid, 'campfire').until = Game.Clock.preciseMinutes() - 1;
        const out = SS.campfire();
        Game.ECS.destroyEntity(eid);
        return {none, beside, right, left, far, low, out};
    })()`);
    assert(result.none === 0, 'no fire, no crackle');
    assert(Math.abs(result.beside.gain - run('Game.Soundscape.CAMPFIRE.gain')) < 1e-9, 'beside a fire it should be heard at full: ' + JSON.stringify(result.beside));
    assert(result.right.gain > 0 && result.right.gain < result.beside.gain && result.right.cutoff < result.beside.cutoff, 'farther off it should be quieter and more muffled: ' + JSON.stringify(result));
    assert(result.right.pan > 0 && result.left.pan < 0, 'it should come from the side the fire is on');
    assert(result.far.gain === 0, 'out of earshot it should be silent');
    assert(result.low.gain > 0 && result.low.gain < result.beside.gain, 'a fire burning low should be quieter');
    assert(result.out.gain === 0, 'a burned-out fire is silent');
    const url = run('Game.Soundscape.CAMPFIRE.url');
    assert(fs.existsSync(path.join(rootDir, url)) && run('!!Game.SoundLoops[Game.Soundscape.CAMPFIRE.url]'), 'the campfire loop should be built: ' + url);
}

function testFootsteps() {
    const result = run(`(function() {
        const SS = Game.Soundscape;
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const start = {x: pos.x, y: pos.y};
        SS.stepTaken();
        const still = SS.stepTaken();
        pos.x += 1;
        const step = SS.stepTaken();
        pos.x += 5;
        const jump = SS.stepTaken();
        Object.assign(pos, start);
        SS.stepTaken();
        // What's underfoot: sand, water, grass; underground, the cave.
        const row = Game.world.grid[pos.y], saved = row[pos.x];
        row[pos.x] = Game.Tile.sand();
        const sand = SS.stepSurface(pos.x, pos.y);
        row[pos.x] = Game.Tile.water();
        const water = SS.stepSurface(pos.x, pos.y);
        row[pos.x] = Game.Tile.grass();
        const grass = SS.stepSurface(pos.x, pos.y);
        row[pos.x] = saved;
        Game.Dungeons.enter();
        const p2 = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const cave = SS.stepSurface(p2.x, p2.y);
        Game.Dungeons.exit();
        SS.stepTaken();
        const sounds = ['grass', 'sand', 'water', 'cave', 'snow'].map(s => SS.stepSound(s));
        return {still, step, jump, sand, water, grass, cave, sounds};
    })()`);
    assert(result.still === null, 'standing still is no step');
    assert(result.step !== null, 'a move of one tile should be a step');
    assert(result.jump === null, 'a jump (stairs, a new screen) should not be a step');
    assert(result.sand === 'sand' && result.water === 'water' && result.grass === 'grass' && result.cave === 'cave',
        'the surface underfoot: ' + JSON.stringify(result));
    assert(result.sounds.every(url => typeof url === 'string' && url.length > 0), 'every surface should have a step sound');
    const missing = result.sounds.filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(missing.length === 0, 'missing step sounds (node scripts/build-sound-loops.js): ' + missing.join(', '));
}

function testNilsTheme() {
    const result = run(`(function() {
        const SS = Game.Soundscape, W = Game.Weather, S = Game.Sound;
        const saved = {force: W.force, forceSnow: W.forceSnow, forceCover: W.forceCover};
        const rain = force => { W.force = force; W.forceSnow = 0; W.forceCover = force > 0 ? 1 : null; W.reset(); };
        S.stopMusic();
        // A stand-in Nils beside the hero, unless he's here already.
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        let eid = Game.Angler.find(), made = false;
        if (!eid) {
            eid = Game.ECS.createEntity();
            Game.ECS.addComponent(eid, 'npc', {id: 'angler'});
            Game.ECS.addComponent(eid, 'position', {x: pos.x + 2, y: pos.y});
            made = true;
        }
        const him = Game.ECS.getComponent(eid, 'position');
        const home = {x: him.x, y: him.y};
        Object.assign(him, {x: pos.x + 2, y: pos.y});
        rain(0.5);
        SS.update();
        const beforeTalk = S.music();
        Game.Events.emit('npc.talked', {eid, npc: 'angler'});
        SS.update();
        const talking = S.music();
        him.x = pos.x + SS.NILS_NEAR + 5;
        SS.update();
        const walkedAway = S.music();
        him.x = pos.x + 2;
        SS.update();
        const cameBack = S.music();   // walking back doesn't start it: only talking does
        rain(0);
        SS.update();
        if (made) Game.ECS.destroyEntity(eid); else Object.assign(him, home);
        S.stopMusic();
        Object.assign(W, saved);
        W.reset();
        return {beforeTalk, talking, walkedAway, cameBack, nils: SS.NILS_THEME, rainMusic: SS.RAIN_MUSIC};
    })()`);
    assert(result.beforeTalk === result.rainMusic, 'in the rain, the rain music: ' + JSON.stringify(result));
    assert(result.talking === result.nils, 'talking to Nils should bring his theme, over the rain music: ' + JSON.stringify(result));
    assert(result.walkedAway === result.rainMusic, 'walking away from him should bring back the rain music: ' + JSON.stringify(result));
    assert(result.cameBack === result.rainMusic, 'his theme comes from talking to him, not just from being near');
    const missing = [result.nils].filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(missing.length === 0, 'missing music (node scripts/build-sound-loops.js): ' + missing.join(', '));
}

function testFishingMusic() {
    const result = run(`(function() {
        const SS = Game.Soundscape, W = Game.Weather, S = Game.Sound, Screens = Game.Screens;
        const saved = {force: W.force, forceSnow: W.forceSnow, forceCover: W.forceCover};
        W.force = 0.5; W.forceSnow = 0; W.forceCover = 1; W.reset();
        S.stopMusic();
        Screens.reset('game');
        SS.update();
        const walking = S.music();
        // Each fishing screen brings the fishing music (screens opened bare: only their names count).
        const during = {};
        for (const [name, args] of [['cast', {target: {x: 0, y: 0}}], ['fishing', {run: {}}], ['catch', {catch: {}}], ['cleaning', {cleaning: {}}]]) {
            Screens.reset('game');
            Screens.open(name, args);
            SS.update();
            during[name] = S.music();
        }
        Screens.reset('game');
        Screens.open('stringer');
        SS.update();
        const stringer = S.music();   // the stringer itself isn't fishing...
        Screens.reset('game');
        SS.update();
        const after = S.music();      // ...and once done, the rain's music is next (after the song finishes)
        // Nils's theme playing (talked to him, still beside him), then fishing: the fishing music takes over...
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        let nils = Game.Angler.find(), made = false;
        if (!nils) {
            nils = Game.ECS.createEntity();
            Game.ECS.addComponent(nils, 'npc', {id: 'angler'});
            Game.ECS.addComponent(nils, 'position', {x: pos.x + 1, y: pos.y});
            made = true;
        }
        const him = Game.ECS.getComponent(nils, 'position'), home = {x: him.x, y: him.y};
        Object.assign(him, {x: pos.x + 1, y: pos.y});
        Game.Events.emit('npc.talked', {eid: nils, npc: 'angler'});
        SS.update();
        const talking = S.music();
        Screens.open('cast', {target: {x: 0, y: 0}});
        SS.update();
        const fishingByNils = S.music();
        Screens.reset('game');
        SS.update();
        const doneByNils = S.music();   // ...and his theme doesn't come back after
        if (made) Game.ECS.destroyEntity(nils); else Object.assign(him, home);
        S.stopMusic();
        Object.assign(W, saved);
        W.reset();
        return {walking, during, stringer, after, talking, fishingByNils, doneByNils,
            fishing: SS.FISHING, rainMusic: SS.RAIN_MUSIC, nils: SS.NILS_THEME, tracks: SS.FISHING_MUSIC};
    })()`);
    assert(result.walking === result.rainMusic, 'walking about in the rain: the rain music');
    for (const name of ['cast', 'fishing', 'catch', 'cleaning']) {
        assert(result.during[name] === result.fishing, 'the ' + name + ' screen should bring the fishing music: ' + JSON.stringify(result.during));
    }
    assert(result.stringer !== result.fishing, 'the stringer alone is not fishing');
    assert(result.after === result.rainMusic, 'done fishing, the rain music should come next: ' + JSON.stringify(result));
    assert(result.talking === result.nils, 'talking to Nils brings his theme');
    assert(result.fishingByNils === result.fishing, 'fishing beside Nils should bring the fishing music, not his theme: ' + JSON.stringify(result));
    assert(result.doneByNils === result.rainMusic, 'done fishing beside him, his theme should not come back: ' + JSON.stringify(result));
    const missing = result.tracks.filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(result.tracks.length > 1 && missing.length === 0, 'missing fishing music (node scripts/build-sound-loops.js): ' + missing.join(', '));
}

module.exports = {testSoundSettings, testRainSoundscape, testCampfireSound, testFootsteps, testNilsTheme, testFishingMusic};
