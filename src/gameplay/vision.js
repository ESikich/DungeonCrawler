/** =========================
 *  Vision: what the player sees (line of sight over the current grid), and
 *  whether a monster can see the player. Only the player's sight is kept
 *  (visible now, and seen ever, as Masks); a monster's vision is just its
 *  radius, and whether it sees the player is worked out when asked.
 *  ========================= */

Game.Vision = (function() {
    'use strict';

    const {inBounds} = Game.Util;

    /**
     * A set of tiles of one grid, one byte a tile (in place of a Set of
     * 'x,y' strings): has(x, y), add(x, y), clear(), forEach(fn(x, y)) and
     * size. It grows if a tile past its edge is added. Saved as it is
     * (revive gives it its class back).
     */
    class Mask {
        constructor(cols = Game.config.SCREEN_WIDTH, rows = Game.config.SCREEN_HEIGHT) {
            this.cols = cols;
            this.rows = rows;
            this.bits = new Uint8Array(cols * rows);
            this.size = 0;
        }

        has(x, y) {
            return x >= 0 && y >= 0 && x < this.cols && y < this.rows && this.bits[y * this.cols + x] === 1;
        }

        add(x, y) {
            if (x < 0 || y < 0) return this;
            if (x >= this.cols || y >= this.rows) this.grow(Math.max(this.cols, x + 1), Math.max(this.rows, y + 1));
            const i = y * this.cols + x;
            if (this.bits[i] === 0) { this.bits[i] = 1; this.size++; }
            return this;
        }

        clear() {
            this.bits.fill(0);
            this.size = 0;
        }

        forEach(fn) {
            const {bits, cols} = this;
            for (let i = 0; i < bits.length; i++) if (bits[i] === 1) fn(i % cols, (i / cols) | 0);
        }

        grow(cols, rows) {
            const bits = new Uint8Array(cols * rows);
            for (let y = 0; y < this.rows; y++) bits.set(this.bits.subarray(y * this.cols, (y + 1) * this.cols), y * cols);
            Object.assign(this, {cols, rows, bits});
        }
    }

    /** A mask the size of the live grid. */
    function mask() {
        const grid = Game.world && Game.world.grid;
        return grid && grid.length && grid[0] ? new Mask(grid[0].length, grid.length) : new Mask();
    }

    /**
     * `saved` (a mask as the saved game copies it, or from older saves a
     * Set of 'x,y' strings) as a Mask again.
     */
    function revive(saved) {
        if (saved instanceof Mask) return saved;
        if (saved && ArrayBuffer.isView(saved.bits)) return Object.setPrototypeOf(saved, Mask.prototype);
        const out = new Mask();
        if (saved && typeof saved.forEach === 'function') {
            saved.forEach(key => {
                const [x, y] = String(key).split(',').map(Number);
                if (Number.isInteger(x) && Number.isInteger(y)) out.add(x, y);
            });
        }
        return out;
    }

    /** The tiles of a straight line from (x0, y0) to (x1, y1), both ends included. */
    function line(x0, y0, x1, y1) {
        const pts = [];
        const dx = Math.abs(x1 - x0);
        const dy = Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1;
        const sy = y0 < y1 ? 1 : -1;
        let err = dx - dy;
        let x = x0, y = y0;

        while (true) {
            pts.push({x: x, y: y});
            if (x === x1 && y === y1) break;
            const e2 = 2 * err;
            if (e2 > -dy) { err -= dy; x += sx; }
            if (e2 < dx) { err += dx; y += sy; }
        }
        return pts;
    }

    /**
     * Whether nothing opaque stands between (x0, y0) and (x1, y1): the
     * tiles of line() between them, walked without making the line.
     */
    function hasLineOfSight(x0, y0, x1, y1) {
        const grid = Game.world.grid;
        const dx = Math.abs(x1 - x0);
        const dy = Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1;
        const sy = y0 < y1 ? 1 : -1;
        let err = dx - dy;
        let x = x0, y = y0;
        while (true) {
            const e2 = 2 * err;
            if (e2 > -dy) { err -= dy; x += sx; }
            if (e2 < dx) { err += dx; y += sy; }
            if (x === x1 && y === y1) return true;
            if (!inBounds(x, y) || grid[y][x].opaque) return false;
        }
    }

    return {
        /** Sight updates so far: what the dungeon's darkness was drawn for (Game.Renderer.renderLighting). */
        updates: 0,

        Mask,
        mask,
        revive,
        line,
        hasLineOfSight,

        /** Whether monster `eid` can see the player (counted in the run's stats when it can). */
        canSeePlayer(eid) {
            const mpos = Game.ECS.getComponent(eid, 'position');
            const v = Game.ECS.getComponent(eid, 'vision');
            const ppos = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!mpos || !v || !ppos) return false;
            const dx = ppos.x - mpos.x, dy = ppos.y - mpos.y;
            const r = Game.Effects.visionRadius(eid);
            if (dx * dx + dy * dy > r * r) return false;
            const canSee = hasLineOfSight(mpos.x, mpos.y, ppos.x, ppos.y);
            if (canSee) Game.stats.timesSeen++;
            return canSee;
        },

        /**
         * Work out what `eid` sees now, and add it to what it has seen. What
         * the player has seen is kept with the place it's of (place.seen),
         * so each overworld screen, chunk and dungeon floor remembers its own
         * (the minimap's fog of war, and dungeon floors as they were left).
         */
        update(eid) {
            Game.Frame?.invalidate();
            this.updates++;
            const pos = Game.ECS.getComponent(eid, 'position');
            const v = Game.ECS.getComponent(eid, 'vision');
            if (!pos || !v) return;
            if (eid === Game.world.playerEid && Game.Places) {
                const place = Game.Places.live();
                if (place && place.grid === Game.world.grid) v.seen = place.seen || (place.seen = mask());
            }
            if (!v.seen) v.seen = mask();
            if (!v.visible) v.visible = mask();
            v.visible.clear();
            v.visible.add(pos.x, pos.y);
            v.seen.add(pos.x, pos.y);
            const r = Game.Effects.visionRadius(eid);
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const tx = pos.x + dx, ty = pos.y + dy;
                    if (!inBounds(tx, ty) || dx * dx + dy * dy > r * r) continue;
                    if (hasLineOfSight(pos.x, pos.y, tx, ty)) {
                        v.visible.add(tx, ty);
                        v.seen.add(tx, ty);
                    }
                }
            }
        },

        /**
         * Start the player's sight afresh, as on arriving somewhere new:
         * nothing seen yet, a radius of `radius` (or their usual one).
         */
        resetPlayer(radius) {
            const eid = Game.world.playerEid;
            const oldV = Game.ECS.getComponent(eid, 'vision');
            const baseRadius = oldV ? (oldV.baseRadius || oldV.radius) : (radius || 8);
            Game.ECS.addComponent(eid, 'vision', {
                radius: radius || baseRadius,
                baseRadius: baseRadius,
                visible: mask(),
                seen: mask()
            });
        },

        /** Update the player's sight (the only one kept; see the top). */
        updateAll() {
            if (Game.world.playerEid) this.update(Game.world.playerEid);
        }
    };
})();
