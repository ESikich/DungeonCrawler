// Builds the game's sounds from recordings in assets/source/sound: seamless
// loops (LOOPS), sounds played once, such as footsteps (ONE_SHOTS), takes
// cut out of one recording (SPLITS), and music (MUSIC).
//
// A recording cut out of a longer one starts and ends wherever it was cut,
// so looped as it is it jumps (a click, and the sound changes) at the seam.
// Here the last CROSSFADE seconds are faded out over the first CROSSFADE
// seconds fading in, and the loop is that much shorter:
//
//   source:  [ head | middle ........................ | tail ]
//   loop:    [ head x tail | middle ........................ ]
//
// The loop's last sample is the one just before the tail, and its first is
// (almost all) the tail's first, so it runs straight on round the seam; the
// crossfade then hands over to the head. The fades are equal power (sine
// and cosine), which keeps the loudness level for noisy sounds such as rain,
// where the two ends have nothing in common to cancel or add up.
//
// `trim` cuts that many seconds off the start first: a recording decoded
// from AAC (.m4a) opens on a few milliseconds of the encoder's silence.
// `trimEnd` cuts that many off the end: a recording that fades out.
// `quality` sets a loop's Vorbis quality, in place of QUALITY.
// `width` narrows a stereo recording: what differs between left and right
// is scaled by it (1 as recorded, 0 mono), the middle left as it is.
//
// Sources are read through ffmpeg, so they can be in any format it reads
// (keep them lossless: FLAC, or WAV); the loops are written as Ogg Vorbis,
// a tenth of the size. A compressed file can come out of a decoder with a
// little padding at its end, which looped would be a gap, so the loops'
// true lengths go in src/audio/sound-loops.js (Game.SoundLoops), and Game.Sound loops
// exactly that much. Each loop is decoded again here to check its length.
// A loop longer than two parts is written in parts, as music is (below):
// the parts join end to end, and the last runs on into the first.
//
// Every loop is brought to the same loudness, TARGET_LUFS, so they mix
// evenly: drizzle as loud as a downpour, and the thunderstorm's rain as
// loud as theirs. Loudness is measured as the ear hears it (EBU R128,
// momentary, over 400 ms), and a loop's level is the median of those
// measurements: the steady bed of rain, not its loudest moments (thunder).
// A loop turned up that would clip goes through a limiter, which turns down
// only its loudest moments (the thunder claps), keeping the timing exact.
//
// A one-shot is cut at `length` seconds (the silence after it dropped, the
// last few milliseconds faded so the cut doesn't click) and brought to
// SHOT_LUFS at its loudest moment (it's too short for a steady level):
// a little above the rain, so steps carry through a downpour.
//
// Footsteps (`step: true`) are levelled by their loudest STEP_WINDOW instead,
// to STEP_LEVEL, so every surface's step is as loud as the next: 400 ms
// takes in a lone footstep's heel and toe whole, but only part of a bridge's
// rattle or a run of steps down the stairs, which then came out quieter.
//
// A recording of several takes of one sound (SPLITS) is cut into its takes
// where it falls silent (below SILENCE for at least `gap` seconds), each
// take from just before it starts to just after it dies away, then built
// like a one-shot: door1.ogg, door2.ogg, ... It must hold exactly `count`
// takes, so a change in the recording that would merge or split one fails
// the build instead of shifting every sound along. A recording with no
// silence between its takes (splashes over the lapping of the water) is cut
// at the times its `takes` give instead, [start, end] in seconds, each
// faded out over its last FADE_OUT seconds so it dies away rather than stops.
// `fadeIn` (seconds, 2 ms unless given) fades a take in that starts in
// the middle of a sound. `highpass` (Hz) filters the rumble of handling the mic out of a
// recording first, so it doesn't count toward a take's loudness.
//
// Music is played through, not looped seamlessly, so it's only brought to
// MUSIC_LUFS over the whole piece (so one piece is as loud as the next) and
// encoded. Music that came only compressed (rainMusic.mp3) is encoded again
// all the same, so it too plays in parts, at a higher `quality` (in place of
// QUALITY) so the second encoding doesn't add audible loss.
//
// A piece of music is written in parts, PART seconds each, in a folder
// named after it (music/daytime.ogg -> music/daytime/00.ogg, 01.ogg, ...),
// and Game.Sound decodes one part at a time and plays them back to back. A
// whole piece decoded at once is tens of MB of samples, and handing that to
// the page stalls a phone for 40-80 ms; a part is a few MB. The parts join
// end to end: decoded and put back together they match the piece as closely
// at a join as anywhere else, at 48 kHz and resampled to 44.1. Their lengths
// go in Game.SoundMusic.
//
// Encoding is bit-exact: the same recording builds the same file every
// time (Ogg would otherwise number each file's stream at random), so a
// rebuild only changes the files whose sound changed.
//
// Needs ffmpeg: on the PATH, or named by the FFMPEG environment variable.
//
//   node scripts/build-sound-loops.js
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const SOURCE = path.join(rootDir, 'assets', 'source', 'sound');
const OUT = path.join(rootDir, 'assets', 'sound');
const LENGTHS = path.join(rootDir, 'src/audio/sound-loops.js');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const TARGET_LUFS = -26;   // every loop's bed of rain, as loud as this
const MUSIC_LUFS = -16;    // a piece of music, over its whole length (as loud as the rain music came)
const SHOT_LUFS = -22;     // a one-shot's loudest moment, as loud as this
const STEP_LEVEL = -21;    // dBFS: a step's loudest STEP_WINDOW (RMS, rumble filtered out), as loud as this:
                           // low enough that no step's sharpest peak reaches the limiter (the game turns them up)
