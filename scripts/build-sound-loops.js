// Builds the game's sounds from recordings in assets/source/sound: seamless
// loops (LOOPS), sounds played once, such as footsteps (ONE_SHOTS), and
// music (MUSIC).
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
// true lengths go in sound-loops.js (Game.SoundLoops), and Game.Sound loops
// exactly that much. Each loop is decoded again here to check its length.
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
// Music is played through, not looped seamlessly, so it's only brought to
// MUSIC_LUFS over the whole piece (so one piece is as loud as the next) and
// encoded. Music that came compressed (an MP3) goes in assets/sound/music
// as it is, not through here: compressing it again would lose quality.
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
const LENGTHS = path.join(rootDir, 'sound-loops.js');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const TARGET_LUFS = -26;   // every loop's bed of rain, as loud as this
const MUSIC_LUFS = -16;    // a piece of music, over its whole length (as loud as music/rain.mp3)
const SHOT_LUFS = -22;     // a one-shot's loudest moment, as loud as this
const CEILING = 0.89;      // the limiter keeps peaks under this (-1 dBFS: room for the encoder)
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
    // A minute of cicadas droning in the heat of the day, steady all through.
    {source: 'cicada.flac', out: 'ambience/cicadas.ogg', crossfade: 3},
    // Two and a half minutes of songbirds; fades in over its first second and out over its last 1.5.
    {source: 'birds.flac', out: 'ambience/birds.ogg', crossfade: 4, trim: 1.2, trimEnd: 1.6}
];

// source file -> a piece of music.
const MUSIC = [
    {source: 'nilsTheme.flac', out: 'music/nilsTheme.ogg'},
    // Played outdoors by day (see Game.Soundscape.DAY_MUSIC).
    {source: 'daytime.flac', out: 'music/daytime.ogg'},
    // Played underground, on every dungeon floor (see Game.Soundscape.DUNGEON_MUSIC).
    {source: 'dungeon.flac', out: 'music/dungeon.ogg'},
    // Played while fishing, shuffled (see Game.Soundscape.FISHING_MUSIC).
    ...[1, 2, 3, 4, 5, 6, 7].map(n => ({source: `fishing/fishing${n}.flac`, out: `music/fishing/fishing${n}.ogg`}))
];

// source file -> a sound played once, cut at `length` seconds.
const ONE_SHOTS = [
    // Heel and toe in the first quarter second, then a second of silence.
    {source: 'footstep.flac', out: 'steps/footstep.ogg', length: 0.3}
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
    ffmpeg(['-y', '-f', 'wav', '-i', '-', '-af', filters.join(','), '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', String(loop.quality === undefined ? QUALITY : loop.quality), outPath], wav);
    const frames = looped.samples.length / looped.channels;
    const back = decode(outPath);
    const backFrames = back.samples.length / back.channels;
    if (backFrames < frames) throw new Error(`${loop.out} decodes ${frames - backFrames} samples short`);
    const level = bedLoudness(writeWav(back));
    lengths['assets/sound/' + loop.out] = {frames, rate: looped.rate};
    const secs = s => (s.samples.length / s.channels / s.rate).toFixed(2) + ' s';
    const kb = Math.round(fs.statSync(outPath).size / 1024);
    const sign = n => (n >= 0 ? '+' : '') + n;
    console.log(`${loop.source} (${secs(sound)}) -> ${loop.out} (${secs(looped)}, ${loop.crossfade} s crossfade, ${sign(+gain.toFixed(1))} dB to ${level.toFixed(1)} LUFS, ${kb} KB; decodes to ${sign(backFrames - frames)} samples)`);
}

for (const piece of MUSIC) {
    const sound = decode(path.join(SOURCE, piece.source));
    const outPath = path.join(OUT, piece.out);
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    const wav = writeWav(sound);
    const gain = MUSIC_LUFS - integratedLoudness(wav);
    const filters = [`volume=${gain.toFixed(2)}dB`, `alimiter=limit=${CEILING}:attack=5:release=80:level=disabled:latency=1`];
    ffmpeg(['-y', '-f', 'wav', '-i', '-', '-af', filters.join(','), '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', String(QUALITY), outPath], wav);
    const level = integratedLoudness(writeWav(decode(outPath)));
    const secs = (sound.samples.length / sound.channels / sound.rate).toFixed(1);
    const kb = Math.round(fs.statSync(outPath).size / 1024);
    console.log(`${piece.source} -> ${piece.out} (${secs} s, ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB to ${level.toFixed(1)} LUFS, ${kb} KB)`);
}

for (const shot of ONE_SHOTS) {
    const sound = cut(decode(path.join(SOURCE, shot.source)), shot.length);
    const outPath = path.join(OUT, shot.out);
    fs.mkdirSync(path.dirname(outPath), {recursive: true});
    const wav = writeWav(sound);
    const gain = SHOT_LUFS - peakLoudness(wav);
    const filters = [`volume=${gain.toFixed(2)}dB`, `alimiter=limit=${CEILING}:attack=1:release=50:level=disabled:latency=1`];
    ffmpeg(['-y', '-f', 'wav', '-i', '-', '-af', filters.join(','), '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libvorbis', '-q:a', String(QUALITY), outPath], wav);
    const level = peakLoudness(writeWav(decode(outPath)));
    const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
    console.log(`${shot.source} -> ${shot.out} (${shot.length} s, ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB to ${level.toFixed(1)} LUFS at its loudest, ${kb} KB)`);
}

fs.writeFileSync(LENGTHS, `// Generated by scripts/build-sound-loops.js from assets/source/sound. Do not edit.
// The true length of each sound loop, in samples at its rate: Game.Sound
// loops exactly this much, whatever padding the decoder adds.
Game.SoundLoops = ${JSON.stringify(lengths, null, 4)};
`);
console.log('Wrote ' + path.relative(rootDir, LENGTHS));
