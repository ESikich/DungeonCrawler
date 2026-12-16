/** =========================
 *  Global Game Namespace - Complete Final Version
 *  ========================= */

// Create a single global namespace
const Game = {
    // --- Constants ---
    config: {
        TILE_SIZE: 32,
        // One screen, in tiles: the play area, an overworld section and a
        // dungeon floor. Forest and shore chunks can be smaller (centred in
        // the play area), so code walking a grid should go by the grid's
        // own size (gridWidth, gridHeight, findTile), not these.
        SCREEN_WIDTH: 25,
        SCREEN_HEIGHT: 17,
        get SCREEN_PIXEL_WIDTH() { return this.SCREEN_WIDTH * this.TILE_SIZE; },
        get SCREEN_PIXEL_HEIGHT() { return this.SCREEN_HEIGHT * this.TILE_SIZE; },
        MEMORY_REVEAL: 0.7
    },

    // --- Game State ---
    // Everything a run keeps, laid out by freshState() below (what's on
    // screen, and each screen's own state, is Game.Screens). To add a field
    // here, to world or to stats, add it to its fresh...() function: new
    // games and resets take their defaults from it.
    state: null,

    /** The state of a new run. */
    freshState() {
        return {
            turnCount: 0,
            timeMinutes: 8 * 60,
            day: 0,
            floor: 0,
            playerGold: 0,
            talents: [],
            trainedByMara: false,
            heardTinderboxHint: false,
            talentResets: 0,
            forestPass: false,
            area: 'outdoors',     // or 'dungeon' or 'cottage': ask Game.Areas.where() or outdoors()
            goldMultiplier: 1,
            xpMultiplier: 1,
            sleep: null,      // while sleeping on the bedroll: see Game.Clock.startSleep
            noticesSeen: {},  // item names whose notice has been shown this game
            sunsetWarnedDay: null, // the day the "sun is getting low" warning was last given
            nextDragonReward: 'fishingPole',
            stringer: null,         // the fish kept while fishing, {fish, row}: cleaned or let go when the pole goes away (screen 'stringer')
            tiredness: Game.Tiredness.fresh(), // how worn out the player is (see Game.Tiredness)
            hunger: Game.Hunger.fresh(),       // how hungry the player is (see Game.Hunger)
            bodyHeat: Game.BodyHeat.fresh(),   // how warm and how wet the player is (see Game.BodyHeat)
            tackle: Game.Tackle.fresh(), // the tackle box: rig on the line, live bait and lures (see Game.Tackle)
            fishLog: {},            // fish caught: by species, {caught, bestLb, bestInches, firstDay}
            fishingPressure: {},    // how hard each spot of each shore has been fished lately (see Game.Fishing)
            fishKept: null,         // what's been kept today, for the daily limits (see Game.FishingRules)
            angler: Game.Angler.fresh() // Nils at the shore: met yet, and where his tips left off (see Game.Angler)
        };
    },

    /**
     * Put the run's state, world and stats back to their fresh
     * values, in place (so held references, such as Game.world in a
     * closure, stay good), and empty what the modules keep for a run:
     * the entities, the turn under way, the weather shown and any screen slide.
     */
    resetRun() {
        // Empty each and fill it from fresh, keeping the object itself.
        const refill = (target, fresh) => {
            for (const key of Object.keys(target)) delete target[key];
            Object.assign(target, fresh);
        };
        refill(this.state, this.freshState());
        refill(this.world, this.freshWorld());
        refill(this.stats, this.freshStats());
        this.ECS.reset();
        this.Turn.reset();
        this.Battle.reset();
        this.Weather.reset();
        this.Slide.reset();
        this.Walk.reset();
    },

    // --- World Data ---
    // The places of a run, laid out by freshWorld() below.
    world: null,

    /** The world of a new run (a new seed each time). */
    freshWorld() {
        return {
            grid: [],          // the screen the player is on: overworld, forest, shore or dungeon floor (its place's own grid)
            places: {},             // every screen been on, by key: grid, things there... (see Game.Places)
            overworldSection: { x: 0, y: 0 },
            overworldSeed: Game.Util.randomSeed(),
            chunkPath: [],          // the forest or shore chunks the player is inside, outermost first
            dungeons: {},           // the dungeons found so far, by id (see Game.Dungeons)
            firstDungeonId: null,
            activeDungeonId: null,
            playerEid: null,
            messages: []
        };
    },

    // --- Gameplay Event Bus ---
    // What the rules tell the view: each event below has a listener (the
    // screens, visual-integration.js, Game.Slide), so emit one only where
    // something reacts to it. Listeners stay for the life of the page.
    //   combat.damage, player.healed, player.death, player.levelUp,
    //   progression.xpAwarded, item.permanentBoostApplied, item.bombUsed,
    //   item.goldPickedUp, item.pickedUp, item.notice, player.sleepStarted,
    //   fishing.aimStarted, tackle.opened, npc.talked, world.slid, world.descendStart,
    //   world.descended, place.discovered, game.resetStart
    Events: {
        listeners: {},

        /** Call handler(payload) on each `type` event. Returns a function that stops it. */
        on(type, handler) {
            (this.listeners[type] || (this.listeners[type] = [])).push(handler);
            return () => this.off(type, handler);
        },

        off(type, handler) {
            const handlers = this.listeners[type];
            const index = handlers ? handlers.indexOf(handler) : -1;
            if (index !== -1) handlers.splice(index, 1);
        },

        emit(type, payload) {
            Game.Frame?.invalidate();    // something happened: it shows at the next refresh
            const handlers = this.listeners[type];
            if (!handlers) return;
            for (const handler of handlers.slice()) {
                try {
                    handler(payload || {});
                } catch (error) {
                    console.error('Game event handler failed:', type, error);
                }
            }
        }
    },

    // --- Game Statistics ---
    // The run's tallies for the game-over screen, laid out by freshStats().
    stats: null,

    freshStats() {
        return {
            enemiesKilled: 0,
            totalDamageDealt: 0,
            totalDamageTaken: 0,
            itemsPickedUp: 0,
            goldCollected: 0,
            potionsUsed: 0,
            bombsUsed: 0,
            scrollsUsed: 0,
            itemsDropped: 0,
            floorsDescended: 0,
            timesSeen: 0,
            timesAttacked: 0,
            highestLevel: 1,
            totalXpGained: 0,
            deathCause: 'Unknown',
            killedBy: 'Unknown',
            startTime: Date.now(),
            endTime: 0
        };
    },

    // --- Device Detection ---
    device: {
        isMobile: /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent),
        touchStartPos: null,
        lastTouchTime: 0
    },

    // --- Full Game Reset ---
    // End the run: back to the start screen with no run in progress, or to
    // `screen` (Game.Controller.resetGame goes straight to 'game' and
    // starts a new one).
    resetAll(screen = 'start') {
        this.Events.emit('game.resetStart');
        this.resetRun();
        if (this.Screens) this.Screens.reset(screen);
    }
};

