/** =========================
 *  Walk: a character gliding from one tile to the next as they step,
 *  instead of jumping there, while their walking sprite plays.
 *
 *  It's how the move looks, not part of the run: nothing here changes a
 *  position. The renderer asks track() where to draw someone each frame;
 *  when their tile has changed by one step since the last frame, they
 *  glide over from where they were drawn. Steps taken back to back (a key
 *  held down) keep one walk going, so the walking strip doesn't restart.
 *  Anything bigger than a step (another screen, stairs) snaps. The game
 *  screen takes at most one move per STEP_MS (see the 'game' screen), so a
 *  held key walks at one step per glide.
 *  ========================= */

Game.Walk = (function() {
    'use strict';

    // How long one step's glide takes. A walking strip of 8 frames is two
    // steps (one per foot), so it plays at 4 frames a step.
    const STEP_MS = 180;
    const FRAMES_PER_STEP = 4;
    const FPS = FRAMES_PER_STEP * 1000 / STEP_MS;
    // A step starting this soon after the last one ended carries on the same
    // walk (the walking strip doesn't start over).
    const GRACE_MS = 120;

    // By eid: {tileX, tileY, grid, fromX, fromY, start, walkStart, ms}.
    const tracks = new Map();

    // How many times longer than STEP_MS someone's steps take (see setPace).
    let paceOf = () => 1;

    /** Where track `s` is drawn at time `now`, in tiles, and whether it's mid-step. */
    function drawnAt(s, now) {
        const t = (now - s.start) / s.ms;
        if (t >= 1) return {x: s.tileX, y: s.tileY, walking: false};
        return {
            x: s.fromX + (s.tileX - s.fromX) * t,
            y: s.fromY + (s.tileY - s.fromY) * t,
            walking: true,
        };
    }

    /** How long one of `eid`'s steps glides, in ms. */
    function stepMs(eid) {
        return STEP_MS * (paceOf(eid) || 1);
    }

    return {
        STEP_MS,
        FPS,

        /**
         * Where to draw `eid`, standing on tile (x, y) of `grid`, at `now`
         * (ms): {x, y} in tiles (fractions mid-step), walking (whether
         * they're mid-step) and seconds (how long this walk has gone on,
         * for the walking strip's frame).
         */
        track(eid, x, y, grid, now = Date.now()) {
            let s = tracks.get(eid);
            if (!s || s.grid !== grid || Math.max(Math.abs(x - s.tileX), Math.abs(y - s.tileY)) > 1) {
                s = {tileX: x, tileY: y, grid, fromX: x, fromY: y, start: -Infinity, walkStart: now, ms: STEP_MS};
                tracks.set(eid, s);
            } else if (x !== s.tileX || y !== s.tileY) {
                const was = drawnAt(s, now);
                if (now - (s.start + s.ms) > GRACE_MS) s.walkStart = now;
                s.ms = stepMs(eid);
                s.fromX = was.x;
                s.fromY = was.y;
                s.tileX = x;
                s.tileY = y;
                s.start = now;
            }
            const at = drawnAt(s, now);
            at.seconds = (now - s.walkStart) / 1000 * STEP_MS / s.ms;   // a slower step plays the strip slower
            return at;
        },

        stepMs,

        /** Whether anyone is mid-step at `now` (ms): the picture is moving. */
        moving(now = Date.now()) {
            for (const s of tracks.values()) if (now - s.start < s.ms) return true;
            return false;
        },

        /**
         * Say how much slower than usual someone steps: `pace(eid)` returns
         * how many times longer their glide takes (1 as usual). Waders slow
         * the player (see Game.Waders).
         */
        setPace(pace) {
            paceOf = pace;
        },

        /** A new game: forget everyone's steps. */
        reset() {
            tracks.clear();
        },
    };
})();
