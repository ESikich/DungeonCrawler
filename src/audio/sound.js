/** =========================
 *  Sound: three channels (music, ambient, sfx), each with its own volume,
 *  kept between visits (in localStorage) and set from the settings screen.
 *  =========================
 *
 *  Everything plays through the Web Audio API. Music and the long loops
 *  come in parts (see Music, below), so they're never decoded whole, and a
 *  loop only plays while it can be heard. A looping AudioBuffer runs
 *  round without the gap an <audio loop> leaves, which matters for the
 *  ambient loops (rain), whose seams are crossfaded by
 *  scripts/build-sound-loops.js. That script also notes each loop's true
 *  length (Game.SoundLoops, in sound-loops.js): a compressed file (.ogg) can
 *  decode with a little padding at the end, so a loop runs round exactly
 *  that length, never into the padding. Sounds are fetched, so the game has
 *  to be served (npm start), not opened from file://.
 *
 *    loop(name, url, channel)   a named loop, made (and fetched) the first
 *                               time it's asked for; it starts silent
 *    level(name, gain, {cutoff, highpass, pan, ease})
 *                               fade it to `gain` (0-1) over about `ease`
 *                               seconds, through a low-pass filter at
 *                               `cutoff` Hz if given (a muffled, farther
 *                               sound), and from `pan` (-1 left, 0 middle,
 *                               1 right)
 *    play(url, channel, gain, {rate, delay})
 *                               a sound once, `rate` times as fast (and
 *                               that much higher: 1.05 is a little higher),
 *                               `delay` seconds from now (0: at once);
 *                               returns {stop(fade, after)}: fade it out over
 *                               `fade` seconds, `after` seconds from now
 *                               (stopped before it has loaded, it never starts)
 *    preload(url)               fetch a sound now, so its first play() isn't
 *                               late (a footstep has to land with the step)
 *    playMusic(key, {url, urls, delay, gap, fadeIn, afterCurrent})
 *                               a piece of music on the music channel (or
 *                               a list of them under one key, played
 *                               shuffled, one after another),
 *                               from its start: at once, or after `delay`
 *                               seconds (music that comes with the weather
 *                               or the time of day waits, see
 *                               Game.Soundscape; a scene's or a boss's
 *                               doesn't). Asked to stop while it waits, it
 *                               never starts. With `afterCurrent`, the song
 *                               playing now finishes first, instead of
 *                               fading out under it. When it ends,
 *                               `gap` seconds of quiet, then again. Another
 *                               piece fades out under it.
 *    stopMusic({fade, afterCurrent})
 *                               fade the music out over `fade` seconds, or
 *                               let the song playing now finish
 *    muffleMusic(gain, cutoff, highpass)  hear the music quieter and through a
 *                               low-pass (e.g. indoors), at once
 *    reverb(wet, {ease})        how much of the sound effects echo, as in a
 *                               stone room (0 none: outdoors), fading there
 *                               over about `ease` seconds. The echo is made
 *                               here (see impulse()), not from a recording.
 *    cutShort(key, {fade})      a `key` song being let finish fades out
 *                               now after all (e.g. fishing music, once
 *                               you walk away from the water)
 *
 *  Browsers only let a page make sound after the player has pressed a key
 *  or clicked, so nothing starts until then: until that first press the
 *  loops only remember the level they should be at. Without Web Audio
 *  (headless, in the tests) every call does nothing.
 */