// The run's state, world and stats are null until every module has loaded
// (freshState() asks some of them, such as Game.Tackle, for their part):
// main.js lays out placeholders, and Game.Controller.initGame a real run.

// A play preference shared with the local training dashboard across tabs.
Game.Creative = (() => {
    const key = 'dungeonDurgon.godMode';
    let enabled = false;
    function read() {
        try { return localStorage.getItem(key) === 'true'; }
        catch { return false; }
    }
    function apply(value) {
        if (enabled === value) return;
        enabled = value;
        Game.Events.emit('creative.changed', {enabled});
    }
    enabled = read();
    if (typeof window !== 'undefined') window.addEventListener?.('storage', event => {
        if (event.key === key || event.key === null) apply(read());
    });
    return {
        get enabled() { return enabled; },
        setEnabled(value) {
            try { localStorage.setItem(key, String(!!value)); } catch { /* session only */ }
            apply(!!value);
        },
        restorePlayer() {
            if (!enabled || Game.world?.playerEid == null) return;
            const player = Game.world.playerEid;
            const hp = Game.ECS.getComponent(player, 'health');
            if (!hp || hp.hp <= 0) return;
            hp.hp = Game.Effects.maxHp(player);
            Game.Hunger.setLevel(Game.Hunger.START, true);
            Game.Tiredness.setLevel(0, true);
            Game.BodyHeat.setLevel(0, true);
            Game.BodyHeat.setWet(0, true);
            if (Game.state.sleep?.kind === 'collapse') Game.Clock.wake();
        }
    };
})();
Game.Events.on('creative.changed', () => Game.Creative.restorePlayer());