const STEP_WINDOW = 0.05;  // seconds
const SILENCE = -60;       // dBFS: quieter than this is the silence between takes
const CEILING = 0.89;      // the limiter keeps peaks under this (-1 dBFS: room for the encoder)
const FADE_OUT = 0.3;      // seconds: a take cut out of a sound that goes on fades out over this
const PART = 12;           // seconds of music in each part (see above)
const QUALITY = 5;   // Vorbis quality, 0-10 (5: about 160 kbit/s stereo, clean for rain)

// source file -> loop, with the crossfade and any trims in seconds.
const LOOPS = [
    // Five minutes of storm, thunder and all; its last 1.5 s fade out. A little
    // lower quality, to keep it near 5 MB.
    {source: 'thunderstorm.flac', out: 'weather/thunderstorm.ogg', crossfade: 4, trimEnd: 1.75, quality: 4},
    // Decoded from an .m4a; it grows a little louder along its 38 s, so a longer crossfade.
    {source: 'drizzle.flac', out: 'weather/drizzle.ogg', crossfade: 5, trim: 0.1},
    {source: 'rain.flac', out: 'weather/rain.ogg', crossfade: 3},
    {source: 'heavyRain.flac', out: 'weather/heavyRain.ogg', crossfade: 2.5},
    // A minute of crackling that fades in over its first 7 s and out over its last 5.
    // Recorded wide; narrowed to a third, so it sounds like one fire.
    {source: 'campfire.flac', out: 'camp/campfire.ogg', crossfade: 4, trim: 7, trimEnd: 5, width: 0.34},
    // Three and a half minutes of insects at night, steady all through. A little
    // lower quality, like the storm: it's long, and it plays under everything.
    {source: 'nightAmbience.flac', out: 'ambience/night.ogg', crossfade: 4, quality: 4},
    // A minute and a half of the night's other voices, owls among them, over
    // a quiet bed: layered over the insects (Game.Soundscape.OWLS).
    {source: 'nightAmbience2.flac', out: 'ambience/owls.ogg', crossfade: 4},
    // A minute of cicadas droning in the heat of the day, steady all through.
    {source: 'cicada.flac', out: 'ambience/cicadas.ogg', crossfade: 3},
    // Two and a half minutes of songbirds; fades in over its first second and out over its last 1.5.
    {source: 'birds.flac', out: 'ambience/birds.ogg', crossfade: 4, trim: 1.2, trimEnd: 1.6},
    // Three and a half minutes of waves breaking on a shore; fades in over its
    // first 4 s and out over its last 9. The waves come unevenly, so a long
    // crossfade. A little lower quality, like the other long loops.
    {source: 'waves.flac', out: 'ambience/waves.ogg', crossfade: 6, trim: 4, trimEnd: 9, quality: 4},
    {source: 'surf.aiff', out: 'ambience/surf.ogg', crossfade: 6, quality: 4}
];

