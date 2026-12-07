/** =========================
 *  Main Game Controller
 *  ========================= */

// Main Game Controller with Dependency Injection
Game.Controller = (function() {
    'use strict';
    
    // Private dependencies - injected during initialization
    let renderer = null;
    let ecs = null;
    let systems = null;
    let inputHandler = null;
    let messageSystem = null;
    
    // Private state
    let initialized = false;
    let gameLoop = null;
    let lastUpdate = null;  // Date.now() of the last update, for the real-time clock
    
    return {
        // Initialize with dependencies
        init(dependencies) {
            const {
                canvasId,
                renderer: rendererDep,
                ecs: ecsDep,
                systems: systemsDep,
                inputHandler: inputDep,
                messageSystem: messageDep
            } = dependencies;
            
            // Inject dependencies
            renderer = rendererDep || Game.Renderer;
            ecs = ecsDep || Game.ECS;
            systems = systemsDep || Game.Systems;
            inputHandler = inputDep || new Game.InputHandler(this);
            messageSystem = messageDep || Game.MessageSystem;
            
            // Initialize renderer
            if (!renderer.init(canvasId)) {
                throw new Error('Failed to initialize renderer');
            }
            
            // Initialize input
            inputHandler.setup();
            
            initialized = true;
            Game.Events.emit('controller.init', {controller: this});
            return this;
        },
        
        // Start the game
        start() {
            if (!initialized) {
                throw new Error('Game not initialized. Call init() first.');
            }
            
            this.startGameLoop();
            Game.Events.emit('controller.start', {controller: this});
        },
        
        // Game loop
        startGameLoop() {
            const loop = () => {
                let t = Game.Perf.begin();
                this.update();
                t = Game.Perf.lap('update', t);
                this.render();
                Game.Perf.end('render', t);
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
            Game.Events.emit('controller.stop', {controller: this});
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
            this.checkSunsetWarning();
            this.updateSky();
            messageSystem.update();
            systems.Effects.update();
            if (Game.VisualEffects) Game.VisualEffects.update();
        },

        // Once a frame, in a game: ease the shown sky towards the weather,
        // drift the clouds and drive the wind the trees and leaves follow.
        updateSky() {
            if (!Game.Weather || !Game.world.playerEid || !Game.Screens.has('game')) return;
            const seconds = animationSeconds();
            Game.Weather.tick(seconds);
            const sky = Game.Weather.sky();
            Game.Clouds.drift(seconds, sky);
            Game.Wind.drive(seconds, sky.windX, sky.windY, Math.hypot(sky.windX, sky.windY), sky.gusts);
        },

        // Once a day, outdoors, shortly before dark: warn that night is coming.
        checkSunsetWarning() {
            if (!Game.Clock || !Game.Screens.inPlay() || Game.state.area !== 'overworld') return;
            if (Game.Clock.isSleeping() || Game.state.sunsetWarnedDay === Game.Clock.day()) return;
            if (!Game.Clock.isNearSunset()) return;
            Game.state.sunsetWarnedDay = Game.Clock.day();
            const inv = ecs.getComponent(Game.world.playerEid, 'inventory');
            const hasBedroll = inv && inv.items.some(item => item.effect === 'sleep');
            addMessage(hasBedroll
                ? 'The sun is getting low! Find a camping spot soon.'
                : 'The sun is getting low. Night is coming!');
        },
        
        // Render game
        render() {
            renderer.render();
        },
        
        // Game actions (called by the game screen)
        handleMove(dx, dy) {
            const pp = ecs.getComponent(Game.world.playerEid, 'position');
            if (!pp) return;
            
            ecs.postEvent({
                type: 'move', 
                entityId: Game.world.playerEid, 
                toX: pp.x + dx, 
                toY: pp.y + dy
            });
            
            // Process the turn (enemies may move less frequently if player has speed boost)
            systems.TurnProcessor.process();
        },
        
        handleWait() {
            messageSystem.add('You wait.');
            systems.TurnProcessor.process();
        },
        
        resetGame() {
            Game.resetAll();
            this.initGame();
        },
        
        // Initialize new game
        initGame() {
            ecs.reset();
            Game.world.reset();
            if (Game.Weather) Game.Weather.reset();
            Game.resetState();
            Game.Screens.reset('game');
            
            // Ensure explosions array is initialized
            Game.effects.explosions = [];

            if (!Game.stats.startTime) {
                Game.stats.startTime = Date.now();
            }

            const spawn = generateOverworld();
            Game.world.playerEid = createPlayer(spawn.x, spawn.y);
            Game.Items.placeStartBedroll(spawn);
            systems.World.saveCurrentOverworldSection();

            const p = ecs.getComponent(Game.world.playerEid, 'position');
            const vision = ecs.getComponent(Game.world.playerEid, 'vision');
            vision.radius = 8;

            systems.Vision.update(Game.world.playerEid);
        },
        
        // Getters for dependencies (for testing/debugging)
        getRenderer() { return renderer; },
        getECS() { return ecs; },
        getSystems() { return systems; },
        getInputHandler() { return inputHandler; },
        getMessageSystem() { return messageSystem; }
    };
})();

// Input: keys and clicks go to the top screen (see Game.Screens).
Game.InputHandler = function(gameController) {
    this.controller = gameController;

    this.setup = function() {
        document.addEventListener('mousedown', (e) => {
            if (e.target && e.target.closest && e.target.closest('button, input, select, a')) return;
            Game.Screens.click(e);
        });
        document.addEventListener('keydown', (e) => Game.Screens.input(e.key, e));
    };
};

// Factory for creating game instances
Game.Factory = {
    createGame(config = {}) {
        const gameController = Game.Controller;
        
        // Configure dependencies
        const dependencies = {
            canvasId: config.canvasId || 'gameCanvas',
            renderer: config.renderer || Game.Renderer,
            ecs: config.ecs || Game.ECS,
            systems: config.systems || Game.Systems,
            inputHandler: config.inputHandler || null, // Will create default
            messageSystem: config.messageSystem || Game.MessageSystem
        };
        
        return gameController.init(dependencies);
    }
};

// Entity factory functions (now pure functions that take dependencies)
function createPlayer(x, y, ecs = Game.ECS) {
    const eid = ecs.createEntity();
    ecs.addComponent(eid, 'position', {x: x, y: y});
    ecs.addComponent(eid, 'health', {hp: 100, maxHp: 100});
    ecs.addComponent(eid, 'stats', {strength: 14, agility: 12, accuracy: 6, evasion: 4});
    ecs.addComponent(eid, 'vision', {radius: 2, baseRadius: 2, visible: new Set(), seen: new Set()});
    ecs.addComponent(eid, 'descriptor', {name: 'Hero', glyph: '@', color: 'royalBlue'});
    ecs.addComponent(eid, 'blocker', {passable: false});
    ecs.addComponent(eid, 'progress', {xp: 0, level: 1, next: 20});
    ecs.addComponent(eid, 'inventory', {items: [], capacity: 12});
    ecs.addComponent(eid, 'status', {
        lightBoost: 0,
        speedBoost: 0,
        strengthBoost: 0,
        accuracyBoost: 0,
        evasionBoost: 0,
        clarityBoost: 0,
        damageReductionBoost: 0,
        regenBoost: 0,
        tempMaxHpBoost: 0,
        glassFuryBoost: 0,
        wardingBoost: 0
    });
    return eid;
}

// UPDATED: Now uses the modular monster system
function createMonster(type, x, y, ecs = Game.ECS) {
    return Game.Monsters.createFromData(Game.Monsters.dataFor(type), x, y, ecs);
}

// UPDATED: Now uses the new monster system
function spawnMonstersAvoiding(px, py, world = Game.world, ecs = Game.ECS) {
    Game.Monsters.spawnAvoiding(px, py, world, ecs);
}

// Clean game initialization
function initializeGame() {
    try {
        // Create and start the game with dependency injection
        const game = Game.Factory.createGame({
            canvasId: 'gameCanvas'
        });
        
        // Start the game
        game.start();
        // Paint the shore's rocks, weeds and reeds in idle time, so entering a shore doesn't stall.
        if (Game.WaterFeatures) Game.WaterFeatures.warm();
        
        console.log('Game initialized successfully with dependency injection!');
        return game;
        
    } catch (error) {
        console.error('Failed to initialize game:', error);
        alert('Failed to initialize game: ' + error.message);
        return null;
    }
}

// Backward compatibility functions (for transition period)
function resetGame() {
    if (window.gameInstance) {
        window.gameInstance.resetGame();
    }
}

function setupInput() {
    // Input is now handled by the InputHandler dependency
    console.log('Input setup handled by dependency injection');
}

function gameLoop() {
    // Game loop is now handled by the Controller
    console.log('Game loop handled by dependency injection');
}

// Initialize the game when the page loads
document.addEventListener('DOMContentLoaded', function() {
    // Store global reference for backward compatibility
    window.gameInstance = initializeGame();
});

// Export for testing (if needed)
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        Game,
        createPlayer,
        createMonster,
        spawnMonstersAvoiding
    };
}
