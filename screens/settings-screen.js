/** =========================
 *  Settings: sections, each a list of rows, all kept between visits.
 *    SOUND       a volume each for music, ambient sounds (rain) and sound
 *                effects (see Game.Sound)
 *  (The controls aren't a setting: they follow the device, see Game.Layout.)
 *
 *  In a game they're a page of the menu (see screens/menu-screen.js); from
 *  the start screen, O (Select on the handheld) opens them on a panel of
 *  their own, the 'settings' screen. Either way, up and down pick a row,
 *  left and right turn it down or up (a volume a tenth at a time). On the
 *  panel, Esc (or O) goes back.
 *  ========================= */

Game.Settings = (function() {
    'use strict';
    const Sound = Game.Sound;
    const STEP = 0.1;

    // A row: its label, and a volume (a share 0-1).
    const volume = (label, channel) => ({
        label,
        get: () => Sound.settings[channel],
        set: value => Sound.set(channel, value)
    });
    const SECTIONS = [
        {title: 'SOUND', rows: [
            volume('Music', 'music'),
            volume('Ambient', 'ambient'),
            volume('Sound effects', 'sfx')
        ]}
    ];
    const ROWS = SECTIONS.flatMap(s => s.rows);

    const ROW_H = 40, SECTION_GAP = 52;
    const TRACK_W = 200, SEGMENTS = 10, VALUE_W = 64;

    return {
        SECTIONS, ROWS,

        /** The row after (1) or before (-1) `row`, round the list. */
        move(row, dir) {
            return (row + dir + ROWS.length) % ROWS.length;
        },

        /** Turn row `row` up (1) or down (-1) a step. */
        change(row, dir) {
            const r = ROWS[row];
            r.set(Math.max(0, Math.min(1, Math.round((r.get() + dir * STEP) / STEP) * STEP)));
        },

        /** How tall draw() draws the rows. */
        height() {
            return SECTIONS.length * SECTION_GAP + ROWS.length * ROW_H;
        },

        /** The sections, from (x, y) across `w`, with row `picked` picked. Leaves textBaseline 'middle'. */
        draw(ctx, x, y, w, picked) {
            ctx.textBaseline = 'middle';
            let rowY = y, index = 0;
            for (const section of SECTIONS) {
                ctx.textAlign = 'left';
                ctx.font = Game.font(16);
                ctx.fillStyle = '#88f';
                ctx.fillText(section.title, x, rowY);
                ctx.strokeStyle = 'rgba(120,140,255,0.25)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x, rowY + 16.5);
                ctx.lineTo(x + w, rowY + 16.5);
                ctx.stroke();
                rowY += SECTION_GAP;
                for (const row of section.rows) {
                    drawRow(ctx, row, x, rowY, w, index === picked);
                    rowY += ROW_H;
                    index++;
                }
            }
        }
    };

    // A row: its label, then its volume's bar of ten segments and percentage.
    function drawRow(ctx, row, x, y, w, picked) {
        if (picked) {
            ctx.fillStyle = 'rgba(136,136,255,0.14)';
            ctx.fillRect(x - 8, y - ROW_H / 2 + 3, w + 16, ROW_H - 6);
        }
        ctx.textAlign = 'left';
        ctx.font = Game.font(18);
        ctx.fillStyle = picked ? '#ffe066' : '#e8e8f0';
        ctx.fillText((picked ? '> ' : '  ') + row.label, x, y);
        const controlX = x + w - VALUE_W - TRACK_W;
        const value = row.get();
        const filled = Math.round(value * SEGMENTS);
        const segW = TRACK_W / SEGMENTS;
        for (let i = 0; i < SEGMENTS; i++) {
            ctx.fillStyle = i < filled ? (picked ? '#ffe066' : '#8fa8ff') : 'rgba(255,255,255,0.1)';
            ctx.fillRect(controlX + i * segW + 1, y - 8, segW - 3, 16);
        }
        ctx.textAlign = 'right';
        ctx.fillStyle = picked ? '#ffe066' : '#aab';
        ctx.fillText(Math.round(value * 100) + '%', x + w, y);
    }
})();

// The settings on a panel of their own, from the start screen.
(function() {
    'use strict';
    const Keys = Game.Keys;
    const Screens = Game.Screens;
    const Settings = Game.Settings;

    Screens.define('settings', {
        showsBelow: true,

        create() {
            this.row = 0;
        },

        input(key, e) {
            e.preventDefault();
            if (key === 'Escape' || Keys.is(key, 'o')) {
                Screens.close(this);
                return;
            }
            const step = Keys.direction(key);
            if (!step) return;
            if (step[1]) this.row = Settings.move(this.row, step[1]);
            else Settings.change(this.row, step[0]);
        },

        render(ctx) {
            renderSettings(this, ctx);
        }
    });

    const PANEL_W = 520;

    function renderSettings(screen, ctx) {
        const canvas = ctx.canvas;
        ctx.save();
        Game.Draw.dim(ctx, 0.6);
        const panelH = 96 + Settings.height() + 40;
        const x = Math.round((canvas.width - PANEL_W) / 2);
        const y = Math.round((canvas.height - panelH) / 2);
        Game.Draw.panel(ctx, x, y, PANEL_W, panelH, 'rgba(20,20,40,0.96)', '#88f');
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = Game.font(28);
        ctx.fillStyle = 'yellow';
        ctx.fillText('SETTINGS', x + 24, y + 40);
        Settings.draw(ctx, x + 24, y + 96, PANEL_W - 48, screen.row);
        ctx.textAlign = 'center';
        ctx.font = Game.font(15);
        ctx.fillStyle = '#aab';
        ctx.fillText(Game.controlHint('Up/Down: choose   Left/Right: change   Esc: back', 'Up/Down: choose   Left/Right: change   B: back'), canvas.width / 2, y + panelH - 24);
        ctx.restore();
    }
})();
