/** =========================
 *  The game's screens: start, the game itself, and the menus over it
 *  (inventory, map, notices, sleep, pause, game over). See Game.Screens.
 *  ========================= */

(function() {
    'use strict';
    const {clamp} = Game.Util;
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

    Screens.define('start', {
        opaque: true,
        input(key, e) {
            if (Keys.isSpace(e)) Game.Controller.initGame();
            e.preventDefault();
        },
        render(context) {
            bind(context);
            renderStartScreen();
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
    let lastMoveAt = -Infinity;
    const moveReady = () => Date.now() - lastMoveAt >= Game.Walk.stepMs(Game.world.playerEid) && !Game.Slide.active();
    function makeMove(step) {
        Game.Controller.handleMove(step[0], step[1]);
        // A move off the edge slides the screen over: that holds the next one.
        lastMoveAt = Game.Slide.active() ? -Infinity : Date.now();
    }

    Screens.define('game', {
        opaque: true,

        // The clock runs only while the game itself is on top (not in a
        // menu, paused or held by the dev panel): outdoors fast and only in
        // daylight; underground (no sky) and at a shore, zoomed in for
        // fishing, at true real time, any hour.
        update(dt) {
            if (!Game.Clock.realtimeHeld) {
                const where = Game.Areas.where();
                Game.Clock.tick(dt, where === 'dungeon' || where === 'shore');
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
                pendingStep = null;
                if (step) makeMove(step);
            }
        },

        input(key, e) {
            const controller = Game.Controller;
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
            if (Keys.is(key, 'i')) Screens.open('inventory');
            else if (Keys.is(key, 'm')) Screens.open('map');
            else if (Keys.is(key, 'l')) Screens.open('log');
            else if (Keys.is(key, 'r')) controller.resetGame();
            else if (key === 'Escape') Screens.open('pause');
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
                Game.HUD.render(ctx, Game.state, playerEid);
                Game.HUD.renderMessages(ctx, Game.world.messages);
            }
            t = P.lap('render.hud', t);
            if (Game.VisualEffects) Game.VisualEffects.render(ctx);
            P.end('render.vfx', t);
        }
    });

    // --- Inventory ---

    Screens.define('inventory', {
        // sel: the selected row; notice: why the selected item couldn't be used, {text, index}
        create() {
            this.sel = 0;
            this.notice = null;
        },

        items() {
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            return inv ? inv.items : [];
        },

        input(key, e) {
            e.preventDefault();
            const n = this.items().length;
            if (Keys.is(key, 'i') || key === 'Escape') {
                Screens.close(this);
                return;
            }
            if (n === 0) {
                if (Keys.isConfirm(key, e)) Screens.close(this);
                return;
            }
            const step = Keys.direction(key);
            if (step && step[1] !== 0) this.select(step[1]);
            else if (Keys.isConfirm(key, e)) this.use();
            else if (Keys.is(key, 'd')) this.drop();
            else if (key >= '1' && key <= '9') {
                const index = key.charCodeAt(0) - '1'.charCodeAt(0);
                if (index < n) {
                    this.sel = index;
                    this.use();
                }
            }
        },

        /** Move the selection up (-1) or down (1). */
        select(direction) {
            const n = this.items().length;
            if (n === 0) return;
            this.notice = null;
            this.sel = (this.sel + direction + n) % n;
        },

        /** Use the selected item: then back to the game, unless it opened something else (casting, a notice, sleep). */
        use() {
            const messages = Game.world.messages;
            const lastBefore = messages[messages.length - 1];
            this.notice = null;
            if (Game.Items.useInventoryItem(this.sel)) {
                Screens.close(this);
                Game.Turn.process();
            } else {
                // It couldn't be used: show why under the item (the message
                // is in the HUD updates as well).
                const newest = messages[messages.length - 1];
                if (newest && newest !== lastBefore) this.notice = {text: newest.text, index: this.sel};
            }
        },

        drop() {
            if (Game.Items.dropInventoryItem(this.sel)) {
                Screens.close(this);
                Game.Turn.process();
            }
        },

        render(context) {
            bind(context);
            renderInventoryOverlay(this, Game.world.playerEid);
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
            else if (Keys.isConfirm(key, e)) {
                if (this.page < this.pages.length - 1) this.page++;
                else Screens.close(this);
            }
        },

        render(context) {
            bind(context);
            renderNoticeOverlay(this);
        }
    });

    // --- Asleep on the bedroll (Game.state.sleep; see Game.Clock.startSleep) ---

    // Bedded down (see Game.Camp.useBedroll).
    Game.Events.on('player.sleepStarted', () => Screens.open('sleep'));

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
            Game.Hunger.whileSleeping(sleep);
            Game.BodyHeat.whileSleeping(sleep);
            Game.Camp.deliverFishingPole(sleep, playerEid);
            if (woke) {
                Game.Camp.wakeUp(woke, playerEid, sleep);
                Screens.close(this);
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
        ctx.save();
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
        const lines = [why || 'Build the fire here?', 'Arrows: pick a spot   Enter: build   Esc: cancel'];
        ctx.font = '16px monospace';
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

        render(context) {
            bind(context);
            const d = Game.Campfire.describe(this.work);
            // Out of the way of the fire: in the half of the play area the player isn't in.
            const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            const T = Game.config.TILE_SIZE, H = Game.config.SCREEN_PIXEL_HEIGHT;
            const playerY = pos ? Game.Draw.gridOrigin(Game.world.grid).y + (pos.y + 0.5) * T : H / 2;
            Game.Draw.progressBand(ctx, {
                y: playerY > H / 2 ? H * 0.25 : H * 0.75,
                title: d.title, share: d.share, detail: d.done + ' of ' + d.minutes + ' min',
                hint: '[Esc] Stop', color: this.work.kind === 'cook' ? 'rgba(230,140,60,0.9)' : 'rgba(240,110,40,0.9)'
            });
        }
    });

    // --- Pause menu ---

    Screens.define('pause', {
        showsBelow: true,
        input(key, e) {
            e.preventDefault();
            if (key === 'Escape') Screens.close(this);
            else if (Keys.is(key, 'r')) Game.Controller.resetGame();
        },
        render(context) {
            bind(context);
            renderMenuOverlay(Game.state, Game.world.playerEid);
        }
    });

    // --- Game over ---

    Game.Events.on('player.death', () => Screens.open('gameOver'));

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

    function renderStartScreen() {
        ctx.font = '48px monospace';
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.fillText('DUNGEON DURGON', canvas.width / 2, canvas.height / 2 - 50);
        
        ctx.font = '24px monospace';
        ctx.fillStyle = 'lime';
        ctx.fillText('Press SPACE to start', canvas.width / 2, canvas.height / 2 + 20);
        
        ctx.font = '16px monospace';
        ctx.fillStyle = '#ccc';
        ctx.fillText('WASD: Move | I: Inventory | R: Restart', canvas.width / 2, canvas.height / 2 + 60);
        
        ctx.textAlign = 'left';
    }

    // While carrying the bedroll outdoors, a small badge says when the
    // player is standing somewhere it would work.
    function renderCampHint(playerEid) {
        const text = Game.Camp.campHint(playerEid);
        if (!text) return;
        ctx.save();
        ctx.font = '16px monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const icon = Game.Draw.sprite('bedroll');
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

    function renderInventoryOverlay(screen, playerEid) {
        const inventory = Game.ECS.getComponent(playerEid, 'inventory');
        
        // Background overlay
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        // Inventory panel
        const panelWidth = 620;
        const panelHeight = 590;
        const panelX = (canvas.width - panelWidth) / 2;
        const panelY = (canvas.height - panelHeight) / 2;
        
        // Panel background
        ctx.fillStyle = 'rgba(20,20,40,0.95)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#88f';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
        
        // Title
        ctx.fillStyle = '#fff';
        ctx.font = '30px monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        const itemCount = inventory ? inventory.items.length : 0;
        const capacity = inventory ? inventory.capacity : 0;
        ctx.fillText(`Inventory (${itemCount}/${capacity})`, panelX + 22, panelY + 18);
        
        // Render items
        if (!inventory || inventory.items.length === 0) {
            ctx.fillStyle = '#bbb';
            ctx.font = '24px monospace';
            ctx.fillText('(empty)', panelX + 22, panelY + 86);
        } else {
            ctx.font = '20px monospace';
            ctx.textBaseline = 'alphabetic';
            
            const rowHeight = 28;
            const selectedIndex = clamp(screen.sel, 0, inventory.items.length - 1);
            const itemsToShow = Math.min(inventory.items.length, 12);
            
            for (let i = 0; i < itemsToShow; i++) {
                const itemY = panelY + 88 + i * rowHeight;
                
                // Selection highlight
                if (i === selectedIndex) {
                    ctx.fillStyle = 'rgba(60,60,120,0.85)';
                    ctx.fillRect(panelX + 16, itemY - 20, panelWidth - 32, rowHeight);
                }
                
                // Item text
                const item = inventory.items[i];
                const rarityColor = Game.Draw.rarityColor(item.rarity);
                ctx.fillStyle = rarityColor;
                ctx.fillText(`${(i + 1)}. ${item.name || 'Item'}${item.worn ? ' (worn)' : ''}`, panelX + 24, itemY);
            }
            
            // Why the selected item couldn't be used just now, where the
            // player is looking (it's in the HUD updates too).
            const notice = screen.notice;
            if (notice && notice.index === selectedIndex) {
                ctx.font = '17px monospace';
                ctx.textBaseline = 'top';
                const lines = Game.Draw.wrapLines(ctx, notice.text, panelWidth - 68).slice(0, 3);
                const boxY = panelY + 414;
                const boxH = 16 + lines.length * 21;
                ctx.fillStyle = 'rgba(90,60,10,0.9)';
                ctx.fillRect(panelX + 16, boxY, panelWidth - 32, boxH);
                ctx.strokeStyle = '#fc6';
                ctx.lineWidth = 2;
                ctx.strokeRect(panelX + 16, boxY, panelWidth - 32, boxH);
                ctx.fillStyle = '#ffe9b0';
                lines.forEach((line, i) => ctx.fillText(line, panelX + 30, boxY + 9 + i * 21));
            }

            // Description at the very bottom - just above instructions
            const selectedItem = inventory.items[selectedIndex];
            if (selectedItem) {
                ctx.font = '16px monospace';
                ctx.fillStyle = '#9cf';
                ctx.textBaseline = 'top';
                const lines = Game.Draw.wrapLines(ctx, selectedItem.desc || 'No description.', panelWidth - 44);
                if (lines.length > 2) lines.splice(2, lines.length, lines[1] + '...');
                lines.forEach((line, i) => ctx.fillText(line, panelX + 22, panelY + panelHeight - 82 + i * 20));
            }
        }
        
        // Instructions at very bottom
        ctx.font = '16px monospace';
        ctx.fillStyle = '#ccc';
        ctx.textBaseline = 'top';
        ctx.fillText('Up/Down: select   Enter: use   D: drop   I/Esc: close', panelX + 22, panelY + panelHeight - 30);
    }

    function renderOverworldMapOverlay(screen, world) {
        Game.Renderer.updateMapTint();
        ctx.fillStyle = 'rgba(0,0,0,0.82)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const entries = Game.Areas.overworldScreens();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = '28px monospace';
        ctx.fillStyle = '#f4f4f4';
        ctx.fillText('Overworld Map', canvas.width / 2, 24);

        if (entries.length === 0) {
            ctx.font = '20px monospace';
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

        ctx.font = '16px monospace';
        ctx.fillStyle = '#ccc';
        ctx.textAlign = 'center';
        ctx.fillText('Arrows/WASD: scroll   M/Esc: close', canvas.width / 2, canvas.height - 34);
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
        ctx.font = '28px monospace';
        ctx.fillStyle = 'yellow';
        ctx.fillText(notice.title, panelX + (hasImage ? 88 : 24), panelY + 42);

        ctx.font = '17px monospace';
        ctx.fillStyle = '#e8e8f0';
        for (let i = 0; i < notice.lines.length; i++) {
            ctx.fillText(notice.lines[i], panelX + 24, panelY + 92 + i * lineHeight);
        }

        ctx.textAlign = 'center';
        ctx.font = '16px monospace';
        ctx.fillStyle = 'lime';
        const pageText = state.pages.length > 1 ? `  (${state.page + 1}/${state.pages.length})` : '';
        ctx.fillText((last ? '[Enter] Got it' : '[Enter] Next') + pageText, canvas.width / 2, panelY + panelHeight - 24);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
    }

    // Asleep on the bedroll: the world stays visible (so night can be seen
    // turning to dawn) under a dark band with the clock racing ahead.
    function renderSleepOverlay(sleep) {
        const t = Math.min(1, Math.max(0, (Date.now() - sleep.startMs) / sleep.durationMs));
        const fade = Math.min(1, t * 6, (1 - t) * 6);   // dim in, then out at the end
        ctx.fillStyle = `rgba(0,0,0,${0.35 * fade})`;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const y = canvas.height / 2;
        ctx.fillStyle = `rgba(0,0,0,${0.6 * fade})`;
        ctx.fillRect(0, y - 40, canvas.width, 80);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const dots = '.'.repeat(1 + Math.floor(Date.now() / 400) % 3);
        ctx.font = '28px monospace';
        ctx.fillStyle = `rgba(200,210,255,${fade})`;
        const label = {shelter: 'Waiting out the storm', nap: 'Napping', collapse: 'Out cold'}[sleep.kind] || 'Sleeping';
        ctx.fillText(label + dots.padEnd(3, ' '), canvas.width / 2, y - 12);
        ctx.font = '18px monospace';
        ctx.fillStyle = `rgba(255,230,170,${fade})`;
        const healed = sleep.healed > 0 ? `   +${sleep.healed} HP` : '';
        ctx.fillText(Game.Clock.text() + healed, canvas.width / 2, y + 18);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
    }

    function renderMenuOverlay(gameState, playerEid) {
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const panelWidth = 520;
        const panelHeight = 530;
        const panelX = (canvas.width - panelWidth) / 2;
        const panelY = (canvas.height - panelHeight) / 2;
        const health = Game.ECS.getComponent(playerEid, 'health');
        const stats = Game.ECS.getComponent(playerEid, 'stats');
        const progress = Game.ECS.getComponent(playerEid, 'progress');
        const inventory = Game.ECS.getComponent(playerEid, 'inventory');
        const effects = Game.Effects.labels(playerEid);
        const stat = name => Game.Effects.stat(playerEid, name);
        const area = {
            overworld: 'Overworld',
            forest: `Forest (L${Game.Areas.depth()})`,
            shore: 'Shore',
            dungeon: `Floor ${gameState.floor}`
        }[Game.Areas.where()];

        ctx.fillStyle = 'rgba(20,20,40,0.96)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#88f';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = '38px monospace';
        ctx.fillStyle = 'yellow';
        ctx.fillText('MENU', canvas.width / 2, panelY + 22);

        ctx.textAlign = 'left';
        ctx.font = '18px monospace';
        ctx.fillStyle = '#fff';
        const leftX = panelX + 34;
        const rightX = panelX + 286;
        let y = panelY + 98;

        ctx.fillStyle = '#ddd';
        ctx.fillText(`Location: ${area}`, leftX, y);
        ctx.fillText(`Health: ${health ? `${health.hp}/${Game.Effects.maxHp(playerEid)}` : '-'}`, rightX, y);
        y += 28;

        const levelText = progress ? `${progress.level} (${progress.xp}/${progress.next} XP)` : '-';
        ctx.fillText(`Level: ${levelText}`, leftX, y);
        if (stats) ctx.fillText(`STR: ${stat('strength')}`, rightX, y);
        y += 28;

        ctx.fillText(`Turn: ${gameState.turnCount}`, leftX, y);
        if (stats) ctx.fillText(`AGI: ${stat('agility')}`, rightX, y);
        y += 28;

        ctx.fillText(`Date: ${Game.Clock.dateText()}`, leftX, y);
        y += 28;

        ctx.fillText(`Time: ${Game.Clock.text()}`, leftX, y);
        Game.HUD.drawMoon(ctx, rightX + 8, y + 9, 8, Game.Clock.moonPhase(), 1);
        ctx.fillText(Game.Clock.moonPhaseName(), rightX + 24, y);
        y += 28;

        ctx.fillText(`Gold: ${gameState.playerGold}`, leftX, y);
        if (stats) ctx.fillText(`ACC: ${stat('accuracy')}`, rightX, y);
        y += 28;

        const itemText = inventory ? `${inventory.items.length}/${inventory.capacity}` : '-';
        ctx.fillText(`Inventory: ${itemText}`, leftX, y);
        if (stats) ctx.fillText(`EVA: ${stat('evasion')}`, rightX, y);
        y += 34;

        // The weather outside (even when underground: you know what you left).
        const w = Game.Weather.conditions();
        ctx.fillStyle = '#88f';
        ctx.fillText(`WEATHER  ${Game.Weather.label()}`, leftX, y);
        y += 28;
        ctx.fillStyle = '#ddd';
        ctx.fillText(`Temp: ${Math.round(w.temp)}°F`, leftX, y);
        ctx.fillText(`Wind: ${Game.WeatherSim.compass(w.windDir)} ${Math.round(w.wind)} mph`, rightX, y);
        y += 28;
        ctx.fillText(`Dew point: ${Math.round(w.dew)}°F`, leftX, y);
        ctx.fillText(`Humidity: ${Math.round(w.humidity)}%`, rightX, y);
        y += 28;
        ctx.fillText(`Clouds: ${Math.round(w.cover * 100)}%`, leftX, y);
        ctx.fillText(`Pressure: ${Math.round(w.pressure)} hPa`, rightX, y);
        y += 34;

        ctx.fillStyle = '#88f';
        ctx.fillText('STATUS', leftX, y);
        y += 28;

        ctx.fillStyle = effects.length ? '#8f8' : '#aaa';
        ctx.fillText(effects.length ? effects.slice(0, 2).join(' | ') : 'Clear', leftX, y);

        ctx.textAlign = 'center';
        ctx.font = '18px monospace';
        ctx.fillStyle = '#ccc';
        ctx.fillText('ESC: resume    R: restart', canvas.width / 2, panelY + panelHeight - 44);

        ctx.textAlign = 'left';
    }

    function renderGameOverOverlay(gameState) {
        ctx.fillStyle = 'rgba(20,0,0,0.95)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        const centerX = canvas.width / 2;
        let y = 50;
        
        // Title
        ctx.font = '48px monospace';
        ctx.fillStyle = '#ff6666';
        ctx.textAlign = 'center';
        ctx.fillText('GAME OVER', centerX, y);
        y += 70;
        
        // Death info
        ctx.font = '20px monospace';
        ctx.fillStyle = '#ffaaaa';
        ctx.fillText(`Killed by: ${Game.stats.killedBy}`, centerX, y);
        y += 25;
        ctx.fillText(`Cause: ${Game.stats.deathCause}`, centerX, y);
        y += 50;
        
        // Statistics
        renderGameOverStats(centerX, y, gameState);
        
        // Restart instruction
        ctx.font = '24px monospace';
        ctx.fillStyle = '#88ff88';
        ctx.fillText('Press R to restart', centerX, canvas.height - 40);
        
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
        ctx.font = '18px monospace';
        ctx.fillStyle = 'white';
        ctx.fillText('═══ FINAL STATISTICS ═══', centerX, y);
        y += lineHeight * 1.5;
        
        // Two-column layout
        ctx.textAlign = 'left';
        const leftX = centerX - 180;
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
