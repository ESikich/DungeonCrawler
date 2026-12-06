/** =========================
 *  Utility Functions - Complete Final Version
 *  ========================= */

/**
 * Generate a random integer between min and max (inclusive)
 */
function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Check if coordinates are within the active grid. Forest chunks can be
 * smaller than the standard dungeon size, so prefer the live grid's shape.
 */
function inBounds(x, y) {
    const grid = Game.world && Game.world.dungeonGrid;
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
 * In-game clock: each turn advances time; outdoors is tinted by time of day.
 */
Game.Clock = {
    MINUTES_PER_DAY: 24 * 60,
    MINUTES_PER_TURN: 5,
    DAY_START: 6 * 60,     // sunrise
    NIGHT_START: 20 * 60,  // sunset (solar noon falls at 13:00)
    START: 8 * 60,

    // Colour of the ambient light through the day: [minute, [r, g, b]].
    // The scene is MULTIPLIED by this, like real coloured light on a surface,
    // so it can only darken: white = untouched midday, warm = golden hour
    // (keeps reds, drops blues), purple = blue hour, dim blue = night (darker
    // and cooler, the way colour vision fades in low light). Brightness falls
    // steadily from afternoon to midnight and rises steadily from pre-dawn to
    // late morning; a smoke test checks this.
    LIGHT_POINTS: [
        [0, [70, 84, 140]],             // night
        [4 * 60 + 30, [70, 84, 140]],   // still full night; pre-dawn begins
        [5 * 60 + 30, [110, 120, 172]], // blue hour
        [6 * 60 + 15, [235, 170, 140]], // sunrise
        [7 * 60 + 15, [255, 225, 190]], // golden hour
        // Daytime drifts gently so mid-morning and mid-afternoon feel
        // different, never more than ~4% from full brightness.
        [9 * 60, [242, 248, 255]],      // crisp, slightly cool morning
        [11 * 60, [250, 252, 255]],
        [13 * 60, [255, 255, 255]],     // solar noon: untouched colours
        [15 * 60, [255, 252, 244]],
        [17 * 60 + 30, [255, 244, 222]], // warm late afternoon
        [18 * 60 + 45, [255, 228, 185]], // golden hour
        [19 * 60 + 45, [240, 160, 120]], // sunset
        [20 * 60 + 30, [135, 118, 168]], // twilight
        [21 * 60 + 15, [85, 95, 150]],   // early night
        [22 * 60, [70, 84, 140]],        // full night
        [24 * 60, [70, 84, 140]]
    ],

    minutes() {
        const raw = Number.isFinite(Game.state.timeMinutes) ? Game.state.timeMinutes : this.START;
        return ((raw % this.MINUTES_PER_DAY) + this.MINUTES_PER_DAY) % this.MINUTES_PER_DAY;
    },

    advance() {
        Game.state.timeMinutes = (this.minutes() + this.MINUTES_PER_TURN) % this.MINUTES_PER_DAY;
    },

    text() {
        const m = this.minutes();
        const hh = String(Math.floor(m / 60)).padStart(2, '0');
        const mm = String(m % 60).padStart(2, '0');
        return hh + ':' + mm;
    },

    phase() {
        const m = this.minutes();
        return m >= this.DAY_START && m < this.NIGHT_START ? 'day' : 'night';
    },

    isNight() {
        return this.phase() === 'night';
    },

    /**
     * Where shadows fall at a given time. Sun rises in the east at DAY_START
     * and sets in the west at NIGHT_START, so shadows swing west -> east,
     * longest near sunrise/sunset and shortest at noon. `strength` (0-1)
     * fades shadows in after dawn and out before dusk; 0 at night.
     */
    sun(minutes) {
        const minute = ((minutes % this.MINUTES_PER_DAY) + this.MINUTES_PER_DAY) % this.MINUTES_PER_DAY;
        const dayLength = this.NIGHT_START - this.DAY_START;
        const t = (minute - this.DAY_START) / dayLength;
        if (t <= 0 || t >= 1) return {up: false, dirX: 0, length: 0, strength: 0};

        const elevation = Math.sin(Math.PI * t);      // 0 at horizon, 1 at noon
        const fadeMinutes = 60;
        const fromEdge = Math.min(minute - this.DAY_START, this.NIGHT_START - minute);
        const fade = clamp(fromEdge / fadeMinutes, 0, 1);
        return {
            up: true,
            dirX: -Math.cos(Math.PI * t),             // -1 morning (west) .. +1 evening (east)
            length: 0.3 + 1.5 * (1 - elevation),      // in tiles
            strength: fade * fade * (3 - 2 * fade)
        };
    },

    /** Ambient light colour [r, g, b] (0-255) at a given time. */
    light(minutes) {
        const minute = ((minutes % this.MINUTES_PER_DAY) + this.MINUTES_PER_DAY) % this.MINUTES_PER_DAY;
        const points = this.LIGHT_POINTS;
        for (let i = 0; i < points.length - 1; i++) {
            const [startMinute, startColor] = points[i];
            const [endMinute, endColor] = points[i + 1];
            if (minute >= startMinute && minute <= endMinute) {
                const ratio = clamp((minute - startMinute) / Math.max(1, endMinute - startMinute), 0, 1);
                return startColor.map((c, j) => Math.round(c + (endColor[j] - c) * ratio));
            }
        }
        return points[0][1].slice();
    },

    /** Perceived brightness of a light colour, 0-1 (Rec. 709 luma weights). */
    brightness(color) {
        return (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255;
    }
};

/**
 * Wind for swaying trees. lean() is how far a tree's canopy shifts, in units
 * of MAX_SHIFT pixels: a slow idle sway (each tree out of step with its
 * neighbours) plus gusts that roll across the map west -> east. Each gust
 * hits each tree with its own strength and timing, so the wind ripples
 * through a forest instead of moving it as one block.
 */
Game.Wind = {
    MAX_SHIFT: 2.2,       // pixels the canopy shifts at lean 1
    GUST_INTERVAL: 4,     // seconds between gust fronts
    GUST_SPEED: 9,        // tiles per second
    GUST_WIDTH: 12,       // tiles from front to tail
    IDLE_STRENGTH: 0.22,
    GUST_STRENGTH: 0.9,
    TIMING_JITTER: 0.15,  // seconds a tree may react early/late to a gust

    hash(x, y, salt) {
        const n = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
        return n - Math.floor(n);
    },

    phase(x, y) {
        return this.hash(x, y, 0) * Math.PI * 2;
    },

    /** Gust strength 0-1 at tile (x, y) at `seconds` (the travelling wave itself). */
    gust(x, y, seconds) {
        const spacing = this.GUST_INTERVAL * this.GUST_SPEED;              // tiles between fronts
        const travelled = seconds * this.GUST_SPEED - x - y * 0.35;        // slight diagonal front
        const sinceFront = ((travelled % spacing) + spacing) % spacing;
        if (sinceFront >= this.GUST_WIDTH) return 0;
        const s = Math.sin(Math.PI * sinceFront / this.GUST_WIDTH);
        return s * s;
    },

    /** Which gust (an integer) is passing tile (x, y) at `seconds`. */
    gustIndex(x, y, seconds) {
        const spacing = this.GUST_INTERVAL * this.GUST_SPEED;
        return Math.floor((seconds * this.GUST_SPEED - x - y * 0.35) / spacing);
    },

    /** How strongly this tree feels this particular gust (a mild variation). */
    response(x, y, index) {
        const r = this.hash(x, y, 101 + index * 7.31);
        return 0.65 + 0.35 * r;
    },

    lean(x, y, seconds) {
        const p = this.phase(x, y);
        const idle = Math.sin(seconds * 0.9 + p);
        const delay = (this.hash(x, y, 53) - 0.5) * 2 * this.TIMING_JITTER;
        const t = seconds - delay;
        const g = this.gust(x, y, t) * this.response(x, y, this.gustIndex(x, y, t));
        return clamp(idle * this.IDLE_STRENGTH + g * this.GUST_STRENGTH, -1, 1);
    }
};

/**
 * Cloud shadows: cumulus-like patches drifting east with the wind.
 * density() returns 0 (clear sky) to 1 (full shadow) at a tile position and
 * time. The shape is layered noise (big lumps plus smaller billows, gently
 * warped and stretched along the wind) cut at a threshold, so outlines are
 * irregular with a short soft fringe, and thick cores shade a little darker
 * than thin edges. The whole field translates with the wind, so clouds keep
 * their shape as they move.
 */
Game.Clouds = {
    SPEED_X: 0.8,         // tiles per second (east, with the wind)
    SPEED_Y: 0.2,
    SCALE: 14,            // tiles per base noise cell (roughly cloud size)
    STRETCH: 1.5,         // clouds are this much longer along the wind
    OCTAVES: 4,           // more = more billowy detail on the outline
    WARP: 0.35,           // how much the shapes are twisted and torn
    COVER: 0.6,          // noise level where cloud begins (higher = less cloud)
    EDGE: 0.05,           // fringe width in noise units (smaller = harsher edge)
    THIN: 0.7,            // shadow strength at a cloud's thin edge (cores reach 1)
    MAX_DARKEN: 0.42,     // fraction of light a cloud removes at full sun

    hash(ix, iy) {
        // Integer hash (much cheaper than a sin hash; this runs ~100k times a rebuild).
        let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul((Game.world && Game.world.overworldSeed) | 0, 2246822519);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    },

    // Smooth value noise.
    noise(x, y) {
        const ix = Math.floor(x), iy = Math.floor(y);
        const fx = x - ix, fy = y - iy;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
        const a = this.hash(ix, iy), b = this.hash(ix + 1, iy);
        const c = this.hash(ix, iy + 1), d = this.hash(ix + 1, iy + 1);
        return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    },

    // Fractal noise, normalised to roughly 0-1.
    fbm(x, y) {
        let sum = 0, amp = 0.5, total = 0;
        for (let o = 0; o < this.OCTAVES; o++) {
            sum += this.noise(x, y) * amp;
            total += amp;
            x = x * 2.07 + 13.7;
            y = y * 2.07 + 7.1;
            amp *= 0.5;
        }
        return sum / total;
    },

    /** Shadow strength 0-1 at tile position (x, y) at `seconds`. */
    density(x, y, seconds) {
        let wx = (x - seconds * this.SPEED_X) / (this.SCALE * this.STRETCH);
        let wy = (y - seconds * this.SPEED_Y) / this.SCALE;
        // Warp the coordinates with a slower noise so outlines curl and tear.
        wx += (this.noise(wx * 0.7 + 31.3, wy * 0.7) - 0.5) * this.WARP * 2;
        wy += (this.noise(wx * 0.7, wy * 0.7 + 47.9) - 0.5) * this.WARP * 2;
        const n = this.fbm(wx, wy);
        if (n <= this.COVER - this.EDGE) return 0;
        const edge = clamp((n - this.COVER + this.EDGE) / (2 * this.EDGE), 0, 1);
        const core = clamp((n - this.COVER) / 0.12, 0, 1);
        return edge * edge * (3 - 2 * edge) * (this.THIN + (1 - this.THIN) * core);
    }
};

/**
 * Falling leaves. Trees occasionally drop a leaf; gusts shake many more loose.
 * Leaves ride the wind east, flutter, drift down and fade. Positions are in
 * pixels relative to the active grid's top-left corner. Pure simulation; the
 * renderer only draws `list`.
 */
Game.Leaves = {
    MAX: 90,
    SPAWN_IDLE: 0.004,    // chance per tree per second in calm air
    SPAWN_GUST: 0.3,      // extra chance per second at full gust
    LIFE_MIN: 2.2,        // seconds
    LIFE_MAX: 3.8,
    BASE_DRIFT: 10,       // px/s eastward in calm air
    GUST_DRIFT: 42,       // extra px/s at full gust
    // Deep foliage greens (darker than the grass; the leaf's ground shadow
    // keeps it readable), plus one muted olive for variety.
    COLORS: [
        [52, 112, 34], [44, 98, 30], [62, 126, 40], [38, 88, 28],
        [112, 118, 44]
    ],

    list: [],
    grid: null,
    lastSeconds: null,
    random: Math.random,

    reset() {
        this.list = [];
        this.grid = null;
        this.lastSeconds = null;
    },

    update(grid, seconds) {
        // New area (or first frame): start fresh.
        if (grid !== this.grid || this.lastSeconds === null) {
            this.list = [];
            this.grid = grid;
            this.lastSeconds = seconds;
            return;
        }
        const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
        this.lastSeconds = seconds;
        if (dt <= 0) return;

        const T = Game.config.TILE_SIZE;
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);

        for (let i = this.list.length - 1; i >= 0; i--) {
            const leaf = this.list[i];
            leaf.age += dt;
            const gust = Game.Wind.gust(leaf.x / T, leaf.y / T, seconds);
            const targetVx = this.BASE_DRIFT + gust * this.GUST_DRIFT;
            leaf.vx += (targetVx - leaf.vx) * Math.min(1, dt * 1.5);
            leaf.x += (leaf.vx + Math.sin(seconds * 5 + leaf.phase) * 9) * dt;
            leaf.y += (leaf.fall + Math.cos(seconds * 3.7 + leaf.phase) * 5) * dt;
            if (leaf.age >= leaf.life || leaf.x > cols * T + 8 || leaf.y > rows * T + 8) {
                this.list.splice(i, 1);
            }
        }

        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                if (this.list.length >= this.MAX) return;
                if (grid[y][x].special !== 'tree') continue;
                const rate = this.SPAWN_IDLE + this.SPAWN_GUST * Game.Wind.gust(x, y, seconds);
                if (this.random() >= rate * dt) continue;
                this.list.push({
                    x: (x + 0.2 + this.random() * 0.6) * T,
                    y: (y + 0.1 + this.random() * 0.4) * T,
                    vx: this.BASE_DRIFT,
                    fall: 6 + this.random() * 8,
                    age: 0,
                    life: this.LIFE_MIN + this.random() * (this.LIFE_MAX - this.LIFE_MIN),
                    phase: this.random() * Math.PI * 2,
                    color: this.COLORS[Math.floor(this.random() * this.COLORS.length)]
                });
            }
        }
    },

    /** 0-1 opacity: quick fade in, slow fade out. */
    opacity(leaf) {
        const fadeIn = clamp(leaf.age / 0.3, 0, 1);
        const fadeOut = clamp((leaf.life - leaf.age) / 0.8, 0, 1);
        return Math.min(fadeIn, fadeOut);
    }
};