// How text looks. The font is Azeret Mono, bundled in assets/fonts (see
// styles.css): monospace, with plain zeros (no slash or dot to read as an 8).
// Its weight and size, and how much the CRT shader blurs the picture, can
// be tuned from the dev panel's TEXT section, and are kept between visits
// (in localStorage).
Game.Display = (function() {
    const FAMILY = '"Azeret Mono", "Courier New", monospace';
    const DEFAULTS = {weight: 600, scale: 1, blur: 1};
    const KEY = 'dungeonDurgon.display';
    const storage = typeof localStorage !== 'undefined' ? localStorage : null;

    const settings = Object.assign({}, DEFAULTS);
    try {
        const saved = JSON.parse(storage && storage.getItem(KEY)) || {};
        for (const key of Object.keys(DEFAULTS)) if (typeof saved[key] === 'number') settings[key] = saved[key];
    } catch (e) { /* none saved, or unreadable: the defaults */ }

    /** Ask the browser for the font: canvas text doesn't fetch one by itself. */
    function load() {
        if (typeof document !== 'undefined' && document.fonts) document.fonts.load(Game.font(16)).catch(() => {});
    }

    return {
        FAMILY, DEFAULTS, settings, load,

        /** Change a setting ('weight', 'scale' or 'blur') and keep it. */
        set(key, value) {
            settings[key] = value;
            if (storage) storage.setItem(KEY, JSON.stringify(settings));
            load();
        },

        /** Back to the defaults. */
        reset() {
            Object.assign(settings, DEFAULTS);
            if (storage) storage.removeItem(KEY);
            load();
        }
    };
})();

// Which controls the game is laid out for: the handheld (a thumbstick and
// buttons on screen, for touch) or the keyboard. It goes by the device
// (see classify) and the last input used (see autoHandheld); there's no
// setting for it.
// Available while item notices and dialogue are being loaded, before the touch controls bind.
Game.Layout = (() => {
    // (A layout chosen in the settings was once kept here; forget it.)
    try { localStorage.removeItem('dungeonDurgon.layout'); } catch (e) { /* no storage */ }

    /**
     * What the device is, from what the browser says of its pointers:
     *   'mobile'       a phone or tablet: its main pointer is a finger
     *                  (coarse), or it can't hover and has no fine pointer at all
     *   'touchscreen'  a computer with a touchscreen: its main pointer is a
     *                  touchpad or mouse (fine), and it can be touched as well
     *   'desktop'      a computer without one
     * pointers: {coarse, noHover, anyFine, anyCoarse} (the media queries
     * pointer: coarse, hover: none, any-pointer: fine, any-pointer: coarse)
     * and touchPoints (navigator.maxTouchPoints).
     */
    function classify(p) {
        if (p.coarse || (p.noHover && !p.anyFine)) return 'mobile';
        return p.anyCoarse || p.touchPoints > 0 ? 'touchscreen' : 'desktop';
    }

    /**
     * Whether auto lays out the handheld, on `device` with the last input
     * `used` ('keys', 'touch' or null): on a phone or tablet, yes, until a
     * real keyboard (or a mouse) is used, and again once it's touched. A
     * computer stays on the keyboard, touchscreen or not: tapping its
     * screen doesn't turn it into a handheld.
     */
    const autoHandheld = (device, used) => device === 'mobile' && used !== 'keys';

    const browser = typeof window !== 'undefined' && !!window.matchMedia;
    const queries = browser ? {
        coarse: window.matchMedia('(pointer: coarse)'),
        noHover: window.matchMedia('(hover: none)'),
        anyFine: window.matchMedia('(any-pointer: fine)'),
        anyCoarse: window.matchMedia('(any-pointer: coarse)')
    } : null;
    function device() {
        if (!browser) return 'desktop';
        const p = {touchPoints: navigator.maxTouchPoints || 0};
        for (const name in queries) p[name] = queries[name].matches;
        return classify(p);
    }
    let used = null;   // the last input used: 'touch', or 'keys' (a keyboard or mouse)
    const handheld = () => autoHandheld(device(), used);
    const sync = () => { if (browser) document.documentElement.classList.toggle('touch-layout', handheld()); };
    const use = kind => {
        if (used === kind) return;
        const was = handheld();
        used = kind;
        if (handheld() !== was) sync();
    };
    if (browser) {
        // (The handheld's own buttons don't send real key events.)
        window.addEventListener('pointerdown', e => {
            if (e.pointerType === 'touch') use('touch');
            else if (e.pointerType === 'mouse') use('keys');
        }, true);
        window.addEventListener('keydown', e => { if (e.isTrusted) use('keys'); }, true);
        // A tablet's keyboard (and touchpad) coming off or going on changes what it is.
        for (const name in queries) queries[name].addEventListener('change', sync);
        sync();
    }

    return {handheld, device, classify, autoHandheld};
})();
Game.handheld = Game.Layout.handheld;
Game.controlHint = (keyboard, touch) => Game.handheld() ? touch : keyboard;

/** A canvas font for text designed at `px` pixels: Game.font(18). */
Game.font = (px) => Game.Display.settings.weight + ' ' + Math.round(px * Game.Display.settings.scale) + 'px ' + Game.Display.FAMILY;
