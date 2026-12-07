/** =========================
 *  Small shared helpers (the clock is clock.js; wind, clouds, leaves and
 *  fireflies are ambience.js)
 *  ========================= */

/**
 * Generate a random integer between min and max (inclusive)
 */
function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Seconds on the animation clock (real time, kept small so sin() stays
 * precise). Wind, sway, rain and cloud motion all run on it.
 */
function animationSeconds() {
    return (Date.now() % 10000000) / 1000;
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
    return x >= 0 && x < Game.config.DUNGEON_WIDTH &&
           y >= 0 && y < Game.config.DUNGEON_HEIGHT;
}

/**
 * Width/height of a grid, falling back to the standard dungeon size.
 */
function gridWidth(grid) {
    return grid && grid.length > 0 && grid[0] ? grid[0].length : Game.config.DUNGEON_WIDTH;
}

function gridHeight(grid) {
    return grid && grid.length > 0 ? grid.length : Game.config.DUNGEON_HEIGHT;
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
