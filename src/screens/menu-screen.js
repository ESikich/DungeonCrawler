/** =========================
 *  The menu (Esc, or I): six pages on the walls of a six-sided room you
 *  stand inside. Q and E (or Tab, or [ and ]) turn the room to the next
 *  page; the pages either side show at an angle, receding, so you can see
 *  what's next. It opens on the page it was last left on.
 *
 *    HEALTH & STATS    the hero's portrait, level and XP, strength, agility,
 *                      accuracy and evasion (what's raising or lowering
 *                      them in green or red),
 *                      gold; meters for health, energy, food, warmth and
 *                      wetness, each with its stage; effects
 *    TIME & WEATHER    the date and time, the day as a bar from midnight to
 *                      midnight with sunrise and sunset, the moon, where you
 *                      are, the weather, the wind on a compass, and a 5-day
 *                      forecast (morning, afternoon, evening and night)
 *    ITEMS & GEAR      a slot each for head, body, hands, legs and feet, a
 *                      square for each pack slot, the item under the cursor
 *    FISHING           the fishing pole, the tackle box
 *                      (the rig on the line, the bait and lures), the
 *                      stringer, what's been kept today, and the catch log;
 *                      gathering bait is available from the start
 *    SETTINGS          music, ambient and sound-effect volumes (Game.Settings)
 *    TALENTS           learn a combat move with a point earned at each level
 *
 *  On the items page the cursor moves over the gear slots and the pack.
 *  Enter uses the item under it (gear comes off, or goes on, and the menu
 *  stays open; anything else closes it, unless it couldn't be used: then
 *  why shows under it), D drops it, 1-9 use the pack square of that number.
 *  On the settings page up and down pick a setting and left and right
 *  change it; on the others left and right turn the room too. T opens the
 *  tackle box (Enter does too, on the fishing page), R twice restarts.
 *  Esc (or I) closes it.
 *
 *  Drawing: each page is drawn flat on a canvas of its own, then onto the
 *  walls by casting a ray for each couple of screen columns (as the old
 *  first-person shooters drew their walls): the wall it hits, where along
 *  it, and how far, which says how tall that sliver of the page is drawn.
 *  ========================= */

