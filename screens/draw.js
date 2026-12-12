/** =========================
 *  Drawing helpers shared by the screens
 *  ========================= */

(function() {
    const {gridOrigin} = Game.Util;

    Game.Draw = {
        /**
         * A round glow at (x, y) on ctx, in its current composite mode:
         * `inner` colour [r, g, b] at the middle shading to `outer`, fading
         * to nothing at `radius` along a smooth curve ((1 - d²)², which
         * flattens out at the edge, so there's no visible rim). `alpha` is the middle's.
         */
        softGlow(ctx, x, y, radius, alpha, inner, outer) {
            if (radius <= 0 || alpha <= 0) return;
            const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
            const STOPS = 12;
            for (let i = 0; i <= STOPS; i++) {
                const d = i / STOPS;
                const fade = (1 - d * d) ** 2;
                const c = inner.map((v, k) => Math.round(v + (outer[k] - v) * d));
                g.addColorStop(d, `rgba(${c.join(',')}, ${(alpha * fade).toFixed(4)})`);
            }
            ctx.fillStyle = g;
            ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        },

        /** Break text into lines no wider than maxWidth (in ctx's current font), at spaces. */
        wrapLines(ctx, text, maxWidth) {
            const lines = [];
            let line = '';
            for (const word of String(text).split(' ')) {
                const next = line ? line + ' ' + word : word;
                if (line && ctx.measureText(next).width > maxWidth) {
                    lines.push(line);
                    line = word;
                } else {
                    line = next;
                }
            }
            if (line) lines.push(line);
            return lines;
        },

        /** Text colour for an item (or fish) of `rarity`. */
        rarityColor(rarity) {
            switch (rarity) {
                case 'epic': return '#ff99ff';
                case 'rare': return '#99ccff';
                default: return '#fff';
            }
        },

        /** A loaded sprite by name (see Game.Renderer.init), tinted `tint` if given; null while loading or missing. */
        sprite(name, tint) {
            return name && Game.Renderer ? Game.Renderer.sprite(name, tint) : null;
        },

        /** The sprite for `item` in the pack or a slot: its own, tinted with its colour if it's a grey one. */
        itemSprite(item) {
            return item ? this.sprite(item.sprite, item.tint ? item.color : null) : null;
        },

        /** Top-left of the play area's grid in pixels (forest chunks are centred). */
        gridOrigin(grid) {
            return Game.Renderer.gridOrigin(grid);
        },

        /** Darken the whole canvas. */
        dim(ctx, alpha) {
            ctx.fillStyle = 'rgba(0,0,0,' + alpha + ')';
            ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        },

        /**
         * A band across the middle of the screen while something takes a
         * while (the clock visibly running): `title` with dots, a bar filled
         * to `share` in `color`, an optional clock and `detail` under it, and `hint`
         * if given (a note, not keys: those go on the controls line, see
         * Game.HUD).
         * Centred on `y` (the middle of the play area if not given).
         */
        progressBand(ctx, {title, share, detail, hint, color, y, showClock = true}) {
            const canvas = ctx.canvas;
            const playHeight = Game.HUD.getBounds(canvas.width, canvas.height).y;
            y = y ?? playHeight / 2;
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, canvas.width, playHeight);
            ctx.clip();
            ctx.fillStyle = 'rgba(0,0,0,0.25)';
            ctx.fillRect(0, 0, canvas.width, playHeight);
            ctx.fillStyle = 'rgba(10,20,30,0.85)';
            ctx.fillRect(0, y - 62, canvas.width, 124);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const dots = '.'.repeat(1 + Math.floor(Date.now() / 400) % 3);
            ctx.font = Game.font(26);
            ctx.fillStyle = '#cde';
            ctx.fillText(title + dots.padEnd(3, ' '), canvas.width / 2, y - 34);
            const bw = 360, bx = Math.round(canvas.width / 2 - bw / 2), by = y - 6;
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(bx, by, bw, 12);
            ctx.fillStyle = color;
            ctx.fillRect(bx, by, Math.round(bw * Math.max(0, Math.min(1, share))), 12);
            ctx.strokeStyle = '#9ab';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, bw, 12);
            ctx.font = Game.font(18);
            ctx.fillStyle = '#ffe6aa';
            ctx.fillText(showClock ? Game.Clock.text() + '   ' + detail : detail, canvas.width / 2, y + 26);
            ctx.font = Game.font(16);
            ctx.fillStyle = '#9ab';
            if (hint) ctx.fillText(hint, canvas.width / 2, y + 48);
            ctx.restore();
        },

        /** A filled panel with a border. */
        panel(ctx, x, y, w, h, fill, stroke) {
            ctx.fillStyle = fill;
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, w, h);
        }
    };
})();