// source file -> a piece of music.
const MUSIC = [
    {source: 'nilsTheme.flac', out: 'music/nilsTheme.ogg'},
    // Played outdoors by day (see Game.Soundscape.DAY_MUSIC).
    {source: 'daytime.flac', out: 'music/daytime.ogg'},
    // Played outdoors by night (see Game.Soundscape.NIGHT_MUSIC).
    {source: 'night.flac', out: 'music/night.ogg'},
    // Played underground, on every dungeon floor (see Game.Soundscape.DUNGEON_MUSIC).
    {source: 'dungeon.flac', out: 'music/dungeon.ogg'},
    // Played through every battle, round and round (see Game.Soundscape.BATTLE_MUSIC).
    {source: 'battle.flac', out: 'music/battle.ogg'},
    // Played while fishing, shuffled (see Game.Soundscape.FISHING_MUSIC).
    ...[1, 2, 3, 4, 5, 6, 7].map(n => ({source: `fishing/fishing${n}.flac`, out: `music/fishing/fishing${n}.ogg`})),
    // Played while it rains (see Game.Soundscape). Only ever had as an MP3.
    {source: 'rainMusic.mp3', out: 'music/rain.ogg', quality: 8}
];

// source file -> a sound played once, cut at `length` seconds.
const ONE_SHOTS = [
    // Heel and toe in the first quarter second, then a second of silence.
    {source: 'footstep.flac', out: 'steps/footstep.ogg', length: 0.3, step: true},
    // A swell, loudest half a second in, ringing out over four: the world
    // flashing as a battle opens (Game.Soundscape.battleStart).
    {source: 'battleStart.flac', out: 'battle/start.ogg', length: 4.43},
    // A blade whooshing past, loudest a tenth of a second in: a blow missed.
    {source: 'miss.flac', out: 'battle/miss.ogg', length: 0.7}
];

