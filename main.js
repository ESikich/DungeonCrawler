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
            // Real-time clock: only while actually playing - not on the start
            // screen, paused, game over, in a menu (inventory, map), or held by
            // the dev panel. dt is capped so a hidden tab doesn't jump the
            // clock when it comes back.
            const now = Date.now();
            const dt = lastUpdate === null ? 0 : Math.min(0.25, (now - lastUpdate) / 1000);
            lastUpdate = now;
            if (Game.Clock && Game.Clock.isSleeping() && Game.state.current === 'playing') {
                const sleep = Game.state.sleep;
                const woke = Game.Clock.updateSleep(now);
                Game.Items.healWhileSleeping(sleep, Game.world.playerEid);
                Game.Items.deliverFishingPole(sleep, Game.world.playerEid);
                if (woke) Game.Items.wakeUp(woke, Game.world.playerEid, sleep);
            } else if (Game.state.uiMode === 'fishing' && Game.state.current === 'playing' && Game.Fishing) {
                // A cast is out: the clock runs while waiting and reeling in.
                Game.Fishing.updateFishing(dt);
            } else if (Game.state.uiMode === 'gather' && Game.state.current === 'playing' && Game.Tackle) {
                // Gathering bait: the clock runs with it; then back to the tackle box.
                if (Game.Tackle.updateGather(dt)) Game.state.uiMode = 'tackle';
            } else if (Game.state.uiMode === 'cleaning' && Game.state.current === 'playing' && Game.Fishing) {
                // Cleaning fish: the clock runs with it, a fish at a time.
                if (Game.Fishing.updateCleaning(dt) === 'done') {
                    Game.state.cast = null;
                    Game.state.uiMode = 'game';
                }
            } else if (Game.Clock && !Game.Clock.realtimeHeld
                && Game.state.current === 'playing' && !Game.state.gameOver
                && Game.state.uiMode === 'game') {
                // Outdoors fast and only in daylight; underground (no sky) at
                // true real time, any hour.
                // A shore, zoomed in for fishing, runs at true real time too.
                Game.Clock.tick(dt, Game.state.area === 'dungeon' || Game.Clock.atShore());
            }
            this.checkSunsetWarning();
            messageSystem.update();
            systems.Effects.update();
        },

        // Once a day, outdoors, shortly before dark: warn that night is coming.
        checkSunsetWarning() {
            if (!Game.Clock || Game.state.current !== 'playing' || Game.state.area !== 'overworld') return;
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
            renderer.render(Game.state, Game.world, Game.world.playerEid);
        },
        
        // Game actions (called by input handler)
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
        
        handleInventoryToggle() {
            Game.state.invNotice = null;
            if (Game.state.uiMode === 'inventory') {
                Game.state.uiMode = 'game';
            } else {
                Game.state.uiMode = 'inventory';
                Game.state.invSelIndex = 0;
            }
        },

        handleMapToggle() {
            if (Game.state.uiMode === 'map') {
                Game.state.uiMode = 'game';
                Game.state.mapTransition = null;
                return;
            }

            if (Game.state.area !== 'overworld') {
                messageSystem.add('You can only check the map in the overworld.');
                return;
            }

            systems.World.saveCurrentOverworldSection();
            const bounds = this.getVisitedMapBounds();
            Game.state.mapView = this.getMapViewportForCenter(Game.world.overworldSection, bounds);
            Game.state.mapTransition = null;
            Game.state.uiMode = 'map';
        },

        getMapViewportForCenter(center, bounds) {
            const maxVisibleChunks = 6;
            const visitedWidth = bounds.maxX - bounds.minX + 1;
            const visitedHeight = bounds.maxY - bounds.minY + 1;
            let x = Math.floor(center.x - (maxVisibleChunks - 1) / 2);
            let y = Math.floor(center.y - (maxVisibleChunks - 1) / 2);

            if (visitedWidth <= maxVisibleChunks) {
                x = bounds.minX;
            } else {
                x = Math.min(Math.max(x, bounds.minX), bounds.maxX - maxVisibleChunks + 1);
            }

            if (visitedHeight <= maxVisibleChunks) {
                y = bounds.minY;
            } else {
                y = Math.min(Math.max(y, bounds.minY), bounds.maxY - maxVisibleChunks + 1);
            }

            return {x: x, y: y};
        },

        getVisitedMapBounds() {
            const sections = Game.world.overworldSections || {};
            let bounds = null;

            for (const key in sections) {
                const parts = key.split(',').map(Number);
                if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) continue;

                if (!bounds) {
                    bounds = {minX: parts[0], maxX: parts[0], minY: parts[1], maxY: parts[1]};
                } else {
                    bounds.minX = Math.min(bounds.minX, parts[0]);
                    bounds.maxX = Math.max(bounds.maxX, parts[0]);
                    bounds.minY = Math.min(bounds.minY, parts[1]);
                    bounds.maxY = Math.max(bounds.maxY, parts[1]);
                }
            }

            return bounds || {
                minX: Game.world.overworldSection.x,
                maxX: Game.world.overworldSection.x,
                minY: Game.world.overworldSection.y,
                maxY: Game.world.overworldSection.y
            };
        },

        handleMapPan(dx, dy) {
            const bounds = this.getVisitedMapBounds();
            const maxVisibleChunks = 6;
            const view = Game.state.mapView || this.getMapViewportForCenter(Game.world.overworldSection, bounds);
            const maxViewX = Math.max(bounds.minX, bounds.maxX - maxVisibleChunks + 1);
            const maxViewY = Math.max(bounds.minY, bounds.maxY - maxVisibleChunks + 1);
            const nextView = {
                x: Math.min(Math.max(view.x + dx, bounds.minX), maxViewX),
                y: Math.min(Math.max(view.y + dy, bounds.minY), maxViewY)
            };

            if (nextView.x === view.x && nextView.y === view.y) {
                return;
            }

            Game.state.mapTransition = {
                from: {x: view.x, y: view.y},
                to: {x: nextView.x, y: nextView.y},
                startTime: Date.now(),
                duration: 260
            };
            Game.state.mapView = nextView;
        },
        
        handleInventorySelect(direction) {
            const inv = ecs.getComponent(Game.world.playerEid, 'inventory');
            const n = inv ? inv.items.length : 0;
            if (n > 0) {
                Game.state.invNotice = null;
                if (direction === 'up') {
                    Game.state.invSelIndex = (Game.state.invSelIndex - 1 + n) % n;
                } else if (direction === 'down') {
                    Game.state.invSelIndex = (Game.state.invSelIndex + 1) % n;
                }
            }
        },
        
        handleInventoryUse() {
            const messages = Game.world.messages;
            const lastBefore = messages[messages.length - 1];
            Game.state.invNotice = null;
            if (Game.Items.useInventoryItem(Game.state.invSelIndex)) {
                // Back to the game, unless the item opened something else (casting, a notice).
                if (Game.state.uiMode === 'inventory') Game.state.uiMode = 'game';
                systems.TurnProcessor.process();
            } else {
                // It couldn't be used: show why in the inventory, under the
                // item (the message is in the HUD updates as well).
                const newest = Game.world.messages[Game.world.messages.length - 1];
                if (newest && newest !== lastBefore) {
                    Game.state.invNotice = {text: newest.text, index: Game.state.invSelIndex};
                }
            }
        },
        
        // Casting: move the aim within range of the player, cast, or put the pole away.
        handleCastMove(dx, dy) {
            const c = Game.state.cast;
            const p = ecs.getComponent(Game.world.playerEid, 'position');
            if (!c || !p) return;
            const x = c.x + dx, y = c.y + dy;
            if (!inBounds(x, y) || !Game.Fishing.inRange(p.x, p.y, x, y)) return;
            c.x = x;
            c.y = y;
        },

        handleCastConfirm() {
            const c = Game.state.cast;
            if (!c) return;
            // The cast plays out in real time (see update): the wait, the bite, reeling in.
            const result = Game.Fishing.startCast(c.x, c.y);
            if (!result.ok && result.reason === 'land') {
                messageSystem.add('Cast into the water!');
                return;
            }
            if (!result.ok && result.reason === 'thunder') this.handleCastCancel();
        },

        // While a cast is out: strike at a bite, or reel in before one.
        handleFishingStrike() {
            if (Game.Fishing) Game.Fishing.setHook();
        },

        handleFishingReelIn() {
            if (Game.Fishing) Game.Fishing.reelIn();
        },

        handleCatchChoice(keep) {
            if (Game.Fishing) Game.Fishing.decide(keep);
        },

        // Putting the pole away: with fish on the stringer, first decide
        // which to clean (that takes time) and which to let go.
        handleCastCancel() {
            if (Game.Fishing && Game.Fishing.stringerFish().length) {
                Game.state.stringer.row = 0;
                Game.state.uiMode = 'stringer';
                return;
            }
            Game.state.cast = null;
            if (Game.state.uiMode === 'cast') Game.state.uiMode = 'game';
        },

        // Done choosing: cleaning plays out over time (see update), or with
        // nothing to clean, the pole goes away now.
        handleStringerDone() {
            if (Game.Fishing.startCleaning()) {
                Game.state.uiMode = 'cleaning';
                return;
            }
            Game.state.cast = null;
            Game.state.uiMode = 'game';
        },

        // Stop cleaning partway: back to the stringer, to finish or let the rest go.
        handleCleaningStop() {
            Game.Fishing.stopCleaning();
            Game.state.uiMode = 'stringer';
        },

        handleLogToggle() {
            Game.state.uiMode = Game.state.uiMode === 'log' ? 'game' : 'log';
        },

        handleInventoryDrop() {
            if (Game.Items.dropInventoryItem(Game.state.invSelIndex)) {
                Game.state.uiMode = 'game';
                systems.TurnProcessor.process();
            }
        },
        
        handlePause() {
            if (Game.state.current === 'playing') {
                Game.state.current = 'paused';
            } else if (Game.state.current === 'paused') {
                Game.state.current = 'playing';
            }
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
            Game.state.current = 'playing';
            Game.state.uiMode = 'game';
            Game.state.turnCount = 0;
            Game.state.timeMinutes = 8 * 60;
            Game.state.day = 0;
            Game.state.sleep = null;
            Game.state.notice = null;
            Game.state.noticesSeen = {};
            Game.state.invNotice = null;
            Game.state.sunsetWarnedDay = null;
            Game.state.fishingPoleGiven = false;
            Game.state.cast = null;
            Game.state.fishLog = {};
            Game.state.fishingPressure = {};
            Game.state.fishKept = null;
            Game.state.stringer = null;
            Game.state.cleaning = null;
            Game.state.fishing = null;
            Game.state.tackle = Game.Tackle ? Game.Tackle.fresh() : null;
            Game.state.gather = null;
            Game.state.catch = null;
            Game.state.gameOver = false;
            Game.state.floor = 0;
            Game.state.justDescended = false;
            Game.state.area = 'overworld';
            Game.state.mapView = { x: 0, y: 0 };
            Game.state.mapTransition = null;
            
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

// Input Handler with Dependency Injection
Game.InputHandler = function(gameController) {
    this.controller = gameController;

    this.isSpaceKey = function(e) {
        return e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space';
    };
    
    this.setup = function() {
        // A click sets the hook on a bite, as Space does.
        document.addEventListener('mousedown', (e) => {
            if (Game.state.current !== 'playing' || Game.state.uiMode !== 'fishing') return;
            if (e.target && e.target.closest && e.target.closest('button, input, select, a')) return;
            e.preventDefault();
            this.controller.handleFishingStrike();
        });

        document.addEventListener('keydown', (e) => {
            const key = e.key;
            
            // Start screen
            if (Game.state.current === 'start') { 
                if (this.isSpaceKey(e)) { 
                    Game.state.current = 'playing'; 
                    this.controller.initGame(); 
                } 
                e.preventDefault(); 
                return; 
            }

            // Menu state
            if (Game.state.current === 'paused') { 
                if (key === 'Escape') this.controller.handlePause(); 
                if (key === 'r' || key === 'R') this.controller.resetGame();
                e.preventDefault(); 
                return; 
            }
            
            // Game over state
            if (Game.state.current === 'gameOver') { 
                if (key === 'r' || key === 'R') { 
                    this.controller.resetGame(); 
                } 
                e.preventDefault(); 
                return; 
            }
            
            if (Game.state.current !== 'playing' || Game.state.gameOver) return;

            // Asleep on the bedroll: no moving or anything else until dawn.
            if (Game.state.sleep) {
                e.preventDefault();
                return;
            }

            // Inventory mode
            if (Game.state.uiMode === 'inventory') {
                this.handleInventoryInput(key, e);
                return;
            }

            if (Game.state.uiMode === 'map') {
                this.handleMapInput(key, e);
                return;
            }

            if (Game.state.uiMode === 'cast') {
                this.handleCastInput(key, e);
                return;
            }

            if (Game.state.uiMode === 'stringer') {
                this.handleStringerInput(key, e);
                return;
            }

            if (Game.state.uiMode === 'fishing') {
                e.preventDefault();
                if (key === 'Enter' || this.isSpaceKey(e)) this.controller.handleFishingStrike();
                else if (key === 'Escape') this.controller.handleFishingReelIn();
                return;
            }

            if (Game.state.uiMode === 'tackle') {
                this.handleTackleInput(key, e);
                return;
            }

            if (Game.state.uiMode === 'gather') {
                e.preventDefault();
                if (key === 'Escape') { Game.Tackle.finishGather(); Game.state.uiMode = 'tackle'; }   // stop early: keep what's found
                return;
            }

            if (Game.state.uiMode === 'cleaning') {
                e.preventDefault();
                if (key === 'Escape') this.controller.handleCleaningStop();
                return;
            }

            if (Game.state.uiMode === 'catch') {
                this.handleCatchInput(key, e);
                return;
            }

            if (Game.state.uiMode === 'log') {
                if (key === 'l' || key === 'L' || key === 'Escape') this.controller.handleLogToggle();
                e.preventDefault();
                return;
            }

            // A notice popup: Enter or Space turns the page (closing after the last), Esc closes it.
            if (Game.state.uiMode === 'notice') {
                const notice = Game.state.notice;
                if (key === 'Escape' || !notice) {
                    Game.state.notice = null;
                    Game.state.uiMode = Game.state.cast ? 'cast' : 'game';
                } else if (key === 'Enter' || this.isSpaceKey(e)) {
                    // Next page, or close after the last one.
                    if (notice.page < notice.pages.length - 1) {
                        notice.page++;
                    } else {
                        Game.state.notice = null;
                        Game.state.uiMode = Game.state.cast ? 'cast' : 'game';   // back to casting, if fishing
                    }
                }
                e.preventDefault();
                return;
            }

            // Game mode
            this.handleGameInput(key, e);
        });
    };
    
    this.handleInventoryInput = function(key, e) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const n = inv ? inv.items.length : 0;
        
        if (key === 'i' || key === 'I' || key === 'Escape') { 
            this.controller.handleInventoryToggle();
            e.preventDefault(); 
            return; 
        }
        
        if (n > 0) {
            if (key === 'ArrowUp' || key === 'w' || key === 'W') { 
                this.controller.handleInventorySelect('up');
                e.preventDefault(); 
                return; 
            }
            if (key === 'ArrowDown' || key === 's' || key === 'S') { 
                this.controller.handleInventorySelect('down');
                e.preventDefault(); 
                return; 
            }
            if (key === 'Enter' || this.isSpaceKey(e)) { 
                this.controller.handleInventoryUse();
                e.preventDefault(); 
                return; 
            }
            if (key === 'd' || key === 'D') { 
                this.controller.handleInventoryDrop();
                e.preventDefault(); 
                return; 
            }
            if (key >= '1' && key <= '9') {
                const idx = (key.charCodeAt(0) - '1'.charCodeAt(0));
                if (idx < n) {
                    Game.state.invSelIndex = idx;
                    this.controller.handleInventoryUse();
                }
                e.preventDefault(); 
                return;
            }
        } else {
            if (key === 'Enter' || this.isSpaceKey(e)) { 
                this.controller.handleInventoryToggle();
                e.preventDefault(); 
                return; 
            }
        }
        e.preventDefault();
    };

    // A fish just landed: the field guide page (first of its kind), then keep or release.
    this.handleCatchInput = function(key, e) {
        const c = Game.state.catch;
        e.preventDefault();
        if (!c) { Game.state.uiMode = Game.state.cast ? 'cast' : 'game'; return; }
        if (c.page === 'guide') {
            if (key === 'Enter' || key === 'Escape' || this.isSpaceKey(e) || key === 'ArrowRight') c.page = 'choice';
            return;
        }
        if (key === 'k' || key === 'K') {
            this.controller.handleCatchChoice(true);
        } else if (key === 'r' || key === 'R') {
            this.controller.handleCatchChoice(false);
        } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'A', 'd', 'D', 'w', 'W', 's', 'S'].includes(key)) {
            if (!c.mustRelease) c.choice = c.choice === 'keep' ? 'release' : 'keep';
        } else if (key === 'Enter' || this.isSpaceKey(e)) {
            this.controller.handleCatchChoice(c.choice === 'keep');
        }
    };

    // The tackle box: pick a rig, or gather bait.
    this.handleTackleInput = function(key, e) {
        e.preventDefault();
        const back = () => { Game.state.uiMode = Game.state.cast ? 'cast' : 'game'; };
        if (key === 'ArrowUp' || key === 'w' || key === 'W') Game.Tackle.moveRow(-1);
        else if (key === 'ArrowDown' || key === 's' || key === 'S') Game.Tackle.moveRow(1);
        else if (key === 'Enter' || this.isSpaceKey(e)) {
            const done = Game.Tackle.choose();
            if (done === 'gather') Game.state.uiMode = 'gather';
            else if (done === 'rig') back();
        } else if (key === 'Escape' || key === 't' || key === 'T') back();
    };

    // Done fishing: clean or let go each fish on the stringer.
    this.handleStringerInput = function(key, e) {
        const s = Game.state.stringer;
        e.preventDefault();
        if (!s || !s.fish.length) { this.controller.handleStringerDone(); return; }
        const F = Game.Fishing;
        if (key === 'ArrowUp' || key === 'w' || key === 'W') {
            s.row = (s.row + s.fish.length - 1) % s.fish.length;
        } else if (key === 'ArrowDown' || key === 's' || key === 'S') {
            s.row = (s.row + 1) % s.fish.length;
        } else if (['ArrowLeft', 'ArrowRight', 'a', 'A', 'd', 'D'].includes(key) || this.isSpaceKey(e)) {
            F.markStringer(s.row);
        } else if (key === 'c' || key === 'C') {
            s.fish.forEach((f, i) => F.markStringer(i, 'clean'));
        } else if (key === 'r' || key === 'R') {
            s.fish.forEach((f, i) => F.markStringer(i, 'release'));
        } else if (key === 'Enter') {
            this.controller.handleStringerDone();
        } else if (key === 'Escape') {
            Game.state.uiMode = Game.state.cast ? 'cast' : 'game';   // keep fishing
        }
    };

    this.handleCastInput = function(key, e) {
        const moves = {ArrowUp: [0, -1], w: [0, -1], W: [0, -1], ArrowDown: [0, 1], s: [0, 1], S: [0, 1],
            ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0], ArrowRight: [1, 0], d: [1, 0], D: [1, 0]};
        if (moves[key]) {
            this.controller.handleCastMove(moves[key][0], moves[key][1]);
        } else if (key === 'Enter' || this.isSpaceKey(e)) {
            this.controller.handleCastConfirm();
        } else if (key === 'Escape') {
            this.controller.handleCastCancel();
        } else if ((key === 't' || key === 'T') && Game.Tackle && Game.Tackle.owned()) {
            Game.state.uiMode = 'tackle';
        }
        e.preventDefault();
    };

    this.handleMapInput = function(key, e) {
        switch (key) {
            case 'ArrowUp': case 'w': case 'W':
                this.controller.handleMapPan(0, -1);
                e.preventDefault();
                return;
            case 'ArrowDown': case 's': case 'S':
                this.controller.handleMapPan(0, 1);
                e.preventDefault();
                return;
            case 'ArrowLeft': case 'a': case 'A':
                this.controller.handleMapPan(-1, 0);
                e.preventDefault();
                return;
            case 'ArrowRight': case 'd': case 'D':
                this.controller.handleMapPan(1, 0);
                e.preventDefault();
                return;
        }

        if (key === 'm' || key === 'M' || key === 'Escape') {
            this.controller.handleMapToggle();
        }
        e.preventDefault();
    };
    
    this.handleGameInput = function(key, e) {
        let dx = 0, dy = 0;

        if (this.isSpaceKey(e)) {
            this.controller.handleWait();
            e.preventDefault();
            return;
        }
        
        switch (key) {
            case 'w': case 'W': case 'ArrowUp': dy = -1; break;
            case 's': case 'S': case 'ArrowDown': dy = 1; break;
            case 'a': case 'A': case 'ArrowLeft': dx = -1; break;
            case 'd': case 'D': case 'ArrowRight': dx = 1; break;
            case 'i': case 'I': 
                this.controller.handleInventoryToggle(); 
                e.preventDefault(); 
                return;
            case 'm': case 'M':
                this.controller.handleMapToggle();
                e.preventDefault();
                return;
            case 'l': case 'L':
                this.controller.handleLogToggle();
                e.preventDefault();
                return;
            case 'r': case 'R': 
                this.controller.resetGame(); 
                e.preventDefault(); 
                return;
            case 'Escape': 
                this.controller.handlePause(); 
                e.preventDefault(); 
                return;
        }
        
        if (dx !== 0 || dy !== 0) {
            this.controller.handleMove(dx, dy);
            e.preventDefault();
        }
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
