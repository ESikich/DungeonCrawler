/** =========================
 *  The menu (Esc, or I): everything about the hero on one page.
 *
 *    CONDITION   meters for health, energy (tiredness), food (hunger),
 *                warmth (body heat, cold to the left, hot to the right)
 *                and wetness, each with its stage
 *    STATS       level and XP, STR/AGI/ACC/EVA (what's raising or lowering
 *                them in green or red), gold, effects
 *    GEAR        a slot each for head, body, hands, legs and feet: what's worn
 *    PACK        a square for each pack slot (worn gear doesn't take one),
 *                and the item under the cursor described beside it
 *    TACKLE BOX  the rig on the line, and the bait and lures in the box
 *
 *  The cursor moves over the gear slots and the pack. Enter uses the item
 *  under it (gear comes off, or goes on, and the menu stays open; anything
 *  else closes it, unless it couldn't be used: then why shows under it),
 *  D drops it, 1-9 use the pack square of that number, T opens the tackle
 *  box, R twice restarts. Esc (or I) closes it.
 *  ========================= */

(function() {
    'use strict';
    const Keys = Game.Keys;
    const Screens = Game.Screens;
    const Items = Game.Items;
    // Laid out in sizes from 10 up; drawn a little bigger, so the small ones are easy to read.
    const SIZE = {10: 12, 11: 12, 14: 15, 15: 16, 16: 16, 17: 17, 18: 18};
    const font = px => Game.font(SIZE[px] || px);
    let ctx = null;

    // --- Layout (the canvas is 800 x 700) ---

    const PANEL = {x: 16, y: 6, w: 768, h: 688};
    const PACK_COLS = 6;
    const PACK_CELL = 52, PACK_GAP = 6;
    const GEAR_CELL = 52, GEAR_GAP = 6;
    // The paper doll: column and row of each gear slot.
    const DOLL = {head: [1, 0], hands: [0, 1], body: [1, 1], legs: [1, 2], feet: [1, 3]};
    const Y = {condition: 78, gear: 258, tackle: 570, keys: 671};
    const GEAR_X = 112, PACK_X = 316;
    const gearPos = slot => ({x: GEAR_X + DOLL[slot][0] * (GEAR_CELL + GEAR_GAP), y: Y.gear + 26 + DOLL[slot][1] * (GEAR_CELL + GEAR_GAP)});
    const packPos = i => ({x: PACK_X + (i % PACK_COLS) * (PACK_CELL + PACK_GAP), y: Y.gear + 26 + Math.floor(i / PACK_COLS) * (PACK_CELL + PACK_GAP)});

    function inventory() {
        return Game.ECS.getComponent(Game.world.playerEid, 'inventory');
    }

    Screens.define('menu', {
        // cursor: {area: 'pack', cell} or {area: 'gear', slot}; notice: why
        // the item under the cursor couldn't be used, {text, index};
        // restarting: R was pressed once.
        create() {
            this.cursor = {area: 'pack', cell: 0};
            this.notice = null;
            this.restarting = false;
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
            const step = Keys.direction(key);
            if (step) this.move(step[0], step[1]);
            else if (Keys.isConfirm(key, e)) this.use();
            else if (Keys.is(key, 'd')) this.drop();
            else if (Keys.is(key, 't')) { if (Game.Tackle.owned()) Screens.open('tackle'); }
            else if (Keys.is(key, 'r')) {
                if (this.restarting) Game.Controller.resetGame();
                else this.restarting = true;
            } else if (key >= '1' && key <= '9') {
                const cell = key.charCodeAt(0) - '1'.charCodeAt(0);
                if (cell < Items.packItems(inventory()).length) {
                    this.cursor = {area: 'pack', cell};
                    this.use();
                }
            }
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
            ctx = context;
            renderMenu(this, Game.world.playerEid);
        }
    });

    // --- Drawing ---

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

    function divider(y) {
        ctx.strokeStyle = 'rgba(120,140,255,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PANEL.x + 16, y + 0.5);
        ctx.lineTo(PANEL.x + PANEL.w - 16, y + 0.5);
        ctx.stroke();
    }

    function renderMenu(screen, playerEid) {
        const canvas = ctx.canvas;
        ctx.save();
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(0,0,0,0.75)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        Game.Draw.panel(ctx, PANEL.x, PANEL.y, PANEL.w, PANEL.h, 'rgba(16,16,34,0.97)', '#88f');

        renderHeader(playerEid);
        divider(Y.condition - 10);
        renderCondition(playerEid, PANEL.x + 28, Y.condition, 380);
        renderStats(playerEid, PANEL.x + 448, Y.condition, 292);
        divider(Y.gear - 12);
        renderGear(screen);
        renderPack(screen);
        divider(Y.tackle - 12);
        renderTackle();
        divider(Y.keys - 10);
        const keys = screen.restarting ? 'Press R again to restart, any other key to keep playing'
            : 'Enter: use/wear  D: drop  T: tackle  R: restart  Esc: close';
        text(keys, canvas.width / 2, Y.keys, screen.restarting ? '#f88' : '#aab', 15, 'center', PANEL.w - 40);
        ctx.restore();
    }

    // Where the hero is, the date and time, the moon, the weather.
    function renderHeader(playerEid) {
        const x = PANEL.x + 28, y = PANEL.y + 16;
        text('MENU', x, y, '#ff6', 30);
        const area = {
            overworld: 'Overworld',
            forest: 'Forest (L' + Game.Areas.depth() + ')',
            shore: 'Shore',
            dungeon: 'Dungeon floor ' + Game.state.floor
        }[Game.Areas.where()] || '';
        const right = PANEL.x + PANEL.w - 28;
        const day = Game.Clock.phase() === 'day';
        text(Game.Clock.dateText() + '   ' + Game.Clock.text(), right, y + 2, day ? 'rgb(255,218,128)' : 'rgb(142,170,255)', 17, 'right');
        const w = Game.Weather.conditions();
        const feels = Math.round(Game.BodyHeat.feelsLike());
        const temp = Math.round(w.temp) + '°F' + (Math.abs(feels - w.temp) >= 3 ? ' (feels ' + feels + '°)' : '');
        const weather = area + '   ' + Game.Weather.label() + ', ' + temp + ', wind ' + Game.WeatherSim.compass(w.windDir) + ' ' + Math.round(w.wind) + ' mph';
        text(weather, right, y + 26, '#bbc', 14, 'right', PANEL.w - 190);
        ctx.font = font(17);
        const timeW = ctx.measureText(Game.Clock.dateText() + '   ' + Game.Clock.text()).width;
        Game.HUD.drawMoon(ctx, right - timeW - 18, y + 11, 8, Game.Clock.moonPhase(), 1);
    }

    // A meter: label, bar (filled to `share` in `color`, with marks at
    // `ticks`, shares where the stages change), the stage in its colour.
    function meter(x, y, w, label, share, color, word, wordColor, ticks = []) {
        const labelW = 70, wordW = 122;
        const bx = x + labelW, bw = w - labelW - wordW, bh = 14;
        text(label, x, y, '#aab', 16);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fillRect(bx, y + 2, bw, bh);
        ctx.fillStyle = color;
        ctx.fillRect(bx, y + 2, Math.round(bw * Math.max(0, Math.min(1, share))), bh);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        for (const t of ticks) ctx.fillRect(Math.round(bx + bw * t), y + 2, 1, bh);
        ctx.strokeStyle = '#556';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, y + 2.5, bw - 1, bh - 1);
        text(word, x + w, y, wordColor, 16, 'right');
    }

    const stageWord = (stage, fallback) => stage.tag ? stage.tag[0] + stage.tag.slice(1).toLowerCase() : fallback;

    function renderCondition(playerEid, x, y, w) {
        heading('CONDITION', x, y);
        const H = Game.HUD.STAGE_COLORS;
        const row = i => y + 24 + i * 28;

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
        const labelW = 70, wordW = 122;
        const bx = x + labelW, bw = w - labelW - wordW, bh = 14, mid = bx + bw / 2;
        const level = Math.max(-100, Math.min(100, Game.BodyHeat.level()));
        const stage = Game.BodyHeat.stage();
        const color = H.heat[stage.key] || (level < 0 ? '#9cf' : '#ec6');
        text('Warmth', x, y, '#aab', 16);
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
        text(stageWord(stage, 'Comfortable'), x + w, y, stage.tag ? color : '#9b9', 16, 'right');
    }

    function renderStats(playerEid, x, y, w) {
        heading('STATS', x, y);
        const prog = Game.ECS.getComponent(playerEid, 'progress');
        const base = Game.ECS.getComponent(playerEid, 'stats') || {};
        if (prog) {
            text('Level ' + prog.level, x, y + 24, '#fff', 18);
            text(prog.xp + '/' + prog.next + ' XP', x + w, y + 26, '#88f', 15, 'right');
            const share = Math.min(1, prog.xp / Math.max(1, prog.next));
            ctx.fillStyle = '#223';
            ctx.fillRect(x, y + 48, w, 6);
            ctx.fillStyle = '#48f';
            ctx.fillRect(x, y + 48, Math.round(w * share), 6);
        }
        // Each stat as it is now; when effects, hunger or the cold change it, by how much.
        const STATS = [['STR', 'strength'], ['AGI', 'agility'], ['ACC', 'accuracy'], ['EVA', 'evasion']];
        STATS.forEach(([label, key], i) => {
            const sx = x + (i % 2) * (w / 2), sy = y + 66 + Math.floor(i / 2) * 26;
            const now = Game.Effects.stat(playerEid, key);
            const diff = base[key] !== undefined ? now - base[key] : 0;
            text(label, sx, sy, '#aab', 16);
            text(String(now), sx + 46, sy - 1, diff < 0 ? '#f88' : diff > 0 ? '#8f8' : '#fff', 18);
            if (diff) {
                ctx.font = font(18);
                const nw = ctx.measureText(String(now)).width;
                text('(' + (diff > 0 ? '+' : '') + diff + ')', sx + 52 + nw, sy + 1, diff < 0 ? '#c66' : '#6c6', 14);
            }
        });
        text('Gold', x, y + 124, '#aab', 16);
        text(String(Game.state.playerGold || 0), x + 46, y + 123, '#fc0', 18);
        text('Turn ' + Game.state.turnCount, x + w, y + 124, '#778', 15, 'right');
        // Effects (potions, scrolls...) as a line under it all.
        const effects = Game.Effects.labels(playerEid);
        ctx.font = font(14);
        const line = effects.length ? effects.join('  ') : 'No effects';
        let fitted = line;
        while (fitted.length > 1 && ctx.measureText(fitted).width > w) fitted = fitted.slice(0, -2) + '…';
        text(fitted, x, y + 150, effects.length ? '#8f8' : '#667', 14);
    }

    // A square slot: what's in it (its sprite, or its glyph), or the
    // slot's name faintly when empty; outlined bright under the cursor.
    function slot(x, y, size, item, label, selected) {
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
        } else if (label) {
            ctx.save();
            ctx.textBaseline = 'middle';
            text(label, x + size / 2, y + size / 2, '#4a4a66', 11, 'center');
            ctx.restore();
        }
    }

    function renderGear(screen) {
        heading('GEAR', PANEL.x + 28, Y.gear);
        const inv = inventory();
        const c = screen.cursor;
        for (const name of Object.keys(DOLL)) {
            const p = gearPos(name);
            slot(p.x, p.y, GEAR_CELL, Items.wornIn(inv, name), name.toUpperCase(), c.area === 'gear' && c.slot === name);
        }
    }

    function renderPack(screen) {
        const inv = inventory();
        const items = Items.packItems(inv);
        const cap = inv ? inv.capacity : 0;
        heading('PACK  ' + items.length + '/' + cap, PACK_X, Y.gear);
        const c = screen.cursor;
        for (let i = 0; i < cap; i++) {
            const p = packPos(i);
            slot(p.x, p.y, PACK_CELL, items[i], '', c.area === 'pack' && c.cell === i);
        }
        renderDetail(screen, PACK_X, packPos(cap - 1).y + PACK_CELL + 12, PACK_COLS * (PACK_CELL + PACK_GAP) - PACK_GAP);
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
        const name = (item.name || 'Item') + (item.worn ? '  (worn)' : '');
        text(name, x, y, Game.Draw.rarityColor(item.rarity), 18);
        ctx.font = font(14);
        const notice = screen.notice && screen.notice.index === picked.index ? screen.notice.text : null;
        if (!notice) {
            Game.Draw.wrapLines(ctx, item.desc || 'No description.', w).slice(0, 3)
                .forEach((line, i) => text(line, x, y + 24 + i * 18, '#9cf', 14));
        } else {
            // In place of the description: why it couldn't be used.
            const nl = Game.Draw.wrapLines(ctx, notice, w - 16).slice(0, 3);
            const by = y + 24;
            ctx.fillStyle = 'rgba(90,60,10,0.9)';
            ctx.fillRect(x, by, w, 10 + nl.length * 18);
            ctx.strokeStyle = '#fc6';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, by + 0.5, w - 1, 10 + nl.length * 18 - 1);
            nl.forEach((line, i) => text(line, x + 8, by + 5 + i * 18, '#ffe9b0', 14));
        }
    }

    // The tackle box: the rig on the line, then a square for each bait and
    // lure with how many are left (the ones the rig uses outlined).
    function renderTackle() {
        const x = PANEL.x + 28, y = Y.tackle;
        const T = Game.Tackle;
        heading('TACKLE BOX', x, y);
        if (!T.owned()) {
            text('No tackle box yet.', x, y + 28, '#667', 16);
            return;
        }
        const s = T.state();
        const rig = T.current();
        text('On the line: ', x + 130, y - 1, '#aab', 15);
        ctx.font = font(15);
        text(rig ? rig.name : '-', x + 130 + ctx.measureText('On the line: ').width, y - 2, '#ffe066', 16);
        const size = 48, gap = 18;
        const cells = Object.keys(T.BAIT).map(k => ({group: 'bait', id: k, name: T.BAIT[k].name, n: s.bait[k] || 0}))
            .concat(Object.keys(T.LURES).map(k => ({group: 'lure', id: k, name: T.LURES[k].name, n: s.lures[k] || 0})));
        let cx = x;
        cells.forEach((cell, i) => {
            if (i === Object.keys(T.BAIT).length) cx += 22;   // bait, then lures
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
            text(short, cx + size / 2, top + size + 5, cell.n ? '#aab' : '#556', 11, 'center');
            cx += size + gap;
        });
    }
})();