// recording of several takes -> one sound per take, numbered from 1.
const SPLITS = [
    // Eight doors opening and closing, about half a second to a second each.
    {source: 'door.flac', out: n => `doors/door${n}.ogg`, count: 8, gap: 0.3},
    // Five steps through shallow water, a splash and its drips each, a tenth
    // of a second of silence between (Game.Soundscape.STEP_SOUNDS.water).
    {source: 'footstepsWater.flac', out: n => `steps/water${n}.ogg`, count: 5, gap: 0.05, step: true},
    // A minute of a fish splashing at the surface, never quite quiet (the water
    // laps between). Its short single splashes are the hook set...
    {source: 'catchFish.flac', out: n => `fishing/hook${n}.ogg`, takes: [
        [0.66, 2.3], [6.7, 7.6], [8.98, 10.3], [15.04, 16.3], [21.18, 22.8],
        [27.12, 28.1], [49.68, 50.8], [57.2, 58.4], [61.56, 63.1]]},
    // ...and its longer thrashing, the fish landed (Game.Soundscape.splash).
    {source: 'catchFish.flac', out: n => `fishing/land${n}.ogg`, takes: [
        [3.48, 6.68], [17.56, 21.15], [23.92, 26.7], [30.84, 34.2], [42.4, 46.6], [52.04, 55.5]]},
    // Four swishes of a rod, the first over the rumble of picking it up; each
    // whoosh is about a tenth of a second, its tail a few tenths more.
    {source: 'fishingCast.flac', out: n => `fishing/cast${n}.ogg`, highpass: 120, takes: [
        [1.22, 1.9], [2.68, 3.35], [4.24, 4.9], [5.82, 6.45]]},
    // Two runs of a reel's clicking, nearly five seconds and three and a half
    // (Game.Soundscape.reel); a stray click after the second is left out.
    {source: 'fishingReel.flac', out: n => `fishing/reel${n}.ogg`, takes: [[0, 4.75], [5.22, 8.9]]},
    // Two runs of footsteps on stone stairs, each cut down to its first five
    // steps or so (Game.Soundscape.stairs). It came as an .m4a: lossy already,
    // so it's kept as it is (a FLAC of it would be ten times the size, no better).
    {source: 'stairs.m4a', out: n => `steps/stairs${n}.ogg`, takes: [[0.18, 1.55], [4.12, 5.45]], step: true},
    // Half a minute of walking a bridge, over the hum of the world around it:
    // only its two loudest steps, where the metal jangles like chains (at
    // 1.7 s, ringing again at 1.9; and at 11.2 s), each up to just before the
    // next step (Game.Soundscape.STEP_SOUNDS.bridge). An MP3: kept as it is.
    {source: 'footstepsBridge.mp3', out: n => `steps/bridge${n}.ogg`, takes: [[1.66, 2.38], [11.16, 11.62]], step: true, width: 0.375},
    // A rumbling wind-up, then a blade ringing off a blade at 0.95 s: the
    // clang alone, from a tenth of a second before it, is a blow guarded
    // (Game.Soundscape.combat), landing as the blow does.
    {source: 'guard.flac', out: () => 'battle/guard.ogg', takes: [[0.85, 1.546]], fadeIn: 0.05},
    // Three blows landing, the last two close together: each one a blow
    // (Game.Soundscape.combat 'hit')...
    {source: 'hit.flac', out: n => `battle/hit${n}.ogg`, takes: [[0, 0.8], [0.8, 1.52], [1.52, 2.75]]},
    // ...and the last two together, one after the other, a critical.
    {source: 'hit.flac', out: () => 'battle/critical.ogg', takes: [[0.8, 2.75]]},
    // A chime swelling for two seconds, then six more of it dying away: cut
    // at 3.5 s, 40 dB down, and faded (Game.Soundscape.levelUp).
    {source: 'levelUp.flac', out: () => 'jingles/levelUp.ogg', takes: [[0, 3.5]]}
];

function ffmpeg(args, input) {
    return execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...args], {input, maxBuffer: 1 << 30});
}

/** A sound's level: the median of its momentary loudness (LUFS), ignoring silence. */
function bedLoudness(wav) {
    const out = ffmpeg(['-nostats', '-f', 'wav', '-i', '-', '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file=-', '-f', 'null', '-'], wav).toString();
    const values = [...out.matchAll(/lavfi\.r128\.M=(-?[\d.]+)/g)].map(m => Number(m[1])).filter(v => v > -70).sort((a, b) => a - b);
    if (!values.length) throw new Error('could not measure the loudness');
    return values[Math.floor(values.length / 2)];
}

/** A sound's loudness over its whole length (integrated LUFS). */
function integratedLoudness(wav) {
    const out = ffmpeg(['-nostats', '-f', 'wav', '-i', '-', '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.I:file=-', '-f', 'null', '-'], wav).toString();
    const values = [...out.matchAll(/lavfi\.r128\.I=(-?[\d.]+)/g)].map(m => Number(m[1]));
    if (!values.length) throw new Error('could not measure the loudness');
    return values[values.length - 1];   // the running figure, at the end: the whole piece
}

/** A short sound's loudest moment (LUFS): padded with silence so a 400 ms window takes it all in. */
function peakLoudness(wav) {
    const out = ffmpeg(['-nostats', '-f', 'wav', '-i', '-', '-af', 'apad=pad_dur=0.5,ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file=-', '-f', 'null', '-'], wav).toString();
    const values = [...out.matchAll(/lavfi\.r128\.M=(-?[\d.]+)/g)].map(m => Number(m[1])).filter(v => v > -70);
    if (!values.length) throw new Error('could not measure the loudness');
    return Math.max(...values);
}

