/** =========================
 *  Game.Util: small shared helpers. A module takes the ones it uses at
 *  the top of its scope: const {clamp, inBounds} = Game.Util. (The clock
 *  is clock.js; wind, clouds, leaves and fireflies are ambience.js.)
 *  ========================= */

Game.Util = (function() {
    'use strict';

    /**
     * Generate a random integer between min and max (inclusive)
     */
    function randInt(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    /** A new world seed. */
    function randomSeed() {
        return Math.floor(Math.random() * 1000000000);
    }

    /**
     * Seconds on the animation clock (real time, kept small so sin() stays
     * precise). Wind, sway, rain and cloud motion all run on it.
     */
    // Held for the length of a frame (holdAnimationClock), so every part of
    // the frame moves to the same moment and what's worked out for that
    // moment (the wind's lean, say) is worked out once.
    let heldSeconds = null;
    function animationSeconds() {
        return heldSeconds ?? (Date.now() % 10000000) / 1000;
    }

    /** Hold the animation clock at now until releaseAnimationClock(): one frame. */
    function holdAnimationClock() {
        heldSeconds = (Date.now() % 10000000) / 1000;
    }

    function releaseAnimationClock() {
        heldSeconds = null;
    }

    /**
     * Check if coordinates are within the active grid. Forest chunks can be
     * smaller than the standard dungeon size, so prefer the live grid's shape.
     */
    function inBounds(x, y) {
        const grid = Game.world && Game.world.grid;
        if (grid && grid.length > 0 && grid[0] && grid[0].length > 0) {
            return x >= 0 && y >= 0 && y < grid.length && x < grid[0].length;
        }
        return x >= 0 && x < Game.config.SCREEN_WIDTH &&
               y >= 0 && y < Game.config.SCREEN_HEIGHT;
    }

    /**
     * Width/height of a grid, falling back to the standard dungeon size.
     */
    function gridWidth(grid) {
        return grid && grid.length > 0 && grid[0] ? grid[0].length : Game.config.SCREEN_WIDTH;
    }

    function gridHeight(grid) {
        return grid && grid.length > 0 ? grid.length : Game.config.SCREEN_HEIGHT;
    }

    /** The first tile of `grid` (row by row) for which test(tile, x, y) is true, as {x, y}, or null. */
    function findTile(grid, test) {
        const rows = gridHeight(grid), cols = gridWidth(grid);
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                if (grid[y][x] && test(grid[y][x], x, y)) return {x, y};
            }
        }
        return null;
    }

    /**
     * Top-left of `grid` on the play area, in pixels: forest chunks can be
     * smaller than the play area, so they are centred in it.
     */
    function gridOrigin(grid) {
        return {
            x: Math.max(0, Math.floor((Game.config.SCREEN_PIXEL_WIDTH - gridWidth(grid) * Game.config.TILE_SIZE) / 2)),
            y: Math.max(0, Math.floor((Game.config.SCREEN_PIXEL_HEIGHT - gridHeight(grid) * Game.config.TILE_SIZE) / 2))
        };
    }

    /**
     * Parse a color name into RGB array
     */
    function parseColor(name) {
        if (Array.isArray(name)) return name;
        const rgbMatch = typeof name === 'string' ? name.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/) : null;
        if (rgbMatch) {
            return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
        }

        const colors = {
            white: [255, 255, 255],
            black: [0, 0, 0],
            red: [255, 100, 100],
            green: [100, 255, 100],
            blue: [100, 100, 255],
            yellow: [255, 255, 100],
            gray: [128, 128, 128],
            brown: [139, 69, 19],
            purple: [128, 0, 128],
            cyan: [100, 255, 255],
            royalBlue: [65, 105, 225],
            orange: [255, 165, 0],
            gold: [255, 215, 0]
        };
        return colors[name] || [255, 255, 255];
    }

    /**
     * Clamp a value between a minimum and maximum
     */
    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    return {randInt, randomSeed, animationSeconds, holdAnimationClock, releaseAnimationClock, inBounds, gridWidth, gridHeight, findTile, gridOrigin, parseColor, clamp};
})();
