/** =========================
 *  Frame: whether the picture needs drawing this display refresh.
 *
 *  Drawing a frame is what heats a phone: the canvases, their trip to the
 *  GPU and the CRT pass over the whole screen. So the game draws only when
 *  something visible changed, the way an old console's scenery ticked a few
 *  times a second while the screen otherwise held still:
 *
 *   - something moving draws every refresh: a step's glide, the camera
 *     easing, a slide between screens, the stairs' fade, a shake, a banner
 *     (each module says so through addMotion);
 *   - something changed draws the next refresh: a turn, a message, a screen
 *     opening, a key or touch (invalidate);
 *   - otherwise the scenery clock: swaying trees, water, weather and torches
 *     animate SCENERY_HZ times a second (more while rain or snow falls).
 *
 *  A frame drawn only for something moving or a key redraws just what moves:
 *  the scene below the people is kept on a surface and copied as it was
 *  (Game.Renderer's drawScene), and is redrawn only when the scenery clock
 *  ticks or something changed (scenery()).
 *
 *  Only the plain game screen is drawn on demand; menus, fights, fishing and
 *  the rest draw every refresh as before. The game's logic runs every
 *  refresh either way, so input is never late.
 *  ========================= */

Game.Frame = (function() {
    'use strict';

    // Scenery frames a second, by where you are.
    const SCENERY_HZ = {outdoors: 20, falling: 30, indoors: 12};
    // A scenery frame is due this much before its time, so a 20 Hz clock
    // lands on every third refresh of a 60 Hz display rather than the fourth.
    const EARLY_MS = 6;

    const motion = [];
    let dirty = true;              // something on screen changed: draw at the next refresh
    let sceneDirty = true;         // ...and it was the scene, not only who's on it or a key
    let lastScenery = -Infinity;   // when the scenery last ticked (performance.now())
    let sceneryNow = true;         // this frame redraws the scenery

    /** The plain game screen, with nothing over it: the one drawn on demand. */
    function onDemand() {
        const S = Game.Screens;
        return !!S && S.name && S.name() === 'game';
    }

    function sceneryHz() {
        if (api.hz) return api.hz;
        const outdoors = Game.Areas && Game.Areas.outdoors && Game.Areas.outdoors();
        if (!outdoors) return SCENERY_HZ.indoors;
        const falling = Game.Rain && Game.Rain.drops && Game.Rain.drops.length > 0;
        return falling ? SCENERY_HZ.falling : SCENERY_HZ.outdoors;
    }

    const api = {
        SCENERY_HZ,
        /** Frames drawn since the page loaded (for measuring). */
        drawn: 0,
        /** ...and of those, the ones that redrew the scenery. */
        sceneryDrawn: 0,
        /** false: draw every refresh, as before (a dev switch). */
        enabled: true,
        /** A fixed scenery rate in place of SCENERY_HZ (the dev panel's), or null. */
        hz: null,

        /** Something visible changed: draw at the next refresh, scenery and all. */
        invalidate() {
            dirty = sceneDirty = true;
        },

        /** `moving()` says whether something is in motion: drawn every refresh while it is. */
        addMotion(moving) {
            motion.push(moving);
        },

        /** Whether anything registered with addMotion is moving now. */
        moving() {
            for (let i = 0; i < motion.length; i++) if (motion[i]()) return true;
            return false;
        },

        /** Whether to draw at this refresh (`now`: performance.now()). */
        due(now) {
            sceneryNow = !this.enabled || sceneDirty || !onDemand()
                || !!(Game.Perf && Game.Perf.enabled)            // the profiler times every part of every frame
                || now - lastScenery >= 1000 / sceneryHz() - EARLY_MS;
            return sceneryNow || dirty || this.moving();
        },

        /**
         * Whether the frame being drawn redraws the scenery (the scene's
         * surfaces), or copies them as they were (only someone moved).
         */
        scenery() {
            return sceneryNow;
        },

        /** A frame was drawn at `now`. */
        drew(now) {
            dirty = false;
            if (sceneryNow) {
                sceneDirty = false;
                lastScenery = now;
                this.sceneryDrawn++;
            }
            this.drawn++;
        }
    };

    // What moves on its own, drawn every refresh while it does. (Everything
    // else that animates, such as the HUD's pulses and fading messages, runs
    // on the scenery clock.)
    api.addMotion(() => !!(Game.Slide && Game.Slide.active()));             // sliding to the next screen
    api.addMotion(() => !!(Game.Stairs && Game.Stairs.active()));           // the stairs' fade
    api.addMotion(() => !!(Game.Walk && Game.Walk.moving()));               // someone mid-step
    api.addMotion(() => !!(Game.Camera && Game.Camera.moving()));           // the handheld's view easing
    api.addMotion(() => !!(Game.VisualEffects && Game.VisualEffects.busy())); // shakes, explosions, damage numbers
    api.addMotion(() => !!(Game.Fanfare && Game.Fanfare.current()));        // the level-up banner
    api.addMotion(() => !!(Game.Lightning && Game.Lightning.strike &&       // a lightning flash
        Game.Lightning.flash(Game.Util.animationSeconds()) > 0.002));

    // A key, a click or a touch: whatever it does shows at once.
    if (typeof window !== 'undefined' && window.addEventListener) {
        for (const type of ['keydown', 'keyup', 'pointerdown', 'pointerup', 'pointermove', 'resize', 'focus', 'visibilitychange']) {
            window.addEventListener(type, () => { dirty = true; }, {capture: true, passive: true});
        }
    }

    return api;
})();