/** The sound cut at `seconds`, its last 10 ms faded out. */
function cut({channels, rate, samples}, seconds) {
    const frames = Math.min(samples.length / channels, Math.round(seconds * rate));
    const out = samples.slice(0, frames * channels);
    const fade = Math.min(frames, Math.round(0.01 * rate));
    for (let f = frames - fade; f < frames; f++) {
        for (let c = 0; c < channels; c++) out[f * channels + c] = Math.round(out[f * channels + c] * (frames - f) / fade);
    }
    return {channels, rate, samples: out};
}

/**
 * The takes of a recording, each a sound of its own: cut where it stays below
 * SILENCE for `gap` seconds, from 5 ms before a take to 20 ms after it, with
 * 2 ms faded in and 10 ms out so neither end clicks.
 */
function split({channels, rate, samples}, gap) {
    const frames = samples.length / channels;
    const threshold = 32768 * Math.pow(10, SILENCE / 20);
    const loud = f => {
        for (let c = 0; c < channels; c++) if (Math.abs(samples[f * channels + c]) > threshold) return true;
        return false;
    };
    const runs = [];
    for (let f = 0; f < frames; f++) {
        if (!loud(f)) continue;
        const last = runs[runs.length - 1];
        if (last && f - last.end < gap * rate) last.end = f + 1;
        else runs.push({start: f, end: f + 1});
    }
    return runs.map(({start, end}) => {
        const from = Math.max(0, start - Math.round(0.005 * rate)), to = Math.min(frames, end + Math.round(0.02 * rate));
        const out = samples.slice(from * channels, to * channels);
        const length = to - from, fadeIn = Math.round(0.002 * rate), fadeOut = Math.round(0.01 * rate);
        for (let f = 0; f < length; f++) {
            const g = Math.min(1, (f + 1) / fadeIn, (length - f) / fadeOut);
            if (g < 1) for (let c = 0; c < channels; c++) out[f * channels + c] = Math.round(out[f * channels + c] * g);
        }
        return {channels, rate, samples: out};
    });
}

/**
 * The takes of a recording cut at the given [start, end] times (seconds),
 * 2 ms faded in and FADE_OUT out.
 */
function cutTakes({channels, rate, samples}, takes, fadeInSeconds = 0.002) {
    const frames = samples.length / channels;
    return takes.map(([start, end]) => {
        const from = Math.round(start * rate), to = Math.min(frames, Math.round(end * rate));
        if (!(to > from)) throw new Error(`take [${start}, ${end}] is empty`);
        const out = samples.slice(from * channels, to * channels);
        const length = to - from, fadeIn = Math.round(fadeInSeconds * rate), fadeOut = Math.round(FADE_OUT * rate);
        for (let f = 0; f < length; f++) {
            const g = Math.min(1, (f + 1) / fadeIn, (length - f) / fadeOut);
            if (g < 1) for (let c = 0; c < channels; c++) out[f * channels + c] = Math.round(out[f * channels + c] * g);
        }
        return {channels, rate, samples: out};
    });
}

/** A step's level (dBFS): the RMS of its loudest STEP_WINDOW, rumble below 100 Hz filtered out. */
function stepLoudness(wav) {
    const out = ffmpeg(['-nostats', '-f', 'wav', '-i', '-', '-af', `highpass=f=100,astats=metadata=1:reset=1:length=${STEP_WINDOW},ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-`, '-f', 'null', '-'], wav).toString();
    const values = [...out.matchAll(/RMS_level=(-?[\d.]+)/g)].map(m => Number(m[1]));
    if (!values.length) throw new Error('could not measure the loudness');
    return Math.max(...values);
}

