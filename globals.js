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
    // Everything a run keeps, laid out by freshState() below. To add a field,
    // add it there: both new games and resets take their defaults from it.
    state: null,

    /** The state of a new run, before the game starts. */
    freshState() {
        return {
            current: 'start', // 'start', 'playing', 'paused', 'gameOver'
            uiMode: 'game',   // 'game', 'inventory', 'map', 'notice', 'cast', 'fishing', 'catch', 'stringer', 'cleaning', 'tackle', 'gather', 'log'
            invSelIndex: 0,
            turnCount: 0,
            timeMinutes: 8 * 60,
            day: 0,
            gameOver: false,
            floor: 0,
            playerGold: 0,
            playerAttackedThisTurn: false,
            justDescended: false,
            area: 'overworld',
            speedActionCount: 0,
            goldMultiplier: 1,
            xpMultiplier: 1,
            mapView: { x: 0, y: 0 },
            mapTransition: null,
            sleep: null,      // while sleeping on the bedroll: see Game.Clock.startSleep
            notice: null,     // popup shown in uiMode 'notice': {pages: [{title, lines}], page, sprite}
            noticesSeen: {},  // item names whose notice has been shown this game
            invNotice: null,  // why the selected inventory item couldn't be used: {text, index}
            sunsetWarnedDay: null, // the day the "sun is getting low" warning was last given
            fishingPoleGiven: false, // left on the shore during the first night's sleep
            cast: null,             // in uiMode 'cast': the tile the fishing cast is aimed at, {x, y}
            catch: null,            // in uiMode 'catch': the fish just landed, to keep or let go (see Game.Fishing.decide)
            stringer: null,         // the fish kept while fishing, {fish, row}: cleaned or let go when the pole goes away (uiMode 'stringer')
            fishing: null,          // in uiMode 'fishing': a cast playing out (wait, bite, reel; see Game.Fishing.startCast)
            cleaning: null,         // in uiMode 'cleaning': cleaning the stringer's fish over time, {carry, cleaned, minutes}
            tackle: Game.Tackle ? Game.Tackle.fresh() : null, // the tackle box: rig on the line, live bait and lures (see Game.Tackle)
            gather: null,           // in uiMode 'gather': gathering live bait over time
            fishLog: {},            // fish caught: by species, {caught, bestLb, bestInches, firstDay}
            fishingPressure: {},    // how hard each spot of each shore has been fished lately (see Game.Fishing)
            fishKept: null          // what's been kept today, for the daily limits (see Game.FishingRules)
        };
    },

    /** Put Game.state back to freshState(), in place (so held references stay good). */
    resetState() {
        for (const key of Object.keys(this.state)) delete this.state[key];
        Object.assign(this.state, this.freshState());
    },

    // --- World Data ---
    world: {
        dungeonGrid: [],
        overworldGrid: [],
        overworldSections: {},
        overworldEdges: {},     // each screen's natural border, for matching seams
        overworldSection: { x: 0, y: 0 },
        overworldTransition: null,
        overworldSeed: 0,
        forestSections: {},
        forestPath: [],
        outdoorEntities: {},    // items on the ground, by outdoor screen (see World.outdoorPlaceKey)
        dungeonLevels: {},
        dungeons: {},
        activeDungeonId: null,
        rooms: [],
        playerEid: null,
        messages: [],
        stairsPos: { x: null, y: null },
        dungeonEntrancePos: { x: null, y: null },
        overworldReturnPos: { x: null, y: null },

        reset() {
            this.dungeonGrid = [];
            this.overworldGrid = [];
            this.overworldSections = {};
            this.overworldEdges = {};
            this.overworldSection = { x: 0, y: 0 };
            this.overworldTransition = null;
            this.overworldSeed = Math.floor(Math.random() * 1000000000);
            this.forestSections = {};
            this.forestPath = [];
            this.outdoorEntities = {};
            this.dungeonLevels = {};
            this.dungeons = {};
            this.activeDungeonId = null;
            this.rooms = [];
            this.playerEid = null;
            this.messages = [];
            this.stairsPos = { x: null, y: null };
            this.dungeonEntrancePos = { x: null, y: null };
            this.overworldReturnPos = { x: null, y: null };
        }
    },

    // --- Visual Effects ---
    effects: {
        explosions: []
    },

    // --- Gameplay Event Bus ---
    events: {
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
    stats: {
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
        startTime: 0,
        endTime: 0,

        reset() {
            Object.assign(this, {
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
            });
        }
    },

    // --- Device Detection ---
    device: {
        isMobile: /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent),
        touchStartPos: null,
        lastTouchTime: 0
    },

    // --- Full Game Reset ---
    resetAll() {
        this.events.emit('game.resetStart');

        this.resetState();

        this.effects.explosions = [];
        this.events.clearSession();
        this.stats.reset();
        this.world.reset();
        this.events.emit('game.resetComplete');
    }
};

Game.state = Game.freshState();

// Event bus helper for systems that predate the Game namespace shape
Game.Events = Game.events;

// For backward compatibility during migration
const TILE_SIZE = Game.config.TILE_SIZE;
const DUNGEON_WIDTH = Game.config.DUNGEON_WIDTH;
const DUNGEON_HEIGHT = Game.config.DUNGEON_HEIGHT;
const DUNGEON_PIXEL_WIDTH = Game.config.DUNGEON_PIXEL_WIDTH;
const DUNGEON_PIXEL_HEIGHT = Game.config.DUNGEON_PIXEL_HEIGHT;
