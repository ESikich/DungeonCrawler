// Sound: the volume settings, the settings (a menu page, and a panel from the start screen), and when rain is heard.
// Headless there's no Web Audio, so these check the decisions, not the noise.
const fs = require('fs');
const path = require('path');
const {run, assert, rootDir} = require('./harness');

// Whether a sound the game plays is in the repo: its file, or for music or
// a loop built in parts (Game.SoundMusic, Game.SoundLoops with a dir), every part.
function built(url) {
    const key = JSON.stringify(url);
    const music = run(`Game.SoundMusic[${key}] || (Game.SoundLoops[${key}] && Game.SoundLoops[${key}].dir ? Game.SoundLoops[${key}] : null)`);
    if (!music) return fs.existsSync(path.join(rootDir, url));
    for (let k = 0; k < music.count; k++) {
        if (!fs.existsSync(path.join(rootDir, music.dir, String(k).padStart(2, '0') + '.ogg'))) return false;
    }
    return music.count > 0;
}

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
        // What the layout takes devices to be, from what browsers report of their pointers.
        const L = Game.Layout;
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
        const noLayoutRow = Game.Settings.ROWS.every(r => !/layout/i.test(r.label));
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
        return {defaults, clampedHigh, clampedLow, ignored, page, ambient, full, stillSettings, closed, fromStart, backToStart, devices, auto, noLayoutRow};
    })()`);
    assert(result.clampedHigh === 1 && result.clampedLow === 0, 'volumes should stay within 0-1: ' + JSON.stringify(result));
    assert(result.ignored, 'only music, ambient and sfx are channels');
    assert(result.page === 'settings', 'the menu should have a settings page, got ' + result.page);
    assert(Math.abs(result.ambient - (result.defaults.ambient - 0.2)) < 1e-9, 'left should turn the picked volume down a tenth: ' + JSON.stringify(result));
    assert(result.full === 1 && result.stillSettings, 'right should turn it up, to no more than full, without turning the page');
    assert(result.noLayoutRow, 'the controls follow the device: there should be no layout setting');
    const d = result.devices;
    assert(d.phone === 'mobile' && d.hoverlessNoMouse === 'mobile' && d.twoInOneKeyboardOff === 'mobile',
        'phones and tablets should be taken for mobile: ' + JSON.stringify(d));
    assert(d.touchLaptop === 'touchscreen' && d.touchLaptopNoCoarseQuery === 'touchscreen', 'a laptop with a touchscreen should be a touchscreen computer: ' + JSON.stringify(d));
    assert(d.laptop === 'desktop' && d.desktop === 'desktop', 'a computer without touch should be desktop: ' + JSON.stringify(d));
    const a = result.auto;
    assert(a.phone && a.phoneTouched && !a.phoneKeyboard, 'auto on a phone: touch, until a real keyboard is used: ' + JSON.stringify(a));
    assert(!a.touchLaptop && !a.touchLaptopTapped && !a.desktop, 'auto on a computer: the keyboard, even after its touchscreen is tapped: ' + JSON.stringify(a));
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
        // Daytime music by day when it's dry; the night's music at night.
        const savedTime = Game.state.timeMinutes;
        Game.state.timeMinutes = 0;
        const musicNight = musicAt(0);
        Game.state.timeMinutes = savedTime;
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
            musicDry, musicRain, musicLull, musicStopped, musicNight, musicUnderground, rainMusic: SS.RAIN_MUSIC, dungeonMusic: SS.DUNGEON_MUSIC,
            dayMusic: SS.DAY_MUSIC, nightMusic: SS.NIGHT_MUSIC, isDay: !Game.Clock.isNight(),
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
    assert(result.isDay && result.musicDry === result.dayMusic, 'a dry day outdoors should play the daytime music: ' + JSON.stringify(result));
    assert(result.musicRain === result.rainMusic, 'rain music should start in a rain, in place of the day\'s: ' + JSON.stringify(result));
    assert(result.musicLull === result.rainMusic, 'a lull in the rain should not stop the music');
    assert(result.musicStopped === result.dayMusic, 'once dry, the daytime music should come back');
    assert(result.musicNight === result.nightMusic, 'at night the nighttime music should play in place of the day\'s: ' + JSON.stringify(result));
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
    const urls = run('Game.Soundscape.RAIN.map(l => l.url).concat(Game.Soundscape.STORM.url, Game.Soundscape.RAIN_MUSIC, Game.Soundscape.DUNGEON_MUSIC, Game.Soundscape.DAY_MUSIC)');
    const missing = urls.filter(url => !built(url));
    assert(missing.length === 0, 'missing sound loops (node scripts/build-sound-loops.js): ' + missing.join(', '));
    // Each loop's true length is noted, so it loops round without the decoder's padding.
    const unmeasured = run('Game.Soundscape.RAIN.map(l => l.url).concat(Game.Soundscape.STORM.url).filter(url => !(Game.SoundLoops[url] && Game.SoundLoops[url].frames > 0))');
    assert(unmeasured.length === 0, 'loops missing from src/audio/sound-loops.js (node scripts/build-sound-loops.js): ' + unmeasured.join(', '));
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
        at(4);
        const second = C.place(pos.x - 4, pos.y, 120);
        const pair = SS.campfire();
        Game.ECS.destroyEntity(second);
        at(1);
        Game.ECS.getComponent(eid, 'campfire').until = Game.Clock.preciseMinutes() + 5;
        const low = SS.campfire();
        Game.ECS.getComponent(eid, 'campfire').until = Game.Clock.preciseMinutes() - 1;
        const out = SS.campfire();
        Game.ECS.destroyEntity(eid);
        return {none, beside, right, left, far, low, out, pair};
    })()`);
    assert(result.none === 0, 'no fire, no crackle');
    assert(result.pair.gain > result.right.gain && Math.abs(result.pair.pan) < 1e-9, 'two fires on opposite sides should be louder and centered');
    assert(Math.abs(result.beside.gain - run('Game.Soundscape.CAMPFIRE.gain')) < 1e-9, 'beside a fire it should be heard at full: ' + JSON.stringify(result.beside));
    assert(result.right.gain > 0 && result.right.gain < result.beside.gain && result.right.cutoff < result.beside.cutoff, 'farther off it should be quieter and more muffled: ' + JSON.stringify(result));
    assert(result.right.pan > 0 && result.left.pan < 0, 'it should come from the side the fire is on');
    assert(result.far.gain === 0, 'out of earshot it should be silent');
    assert(result.low.gain > 0 && result.low.gain < result.beside.gain, 'a fire burning low should be quieter');
    assert(result.out.gain === 0, 'a burned-out fire is silent');
    const url = run('Game.Soundscape.CAMPFIRE.url');
    assert(built(url) && run('!!Game.SoundLoops[Game.Soundscape.CAMPFIRE.url]'), 'the campfire loop should be built: ' + url);
}

