/** =========================
 *  Camera: on the handheld, the view is zoomed in to COLS x ROWS tiles
 *  around the player, as the old handhelds and consoles did:
 *  it follows them as they walk (gliding with each step) and stops at the
 *  edges of the area, so nothing past them shows. Standing still, the view
 *  is whole tiles, the player in the seventh column and fifth row (both
 *  even: there's no middle tile, and centring on theirs would cut the
 *  tiles at the view's edges in half). A grid smaller than the
 *  view is shown whole, in the middle. Sliding over to the next screen,
 *  the view scrolls across the seam from where it was to where it lands.
 *  Fishing, it moves over to keep the aim or the bobber in sight too.
 *  With the keyboard there's no camera: the whole screen shows.
 *
 *  Anything drawn at a place in the world goes between begin(ctx) and
 *  end(ctx): the world itself (Game.Renderer.renderWorld) and the overlays
 *  on it (the fishing line, the cast's aim, a fire's spot, damage numbers).
 *  Panels and the HUD are drawn as they are.
 *  ========================= */

Game.Camera = (function() {
    'use strict';
    const {gridOrigin, gridWidth, gridHeight, clamp} = Game.Util;

    const COLS = 14, ROWS = 10;
    // The window was here last frame, by grid: where a slide starts from.
    let last = null;   // {grid, x, y}
    // How far the view's middle is moved off the player (px), easing toward
    // where the focus wants it (see shiftToFocus) over about PAN_MS.
    const PAN_MS = 90;
    const pan = {x: 0, y: 0, at: 0};
    let easing = false;     // the view still catching up with the player (see moving)

    // The view's size on screen: whole pixels per tile, so tile edges land
    // on pixels (at a fraction they blur and the gaps show as lines).
    function frame() {
        const T = Game.config.TILE_SIZE;
        const W = Game.config.SCREEN_PIXEL_WIDTH, H = Game.config.SCREEN_PIXEL_HEIGHT;
        const tile = Math.floor(Math.min(W / COLS, H / ROWS));
        const w = tile * COLS, h = tile * ROWS;
        return {scale: tile / T, x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h};
    }

    // The window's top-left on `grid` (drawn at its origin), centred on (cx, cy) in pixels.
    function windowOn(grid, cx, cy) {
        const T = Game.config.TILE_SIZE;
        const o = gridOrigin(grid), w = gridWidth(grid) * T, h = gridHeight(grid) * T;
        const along = (c, start, length, span) => length <= span ? start + (length - span) / 2 : clamp(c - span / 2, start, start + length - span);
        return {x: along(cx, o.x, w, COLS * T), y: along(cy, o.y, h, ROWS * T)};
    }

    // The middle of the view for where the player is drawn on the current
    // grid, in pixels (mid-step: part way): the corner of their tile below
    // and right, so they stand just left of and above the middle.
    function playerCentre(grid) {
        const eid = Game.world.playerEid;
        const pos = eid && Game.ECS.getComponent(eid, 'position');
        if (!pos) return null;
        const at = Game.Walk.track(eid, pos.x, pos.y, grid);
        const T = Game.config.TILE_SIZE, o = gridOrigin(grid);
        return {x: o.x + (at.x + 1) * T, y: o.y + (at.y + 1) * T};
    }

    // What the view keeps in sight besides the player: the tile aimed at or
    // the bobber, while fishing (the 'cast' or 'fishing' screen's target); or null.
    function focus() {
        const S = Game.Screens;
        const screen = S && (S.find('fishing') || S.find('cast'));
        return screen && screen.target || null;
    }

    // The fishing panels along the bottom of the screen (the aim's and the
    // cast's, see screens/fishing-screens.js) reach this far up it (screen
    // px). Where the view can't move the focus clear of them (at the edge of
    // the area), they go elsewhere instead (see placePanel there).
    const PANEL_PX = 110;

    // How far (px) to move the view's middle from `centre` so the focus is in
    // it, a tile in from its edges and clear of the panel at the bottom: as
    // little as will do, so the player stays in it too unless the focus is
    // too far off for both to fit. `scale`: screen px per world px.
    function shiftToFocus(grid, centre, scale) {
        const f = focus();
        if (!f) return {x: 0, y: 0};
        const T = Game.config.TILE_SIZE, o = gridOrigin(grid);
        const below = Math.max(T, PANEL_PX / scale);
        const along = (c, tile, span, after) => clamp(c, tile + T + after - span / 2, tile - T + span / 2) - c;
        return {x: along(centre.x, o.x + f.x * T, COLS * T, T), y: along(centre.y, o.y + f.y * T, ROWS * T, below)};
    }

    /** Whether the view is keeping something besides the player in sight (see focus). */
    function focused() {
        return !!focus();
    }

    /**
     * The view now: {scale, x, y, w, h, left, top}: the window's top-left
     * (left, top) in world pixels, drawn `scale` times as big at (x, y) on
     * the screen, w by h. null when the whole screen shows.
     */
    function view() {
        if (!Game.handheld() || !Game.world || !Game.world.grid || !Game.world.playerEid) return null;
        const f = frame();
        const slide = Game.Slide.current();
        const grid = slide ? slide.toGrid : Game.world.grid;
        const centre = playerCentre(grid);
        if (!centre) return null;
        if (!slide) {
            const to = shiftToFocus(grid, centre, f.scale);
            const now = Date.now();
            const k = 1 - Math.exp(-Math.max(0, now - pan.at) / PAN_MS);
            pan.at = now;
            pan.x += (to.x - pan.x) * k;
            pan.y += (to.y - pan.y) * k;
            // Still easing while it's more than a quarter of a screen pixel
            // off: drawn in whole screen pixels, less than that doesn't show.
            easing = Math.max(Math.abs(to.x - pan.x), Math.abs(to.y - pan.y)) * f.scale > 0.25;
            centre.x += pan.x;
            centre.y += pan.y;
        } else {
            pan.x = pan.y = 0;
        }
        let win = windowOn(grid, centre.x, centre.y);
        if (slide) {
            // From the window on the old screen to the one on the new, as the screens slide.
            const from = last && last.grid === slide.fromGrid ? last : win;
            const e = Game.Slide.progress(), d = slide.direction;
            const W = Game.config.SCREEN_PIXEL_WIDTH, H = Game.config.SCREEN_PIXEL_HEIGHT;
            win = {
                x: from.x + (win.x + d.x * W - from.x) * e - d.x * e * W,
                y: from.y + (win.y + d.y * H - from.y) * e - d.y * e * H
            };
        } else {
            last = {grid, x: win.x, y: win.y};
        }
        // Whole screen pixels, so the tiles don't shimmer as it moves.
        return {scale: f.scale, x: f.x, y: f.y, w: f.w, h: f.h,
            left: Math.round(win.x * f.scale) / f.scale, top: Math.round(win.y * f.scale) / f.scale};
    }

    return {
        COLS, ROWS, PANEL_PX, view, focused,

        /** Whether the view is still easing towards the player (Game.Frame draws every refresh while it is). */
        moving() {
            return easing && !!Game.handheld && Game.handheld();
        },

        /** Draw at places in the world from here on (until end): zoomed and clipped to the view (`v`: view(), if it's been asked already this frame). */
        begin(ctx, v = view()) {
            ctx.save();
            if (!v) return;
            ctx.beginPath();
            ctx.rect(v.x, v.y, v.w, v.h);
            ctx.clip();
            ctx.translate(v.x, v.y);
            ctx.scale(v.scale, v.scale);
            ctx.translate(-v.left, -v.top);
        },

        end(ctx) {
            ctx.restore();
        },

        /** Where world point (x, y) (in pixels, as drawn without the camera) shows on the screen. */
        toScreen(x, y) {
            const v = view();
            return v ? {x: v.x + (x - v.left) * v.scale, y: v.y + (y - v.top) * v.scale} : {x, y};
        },

        /** A new run: forget where the view was. */
        reset() {
            last = null;
        }
    };
})();
