/** =========================
 *  Settings (O, from the start screen or the menu): a panel of sections,
 *  each a list of rows. For now there's SOUND, a volume each for music,
 *  ambient sounds (rain) and sound effects (see Game.Sound), kept between
 *  visits.
 *
 *  Up and down pick a row, left and right turn it down or up a tenth at a
 *  time. Esc (or O) goes back to where it was opened from.
 *  ========================= */

(function() {
    'use strict';
    const Keys = Game.Keys;
    const Screens = Game.Screens;
    const Sound = Game.Sound;

    // A row: its label, its value as a share 0-1, and how to change it.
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
    const STEP = 0.1;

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
            if (step[1]) this.row = (this.row + step[1] + ROWS.length) % ROWS.length;
            else this.change(step[0]);
        },

        /** Turn the picked row up (1) or down (-1) a step. */
        change(dir) {
            const row = ROWS[this.row];
            row.set(Math.max(0, Math.min(1, Math.round((row.get() + dir * STEP) / STEP) * STEP)));
        },

        render(ctx) {
            renderSettings(this, ctx);
        }
    });

    const PANEL_W = 520, ROW_H = 40, SECTION_GAP = 52;
    const TRACK_X = 230, TRACK_W = 200, SEGMENTS = 10;

    function renderSettings(screen, ctx) {
        const canvas = ctx.canvas;
        ctx.save();
        Game.Draw.dim(ctx, 0.6);
        const panelH = 96 + SECTIONS.length * SECTION_GAP + ROWS.length * ROW_H + 40;
        const x = Math.round((canvas.width - PANEL_W) / 2);
        const y = Math.round((canvas.height - panelH) / 2);
        Game.Draw.panel(ctx, x, y, PANEL_W, panelH, 'rgba(20,20,40,0.96)', '#88f');
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = Game.font(28);
        ctx.fillStyle = 'yellow';
        ctx.fillText('SETTINGS', x + 24, y + 40);

        let rowY = y + 96, index = 0;
        for (const section of SECTIONS) {
            ctx.font = Game.font(16);
            ctx.fillStyle = '#88f';
            ctx.fillText(section.title, x + 24, rowY);
            ctx.strokeStyle = 'rgba(120,140,255,0.25)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x + 24, rowY + 16.5);
            ctx.lineTo(x + PANEL_W - 24, rowY + 16.5);
            ctx.stroke();
            rowY += SECTION_GAP;
            for (const row of section.rows) {
                renderRow(ctx, row, x, rowY, index === screen.row);
                rowY += ROW_H;
                index++;
            }
        }

        ctx.textAlign = 'center';
        ctx.font = Game.font(15);
        ctx.fillStyle = '#aab';
        ctx.fillText(Game.controlHint('Up/Down: choose   Left/Right: change   Esc: back', 'Up/Down: choose   Left/Right: change   B: back'), canvas.width / 2, y + panelH - 24);
        ctx.restore();
    }

    // A volume row: its label, a bar of ten segments, and the share as a percentage.
    function renderRow(ctx, row, x, y, picked) {
        const value = row.get();
        if (picked) {
            ctx.fillStyle = 'rgba(136,136,255,0.14)';
            ctx.fillRect(x + 16, y - ROW_H / 2 + 3, PANEL_W - 32, ROW_H - 6);
        }
        ctx.textAlign = 'left';
        ctx.font = Game.font(18);
        ctx.fillStyle = picked ? '#ffe066' : '#e8e8f0';
        ctx.fillText((picked ? '> ' : '  ') + row.label, x + 24, y);

        const filled = Math.round(value * SEGMENTS);
        const segW = TRACK_W / SEGMENTS;
        for (let i = 0; i < SEGMENTS; i++) {
            ctx.fillStyle = i < filled ? (picked ? '#ffe066' : '#8fa8ff') : 'rgba(255,255,255,0.1)';
            ctx.fillRect(x + TRACK_X + i * segW + 1, y - 8, segW - 3, 16);
        }
        ctx.textAlign = 'right';
        ctx.fillStyle = picked ? '#ffe066' : '#aab';
        ctx.fillText(Math.round(value * 100) + '%', x + PANEL_W - 24, y);
    }
})();
