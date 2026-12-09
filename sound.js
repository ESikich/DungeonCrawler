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
 *    playMusic(url, {delay, gap, fadeIn})
 *                               a piece of music on the music channel,
 *                               from its start: at once, or after `delay`
 *                               seconds (music that comes with the weather
 *                               or the time of day waits, see
 *                               Game.Soundscape; a scene's or a boss's
 *                               doesn't). Asked to stop while it waits, it
 *                               never starts. When it ends,
 *                               `gap` seconds of quiet, then again. Another
 *                               piece fades out under it.
 *    stopMusic({fade})          fade the music out over `fade` seconds
 *
 *  Browsers only let a page make sound after the player has pressed a key
 *  or clicked, so nothing starts until then: until that first press the
 *  loops only remember the level they should be at. Without Web Audio
 *  (headless, in the tests) every call does nothing.
 */

Game.Sound = (function() {
    'use strict';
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
    let musicWanted = null;    // {url, delay, gap, fadeIn}: what should be playing, even before sound can start
    let track = null;          // what is playing: {url, gap, gain: GainNode, source}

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

    // The delay counts from when the music was asked for, not from when it
    // finished loading, and on the audio clock (so it waits while the tab is hidden).
    function startTrack({url, delay, gap, fadeIn}) {
        const t = {url, gap, gain: audio.createGain(), source: null};
        t.gain.gain.value = 0;
        t.gain.connect(buses.music);
        track = t;
        const startAt = audio.currentTime + delay;
        load(url).then(buffer => {
            if (!buffer || track !== t) return;
            const when = Math.max(audio.currentTime, startAt);
            t.gain.gain.setTargetAtTime(1, when, Math.max(0.01, fadeIn / 3));
            playTrackAt(t, buffer, when);
        });
    }

    // Play it through from `when`; as it ends, line up the next time round,
    // after the gap. Timed on the audio clock, so the gap waits while the tab is hidden.
    function playTrackAt(t, buffer, when) {
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.connect(t.gain);
        source.onended = () => { if (track === t) playTrackAt(t, buffer, audio.currentTime + t.gap); };
        source.start(when);
        t.source = source;
    }

    function fadeOutTrack(t, fade) {
        t.gain.gain.cancelScheduledValues(audio.currentTime);
        t.gain.gain.setTargetAtTime(0, audio.currentTime, Math.max(0.01, fade / 3));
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
            // Each frame asks again: only pass on a real change.
            if (Math.abs(loop.gain - gain) < 0.002 && Math.abs(loop.cutoff - cutoff) < 1 && Math.abs(loop.pan - pan) < 0.005 && loop.ease === ease) return;
            Object.assign(loop, {gain, cutoff, pan, ease});
            applyLoop(loop);
        },

        /** The level a loop is fading to (0 if there's no such loop). */
        levelOf(name) {
            return loops[name] ? loops[name].gain : 0;
        },

        /** Play `url` as music, round and round with `gap` seconds of quiet between; see the top of the file. */
        playMusic(url, {delay = 0, gap = 10, fadeIn = 2} = {}) {
            if (musicWanted && musicWanted.url === url) return;
            musicWanted = {url, delay, gap, fadeIn};
            if (!audio) return;
            if (track) fadeOutTrack(track, 2);
            startTrack(musicWanted);
        },

        /** Fade the music out over `fade` seconds. */
        stopMusic({fade = 4} = {}) {
            musicWanted = null;
            if (audio && track) fadeOutTrack(track, fade);
            track = null;
        },

        /** The url of the music that should be playing, or null. */
        music() {
            return musicWanted ? musicWanted.url : null;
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
