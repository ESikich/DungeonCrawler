/** =========================
 *  Main Game Controller
 *  ========================= */

// Placeholders until the first game starts (every module the run's state
// asks for its part has loaded by now; Game.Controller.initGame resets them).
Game.state = Game.freshState();
Game.world = Game.freshWorld();
Game.stats = Game.freshStats();

// The controller: runs the frame loop, starts games, and the player's
// turn actions (moving, waiting). What's on screen, and the keys, are
// Game.Screens.
Game.Controller = (function() {
    'use strict';
    const {animationSeconds} = Game.Util;

    const ecs = Game.ECS;
    const messageSystem = Game.MessageSystem;
    let renderer = null;
    let initialized = false;
    let gameLoop = null;
    let lastUpdate = null;  // Date.now() of the last update, for the real-time clock

    function createPlayer(x, y) {
        const eid = ecs.createEntity();
        ecs.addComponent(eid, 'position', {x: x, y: y});
        ecs.addComponent(eid, 'health', {hp: 100, maxHp: 100});
        ecs.addComponent(eid, 'stats', {strength: 14, agility: 12, accuracy: 6, evasion: 4});
        ecs.addComponent(eid, 'vision', {radius: 2, baseRadius: 2, visible: Game.Vision.mask(), seen: Game.Vision.mask()});
        ecs.addComponent(eid, 'descriptor', {name: 'Hero', glyph: '@', color: 'royalBlue', plate: 'rgb(0, 70, 32)', sprite: 'heroIdle', sprites: {up: 'heroIdleUp', down: 'heroIdleDown'}, walkSprites: {side: 'heroWalk', up: 'heroWalkUp', down: 'heroWalkDown'}, facing: 1, heading: 'down'});
        ecs.addComponent(eid, 'blocker', {passable: false});
        ecs.addComponent(eid, 'progress', {xp: 0, level: 1, next: Game.Combat.xpForNextLevel(1)});
        const outfit = ['travelHood', 'travelCape', 'handWraps', 'trousers', 'travelBoots'];
        const items = outfit.map(id => ({...Game.Items.dataFor(id), worn: true}));
        ecs.addComponent(eid, 'inventory', {items, capacity: 18});
        ecs.addComponent(eid, 'status', Game.Effects.fresh());
        return eid;
    }

    // Lay out a new run's world and player (the run already reset).
    function newRun() {
        const spawn = Game.Areas.newOverworld();
        Game.world.playerEid = createPlayer(spawn.x, spawn.y);
        Game.Creative.restorePlayer();

        const vision = ecs.getComponent(Game.world.playerEid, 'vision');
        vision.radius = 8;

        Game.Vision.update(Game.world.playerEid);
        Game.Save.begin();
    }

    // The screens a save may be made under: nothing under way that the
    // save would miss (a battle, a sleep, a cast or a catch), only the game
    // and what just looks at it.
    const QUIET_SCREENS = new Set(['game', 'menu', 'confirmTalent', 'trainer', 'map', 'notice', 'settings', 'log']);

    /** Whether the run can be saved now: in a game, nothing under way, the player alive. */
    function quiet() {
        const names = Game.Screens.list();
        if (names[0] !== 'game' || !names.every(name => QUIET_SCREENS.has(name))) return false;
        if (Game.Clock.isSleeping() || Game.Slide.active() || Game.Stairs.active()) return false;
        const hp = Game.world.playerEid && ecs.getComponent(Game.world.playerEid, 'health');
        return !!hp && hp.hp > 0;
    }

    return {
        /**
         * Set up the canvas and input. options: {canvasId, renderer, inputHandler}
         * (the tests pass stand-ins for the renderer and the input).
         */
        init(options = {}) {
            renderer = options.renderer || Game.Renderer;
            const input = options.inputHandler || new Game.InputHandler();
            if (!renderer.init(options.canvasId || 'gameCanvas')) {
                throw new Error('Failed to initialize renderer');
            }
            input.setup();
            Game.Display.load();
            initialized = true;
            return this;
        },

        // Start the game
        start() {
            if (!initialized) {
                throw new Error('Game not initialized. Call init() first.');
            }
            
            this.startGameLoop();
        },
        
        // Game loop: the logic every refresh; the picture only when it
        // changed (Game.Frame), then the CRT pass over it.
        startGameLoop() {
            const loop = () => {
                // One moment for the whole frame (see Game.Util.holdAnimationClock).
                Game.Util.holdAnimationClock();
                try {
                    const now = performance.now();
                    let t = Game.Perf.begin();
                    this.update();
                    t = Game.Perf.lap('update', t);
                    if (Game.Frame.due(now)) {
                        this.render();
                        Game.Perf.end('render', t);
                        if (Game.CRT) Game.CRT.present();
                        Game.Frame.drew(now);
                    }
                } finally {
                    Game.Util.releaseAnimationClock();
                }
                gameLoop = requestAnimationFrame(loop);
            };
            loop();
        },
        
        // Stop game loop
        stop() {
            if (gameLoop) {
                cancelAnimationFrame(gameLoop);
                gameLoop = null;
            }
        },
        
        // Update game state
        update() {
            // The top screen runs the frame: the game ticks the clock, a cast
            // out or sleep runs its own; a menu or the pause menu stops it.
            // dt is capped so a hidden tab doesn't jump the clock when it
            // comes back.
            const now = Date.now();
            const dt = lastUpdate === null ? 0 : Math.min(0.25, (now - lastUpdate) / 1000);
            lastUpdate = now;
            Game.Screens.update(dt, now);
            Game.Stairs.update();
            if (Game.world.playerEid && Game.Screens.has('game')) Game.TipUps.watch();
            if (Game.Screens.inPlay()) Game.Camp.checkSunsetWarning();
            this.updateSky();
            Game.Soundscape.update();
            messageSystem.update();
            if (Game.VisualEffects) Game.VisualEffects.update();
            if (quiet()) Game.Save.autosave();
        },

        // Once a frame, in a game: ease the shown sky towards the weather,
        // bring the lightning (and where it lands), drift the clouds and
        // drive the wind the trees and leaves follow.
        updateSky() {
            if (!Game.world.playerEid || !Game.Screens.has('game')) return;
            const seconds = animationSeconds();
            Game.Weather.tick(seconds);
            Game.Thunderbolts.update(seconds, Game.Screens.inPlay());
            const sky = Game.Weather.sky();
            Game.Clouds.drift(seconds, sky);
            Game.Wind.drive(seconds, sky.windX, sky.windY, Math.hypot(sky.windX, sky.windY), sky.gusts);
        },

        // Render game
        render() {
            renderer.render();
        },
        
        // Game actions (called by the game screen)
        handleMove(dx, dy) {
            const pp = ecs.getComponent(Game.world.playerEid, 'position');
            if (!pp) return;
            
            Game.Turn.queueMove(Game.world.playerEid, pp.x + dx, pp.y + dy);
            
            // Process the turn (enemies may move less frequently if player has speed boost)
            Game.Turn.process();
        },
        
        handleWait() {
            messageSystem.add('You wait.');
            Game.Turn.process();
        },
        
        // Restart: end the run (see Game.resetAll) and start a new one.
        resetGame() {
            Game.resetAll('game');
            newRun();
        },

        // Start a new game, from the start screen (or over the run under way).
        initGame() {
            Game.resetRun();
            Game.Screens.reset('game');
            newRun();
        },

        /**
         * Pick up the saved game (see Game.Save). Resolves to whether there
         * was one; if not, or it couldn't be read, nothing has changed.
         */
        async continueGame() {
            let loaded = false;
            try {
                loaded = await Game.Save.load();
            } catch (error) {
                console.error('Loading the saved game failed:', error);
            }
            if (loaded) Game.Screens.reset('game');
            return loaded;
        },

        /** Save now, if the run can be (see quiet). Returns the save's promise, or null. */
        saveNow() {
            return quiet() ? Game.Save.write() : null;
        }
    };
})();

// Input: keys and clicks go to the top screen (see Game.Screens).
Game.InputHandler = function() {
    this.setup = function() {
        document.addEventListener('mousedown', (e) => {
            if (e.target && e.target.closest && e.target.closest('button, input, select, a')) return;
            Game.Screens.click(e);
        });
        document.addEventListener('keydown', (e) => {
            // Let focused controller buttons receive their native activation click.
            if (e.target?.closest?.('[data-control]') && Game.Keys.isConfirm(e.key, e)) return;
            Game.Keys.press(e.key, e);
            Game.Screens.input(e.key, e);
        });
        document.addEventListener('keyup', (e) => Game.Keys.release(e.key));
        window.addEventListener('blur', () => Game.Keys.releaseAll());
        // Save as the page goes out of sight: a phone may close it from there unasked.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') Game.Controller.saveNow();
        });
    };
};

// Start when the page loads.
document.addEventListener('DOMContentLoaded', function() {
    try {
        Game.Controller.init().start();
        // Paint the shore's rocks, weeds and reeds in idle time, so entering a shore doesn't stall.
        Game.WaterFeatures.warm();
    } catch (error) {
        console.error('Failed to initialize game:', error);
        alert('Failed to initialize game: ' + error.message);
    }
});
