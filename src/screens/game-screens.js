/** =========================
 *  The game's screens: start, the game itself, and the menus over it
 *  (map, notices, sleep, game over; the menu is screens/menu-screen.js). See Game.Screens.
 *  ========================= */

(function() {
    'use strict';
    const {add: addMessage} = Game.MessageSystem;

    const Keys = Game.Keys;
    const Screens = Game.Screens;
    let ctx = null;
    let canvas = null;

    function bind(context) {
        ctx = context;
        canvas = context.canvas;
    }

    // --- Start ---

    // The start screen's picture: Hadley Finn fishing by the ruins at night,
    // a 26 s loop (built by scripts/build-splash.js), played muted in a
    // <video> that isn't on the page and drawn onto the canvas each frame.
    // While the video isn't playing (still loading, autoplay refused, or a
    // browser that can't play it, like VS Code's Simple Browser) a still of
    // it is drawn instead. Made when the start screen is first drawn; asked
    // to play once each time the start screen shows, and again on a key or
    // click (which lets a refused autoplay start); paused once a game starts.
    const SPLASH_URL = 'assets/splash/hadleyFinnNight.webm';
    const SPLASH_STILL_URL = 'assets/splash/hadleyFinnNight.png';
    const SPLASH_BITE_TIME = 12.35; // seconds into the video, when the rod first jerks up
    let splash = null, splashStill = null, splashAsked = false;
    function playSplash() {
        if (splash && splash.paused) splash.play().catch(() => {});   // refused: the still stays
        splashAsked = true;
    }
    /** What to draw behind the title: the video while it plays, else the still once loaded, else null. */
    function splashPicture() {
        if (!splashStill) {
            splashStill = document.createElement('img');
            splashStill.src = SPLASH_STILL_URL;
            const video = document.createElement('video');
            if (typeof video.play === 'function') {
                splash = video;
                splash.muted = true;        // (muted, it may start without a click or key)
                splash.loop = true;
                splash.playsInline = true;
                splash.preload = 'auto';
                splash.src = SPLASH_URL;
            }
        }
        if (!splashAsked) playSplash();
        if (splash && !splash.paused && splash.readyState >= 2 && splash.videoWidth) {
            return {image: splash, w: splash.videoWidth, h: splash.videoHeight};
        }
        if (splashStill.complete && splashStill.naturalWidth) {
            return {image: splashStill, w: splashStill.naturalWidth, h: splashStill.naturalHeight};
        }
        return null;
    }

    // With a saved game (see Game.Save) the start screen offers Continue
    // (first) or New game, picked with up and down; a new game asks to be
    // chosen twice, as it replaces the save.
    Screens.define('start', {
        opaque: true,
        create() {
            this.saved = null;      // the saved game's meta record, once looked for
            this.choice = 0;        // 0 Continue, 1 New game
            this.confirmNew = false;
            this.loading = false;
            this.lastSplashTime = null;
            Game.Save.peek().then(saved => { this.saved = saved; });
        },
        stopSplash() {
            if (splash) splash.pause();
            splashAsked = false;        // ask again when the start screen next shows
        },
        input(key, e) {
            e.preventDefault();
            if (this.loading) return;
            const step = Keys.direction(key);
            if (this.saved && step && step[1] && !e.repeat) {
                this.choice = step[1] < 0 ? 0 : 1;
                this.confirmNew = false;
                return;
            }
            if (Keys.isConfirm(key, e) && !e.repeat) {
                if (!this.saved || (this.choice === 1 && this.confirmNew)) {
                    this.begin(() => { Game.Controller.initGame(); return true; });
                } else if (this.choice === 1) {
                    this.confirmNew = true;
                } else {
                    this.begin(() => Game.Controller.continueGame());
                }
                return;
            }
            playSplash();
            if (Keys.is(key, 'o')) Screens.open('settings');
        },
        click() {
            playSplash();
        },
        /**
         * Start the run behind "Loading...": once that's on screen, `job`
         * builds the world (it resolves to whether there is a run), then the
         * loading screen draws the game once unseen before showing it.
         */
        begin(job) {
            this.loading = true;
            const failed = error => {
                if (error) console.error('Starting the game failed:', error);
                this.loading = false;
                this.saved = null;
                this.failed = true;
            };
            const done = started => started ? Screens.open('loading', {start: this}) : failed();
            afterFrames(2, () => {
                let started;
                try { started = job(); } catch (error) { failed(error); return; }
                // A new run is built there and then; a saved one loads first
                if (started && started.then) started.then(done, failed);
                else done(started);
            });
        },
        render(context) {
            bind(context);
            renderStartScreen(this);
        }
    });

    // Call fn after `n` more frames have been drawn.
    function afterFrames(n, fn) {
        requestAnimationFrame(() => n > 1 ? afterFrames(n - 1, fn) : fn());
    }

    // The start screen's "Loading..." over a run just begun. A new world's
    // first frame fills the drawing caches (the ground, shadows, sprites:
    // about 300 ms on a phone), and the screens beside the player are
    // prepared in idle time over the first seconds. So this draws the game
    // underneath, unseen, and prepares those screens (up to PREPARE_MS) in
    // its first frame. The GPU then still has a first time to go through
    // (new canvas buffers, the first frames' drawing: a frame of 50-150 ms
    // on a phone), so it goes on drawing the game unseen until frames come
    // at their usual pace again (SETTLED_MS twice running), or MAX_WAIT_MS.
    const PREPARE_MS = 400, SETTLED_MS = 25, MAX_WAIT_MS = 1500;
    Screens.define('loading', {
        opaque: true,
        create({start}) {
            this.start = start;
            this.drawn = 0;
            this.lastDrawn = null;
            this.settled = 0;       // frames in a row that came on time
            this.since = Date.now();
        },
        control() { return true; },
        update() {
            if (this.drawn < 3 || (this.settled < 2 && Date.now() - this.since < MAX_WAIT_MS)) return;
            this.start.stopSplash();
            Screens.close(this);
        },
        render(context) {
            const now = performance.now();
            if (this.lastDrawn !== null) this.settled = now - this.lastDrawn < SETTLED_MS ? this.settled + 1 : 0;
            this.lastDrawn = now;
            const game = Screens.base();
            if (game && game.name === 'game') game.render(context, false);
            if (this.drawn++ === 0) {
                const until = Date.now() + PREPARE_MS;
                while (Date.now() < until && Game.Areas.prepareNextScreen()) { /* a piece at a time */ }
            }
            bind(context);
            renderStartScreen(this.start);
        }
    });

    // The page opens on the start screen.
    if (!Screens.top()) Screens.reset('start');

    // --- The game: the world, the HUD, moving about ---

    // The player moves (steps, bumps and attacks) at most once per glide
    // from tile to tile (Game.Walk.STEP_MS). Holding a direction key walks
    // like a controller: a step at once, then one each glide while it's held
    // (Game.Keys.heldDirection; the system's key repeats are ignored). A
    // press that comes mid-glide, [dx, dy], is kept and made as soon as the
    // time is up, so a quick tap isn't lost.
    let pendingStep = null;
    // Lean into the same tree for a moment before entering it.
    const FOREST_HOLD_MS = 450;
    let heldTree = null;
    let forestEnteredAt = -Infinity;
    Game.Events.on('world.slid', event => {
        heldTree = null;
        forestEnteredAt = event.forestEntry ? Date.now() : -Infinity;
    });
    let lastMoveAt = -Infinity;
    const moveReady = () => Date.now() - lastMoveAt >= Game.Walk.stepMs(Game.world.playerEid) && !Game.Slide.active() && !Game.Stairs.active();
    function makeMove(step, held = false) {
        if (Game.Areas.outdoors()) {
            const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const x = pos.x + step[0], y = pos.y + step[1];
            const grid = Game.world.grid;
            if (held && Date.now() - forestEnteredAt < FOREST_HOLD_MS) return;
            if (grid[y]?.[x]?.kind === 'tree') {
                if (!held || !heldTree || heldTree.grid !== grid || heldTree.x !== x || heldTree.y !== y) {
                    heldTree = {grid, x, y, since: Date.now()};
                }
                if (Date.now() - heldTree.since < FOREST_HOLD_MS) return;
            }
        }
        heldTree = null;
        Game.Controller.handleMove(step[0], step[1]);
        // A move off the edge slides the screen over: that holds the next one.
        lastMoveAt = Game.Slide.active() ? -Infinity : Date.now();
    }

    Screens.define('game', {
        opaque: true,

        // The clock runs only while the game itself is on top (not in a
        // menu, paused or held by the dev panel). Forests tick at every hour.
        update(dt) {
            if (!Game.Clock.realtimeHeld) {
                const where = Game.Areas.where();
                const minute = Game.Clock.minutes();
                Game.Clock.tick(dt, !Game.Areas.outdoors() || where === 'shore');
                if (Game.Clock.minutes() !== minute) Game.Monsters.updateWildlife();
            }
            // Standing about tires you too, and you can drop where you stand;
            // and you get hungry, and fires burn down.
            if (Game.world.playerEid) {
                Game.BodyHeat.afterTime('rest');
                Game.Tiredness.afterTime('rest', Game.world.playerEid);
                Game.Hunger.afterTime('rest');
                Game.Campfire.update();
            }
            if (moveReady()) {
                const step = pendingStep || Keys.heldDirection();
                const held = !pendingStep;
                pendingStep = null;
                if (step) makeMove(step, held);
                else heldTree = null;
            }
        },

        // The controls line along the bottom (see Game.Screens.controls):
        // fishing only where the pole would work (beside water, or at the
        // shore within reach of it); the catch log only at the shore (from
        // the menu on the handheld).
        controls(handheld) {
            const keys = handheld ? ['STICK MOVE', 'SELECT MAP'] : ['WASD MOVE', 'M MAP'];
            if (Game.Cottage.besideTrainer() || Game.Luna.nearby() !== undefined) keys.push(handheld ? 'A TALK' : 'F TALK');
            else if (Game.Fishing.canFish()) keys.push(handheld ? 'A FISH' : 'F FISH');
            if (!handheld && Game.Areas.outdoors()) keys.push(Game.Tackle.owned() ? 'T TACKLE' : 'T RIGS / BAIT');
            if (Game.Areas.where() === 'shore' && !handheld) keys.push('L LOG');
            keys.push(handheld ? 'START MENU' : 'ESC MENU');
            return keys;
        },

        input(key, e) {
            const controller = Game.Controller;
            // On the stairs (fading out and in), nothing until the new place is in.
            if (Game.Stairs.active()) {
                pendingStep = null;
                if (Keys.direction(key) || Keys.isSpace(e)) e.preventDefault();
                return;
            }
            if (Keys.isSpace(e)) {
                controller.handleWait();
                e.preventDefault();
                return;
            }
            const step = Keys.direction(key);
            if (step) {
                e.preventDefault();
                if (e.repeat) return;   // held keys walk on by themselves (update)
                // Moves wait for the step under way (kept, see pendingStep); none
                // while the screen slides over.
                if (Game.Slide.active()) pendingStep = null;
                else if (moveReady()) makeMove(step);
                else pendingStep = step;
                return;
            }
            pendingStep = null;
            // The menu (screens/menu-screen.js) is the pack too; the catch log only while fishing.
            if (Keys.is(key, 'i') || key === 'Escape') Screens.open('menu');
            else if (Keys.is(key, 'm')) Screens.open('map');
            else if (Keys.is(key, 't') && Game.Areas.outdoors()) Screens.open('tackle');
            else if ((key === 'Enter' || Keys.is(key,'f')) && hearthTinderbox(Game.world.playerEid) >= 0) {
                if (!e.repeat) interactAtHearth(Game.world.playerEid);
            }
            else if (Keys.is(key,'f') && Game.Cottage.besideTrainer()) {
                if (!e.repeat) Game.Events.emit('npc.talked', {npc: 'mara'});
            }
            else if ((key === 'Enter' || Keys.is(key,'f')) && Game.Luna.nearby() !== undefined) {
                if (!e.repeat) Game.Events.emit('npc.talked', {eid: Game.Luna.nearby(), npc: 'luna'});
            }
            else if ((key === 'Enter' || Keys.is(key,'f')) && Game.Cottage.besideBed(Game.world.playerEid)) {
                if (!e.repeat) Game.Camp.useBed(Game.world.playerEid);
            }
            else if ((key === 'Enter' || Keys.is(key,'f')) && Game.Cottage.besideSeat(Game.world.playerEid)) {
                if (!e.repeat) Screens.open('wait');
            }
            else if (key === 'Enter' && Game.Cottage.besideTrainer()) {
                if (!e.repeat) Game.Events.emit('npc.talked', {npc: 'mara'});
            }
            else if (Keys.is(key, 'f')) { if (Game.Fishing.usePole()) Game.Turn.process(); }
            else if (Keys.is(key, 'l') && Game.Areas.where() === 'shore') Screens.open('log');
            else if (Keys.is(key, 'r')) controller.resetGame();
            else return;
            e.preventDefault();
        },

        render(context, top) {
            const playerEid = Game.world.playerEid;
            if (!playerEid) return;
            bind(context);
            Game.Renderer.renderWorld(Game.world, playerEid);
            const P = Game.Perf;
            let t = P.begin();
            if (!P.skip.hud) {
                if (top) renderCampHint(playerEid);
                // (on the handheld, zoomed in); none inside a house
                if (Game.Areas.where() !== 'cottage') Game.Renderer.renderMinimap();
                Game.HUD.render(ctx, Game.state, playerEid);
                Game.HUD.renderMessages(ctx, Game.world.messages);
            }
            t = P.lap('render.hud', t);
            if (Game.VisualEffects) Game.VisualEffects.render(ctx);
            P.end('render.vfx', t);
            const shade = Game.Stairs.shade();
            if (shade > 0) {
                ctx.save();
                ctx.fillStyle = `rgba(0,0,0,${shade})`;
                ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
                ctx.restore();
            }
        }
    });

    // --- Overworld map ---

    const MAP_CHUNKS = 6;   // most screens across and down at once

    function visitedMapBounds() {
        let bounds = null;
        for (const {section: s} of Game.Areas.overworldScreens()) {
            if (!bounds) {
                bounds = {minX: s.x, maxX: s.x, minY: s.y, maxY: s.y};
            } else {
                bounds.minX = Math.min(bounds.minX, s.x);
                bounds.maxX = Math.max(bounds.maxX, s.x);
                bounds.minY = Math.min(bounds.minY, s.y);
                bounds.maxY = Math.max(bounds.maxY, s.y);
            }
        }
        const here = Game.world.overworldSection;
        return bounds || {minX: here.x, maxX: here.x, minY: here.y, maxY: here.y};
    }

    function mapViewFor(center, bounds) {
        const fit = (c, min, max) => max - min + 1 <= MAP_CHUNKS ? min
            : Math.min(Math.max(Math.floor(c - (MAP_CHUNKS - 1) / 2), min), max - MAP_CHUNKS + 1);
        return {x: fit(center.x, bounds.minX, bounds.maxX), y: fit(center.y, bounds.minY, bounds.maxY)};
    }

    Screens.define('map', {
        // view: top-left screen shown; transition: a pan sliding the view, {from, to, startTime, duration}
        create() {
            if (!Game.Areas.outdoors()) {
                addMessage('You can only check the map in the overworld.');
                return false;
            }
            this.view = mapViewFor(Game.world.overworldSection, visitedMapBounds());
            this.transition = null;
        },

        input(key, e) {
            e.preventDefault();
            const step = Keys.direction(key);
            if (step) this.pan(step[0], step[1]);
            else if (Keys.is(key, 'm') || key === 'Escape') Screens.close(this);
        },

        /** Scroll the map by (dx, dy) screens, within what's been visited. */
        pan(dx, dy) {
            const bounds = visitedMapBounds();
            const maxX = Math.max(bounds.minX, bounds.maxX - MAP_CHUNKS + 1);
            const maxY = Math.max(bounds.minY, bounds.maxY - MAP_CHUNKS + 1);
            const next = {
                x: Math.min(Math.max(this.view.x + dx, bounds.minX), maxX),
                y: Math.min(Math.max(this.view.y + dy, bounds.minY), maxY)
            };
            if (next.x === this.view.x && next.y === this.view.y) return;
            this.transition = {from: {x: this.view.x, y: this.view.y}, to: next, startTime: Date.now(), duration: 260};
            this.view = next;
        },

        render(context) {
            bind(context);
            renderOverworldMapOverlay(this, Game.world);
        }
    });

    // --- A notice: a popup explaining something new (e.g. an item when first found) ---

    // An item that explains itself, found for the first time (see Game.Items).
    Game.Events.on('item.notice', e => Screens.open('notice', {pages: e.pages, sprite: e.sprite}));

    Screens.define('notice', {
        showsBelow: true,
        // pages: [{title, lines}], page: the one shown, sprite: picture by the title
        create(args) {
            this.pages = JSON.parse(JSON.stringify(args.pages || []));
            this.page = 0;
            this.sprite = args.sprite || null;
            if (!this.pages.length) return false;
        },

        // Enter or Space turns the page (closing after the last), Esc closes it.
        input(key, e) {
            e.preventDefault();
            if (key === 'Escape') Screens.close(this);
            else if (Keys.isConfirm(key, e) && !e.repeat) {
                if (this.page < this.pages.length - 1) this.page++;
                else Screens.close(this);
            }
        },

        render(context) {
            bind(context);
            renderNoticeOverlay(this);
        }
    });

    function hearthTinderbox(eid) {
        if (!Game.Cottage.besideHearth(eid) || Game.Cottage.climate().lit) return -1;
        return Game.ECS.getComponent(eid, 'inventory').items.findIndex(item => item.effect === 'fire');
    }

    function interactAtHearth(eid) {
        const actions = [];
        if (Game.Cottage.besideSeat(eid)) actions.push(['Rest for 15 minutes', () => Screens.open('wait')]);
        if (Game.Cottage.besideBed(eid)) actions.push(['Sleep in bed', () => Game.Camp.useBed(eid)]);
        if (Game.Cottage.besideTrainer()) actions.push(['Talk to Mara', () => Game.Events.emit('npc.talked', {npc:'mara'})]);
        const light = () => {
            if (Game.Items.useInventoryItem(hearthTinderbox(eid))) Game.Turn.process();
        };
        if (!actions.length) { light(); return; }
        actions.push(['Light the fire', light]);
        Screens.open('hearthActions', {actions});
    }

    Screens.define('hearthActions', {
        showsBelow: true,
        create({actions}) { this.actions = actions; this.row = 0; },
        input(key, e) {
            e.preventDefault();
            if (e.repeat) return;
            if (key === 'Escape') { Screens.close(this); return; }
            const step = Keys.direction(key);
            if (step) this.row = Game.Util.clamp(this.row + step[1], 0, this.actions.length - 1);
            else if (Keys.isConfirm(key, e)) {
                Screens.close(this);
                this.actions[this.row][1]();
            }
        },
        render(ctx) {
            const w = 360, h = 84 + this.actions.length * 34;
            const x = (ctx.canvas.width - w) / 2, y = (ctx.canvas.height - h) / 2;
            ctx.save();
            Game.Draw.dim(ctx, 0.55);
            Game.Draw.panel(ctx, x, y, w, h, 'rgba(30,24,16,0.97)', '#c96');
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = Game.font(22);
            this.actions.forEach(([label], i) => {
                ctx.fillStyle = i === this.row ? 'lime' : '#eee';
                ctx.fillText((i === this.row ? '> ' : '  ') + label, x + 24, y + 36 + i * 34);
            });
            ctx.font = Game.font(16);
            ctx.fillStyle = '#ddd';
            ctx.fillText(Game.controlHint('Up/Down: choose   Enter: use   Esc: back', 'Stick: choose   A: use   B: back'), x + 16, y + h - 24);
            ctx.restore();
        }
    });

    // --- Sitting a while by a chair, the table or the couch (Game.Cottage.besideSeat) ---

    // Awake the whole time: the clock runs WAIT_MINUTES ahead over a moment
    // of real time, and hunger, tiredness and body heat count it as rest,
    // just as standing about would.
    const WAIT_MINUTES = 15;
    const WAIT_MS = 1500;

    Screens.define('wait', {
        showsBelow: true,

        create() {
            this.from = Game.Clock.totalMinutes();
            this.startMs = Date.now();
            addMessage('You sit down for a rest.');
        },

        update(dt, now) {
            const t = Math.min(1, Math.max(0, (now - this.startMs) / WAIT_MS));
            const target = this.from + Math.round(WAIT_MINUTES * t * t * (3 - 2 * t));
            const ahead = target - Game.Clock.totalMinutes();
            if (ahead > 0) Game.Clock.advance(ahead);
            const playerEid = Game.world.playerEid;
            Game.BodyHeat.afterTime('rest');
            const collapsed = Game.Tiredness.afterTime('rest', playerEid);
            Game.Hunger.afterTime('rest');
            Game.Campfire.update();
            // Too tired to stay up: asleep in the chair (the sleep screen takes over).
            if (collapsed || Game.Clock.isSleeping()) {
                Screens.close(this);
                return;
            }
            if (t >= 1) {
                addMessage('A quarter of an hour passes.');
                Screens.close(this);
            }
        },

        // Nothing else until it's over.
        input(key, e) {
            e.preventDefault();
        },

        render(context) {
            bind(context);
            const t = Math.min(1, Math.max(0, (Date.now() - this.startMs) / WAIT_MS));
            renderRestBand(t, 'Resting', Game.Clock.text());
        }
    });

    // --- Asleep on the bedroll (Game.state.sleep; see Game.Clock.startSleep) ---

    // Bedded down (see Game.Camp.useBedroll).
    // (Collapsing mid-battle, the battle screen shows the sleep: see Game.Battle.asleep.)
    Game.Events.on('player.sleepStarted', () => { if (!Game.Battle.current()) Screens.open('sleep'); });

    Screens.define('sleep', {
        showsBelow: true,

        update(dt, now) {
            if (!Game.Clock.isSleeping()) {
                Screens.close(this);
                return;
            }
            const sleep = Game.state.sleep;
            const playerEid = Game.world.playerEid;
            const woke = Game.Clock.updateSleep(now);
            Game.Camp.healWhileSleeping(sleep, playerEid);
            Game.Tiredness.restWhileSleeping(sleep);
            Game.BodyHeat.whileSleeping(sleep);
            Game.Hunger.whileSleeping(sleep);
            // Collapsed in the open: a monster may find you (its battle opens over this).
            if (Game.Camp.stirWhileCollapsed(sleep, playerEid)) {
                Screens.close(this);
                return;
            }
            if (woke) {
                Game.Camp.wakeUp(woke, playerEid, sleep);
                Screens.close(this);
            } else if (sleep.kind === 'night') {
                Game.WeatherSim.prepareAfterSleep(sleep);
            }
        },

        // No moving or anything else until it's over.
        input(key, e) {
            e.preventDefault();
        },

        render(context) {
            if (!Game.state.sleep) return;
            bind(context);
            renderSleepOverlay(Game.state.sleep);
        }
    });

    // --- Picking the square beside the player to build a fire on (see Game.Campfire.useTinderbox) ---

    Game.Events.on('campfire.placeStarted', e => Screens.open('firePlace', {spot: e.spot}));

    Screens.define('firePlace', {
        create(args) {
            if (!args.spot) return false;
            this.spot = {x: args.spot.x, y: args.spot.y};
        },

        input(key, e) {
            e.preventDefault();
            const step = Keys.direction(key);
            if (step) this.move(step[0], step[1]);
            else if (Keys.isConfirm(key, e)) this.confirm();
            else if (key === 'Escape') Screens.close(this);
        },

        // For the controls line along the bottom (see Game.HUD).
        controls(handheld) {
            return handheld ? ['STICK PICK', 'A BUILD', 'B CANCEL'] : ['ARROWS PICK', 'ENTER BUILD', 'ESC CANCEL'];
        },

        /** Move to the next square around the player that way (over the player, to the far side). */
        move(dx, dy) {
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!p) return;
            let x = this.spot.x + dx, y = this.spot.y + dy;
            if (x === p.x && y === p.y) { x += dx; y += dy; }
            if (Math.abs(x - p.x) > 1 || Math.abs(y - p.y) > 1 || !Game.Util.inBounds(x, y)) return;
            this.spot = {x, y};
        },

        /** Build here (it plays out on the 'campfireWork' screen), or say why not and stay. */
        confirm() {
            Screens.close(this);
            if (!Game.Campfire.buildAt(Game.world.playerEid, this.spot.x, this.spot.y)) Screens.open('firePlace', {spot: this.spot});
        },

        render(context) {
            bind(context);
            renderFirePlaceOverlay(this.spot, Game.world.playerEid);
        }
    });

    // The squares around the player: the open ones shaded, the picked one
    // outlined (yellow if a fire can go there, red if not), and the keys.
    function renderFirePlaceOverlay(spot, playerEid) {
        const p = Game.ECS.getComponent(playerEid, 'position');
        if (!p) return;
        const T = Game.config.TILE_SIZE;
        const origin = Game.Draw.gridOrigin(Game.world.grid);
        Game.Camera.begin(ctx);   // the squares are in the world; the panel isn't
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if ((!dx && !dy) || Game.Campfire.whyNotHere(p.x + dx, p.y + dy)) continue;
                ctx.fillStyle = 'rgba(255,190,90,0.18)';
                ctx.fillRect(origin.x + (p.x + dx) * T, origin.y + (p.y + dy) * T, T, T);
            }
        }
        const why = Game.Campfire.whyNotHere(spot.x, spot.y);
        ctx.strokeStyle = why ? '#f66' : '#ffe066';
        ctx.lineWidth = 2;
        ctx.strokeRect(origin.x + spot.x * T + 1, origin.y + spot.y * T + 1, T - 2, T - 2);
        Game.Camera.end(ctx);
        ctx.save();
        const lines = [why || 'Build the fire here?'];   // (the keys: on the controls line)
        ctx.font = Game.font(18);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 20;
        const boxH = 10 + lines.length * 20;
        const bx = 10, by = Game.config.SCREEN_PIXEL_HEIGHT - boxH - 10;
        ctx.fillStyle = 'rgba(30,20,10,0.88)';
        ctx.fillRect(bx, by, w, boxH);
        ctx.strokeStyle = '#fb7';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, w, boxH);
        lines.forEach((line, i) => {
            ctx.fillStyle = i === 0 ? (why ? '#fbb' : '#fed') : '#ba9';
            ctx.fillText(line, bx + 10, by + 15 + i * 20);
        });
        ctx.restore();
    }

    // --- Building a fire, feeding it, cooking (a job from Game.Campfire): the clock runs with it ---

    Game.Events.on('campfire.workStarted', e => Screens.open('campfireWork', {work: e.work}));

    Screens.define('campfireWork', {
        create(args) {
            if (!args.work) return false;
            this.work = args.work;
        },

        update(dt) {
            if (Game.Campfire.updateWork(this.work, dt)) Screens.close(this);
        },

        input(key, e) {
            e.preventDefault();
            if (key === 'Escape') {
                Game.Campfire.stopWork(this.work);
                Screens.close(this);
            }
        },

        // The controls line along the bottom (see Game.HUD): only stopping.
        controls(handheld) {
            return [handheld ? 'B STOP' : 'ESC STOP'];
        },

        render(context) {
            bind(context);
            const d = Game.Campfire.describe(this.work);
            // Out of the way of the fire: in the half of the play area the player isn't in.
            const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const T = Game.config.TILE_SIZE, H = Game.config.SCREEN_PIXEL_HEIGHT;
            const playerY = pos ? Game.Camera.toScreen(0, Game.Draw.gridOrigin(Game.world.grid).y + (pos.y + 0.5) * T).y : H / 2;
            Game.Draw.progressBand(ctx, {
                y: playerY > H / 2 ? H * 0.25 : H * 0.75,
                title: d.title, share: d.share, detail: d.done + ' of ' + d.minutes + ' min',
                color: this.work.kind === 'cook' ? 'rgba(230,140,60,0.9)' : 'rgba(240,110,40,0.9)'
            });
        }
    });

    // --- Game over ---

    // (Beaten in a battle, the battle screen shows it first, then opens game over.)
    Game.Events.on('player.death', () => { if (!Screens.has('battle')) Screens.open('gameOver'); });

    Screens.define('gameOver', {
        showsBelow: true,
        input(key, e) {
            e.preventDefault();
            if (Keys.is(key, 'r')) Game.Controller.resetGame();
        },
        render(context) {
            bind(context);
            renderGameOverOverlay(Game.state);
        }
    });

    // --- Drawing ---

    function renderStartScreen(screen) {
        const W = canvas.width, H = canvas.height;
        ctx.save();
        // The picture, filling the screen (its top and bottom cropped to fit), over black until it's ready.
        ctx.fillStyle = '#05070d';
        ctx.fillRect(0, 0, W, H);
        const picture = splashPicture();
        const time = picture && picture.image === splash && !splash.seeking && !document.hidden && Screens.is('start')
            ? splash.currentTime : null;
        if (time !== null && screen.lastSplashTime !== null && screen.lastSplashTime < SPLASH_BITE_TIME &&
            time >= SPLASH_BITE_TIME && time - screen.lastSplashTime < 0.5) {
            Game.Soundscape.splash('hook');
        }
        screen.lastSplashTime = time;
        if (picture) {
            const scale = Math.max(W / picture.w, H / picture.h);
            const w = picture.w * scale, h = picture.h * scale;
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(picture.image, (W - w) / 2, (H - h) / 2, w, h);
        }
        // Shade the bottom so the prompts read over the water.
        const shade = ctx.createLinearGradient(0, H * 0.62, 0, H);
        shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
        shade.addColorStop(1, 'rgba(0, 0, 0, 0.75)');
        ctx.fillStyle = shade;
        ctx.fillRect(0, H * 0.62, W, H * 0.38);

        ctx.textAlign = 'center';
        ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
        // The title up in the night sky, left of the moon.
        ctx.font = Game.font(48);
        ctx.fillStyle = 'white';
        ctx.fillText('DUNGEON DURGON', W * 0.42, H * 0.17);

        const handheld = Game.handheld();
        if (screen.saved || screen.loading) {
            renderStartChoices(screen, W, H);
        } else {
            ctx.font = Game.font(24);
            ctx.fillStyle = 'lime';
            ctx.fillText(handheld ? 'Press Start   (Select: Settings)' : 'Press Enter to start', W / 2, H - 62);
            if (screen.failed) {
                ctx.font = Game.font(18);
                ctx.fillStyle = '#f99';
                ctx.fillText('The saved game could not be loaded.', W / 2, H - 96);
            }
        }
        ctx.font = Game.font(18);
        ctx.fillStyle = '#ccc';
        ctx.fillText(handheld ? 'Stick: Move | Start: Menu | Select: Map | B: Wait'
            : 'WASD: Move | Esc: Menu | M: Map | O: Settings', W / 2, H - 28);
        ctx.restore();
    }

    // Continue (with where the saved game was left) and New game, the
    // chosen one marked, above the controls line.
    function renderStartChoices(screen, W, H) {
        const saved = screen.saved;
        const lines = screen.loading ? [['Loading...', 'lime']] : [
            [(screen.choice === 0 ? '> ' : '  ') + 'Continue', screen.choice === 0 ? 'lime' : '#ccc'],
            [(screen.choice === 1 ? '> ' : '  ') + (screen.confirmNew ? 'New game: your save will be lost. Again?' : 'New game'),
                screen.choice === 1 ? (screen.confirmNew ? '#fc6' : 'lime') : '#ccc']
        ];
        ctx.font = Game.font(24);
        let y = H - 62 - (lines.length - 1) * 32;
        for (const [text, color] of lines) {
            ctx.fillStyle = color;
            ctx.fillText(text, W / 2, y);
            y += 32;
        }
        if (saved && !screen.loading) {
            ctx.font = Game.font(18);
            ctx.fillStyle = '#ddd';
            ctx.fillText(`Day ${saved.day + 1}, ${saved.time} | Level ${saved.level} | ${saved.where}`, W / 2, H - 62 - lines.length * 32 - 4);
        }
    }

    // While carrying the bedroll outdoors, a small badge says when the
    // player is standing somewhere it would work.
    function renderCampHint(playerEid) {
        const trainer = Game.Cottage.besideTrainer();
        const bed = Game.Cottage.besideBed(playerEid);
        const hearth = Game.Cottage.besideHearth(playerEid);
        const seat = !bed && Game.Cottage.besideSeat(playerEid);
        const canLight = hearth && hearthTinderbox(playerEid) >= 0;
        const text = canLight && (seat || bed || trainer) ? Game.controlHint('Enter: choose an action','A: choose an action')
            : canLight ? Game.controlHint('Enter: light the fire','A: light the fire')
            : trainer ? Game.controlHint('F: talk to the trainer','A: talk to the trainer')
            : bed ? Game.controlHint('Enter: sleep in bed','A: sleep in bed')
            : seat ? Game.controlHint('Enter: sit and wait 15 min','A: sit and wait 15 min')
            : hearth ? (Game.Cottage.climate().lit ? 'Use raw fillets to cook here' : 'Use a tinderbox to light the hearth')
                : Game.Camp.campHint(playerEid);
        if (!text) return;
        ctx.save();
        ctx.font = Game.font(18);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const icon = trainer || ((hearth || seat) && !bed) ? null : Game.Draw.sprite('bedroll');
        const hasIcon = icon && icon.complete && icon.naturalWidth > 0;
        const w = ctx.measureText(text).width + (hasIcon ? 44 : 20);
        const h = 30;
        const x = 10;
        const y = Game.config.SCREEN_PIXEL_HEIGHT - h - 10;
        ctx.fillStyle = 'rgba(10,40,20,0.85)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = '#7f7';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        if (hasIcon) {
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(icon, x + 6, y + 3, 24, 24);
        }
        ctx.fillStyle = '#cfc';
        ctx.fillText(text, x + (hasIcon ? 36 : 10), y + h / 2 + 1);
        ctx.restore();
    }

    function renderOverworldMapOverlay(screen, world) {
        Game.Renderer.updateMapTint();
        ctx.fillStyle = 'rgba(0,0,0,0.82)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const entries = Game.Areas.overworldScreens();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = Game.font(28);
        ctx.fillStyle = '#f4f4f4';
        ctx.fillText('Overworld Map', canvas.width / 2, 24);

        if (entries.length === 0) {
            ctx.font = Game.font(20);
            ctx.fillStyle = '#aaa';
            ctx.fillText('No visited chunks', canvas.width / 2, 82);
            return;
        }

        let minX = entries[0].section.x;
        let maxX = entries[0].section.x;
        let minY = entries[0].section.y;
        let maxY = entries[0].section.y;
        for (let i = 1; i < entries.length; i++) {
            minX = Math.min(minX, entries[i].section.x);
            maxX = Math.max(maxX, entries[i].section.x);
            minY = Math.min(minY, entries[i].section.y);
            maxY = Math.max(maxY, entries[i].section.y);
        }

        const maxVisibleChunks = 6;
        const current = world.overworldSection;
        const view = screen.view || {x: minX, y: minY};
        let displayView = {x: view.x, y: view.y};
        const transition = screen.transition;
        if (transition && transition.from && transition.to) {
            const elapsed = Date.now() - transition.startTime;
            const progress = Math.min(1, elapsed / transition.duration);
            const eased = progress * progress * (3 - 2 * progress);
            displayView = {
                x: transition.from.x + (transition.to.x - transition.from.x) * eased,
                y: transition.from.y + (transition.to.y - transition.from.y) * eased
            };
            if (progress >= 1) {
                screen.transition = null;
            }
        }
        const viewMinX = view.x;
        const viewMinY = view.y;
        const viewMaxX = Math.min(maxX, viewMinX + maxVisibleChunks - 1);
        const viewMaxY = Math.min(maxY, viewMinY + maxVisibleChunks - 1);
        const visibleEntries = entries.filter(function(entry) {
            return entry.section.x >= viewMinX - 1 && entry.section.x <= viewMaxX + 1 &&
                entry.section.y >= viewMinY - 1 && entry.section.y <= viewMaxY + 1;
        });
        const chunkCols = viewMaxX - viewMinX + 1;
        const chunkRows = viewMaxY - viewMinY + 1;
        const tileW = Game.config.SCREEN_WIDTH;
        const tileH = Game.config.SCREEN_HEIGHT;
        const gap = 4;
        const maxMapWidth = canvas.width - 80;
        const maxMapHeight = Math.max(120, canvas.height - 160);
        const cellByWidth = Math.floor((maxMapWidth - gap * (chunkCols - 1)) / (chunkCols * tileW));
        const cellByHeight = Math.floor((maxMapHeight - gap * (chunkRows - 1)) / (chunkRows * tileH));
        const cellSize = Math.max(1, Math.min(8, cellByWidth, cellByHeight));
        const chunkW = tileW * cellSize;
        const chunkH = tileH * cellSize;
        const mapW = chunkCols * chunkW + (chunkCols - 1) * gap;
        const mapH = chunkRows * chunkH + (chunkRows - 1) * gap;
        const originX = Math.floor((canvas.width - mapW) / 2);
        const originY = Math.floor((canvas.height - mapH) / 2) + 14;
        const slideX = (view.x - displayView.x) * (chunkW + gap);
        const slideY = (view.y - displayView.y) * (chunkH + gap);
        const playerPos = Game.ECS.getComponent(world.playerEid, 'position');
        const playerBlinkOn = Math.floor(Date.now() / 350) % 2 === 0;

        for (let i = 0; i < visibleEntries.length; i++) {
            const entry = visibleEntries[i];
            const chunkX = originX + (entry.section.x - viewMinX) * (chunkW + gap) + slideX;
            const chunkY = originY + (entry.section.y - viewMinY) * (chunkH + gap) + slideY;

            for (let y = 0; y < tileH; y++) {
                for (let x = 0; x < tileW; x++) {
                    ctx.fillStyle = Game.Renderer.mapTileColor(entry.grid[y] && entry.grid[y][x]);
                    ctx.fillRect(chunkX + x * cellSize, chunkY + y * cellSize, cellSize, cellSize);
                }
            }

            for (let y = 0; y < tileH; y++) {
                for (let x = 0; x < tileW; x++) {
                    const tile = entry.grid[y] && entry.grid[y][x];
                    if (!tile || tile.kind !== 'dungeonEntrance') continue;
                    ctx.fillStyle = '#000';
                    ctx.fillRect(chunkX + x * cellSize, chunkY + y * cellSize, cellSize, cellSize);
                }
            }

            if (playerBlinkOn && playerPos &&
                entry.section.x === current.x && entry.section.y === current.y) {
                const markerSize = Math.max(cellSize, 3);
                const markerX = chunkX + playerPos.x * cellSize + Math.floor((cellSize - markerSize) / 2);
                const markerY = chunkY + playerPos.y * cellSize + Math.floor((cellSize - markerSize) / 2);
                ctx.fillStyle = '#ff1f1f';
                ctx.fillRect(markerX, markerY, markerSize, markerSize);
            }

            ctx.strokeStyle = entry.section.x === current.x && entry.section.y === current.y ? '#ffffff' : 'rgba(160,160,180,0.55)';
            ctx.lineWidth = entry.section.x === current.x && entry.section.y === current.y ? 2 : 1;
            ctx.strokeRect(chunkX - 1, chunkY - 1, chunkW + 2, chunkH + 2);
        }

        ctx.font = Game.font(18);
        ctx.fillStyle = '#ccc';
        ctx.textAlign = 'center';
        ctx.fillText(Game.controlHint('Arrows/WASD: scroll   M/Esc: close', 'Stick: scroll   B: close'), canvas.width / 2, canvas.height - 34);
        ctx.textAlign = 'left';
    }

    // A popup explaining something new (e.g. a core item when first found).
    function renderNoticeOverlay(state) {
        const page = state.pages[state.page] || state.pages[0];
        const notice = {title: page.title, lines: page.lines, sprite: state.sprite};
        const last = state.page >= state.pages.length - 1;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const lineHeight = 22;
        const panelWidth = 520;
        const panelHeight = 130 + notice.lines.length * lineHeight;
        const panelX = Math.round((canvas.width - panelWidth) / 2);
        const panelY = Math.round((canvas.height - panelHeight) / 2);
        ctx.fillStyle = 'rgba(20,20,40,0.96)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#88f';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

        const image = notice.sprite ? Game.Draw.sprite(notice.sprite) : null;
        const hasImage = image && image.complete && image.naturalWidth > 0;
        if (hasImage) {
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(image, panelX + 24, panelY + 18, 48, 48);
            ctx.restore();
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = Game.font(28);
        ctx.fillStyle = 'yellow';
        ctx.fillText(notice.title, panelX + (hasImage ? 88 : 24), panelY + 42);

        ctx.font = Game.font(18);
        ctx.fillStyle = '#e8e8f0';
        for (let i = 0; i < notice.lines.length; i++) {
            ctx.fillText(notice.lines[i], panelX + 24, panelY + 92 + i * lineHeight);
        }

        ctx.textAlign = 'center';
        ctx.font = Game.font(18);
        ctx.fillStyle = 'lime';
        const pageText = state.pages.length > 1 ? `  (${state.page + 1}/${state.pages.length})` : '';
        ctx.fillText(Game.controlHint('[Enter]', '[A]') + (last ? ' Got it' : ' Next') + pageText, canvas.width / 2, panelY + panelHeight - 24);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
    }

    // Asleep on the bedroll: the world stays visible (so night can be seen
    // turning to dawn) under a dark band with the clock racing ahead.
    function renderSleepOverlay(sleep) {
        const t = Math.min(1, Math.max(0, (Date.now() - sleep.startMs) / sleep.durationMs));
        const label = {shelter: 'Waiting out the storm', nap: 'Napping', collapse: 'Out cold'}[sleep.kind] || 'Sleeping';
        const healed = sleep.healed > 0 ? `   +${sleep.healed} HP` : '';
        renderRestBand(t, label, Game.Clock.text() + healed);
    }

    // A dark band across the middle, `t` (0-1) of the way through: `label`
    // with ticking dots, and `detail` (the clock) under it.
    function renderRestBand(t, label, detail) {
        const fade = Math.min(1, t * 6, (1 - t) * 6);   // dim in, then out at the end
        ctx.fillStyle = `rgba(0,0,0,${0.35 * fade})`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const y = canvas.height / 2;
        ctx.fillStyle = `rgba(0,0,0,${0.6 * fade})`;
        ctx.fillRect(0, y - 40, canvas.width, 80);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const dots = '.'.repeat(1 + Math.floor(Date.now() / 400) % 3);
        ctx.font = Game.font(28);
        ctx.fillStyle = `rgba(200,210,255,${fade})`;
        ctx.fillText(label + dots.padEnd(3, ' '), canvas.width / 2, y - 12);
        ctx.font = Game.font(20);
        ctx.fillStyle = `rgba(255,230,170,${fade})`;
        ctx.fillText(detail, canvas.width / 2, y + 18);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
    }

    function renderGameOverOverlay(gameState) {
        ctx.fillStyle = 'rgba(20,0,0,0.95)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        const centerX = canvas.width / 2;
        let y = 50;
        
        // Title
        ctx.font = Game.font(48);
        ctx.fillStyle = '#ff6666';
        ctx.textAlign = 'center';
        ctx.fillText('GAME OVER', centerX, y);
        y += 70;
        
        // Death info
        ctx.font = Game.font(20);
        ctx.fillStyle = '#ffaaaa';
        ctx.fillText(`Killed by: ${Game.stats.killedBy}`, centerX, y);
        y += 25;
        ctx.fillText(`Cause: ${Game.stats.deathCause}`, centerX, y);
        y += 50;
        
        // Statistics
        renderGameOverStats(centerX, y, gameState);
        
        // Restart instruction
        ctx.font = Game.font(24);
        ctx.fillStyle = '#88ff88';
        ctx.fillText(Game.controlHint('Press R to restart', 'Press Start to restart'), centerX, canvas.height - 40);
        
        ctx.textAlign = 'left';
    }

    function renderGameOverStats(centerX, startY, gameState) {
        // Calculate survival time
        const survivalTime = Game.stats.endTime - Game.stats.startTime;
        const minutes = Math.floor(survivalTime / 60000);
        const seconds = Math.floor((survivalTime % 60000) / 1000);
        
        const lineHeight = 22;
        let y = startY;
        
        // Header
        ctx.font = Game.font(20);
        ctx.fillStyle = 'white';
        ctx.fillText('═══ FINAL STATISTICS ═══', centerX, y);
        y += lineHeight * 1.5;
        
        // Two-column layout
        ctx.textAlign = 'left';
        const leftX = centerX - 300;
        const rightX = centerX + 40;
        
        // Left column
        y = renderStatsColumn(leftX, y, lineHeight, [
            { header: 'SURVIVAL', color: '#ffdd88' },
            { text: `Turns Survived: ${gameState.turnCount}` },
            { text: `Time Played: ${minutes}m ${seconds}s` },
            { text: `Floors Descended: ${Game.stats.floorsDescended}` },
            { text: `Deepest Floor: ${Math.abs(gameState.floor)}` },
            { text: `Final Level: ${Game.stats.highestLevel}` },
            { spacing: 10 },
            { header: 'COMBAT', color: '#88ddff' },
            { text: `Enemies Killed: ${Game.stats.enemiesKilled}` },
            { text: `Damage Dealt: ${Game.stats.totalDamageDealt}` },
            { text: `Damage Taken: ${Game.stats.totalDamageTaken}` }
        ]);
        
        // Right column
        renderStatsColumn(rightX, startY + lineHeight * 1.5, lineHeight, [
            { header: 'PROGRESSION', color: '#ffdd88' },
            { text: `Total XP Gained: ${Game.stats.totalXpGained}` },
            { text: `Gold Collected: ${Game.stats.goldCollected}` },
            { text: `Final Gold: ${gameState.playerGold}` },
            { spacing: 10 },
            { header: 'ITEMS', color: '#88ff88' },
            { text: `Items Picked Up: ${Game.stats.itemsPickedUp}` },
            { text: `Potions Used: ${Game.stats.potionsUsed}` },
            { text: `Bombs Used: ${Game.stats.bombsUsed}` }
        ]);
    }

    function renderStatsColumn(x, startY, lineHeight, items) {
        let y = startY;
        
        for (const item of items) {
            if (item.header) {
                ctx.fillStyle = item.color;
                ctx.fillText(item.header, x, y);
                y += lineHeight;
                ctx.fillStyle = 'white';
            } else if (item.text) {
                ctx.fillText(item.text, x, y);
                y += lineHeight;
            } else if (item.spacing) {
                y += item.spacing;
            }
        }
        
        return y;
    }
})();