/**
 * Fireflies: gather in the trees after sunset, wander slowly near a home
 * tree and blink on their own rhythm. Like real fireflies they are busiest in
 * the first couple of hours after sunset, dwindle towards midnight and are
 * gone well before dawn (see SCHEDULE). Positions are pixels relative to the
 * active grid's top-left; the renderer draws them.
 */
Game.Fireflies = {
    MAX: 40,
    PER_TREE: 0.3,        // fireflies per tree at peak activity (before the cap)
    LIFE_MIN: 12,         // seconds each one lingers before fading away
    LIFE_MAX: 26,
    SPEED_MIN: 2,         // px/s
    SPEED_MAX: 5,
    HOME_RANGE: 0.42,     // tiles a firefly strays from its tree's canopy centre
    CANOPY_Y: 0.38,       // canopy centre, as a fraction of the tile height
    CLUSTER_CHANCE: 0.7,  // chance a new firefly joins a tree that already has some
    MAX_PER_TREE: 5,
    // Activity through the night: [minutes after sunset, share of the full swarm].
    // With sunset at 20:00: first ones 20:15, full 20:45-22:30, a few
    // stragglers at midnight, none from 01:00.
    SCHEDULE: [
        [15, 0],
        [45, 1],
        [150, 1],
        [240, 0.15],
        [300, 0]
    ],
    BLINK_ON: 1.1,        // seconds a blink lasts
    PERIOD_MIN: 1.8,      // seconds between blinks
    PERIOD_MAX: 3.4,

    list: [],
    grid: null,
    lastSeconds: null,
    random: Math.random,

    reset() {
        this.list = [];
        this.grid = null;
        this.lastSeconds = null;
    },

    /** Share of the full swarm (0-1) out at a given time, from SCHEDULE. */
    activity(minutes) {
        const day = Game.Clock.MINUTES_PER_DAY;
        const sinceSunset = ((minutes - Game.Clock.NIGHT_START) % day + day) % day;
        const points = this.SCHEDULE;
        if (sinceSunset <= points[0][0] || sinceSunset >= points[points.length - 1][0]) return 0;
        for (let i = 0; i < points.length - 1; i++) {
            const [m0, a0] = points[i];
            const [m1, a1] = points[i + 1];
            if (sinceSunset >= m0 && sinceSunset <= m1) {
                const t = (sinceSunset - m0) / Math.max(1, m1 - m0);
                const eased = t * t * (3 - 2 * t);
                return a0 + (a1 - a0) * eased;
            }
        }
        return 0;
    },

    treesIn(grid) {
        const trees = [];
        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < gridWidth(grid); x++) {
                if (grid[y][x].special === 'tree') trees.push({x, y});
            }
        }
        return trees;
    },

    targetCount(trees, minutes) {
        return Math.min(this.MAX, Math.round(trees.length * this.PER_TREE * this.activity(minutes)));
    },

    update(grid, seconds, minutes) {
        if (grid !== this.grid || this.lastSeconds === null) {
            // New screen: it's already been dark here, so the fireflies are
            // already out. Fill to the full population at once, at staggered
            // points in their lives so they don't all fade in together.
            this.list = [];
            this.grid = grid;
            this.lastSeconds = seconds;
            const trees = this.treesIn(grid);
            const target = this.targetCount(trees, minutes);
            for (let i = 0; i < target; i++) {
                const f = this.spawn(grid, trees);
                if (!f) break;
                f.age = 1.5 + this.random() * (f.life * 0.7 - 1.5);
            }
            return;
        }
        const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
        this.lastSeconds = seconds;
        if (dt <= 0) return;

        const T = Game.config.TILE_SIZE;
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);

        // Move and age.
        for (let i = this.list.length - 1; i >= 0; i--) {
            const f = this.list[i];
            f.age += dt;
            // Wander: heading drifts smoothly; steer home if straying too far.
            f.heading += Math.sin(seconds * 0.8 + f.phase) * 1.4 * dt;
            const dxHome = f.homeX - f.x;
            const dyHome = f.homeY - f.y;
            if (Math.hypot(dxHome, dyHome) > this.HOME_RANGE * T) {
                const toHome = Math.atan2(dyHome, dxHome);
                let turn = toHome - f.heading;
                turn = Math.atan2(Math.sin(turn), Math.cos(turn));
                f.heading += clamp(turn, -3 * dt, 3 * dt);
            }
            f.x = clamp(f.x + Math.cos(f.heading) * f.speed * dt, 2, cols * T - 2);
            f.y = clamp(f.y + Math.sin(f.heading) * f.speed * dt, 2, rows * T - 2);
            if (f.age >= f.life) this.list.splice(i, 1);
        }

        // Keep the population in step with the darkness and the trees nearby.
        const trees = this.treesIn(grid);
        const target = this.targetCount(trees, minutes);
        // Too many (dawn coming): let the extras fade out soon.
        let excess = this.list.length - target;
        for (let i = 0; i < this.list.length && excess > 0; i++) {
            const f = this.list[i];
            if (f.life - f.age > 1.5) { f.life = f.age + 1.5; excess--; }
        }
        // Too few (dusk, or old ones expiring): new ones appear, faster the
        // further below the target we are.
        const deficit = target - this.list.length;
        if (deficit > 0 && this.random() < dt * Math.max(3, deficit)) {
            this.spawn(grid, trees);
        }
    },

    /**
     * Add one firefly in a canopy. Most join a tree that already has some
     * (up to MAX_PER_TREE), so they gather in little clusters.
     */
    spawn(grid, trees) {
        if (!trees.length) return null;
        const T = Game.config.TILE_SIZE;
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);

        let homeX, homeY;
        const buddy = this.list.length > 0 && this.random() < this.CLUSTER_CHANCE
            ? this.list[Math.floor(this.random() * this.list.length)]
            : null;
        const buddyTreeCount = buddy
            ? this.list.filter(f => f.homeX === buddy.homeX && f.homeY === buddy.homeY).length
            : 0;
        if (buddy && buddyTreeCount < this.MAX_PER_TREE) {
            homeX = buddy.homeX;
            homeY = buddy.homeY;
        } else {
            const home = trees[Math.floor(this.random() * trees.length)];
            homeX = (home.x + 0.5) * T;
            homeY = (home.y + this.CANOPY_Y) * T;
        }
        const angle = this.random() * Math.PI * 2;
        const dist = this.random() * this.HOME_RANGE * 0.8 * T;
        const firefly = {
            homeX, homeY,
            x: clamp(homeX + Math.cos(angle) * dist, 2, cols * T - 2),
            y: clamp(homeY + Math.sin(angle) * dist, 2, rows * T - 2),
            heading: this.random() * Math.PI * 2,
            speed: this.SPEED_MIN + this.random() * (this.SPEED_MAX - this.SPEED_MIN),
            phase: this.random() * Math.PI * 2,
            period: this.PERIOD_MIN + this.random() * (this.PERIOD_MAX - this.PERIOD_MIN),
            blinkOffset: this.random() * 10,
            age: 0,
            life: this.LIFE_MIN + this.random() * (this.LIFE_MAX - this.LIFE_MIN)
        };
        this.list.push(firefly);
        return firefly;
    },

    /** 0-1 glow right now: a soft blink, faded in/out over the firefly's life. */
    glow(f, seconds) {
        const u = ((seconds + f.blinkOffset) % f.period + f.period) % f.period;
        const blink = u < this.BLINK_ON ? Math.sin(Math.PI * u / this.BLINK_ON) : 0;
        const fade = Math.min(clamp(f.age / 1.5, 0, 1), clamp((f.life - f.age) / 1.5, 0, 1));
        return blink * fade;
    }
};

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