(function() {
    'use strict';
    const Keys = Game.Keys;
    const Screens = Game.Screens;
    const Items = Game.Items;
    // Laid out in sizes from 10 up; drawn a little bigger, so the small ones are easy to read.
    const SIZE = {10: 12, 11: 12, 14: 15, 15: 16, 16: 16, 17: 17, 18: 18};
    const font = px => Game.font(SIZE[px] || px);
    let ctx = null;   // what's being drawn on: a page's canvas, or the screen

    // --- The room (the canvas is 800 x 700): a wall for each page ---

    const PAGES = [
        {id: 'status', title: 'HEALTH & STATS', draw: renderStatusPage},
        {id: 'time', title: 'TIME & WEATHER', draw: renderTimePage},
        {id: 'items', title: 'ITEMS & GEAR', draw: renderItemsPage},
        {id: 'fishing', title: 'FISHING', draw: renderFishingPage},
        {id: 'settings', title: 'SETTINGS', draw: renderSettingsPage},
        {id: 'talents', title: 'TALENTS', draw: renderTalentsPage}
    ];

    const PAGE_W = 660, PAGE_H = 540;   // a page, as it shows facing you
    const CX = 400, CY = 372;           // the middle of the page facing you, on screen
    const STRIP = 2;                    // screen columns per ray
    const TURN_RATE = 11;               // how quickly a turn eases in (per second)
    let lastPage = 'items';
    const canvases = [];                 // a canvas for each page, made when first drawn

    const roots = Game.Combat.talents.filter(t => !t.parent);
    const treeColors = ['#e8a16b', '#94c780', '#88bdf1'];
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const treeCenters = [120, 330, 540];
    const layouts = [
        [['bash'], ['slam','bulwark'], ['riposte','secondWind'], ['pummel','shieldWall'], [null,'lastStand'], ['unbroken']],
        [['cheapShot'], ['ambush','precision','sidestep'], ['poisonBlade','countercut'], ['vanish']],
        [['firebolt'], ['sear'], ['ignite','flashpoint'], ['combustion','frostNova'], ['meteor']]
    ];
    const talentNodes = layouts.flatMap((rows, tree) => rows.flatMap((row, tier) =>
        row.flatMap((id, lane) => {
            if (!id) return [];
            const ranks = Game.Combat.ranksOf(id);
            const spacing = row.length === 3 ? 65 : 98;
            return [{talent: ranks[0], ranks, tree, tier,
                x: treeCenters[tree] + (lane - (row.length - 1) / 2) * spacing,
                y: 112 + Math.round(255 * tier / (rows.length - 1)), width: row.length === 3 ? 57 : 94}];
        })));
    const rankCount = ranks => ranks.filter(t => Game.state.talents.includes(t.id)).length;

    // --- The items page's layout ---

    const PACK_COLS = 6;
    const PACK_CELL = 58, PACK_GAP = 6;
    const GEAR_CELL = 54, GEAR_GAP = 6;
    // The paper doll: column and row of each gear slot.
    const DOLL = {head: [1, 0], hands: [0, 1], body: [1, 1], legs: [1, 2], feet: [1, 3]};
    const GEAR_X = 28, GEAR_Y = 100, PACK_X = 210, PACK_Y = 100;
    const GEAR_LABEL_H = 16;
    const gearPos = slot => ({x: GEAR_X + DOLL[slot][0] * (GEAR_CELL + GEAR_GAP), y: GEAR_Y + DOLL[slot][1] * (GEAR_CELL + GEAR_LABEL_H + GEAR_GAP)});
    const packPos = i => ({x: PACK_X + (i % PACK_COLS) * (PACK_CELL + PACK_GAP), y: PACK_Y + Math.floor(i / PACK_COLS) * (PACK_CELL + PACK_GAP)});

    function inventory() {
        return Game.ECS.getComponent(Game.world.playerEid, 'inventory');
    }

    function canvasPoint(e) {
        const canvas = document.getElementById('gameCanvas');
        const rect = canvas.getBoundingClientRect();
        return {x: (e.clientX - rect.left) * canvas.width / rect.width,
            y: (e.clientY - rect.top) * canvas.height / rect.height};
    }

    Screens.define('confirmTalent', {
        showsBelow: true,
        create({talent}) {
            this.talent = talent;
        },
        spend() {
            if (Game.Combat.learnableRank(this.talent.id) === this.talent && Game.Combat.learnTalent(this.talent.id)) {
                Game.Controller.saveNow();
            }
            Screens.close(this);
        },
        input(key, e) {
            e.preventDefault();
            if (key === 'Escape') Screens.close(this);
            else if (!e.repeat && Keys.isConfirm(key, e)) this.spend();
        },
        click(e) {
            const {x, y} = canvasPoint(e);
            if (y < 360 || y > 400) return;
            if (x >= 222 && x <= 390) Screens.close(this);
            if (x >= 410 && x <= 578) this.spend();
        },
        render(context) {
            ctx = context;
            ctx.save();
            Game.Draw.dim(ctx, 0.7);
            Game.Draw.panel(ctx, 150, 275, 500, 150, '#181b26', '#ffe193');
            ctx.textBaseline = 'top';
            text('Spend 1 talent point on ' + this.talent.name + '?', CX, 306, '#fff0c3', 22, 'center', 460);
            ctx.fillStyle = '#303442';
            ctx.fillRect(222, 360, 168, 40);
            ctx.fillStyle = '#584622';
            ctx.fillRect(410, 360, 168, 40);
            text(Game.controlHint('Esc · Cancel', 'B · Cancel'), 306, 371, '#fff', 17, 'center');
            text(Game.controlHint('Enter · Spend', 'A · Spend'), 494, 371, '#ffe698', 17, 'center');
            ctx.restore();
        }
    });

    Screens.define('menu', {
        // turn: the page facing you, counted on round the room (not wrapped,
        // so a turn always goes the short way); yaw: where the room is turned
        // to now, in degrees, easing to turn * TURN.
        // cursor: {area: 'pack', cell} or {area: 'gear', slot}; notice: why
        // the item under the cursor couldn't be used, {text, index};
        // restarting: R was pressed once; setting: the row picked on the settings page.
        create() {
            this.pages = Game.state.trainedByMara ? PAGES : PAGES.filter(p => p.id !== 'talents');
            this.angle = 360 / this.pages.length;
            this.walls = this.pages.map((page, k) => {
                const a = k * this.angle * Math.PI / 180;
                return {nx: Math.sin(a), nz: Math.cos(a), rx: Math.cos(a), rz: -Math.sin(a)};
            });
            this.turn = this.pages.findIndex(p => p.id === lastPage);
            if (this.turn < 0) this.turn = this.pages.findIndex(p => p.id === 'items');
            this.yaw = this.turn * this.angle - 24;
            this.cursor = {area: 'pack', cell: 0};
            this.notice = null;
            this.restarting = false;
            this.setting = 0;
            this.talent = roots[0];
        },

        /** The id of the page facing you (or being turned to). */
        page() {
            return this.pages[this.wrap(this.turn)].id;
        },

        wrap(i) {
            const n = this.pages.length;
            return ((i % n) + n) % n;
        },

        /** Turn the room by the given number of pages. */
        turnBy(by) {
            this.turn += by;
            this.notice = null;
            lastPage = this.page();
        },

        /** Turn straight to page `id` (the short way round). */
        showPage(id) {
            const i = this.pages.findIndex(p => p.id === id);
            if (i < 0) return;
            let by = this.wrap(i - this.turn);
            if (by > this.pages.length / 2) by -= this.pages.length;
            this.turn += by;
            this.notice = null;
            lastPage = id;
        },

        update(dt) {
            const target = this.turn * this.angle;
            this.yaw += (target - this.yaw) * (1 - Math.exp(-dt * TURN_RATE));
            if (Math.abs(target - this.yaw) < 0.05) this.yaw = target;
        },

        capacity() {
            const inv = inventory();
            return inv ? inv.capacity : 0;
        },

        /** The item under the cursor and its index in the inventory, or null. */
        selected() {
            const inv = inventory();
            if (!inv) return null;
            const item = this.cursor.area === 'gear' ? Items.wornIn(inv, this.cursor.slot) : Items.packItems(inv)[this.cursor.cell];
            return item ? {item, index: inv.items.indexOf(item)} : null;
        },

        /** Put the cursor on the inventory's item `index`, wherever it shows (its gear slot, or its pack square). */
        selectIndex(index) {
            const inv = inventory();
            const item = inv && inv.items[index];
            if (!item) return;
            this.notice = null;
            this.cursor = item.worn && item.slot ? {area: 'gear', slot: item.slot}
                : {area: 'pack', cell: Items.packItems(inv).indexOf(item)};
        },

        input(key, e) {
            e.preventDefault();
            if (!Keys.is(key, 'r')) this.restarting = false;
            if (key === 'Escape' || Keys.is(key, 'i')) {
                Screens.close(this);
                return;
            }
            const page = this.page();
            if (Keys.is(key, 'q') || key === '[' || (key === 'Tab' && e.shiftKey)) { this.turnBy(-1); return; }
            if (Keys.is(key, 'e') || key === ']' || key === 'Tab') { this.turnBy(1); return; }
            if (Keys.is(key, 't')) { Screens.open('tackle'); return; }
            if (Keys.is(key, 'r')) {
                if (this.restarting) Game.Controller.resetGame();
                else this.restarting = true;
                return;
            }
            const step = Keys.direction(key);
            if (page === 'talents') {
                if (step) this.moveTalent(step[0], step[1]);
                else if (!e.repeat && Keys.isConfirm(key, e)) this.learnSelected();
                return;
            }
            if (page === 'settings') {
                if (step && step[1]) this.setting = Game.Settings.move(this.setting, step[1]);
                else if (step) Game.Settings.change(this.setting, step[0]);
                return;
            }
            if (page !== 'items') {
                if (step && step[0]) this.turnBy(step[0]);
                else if (page === 'fishing' && Keys.isConfirm(key, e)) Screens.open('tackle');
                return;
            }
            if (step) this.move(step[0], step[1]);
            else if (Keys.isConfirm(key, e)) this.use();
            else if (Keys.is(key, 'd')) this.drop();
            else if (key >= '1' && key <= '9') {
                const cell = key.charCodeAt(0) - '1'.charCodeAt(0);
                if (cell < Items.packItems(inventory()).length) {
                    this.cursor = {area: 'pack', cell};
                    this.use();
                }
            }
        },

        moveTalent(dx, dy) {
            const current = talentNodes.find(n => n.talent === this.talent);
            if (dx) {
                const row = talentNodes.filter(n => n.tier === current.tier);
                this.talent = row[Game.Util.clamp(row.indexOf(current) + dx, 0, row.length - 1)].talent;
            } else {
                // Follow the selected branch across sparse tiers.
                const tree = talentNodes.filter(n => n.tree === current.tree);
                let next = tree.filter(n => dy > 0
                    ? current.ranks.some(r => r.id === n.talent.parent || r.id === n.talent.alternate)
                    : n.ranks.some(r => r.id === current.talent.parent || r.id === current.talent.alternate));
                if (!next.length) next = tree.filter(n => n.tier === current.tier + dy);
                next.sort((a,b) => Math.abs(a.x-current.x) - Math.abs(b.x-current.x) || a.x-b.x);
                if (next.length) this.talent = next[0].talent;
            }
        },

        learnSelected() {
            const talent = Game.Combat.learnableRank(this.talent.id);
            if (talent) Screens.open('confirmTalent', {talent});
        },

        click(e) {
            if (this.page() !== 'talents' || Math.abs(this.yaw - this.turn * this.angle) > 1) return;
            const point = canvasPoint(e);
            const x = point.x - CX + PAGE_W / 2;
            const y = point.y - CY + PAGE_H / 2;
            const node = talentNodes.find(n => Math.abs(n.x - x) <= n.width / 2 && y >= n.y - 16 && y <= n.y + 31);
            if (node) this.talent = node.talent;
            else if (x >= 478 && x <= 628 && y >= 489 && y <= 527) this.learnSelected();
        },

        /** Move the cursor a square: around the pack, across to the gear and back. */
        move(dx, dy) {
            this.notice = null;
            const c = this.cursor;
            if (c.area === 'pack') {
                const n = this.capacity();
                const col = c.cell % PACK_COLS, row = Math.floor(c.cell / PACK_COLS);
                const rows = Math.ceil(n / PACK_COLS);
                if (dx < 0 && col === 0) {
                    this.cursor = {area: 'gear', slot: ['body', 'legs', 'feet'][Math.min(row, 2)]};
                    return;
                }
                const nc = Math.min(PACK_COLS - 1, col + dx), nr = (row + dy + rows) % rows;
                const cell = nr * PACK_COLS + nc;
                if (cell < n) c.cell = cell;
                return;
            }
            const [col, row] = DOLL[c.slot];
            if (dx > 0 && col === 0) c.slot = 'body';
            else if (dx > 0) {
                // Head and body to the pack's first row, legs to the second, feet to the third.
                const packRow = Math.min(Math.max(0, row - 1), Math.ceil(this.capacity() / PACK_COLS) - 1);
                this.cursor = {area: 'pack', cell: packRow * PACK_COLS};
            }
            else if (dx < 0 && col === 1 && row === 1) c.slot = 'hands';
            else if (dy) {
                const order = col === 0 ? ['hands'] : ['head', 'body', 'legs', 'feet'];
                const i = order.indexOf(c.slot);
                c.slot = order[(i + dy + order.length) % order.length];
            }
        },

        /**
         * Use the item under the cursor. Gear going on or off keeps the menu
         * open, to see it move; anything else closes it, unless it opened
         * something (casting, a notice, sleep) or couldn't be used: then
         * why shows under it (it's in the HUD updates as well).
         */
        use() {
            const picked = this.selected();
            if (!picked) return;
            const messages = Game.world.messages;
            const lastBefore = messages[messages.length - 1];
            this.notice = null;
            const wearing = !!picked.item.slot;
            if (Items.useInventoryItem(picked.index)) {
                if (wearing) this.selectIndex(inventory().items.indexOf(picked.item));
                else Screens.close(this);
                Game.Turn.process();
            } else {
                const newest = messages[messages.length - 1];
                if (newest && newest !== lastBefore) this.notice = {text: newest.text, index: picked.index};
            }
        },

        drop() {
            const picked = this.selected();
            if (picked && Items.dropInventoryItem(picked.index)) {
                Screens.close(this);
                Game.Turn.process();
            }
        },

        render(context) {
            renderMenu(this, context);
        }
    });

    // --- The room ---

    // Wall k faces you when the room is turned k walls round: its normal
    // (pointing out, away from you) and the direction along it to the right.
    function renderMenu(screen, screenCtx) {
        const HALF = Math.tan(Math.PI / screen.pages.length);
        const FOCAL = PAGE_W / 2 / HALF, WALL_H = 2 * HALF * PAGE_H / PAGE_W;
        const canvas = screenCtx.canvas;
        const yaw = screen.yaw * Math.PI / 180;
        const fx = Math.sin(yaw), fz = Math.cos(yaw);   // straight ahead
        const facing = screen.wrap(screen.turn);
        const atRest = screen.yaw === screen.turn * screen.angle;

        // Draw the pages that can be seen (any not turned right away from you).
        const visible = screen.walls.map(w => w.nx * fx + w.nz * fz > -0.3);
        screen.pages.forEach((page, k) => {
            if (!visible[k]) return;
            const c = pageCanvas(k);
            if (!c) return;
            ctx = c.getContext('2d');
            ctx.save();
            ctx.textBaseline = 'top';
            ctx.clearRect(0, 0, PAGE_W, PAGE_H);
            renderPageFrame(page);
            page.draw(screen);
            ctx.restore();
        });

        ctx = screenCtx;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.82)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;

        // Facing a page squarely, it's drawn as it is, crisp; the walls
        // either side (and everything, mid-turn) a sliver at a time.
        if (atRest && canvases[facing]) ctx.drawImage(canvases[facing], CX - PAGE_W / 2, CY - PAGE_H / 2);
        const cos = Math.cos(yaw), sin = Math.sin(yaw);
        // The ray through screen column x, turned with the room (its depth straight ahead is 1).
        const ray = x => {
            const d = (x - CX) / FOCAL;
            return [d * cos + sin, -d * sin + cos];
        };
        screen.walls.forEach((w, k) => {
            if (!visible[k] || !canvases[k] || (atRest && k === facing)) return;
            const src = canvases[k];
            const shade = 0.42 * (1 - Math.max(0, w.nx * fx + w.nz * fz));
            for (let x = 0; x < canvas.width; x += STRIP) {
                const [ax, az] = ray(x), [bx, bz] = ray(x + STRIP), [mx, mz] = ray(x + STRIP / 2);
                const da = ax * w.nx + az * w.nz, db = bx * w.nx + bz * w.nz, dm = mx * w.nx + mz * w.nz;
                if (da <= 0.01 || db <= 0.01) continue;
                // Where along the wall the strip's edges land (0 left, 1 right).
                let u0 = ((ax * w.rx + az * w.rz) / da / HALF + 1) / 2;
                let u1 = ((bx * w.rx + bz * w.rz) / db / HALF + 1) / 2;
                if (u1 <= 0 || u0 >= 1) continue;
                let x0 = x, x1 = x + STRIP;
                if (u0 < 0) { x0 += (x1 - x0) * (0 - u0) / (u1 - u0); u0 = 0; }
                if (u1 > 1) { x1 -= (x1 - x0) * (u1 - 1) / (u1 - u0); u1 = 1; }
                const depth = 1 / dm;
                const h = WALL_H * FOCAL / depth;
                const top = CY - h / 2;
                ctx.drawImage(src, u0 * PAGE_W, 0, Math.max(0.5, (u1 - u0) * PAGE_W), PAGE_H, x0, top, x1 - x0, h);
                if (shade > 0.01) {
                    ctx.fillStyle = 'rgba(0,0,8,' + shade.toFixed(3) + ')';
                    ctx.fillRect(x0, top, x1 - x0, h);
                }
            }
        });

        renderOverlay(screen, canvas);
        ctx.restore();
    }

    function pageCanvas(k) {
        if (!canvases[k]) {
            if (typeof document === 'undefined') return null;
            const c = document.createElement('canvas');
            c.width = PAGE_W;
            c.height = PAGE_H;
            canvases[k] = c;
        }
        return canvases[k];
    }

    // Off the walls: the pages either side named at the top, with the keys
    // to turn to them, and a dot for each page; the keys at the bottom.
    function renderOverlay(screen, canvas) {
        ctx.textBaseline = 'top';
        const facing = screen.wrap(screen.turn);
        text(Game.controlHint('< Q  ', '') + screen.pages[screen.wrap(facing - 1)].title, 18, 18, '#99a', 15);
        text(screen.pages[screen.wrap(facing + 1)].title + Game.controlHint('  E >', '  >'), canvas.width - 18, 18, '#99a', 15, 'right');
        screen.pages.forEach((page, i) => {
            ctx.fillStyle = i === facing ? '#ffe066' : '#445';
            ctx.beginPath();
            ctx.arc(CX + (i - (screen.pages.length - 1) / 2) * 18, 27, i === facing ? 5 : 4, 0, Math.PI * 2);
            ctx.fill();
        });
        const page = screen.page();
        let keys;
        if (Game.handheld()) {
            const action = page === 'items' ? 'A: use/wear   '
                : page === 'talents' ? 'Stick: choose   A: learn   '
                : page === 'fishing' ? (Game.Tackle.owned() ? 'A: tackle box   ' : 'A: rigs / bait   ')
                : page === 'settings' ? 'Stick: choose and change   ' : '';
            keys = action + 'Select: next page   B: close';
        } else {
            keys = screen.restarting ? 'Press R again to restart, any other key to keep playing'
                : page === 'items' ? 'Enter: use/wear   D: drop   ' + (Game.Tackle.owned() ? 'T: tackle   ' : '') + 'Q/E: turn   Esc: close'
                : page === 'fishing' ? (Game.Tackle.owned() ? 'Enter: tackle box   ' : 'Enter: rigs / bait   ') + 'Left/Right: turn   Esc: close'
                : page === 'status' ? 'Left/Right: turn   R: restart   Esc: close'
                : page === 'talents' ? 'Arrows: choose   Enter: learn   Q/E: turn   Esc: close'
                : page === 'settings' ? 'Up/Down: choose   Left/Right: change   Q/E: turn   Esc: close'
                : 'Left/Right: turn   Esc: close';
        }
        text(keys, canvas.width / 2, 672, screen.restarting ? '#f88' : '#aab', 15, 'center', canvas.width - 40);
    }

    // --- Drawing a page ---

    // Text at (x, y); squeezed to maxWidth if given and it would run wider.
    function text(str, x, y, color, px, align = 'left', maxWidth) {
        ctx.font = font(px);
        ctx.fillStyle = color;
        ctx.textAlign = align;
        if (maxWidth) ctx.fillText(str, x, y, maxWidth);
        else ctx.fillText(str, x, y);
    }

    function heading(str, x, y) {
        text(str, x, y, '#88f', 15);
    }

    function divider(y, x0 = 16, x1 = PAGE_W - 16) {
        ctx.strokeStyle = 'rgba(120,140,255,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0, y + 0.5);
        ctx.lineTo(x1, y + 0.5);
        ctx.stroke();
    }

    // A text line cut short with … to fit `w`.
    function fit(str, w, px) {
        ctx.font = font(px);
        let s = str;
        while (s.length > 1 && ctx.measureText(s).width > w) s = s.slice(0, -2) + '…';
        return s;
    }

    // The page itself: a panel with its title across the top.
    function renderPageFrame(page) {
        Game.Draw.panel(ctx, 1, 1, PAGE_W - 2, PAGE_H - 2, 'rgba(16,16,34,1)', '#88f');
        ctx.strokeStyle = 'rgba(136,136,255,0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(7.5, 7.5, PAGE_W - 15, PAGE_H - 15);
        if (page.id === 'time') return;
        text(page.title, 28, 20, '#ff6', 26);
        divider(60);
    }

    // ===== TALENTS =====

    // Twelve-pixel emblems, from deep shadow (1) to a bright edge (3).
    const emblems = {
        bash: ['.....33.....','..33322333..','.3222332221.','.3212332121.','.3212332121.','.3212332121.','..32233221..','..32233221..','...322221...','....3221....','.....31.....','............'],
        cheapShot: ['..........33','.........332','........332.','.......332..','......332...','..3..332....','..23332.....','...232......','...1232.....','..22..21....','.31.........','31..........'],
        firebolt: ['..........3.','........322.','......3221..','.....3221.2.','...22221.2..','..2332221...','.23333221...','.2333221....','.222221.....','..1111......','............','............'],
        slam: ['.3....3...3.','..2...2..2..','...1....1...','....33333...','..333222233.','..322222221.','..322222221.','...3222221..','....32221...','..2..321..2.','.3....1....3','............'],
        bulwark: ['............','.33..33..33.','.32..32..32.','.3333333332.','.2221222121.','.3333333332.','.2122212221.','.3333333332.','.2221331221.','.2221..1221.','33331..13333','............'],
        ambush: ['3..........3','33........33','.33......33.','..32....23..','...32..23...','....3223....','....2332....','..332..233..','...12..21...','..22....22..','.31......13.','............'],
        precision: ['.....33.....','...222222...','..21.33.12..','.21......12.','.2...33...2.','333.3223.333','333.3223.333','.2...33...2.','.21......12.','..21.33.12..','...222222...','.....33.....'],
        sear: ['......2.....','.....22.....','.....322..2.','..2.3322.22.','..223322222.','.2223332221.','.2233333221.','.2233333221.','..22333221..','...223221...','....1111....','............'],
        flashpoint: ['.....3......','..2..3...2..','...223..2...','....2322....','..2223322...','333333333333','..2233322...','....2322....','...2.32.2...','..2..3...2..','.....3......','............']
    };

    // Compact pixel silhouettes for the deeper tiers.
    const marks = {
        riposte: ['.....33','....32.','.3.32..','.232...','..23...','.2..22.','3......'],
        secondWind: ['.......','.333.33','...22.2','3333.22','..2222.','.22....','.......'],
        pummel: ['.3.3.3.','.222222','3222222','3222221','.22221.','..211..','..211..'],
        shieldWall: ['33.3.33','2233322','2221222','3333333','2122212','3333333','2211122'],
        executioner: ['...333.','...2233','..2.222','.2...21','32.....','2......','.......'],
        lastStand: ['.33.33.','3223222','322.222','.22222.','..222..','...2...','...3...'],
        unbroken: ['3.....3','32.3.23','3223223','.33333.','.22222.','..323..','...3...'],
        poisonBlade: ['.....33','....32.','...32..','.332..2','..23.22','.21...2','31.....'],
        sidestep: ['..33...','..23..3','..22.32','.32.32.','32..2..','....222','....333'],
        twist: ['..3333.','.32...3','..2...2','...2.2.','....3..','..32.3.','.3.....'],
        countercut: ['33....3','.23..32','..2332.','...33..','..32.3.','.32...3','33.....'],
        quickdraw: ['....333','...322.','33.22..','..32...','3323...','.2..2..','3......'],
        feint: ['.33333.','32...23','....23.','.3332..','.32....','..2....','.......'],
        vanish: ['..333..','.32223.','3211123','32.3.23','.22122.','..2.2..','.2...2.'],
        ignite: ['...3...','..32.2.','.23222.','2233322','2233321','.22221.','..111..'],
        frostNova: ['3..3..3','.32323.','..333..','3332333','..333..','.32323.','3..3..3'],
        wildfire: ['.3...2.','.32.32.','232.232','2322322','2332332','.22222.','..111..'],
        shatter: ['..3.3..','.32..32','322.222','.32.22.','..2..2.','.3..2..','....1..'],
        combustion: ['.3...3.','..2.2..','3223223','.23332.','3223223','..2.2..','.3...3.'],
        coldSnap: ['3...3..','.3..32.','333..32','.3..32.','3..32..','..32...','..3....'],
        meteor: ['.....33','...332.','..322.2','.23322.','322322.','322221.','.2111..']
    };

    function drawTalentNode(node, selected) {
        const {talent, x, y, tree} = node;
        const count = rankCount(node.ranks), learned = count > 0;
        const accent = treeColors[tree];
        ctx.fillStyle = '#080b12';
        ctx.fillRect(x - 15, y - 15, 30, 30);
        ctx.strokeStyle = learned ? '#ffda75' : '#fff';
        ctx.lineWidth = learned ? 3 : 2;
        ctx.strokeRect(x - 14, y - 14, 28, 28);
        const palette = learned ? ['', ['#824621', '#435a32', '#37527b'][tree], accent, '#fff4d8']
            : ['', '#393939', '#696969', '#a1a1a1'];
        const pixels = emblems[talent.id] || marks[talent.id];
        const scale = pixels.length === 12 ? 2 : 3;
        const half = Math.floor(pixels.length * scale / 2);
        pixels.forEach((row, j) => {
            for (let i = 0; i < row.length; i++) {
                if (row[i] === '.') continue;
                ctx.fillStyle = palette[row[i]];
                ctx.fillRect(x - half + i * scale, y - half + j * scale, scale, scale);
            }
        });
        if (selected) {
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.moveTo(x - 24, y - 4);
            ctx.lineTo(x - 18, y);
            ctx.lineTo(x - 24, y + 4);
            ctx.fill();
        }
        if (node.ranks.length > 1) {
            ctx.fillStyle = '#10141e';
            ctx.fillRect(x+8, y+3, 23, 13);
            text(count + '/' + node.ranks.length, x+19, y+3, learned ? '#ffe193' : '#c1c4ce', 11, 'center');
        }
        text(talent.name, x, y + 17, learned ? '#ffe193' : selected ? '#fff' : '#c1c4ce', 13, 'center', node.width);
    }

    function renderTalentsPage(screen) {
        const points = Game.Combat.talentPoints();
        const dashOffset = reducedMotion?.matches ? 0 : -(Date.now() % 1200) / 150;
        text(points + (points === 1 ? ' point available' : ' points available'), 628, 25, '#ffe193', 18, 'right');
        roots.forEach((root, i) => {
            const x = treeCenters[i], accent = treeColors[i];
            const bg = ctx.createLinearGradient(0, 74, 0, 365);
            bg.addColorStop(0, ['#362722', '#243329', '#222e42'][i]);
            bg.addColorStop(1, '#141722');
            ctx.fillStyle = bg;
            ctx.fillRect(x - 100, 68, 200, 332);
            ctx.fillStyle = accent;
            ctx.fillRect(x - 100, 68, 200, 2);
            const nodes = talentNodes.filter(n => n.tree === i);
            const count = Game.Combat.spentInTree(root);
            text(root.tree.toUpperCase() + '  ' + count + '/10', x, 75, accent, 17, 'center');
            for (const n of nodes) {
                const owned = Game.state.talents.includes(n.talent.id);
                const available = !owned && points > 0 && Game.Combat.unlocked(n.talent);
                for (const p of nodes) {
                    const prerequisite = p.ranks.find(r => r.id === n.talent.parent || r.id === n.talent.alternate);
                    if (!prerequisite) continue;
                    const connected = Game.state.talents.includes(prerequisite.id);
                    const dashed = available && connected;
                    ctx.save();
                    ctx.strokeStyle = connected && owned ? accent : dashed ? '#aaa' : '#515665';
                    if (dashed) {
                        ctx.setLineDash([4, 4]);
                        ctx.lineDashOffset = dashOffset;
                    }
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(p.x, p.y + 31);
                    const bend = Math.round((p.y + 31 + n.y - 19) / 2);
                    ctx.lineTo(p.x, bend);
                    ctx.lineTo(n.x, bend);
                    ctx.lineTo(n.x, n.y - 15);
                    ctx.stroke();
                    ctx.restore();
                }
            }
        });
        talentNodes.forEach(node => drawTalentNode(node, screen.talent === node.talent));

        const t = screen.talent;
        const ranks = Game.Combat.ranksOf(t.id);
        const count = rankCount(ranks), learned = count === ranks.length;
        const next = ranks[count] || ranks[ranks.length - 1];
        const locked = !learned && !Game.Combat.unlocked(next);
        const status = learned ? 'Learned' : locked ? 'Locked' : points ? (count ? 'Upgrade · 1 point' : 'Learn · 1 point') : 'Needs 1 point';
        const available = !learned && !locked && points > 0;
        divider(405);
        text(t.name + (ranks.length > 1 ? '  ' + count + '/' + ranks.length : ''), 32, 410, '#fff0c3', 24);
        text(t.parent && !t.action ? 'Passive upgrade' : 'Battle ability', 628, 416, '#aab2c4', 15, 'right');
        if (locked) {
            const parents = [next.parent,next.alternate].filter(Boolean).map(id => {
                const group = Game.Combat.ranksOf(id);
                return group[0].name + (group.length > 1 ? ' ' + (group.findIndex(r => r.id === id) + 1) + '/' + group.length : '');
            });
            text('Requires ' + (next.alternate ? '5 tree points and ' : '') + parents.join(' or '), 32, 502, '#d2c5ac', 14, 'left', 436);
        }
        ctx.font = font(16);
        const rankName = next === t ? '' : next.name + '. ';
        const effect = (ranks.length > 1 ? 'Rank ' + (ranks.indexOf(next) + 1) + ' · ' + rankName : '') + next.desc;
        Game.Draw.wrapLines(ctx, effect, 596).forEach((line, i) =>
            text(line, 32, 438 + i * 18, '#e1e3ed', 16));
        ctx.fillStyle = available ? '#584622' : '#252836';
        ctx.fillRect(478, 489, 150, 38);
        text(status, 553, 501, available ? '#ffe698' : '#c1c5ce', 15, 'center', 138);
    }

    // ===== SETTINGS =====

    function renderSettingsPage(screen) {
        ctx.save();
        Game.Settings.draw(ctx, 44, 96, PAGE_W - 88, screen.setting);
        ctx.restore();
    }

    // ===== HEALTH & STATS =====

    function renderStatusPage() {
        const playerEid = Game.world.playerEid;
        const x = 28, right = PAGE_W - 28;
        // The hero's portrait, framed.
        const P = 128, py = 76;
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.fillRect(x, py, P, P);
        const portrait = Game.Draw.sprite('heroPortrait');
        if (portrait) {
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(portrait, x, py, P, P);
            ctx.restore();
        } else {
            ctx.save();
            ctx.textBaseline = 'middle';
            text('@', x + P / 2, py + P / 2, '#fff', 60, 'center');
            ctx.restore();
        }
        ctx.strokeStyle = '#667';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, py + 1, P - 2, P - 2);
        renderStats(playerEid, x + P + 24, py, right - (x + P + 24));

        divider(226);
        renderCondition(playerEid, x, 240, right - x);

        divider(392);
        renderEffects(playerEid, x, 402, right - x);
    }

    // What a stage of tiredness, hunger, body heat or wetness does to you, in short.
    const pct = m => '+' + Math.round((m - 1) * 100) + '%';
    function conditionEffects(playerEid) {
        const H = Game.HUD.STAGE_COLORS;
        const out = [];
        const add = (stage, colors, parts) => {
            if (stage.tag) out.push({name: stageWord(stage), detail: parts.filter(Boolean).join(', ') || 'no effect yet',
                color: colors[stage.key] || '#f88'});
        };
        const tired = Game.Tiredness.stage();
        add(tired, H.tired, [
            tired.step > 1 && tired.step + 'x slower steps',
            tired.vision && '-' + tired.vision + ' sight in dark',
            tired.key === 'exhausted' && 'dozing off'
        ]);
        const hunger = Game.Hunger.stage();
        add(hunger, H.hunger, [
            hunger.strength && '-' + hunger.strength + ' STR',
            hunger.sleepHeal < 1 && (hunger.sleepHeal > 0 ? 'half sleep healing' : 'no sleep healing'),
            hunger.tiring > 1 && 'tiring ' + pct(hunger.tiring),
            hunger.key === 'starving' && 'losing HP'
        ]);
        const heat = Game.BodyHeat.stage();
        add(heat, H.heat, [
            heat.strength && '-' + heat.strength + ' STR',
            heat.hunger > 1 && 'hunger ' + pct(heat.hunger),
            heat.tiring > 1 && 'tiring ' + pct(heat.tiring),
            heat.hurtMinutes && 'losing HP'
        ]);
        const wet = Game.BodyHeat.wetStage();
        add(wet, H.wet, [
            'chills you',
            wet.hunger && 'hunger ' + pct(wet.hunger),
            wet.tiring && 'tiring +' + Math.round(wet.tiring * 100) + '%'
        ]);
        return out;
    }

    // Everything on you: each condition on a line of its own, in its colour,
    // with what it does; then the potions and the like (all buffs), with the
    // turns they have left, run together.
    function renderEffects(playerEid, x, y, w) {
        heading('EFFECTS', x, y);
        const conds = conditionEffects(playerEid);
        const buffs = Game.Effects.labels(playerEid);
        const top = y + 22, ROW = 17, ROWS = 6, PX = 14, NAME_W = 118;
        if (!conds.length && !buffs.length) {
            text('None right now.', x, top, '#667', 16);
            return;
        }
        conds.forEach((c, i) => {
            text(c.name, x, top + i * ROW, c.color, PX);
            text(fit(c.detail, w - NAME_W, PX), x + NAME_W, top + i * ROW, '#aab', PX);
        });
        // The buffs, as many to a line as fit, never split.
        ctx.font = font(PX);
        const lines = [];
        for (const b of buffs) {
            const last = lines.length - 1;
            if (last >= 0 && ctx.measureText(lines[last] + '   ' + b).width <= w) lines[last] += '   ' + b;
            else lines.push(b);
        }
        lines.slice(0, ROWS - conds.length)
            .forEach((line, i) => text(line, x, top + (conds.length + i) * ROW, '#8f8', PX));
    }

    function renderStats(playerEid, x, y, w) {
        const prog = Game.ECS.getComponent(playerEid, 'progress');
        const base = Game.ECS.getComponent(playerEid, 'stats') || {};
        if (prog) {
            text('Level ' + prog.level, x, y, '#fff', 24);
            text(prog.xp + '/' + prog.next + ' XP', x + w, y + 6, '#88f', 15, 'right');
            const share = Math.min(1, prog.xp / Math.max(1, prog.next));
            ctx.fillStyle = '#223';
            ctx.fillRect(x, y + 34, w, 8);
            ctx.fillStyle = '#48f';
            ctx.fillRect(x, y + 34, Math.round(w * share), 8);
        }
        // Each stat as it is now; when effects, hunger or the cold change it, by how much.
        const STATS = [['Strength', 'strength'], ['Agility', 'agility'], ['Accuracy', 'accuracy'], ['Evasion', 'evasion']];
        STATS.forEach(([label, key], i) => {
            const sx = x + i * (w / 4), sy = y + 60;
            const now = Game.Effects.stat(playerEid, key);
            const diff = base[key] !== undefined ? now - base[key] : 0;
            text(label, sx, sy, '#aab', 15);
            text(String(now), sx, sy + 20, diff < 0 ? '#f88' : diff > 0 ? '#8f8' : '#fff', 22);
            if (diff) {
                ctx.font = font(22);
                const nw = ctx.measureText(String(now)).width;
                text('(' + (diff > 0 ? '+' : '') + diff + ')', sx + nw + 6, sy + 25, diff < 0 ? '#c66' : '#6c6', 14);
            }
        });
        text('Gold', x, y + 114, '#aab', 16);
        text(String(Game.state.playerGold || 0), x + 52, y + 112, '#fc0', 20);
        text('Turn ' + Game.state.turnCount, x + w, y + 114, '#778', 15, 'right');
    }

    // A meter: label, bar (filled to `share` in `color`, with marks at
    // `ticks`, shares where the stages change), the stage in its colour.
    const LABEL_W = 86, WORD_W = 140, BAR_H = 16;
    function meter(x, y, w, label, share, color, word, wordColor, ticks = []) {
        const bx = x + LABEL_W, bw = w - LABEL_W - WORD_W;
        text(label, x, y, '#aab', 17);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fillRect(bx, y + 2, bw, BAR_H);
        ctx.fillStyle = color;
        ctx.fillRect(bx, y + 2, Math.round(bw * Math.max(0, Math.min(1, share))), BAR_H);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        for (const t of ticks) ctx.fillRect(Math.round(bx + bw * t), y + 2, 1, BAR_H);
        ctx.strokeStyle = '#556';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, y + 2.5, bw - 1, BAR_H - 1);
        text(word, x + w, y, wordColor, 17, 'right');
    }

    const stageWord = (stage, fallback) => stage.tag ? stage.tag[0] + stage.tag.slice(1).toLowerCase() : fallback;

    function renderCondition(playerEid, x, y, w) {
        heading('CONDITION', x, y);
        const H = Game.HUD.STAGE_COLORS;
        const row = i => y + 28 + i * 24;

        const hp = Game.ECS.getComponent(playerEid, 'health');
        const maxHp = Game.Effects.maxHp(playerEid);
        const hpShare = hp && maxHp ? hp.hp / maxHp : 0;
        const hpColor = hpShare > 0.6 ? '#4a4' : hpShare > 0.3 ? '#aa4' : '#a44';
        meter(x, row(0), w, 'Health', hpShare, hpColor, hp ? hp.hp + '/' + maxHp : '-', hpColor);

        // Energy and food fill up when you're rested and fed, like health.
        const tired = Game.Tiredness.stage();
        const tiredColor = H.tired[tired.key] || '#6c8';
        meter(x, row(1), w, 'Energy', 1 - Game.Tiredness.level() / 100, tired.tag ? tiredColor : '#6c8',
            stageWord(tired, 'Rested'), tired.tag ? tiredColor : '#9b9', Game.Tiredness.STAGES.slice(1).map(s => 1 - s.from / 100));

        const hunger = Game.Hunger.stage();
        const hungerColor = H.hunger[hunger.key] || '#c96';
        meter(x, row(2), w, 'Food', 1 - Game.Hunger.level() / 100, hunger.tag ? hungerColor : '#c96',
            stageWord(hunger, 'Fed'), hunger.tag ? hungerColor : '#9b9', Game.Hunger.STAGES.slice(1).map(s => 1 - s.from / 100));

        renderWarmth(x, row(3), w);

        const wet = Game.BodyHeat.wetStage();
        meter(x, row(4), w, 'Wet', Game.BodyHeat.wet() / 100, H.wet[wet.key] || '#7cc',
            stageWord(wet, 'Dry'), wet.tag ? H.wet[wet.key] : '#9b9', Game.BodyHeat.WET_STAGES.slice(1).map(s => s.from / 100));
    }

    // Warmth: comfortable in the middle, cold filling out to the left in
    // blue and hot to the right in orange.
    function renderWarmth(x, y, w) {
        const H = Game.HUD.STAGE_COLORS;
        const bx = x + LABEL_W, bw = w - LABEL_W - WORD_W, bh = BAR_H, mid = bx + bw / 2;
        const level = Math.max(-100, Math.min(100, Game.BodyHeat.level()));
        const stage = Game.BodyHeat.stage();
        const color = H.heat[stage.key] || (level < 0 ? '#9cf' : '#ec6');
        text('Warmth', x, y, '#aab', 17);
        const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
        g.addColorStop(0, 'rgba(90,140,255,0.16)');
        g.addColorStop(0.5, 'rgba(255,255,255,0.05)');
        g.addColorStop(1, 'rgba(255,140,60,0.16)');
        ctx.fillStyle = g;
        ctx.fillRect(bx, y + 2, bw, bh);
        const len = Math.round(bw / 2 * Math.abs(level) / 100);
        ctx.fillStyle = stage.tag ? color : (level < 0 ? '#8ad' : '#db8');
        ctx.fillRect(level < 0 ? mid - len : mid, y + 2, len, bh);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        for (const from of Game.BodyHeat.COLD.slice(1).map(s => s.from)) {
            ctx.fillRect(Math.round(mid - bw / 2 * from / 100), y + 2, 1, bh);
            ctx.fillRect(Math.round(mid + bw / 2 * from / 100), y + 2, 1, bh);
        }
        ctx.fillStyle = '#ccd';
        ctx.fillRect(Math.round(mid), y, 1, bh + 4);
        ctx.strokeStyle = '#556';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, y + 2.5, bw - 1, bh - 1);
        text(stageWord(stage, 'Comfortable'), x + w, y, stage.tag ? color : '#9b9', 17, 'right');
    }

    // ===== TIME & WEATHER =====

    const hhmm = m => {
        if (m === null || m === undefined) return '--:--';
        const r = Math.round(m) % 1440;
        return String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
    };

    function renderTimePage() {
        const x = 28, right = PAGE_W - 28;
        const C = Game.Clock;
        const day = C.phase() === 'day';

        // The time, big, and beside it the date and where you are.
        text(C.text(), x, 18, day ? 'rgb(255,218,128)' : 'rgb(142,170,255)', 54, 'left', 196);
        const dx = x + 217;
        text(C.dateText(), dx, 22, '#e0e2ed', 24, 'left', right - dx - 82);
        const area = {
            overworld: 'The overworld',
            forest: 'The forest, level ' + Game.Areas.depth(),
            shore: 'The shore',
            cottage: 'The cottage',
            dungeon: 'Dungeon floor ' + Game.state.floor
        }[Game.Areas.where()] || '';
        text(area, dx, 54, '#b3b8cb', 19, 'left', right - dx - 82);

        Game.HUD.drawMoon(ctx, right - 30, 48, 29, C.moonPhase(), 1);

        renderDayBar(x, 87, right - x);
        divider(162);
        renderWeather(x, 173, right - x);
        divider(275);
        renderForecast(x, 285, right - x);
    }

    // The day from midnight to midnight: night blue, day gold, twilight
    // between, sunrise and sunset marked, and a marker at now.
    function renderDayBar(x, y, w) {
        const C = Game.Clock;
        const {sunrise, sunset} = C.solarDay();
        const bh = 18, barY = y + 26;
        const at = m => x + w * m / 1440;
        const g = ctx.createLinearGradient(x, 0, x + w, 0);
        const night = '#1a2250', dayCol = '#d9b65a', dusk = '#b0605a';
        if (sunrise === null || sunset === null) {
            const up = C.solarDay().noonAltitude > 0;
            g.addColorStop(0, up ? dayCol : night);
            g.addColorStop(1, up ? dayCol : night);
        } else {
            const s = m => Math.max(0, Math.min(1, m / 1440));
            g.addColorStop(0, night);
            g.addColorStop(s(sunrise - 50), night);
            g.addColorStop(s(sunrise), dusk);
            g.addColorStop(s(sunrise + 50), dayCol);
            g.addColorStop(s(sunset - 50), dayCol);
            g.addColorStop(s(sunset), dusk);
            g.addColorStop(s(sunset + 50), night);
            g.addColorStop(1, night);
        }
        ctx.fillStyle = g;
        ctx.fillRect(x, barY, w, bh);
        ctx.strokeStyle = '#556';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, barY + 0.5, w - 1, bh - 1);
        // The hours, every six.
        for (let hr = 0; hr <= 24; hr += 6) {
            const hx = Math.round(at(hr * 60));
            ctx.fillStyle = 'rgba(255,255,255,0.25)';
            ctx.fillRect(Math.min(hx, x + w - 1), barY + bh, 1, 4);
            text(String(hr).padStart(2, '0'), Math.min(Math.max(hx, x + 10), x + w - 10), barY + bh + 5, '#a4abc0', 16, 'center');
        }
        text('Sunrise ' + hhmm(sunrise), x, y, '#db8', 19);
        text('Sunset ' + hhmm(sunset), x + w, y, '#d98', 19, 'right');
        // Now: a bright tick through the bar.
        const nx = Math.round(at(C.minutes()));
        ctx.fillStyle = '#fff';
        ctx.fillRect(nx - 1, barY - 3, 3, bh + 7);
        ctx.beginPath();
        ctx.moveTo(nx - 6, barY - 5);
        ctx.lineTo(nx + 7, barY - 5);
        ctx.lineTo(nx + 0.5, barY + 2);
        ctx.fill();
    }

    const skyIcons = {Clear: 'clear', 'Partly cloudy': 'partly', 'Mostly cloudy': 'mostly', Overcast: 'overcast'};
    const skyKinds = new Set(Object.values(skyIcons));

    function renderWeather(x, y, w) {
        const W = Game.Weather;
        const c = W.conditions();
        const condition = W.label(), sky = skyIcons[condition];
        if (sky) {
            ctx.save();
            ctx.translate(x + 24, y + 31);
            ctx.scale(1.8, 1.8);
            weatherIcon(sky, 0, 0, Game.Clock.isNight(), false, Game.Clock.moonPhase());
            ctx.restore();
        } else {
            text(condition, x, y, '#fff', 19, 'left', 212);
        }
        text(Math.round(c.temp) + '°F', sky ? x + 55 : x, y + (sky ? 7 : 23), '#ffd9a0', 40, 'left', 155);
        const feels = Math.round(Game.BodyHeat.feelsLike());
        if (Math.abs(feels - c.temp) >= 3) text('feels like ' + feels + '°', x, y + 70, feels < c.temp ? '#9cf' : '#fb8', 18, 'left', 212);

        const rows = [
            ['Humidity', Math.round(c.humidity || 0) + '%'],
            ['Dew point', Math.round(c.dew) + '°F'],
            ['Pressure', c.pressure ? c.pressure.toFixed(0) + ' mb' : '-']
        ];
        rows.forEach(([label, value], i) => {
            const ry = y + 4 + i * 29;
            text(label, x + 226, ry, '#afb5ca', 19, 'left', 120);
            text(value, x + w - 126, ry, '#e6e8f2', 20, 'right', 119);
        });

        renderCompass(x + w - 41, y + 35, 33, c.windDir, c.wind);
    }

    // A compass rose with an arrow blowing the way the wind goes (from the
    // compass point it's named after, across to the other side).
    function renderCompass(cx, cy, r, from, speed) {
        ctx.save();
        ctx.strokeStyle = '#445';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.textBaseline = 'middle';
        [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([l, deg]) => {
            const a = deg * Math.PI / 180;
            text(l, cx + Math.sin(a) * (r - 9), cy - Math.cos(a) * (r - 9), l === 'N' ? '#f88' : '#a4abc0', 14, 'center');
        });
        if (speed >= 0.5) {
            const a = from * Math.PI / 180;
            const ux = Math.sin(a), uy = -Math.cos(a);   // towards where it comes from
            const len = r - 18;
            const tailX = cx + ux * len, tailY = cy + uy * len;
            const headX = cx - ux * len, headY = cy - uy * len;
            ctx.strokeStyle = '#9cf';
            ctx.fillStyle = '#9cf';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(tailX, tailY);
            ctx.lineTo(headX, headY);
            ctx.stroke();
            const px = -uy, py = ux;
            ctx.beginPath();
            ctx.moveTo(headX - ux * 2, headY - uy * 2);
            ctx.lineTo(headX + ux * 7 + px * 5, headY + uy * 7 + py * 5);
            ctx.lineTo(headX + ux * 7 - px * 5, headY + uy * 7 - py * 5);
            ctx.fill();
        } else {
            text('calm', cx, cy, '#889', 12, 'center');
        }
        ctx.restore();
        text('from ' + Game.WeatherSim.compass(from), cx, cy + r + 6, '#bbc0d2', 16, 'center');
    }

    // Each day has four periods. Fog and precipitation get a caption below
    // the icon and temperature. Past periods are faded.
    function renderForecast(x, y, w) {
        text('5-DAY FORECAST', x, y, '#abb2ff', 20);
        const days = Game.Weather.forecast(5);
        const labelW = 102, colW = (w - labelW) / days.length;
        const headY = y + 29, rowY = y + 54, rowH = 46;
        const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        Game.Weather.FORECAST_PERIODS.forEach((p, r) => {
            text(p.name, x, rowY + r * rowH + 12, '#c1c6d7', 17, 'left', labelW - 6);
        });
        days.forEach((d, i) => {
            const cx = x + labelW + i * colW;
            if (i % 2 === 0) {
                ctx.fillStyle = 'rgba(255,255,255,0.06)';
                ctx.fillRect(cx, headY - 3, colW, rowY - headY + 3 + rowH * d.periods.length);
            }
            const date = Game.Astro.date(d.day);
            text(i === 0 ? 'Today' : WEEKDAYS[date.weekday] + ' ' + MONTHS[date.month - 1] + ' ' + date.day, cx + colW / 2, headY, i === 0 ? '#ffe066' : '#c1c6d7', 17, 'center', colW - 8);
            d.periods.forEach((p, r) => {
                const cy = rowY + r * rowH;
                ctx.save();
                if (p.past) ctx.globalAlpha = 0.3;
                const caption = !skyKinds.has(p.kind);
                const middle = cy + (caption ? 12 : rowH / 2);
                weatherIcon(p.kind, cx + 20, middle, p.id === 'evening' || p.id === 'night', p.heavy);
                text(p.temp + '°', cx + colW - 8, middle - 12, tempColor(p.temp), 23, 'right', colW - 43);
                if (caption) text(p.word, cx + colW / 2, cy + 26, '#dde', 16, 'center', colW - 6);
                ctx.restore();
            });
        });
    }

    // Cold blue through mild white to hot orange.
    function tempColor(f) {
        return f < 20 ? '#8ab8ff' : f < 40 ? '#b8d4ff' : f < 65 ? '#e6e6ee' : f < 82 ? '#ffd9a0' : '#ffa070';
    }

    // A little picture of weather `kind` (see Game.Weather.FORECAST_WORDS),
    // about 24 pixels across, centred at (cx, cy); the moon for the sun by night.
    function weatherIcon(kind, cx, cy, night, heavy, phase = 0.18) {
        const sky = (dx, dy, r) => {
            if (night) Game.HUD.drawMoon(ctx, cx + dx, cy + dy, r, phase, 1);
            else sun(cx + dx, cy + dy, r);
        };
        const dark = '#7c8496', light = '#d4d8e2', grey = '#a4aab8';
        switch (kind) {
            case 'clear': sky(0, 0, 8); break;
            case 'partly': sky(-4, -4, 6); cloud(cx + 3, cy + 4, 9, light); break;
            case 'mostly': sky(-6, -6, 5); cloud(cx + 1, cy + 2, 11, light); break;
            case 'overcast': cloud(cx - 4, cy - 3, 8, dark); cloud(cx + 2, cy + 2, 10, grey); break;
            case 'fog':
                ctx.fillStyle = grey;
                for (let i = -1; i <= 1; i++) ctx.fillRect(cx - 10 + (i === 0 ? 3 : 0), cy + i * 6 - 1, 18, 2);
                break;
            case 'showers': sky(-6, -6, 5); cloud(cx + 1, cy, 10, light); drops(cx + 1, cy + 7, 2); break;
            case 'rain': cloud(cx, cy - 2, 11, heavy ? dark : grey); drops(cx, cy + 6, heavy ? 4 : 3); break;
            case 'flurries': sky(-6, -6, 5); cloud(cx + 1, cy, 10, light); flakes(cx + 1, cy + 8, 2); break;
            case 'snow': cloud(cx, cy - 2, 11, grey); flakes(cx, cy + 7, heavy ? 4 : 3); break;
            case 'mix': cloud(cx, cy - 2, 11, grey); drops(cx - 4, cy + 6, 1); flakes(cx + 4, cy + 8, 1); break;
            case 'storm':
                cloud(cx, cy - 3, 11, dark);
                ctx.fillStyle = '#ffd84a';
                ctx.beginPath();
                ctx.moveTo(cx + 1, cy + 1);
                ctx.lineTo(cx - 4, cy + 8);
                ctx.lineTo(cx, cy + 8);
                ctx.lineTo(cx - 2, cy + 14);
                ctx.lineTo(cx + 5, cy + 5);
                ctx.lineTo(cx + 1, cy + 5);
                ctx.lineTo(cx + 4, cy + 1);
                ctx.fill();
                break;
        }
    }

    function sun(cx, cy, r) {
        ctx.strokeStyle = '#ffd84a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            ctx.moveTo(cx + Math.cos(a) * (r + 2), cy + Math.sin(a) * (r + 2));
            ctx.lineTo(cx + Math.cos(a) * (r + 4.5), cy + Math.sin(a) * (r + 4.5));
        }
        ctx.stroke();
        ctx.fillStyle = '#ffd84a';
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
    }

    // A cloud `r` wide either side of cx, its flat bottom at cy + r / 2.
    function cloud(cx, cy, r, color) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx - r * 0.45, cy + r * 0.1, r * 0.4, 0, Math.PI * 2);
        ctx.arc(cx + r * 0.05, cy - r * 0.15, r * 0.52, 0, Math.PI * 2);
        ctx.arc(cx + r * 0.55, cy + r * 0.15, r * 0.36, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(cx - r * 0.45, cy + r * 0.1, r, r * 0.4);
    }

    function drops(cx, cy, n) {
        ctx.strokeStyle = '#6fb0ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const dx = cx + (i - (n - 1) / 2) * 5;
            ctx.moveTo(dx + 1.5, cy);
            ctx.lineTo(dx - 1, cy + 5);
        }
        ctx.stroke();
    }

    function flakes(cx, cy, n) {
        ctx.fillStyle = '#fff';
        for (let i = 0; i < n; i++) {
            const dx = cx + (i - (n - 1) / 2) * 6, dy = cy + (i % 2) * 3;
            ctx.fillRect(dx - 2, dy - 0.5, 4, 1);
            ctx.fillRect(dx - 0.5, dy - 2, 1, 4);
        }
    }

    // ===== ITEMS & GEAR =====

    function renderItemsPage(screen) {
        renderGear(screen);
        renderPack(screen);
    }

    // A square slot with the item's sprite or glyph, outlined under the cursor.
    function slot(x, y, size, item, selected) {
        ctx.fillStyle = selected ? 'rgba(70,70,140,0.9)' : 'rgba(0,0,0,0.35)';
        ctx.fillRect(x, y, size, size);
        ctx.strokeStyle = selected ? '#ffe066' : item ? '#667' : '#3a3a55';
        ctx.lineWidth = selected ? 2 : 1;
        ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
        if (item) {
            const image = Game.Draw.itemSprite(item);
            if (image) {
                ctx.save();
                ctx.imageSmoothingEnabled = false;
                const pad = Math.round(size * 0.14);
                ctx.drawImage(image, x + pad, y + pad, size - pad * 2, size - pad * 2);
                ctx.restore();
            } else {
                ctx.save();
                ctx.textBaseline = 'middle';
                text(item.glyph || '?', x + size / 2, y + size / 2 + 1, item.color || '#fff', Math.round(size * 0.55), 'center');
                ctx.restore();
            }
            // A stack: how many, in the bottom right corner.
            const count = Items.countOf(item);
            if (count > 1) {
                ctx.save();
                ctx.font = font(Math.max(11, Math.round(size * 0.3)));
                ctx.textAlign = 'right';
                ctx.textBaseline = 'alphabetic';
                ctx.lineWidth = 3;
                ctx.strokeStyle = '#000';
                ctx.strokeText(String(count), x + size - 3, y + size - 3);
                ctx.fillStyle = '#fff';
                ctx.fillText(String(count), x + size - 3, y + size - 3);
                ctx.restore();
            }
        }
    }

    function renderGear(screen) {
        heading('GEAR', GEAR_X, GEAR_Y - 26);
        const inv = inventory();
        const c = screen.cursor;
        for (const name of Object.keys(DOLL)) {
            const p = gearPos(name);
            slot(p.x, p.y, GEAR_CELL, Items.wornIn(inv, name), c.area === 'gear' && c.slot === name);
            text(name.toUpperCase(), p.x + GEAR_CELL / 2, p.y + GEAR_CELL + 2, '#ccd', 12, 'center');
        }
    }

    function renderPack(screen) {
        const inv = inventory();
        const items = Items.packItems(inv);
        const cap = inv ? inv.capacity : 0;
        heading('PACK  ' + items.length + '/' + cap, PACK_X, PACK_Y - 26);
        const c = screen.cursor;
        for (let i = 0; i < cap; i++) {
            const p = packPos(i);
            slot(p.x, p.y, PACK_CELL, items[i], c.area === 'pack' && c.cell === i);
        }
        const bottom = Math.max(gearPos('feet').y + GEAR_CELL + GEAR_LABEL_H, packPos(Math.max(0, cap - 1)).y + PACK_CELL);
        divider(bottom + 16);
        renderDetail(screen, GEAR_X, bottom + 32, PAGE_W - GEAR_X * 2);
    }

    // The item under the cursor: its name, what it is, and why it couldn't be used just now.
    function renderDetail(screen, x, y, w) {
        const picked = screen.selected();
        if (!picked) {
            const what = screen.cursor.area === 'gear' ? 'Nothing worn on your ' + screen.cursor.slot + '.' : 'Empty.';
            text(what, x, y, '#667', 16);
            return;
        }
        const item = picked.item;
        const name = Items.nameWithCount(item) + (Items.stackLimit(item) > 1 ? '  (stacks to ' + Items.stackLimit(item) + ')' : '');
        text(name, x, y, Game.Draw.rarityColor(item.rarity), 20);
        ctx.font = font(16);
        const notice = screen.notice && screen.notice.index === picked.index ? screen.notice.text : null;
        if (!notice) {
            Game.Draw.wrapLines(ctx, item.desc || 'No description.', w).slice(0, 4)
                .forEach((line, i) => text(line, x, y + 30 + i * 21, '#9cf', 16));
        } else {
            // In place of the description: why it couldn't be used.
            const nl = Game.Draw.wrapLines(ctx, notice, w - 16).slice(0, 4);
            const by = y + 30;
            ctx.fillStyle = 'rgba(90,60,10,0.9)';
            ctx.fillRect(x, by, w, 10 + nl.length * 21);
            ctx.strokeStyle = '#fc6';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, by + 0.5, w - 1, 10 + nl.length * 21 - 1);
            nl.forEach((line, i) => text(line, x + 8, by + 5 + i * 21, '#ffe9b0', 16));
        }
    }

    // ===== FISHING =====

    function renderFishingPage() {
        const x = 28, right = PAGE_W - 28;
        if (!Game.Fishing.pole()) {
            heading('GATHER BAIT', x, 70);
            text(Game.controlHint('Press Enter to dig for worms or net minnows.', 'Press A to dig for worms or net minnows.'), x, 99, '#8f8', 17);
            text('Worms: ' + Game.Tackle.count('bait', 'worm') + '     Minnows: ' + Game.Tackle.count('bait', 'minnow'), x, 126, '#cde', 16);
            text('The first dungeon dragon drops the fishing pole.', x, 165, '#aab', 15);
            return;
        }
        renderPole(x, 60);
        divider(144);
        renderTackle(x, 154);
        divider(256);
        const catchesY = 264;
        renderStringer(x, catchesY, right - x);
        divider(catchesY + 44);
        renderCatchLog(x, catchesY + 52, right - x);
    }

    // The fishing pole: its slot, and how to fish with it.
    function renderPole(x, y) {
        const pole = Game.Fishing.pole();
        heading('POLE', x, y);
        slot(x, y + 22, 46, pole, false);
        text(pole ? pole.name : 'Fishing Pole', x + 62, y + 26, '#fff', 17);
        const action = Game.Areas.where() === 'shore'
            ? Game.controlHint('F at the water to aim', 'A at the water to aim')
            : Game.controlHint('F beside water to enter the shore', 'A beside water to enter the shore');
        text(action, x + 62, y + 48, '#8f8', 15);
    }

    // The tackle box: the rig on the line, then a square for each bait and
    // lure with how many are left (the ones the rig uses outlined).
    function renderTackle(x, y) {
        const T = Game.Tackle;
        heading(T.owned() ? 'TACKLE BOX' : 'TACKLE', x, y);
        const rig = T.current();
        text('On the line: ', x + 140, y - 1, '#aab', 15);
        ctx.font = font(15);
        text(rig ? rig.name : '-', x + 140 + ctx.measureText('On the line: ').width, y - 2, '#ffe066', 16);
        const size = 50, gap = 18;
        const cells = Object.keys(T.BAIT).map(k => ({group: 'bait', id: k, name: T.BAIT[k].name, n: T.count('bait', k)}))
            .concat(Object.keys(T.LURES).map(k => ({group: 'lure', id: k, name: T.LURES[k].name, n: T.count('lure', k)})));
        let cx = x;
        cells.forEach((cell, i) => {
            if (i === Object.keys(T.BAIT).length) cx += 24;   // bait, then lures
            const used = rig && (rig.bait === cell.id || rig.lure === cell.id);
            const top = y + 26;
            ctx.fillStyle = 'rgba(0,0,0,0.35)';
            ctx.fillRect(cx, top, size, size);
            ctx.strokeStyle = used ? '#ffe066' : cell.n ? '#667' : '#3a3a55';
            ctx.lineWidth = used ? 2 : 1;
            ctx.strokeRect(cx + 0.5, top + 0.5, size - 1, size - 1);
            // Its icon (faded when there are none left), and how many in the corner.
            const icon = Game.Draw.sprite('lure.' + cell.id);
            ctx.save();
            if (icon) {
                ctx.imageSmoothingEnabled = false;
                ctx.globalAlpha = cell.n ? 1 : 0.3;
                ctx.drawImage(icon, cx + 2, top + 2, size - 4, size - 4);
                ctx.globalAlpha = 1;
                ctx.textBaseline = 'bottom';
                ctx.font = font(15);
                ctx.textAlign = 'right';
                ctx.lineWidth = 3;
                ctx.strokeStyle = 'rgba(0,0,0,0.85)';
                ctx.strokeText(String(cell.n), cx + size - 3, top + size - 1);
                text(String(cell.n), cx + size - 3, top + size - 1, cell.n ? '#fff' : '#778', 15, 'right');
            } else {
                ctx.textBaseline = 'middle';
                text(String(cell.n), cx + size / 2, top + size / 2 + 1, cell.n ? (cell.group === 'bait' ? '#cfa' : '#adf') : '#556', 20, 'center');
            }
            ctx.restore();
            const short = cell.name.replace('Topwater plugs', 'Topwater').replace('Crankbaits', 'Cranks');
            text(short, cx + size / 2, top + size + 6, cell.n ? '#aab' : '#556', 11, 'center', size + gap - 2);
            cx += size + gap;
        });
    }

    // What's on the stringer, and what's been kept today against the limits.
    function renderStringer(x, y, w) {
        const F = Game.Fishing;
        heading('STRINGER', x, y);
        const fish = F.stringerFish();
        const line = fish.length
            ? fish.map(f => (F.BY_ID[f.species] ? F.BY_ID[f.species].name : f.species) + ' ' + F.weightText(f.size.lb)).join(', ')
            : 'No current catches.';
        text(fit(line, w - 110, 16), x + 110, y - 1, fish.length ? '#dde' : '#667', 16);
        const kept = Game.FishingRules.todaysLimits();
        text(fit('Kept today: ' + (kept.length ? kept.join(', ') : 'none'), w, 15), x, y + 22, '#889', 15);
    }

    // Recorded catches, with the count and personal best for each species.
    function renderCatchLog(x, y, w) {
        const F = Game.Fishing;
        const log = Game.state.fishLog || {};
        const species = F.SPECIES.filter(sp => log[sp.id]);
        heading('CATCH LOG', x, y);
        if (!species.length) {
            text('No catches yet.', x, y + 22, '#889', 15);
            return;
        }
        const perCol = Math.ceil(species.length / 2);
        const colW = (w - 24) / 2, rowH = 19;
        species.forEach((sp, i) => {
            const e = log[sp.id];
            const rx = x + Math.floor(i / perCol) * (colW + 24), ry = y + 22 + (i % perCol) * rowH;
            const icon = Game.Draw.sprite('fish.' + sp.id);
            if (icon) {
                ctx.save();
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(icon, rx, ry - 1, 18, 18);
                ctx.restore();
            }
            text(fit(sp.name, colW - 150, 15), rx + 24, ry, Game.Draw.rarityColor(sp.rarity), 15);
            text('x' + e.caught, rx + colW - 96, ry, '#aab', 15, 'right');
            text(e.bestInches + ' in', rx + colW, ry, '#ffe066', 15, 'right');
        });
    }
})();
