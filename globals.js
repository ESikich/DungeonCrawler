/** =========================
 *  Global Game Namespace - Complete Final Version
 *  ========================= */

// Create a single global namespace
const Game = {
    // --- Constants ---
    config: {
        TILE_SIZE: 32,
        DUNGEON_WIDTH: 25,
        DUNGEON_HEIGHT: 17,
        get DUNGEON_PIXEL_WIDTH() { return this.DUNGEON_WIDTH * this.TILE_SIZE; },
        get DUNGEON_PIXEL_HEIGHT() { return this.DUNGEON_HEIGHT * this.TILE_SIZE; },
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
            playerAttackedThisTurn: false,
            justDescended: false,
            area: 'overworld',
            speedActionCount: 0,
            goldMultiplier: 1,
            xpMultiplier: 1,
            sleep: null,      // while sleeping on the bedroll: see Game.Clock.startSleep
            noticesSeen: {},  // item names whose notice has been shown this game
            sunsetWarnedDay: null, // the day the "sun is getting low" warning was last given
            fishingPoleGiven: false, // left on the shore during the first night's sleep
            cast: null,             // the tile a fishing cast is aimed at, while the pole is out (screen 'cast'), {x, y}
            catch: null,            // the fish just landed (screen 'catch'), to keep or let go (see Game.Fishing.decide)
            stringer: null,         // the fish kept while fishing, {fish, row}: cleaned or let go when the pole goes away (screen 'stringer')
            fishing: null,          // a cast playing out (screen 'fishing') (wait, bite, reel; see Game.Fishing.startCast)
            cleaning: null,         // cleaning the stringer's fish over time (screen 'cleaning'), {carry, cleaned, minutes}
            tackle: Game.Tackle ? Game.Tackle.fresh() : null, // the tackle box: rig on the line, live bait and lures (see Game.Tackle)
            gather: null,           // gathering live bait over time (screen 'gather')
            fishLog: {},            // fish caught: by species, {caught, bestLb, bestInches, firstDay}
            fishingPressure: {},    // how hard each spot of each shore has been fished lately (see Game.Fishing)
            fishKept: null          // what's been kept today, for the daily limits (see Game.FishingRules)
        };
    },

    /**
     * Put the run's state, world, stats and effects back to their fresh
     * values, in place (so held references, such as Game.world in a
     * closure, stay good).
     */
    resetRun() {
        refill(this.state, this.freshState());
        refill(this.world, this.freshWorld());
        refill(this.stats, this.freshStats());
        this.effects.explosions = [];
    },

    // --- World Data ---
    // The places of a run, laid out by freshWorld() below.
    world: null,

    /** The world of a new run (a new seed each time). */
    freshWorld() {
        return {
            grid: [],          // the screen the player is on: overworld, forest, shore or dungeon floor
            overworldGrid: [],
            overworldSections: {},
            overworldEdges: {},     // each screen's natural border, for matching seams
            overworldSection: { x: 0, y: 0 },
            overworldTransition: null,
            overworldSeed: Math.floor(Math.random() * 1000000000),
            forestSections: {},
            forestPath: [],
            outdoorEntities: {},    // items on the ground, by outdoor screen (see Game.Areas.outdoorPlaceKey)
            dungeonLevels: {},
            dungeons: {},
            activeDungeonId: null,
            rooms: [],
            playerEid: null,
            messages: [],
            stairsPos: { x: null, y: null },
            dungeonEntrancePos: { x: null, y: null },
            overworldReturnPos: { x: null, y: null }
        };
    },

    // --- Visual Effects ---
    effects: {
        explosions: []
    },

    // --- Gameplay Event Bus ---
    Events: {
        appListeners: {},
        sessionListeners: {},

        on(type, handler, options) {
            const scope = options && options.scope === 'session' ? 'session' : 'app';
            const listeners = scope === 'session' ? this.sessionListeners : this.appListeners;

            if (!listeners[type]) {
                listeners[type] = [];
            }
            listeners[type].push(handler);
            return () => this.off(type, handler, {scope});
        },

        off(type, handler, options) {
            const scope = options && options.scope === 'session' ? 'session' : 'app';
            const listeners = scope === 'session' ? this.sessionListeners : this.appListeners;
            const handlers = listeners[type];
            if (!handlers) return;
            const index = handlers.indexOf(handler);
            if (index !== -1) {
                handlers.splice(index, 1);
            }
        },

        emit(type, payload) {
            const handlers = [
                ...(this.appListeners[type] || []),
                ...(this.sessionListeners[type] || [])
            ];
            if (handlers.length === 0) return;

            handlers.forEach(function(handler) {
                try {
                    handler(payload || {});
                } catch (error) {
                    console.error('Game event handler failed:', type, error);
                }
            });
        },

        clearSession() {
            this.sessionListeners = {};
        },

        clearAll() {
            this.appListeners = {};
            this.sessionListeners = {};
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
    // Back to the start screen, with no run in progress.
    resetAll() {
        this.Events.emit('game.resetStart');
        this.resetRun();
        if (this.Screens) this.Screens.reset('start');
        this.Events.clearSession();
        this.Events.emit('game.resetComplete');
    }
};

/** Empty target and fill it from fresh, keeping the object itself. */
function refill(target, fresh) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, fresh);
}

// Placeholders until the first game starts (Game.Controller.initGame resets
// them once every module, such as Game.Tackle, has loaded).
Game.state = Game.freshState();
Game.world = Game.freshWorld();
Game.stats = Game.freshStats();