/** Any sound file, decoded to 16-bit samples, interleaved. */
function decode(file) {
    return readWav(ffmpeg(['-i', file, '-f', 'wav', '-c:a', 'pcm_s16le', '-']));
}

/** The samples of a 16-bit PCM WAV, interleaved, and its format. */
function readWav(buf) {
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
    let pos = 12, format = null, data = null;
    while (pos + 8 <= buf.length) {
        const id = buf.toString('ascii', pos, pos + 4);
        const len = buf.readUInt32LE(pos + 4);
        // Piped out of ffmpeg, the data chunk's length is unknown (0xFFFFFFFF): to the end.
        const body = buf.subarray(pos + 8, Math.min(buf.length, pos + 8 + len));
        if (id === 'fmt ') {
            format = {code: body.readUInt16LE(0), channels: body.readUInt16LE(2), rate: body.readUInt32LE(4), bits: body.readUInt16LE(14)};
            // WAVE_FORMAT_EXTENSIBLE (written for a recording with a channel layout): the real code is the sub-format's.
            if (format.code === 0xFFFE && body.length >= 26) format.code = body.readUInt16LE(24);
        } else if (id === 'data') {
            data = body;
            break;
        }
        pos += 8 + len + (len & 1);   // chunks are padded to an even length
    }
    if (!format || !data) throw new Error('WAV without fmt or data');
    if (format.code !== 1 || format.bits !== 16) throw new Error('expected 16-bit PCM');
    const samples = new Int16Array(Math.floor(data.length / 2 / format.channels) * format.channels);
    for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2);
    return {channels: format.channels, rate: format.rate, samples};
}

function writeWav({channels, rate, samples}) {
    const buf = Buffer.alloc(44 + samples.length * 2);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + samples.length * 2, 4);
    buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(channels, 22);
    buf.writeUInt32LE(rate, 24);
    buf.writeUInt32LE(rate * channels * 2, 28);
    buf.writeUInt16LE(channels * 2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(samples.length * 2, 40);
    for (let i = 0; i < samples.length; i++) buf.writeInt16LE(samples[i], 44 + i * 2);
    return buf;
}

/** The sound without its first `start` seconds and its last `end`. */
function trim({channels, rate, samples}, start, end) {
    const frames = samples.length / channels;
    return {channels, rate, samples: samples.slice(Math.round(start * rate) * channels, (frames - Math.round(end * rate)) * channels)};
}

/** A stereo sound narrowed to `width` (1 as it is, 0 mono); mono passes through. */
function narrow({channels, rate, samples}, width) {
    if (channels !== 2 || width === 1) return {channels, rate, samples};
    const out = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i += 2) {
        const mid = (samples[i] + samples[i + 1]) / 2, side = (samples[i] - samples[i + 1]) / 2 * width;
        out[i] = Math.round(mid + side);
        out[i + 1] = Math.round(mid - side);
    }
    return {channels, rate, samples: out};
}

/** The loop: the tail crossfaded over the head (see the top of the file). */
function stitch({channels, rate, samples}, seconds) {
    const frames = samples.length / channels;
    const fade = Math.round(seconds * rate);
    if (fade * 2 > frames) throw new Error('crossfade longer than half the sound');
    const length = frames - fade;
    const out = new Int16Array(length * channels);
    for (let f = 0; f < length; f++) {
        const t = f < fade ? (f + 0.5) / fade : 1;
        const fadeIn = Math.sin(t * Math.PI / 2), fadeOut = Math.cos(t * Math.PI / 2);
        for (let c = 0; c < channels; c++) {
            const head = samples[f * channels + c];
            const tail = f < fade ? samples[(length + f) * channels + c] : 0;
            out[f * channels + c] = Math.max(-32768, Math.min(32767, Math.round(head * fadeIn + tail * fadeOut)));
        }
    }
    return {channels, rate, samples: out};
}

