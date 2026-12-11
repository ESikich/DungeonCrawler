// Builds the start screen's moving picture, assets/splash/hadleyFinnNight.webm,
// and a still of it, assets/splash/hadleyFinnNight.png, from the animated GIF
// assets/source/splash/hadleyFinnNight.gif (640x480, 26 s, looping).
//
// The GIF is 38 MB: too much to load on a phone, and a canvas can't be
// trusted to animate a GIF it draws. As VP9 video it's about 2.5 MB and looks
// the same (4:2:0 colour, compared against 4:4:4 and the GIF at 3x: no
// visible difference on this art), and every browser the game runs in
// plays it in a <video>, which the start screen draws each frame.
//
// The still (frame STILL_FRAME, the angler's line out) is shown wherever the
// video can't play: until it's loaded, where autoplay is refused, or in a
// browser without VP9 (VS Code's Simple Browser, with its cut-down codecs).
//
// Needs ffmpeg: on the PATH, or named by the FFMPEG environment variable.
//
//   node scripts/build-splash.js
const path = require('path');
const fs = require('fs');
const {execFileSync} = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const SOURCE = path.join(rootDir, 'assets', 'source', 'splash', 'hadleyFinnNight.gif');
const OUT = path.join(rootDir, 'assets', 'splash', 'hadleyFinnNight.webm');
const STILL = path.join(rootDir, 'assets', 'splash', 'hadleyFinnNight.png');
const STILL_FRAME = 130;
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FPS = 20;   // twice the GIF's usual rate, so its 0.05 s frames keep their time
const CRF = 20;   // VP9 quality (lower is better): 20 keeps the pixel edges clean

fs.mkdirSync(path.dirname(OUT), {recursive: true});
execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', SOURCE,
    // The GIF's frames last 0.1 s, a few 0.05 s (a quick moment around 12 s):
    // at a steady FPS each shows for its own time (a 0.1 s one twice over).
    '-fps_mode', 'cfr', '-r', String(FPS),
    '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-crf', String(CRF), '-b:v', '0', '-row-mt', '1', '-an', OUT],
    {stdio: 'inherit'});
execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', SOURCE,
    '-vf', `select=eq(n\\,${STILL_FRAME})`, '-frames:v', '1', '-compression_level', '9', STILL],
    {stdio: 'inherit'});
for (const out of [OUT, STILL]) {
    console.log(path.relative(rootDir, SOURCE) + ' -> ' + path.relative(rootDir, out)
        + ' (' + Math.round(fs.statSync(out).size / 1024) + ' KB)');
}
