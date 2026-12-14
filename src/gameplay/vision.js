/** =========================
 *  Vision: what each seer sees (line of sight over the current grid), and
 *  whether a monster can see the player.
 *  ========================= */

Game.Vision = (function() {
    'use strict';

    const {inBounds} = Game.Util;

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

    /** Whether nothing opaque stands between (x0, y0) and (x1, y1). */
    function hasLineOfSight(x0, y0, x1, y1) {
        const pts = line(x0, y0, x1, y1);
        for (let i = 1; i < pts.length - 1; i++) {
            const p = pts[i];
            if (!inBounds(p.x, p.y)) return false;
            if (Game.world.grid[p.y][p.x].opaque) return false;
        }
        return true;
    }

    return {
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
            const pos = Game.ECS.getComponent(eid, 'position');
            const v = Game.ECS.getComponent(eid, 'vision');
            if (!pos || !v) return;
            if (eid === Game.world.playerEid && Game.Places) {
                const place = Game.Places.live();
                if (place && place.grid === Game.world.grid) v.seen = place.seen || (place.seen = new Set());
            }
            v.visible.clear();
            v.visible.add(pos.x + ',' + pos.y);
            v.seen.add(pos.x + ',' + pos.y);
            const r = Game.Effects.visionRadius(eid);
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const tx = pos.x + dx, ty = pos.y + dy;
                    if (!inBounds(tx, ty) || dx * dx + dy * dy > r * r) continue;
                    if (hasLineOfSight(pos.x, pos.y, tx, ty)) {
                        v.visible.add(tx + ',' + ty);
                        v.seen.add(tx + ',' + ty);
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
                visible: new Set(),
                seen: new Set()
            });
        },

        /** Update every seer. */
        updateAll() {
            const seers = Game.ECS.getEntitiesWith(['vision', 'position']);
            for (let i = 0; i < seers.length; i++) this.update(seers[i]);
        }
    };
})();