const lengths = {};
for (const loop of LOOPS) {
    const sound = narrow(trim(decode(path.join(SOURCE, loop.source)), loop.trim || 0, loop.trimEnd || 0), loop.width === undefined ? 1 : loop.width);
    const looped = stitch(sound, loop.crossfade);
    const outPath = path.join(OUT, loop.out);
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    const wav = writeWav(looped);
    const gain = TARGET_LUFS - bedLoudness(wav);   // dB
    const filters = [`volume=${gain.toFixed(2)}dB`, `alimiter=limit=${CEILING}:attack=5:release=80:level=disabled:latency=1`];
    const quality = String(loop.quality === undefined ? QUALITY : loop.quality);
    const frames = looped.samples.length / looped.channels;
    const secs = s => (s.samples.length / s.channels / s.rate).toFixed(2) + ' s';
    const sign = n => (n >= 0 ? '+' : '') + n;
    const url = 'assets/sound/' + loop.out;
    if (frames > 2 * PART * looped.rate) {
        const levelled = readWav(ffmpeg(['-f', 'wav', '-i', '-', '-af', filters.join(','), '-c:a', 'pcm_s16le', '-f', 'wav', '-'], wav));
        if (levelled.samples.length !== looped.samples.length) throw new Error(`${loop.out}: levelling changed its length`);
        const parts = writeParts(levelled, outPath, quality);
        lengths[url] = {frames, rate: looped.rate, dir: parts.dir, part: parts.part, count: parts.count};
        console.log(`${loop.source} (${secs(sound)}) -> ${parts.dir.slice('assets/sound/'.length)}/ (${secs(looped)} in ${parts.count} parts, ${loop.crossfade} s crossfade, ${sign(+gain.toFixed(1))} dB to ${bedLoudness(writeWav(levelled)).toFixed(1)} LUFS, ${Math.round(parts.bytes / 1024)} KB)`);
        continue;
    }
    fs.rmSync(outPath.replace(/\.ogg$/, ''), {recursive: true, force: true});   // parts, if it was built in parts before
    ffmpeg(['-y', '-f', 'wav', '-i', '-', '-af', filters.join(','), '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', quality, outPath], wav);
    const back = decode(outPath);
    const backFrames = back.samples.length / back.channels;
    if (backFrames < frames) throw new Error(`${loop.out} decodes ${frames - backFrames} samples short`);
    const level = bedLoudness(writeWav(back));
    lengths[url] = {frames, rate: looped.rate};
    const kb = Math.round(fs.statSync(outPath).size / 1024);
    console.log(`${loop.source} (${secs(sound)}) -> ${loop.out} (${secs(looped)}, ${loop.crossfade} s crossfade, ${sign(+gain.toFixed(1))} dB to ${level.toFixed(1)} LUFS, ${kb} KB; decodes to ${sign(backFrames - frames)} samples)`);
}

/**
 * Write `sound` as parts of PART seconds in a folder named after `outPath`
 * (x.ogg -> x/00.ogg, 01.ogg, ...), each checked to decode at least its
 * length, and remove the file whole if it was built that way before.
 */
