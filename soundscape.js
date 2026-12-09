/** =========================
 *  The soundscape: which sounds play where, and how loud (see Game.Sound).
 *  =========================
 *
 *  Rain, outdoors: three recordings, drizzle, rain and heavy rain, matching
 *  the words the weather goes by (Game.Weather.label: drizzle up to 0.25,
 *  rain to 0.7, heavy rain above). The rain is a smooth intensity 0-1, so
 *  the recordings don't switch at those marks: across a band either side of
 *  each, the lighter one fades out as the heavier fades in (equal power, so
 *  the loudness holds through the change). The loops are all made equally
 *  loud (scripts/build-sound-loops.js), so what changes with the rain is
 *  the sound of it, not how loud it is; a loop's `gain` here can tilt that
 *  (say, drizzle at 0.7). Only the very start of a rain fades in from nothing.
 *
 *  It follows the rain as shown (Game.Weather.sky(), which eases in and out
 *  with the clouds), less the share falling as snow. Underground, or with
 *  no game under way, it fades out. The three loops are fetched together
 *  the first time it rains, so they're ready to fade between.
 *
 *  A thunderstorm: one long loop of storm, rain and thunder together (its
 *  thunder doesn't keep time with the lightning). As the storm builds
 *  across STORM_BAND (Game.Weather.label calls it a thunderstorm past 0.2)
 *  it takes over from the rain loops, which fade out under it. It's fetched
 *  the first time a storm brews, not with the rain: it's the big one.
 *
 *  A campfire crackling: the nearest one burning, loudest beside it and
 *  fading out by FIRE_HEAR tiles away, more muffled the farther it is, from
 *  its side of the screen, and quieter once it burns low. Fetched the first
 *  time a fire is lit within earshot.
 *
 *  Footsteps: one each time the hero steps onto the next tile, a little
 *  different each time (pitch and loudness), so a walk doesn't tick like a
 *  clock. Which sound depends on what's underfoot (stepSurface: cave,
 *  sand, water, grass; snow once the ground holds snow), by STEP_SOUNDS;
 *  for now every surface has the one footstep. Seen from the hero's
 *  position changing by one tile (as Game.Walk sees a step to animate),
 *  not from the rules; a jump (stairs, a new screen) isn't a step.
 *
 *  Rain music, on the music channel, while it rains: it starts once the rain
 *  is past MUSIC_START and fades out when the rain has all but stopped
 *  (MUSIC_STOP; the gap between keeps a rain hovering at the edge from
 *  starting and stopping it over and over). Music that comes with the
 *  weather or the time of day waits MUSIC_DELAY seconds before it starts,
 *  so stepping out of a dungeon into the rain brings the rain at once and
 *  the music after; if you step back in first, it never starts. (Music for
 *  a scene, an NPC or a boss can start at once: Game.Sound.playMusic's
 *  delay is 0 unless given.) It plays through,
 *  then after MUSIC_GAP seconds of quiet, again.
 *
 *  Game.Controller.update calls update() every frame.
 */

