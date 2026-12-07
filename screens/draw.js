/** =========================
 *  Drawing helpers shared by the screens
 *  ========================= */

(function() {
    const {gridOrigin} = Game.Util;

    Game.Draw = {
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

        /** A loaded sprite image by name (see Game.Renderer.init), or null while loading or missing. */
        sprite(name) {
            const image = name && Game.Renderer ? Game.Renderer.sprite(name) : null;
            return image && image.complete && image.naturalWidth > 0 ? image : null;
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