function writeParts({channels, rate, samples}, outPath, quality) {
    const frames = samples.length / channels, part = Math.round(PART * rate);
    const count = Math.ceil(frames / part);
    const dir = outPath.replace(/\.ogg$/, '');
    fs.rmSync(dir, {recursive: true, force: true});
    fs.mkdirSync(dir, {recursive: true});
    fs.rmSync(outPath, {force: true});
    let bytes = 0;
    for (let k = 0; k < count; k++) {
        const from = k * part, to = Math.min(frames, from + part);
        const file = path.join(dir, String(k).padStart(2, '0') + '.ogg');
        ffmpeg(['-y', '-f', 'wav', '-i', '-', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', quality, file],
            writeWav({channels, rate, samples: samples.slice(from * channels, to * channels)}));
        const back = decode(file);
        if (back.samples.length / back.channels < to - from) throw new Error(`${file} decodes short`);
        bytes += fs.statSync(file).size;
    }
    return {dir: 'assets/sound/' + path.relative(OUT, dir).split(path.sep).join('/'), part, count, bytes};
}

const music = {};
for (const piece of MUSIC) {
    const sound = decode(path.join(SOURCE, piece.source));
    const wav = writeWav(sound);
    const gain = MUSIC_LUFS - integratedLoudness(wav);
    const filters = [`volume=${gain.toFixed(2)}dB`, `alimiter=limit=${CEILING}:attack=5:release=80:level=disabled:latency=1`];
    const levelled = readWav(ffmpeg(['-f', 'wav', '-i', '-', '-af', filters.join(','), '-c:a', 'pcm_s16le', '-f', 'wav', '-'], wav));
    const frames = levelled.samples.length / levelled.channels, rate = levelled.rate;
    const {dir, part, count, bytes} = writeParts(levelled, path.join(OUT, piece.out), String(piece.quality || QUALITY));
    music['assets/sound/' + piece.out] = {dir, rate, frames, part, count};
    const secs = (frames / rate).toFixed(1);
    console.log(`${piece.source} -> ${dir.slice('assets/sound/'.length)}/ (${secs} s in ${count} parts, ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB, ${Math.round(bytes / 1024)} KB)`);
}

/** A one-shot: brought to SHOT_LUFS at its loudest (a step: to STEP_LEVEL) and encoded. */
function buildShot(sound, label, out, step = false) {
    const outPath = path.join(OUT, out);
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    const wav = writeWav(sound);
    const measure = step ? stepLoudness : peakLoudness;
    const gain = (step ? STEP_LEVEL : SHOT_LUFS) - measure(wav);
    const filters = [`volume=${gain.toFixed(2)}dB`, `alimiter=limit=${CEILING}:attack=1:release=50:level=disabled:latency=1`];
    ffmpeg(['-y', '-f', 'wav', '-i', '-', '-af', filters.join(','), '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', String(QUALITY), outPath], wav);
    const level = measure(writeWav(decode(outPath)));
    const secs = (sound.samples.length / sound.channels / sound.rate).toFixed(2);
    const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
    console.log(`${label} -> ${out} (${secs} s, ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB to ${level.toFixed(1)} ${step ? 'dBFS' : 'LUFS'} at its loudest, ${kb} KB)`);
}

for (const shot of ONE_SHOTS) {
    buildShot(cut(decode(path.join(SOURCE, shot.source)), shot.length), shot.source, shot.out, shot.step);
}

for (const set of SPLITS) {
    let sound = decode(path.join(SOURCE, set.source));
    if (set.width !== undefined) sound = narrow(sound, set.width);
    if (set.highpass) sound = readWav(ffmpeg(['-f', 'wav', '-i', '-', '-af', `highpass=f=${set.highpass}:poles=2`, '-c:a', 'pcm_s16le', '-f', 'wav', '-'], writeWav(sound)));
    const takes = set.takes ? cutTakes(sound, set.takes, set.fadeIn) : split(sound, set.gap);
    if (!set.takes && takes.length !== set.count) throw new Error(`${set.source}: found ${takes.length} takes, expected ${set.count}`);
    takes.forEach((take, i) => buildShot(take, `${set.source} #${i + 1}`, set.out(i + 1), set.step));
}

fs.writeFileSync(LENGTHS, `// Generated by scripts/build-sound-loops.js from assets/source/sound. Do not edit.
// The true length of each sound loop, in samples at its rate: Game.Sound
// loops exactly this much, whatever padding the decoder adds. A loop with a
// dir is in parts, as music is (below): dir/00.ogg, 01.ogg, ...
Game.SoundLoops = ${JSON.stringify(lengths, null, 4)};

// Each piece of music, by the url the game asks for, as parts: dir/00.ogg,
// 01.ogg, ... (count of them). Part k holds the piece's samples from
// k * part to (k + 1) * part (at its rate; the last part runs to frames).
Game.SoundMusic = ${JSON.stringify(music, null, 4)};
`);
console.log('Wrote ' + path.relative(rootDir, LENGTHS));
