/** =========================
 *  Settings: sections, each a list of rows, all kept between visits.
 *    SOUND       a volume each for music, ambient sounds (rain) and sound
 *                effects (see Game.Sound)
 *    CONTROLS    the layout: auto, keyboard or touch (see Game.Layout;
 *                a phone or tablet has no keyboard), and under it what
 *                auto takes this device to be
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

    // A row: its label, and either a volume (a share 0-1) or a choice among options.
    const volume = (label, channel) => ({
        label,
        get: () => Sound.settings[channel],
        set: value => Sound.set(channel, value)
    });
    // (options may be a function, for options that depend on the device.)
    const choice = (label, options, get, set, note) => ({
        label, get, set, note,
        get options() { return typeof options === 'function' ? options() : options; }
    });
    const LAYOUT_LABELS = {auto: 'Auto', keyboard: 'Keyboard', touch: 'Touch'};
    const DEVICE_NOTES = {
        mobile: 'A phone or tablet: Auto uses touch (until a key is pressed).',
        touchscreen: 'A computer with a touchscreen: Auto uses the keyboard.',
        desktop: 'A computer: Auto uses the keyboard.'
    };
    const SECTIONS = [
        {title: 'SOUND', rows: [
            volume('Music', 'music'),
            volume('Ambient', 'ambient'),
            volume('Sound effects', 'sfx')
        ]},
        {title: 'CONTROLS', rows: [
            choice('Layout', () => Game.Layout.modes().map(m => [m, LAYOUT_LABELS[m]]),
                () => Game.Layout.mode(), mode => Game.Layout.set(mode), () => DEVICE_NOTES[Game.Layout.device()])
        ]}
    ];
    const ROWS = SECTIONS.flatMap(s => s.rows);

    const ROW_H = 40, SECTION_GAP = 52, NOTE_H = 24;
    const TRACK_W = 200, SEGMENTS = 10, VALUE_W = 64;

    return {
        SECTIONS, ROWS,

        /** The row after (1) or before (-1) `row`, round the list. */
        move(row, dir) {
            return (row + dir + ROWS.length) % ROWS.length;
        },

        /** Turn row `row` up (1) or down (-1): a volume a step, a choice to the next option. */
        change(row, dir) {
            const r = ROWS[row];
            if (r.options) {
                const i = r.options.findIndex(([value]) => value === r.get());
                const next = Math.max(0, Math.min(r.options.length - 1, i + dir));
                if (next !== i) r.set(r.options[next][0]);
                return;
            }
            r.set(Math.max(0, Math.min(1, Math.round((r.get() + dir * STEP) / STEP) * STEP)));
        },

        /** How tall draw() draws the rows. */
        height() {
            return SECTIONS.length * SECTION_GAP + ROWS.length * ROW_H + ROWS.filter(r => r.note).length * NOTE_H;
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
                    if (row.note) {
                        ctx.textAlign = 'left';
                        ctx.font = Game.font(15);
                        ctx.fillStyle = '#889';
                        ctx.fillText(row.note(), x + 24, rowY - 8, w - 24);
                        rowY += NOTE_H;
                    }
                    index++;
                }
            }
        }
    };

    // A row: its label, then a volume's bar of ten segments and percentage, or a choice's options.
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
        if (row.options) {
            // Each option, the one chosen boxed; drawn right to left, ending at the row's end.
            ctx.font = Game.font(16);
            ctx.textAlign = 'right';
            let right = x + w;
            for (let i = row.options.length - 1; i >= 0; i--) {
                const [value, label] = row.options[i];
                const chosen = value === row.get();
                const tw = ctx.measureText(label).width;
                if (chosen) {
                    ctx.fillStyle = picked ? 'rgba(255,224,102,0.18)' : 'rgba(143,168,255,0.16)';
                    ctx.fillRect(right - tw - 6, y - 12, tw + 12, 24);
                    ctx.strokeStyle = picked ? '#ffe066' : '#8fa8ff';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(right - tw - 5.5, y - 11.5, tw + 11, 23);
                }
                ctx.fillStyle = chosen ? (picked ? '#ffe066' : '#e8e8f0') : '#778';
                ctx.fillText(label, right, y);
                right -= tw + 26;
            }
            return;
        }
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
