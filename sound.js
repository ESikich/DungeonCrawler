/** =========================
 *  Sound: three channels (music, ambient, sfx), each with its own volume,
 *  kept between visits (in localStorage) and set from the settings screen.
 *  =========================
 *
 *  Everything plays through the Web Audio API: a looping AudioBuffer runs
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
 *    level(name, gain, {cutoff, pan, ease})
 *                               fade it to `gain` (0-1) over about `ease`
 *                               seconds, through a low-pass filter at
 *                               `cutoff` Hz if given (a muffled, farther
 *                               sound), and from `pan` (-1 left, 0 middle,
 *                               1 right)
 *    play(url, channel, gain, {rate})
 *                               a sound once, `rate` times as fast (and
 *                               that much higher: 1.05 is a little higher)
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
 *    muffleMusic(gain, cutoff)  hear the music quieter and through a
 *                               low-pass (e.g. indoors), at once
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
    const muffle = {gain: 1, cutoff: OPEN, nodes: null};   // the music as heard (e.g. through the cottage walls)

    // A slider's share of the way up sounds about that loud when the gain is its square.
    const busGain = channel => settings[channel] * settings[channel];

    function start() {
        if (audio || !AudioContextClass) return;
        audio = new AudioContextClass();
        for (const channel of CHANNELS) {
            buses[channel] = audio.createGain();
            buses[channel].gain.value = busGain(channel);
            buses[channel].connect(audio.destination);
        }
        // All the music goes through one low-pass and level on its way to the music channel.
        const filter = audio.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = muffle.cutoff;
        const level = audio.createGain();
        level.gain.value = muffle.gain;
        filter.connect(level).connect(buses.music);
        muffle.nodes = {filter, level};
        for (const name of Object.keys(loops)) startLoop(loops[name]);
        if (musicWanted) startTrack(musicWanted);
        for (const url of preloads) load(url);
    }

    // The first key or click lets the page make sound; keys and clicks after
    // that wake it if the browser put it to sleep.
    function unlock() {
        start();
        if (audio && audio.state === 'suspended' && !document.hidden) audio.resume().catch(() => {});
    }
    if (typeof document !== 'undefined' && document.addEventListener) {
        for (const type of ['keydown', 'mousedown', 'touchstart']) document.addEventListener(type, unlock, true);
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

    // Build a loop's nodes (source -> filter -> gain -> its channel) once its sound has loaded.
    function startLoop(loop) {
        if (loop.nodes || loop.loading) return;
        loop.loading = true;
        load(loop.url).then(buffer => {
            loop.loading = false;
            if (!buffer) return;
            const source = audio.createBufferSource();
            source.buffer = buffer;
            source.loop = true;
            const length = Game.SoundLoops && Game.SoundLoops[loop.url];
            if (length) {
                source.loopStart = 0;
                source.loopEnd = Math.min(buffer.duration, length.frames / length.rate);
            }
            const filter = audio.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = loop.cutoff;
            const gain = audio.createGain();
            gain.gain.value = 0;
            const panner = audio.createStereoPanner ? audio.createStereoPanner() : null;
            let chain = source.connect(filter).connect(gain);
            if (panner) { panner.pan.value = loop.pan; chain = chain.connect(panner); }
            chain.connect(buses[loop.channel]);
            // Start partway round, so a loop doesn't always open on the same sound.
            source.start(0, Math.random() * (source.loopEnd || buffer.duration));
            loop.nodes = {source, filter, gain, panner};
            applyLoop(loop);
        });
    }

    function applyLoop(loop) {
        if (!loop.nodes) return;
        const t = audio.currentTime, tc = Math.max(0.01, loop.ease / 3);   // ~95% of the way in `ease` seconds
        loop.nodes.gain.gain.setTargetAtTime(loop.gain, t, tc);
        loop.nodes.filter.frequency.setTargetAtTime(loop.cutoff, t, tc);
        if (loop.nodes.panner) loop.nodes.panner.pan.setTargetAtTime(loop.pan, t, tc);
    }

    // --- Music ---
    //
    // musicWanted: {key, urls, delay, gap, fadeIn}, what should be playing.
    // track: what is playing, {key, urls, gap, gain: GainNode, source, start,
    // end (audio-clock seconds the play-through runs), last and upcoming
    // (urls), bag (the shuffle's urls still to come), finishing}.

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
        const t = {key, urls, gap, fadeIn, gain: audio.createGain(), source: null, start: 0, end: 0,
            last: null, upcoming: null, bag: [], finishing: false};
        t.gain.gain.value = 0;
        t.gain.connect(muffle.nodes.filter);
        track = t;
        playNext(t, audio.currentTime + delay, true);
    }

    // Play the next url through from `startAt` (or as soon as it's loaded);
    // as it ends, the next after the gap, or, if it's finishing, whatever's
    // wanted now. While one plays, the next is fetched, ready.
    function playNext(t, startAt, first) {
        const url = t.upcoming || nextUrl(t);
        t.upcoming = null;
        t.last = url;
        load(url).then(buffer => {
            if (!buffer || track !== t) return;
            const when = Math.max(audio.currentTime, startAt);
            if (first) t.gain.gain.setTargetAtTime(1, when, Math.max(0.01, t.fadeIn / 3));
            const source = audio.createBufferSource();
            source.buffer = buffer;
            source.connect(t.gain);
            source.onended = () => {
                if (track !== t || t.source !== source) return;
                if (!t.finishing) { playNext(t, audio.currentTime + t.gap, false); return; }
                t.gain.disconnect();
                track = null;
                if (musicWanted) startTrack(musicWanted);
            };
            source.start(when);
            Object.assign(t, {source, start: when, end: when + buffer.duration});
            if (t.urls.length > 1) load(t.upcoming = nextUrl(t));
        });
    }

    // Whether `t` is playing a song now (not waiting out a gap, a delay, or a download).
    const sounding = t => !!t.source && audio.currentTime >= t.start && audio.currentTime < t.end;

    function fadeOutTrack(t, fade = MUSIC_FADE_OUT) {
        const gain = t.gain.gain, now = audio.currentTime;
        const level = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(level, now);
        gain.linearRampToValueAtTime(0, now + fade);
        setTimeout(() => {
            if (t.source) { t.source.onended = null; try { t.source.stop(); } catch (e) { /* not started yet */ } }
            t.gain.disconnect();
        }, fade * 1000 + 300);
    }

    return {
        CHANNELS, DEFAULTS, settings,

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
            loops[name] = {url, channel, gain: 0, cutoff: OPEN, pan: 0, ease: 1, nodes: null, loading: false};
            if (audio) startLoop(loops[name]);
        },

        /** Fade the loop `name` to `gain` (0-1); see the top of the file. */
        level(name, gain, {cutoff = OPEN, pan = 0, ease = 1} = {}) {
            const loop = loops[name];
            if (!loop) return;
            // Each frame asks again: only pass on a real change (not the ease
            // alone, which would restart a quick change slowly partway there).
            if (Math.abs(loop.gain - gain) < 0.002 && Math.abs(loop.cutoff - cutoff) < 1 && Math.abs(loop.pan - pan) < 0.005) return;
            Object.assign(loop, {gain, cutoff, pan, ease});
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
        muffleMusic(gain, cutoff = OPEN) {
            if (muffle.gain === gain && muffle.cutoff === cutoff) return;
            Object.assign(muffle, {gain, cutoff});
            if (!muffle.nodes) return;
            const t = audio.currentTime;
            muffle.nodes.level.gain.setTargetAtTime(gain, t, 0.01);
            muffle.nodes.filter.frequency.setTargetAtTime(cutoff, t, 0.01);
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
        play(url, channel = 'sfx', gain = 1, {rate = 1} = {}) {
            if (!audio || !CHANNELS.includes(channel)) return;
            load(url).then(buffer => {
                if (!buffer) return;
                const source = audio.createBufferSource();
                source.buffer = buffer;
                source.playbackRate.value = rate;
                const g = audio.createGain();
                g.gain.value = gain;
                source.connect(g).connect(buses[channel]);
                source.start();
            });
        }
    };
})();