function testHearthSound() {
    const result = run(`(function() {
        const SS = Game.Soundscape;
        Game.Controller.initGame();
        const move = (dx, dy) => Game.Controller.handleMove(dx, dy);
        const music = () => (SS.musicWanted(0) || {}).key || null;
        const musicOutside = music();
        const door = cottageDoor();
        Object.assign(Game.ECS.getComponent(Game.world.playerEid,'position'), {x:door.x,y:door.y+1});
        move(0,-1);
        const inside = Game.Areas.where() === 'cottage';
        const musicInside = music();
        const room = Game.Cottage.climate();
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        // A campfire outside, at the same numbers as the hero's place in here: not heard.
        const eid = Game.Campfire.place(pos.x, pos.y, 120);
        room.lit = true;
        const lit = SS.campfire();
        room.lit = false;
        const out = SS.campfire().gain;
        Game.ECS.destroyEntity(eid);
        Game.Controller.initGame();
        return {inside, lit, out, musicOutside, musicInside, day: !Game.Clock.isNight()};
    })()`);
    assert(result.inside, 'the test should be in the cottage');
    assert(!result.day || (result.musicOutside && result.musicInside === result.musicOutside),
        'the music outside should play on in the cottage: ' + JSON.stringify(result));
    assert(result.lit.gain > 0, 'a lit hearth should crackle: ' + JSON.stringify(result));
    assert(result.lit.gain <= run('Game.Soundscape.CAMPFIRE.gain * Game.Soundscape.HEARTH') + 1e-9, 'the hearth should be quieter than a campfire: ' + JSON.stringify(result));
    assert(result.out === 0, 'a cold hearth is silent, and fires outside are not heard: ' + JSON.stringify(result));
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
        const iceBefore = Game.Ice.onTile;
        Game.Ice.onTile = () => 1;
        const ice = SS.stepSurface(pos.x, pos.y);
        Game.Ice.onTile = iceBefore;
        row[pos.x] = Game.Tile.bridge();
        const bridge = SS.stepSurface(pos.x, pos.y);
        row[pos.x] = Game.Tile.grass();
        const grass = SS.stepSurface(pos.x, pos.y);
        row[pos.x] = saved;
        Game.Dungeons.enter();
        const p2 = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const cave = SS.stepSurface(p2.x, p2.y);
        Game.Dungeons.exit();
        SS.stepTaken();
        const sounds = ['grass', 'sand', 'water', 'ice', 'bridge', 'cave', 'snow'].map(s => SS.stepSound(s));
        return {still, step, jump, sand, water, ice, bridge, grass, cave, sounds, wade: SS.stepSound('water'), cross: SS.stepSound('bridge'), walk: SS.stepSound('grass')};
    })()`);
    assert(result.still === null, 'standing still is no step');
    assert(result.step !== null, 'a move of one tile should be a step');
    assert(result.jump === null, 'a jump (stairs, a new screen) should not be a step');
    assert(result.sand === 'sand' && result.water === 'water' && result.ice === 'ice' && result.bridge === 'bridge' && result.grass === 'grass' && result.cave === 'cave',
        'the surface underfoot: ' + JSON.stringify(result));
    assert(result.sounds.every(urls => Array.isArray(urls) && urls.length > 0 && urls.every(url => typeof url === 'string' && url.length > 0)), 'every surface should have a step sound');
    assert(result.wade.length === 5 && !result.wade.some(url => result.walk.includes(url)), 'a step in the water should splash, not tread: ' + JSON.stringify(result.wade));
    assert(result.cross.length === 2 && !result.cross.some(url => result.walk.includes(url)), 'a step on a bridge should jangle, not tread: ' + JSON.stringify(result.cross));
    const missing = result.sounds.flat().filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(missing.length === 0, 'missing step sounds (node scripts/build-sound-loops.js): ' + missing.join(', '));
}

function testDoorSounds() {
    const result = run(`(function() {
        const SS = Game.Soundscape;
        const played = [];
        for (let i = 0; i < 200; i++) played.push(SS.door());
        return {doors: SS.DOORS, played};
    })()`);
    assert(result.doors.length === 8, 'eight door sounds: ' + result.doors.length);
    const missing = result.doors.filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(missing.length === 0, 'missing door sounds (node scripts/build-sound-loops.js): ' + missing.join(', '));
    assert(result.played.every((url, i) => result.doors.includes(url) && (i === 0 || url !== result.played[i - 1])), 'a door sound should never play twice running');
    assert(new Set(result.played).size === 8, 'every door sound should get played');
}

function testSplashSounds() {
    const result = run(`(function() {
        const SS = Game.Soundscape;
        const lists = {hook: SS.SPLASHES.hook, land: SS.SPLASHES.land, cast: SS.CASTS, reel: SS.REELS, stairs: SS.STAIRS};
        const playOne = {hook: () => SS.splash('hook'), land: () => SS.splash('land'), cast: () => SS.cast(), reel: () => SS.reel().url, stairs: () => SS.stairs()};
        const played = {};
        for (const kind in lists) { played[kind] = []; for (let i = 0; i < 200; i++) played[kind].push(playOne[kind]()); }
        const reel = SS.reel({empty: true});
        reel.sound.stop();   // (no audio in the tests: does nothing, but mustn't throw)
        Game.Screens.reset('start');
        SS.update();
        const level = name => Game.Sound.levelOf(name);
        const threeTiles = new Game.Sound.TileAmbience(SS.FIRE_NEAR, SS.FIRE_HEAR);
        threeTiles.add(3, 0);
        const titleMix = level('night') === SS.NIGHT.gain && level('owls') === SS.OWLS.gain &&
            level('waves') > 0 && level('surf') === 0 && level('birds') === 0 &&
            Math.abs(level('campfire') - SS.CAMPFIRE.gain * threeTiles.gain) < 1e-9;
        Game.Screens.reset('game');
        SS.update();
        const gameFire = Math.abs(level('campfire') - SS.campfire().gain) < 0.002;
        return {lists, played, stoppable: typeof reel.sound.stop === 'function', titleMix, gameFire};
    })()`);
    for (const kind of Object.keys(result.lists)) {
        const takes = result.lists[kind], played = result.played[kind];
        const missing = takes.filter(url => !fs.existsSync(path.join(rootDir, url)));
        assert(missing.length === 0, 'missing sounds (node scripts/build-sound-loops.js): ' + missing.join(', '));
        assert(played.every((url, i) => takes.includes(url) && (i === 0 || url !== played[i - 1])), `a ${kind} sound should never play twice running`);
        assert(new Set(played).size === takes.length, `every ${kind} sound should get played`);
    }
    assert(result.stoppable, 'the reel should hand back a sound that can be stopped when the fish is landed');
    assert(result.titleMix && result.gameFire, 'the title should sound like a nighttime lakeshore with a fire three tiles away, then switch to the game mix');
}

function testWavesSound() {
    // Waves: full beside open water, from its side, fading with distance;
    // the ocean louder than a lake; none far from water. (wavesAt, on a made-up screen.)
    const result = run(`(function() {
        const SS = Game.Soundscape, T = Game.Tile;
        const grid = [];
        for (let y = 0; y < 25; y++) {
            const row = [];
            for (let x = 0; x < 40; x++) row.push(x >= 30 ? T.ocean() : T.grass());
            grid.push(row);
        }
        const beside = SS.wavesAt(grid, {x: 29, y: 12});
        const mid = SS.wavesAt(grid, {x: 26, y: 12});
        const far = SS.wavesAt(grid, {x: 19, y: 12});
        const lakeGrid = grid.map(row => row.map(t => t.kind === 'ocean' ? T.water() : t));
        const lakeTile = lakeGrid[12][30];
        const lake = T.isIce(lakeTile) ? null : SS.wavesAt(lakeGrid, {x: 29, y: 12});
        const smallShore = [[T.ocean(), T.grass(), T.grass()]];
        const single = SS.wavesAt(smallShore, {x: 1, y: 0}).gain;
        smallShore[0][2] = T.ocean();
        const pair = SS.wavesAt(smallShore, {x: 1, y: 0}).gain;
        smallShore[0][2] = lakeTile;
        const mixed = SS.wavesAt(smallShore, {x: 1, y: 0}).layers;
        return {beside, mid, far, lake, single, pair, mixed, kinds: SS.WAVES_KIND, built: !!Game.SoundLoops[SS.WAVES.url], url: SS.WAVES.url};
    })()`);
    const show = JSON.stringify(result);
    assert(result.built && built(result.url), 'the waves loop should be built: ' + result.url);
    assert(0 < result.single && result.single < result.pair && result.pair < result.beside.gain, 'more nearby ocean tiles should sound louder: ' + show);
    assert(result.beside.loop.url === 'assets/sound/ambience/surf.ogg' && built(result.beside.loop.url), 'the ocean should play the built surf loop');
    if (result.lake) assert(result.lake.loop.url === result.url, 'lakes should play the waves loop');
    if (result.lake) assert(result.mixed.surf.gain > 0 && result.mixed.waves.gain > 0 && result.mixed.surf.pan < 0 && result.mixed.waves.pan > 0, 'both shores should play from their own sides');
    assert(Math.abs(result.beside.gain - result.kinds.ocean.gain) < 1e-9, 'beside the ocean the waves should be full: ' + show);
    assert(result.beside.pan > 0, 'the waves should come from the side the water is on: ' + show);
    assert(result.mid.gain > 0 && result.mid.gain < result.beside.gain, 'farther off, the waves should be quieter: ' + show);
    assert(result.far.gain === 0, 'far from water, no waves: ' + show);
    if (result.lake) assert(result.lake.gain < result.beside.gain && result.lake.cutoff < result.beside.cutoff, 'a lake should only lap, quieter and duller: ' + show);
}

function testBattleSounds() {
    const result = run(`(function() {
        const SS = Game.Soundscape;
        const urls = [SS.BATTLE_START, SS.LEVEL_UP];
        for (const kind in SS.COMBAT) urls.push(...(SS.COMBAT[kind].urls || [SS.COMBAT[kind].url]));
        const played = ['hit', 'critical', 'miss', 'guard'].map(kind => SS.combat(kind, {delay: 0.1}));
        return {urls, played, unknown: SS.combat('nothing'), start: SS.battleStart(), levelUp: SS.levelUp()};
    })()`);
    const missing = result.urls.filter(url => !fs.existsSync(path.join(rootDir, url)));
    assert(missing.length === 0, 'missing battle sounds (node scripts/build-sound-loops.js): ' + missing.join(', '));
    assert(result.played.every(url => result.urls.includes(url)), 'each kind of blow should play its sound: ' + JSON.stringify(result.played));
    assert(result.unknown === null, 'an unknown kind of blow should play nothing');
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
    const missing = [result.nils].filter(url => !built(url));
    assert(missing.length === 0, 'missing music (node scripts/build-sound-loops.js): ' + missing.join(', '));
}

function testBattleMusic() {
    const result = run(`(function() {
        const SS = Game.Soundscape, S = Game.Sound, Screens = Game.Screens;
        S.stopMusic();
        Screens.reset('game');
        SS.update();
        const before = S.music();
        // Fishing, then a fight breaks out: the battle music comes first.
        Screens.open('cast', {target: {x: 0, y: 0}});
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const goblin = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), pos.x + 1, pos.y);
        Game.Battle.begin(goblin, 'player');
        SS.update();
        const fighting = S.music();
        Game.Battle.end();
        Game.ECS.destroyEntity(goblin);
        Screens.reset('game');
        SS.update();
        const after = S.music();
        S.stopMusic();
        return {before, fighting, after};
    })()`);
    const battle = run('Game.Soundscape.BATTLE_MUSIC');
    assert(result.fighting === battle, 'a battle should bring its music, even over fishing: ' + JSON.stringify(result));
    assert(result.before !== battle && result.after !== battle, 'no battle music out of a battle: ' + JSON.stringify(result));
    assert(built(battle), 'the battle music should be built: ' + battle);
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
    const missing = result.tracks.filter(url => !built(url));
    assert(result.tracks.length > 1 && missing.length === 0, 'missing fishing music (node scripts/build-sound-loops.js): ' + missing.join(', '));
}

function testWildlifeSounds() {
    const result = run(`(function() {
        const W = Game.Weather, SS = Game.Soundscape;
        const savedTime = Game.state.timeMinutes;
        const savedDay = Game.state.day;
        const at = (minutes, temp, precip = 0, doy = 180) => {
            Game.state.timeMinutes = minutes;
            Game.state.day = savedDay - Game.Climate.dayOfYear(savedDay) + doy;
            W.releaseOverrides(); W.force = null;
            Object.assign(W.overrides, {precip, temp, storm: 0, snow: 0});
            W.reset();
            return SS.wildlife(SS.rain());
        };
        const midnight = at(0, 70), noon = at(720, 70), cold = at(0, 40), cool = at(0, 55), rain = at(0, 70, 0.8);
        const hotNoon = at(720, 90), hotMidnight = at(0, 90), hotRain = at(720, 90, 0.8);
        // Around sunrise: the crickets fading out as the birds come up, both partway.
        const sunrise = Math.round(Game.Clock.sunrise());
        const preDawn = at(sunrise - 30, 70), atSunrise = at(sunrise, 70), afterSunrise = at(sunrise + 30, 70);
        const january = at(720, 70, 0, 15), april = at(720, 70, 0, 120), lateNovember = at(720, 70, 0, 330);
        Game.Dungeons.enter();
        const underground = at(0, 70);
        Game.Dungeons.exit();
        Game.state.timeMinutes = savedTime;
        Game.state.day = savedDay;
        W.releaseOverrides();
        W.reset();
        return {midnight, noon, cold, cool, rain, underground, hotNoon, hotMidnight, hotRain, january, april, lateNovember, preDawn, atSunrise, afterSunrise,
            full: SS.NIGHT.gain, fullOwls: SS.OWLS.gain, fullCicadas: SS.CICADAS.gain, fullBirds: SS.BIRDS.gain};
    })()`);
    const show = JSON.stringify(result);
    assert(Math.abs(result.midnight.night - result.full) < 1e-9, 'a warm night outdoors should be heard at full: ' + show);
    assert(result.noon.night === 0, 'no night insects at noon: ' + show);
    assert(result.cold.night === 0 && result.cool.night > 0 && result.cool.night < result.full, 'insects fall quiet as it cools: ' + show);
    assert(result.rain.night === 0, 'insects hush in the rain: ' + show);
    assert(result.underground.night === 0 && result.underground.cicadas === 0, 'no insects underground: ' + show);
    assert(Math.abs(result.hotNoon.cicadas - result.fullCicadas) < 1e-9 && result.hotNoon.night === 0, 'cicadas, not crickets, on a hot afternoon: ' + show);
    assert(result.noon.cicadas === 0, 'no cicadas on a mild day: ' + show);
    assert(result.hotMidnight.cicadas === 0, 'no cicadas at night: ' + show);
    assert(result.hotRain.cicadas === 0, 'cicadas hush in the rain: ' + show);
    assert(Math.abs(result.april.birds - result.fullBirds) < 1e-9 && Math.abs(result.noon.birds - result.fullBirds) < 1e-9, 'birds sing on spring and summer days: ' + show);
    assert(result.january.birds === 0, 'no birds in winter: ' + show);
    assert(result.lateNovember.birds > 0 && result.lateNovember.birds < result.fullBirds, 'birds thin out through the fall: ' + show);
    assert(result.midnight.birds === 0 && result.rain.birds === 0, 'no birds at night or in the rain: ' + show);
    const fullNight = result.full, fullBirds = result.fullBirds;
    assert(result.preDawn.birds > 0 && result.preDawn.birds < 0.25 * fullBirds, 'the birds should start faintly before sunrise: ' + show);
    assert(result.atSunrise.birds > result.preDawn.birds && result.afterSunrise.birds > result.atSunrise.birds, 'the birds should swell through the dawn: ' + show);
    assert(result.preDawn.night > result.atSunrise.night && result.atSunrise.night > 0 && result.atSunrise.night < fullNight,
        'the crickets should fade out across the dawn, overlapping the birds: ' + show);
    assert(result.afterSunrise.night === 0, 'the crickets should be gone a while after sunrise: ' + show);
    assert(Math.abs(result.midnight.owls - result.fullOwls) < 1e-9 && Math.abs(result.cold.owls - result.fullOwls) < 1e-9,
        'owls should call on any night, warm or cold: ' + show);
    assert(result.noon.owls === 0 && result.rain.owls === 0 && result.underground.owls === 0, 'no owls by day, in the rain or underground: ' + show);
    for (const loop of ['NIGHT', 'OWLS', 'CICADAS', 'BIRDS']) {
        const url = run('Game.Soundscape.' + loop + '.url');
        assert(built(url) && run('!!Game.SoundLoops[Game.Soundscape.' + loop + '.url]'), 'the wildlife loop should be built: ' + url);
    }
}

module.exports = {testSoundSettings, testRainSoundscape, testCampfireSound, testHearthSound, testWildlifeSounds, testFootsteps, testDoorSounds, testSplashSounds, testWavesSound, testBattleSounds, testNilsTheme, testFishingMusic, testBattleMusic};
