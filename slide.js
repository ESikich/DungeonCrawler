/** =========================
 *  Slide: the screen sliding over to the next one when the player walks
 *  off the edge (to the next overworld screen, or out of a forest chunk).
 *
 *  It's how the move looks, not part of the run: the area modules
 *  (areas.js, chunks.js) only emit 'world.slid' {fromGrid, toGrid, direction}, and
 *  the slide starts here. It ends by itself when its time is up. The
 *  renderer and the weather draw it, and the game screen holds the
 *  player's moves until it's over.
 *  ========================= */

Game.Slide = (function() {
    'use strict';

    const DURATION_MS = 430;

    // The slide under way: {fromGrid, toGrid, direction, startTime, duration}, or null.
    let slide = null;

    function current() {
        if (slide && Date.now() - slide.startTime >= slide.duration) slide = null;
        return slide;
    }

    const api = {
        DURATION_MS,

        /** The slide under way, or null (one whose time is up is over). */
        current,

        /** Whether a slide is under way. */
        active() {
            return current() !== null;
        },

        /** How far the slide under way has got, 0-1, eased in and out (1 if none). */
        progress() {
            const s = current();
            if (!s) return 1;
            const t = Math.min(1, (Date.now() - s.startTime) / s.duration);
            return t * t * (3 - 2 * t);
        },

        /** Slide from `fromGrid` to `toGrid`, the new screen coming from direction {x, y}. */
        start(fromGrid, toGrid, direction) {
            slide = {fromGrid, toGrid, direction: {x: direction.x, y: direction.y}, startTime: Date.now(), duration: DURATION_MS};
            return slide;
        },

        /** Stop the slide under way, if any (a new run, the benchmark, tests). */
        reset() {
            slide = null;
        }
    };

    Game.Events.on('world.slid', e => api.start(e.fromGrid, e.toGrid, e.direction));
    return api;
})();
