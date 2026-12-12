/** =========================
 *  Stairs: taking the stairs into the dungeon, between its floors and back
 *  out, as the player sees and hears it. The footsteps on the stairs play
 *  (Game.Soundscape.stairs) as the screen fades to black over FADE_OUT;
 *  at black the move is made (the floor changes, see Game.Dungeons), and
 *  after HOLD the new place fades in over FADE_IN. So the steps are heard
 *  going down, not standing in the next place already.
 *
 *  take(move): Game.Areas hands over the move to make; the game screen
 *  holds the player's moves while it's under way (active()) and draws the
 *  black over everything (shade()). Game.Controller.update calls update()
 *  every frame. Without frames (headless: the tests, the simulations) the
 *  move is made at once, with no fade, as if there were no stairs to watch.
 *  ========================= */

Game.Stairs = (function() {
    'use strict';

    const FADE_OUT = 450;   // ms to black
    const HOLD = 150;       // ms at black, the move made
    const FADE_IN = 450;    // ms back from black

    // The trip under way: {move, startTime, moved}, or null.
    let trip = null;

    function elapsed() {
        return trip ? Date.now() - trip.startTime : Infinity;
    }

    const api = {
        FADE_OUT, HOLD, FADE_IN,

        // Whether update() has run: there's a screen to fade (false headless).
        animated: false,

        /** Take the stairs: `move` (say Game.Dungeons.descend) is made at black. */
        take(move) {
            if (trip) return;
            Game.Soundscape.stairs();
            if (!this.animated) { move(); return; }
            trip = {move, startTime: Date.now(), moved: false};
        },

        /** Whether a trip on the stairs is under way (the player's moves wait). */
        active() {
            return trip !== null;
        },

        /** How dark the screen is, 0-1, eased. */
        shade() {
            if (!trip) return 0;
            const t = elapsed();
            const x = t < FADE_OUT ? t / FADE_OUT
                : t < FADE_OUT + HOLD ? 1
                : 1 - (t - FADE_OUT - HOLD) / FADE_IN;
            const c = Math.max(0, Math.min(1, x));
            return c * c * (3 - 2 * c);
        },

        /** Once a frame: the move at black, the trip over once the new place is in. */
        update() {
            this.animated = true;
            if (!trip) return;
            const t = elapsed();
            if (!trip.moved && t >= FADE_OUT) {
                trip.moved = true;
                trip.move();
            }
            if (t >= FADE_OUT + HOLD + FADE_IN) trip = null;
        },

        /** Drop any trip under way (a new run). */
        reset() {
            trip = null;
        }
    };

    Game.Events.on('game.resetStart', () => api.reset());
    return api;
})();
