// Sound: the volume settings, the settings screen, and when rain is heard.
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

        // The settings screen, from the menu: down to Ambient, left twice, then back.
        Screens.reset('game');
        const key = k => Screens.input(k, {key: k, code: k, preventDefault() {}});
        key('Escape');
        key('o');
        const opened = Screens.list().join('>');
        key('ArrowDown');
        key('ArrowLeft');
        key('ArrowLeft');
        const ambient = S.settings.ambient;
        for (let i = 0; i < 15; i++) key('ArrowRight');
        const full = S.settings.ambient;
        key('Escape');
        const back = Screens.list().join('>');
        key('Escape');
        S.reset();
        return {defaults, clampedHigh, clampedLow, ignored, opened, ambient, full, back};
    })()`);
    assert(result.clampedHigh === 1 && result.clampedLow === 0, 'volumes should stay within 0-1: ' + JSON.stringify(result));
    assert(result.ignored, 'only music, ambient and sfx are channels');
    assert(result.opened === 'game>menu>settings', 'O in the menu should open the settings over it, got ' + result.opened);
    assert(Math.abs(result.ambient - (result.defaults.ambient - 0.2)) < 1e-9, 'left should turn the picked volume down a tenth: ' + JSON.stringify(result));
    assert(result.full === 1, 'right should turn it up, to no more than full');
    assert(result.back === 'game>menu', 'Esc should go back to the menu, got ' + result.back);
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
            musicDry, musicRain, musicLull, musicStopped, musicUnderground, rainMusic: SS.RAIN_MUSIC,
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
    assert(result.musicStopped === null && result.musicUnderground === null, 'the music should stop once dry, and underground');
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
    const urls = run('Game.Soundscape.RAIN.map(l => l.url).concat(Game.Soundscape.STORM.url, Game.Soundscape.RAIN_MUSIC)');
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
    assert(Math.abs(result.beside.gain - 1) < 1e-9, 'beside a fire it should be heard at full: ' + JSON.stringify(result.beside));
    assert(result.right.gain > 0 && result.right.gain < 1 && result.right.cutoff < result.beside.cutoff, 'farther off it should be quieter and more muffled: ' + JSON.stringify(result));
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

module.exports = {testSoundSettings, testRainSoundscape, testCampfireSound, testFootsteps};
