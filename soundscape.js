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
 *  Old Nils's theme: from the moment you talk to him, at once, for as long
 *  as you stay within NILS_NEAR tiles of him (round again after the gap);
 *  walk away and it fades, and the rain's music comes back if it's raining
 *  (after its delay). While it plays it takes the place of the rain's.
 *  Starting to fish ends it (the fishing music takes over, and his theme
 *  doesn't come back after: talk to him again for that).
 *
 *  Fishing music: while fishing (picking a square to cast to, the cast
 *  playing out, landing the catch) or cleaning fish (FISHING_SCREENS), at
 *  once, the FISHING_MUSIC tracks shuffled, one after another. When that's
 *  done, the song playing finishes (no fade), and then the music of the
 *  place and weather comes back (after its own delay, from the song's end);
 *  start fishing again before it's over and the song just carries on.
 *  Fishing music comes first, before Nils's theme and the rain's.
 *
 *  Dungeon music: underground, on any floor, after DUNGEON_DELAY seconds
 *  (so a step in and straight back out doesn't start it), round again
 *  after the gap; climb out and it fades. It takes the place of the rain's
 *  (which isn't heard down there anyway); fishing and Nils's theme come first.
 *
 *  musicWanted() picks which music should be playing; update() switches to
 *  it, letting a fishing song finish rather than cutting it off.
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

    const CAMPFIRE = {name: 'campfire', url: 'assets/sound/camp/campfire.ogg', gain: 0.75};   // beside a fire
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
    let rainMusic = false;     // past MUSIC_START and not yet down to MUSIC_STOP

    const NILS_THEME = 'assets/sound/music/nilsTheme.ogg';
    const NILS_NEAR = 8;       // tiles: his theme plays while you're this close to him
    let nilsTalked = false;    // talked to him, and not walked away since

    const FISHING = 'fishing';  // the key of the fishing music, a shuffled list
    const FISHING_MUSIC = [1, 2, 3, 4, 5, 6, 7].map(n => `assets/sound/music/fishing/fishing${n}.ogg`);
    // The screens that are fishing: aiming a cast, the cast out, the catch, cleaning fish.
    const FISHING_SCREENS = ['cast', 'fishing', 'catch', 'cleaning'];

    const DUNGEON_MUSIC = 'assets/sound/music/dungeon.ogg';
    const DUNGEON_DELAY = 2;   // seconds underground before it starts

    Game.Events.on('npc.talked', e => { if (e.npc === 'angler') nilsTalked = true; });
    Game.Events.on('game.resetStart', () => { nilsTalked = false; rainMusic = false; });

    const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

    return {
        RAIN, HANDOVERS, BAND, STORM, STORM_BAND, STEP_SOUNDS, CAMPFIRE, FIRE_NEAR, FIRE_HEAR, FIRE_LOW, RAIN_MUSIC, MUSIC_START, MUSIC_STOP, NILS_THEME, NILS_NEAR, DUNGEON_MUSIC, FISHING, FISHING_MUSIC, FISHING_SCREENS,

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
                gain: near * CAMPFIRE.gain * (Game.Campfire.burningLow(best) ? FIRE_LOW : 1),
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

        /**
         * The music that should be playing at rain intensity `rain`:
         * {key, url or urls, delay, gap}, or null for none. Fishing comes
         * first, then Nils's theme, then the dungeon's, then the rain.
         */
        /** Whether the player is fishing or cleaning fish (one of FISHING_SCREENS is open). */
        fishing() {
            return FISHING_SCREENS.some(name => Game.Screens.has(name));
        },

        musicWanted(rain) {
            if (this.fishing()) {
                nilsTalked = false;   // the talk's over: his theme doesn't come back after
                return {key: FISHING, urls: FISHING_MUSIC, delay: 0, gap: MUSIC_GAP};
            }
            if (nilsTalked) {
                const eid = Game.Screens.has('game') ? Game.Angler.find() : null;
                const him = eid && Game.ECS.getComponent(eid, 'position');
                const pos = him && Game.ECS.getComponent(Game.world.playerEid, 'position');
                if (pos && Math.max(Math.abs(him.x - pos.x), Math.abs(him.y - pos.y)) <= NILS_NEAR) {
                    return {key: NILS_THEME, delay: 0, gap: MUSIC_GAP};
                }
                nilsTalked = false;
            }
            if (Game.Screens.has('game') && Game.Areas.where() === 'dungeon') {
                rainMusic = false;
                return {key: DUNGEON_MUSIC, delay: DUNGEON_DELAY, gap: MUSIC_GAP};
            }
            if (!rainMusic && rain >= MUSIC_START) rainMusic = true;
            else if (rainMusic && rain <= MUSIC_STOP) rainMusic = false;
            return rainMusic ? {key: RAIN_MUSIC, delay: MUSIC_DELAY, gap: MUSIC_GAP} : null;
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
            const music = this.musicWanted(rain), now = Game.Sound.music();
            if (music ? music.key !== now : now) {
                // A fishing song finishes before whatever comes next.
                const afterCurrent = now === FISHING;
                if (music) Game.Sound.playMusic(music.key, Object.assign({afterCurrent}, music));
                else Game.Sound.stopMusic({fade: MUSIC_FADE_OUT, afterCurrent});
            }
        }
    };
})();
