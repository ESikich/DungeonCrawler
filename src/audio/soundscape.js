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
 *  Campfires crackling together, loudest beside them and
 *  fading out by FIRE_HEAR tiles away, more muffled the farther it is, from
 *  its side of the screen, and quieter once it burns low. Fetched the first
 *  time a fire is lit within earshot. In the cottage it's the hearth, while
 *  it burns, a little quieter and heard faintly from every corner (the
 *  fires outside can't be heard through the walls).
 *
 *  Each kind of wildlife has its own band of the sun's altitude (WILD_SUN)
 *  it fades across, the same at dusk and dawn, so they overlap in the
 *  twilight rather than trading places at one moment: the crickets start
 *  quietly as the sun sets, under the last of the birds, and fade away under
 *  the first of them at dawn. The fade goes as the square of a smoothstep:
 *  a whisper at first that swells (a quarter of full at halfway), and a
 *  long quiet tail going out.
 *
 *  Night: insects (crickets and katydids, nearly all above 3 kHz) outdoors
 *  after dark: up from just above the horizon to well below it. Insects
 *  only sing when it's warm, so they fall quiet as it cools through
 *  NIGHT_TEMP (°F, as the thermometer reads), and they hush in the rain
 *  (gone by NIGHT_RAIN). Quieter than the rain (NIGHT.gain): a bed under
 *  everything else. Fetched the first night it's heard.
 *
 *  Owls: the night's other voices (owls and the like), layered over the
 *  insects, across the same band of the sun. Owls call all year, so not
 *  only when it's warm: a winter night has them and no insects. They
 *  hush in the rain too.
 *
 *  Cicadas: their daytime counterpart, droning outdoors on hot days. They
 *  stop around sunset and start again after sunrise, sing only in the heat
 *  (CICADA_TEMP), and hush in the rain like the others. Fetched the first
 *  hot day they're heard.
 *
 *  Birds: songbirds outdoors by day, the dawn chorus starting faintly well
 *  before sunrise, from spring to fall: they arrive across BIRD_SPRING and leave
 *  across BIRD_FALL (days of the year), so winter is quiet. They hush in
 *  the rain like the insects. Fetched the first day they're heard.
 *
 *  Footsteps: one each time the hero steps onto the next tile, a little
 *  different each time (pitch and loudness), so a walk doesn't tick like a
 *  clock. Which sound depends on what's underfoot (stepSurface: cave,
 *  sand, water, ice, bridge, grass; snow once the ground holds snow), by
 *  STEP_SOUNDS: a footstep layered with a splash in water (one of five takes, never the same
 *  twice running), the chains and poles of a bridge jangling (one of two),
 *  the one footstep everywhere else. Seen from the hero's
 *  position changing by one tile (as Game.Walk sees a step to animate),
 *  not from the rules; a jump (stairs, a new screen) isn't a step.
 *
 *  Waves (waves()): outdoors, beside open water: breaking on the ocean,
 *  lapping on a lake (quieter, duller, heard less far), from the side the
 *  water's on, louder the closer; none on ice. Gone underground. Quieter
 *  while fishing (WAVES_FISHING), so the fish's splashes stand out.
 *
 *  Levelling up (levelUp()): a chime, with Game.Fanfare's banner.
 *
 *  Stairs (stairs()): footsteps on stone stairs whenever the player takes
 *  them, into the dungeon, between its floors, and back out.
 *
 *  Underground, the sound effects (steps, stairs, anything on the sfx
 *  channel) echo as in a stone room: Game.Sound.reverb at DUNGEON_REVERB,
 *  none anywhere else; it comes in (or dies away) over REVERB_EASE as
 *  the stairs fade to the new place, under the footsteps there.
 *
 *  Fishing sounds: the rod swishing out on a cast (cast()); a fish
 *  breaking the surface when the hook is set or a tip-up's fish is fought
 *  (splash('hook')), with the reel clicking as it's reeled in (reel(),
 *  stopped as it's landed), and thrashing as it's landed and the catch
 *  comes up (splash('land')); the reel for a moment when the line's
 *  reeled in empty. One of several takes each time, never the same twice
 *  running. Fetched once aiming a cast starts, so the first is on time.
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
 *  Nils's theme: from the moment you talk to him, at once, for as long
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
 *  start fishing again before it's over and the song just carries on. Walk
 *  off to somewhere else (the forest, the overworld, ...) and it fades out
 *  then instead: it belongs to the water you fished.
 *  Fishing music comes first, before Nils's theme and the rain's.
 *
 *  Dungeon music: underground, on any floor, after DUNGEON_DELAY seconds
 *  (so a step in and straight back out doesn't start it), round again
 *  after the gap; climb out and it fades. It takes the place of the rain's
 *  (which isn't heard down there anyway); fishing and Nils's theme come first.
 *
 *  In the cottage the music of outdoors plays on, heard through the walls
 *  (COTTAGE_GAIN, COTTAGE_CUTOFF, as the weather is), with no music of its own.
 *
 *  Daytime music: outdoors (or in the cottage) while the sun is up, when nothing else wants to
 *  play (the rain's music comes first), after MUSIC_DELAY like the rain's,
 *  round again after DAY_MUSIC_GAP: a longer quiet than the rain's, as it's
 *  heard all day. At sunset it fades out, and the nighttime music
 *  (NIGHT_MUSIC) takes its place the same way until sunrise.
 *
 *  Battle music: from a battle opening until its screen closes, before
 *  anything else (a fishing song playing is cut off, not let finish). A
 *  sting plays as the world flashes (battleStart()); the music fades in
 *  BATTLE_MUSIC_DELAY after, as the blinds open on the scene. In the
 *  fight, each blow as it lands (combat()): a hit thuds (a critical
 *  twice), a miss whooshes past, and one taken on your guard rings off it and going round with no gap, as a fight can
 *  outlast it. When the battle's over it fades and the music of the place
 *  comes back (after its own delay).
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
    let lastPlace = null; // Game.Areas.where() last frame

    const STORM = {name: 'thunderstorm', url: 'assets/sound/weather/thunderstorm.ogg', gain: 1};   // as loud as the rain, between claps
    const STORM_BAND = [0.1, 0.3];   // storminess where the storm loop takes over from the rain

    const CAMPFIRE = {name: 'campfire', url: 'assets/sound/camp/campfire.ogg', gain: 0.75};   // beside a fire
    const FIRE_NEAR = 1.5;       // tiles: within this, a fire is heard at full
    const FIRE_HEAR = 8;         // ...fading to nothing by this far away
    const FIRE_LOW = 0.55;       // a fire burning low, this loud
    const HEARTH = 0.75;         // the cottage hearth, this loud: a small fire in a grate, not a bonfire
    const HEARTH_ROOM = 0.3;     // ...and never quieter than this share of that anywhere in the cottage (it's one house)
    const FIRE_FAR_CUTOFF = 1200; // Hz: the low-pass at the edge of earshot (open beside it)
    const FIRE_PAN = 6;          // tiles to one side for the sound to be as far that way as it goes
    const OPEN = 20000;

    function fireLevels(mix) {
        return {
            gain: mix.gain * CAMPFIRE.gain,
            pan: mix.pan,
            cutoff: FIRE_FAR_CUTOFF * Math.pow(OPEN / FIRE_FAR_CUTOFF, mix.proximity)
        };
    }

    // The title's angler faces the lake, with a fire three tiles to his left.
    const titleFire = new Game.Sound.TileAmbience(FIRE_NEAR, FIRE_HEAR);
    titleFire.add(3, -3 / FIRE_PAN);
    const titleFireLevels = fireLevels(titleFire);
    const COTTAGE_GAIN = 0.24;
    const COTTAGE_HIGHPASS = 100; // Hz, trims exterior rumble inside the cottage
    const COTTAGE_CUTOFF = 1600; // Hz, for exterior ambience heard through the walls
    function hearsOutdoors() {
        return Game.Areas.outdoors() || Game.Areas.where() === 'cottage';
    }

    const NIGHT = {name: 'night', url: 'assets/sound/ambience/night.ogg', gain: 0.5};
    // Sun altitude (degrees) each fades across: silent at the first, full at the second.
    const WILD_SUN = {
        night: [2, -10],    // from just before sunset to deep in the dusk
        cicadas: [-2, 8],   // stopping around sunset
        birds: [-10, 6]     // the dawn chorus from ~50 minutes before sunrise, full a while after
    };
    const NIGHT_TEMP = [50, 60];    // °F: silent below the first, full above the second
    const NIGHT_RAIN = 0.3;         // rain intensity that hushes them (and the cicadas)
    const OWLS = {name: 'owls', url: 'assets/sound/ambience/owls.ogg', gain: 0.35};   // over the insects, the calls above them
    const CICADAS = {name: 'cicadas', url: 'assets/sound/ambience/cicadas.ogg', gain: 0.5};
    const CICADA_TEMP = [72, 82];   // °F: silent below the first, full above the second
    const BIRDS = {name: 'birds', url: 'assets/sound/ambience/birds.ogg', gain: 0.26, cottageGain: 0.32};
    const BIRD_SPRING = [59, 99];   // day of the year (0: Jan 1): arriving from Mar 1, all back by Apr 10
    const BIRD_FALL = [287, 333];   // ...leaving from Oct 15, all gone by Nov 30

    // Waves on the shore: the open water on the screen (not frozen
    // over), each tile contributing most within WAVES_NEAR and fading to nothing by its `hear`;
    // from where the water lies around you (pan). The ocean breaks; a lake
    // only laps: quieter, heard less far, and duller (cutoff).
    const WAVES = {name: 'waves', url: 'assets/sound/ambience/waves.ogg'};
    const SURF = {name: 'surf', url: 'assets/sound/ambience/surf.ogg'};
    const WAVES_NEAR = 1.5;      // tiles
    const WAVES_KIND = {
        ocean: {loop: SURF, gain: 0.2, hear: 10.5, cutoff: OPEN},
        water: {loop: WAVES, gain: 0.1, hear: 6, cutoff: 2500}
    };
    const WAVES_PAN = 0.7;       // the farthest to one side they go
    const WAVES_FISHING = 0.5;   // while fishing, this share: under the splashes of the fish
    const titleWildlife = {night: NIGHT.gain, owls: OWLS.gain, cicadas: 0, birds: 0};
    const titleShore = {layers: {waves: {
        gain: WAVES_KIND.water.gain, pan: WAVES_PAN, cutoff: WAVES_KIND.water.cutoff
    }}};
    const WAVES_RESCAN = 1000;   // ms: looked for again this often standing still (ice forms, thaws)
    let wavesHeard = null;       // the last look: {grid, x, y, at, result}

    const FOOTSTEP = 'assets/sound/steps/footstep.ogg';
    // What a step on each surface sounds like (anything not listed: default):
    // its takes, one played each step.
    const STEP_SOUNDS = {
        default: [FOOTSTEP],
        water: [1, 2, 3, 4, 5].map(n => `assets/sound/steps/water${n}.ogg`),
        bridge: [1, 2].map(n => `assets/sound/steps/bridge${n}.ogg`)
    };
    // A step's loudness. Every step's file is levelled alike (STEP_LEVEL in the
    // build), so one gain makes a step on any surface, or down the stairs, as loud as the next...
    const STEP_GAIN = 0.72;
    const STEP_GAIN_VARY = 0.2;  // ...give or take this share of it
    const STEP_PITCH_VARY = 0.07; // a step's speed (and pitch), 1 give or take this
    let lastPos = null;          // where the hero was last frame: {x, y, grid}

    // A door opening and shutting behind you: one of eight takes, never the same twice running.
    const DOORS = [1, 2, 3, 4, 5, 6, 7, 8].map(n => `assets/sound/doors/door${n}.ogg`);
    const DOOR_GAIN = 0.4;       // a little louder than a step
    const DOOR_PITCH_VARY = 0.04;
    let lastDoor = -1;

    // Footsteps down (or up) a flight of stone stairs: into the dungeon, between its floors, out of it.
    const STAIRS = [1, 2].map(n => `assets/sound/steps/stairs${n}.ogg`);
    const STAIRS_GAIN = STEP_GAIN;   // as loud as a step
    const STAIRS_PITCH_VARY = 0.05;

    // Underground the sound effects echo off the stone (Game.Sound.reverb): this much of them.
    const DUNGEON_REVERB = 0.8;
    const REVERB_EASE = 0.4;     // seconds it takes to come in or die away

    // A fish splashing: a short splash when the hook's set, a longer thrashing
    // when it's landed (the catch comes up). Never the same take twice running.
    const SPLASHES = {
        hook: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `assets/sound/fishing/hook${n}.ogg`),
        land: [1, 2, 3, 4, 5, 6].map(n => `assets/sound/fishing/land${n}.ogg`)
    };
    const SPLASH_GAIN = 0.4;     // as loud as a door
    const SPLASH_PITCH_VARY = 0.05;
    // The rod swished out on a cast, and the reel's clicking as a hooked fish
    // is reeled in (stopped when it's landed) or the line's reeled in empty.
    const CASTS = [1, 2, 3, 4].map(n => `assets/sound/fishing/cast${n}.ogg`);
    const CAST_GAIN = 0.45;      // the swishes are quieter than their peak (see the build)
    const CAST_PITCH_VARY = 0.06;
    const REELS = [1, 2].map(n => `assets/sound/fishing/reel${n}.ogg`);
    const REEL_GAIN = 0.25;      // as soft as a step: it runs on under the splashes
    const REEL_PITCH_VARY = 0.04;
    const REEL_EMPTY = 1.2;      // seconds of reeling for an empty line, then it fades
    const FISHING_SOUNDS = [...SPLASHES.hook, ...SPLASHES.land, ...CASTS, ...REELS];
    const lastTake = new Map();  // a list of takes -> the index last played from it

    /** Play one of `takes`, any but the last played from them; returns {url, sound} (sound: Game.Sound.play's handle). */
    function playTake(takes, gain, pitchVary, delay = 0) {
        const last = lastTake.has(takes) ? lastTake.get(takes) : -1;
        let i = Math.floor(Math.random() * (takes.length - 1));
        if (takes.length > 1 && i >= last && last >= 0) i++;
        lastTake.set(takes, i);
        const sound = Game.Sound.play(takes[i], 'sfx', gain, {rate: 1 + pitchVary * (Math.random() * 2 - 1), delay});
        return {url: takes[i], sound};
    }

    const RAIN_MUSIC = 'assets/sound/music/rain.ogg';
    const MUSIC_START = 0.1, MUSIC_STOP = 0.02;   // rain intensity
    const MUSIC_DELAY = 3;     // seconds before weather or time-of-day music starts
    const MUSIC_GAP = 10;      // seconds of quiet before the music plays again
    let rainMusic = false;     // past MUSIC_START and not yet down to MUSIC_STOP

    const NILS_THEME = 'assets/sound/music/nilsTheme.ogg';
    const NILS_NEAR = 8;       // tiles: his theme plays while you're this close to him
    let nilsTalked = false;    // talked to him, and not walked away since

    const FISHING = 'fishing';  // the key of the fishing music, a shuffled list
    const FISHING_MUSIC = [1, 2, 3, 4, 5, 6, 7].map(n => `assets/sound/music/fishing/fishing${n}.ogg`);
    // The screens that are fishing: aiming a cast, the cast out, the catch, cleaning fish.
    const FISHING_SCREENS = ['cast', 'fishing', 'catch', 'cleaning'];
    let fishedOn = null;       // the grid (the shore or the forest screen) last fished on

    const DUNGEON_MUSIC = 'assets/sound/music/dungeon.ogg';
    const DUNGEON_DELAY = 2;   // seconds underground before it starts

    const BATTLE_MUSIC = 'assets/sound/music/battle.ogg';
    const BATTLE_FADE_IN = 0.3;  // seconds: the fight starts now...
    const BATTLE_MUSIC_DELAY = 0.9; // ...once the flash and the blinds are over, the sting first
    const BATTLE_START = 'assets/sound/battle/start.ogg';   // the world flashing as a battle opens
    const BATTLE_START_GAIN = 2;   // the file peaks at -14 dB: this brings it to -8
    // Levelling up (played by Game.Fanfare, with its banner).
    const LEVEL_UP = 'assets/sound/jingles/levelUp.ogg';
    const LEVEL_UP_GAIN = 2;     // the file peaks at -15 dB: this brings it to -9

    // A blow in a battle, by what came of it (Game.Soundscape.combat).
    // `lead`: seconds into the sound its blow lands (it starts that much early).
    const COMBAT = {
        hit: {urls: [1, 2, 3].map(n => `assets/sound/battle/hit${n}.ogg`), gain: 1.4, pitchVary: 0.08, lead: 0.08},
        critical: {url: 'assets/sound/battle/critical.ogg', gain: 1.5, pitchVary: 0.04, lead: 0.12},   // two blows, one on the other
        miss: {url: 'assets/sound/battle/miss.ogg', gain: 1.3, pitchVary: 0.08},     // it whooshes past
        guard: {url: 'assets/sound/battle/guard.ogg', gain: 1.4, pitchVary: 0.05}    // it rings off your guard
    };

    const DAY_MUSIC = 'assets/sound/music/daytime.ogg';
    const DAY_MUSIC_GAP = 60;  // seconds of quiet between plays
    const NIGHT_MUSIC = 'assets/sound/music/night.ogg';
    const NIGHT_MUSIC_GAP = 60;

    Game.Events.on('npc.talked', e => { if (e.npc === 'angler') nilsTalked = true; });
    Game.Events.on('game.resetStart', () => { nilsTalked = false; rainMusic = false; });

    const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

    return {
        RAIN, HANDOVERS, BAND, STORM, STORM_BAND, NIGHT, WILD_SUN, NIGHT_TEMP, NIGHT_RAIN, OWLS, CICADAS, CICADA_TEMP, BIRDS, WAVES, WAVES_NEAR, WAVES_KIND, BIRD_SPRING, BIRD_FALL, STEP_SOUNDS, DOORS, STAIRS, DUNGEON_REVERB, SPLASHES, CASTS, REELS, CAMPFIRE, FIRE_NEAR, FIRE_HEAR, FIRE_LOW, HEARTH, RAIN_MUSIC, MUSIC_START, MUSIC_STOP, NILS_THEME, NILS_NEAR, DUNGEON_MUSIC, DAY_MUSIC, NIGHT_MUSIC, BATTLE_MUSIC, BATTLE_MUSIC_DELAY, BATTLE_START, COMBAT, LEVEL_UP, FISHING, FISHING_MUSIC, FISHING_SCREENS,

        /** How hard the rain on the soundscape is, 0-1 (0 when it shouldn't be heard). */
        rain() {
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game')) return 0;
            if (!hearsOutdoors()) return 0;
            const sky = Game.Weather.sky();
            return sky.rain * (1 - sky.snow);
        },

        /**
         * The campfire mix: {gain, pan, cutoff} for fires burning within
         * FIRE_HEAR tiles of the player (gain 0 when there's none);
         * in the cottage, its hearth while lit.
         */
        campfire() {
            const silent = {gain: 0, pan: 0, cutoff: OPEN};
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game')) return silent;
            const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!pos) return silent;
            const mix = new Game.Sound.TileAmbience(FIRE_NEAR, FIRE_HEAR);
            const fires = Game.Areas.where() === 'cottage' ? [Game.Cottage.litHearth()].filter(Boolean)
                : Game.Campfire.fires().filter(f => Game.Campfire.minutesLeft(f) > 0);
            for (const f of fires) {
                const d = Math.hypot(f.x - pos.x, f.y - pos.y);
                const strength = !f.eid ? HEARTH : Game.Campfire.burningLow(f) ? FIRE_LOW : 1;
                mix.add(d, clamp((f.x - pos.x) / FIRE_PAN, -0.8, 0.8), strength, f.eid ? 0 : HEARTH_ROOM);
            }
            if (!mix.gain) return silent;
            return fireLevels(mix);
        },

        /**
         * The wildlife's gains at rain intensity `rain`: {night, cicadas, birds},
         * each 0 to its loop's gain. Outdoors only; the night insects after dark
         * when it's warm, the cicadas by day when it's hot, the birds by day
         * outside winter; none in the rain.
         */
        wildlife(rain) {
            const silent = {night: 0, owls: 0, cicadas: 0, birds: 0};
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game')) return silent;
            if (!hearsOutdoors()) return silent;
            const sunAlt = Game.Clock.sky(Game.Clock.minutes()).sunAlt;
            const sun = name => { const [from, to] = WILD_SUN[name]; return smooth((sunAlt - from) / (to - from)) ** 2; };
            const temp = Game.Weather.conditions().temp;
            const above = ([lo, hi]) => smooth((temp - lo) / (hi - lo));
            const dry = 1 - smooth(rain / NIGHT_RAIN);
            const doy = Game.Climate.dayOfYear(Game.Clock.day());
            const within = ([from, to]) => smooth((doy - from) / (to - from));
            const birdSeason = Math.min(within(BIRD_SPRING), 1 - within(BIRD_FALL));
            return {
                night: sun('night') * above(NIGHT_TEMP) * dry * NIGHT.gain,
                owls: sun('night') * dry * OWLS.gain,
                cicadas: sun('cicadas') * above(CICADA_TEMP) * dry * CICADAS.gain,
                birds: sun('birds') * birdSeason * dry * (Game.Areas.outdoors() ? BIRDS.gain : BIRDS.cottageGain)
            };
        },

        /** What's underfoot at (x, y): 'cave' (underground), 'sand', 'water' or 'grass'. */
        stepSurface(x, y) {
            if (!Game.Areas.outdoors()) return 'cave';
            const row = Game.world.grid && Game.world.grid[y];
            const tile = row && row[x];
            if (tile && tile.kind === 'sand') return 'sand';
            if (tile && tile.kind === 'bridge') return 'bridge';
            if (Tile.isWater(tile)) return Tile.isIce(tile) ? 'ice' : 'water';
            return 'grass';
        },

        /**
         * The waves, as heard where the player stands: {gain, pan, cutoff},
         * gain 0 with no open water in earshot (or not outdoors, or not in a game).
         */
        waves() {
            const silent = {gain: 0, pan: 0, cutoff: OPEN};
            if (!Game.world || !Game.world.playerEid || !Game.Screens || !Game.Screens.has('game') || !Game.Areas.outdoors()) return silent;
            const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const grid = Game.world.grid;
            if (!pos || !grid) return silent;
            const last = wavesHeard, now = Date.now();
            if (last && last.grid === grid && last.x === pos.x && last.y === pos.y && now - last.at < WAVES_RESCAN) return last.result;
            const result = this.wavesAt(grid, pos);
            wavesHeard = {grid, x: pos.x, y: pos.y, at: now, result};
            return result;
        },

        /** The waves heard at `pos` on `grid` (see waves()). */
        wavesAt(grid, pos) {
            const silent = {gain: 0, pan: 0, cutoff: OPEN};
            const reach = Math.ceil(Math.max(...Object.values(WAVES_KIND).map(k => k.hear)));
            const mixes = {};
            for (const [name, kind] of Object.entries(WAVES_KIND)) {
                mixes[name] = new Game.Sound.TileAmbience(WAVES_NEAR, kind.hear, 4);
            }
            for (let y = Math.max(0, pos.y - reach); y <= Math.min(grid.length - 1, pos.y + reach); y++) {
                const row = grid[y];
                for (let x = Math.max(0, pos.x - reach); x <= Math.min(row.length - 1, pos.x + reach); x++) {
                    const tile = row[x];
                    const kind = tile && WAVES_KIND[tile.kind];
                    if (!kind || Tile.isIce(tile)) continue;
                    const d = Math.hypot(x - pos.x, y - pos.y);
                    if (d >= kind.hear) continue;
                    mixes[tile.kind].add(d, WAVES_PAN * (x - pos.x) / Math.max(1, d));
                }
            }
            const layers = {};
            let loudest = silent;
            for (const [name, kind] of Object.entries(WAVES_KIND)) {
                const mix = mixes[name];
                const layer = {loop: kind.loop, gain: kind.gain * mix.gain, pan: mix.pan, cutoff: kind.cutoff};
                layers[kind.loop.name] = layer;
                if (layer.gain > loudest.gain) loudest = layer;
            }
            return {...loudest, layers};
        },

        /** Play a door, any but the last one played; returns its url. */
        door() {
            let i = Math.floor(Math.random() * (DOORS.length - 1));
            if (i >= lastDoor && lastDoor >= 0) i++;
            lastDoor = i;
            Game.Sound.play(DOORS[i], 'sfx', DOOR_GAIN, {rate: 1 + DOOR_PITCH_VARY * (Math.random() * 2 - 1)});
            return DOORS[i];
        },

        /** Play the sting of a battle opening (the world flashes); returns its url. */
        battleStart() {
            Game.Sound.play(BATTLE_START, 'sfx', BATTLE_START_GAIN);
            return BATTLE_START;
        },

        /**
         * Play a blow in a battle, `kind` one of COMBAT's (hit, critical, miss, guard),
         * `delay` seconds from now (as it lands); returns its url.
         */
        combat(kind, {delay = 0} = {}) {
            const sound = COMBAT[kind];
            if (!sound) return null;
            const at = Math.max(0, delay - (sound.lead || 0));
            if (sound.urls) {
                const take = playTake(sound.urls, sound.gain, sound.pitchVary, at);
                return take.url;
            }
            Game.Sound.play(sound.url, 'sfx', sound.gain, {rate: 1 + sound.pitchVary * (Math.random() * 2 - 1), delay: at});
            return sound.url;
        },

        /** Play the level-up chime; returns its url. */
        levelUp() {
            Game.Sound.play(LEVEL_UP, 'sfx', LEVEL_UP_GAIN);
            return LEVEL_UP;
        },

        /** Play footsteps on the stairs, any but the last take; returns its url. */
        stairs() {
            return playTake(STAIRS, STAIRS_GAIN, STAIRS_PITCH_VARY).url;
        },

        /** Play a fish splashing, `kind` 'hook' or 'land' (see SPLASHES), any but the last of that kind; returns its url. */
        splash(kind) {
            return playTake(SPLASHES[kind], SPLASH_GAIN, SPLASH_PITCH_VARY).url;
        },

        /** Play the rod swishing out on a cast; returns its url. */
        cast() {
            return playTake(CASTS, CAST_GAIN, CAST_PITCH_VARY).url;
        },

        /**
         * Play the reel clicking; returns {url, sound}: stop the sound
         * (sound.stop()) when the fish is landed. With `empty` (the line
         * reeled in with nothing on), it fades by itself after REEL_EMPTY.
         */
        reel({empty = false} = {}) {
            const take = playTake(REELS, REEL_GAIN, REEL_PITCH_VARY);
            if (empty) take.sound.stop(0.3, REEL_EMPTY);
            return take;
        },

        /** The sounds of a step on `surface`: its takes (urls), one played each step. */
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
            if (!hearsOutdoors()) return 0;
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
         * first, then Nils's theme, then the dungeon's, then the rain's, then the day's (or the night's).
         */
        /** Whether the player is fishing or cleaning fish (one of FISHING_SCREENS is open). */
        fishing() {
            return FISHING_SCREENS.some(name => Game.Screens.has(name));
        },

        musicWanted(rain) {
            if (Game.Screens && Game.Screens.has('battle')) return {key: BATTLE_MUSIC, delay: BATTLE_MUSIC_DELAY, gap: 0, fadeIn: BATTLE_FADE_IN};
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
            if (rainMusic) return {key: RAIN_MUSIC, delay: MUSIC_DELAY, gap: MUSIC_GAP};
            if (Game.Screens.has('game') && hearsOutdoors()) {
                return Game.Clock.isNight()
                    ? {key: NIGHT_MUSIC, delay: MUSIC_DELAY, gap: NIGHT_MUSIC_GAP}
                    : {key: DAY_MUSIC, delay: MUSIC_DELAY, gap: DAY_MUSIC_GAP};
            }
            return null;
        },

        update() {
            if (Game.world && Game.world.playerEid) {
                for (const kind in STEP_SOUNDS) for (const url of STEP_SOUNDS[kind]) Game.Sound.preload(url);
                for (const url of DOORS) Game.Sound.preload(url);
                for (const url of STAIRS) Game.Sound.preload(url);
                Game.Sound.preload(BATTLE_START);
                Game.Sound.preload(LEVEL_UP);
                for (const kind in COMBAT) for (const url of COMBAT[kind].urls || [COMBAT[kind].url]) Game.Sound.preload(url);
                if (this.fishing()) for (const url of FISHING_SOUNDS) Game.Sound.preload(url);
            }
            const surface = this.stepTaken();
            if (surface) {
                let gain = STEP_GAIN * (1 + STEP_GAIN_VARY * (Math.random() * 2 - 1));
                if (surface === 'water') {
                    // The default mix plays the tread at half the splash level.
                    gain *= 0.425;
                    playTake(STEP_SOUNDS.default, gain, STEP_PITCH_VARY);
                }
                playTake(this.stepSound(surface), gain, STEP_PITCH_VARY);
            }
            const rain = this.rain(), storm = this.storm();
            if (rain > 0) for (const loop of RAIN) Game.Sound.loop(loop.name, loop.url, 'ambient');
            if (storm > 0) Game.Sound.loop(STORM.name, STORM.url, 'ambient');
            const title = Game.Screens.has('start');
            const place = title ? 'start' : Game.Areas.where();
            const inside = place === 'cottage';
            // Stepping somewhere else (in or out of the cottage, underground,
            // ...), the ambience is that place's at once; the eases are for
            // the weather and the time of day changing.
            const moved = place !== lastPlace;
            lastPlace = place;
            if (title && moved) for (const url of SPLASHES.hook) Game.Sound.preload(url);
            const ease = seconds => moved ? 0 : seconds;
            // (Eased even on the stairs: the steps there go on across the move, see Game.Stairs.)
            Game.Sound.reverb(place === 'dungeon' ? DUNGEON_REVERB : 0, {ease: REVERB_EASE});
            const level = inside ? COTTAGE_GAIN : 1;
            const cutoff = inside ? COTTAGE_CUTOFF : OPEN;
            const highpass = inside ? COTTAGE_HIGHPASS : 0;
            const mix = this.mix(rain, storm);
            // The rain and the storm follow the weather as it is (it comes on
            // and lets up gradually by itself): no ease of their own.
            mix.rain.forEach((gain, i) => Game.Sound.level(RAIN[i].name, gain*level, {ease: 0, cutoff, highpass}));
            Game.Sound.level(STORM.name, mix.storm*level, {ease: 0, cutoff, highpass});
            const wildlife = title ? titleWildlife : this.wildlife(rain);
            for (const [loop, gain] of [[NIGHT, wildlife.night], [OWLS, wildlife.owls], [CICADAS, wildlife.cicadas], [BIRDS, wildlife.birds]]) {
                if (gain > 0) Game.Sound.loop(loop.name, loop.url, 'ambient');
                Game.Sound.level(loop.name, gain*level, {ease: ease(3), cutoff, highpass});
            }
            const waves = title ? titleShore : this.waves();
            const fishingGain = title || this.fishing() ? WAVES_FISHING : 1;
            for (const loop of [SURF, WAVES]) {
                const layer = waves.layers?.[loop.name];
                if (layer?.gain) Game.Sound.loop(loop.name, loop.url, 'ambient');
                Game.Sound.level(loop.name, (layer?.gain || 0) * fishingGain, {pan: layer?.pan, cutoff: layer?.cutoff, ease: ease(0.8)});
            }
            const fire = title ? titleFireLevels : this.campfire();
            if (fire.gain > 0) Game.Sound.loop(CAMPFIRE.name, CAMPFIRE.url, 'ambient');
            Game.Sound.level(CAMPFIRE.name, fire.gain, {cutoff: fire.cutoff, pan: fire.pan, ease: ease(0.6)});
            // In the cottage the music goes on, through the walls as the
            // weather's heard (until there's music of its own for indoors).
            Game.Sound.muffleMusic(level, cutoff, highpass);
            const music = this.musicWanted(rain), now = Game.Sound.music();
            const grid = Game.world && Game.world.grid;
            if (this.fishing()) fishedOn = grid;
            const leftTheWater = fishedOn !== grid;
            if (leftTheWater) Game.Sound.cutShort(FISHING);
            if (music ? music.key !== now : now) {
                // A fishing song finishes before whatever comes next (but not
                // before a fight, or once you've walked off somewhere else).
                const afterCurrent = now === FISHING && !leftTheWater && !(music && music.key === BATTLE_MUSIC);
                if (music) Game.Sound.playMusic(music.key, Object.assign({afterCurrent}, music));
                else Game.Sound.stopMusic({afterCurrent});
            }
        }
    };
})();