Game.Soundscape = (function() {
    'use strict';
    const {clamp} = Game.Util;
    const {Tile} = Game;

    // Each rain loop: its file, and a gain to balance it against the others
    // (the files are equally loud, so 1 each plays them level).
    const RAIN = [
        {name: 'drizzle', url: 'assets/sound/weather/drizzle.ogg', gain: 1},
        {name: 'rain', url: 'assets/sound/weather/rain.ogg', gain: 1},
        {name: 'heavyRain', url: 'assets/sound/weather/heavyRain.ogg', gain: 1}
    ];
    // Where one loop hands over to the next (Game.Weather.label's marks),
    // and how wide a band (in intensity) the crossfade takes, centred there.
    const HANDOVERS = [0.25, 0.7];
    const BAND = 0.1;
    const ONSET = 0.12;   // the first rain fades in from silence up to this intensity
    const EASE = 1.5;     // seconds a change in level takes

    const STORM = {name: 'thunderstorm', url: 'assets/sound/weather/thunderstorm.ogg', gain: 1};   // as loud as the rain, between claps
    const STORM_BAND = [0.1, 0.3];   // storminess where the storm loop takes over from the rain

    const CAMPFIRE = {name: 'campfire', url: 'assets/sound/camp/campfire.ogg'};
    const FIRE_NEAR = 1.5;       // tiles: within this, a fire is heard at full
    const FIRE_HEAR = 8;         // ...fading to nothing by this far away
    const FIRE_LOW = 0.55;       // a fire burning low, this loud
    const FIRE_FAR_CUTOFF = 1200; // Hz: the low-pass at the edge of earshot (open beside it)
    const FIRE_PAN = 6;          // tiles to one side for the sound to be as far that way as it goes
    const OPEN = 20000;

    const FOOTSTEP = 'assets/sound/steps/footstep.ogg';
    // What a step on each surface sounds like (anything not listed: default).
    const STEP_SOUNDS = {default: FOOTSTEP};
    const STEP_GAIN = 0.25;      // a step's loudness (0.25: 12 dB under the file's own level)...
    const STEP_GAIN_VARY = 0.2;  // ...give or take this share of it
    const STEP_PITCH_VARY = 0.07; // a step's speed (and pitch), 1 give or take this
    let lastPos = null;          // where the hero was last frame: {x, y, grid}

    const RAIN_MUSIC = 'assets/sound/music/rain.mp3';
    const MUSIC_START = 0.1, MUSIC_STOP = 0.02;   // rain intensity
    const MUSIC_DELAY = 10;    // seconds before weather or time-of-day music starts
    const MUSIC_GAP = 10;      // seconds of quiet before the music plays again
    const MUSIC_FADE_OUT = 6;  // seconds it takes to fade when the rain stops

    const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

    return {
        RAIN, HANDOVERS, BAND, STORM, STORM_BAND, STEP_SOUNDS, CAMPFIRE, FIRE_NEAR, FIRE_HEAR, FIRE_LOW, RAIN_MUSIC, MUSIC_START, MUSIC_STOP,

        /** How hard the rain on the soundscape is, 0-1 (0 when it shouldn't be heard). */
        rain() {
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game')) return 0;
            if (!Game.Areas.outdoors()) return 0;
            const sky = Game.Weather.sky();
            return sky.rain * (1 - sky.snow);
        },

        /**
         * The campfire as heard: {gain, pan, cutoff} for the nearest fire
         * burning within FIRE_HEAR tiles of the player (gain 0 when there's none).
         */
        campfire() {
            const silent = {gain: 0, pan: 0, cutoff: OPEN};
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game')) return silent;
            const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!pos) return silent;
            let best = null, bestD = Infinity;
            for (const f of Game.Campfire.fires()) {
                if (!(Game.Campfire.minutesLeft(f) > 0)) continue;
                const d = Math.hypot(f.x - pos.x, f.y - pos.y);
                if (d < bestD) { best = f; bestD = d; }
            }
            if (!best || bestD >= FIRE_HEAR) return silent;
            const near = 1 - smooth((bestD - FIRE_NEAR) / (FIRE_HEAR - FIRE_NEAR));
            return {
                gain: near * (Game.Campfire.burningLow(best) ? FIRE_LOW : 1),
                pan: clamp((best.x - pos.x) / FIRE_PAN, -0.8, 0.8),
                cutoff: FIRE_FAR_CUTOFF * Math.pow(OPEN / FIRE_FAR_CUTOFF, near)
            };
        },

        /** What's underfoot at (x, y): 'cave' (underground), 'sand', 'water' or 'grass'. */
        stepSurface(x, y) {
            if (!Game.Areas.outdoors()) return 'cave';
            const row = Game.world.grid && Game.world.grid[y];
            const tile = row && row[x];
            if (tile && tile.kind === 'sand') return 'sand';
            if (Tile.isWater(tile)) return 'water';
            return 'grass';
        },

        /** The sound of a step on `surface`. */
        stepSound(surface) {
            return STEP_SOUNDS[surface] || STEP_SOUNDS.default;
        },

        /**
         * Whether the hero has taken a step since last time (call once a
         * frame): the surface stepped onto, or null.
         */
        stepTaken() {
            const eid = Game.world && Game.world.playerEid;
            const pos = eid && Game.Screens && Game.Screens.has('game') ? Game.ECS.getComponent(eid, 'position') : null;
            if (!pos) { lastPos = null; return null; }
            const last = lastPos;
            lastPos = {x: pos.x, y: pos.y, grid: Game.world.grid};
            if (!last || last.grid !== Game.world.grid) return null;
            const d = Math.max(Math.abs(pos.x - last.x), Math.abs(pos.y - last.y));
            return d === 1 ? this.stepSurface(pos.x, pos.y) : null;
        },

        /** How stormy it is on the soundscape, 0-1 (0 when it shouldn't be heard). */
        storm() {
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game')) return 0;
            if (!Game.Areas.outdoors()) return 0;
            const sky = Game.Weather.sky();
            return sky.storm * (1 - sky.snow);
        },

        /**
         * Every loop's gain at `rain` and `storm`: {rain: [one per RAIN], storm}.
         * The storm loop fades in across STORM_BAND as the rain loops fade
         * out, equal power, so the loudness holds through the change.
         */
        mix(rain, storm) {
            const share = smooth((storm - STORM_BAND[0]) / (STORM_BAND[1] - STORM_BAND[0])) * Math.PI / 2;
            return {
                rain: this.rainMix(rain).map(g => g * Math.cos(share)),
                storm: Math.sin(share) * STORM.gain
            };
        },

        /**
         * The gain of each rain loop (in RAIN's order) at intensity `rain`:
         * one at full away from the handovers, two sharing it equally in
         * power across a band, all faded together at the onset.
         */
        rainMix(rain) {
            const gains = RAIN.map(() => 0);
            if (rain <= 0) return gains;
            // Which loop, counting the handovers passed; and how far into a band it is.
            let layer = 0, share = 0;
            HANDOVERS.forEach((mark, i) => {
                const t = (rain - (mark - BAND / 2)) / BAND;
                if (t >= 1) layer = i + 1;
                else if (t > 0) { layer = i; share = smooth(t); }
            });
            const onset = smooth(rain / ONSET);
            gains[layer] = Math.cos(share * Math.PI / 2) * onset;
            if (share > 0) gains[layer + 1] = Math.sin(share * Math.PI / 2) * onset;
            return gains.map((g, i) => g * RAIN[i].gain);
        },

        update() {
            if (Game.world && Game.world.playerEid) Game.Sound.preload(FOOTSTEP);
            const surface = this.stepTaken();
            if (surface) {
                const vary = () => Math.random() * 2 - 1;
                Game.Sound.play(this.stepSound(surface), 'sfx', STEP_GAIN * (1 + STEP_GAIN_VARY * vary()), {rate: 1 + STEP_PITCH_VARY * vary()});
            }
            const rain = this.rain(), storm = this.storm();
            if (rain > 0) for (const loop of RAIN) Game.Sound.loop(loop.name, loop.url, 'ambient');
            if (storm > 0) Game.Sound.loop(STORM.name, STORM.url, 'ambient');
            const mix = this.mix(rain, storm);
            mix.rain.forEach((gain, i) => Game.Sound.level(RAIN[i].name, gain, {ease: EASE}));
            Game.Sound.level(STORM.name, mix.storm, {ease: EASE});
            const fire = this.campfire();
            if (fire.gain > 0) Game.Sound.loop(CAMPFIRE.name, CAMPFIRE.url, 'ambient');
            Game.Sound.level(CAMPFIRE.name, fire.gain, {cutoff: fire.cutoff, pan: fire.pan, ease: 0.6});
            const playing = Game.Sound.music() === RAIN_MUSIC;
            if (!playing && rain >= MUSIC_START) Game.Sound.playMusic(RAIN_MUSIC, {delay: MUSIC_DELAY, gap: MUSIC_GAP});
            else if (playing && rain <= MUSIC_STOP) Game.Sound.stopMusic({fade: MUSIC_FADE_OUT});
        }
    };
})();