Game.Sound = (function() {
    'use strict';
    const MUSIC_FADE_OUT = 3; // seconds
    const CHANNELS = ['music', 'ambient', 'sfx'];
    const DEFAULTS = {music: 0.7, ambient: 0.8, sfx: 0.8};
    const KEY = 'dungeonDurgon.sound';
    const storage = typeof localStorage !== 'undefined' ? localStorage : null;
    const AudioContextClass = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    const OPEN = 20000;   // a low-pass filter's cutoff (Hz) that lets everything through

    const settings = Object.assign({}, DEFAULTS);
    try {
        const saved = JSON.parse(storage && storage.getItem(KEY)) || {};
        for (const key of CHANNELS) if (typeof saved[key] === 'number') settings[key] = Math.max(0, Math.min(1, saved[key]));
    } catch (e) { /* none saved, or unreadable: the defaults */ }

    let audio = null;          // the AudioContext, made at the first key or click
    const buses = {};          // a GainNode per channel, set to its volume
    const buffers = {};        // url -> promise of the decoded AudioBuffer
    const loops = {};          // name -> {url, channel, gain, cutoff, pan, ease, nodes}
    const preloads = new Set(); // urls to fetch as soon as sound can start
    let musicWanted = null;    // what should be playing, even before sound can start (see Music, below)
    let track = null;          // what is playing
    const muffle = {gain: 1, cutoff: OPEN, highpass: 0, nodes: null};   // the music as heard (e.g. through the cottage walls)
    const echo = {wet: 0, node: null};   // the sound effects' reverb: how much, and its level once made

    // The echo of a stone room: REVERB_TIME seconds of noise dying away
    // (60 dB over that), darker as it goes (stone soaks up the highs), after
    // REVERB_GAP of quiet (the sound reaching the walls and back). Each ear
    // gets its own noise, so the echo is all round, not in the middle.
    const REVERB_TIME = 1.8, REVERB_GAP = 0.012;
    function impulse() {
        const rate = audio.sampleRate, length = Math.round((REVERB_GAP + REVERB_TIME) * rate);
        const buffer = audio.createBuffer(2, length, rate);
        for (let c = 0; c < 2; c++) {
            const data = buffer.getChannelData(c);
            let low = 0;
            for (let i = Math.round(REVERB_GAP * rate); i < length; i++) {
                const t = i / rate - REVERB_GAP;
                const decay = Math.pow(10, -3 * t / REVERB_TIME);       // -60 dB at REVERB_TIME
                const smooth = 0.25 + 0.7 * Math.min(1, t / REVERB_TIME * 2); // one-pole low-pass, closing as it dies
                low += (1 - smooth) * ((Math.random() * 2 - 1) - low);
                data[i] = low * decay;
            }
        }
        return buffer;
    }

    // A slider's share of the way up sounds about that loud when the gain is its square.
    const busGain = channel => settings[channel] * settings[channel] * Game.SoundMix.master * Game.SoundMix.channels[channel];
    const soundGain = url => Game.SoundMix.sounds[url] ?? 1;

    // Keep recording trim independent of scene envelopes, including scheduled fades.
    const activeTrims = new Map();
    function recordingTrim(url, source) {
        const trim = audio.createGain();
        trim.gain.value = soundGain(url);
        activeTrims.set(trim, url);
        source.addEventListener('ended', () => {
            activeTrims.delete(trim);
            trim.disconnect();
        }, {once: true});
        source.connect(trim);
        return trim;
    }

    function highpassNode(hz) {
        const node = audio.createBiquadFilter();
        node.type = 'highpass';
        node.frequency.value = hz;
        node.Q.value = -3.01; // No resonant peak at the cottage cutoff.
        return node;
    }

    function start() {
        if (audio || !AudioContextClass) return;
        audio = new AudioContextClass();
        for (const channel of CHANNELS) {
            buses[channel] = audio.createGain();
            buses[channel].gain.value = busGain(channel);
            buses[channel].connect(audio.destination);
        }
        // All the music goes through the scene filters and level on its way to the music channel.
        const filter = audio.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = muffle.cutoff;
        const level = audio.createGain();
        level.gain.value = muffle.gain;
        const highpass = highpassNode(muffle.highpass);
        filter.connect(highpass).connect(level).connect(buses.music);
        muffle.nodes = {filter, highpass, level};
        // The sound effects, as they are and also through the echo, at its level.
        const convolver = audio.createConvolver();
        convolver.buffer = impulse();
        echo.node = audio.createGain();
        echo.node.gain.value = echo.wet;
        buses.sfx.connect(convolver).connect(echo.node).connect(audio.destination);
        for (const name of Object.keys(loops)) startLoop(loops[name]);
        if (musicWanted) startTrack(musicWanted);
        for (const url of preloads) load(url);
    }

    // The first key or click lets the page make sound; keys and clicks after
    // that wake it if the browser put it to sleep. A touch only allows sound
    // once it ends (touchend, pointerup, click): a context made on touchstart
    // stays suspended until the next try, so try at both ends of a touch.
    function unlock() {
        start();
        if (audio && audio.state === 'suspended' && !document.hidden) audio.resume().catch(() => {});
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
        for (const type of ['keydown', 'mousedown', 'touchstart', 'touchend', 'pointerup', 'click']) document.addEventListener(type, unlock, true);
        // Quiet while the tab is hidden (the game stops there too).
        document.addEventListener('visibilitychange', () => {
            if (!audio) return;
            if (document.hidden) audio.suspend().catch(() => {});
            else audio.resume().catch(() => {});
        });
    }

    function load(url) {
        if (!buffers[url]) {
            buffers[url] = fetch(url)
                .then(r => { if (!r.ok) throw new Error(r.status + ' ' + url); return r.arrayBuffer(); })
                .then(data => audio.decodeAudioData(data))
                .catch(err => { console.warn('Sound not loaded:', url, err.message || err); return null; });
        }
        return buffers[url];
    }

    // A loop's nodes (its sound -> filter -> highpass -> gain -> panner -> its
    // channel), made once sound can start. Its sound only plays while it can
    // be heard: SILENT_STOP seconds after its level reaches 0 it stops and
    // lets go of its samples, and turned up again it starts somewhere new.
    // A long loop is in parts (Game.SoundLoops[url].dir, as music is: see
    // Music, below), decoded one ahead and run round and round.
    const SILENT_STOP = 30;   // seconds
    function startLoop(loop) {
        if (loop.nodes) return;
        const filter = audio.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = loop.cutoff;
        const gain = audio.createGain();
        gain.gain.value = 0;
        const panner = audio.createStereoPanner ? audio.createStereoPanner() : null;
        const highpass = highpassNode(loop.highpass);
        let chain = filter.connect(highpass).connect(gain);
        if (panner) { panner.pan.value = loop.pan; chain = chain.connect(panner); }
        chain.connect(buses[loop.channel]);
        loop.nodes = {filter, highpass, gain, panner};
        applyLoop(loop);
    }

    function applyLoop(loop) {
        if (!loop.nodes) return;
        const t = audio.currentTime, tc = Math.max(0.01, loop.ease / 3);   // ~95% of the way in `ease` seconds
        loop.nodes.gain.gain.setTargetAtTime(loop.gain, t, tc);
        loop.nodes.filter.frequency.setTargetAtTime(loop.cutoff, t, tc);
        loop.nodes.highpass.frequency.setTargetAtTime(loop.highpass, t, tc);
        if (loop.nodes.panner) loop.nodes.panner.pan.setTargetAtTime(loop.pan, t, tc);
        if (loop.gain > 0) {
            clearTimeout(loop.stopTimer);
            loop.stopTimer = 0;
            if (!loop.player) loop.player = loopPlayer(loop.url, loop.nodes.filter);
        } else if (loop.player && !loop.stopTimer) {
            loop.stopTimer = setTimeout(() => {
                loop.stopTimer = 0;
                if (loop.gain > 0 || !loop.player) return;
                loop.player.stop();
                loop.player = null;
            }, (loop.ease + SILENT_STOP) * 1000);
        }
    }

    // A loop's sound, from somewhere along it, round and round into `input`;
    // returns {stop()}.
    function loopPlayer(url, input) {
        const trim = audio.createGain();   // the recording's own level
        trim.gain.value = soundGain(url);
        activeTrims.set(trim, url);
        trim.connect(input);
        const sources = new Set();
        const player = {
            stopped: false,
            stop() {
                player.stopped = true;
                for (const source of sources) { try { source.stop(); } catch (e) { /* not started yet */ } }
                sources.clear();
                trim.disconnect();
                activeTrims.delete(trim);
            }
        };
        const m = Game.SoundLoops && Game.SoundLoops[url];
        if (!m || !m.dir) {
            // Whole: one buffer (kept, as short ones are), looped exactly its true length.
            load(url).then(buffer => {
                if (!buffer || player.stopped) return;
                const source = audio.createBufferSource();
                source.buffer = buffer;
                source.loop = true;
                if (m) {
                    source.loopStart = 0;
                    source.loopEnd = Math.min(buffer.duration, m.frames / m.rate);
                }
                source.connect(trim);
                source.start(0, Math.random() * (source.loopEnd || buffer.duration));
                sources.add(source);
            });
            return player;
        }
        const length = k => Math.min(m.part, m.frames - k * m.part) / m.rate;
        const file = k => m.dir + '/' + String(k).padStart(2, '0') + '.ogg';
        // Part k from `at` on the audio clock (what a late part missed is
        // skipped), and once it plays, the next: after the last, the first.
        const play = (k, at, buffer) => {
            if (player.stopped) return;
            const end = at + length(k), late = Math.max(0, audio.currentTime - at);
            if (at + late < end) {
                const source = audio.createBufferSource();
                source.buffer = buffer;
                source.connect(trim);
                source.onended = () => sources.delete(source);
                source.start(at + late, late, end - at - late);
                sources.add(source);
            }
            const next = (k + 1) % m.count;
            afterAudioTime(Math.min(at + late, end), () => {
                if (player.stopped) return;
                decodeOnce(file(next)).then(b => { if (b) play(next, end, b); });
            });
        };
        // Start partway round, so a loop doesn't always open on the same sound.
        const first = Math.floor(Math.random() * m.count);
        decodeOnce(file(first)).then(buffer => {
            if (buffer && !player.stopped) play(first, audio.currentTime - Math.random() * length(first) * 0.9, buffer);
        });
        return player;
    }

    // --- Music ---
    //
    // musicWanted: {key, urls, delay, gap, fadeIn}, what should be playing.
    // track: what is playing, {key, urls, gap, gain: GainNode, song (the
    // play-through now: see playNext), last and upcoming (urls), bag (the
    // shuffle's urls still to come), finishing}.
    //
    // A song built by scripts/build-sound-loops.js comes in parts of 12 s
    // (Game.SoundMusic). Decoded whole, a song is tens of MB of samples, and
    // handing that over stalls a phone for 40-80 ms; so one part is decoded
    // ahead of the one playing, and each starts on the audio clock exactly as
    // the one before ends. A part goes once it has played. Music from
    // elsewhere (an MP3) plays whole.

    function songPlan(url) {
        const m = Game.SoundMusic && Game.SoundMusic[url];
        if (!m) return null;
        return {
            count: m.count,
            duration: m.frames / m.rate,
            url: k => m.dir + '/' + String(k).padStart(2, '0') + '.ogg',
            at: k => k * m.part / m.rate,                 // where part k starts in the song
            length: k => Math.min(m.part, m.frames - k * m.part) / m.rate
        };
    }

    // Fetch and decode, not kept (unlike load).
    function decodeOnce(url) {
        return fetch(url)
            .then(r => { if (!r.ok) throw new Error(r.status + ' ' + url); return r.arrayBuffer(); })
            .then(data => audio.decodeAudioData(data))
            .catch(err => { console.warn('Sound not loaded:', url, err.message || err); return null; });
    }

    const shuffled = list => {
        const a = list.slice();
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        return a;
    };

    // The next url to play: the only one, or the next from a shuffle of
    // them all (each once before any again, never the same twice running).
    function nextUrl(t) {
        if (t.urls.length === 1) return t.urls[0];
        if (!t.bag.length) {
            t.bag = shuffled(t.urls);
            if (t.bag[t.bag.length - 1] === t.last) t.bag.unshift(t.bag.pop());
        }
        return t.bag.pop();
    }

    // The delay counts from when the music was asked for, not from when it
    // finished loading, and on the audio clock (so it waits while the tab is hidden).
    function startTrack({key, urls, delay, gap, fadeIn}) {
        const t = {key, urls, gap, fadeIn, gain: audio.createGain(), song: null,
            last: null, upcoming: null, bag: [], finishing: false};
        t.gain.gain.value = 0;
        t.gain.connect(muffle.nodes.filter);
        track = t;
        playNext(t, audio.currentTime + delay, true);
    }

    // Play the next url through from `startAt` (or as soon as its start is
    // loaded); as it ends, the next after the gap, or, if it's finishing,
    // whatever's wanted now. A song: {url, plan, trim (its recording level),
    // start and end (audio-clock seconds), sources (parts started or waiting
    // to), lastEnd (where the parts scheduled so far run to), dropped}.
    function playNext(t, startAt, first) {
        const url = t.upcoming || nextUrl(t);
        t.upcoming = null;
        t.last = url;
        const plan = songPlan(url);
        const song = {url, plan, trim: null, start: 0, end: 0, sources: new Set(), lastEnd: 0, dropped: false};
        t.song = song;
        (plan ? decodeOnce(plan.url(0)) : load(url)).then(buffer => {
            if (!buffer || song.dropped || track !== t || t.song !== song) return;
            const when = Math.max(audio.currentTime, startAt);
            if (first) t.gain.gain.setTargetAtTime(1, when, Math.max(0.01, t.fadeIn / 3));
            song.trim = audio.createGain();
            song.trim.gain.value = soundGain(url);
            activeTrims.set(song.trim, url);
            song.trim.connect(t.gain);
            Object.assign(song, {start: when, end: when + (plan ? plan.duration : buffer.duration)});
            playPart(t, song, 0, buffer);
            if (t.urls.length > 1) {
                t.upcoming = nextUrl(t);
                if (!songPlan(t.upcoming)) load(t.upcoming);
            }
        });
    }

    // Start part k of the song at its time (a part that comes late skips
    // what it missed), then fetch the next.
    function playPart(t, song, k, buffer) {
        const plan = song.plan;
        const last = !plan || k === plan.count - 1;
        const at = song.start + (plan ? plan.at(k) : 0);
        const end = at + (plan ? plan.length(k) : buffer.duration);
        const late = Math.max(0, audio.currentTime - at);
        if (at + late >= end) { partsRanOut(t, song); return; }
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(song.trim);
        source.onended = () => {
            song.sources.delete(source);
            if (last) songEnded(t, song);
        };
        // A decoder can pad a part's end: play exactly its length.
        source.start(at + late, late, end - at - late);
        song.sources.add(source);
        song.lastEnd = end;
        // The next part once this one is playing: a part's length ahead,
        // and no more than two decoded at a time.
        if (!last) afterAudioTime(at + late, () => {
            if (song.dropped) return;
            decodeOnce(plan.url(k + 1)).then(next => {
                if (song.dropped) return;
                if (next) playPart(t, song, k + 1, next);
                else partsRanOut(t, song);
            });
        });
    }

    // Call fn once the audio clock reaches `time` (it stands still while the
    // context is suspended, so check again rather than trust one timeout).
    function afterAudioTime(time, fn) {
        const wait = time - audio.currentTime;
        if (wait <= 0) fn();
        else setTimeout(() => afterAudioTime(time, fn), Math.max(50, wait * 1000));
    }

    // A part that didn't load: the song ends where the parts before it do.
    function partsRanOut(t, song) {
        setTimeout(() => songEnded(t, song), Math.max(0, song.lastEnd - audio.currentTime) * 1000);
    }

    function songEnded(t, song) {
        if (song.dropped) return;
        song.dropped = true;
        song.trim.disconnect();
        activeTrims.delete(song.trim);
        if (track !== t || t.song !== song) return;
        if (!t.finishing) { playNext(t, audio.currentTime + t.gap, false); return; }
        t.gain.disconnect();
        track = null;
        if (musicWanted) startTrack(musicWanted);
    }

    // Whether `t` is playing a song now (not waiting out a gap, a delay, or a download).
    const sounding = t => !!t.song && t.song.end > 0 && audio.currentTime >= t.song.start && audio.currentTime < t.song.end;

    function fadeOutTrack(t, fade = MUSIC_FADE_OUT) {
        const gain = t.gain.gain, now = audio.currentTime;
        const level = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(level, now);
        gain.linearRampToValueAtTime(0, now + fade);
        const song = t.song;
        if (song) song.dropped = true;   // no more parts
        setTimeout(() => {
            if (song) {
                for (const source of song.sources) { source.onended = null; try { source.stop(); } catch (e) { /* not started yet */ } }
                song.sources.clear();
                if (song.trim) { song.trim.disconnect(); activeTrims.delete(song.trim); }
            }
            t.gain.disconnect();
        }, fade * 1000 + 300);
    }

    // Accumulate the energy of audible tiles for one ambience loop before applying its channel gain.
    class TileAmbience {
        constructor(near, reach, fullTiles = 1) {
            this.near = near;
            this.reach = reach;
            this.fullTiles = fullTiles;
            this.energy = 0;
            this.panSum = 0;
            this.proximitySum = 0;
        }

        add(distance, pan, strength = 1, floor = 0) {
            const t = Math.min(1, Math.max(0, (distance - this.near) / (this.reach - this.near)));
            const proximity = 1 - t * t * (3 - 2 * t);
            const weight = Math.max(floor, proximity * this.near / Math.max(this.near, distance));
            const energy = (weight * strength) ** 2;
            this.energy += energy;
            this.panSum += energy * pan;
            this.proximitySum += energy * Math.max(floor, proximity);
        }

        get gain() { return Math.min(1, Math.sqrt(this.energy / this.fullTiles)); }
        get pan() { return this.energy ? this.panSum / this.energy : 0; }
        get proximity() { return this.energy ? this.proximitySum / this.energy : 0; }
    }

    return {
        CHANNELS, DEFAULTS, settings, TileAmbience,

        /** Apply a development mix while the current scene keeps playing. */
        applyMix(mix) {
            Game.SoundMix = mix;
            if (!audio) return;
            for (const channel of CHANNELS) {
                buses[channel].gain.setTargetAtTime(busGain(channel), audio.currentTime, 0.015);
            }
            for (const [trim, url] of activeTrims) {
                trim.gain.setTargetAtTime(soundGain(url), audio.currentTime, 0.015);
            }
        },

        /** Set a channel's volume (0-1) and keep it. */
        set(channel, value) {
            if (!CHANNELS.includes(channel)) return;
            settings[channel] = Math.max(0, Math.min(1, Math.round(value * 100) / 100));
            if (storage) storage.setItem(KEY, JSON.stringify(settings));
            if (audio) buses[channel].gain.setTargetAtTime(busGain(channel), audio.currentTime, 0.03);
        },

        /** Back to the default volumes. */
        reset() {
            Object.assign(settings, DEFAULTS);
            if (storage) storage.removeItem(KEY);
            if (audio) for (const channel of CHANNELS) buses[channel].gain.setTargetAtTime(busGain(channel), audio.currentTime, 0.03);
        },

        /** Make the loop `name` playing `url` on `channel` (once; later calls do nothing). It starts silent. */
        loop(name, url, channel = 'ambient') {
            if (loops[name]) return;
            loops[name] = {url, channel, gain: 0, cutoff: OPEN, highpass: 0, pan: 0, ease: 1, nodes: null, player: null, stopTimer: 0};
            if (audio) startLoop(loops[name]);
        },

        /** Fade the loop `name` to `gain` (0-1); see the top of the file. */
        level(name, gain, {cutoff = OPEN, highpass = 0, pan = 0, ease = 1} = {}) {
            const loop = loops[name];
            if (!loop) return;
            // Each frame asks again: only pass on a real change (not the ease
            // alone, which would restart a quick change slowly partway there).
            if (Math.abs(loop.gain - gain) < 0.002 && Math.abs(loop.cutoff - cutoff) < 1 && loop.highpass === highpass && Math.abs(loop.pan - pan) < 0.005) return;
            Object.assign(loop, {gain, cutoff, highpass, pan, ease});
            applyLoop(loop);
        },

        /** The level a loop is fading to (0 if there's no such loop). */
        levelOf(name) {
            return loops[name] ? loops[name].gain : 0;
        },

        /**
         * Play the music `key` (its url, or a name for a list of `urls`,
         * shuffled), round and round with `gap` seconds of quiet between;
         * see the top of the file. With `afterCurrent`, a song playing now
         * finishes first (and `delay` counts from its end).
         */
        playMusic(key, {url, urls, delay = 0, gap = 10, fadeIn = 2, afterCurrent = false} = {}) {
            if (musicWanted && musicWanted.key === key) return;
            musicWanted = {key, urls: urls || [url || key], delay, gap, fadeIn};
            if (!audio) return;
            if (track && track.key === key) { track.finishing = false; return; }   // it was finishing: carry on
            if (track && afterCurrent && sounding(track)) { track.finishing = true; return; }
            if (track) fadeOutTrack(track);
            startTrack(musicWanted);
        },

        /** Fade the music out over `fade` seconds; with `afterCurrent`, let the song playing now finish instead. */
        stopMusic({fade, afterCurrent = false} = {}) {
            musicWanted = null;
            if (!audio || !track) return;
            if (afterCurrent && sounding(track)) { track.finishing = true; return; }
            fadeOutTrack(track, fade);
            track = null;
        },

        /**
         * A `key` song let finish (afterCurrent, above) fades out now instead,
         * and whatever's wanted starts (its delay counting from now).
         */
        cutShort(key, {fade} = {}) {
            if (!audio || !track || track.key !== key || !track.finishing) return;
            fadeOutTrack(track, fade);
            track = null;
            if (musicWanted) startTrack(musicWanted);
        },

        /**
         * Hear the music at `gain` (0-1) through a low-pass at `cutoff` Hz
         * (e.g. from inside the cottage), at once; muffleMusic(1) for as it is.
         */
        muffleMusic(gain, cutoff = OPEN, highpass = 0) {
            if (muffle.gain === gain && muffle.cutoff === cutoff && muffle.highpass === highpass) return;
            Object.assign(muffle, {gain, cutoff, highpass});
            if (!muffle.nodes) return;
            const t = audio.currentTime;
            muffle.nodes.level.gain.setTargetAtTime(gain, t, 0.01);
            muffle.nodes.filter.frequency.setTargetAtTime(cutoff, t, 0.01);
            muffle.nodes.highpass.frequency.setTargetAtTime(highpass, t, 0.01);
        },

        /** How much of the sound effects echo (0-1), fading there over about `ease` seconds. */
        reverb(wet, {ease = 0} = {}) {
            if (echo.wet === wet) return;
            echo.wet = wet;
            if (!echo.node) return;
            const t = audio.currentTime;
            echo.node.gain.cancelScheduledValues(t);
            echo.node.gain.setTargetAtTime(wet, t, Math.max(0.01, ease / 3));
        },

        /** The key of the music that should be playing, or null. */
        music() {
            return musicWanted ? musicWanted.key : null;
        },

        /** Fetch `url` now (or as soon as sound can start), ready to play. */
        preload(url) {
            if (preloads.has(url)) return;
            preloads.add(url);
            if (audio) load(url);
        },

        /** Play `url` once on `channel` at `gain`, `rate` times as fast. */
        play(url, channel = 'sfx', gain = 1, {rate = 1, delay = 0} = {}) {
            let nodes = null, stopAt = null;   // stopAt: {fade, at} (audio time) once asked to stop
            const fadeOut = () => {
                const {fade, at} = stopAt;
                nodes.g.gain.setValueAtTime(gain, at);
                nodes.g.gain.linearRampToValueAtTime(0, at + fade);
                try { nodes.source.stop(at + fade); } catch (e) { /* already over */ }
            };
            const handle = {
                stop(fade = 0.15, after = 0) {
                    if (!audio || stopAt) return;
                    stopAt = {fade: Math.max(0.005, fade), at: audio.currentTime + Math.max(0, after)};
                    if (nodes) fadeOut();
                }
            };
            if (!audio || !CHANNELS.includes(channel)) return handle;
            const startAt = audio.currentTime + Math.max(0, delay);
            load(url).then(buffer => {
                if (!buffer || (stopAt && audio.currentTime >= stopAt.at)) return;
                const source = audio.createBufferSource();
                source.buffer = buffer;
                source.playbackRate.value = rate;
                const g = audio.createGain();
                g.gain.value = gain;
                recordingTrim(url, source).connect(g).connect(buses[channel]);
                source.start(Math.max(startAt, audio.currentTime));
                nodes = {source, g};
                if (stopAt) fadeOut();
            });
            return handle;
        }
    };
})();
