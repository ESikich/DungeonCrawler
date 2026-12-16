/** =========================
 *  Outdoor ambience: wind, cloud shapes and drift, falling leaves, fireflies
 *  ========================= */

(function() {
    const {gridWidth, gridHeight, clamp} = Game.Util;
    const {Tile} = Game;

    /**
     * Wind for swaying trees. lean() is how far a tree's canopy shifts, in units
     * of MAX_SHIFT pixels: a slow idle sway (each tree out of step with its
     * neighbours) plus gusts that roll across the map west -> east. Each gust
     * hits each tree with its own strength and timing, so the wind ripples
     * through a forest instead of moving it as one block.
     */
    Game.Wind = {
        MAX_SHIFT: 2.2,       // pixels the canopy shifts at lean 1
        GUST_INTERVAL: 4,     // seconds between gust fronts in an average wind
        GUST_SPEED: 9,        // tiles per second the gust fronts travel in an average wind
        GUST_WIDTH: 12,       // tiles from front to tail
        IDLE_STRENGTH: 0.22,
        GUST_STRENGTH: 0.9,
        TIMING_JITTER: 0.15,  // seconds a tree may react early/late to a gust
        // Set from the weather each frame (see drive()). strength: how hard the
        // wind blows (1 = an average 10 mph breeze); gusts: how hard the gusts
        // hit (1 = 10 mph gusts); direction: which way trees lean across the
        // screen (1 east, -1 west); dirX/dirY: where the wind blows to.
        strength: 1,
        gusts: 1,
        direction: 1,
        dirX: 1,
        dirY: 0,
        // How far the train of gust fronts has travelled (tiles), built up frame
        // by frame so the gusts can speed up, slow down and turn with the wind.
        // null: not driven by the weather; the fronts run at GUST_SPEED.
        travel: null,
        travelSeconds: 0,
        travelSpeed: 0,

        /**
         * Follow the weather (call once a frame): the wind blowing towards
         * (dirX, dirY) at `strength`, with gusts of `gusts`. Gust fronts ride the
         * wind, so a stronger wind brings them faster and more often.
         */
        drive(seconds, dirX, dirY, strength, gusts) {
            const length = Math.hypot(dirX, dirY);
            if (length > 1e-6) { this.dirX = dirX / length; this.dirY = dirY / length; }
            this.strength = strength;
            this.gusts = gusts;
            // Trees sway across the screen; a wind straight up or down it shows less.
            this.direction = (this.dirX < 0 ? -1 : 1) * Math.max(0.4, Math.min(1, Math.abs(this.dirX) * 1.5));
            const speed = this.GUST_SPEED * clamp(strength, 0.35, 3);
            if (this.travel === null) this.travel = seconds * this.GUST_SPEED;
            else this.travel += this.travelSpeed * clamp(seconds - this.travelSeconds, 0, 0.25);
            this.travelSeconds = seconds;
            this.travelSpeed = speed;
        },

        /** Stop following the weather (back to steady eastward gusts). */
        undrive() {
            Object.assign(this, {strength: 1, gusts: 1, direction: 1, dirX: 1, dirY: 0, travel: null, travelSeconds: 0, travelSpeed: 0});
        },

        hash(x, y, salt) {
            const n = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
            return n - Math.floor(n);
        },

        phase(x, y) {
            return this.hash(x, y, 0) * Math.PI * 2;
        },

        // How far the gust train has come by `seconds`, minus how far downwind
        // tile (x, y) is (with a slight slant to the fronts).
        travelled(x, y, seconds) {
            const run = this.travel === null
                ? seconds * this.GUST_SPEED
                : this.travel + (seconds - this.travelSeconds) * this.travelSpeed;
            const along = x * this.dirX + y * this.dirY;
            const across = -x * this.dirY + y * this.dirX;
            return run - along - across * 0.35;
        },

        /** Gust strength 0-1 at tile (x, y) at `seconds` (the travelling wave itself). */
        gust(x, y, seconds) {
            const spacing = this.GUST_INTERVAL * this.GUST_SPEED;              // tiles between fronts
            const travelled = this.travelled(x, y, seconds);
            const sinceFront = ((travelled % spacing) + spacing) % spacing;
            if (sinceFront >= this.GUST_WIDTH) return 0;
            const s = Math.sin(Math.PI * sinceFront / this.GUST_WIDTH);
            return s * s;
        },

        /** Which gust (an integer) is passing tile (x, y) at `seconds`. */
        gustIndex(x, y, seconds) {
            const spacing = this.GUST_INTERVAL * this.GUST_SPEED;
            return Math.floor(this.travelled(x, y, seconds) / spacing);
        },

        /** How strongly this tree feels this particular gust (a mild variation). */
        response(x, y, index) {
            const r = this.hash(x, y, 101 + index * 7.31);
            return 0.65 + 0.35 * r;
        },

        /**
         * How far the tree (or reed, or grass) at (x, y) leans at `seconds`,
         * -1 to 1. Trees, their shadows, reeds and plants all ask for the
         * same tiles each frame: what's fixed for a spot (its phase and its
         * timing) is worked out once, its response to a gust once a gust, and
         * the lean once a frame (see spot).
         */
        lean(x, y, seconds) {
            const s = this.spot(x, y);
            const version = this.stateVersion();
            if (s.seconds === seconds && s.version === version) return s.lean;
            const idle = Math.sin(seconds * 0.9 + s.phase);
            const t = seconds - s.delay;
            const index = this.gustIndex(x, y, t);
            if (index !== s.gustIndex) { s.gustIndex = index; s.response = this.response(x, y, index); }
            const g = this.gust(x, y, t) * s.response;
            // Calm air barely stirs the trees; strong gusts bend them hard.
            const idleScale = Math.min(1.6, 0.35 + 0.65 * this.strength);
            s.lean = clamp((idle * this.IDLE_STRENGTH * idleScale + g * this.GUST_STRENGTH * this.gusts) * this.direction, -1, 1);
            s.seconds = seconds;
            s.version = version;
            return s.lean;
        },

        // What's kept for each spot asked about, by x then y: {phase, delay,
        // gustIndex, response, and the last lean with its seconds and state
        // version}. Emptied when it grows past SPOTS_MAX (the player has
        // walked on), and when TIMING_JITTER changes.
        SPOTS_MAX: 8192,
        _spots: new Map(),
        _spotCount: 0,
        _jitter: null,
        spot(x, y) {
            if (this._jitter !== this.TIMING_JITTER || this._spotCount > this.SPOTS_MAX) {
                this._spots.clear();
                this._spotCount = 0;
                this._jitter = this.TIMING_JITTER;
            }
            let column = this._spots.get(x);
            if (!column) { column = new Map(); this._spots.set(x, column); }
            let s = column.get(y);
            if (!s) {
                s = {phase: this.phase(x, y), delay: (this.hash(x, y, 53) - 0.5) * 2 * this.TIMING_JITTER,
                    gustIndex: NaN, response: 0, seconds: NaN, version: -1, lean: 0};
                column.set(y, s);
                this._spotCount++;
            }
            return s;
        },

        // A number that changes whenever anything the lean depends on (besides
        // the spot and the time) does: set through drive(), or straight on.
        _state: [],
        _version: 0,
        stateVersion() {
            const st = this._state;
            if (st[0] !== this.strength || st[1] !== this.gusts || st[2] !== this.direction || st[3] !== this.dirX ||
                st[4] !== this.dirY || st[5] !== this.travel || st[6] !== this.travelSeconds || st[7] !== this.travelSpeed ||
                st[8] !== this.IDLE_STRENGTH || st[9] !== this.GUST_STRENGTH || st[10] !== this.GUST_INTERVAL ||
                st[11] !== this.GUST_SPEED || st[12] !== this.GUST_WIDTH) {
                this._state = [this.strength, this.gusts, this.direction, this.dirX, this.dirY, this.travel,
                    this.travelSeconds, this.travelSpeed, this.IDLE_STRENGTH, this.GUST_STRENGTH,
                    this.GUST_INTERVAL, this.GUST_SPEED, this.GUST_WIDTH];
                this._version++;
            }
            return this._version;
        }
    };

    /**
     * Cloud shapes: cumulus-like patches drifting east with the wind. This only
     * draws the shapes; how much of the sky is clouded, and how dark the clouds
     * are, is up to the weather (Game.Weather.sky).
     *
     * The shape is layered noise (big lumps plus smaller billows, gently warped
     * and stretched along the wind) cut at a threshold, so outlines are
     * irregular with a short soft fringe, and thick cores shade a little darker
     * than thin edges. threshold(share) gives the cut that clouds that share of
     * the sky. The whole field translates with the wind, so clouds keep their
     * shape as they move, and they grow or shrink in place as the cover changes.
     */
    Game.Clouds = {
        SPEED_X: 0.8,         // tiles per second (east, with the wind)
        SPEED_Y: 0.2,
        SCALE: 14,            // tiles per base noise cell (roughly cloud size)
        STRETCH: 1.5,         // clouds are this much longer along the wind
        OCTAVES: 4,           // more = more billowy detail on the outline
        WARP: 0.35,           // how much the shapes are twisted and torn
        EDGE: 0.05,           // fringe width in noise units (smaller = harsher edge)
        THIN: 0.7,            // shadow strength at a cloud's thin edge (cores reach 1)
        _levels: null,        // sorted sample of the noise, for threshold()

        // The clouds ride the wind on game time: their offset (in tiles) builds
        // up from the weather's wind for every game minute that passes, so they
        // turn and slow with it, stand still when the clock does (night between
        // turns, menus, deep forest), and race by while you sleep. The shown
        // offset (driftX, driftY) eases after the true one, so a turn's minutes
        // glide rather than jump.
        DRIFT_SPEED: 0.2,         // tiles per game minute in an average (10 mph) wind
        DRIFT_EASE_SECONDS: 0.2,  // how quickly the shown clouds catch up
        DRIFT_SNAP_TILES: 25,     // further behind than this (a long sleep, a time jump): snap
        DRIFT_CARRY_SLACK: 2,     // minutes: a dropped clock fraction (at sunset) is not time running back
        driftX: 0,
        driftY: 0,
        _target: {x: 0, y: 0, minutes: null},
        _lastSeconds: null,

        /** Once a frame: move the clouds with the wind of `sky` (Game.Weather.sky()). */
        drift(seconds, sky) {
            const target = this._target;
            const minutes = Game.Clock.preciseMinutes();
            let dm = target.minutes === null ? 0 : minutes - target.minutes;
            if (dm < 0 && dm > -this.DRIFT_CARRY_SLACK) dm = 0;
            else target.minutes = minutes;
            target.x += sky.windX * this.DRIFT_SPEED * dm;
            target.y += sky.windY * this.DRIFT_SPEED * dm;

            const dt = this._lastSeconds === null ? 0 : clamp(seconds - this._lastSeconds, 0, 0.25);
            this._lastSeconds = seconds;
            const gx = target.x - this.driftX, gy = target.y - this.driftY;
            const k = Math.hypot(gx, gy) > this.DRIFT_SNAP_TILES ? 1 : 1 - Math.exp(-dt / this.DRIFT_EASE_SECONDS);
            this.driftX += gx * k;
            this.driftY += gy * k;
        },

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

        /**
         * The noise threshold that clouds `share` (0-1) of the sky. Measured once
         * from a sample of the noise, so a share asked for is the share you see.
         * At 1 the whole sky is thick cloud; at 0 there is none.
         */
        threshold(share) {
            const seed = Game.world && Game.world.overworldSeed;
            if (!this._levels || this._levelsSeed !== seed) {
                this._levelsSeed = seed;
                const levels = [];
                for (let y = 0; y < 300; y += 2.3) {
                    for (let x = 0; x < 300; x += 2.3) levels.push(this.field(x, y, 0));
                }
                this._levels = levels.sort((a, b) => a - b);
            }
            const levels = this._levels;
            // The noise stays within 0-1, so these are past every possible value.
            const none = 1 + this.EDGE + 0.01;
            const full = levels[0] - this.EDGE - 0.12;  // cores everywhere
            const fullest = Math.min(full, -this.EDGE);
            if (share <= 0) return none;
            if (share >= 1) return fullest;
            const q = levels[Math.min(levels.length - 1, Math.floor((1 - share) * levels.length))];
            // Nearly overcast: close the last gaps and thicken it all smoothly.
            const closing = clamp((share - 0.9) / 0.1, 0, 1);
            return q + (full - q) * closing * closing;
        },

        /** Shadow strength 0-1 at tile position (x, y) at `seconds`, cut at noise `threshold`. */
        density(x, y, seconds, threshold) {
            return this.shape(this.field(x, y, seconds), threshold);
        },

        /** The raw cloud noise (roughly 0-1, higher = thicker) at a tile position and time. */
        field(x, y, seconds) {
            let wx = (x - seconds * this.SPEED_X) / (this.SCALE * this.STRETCH);
            let wy = (y - seconds * this.SPEED_Y) / this.SCALE;
            // Warp the coordinates with a slower noise so outlines curl and tear.
            wx += (this.noise(wx * 0.7 + 31.3, wy * 0.7) - 0.5) * this.WARP * 2;
            wy += (this.noise(wx * 0.7, wy * 0.7 + 47.9) - 0.5) * this.WARP * 2;
            return this.fbm(wx, wy);
        },

        /** Shadow strength 0-1 for cloud noise `n`, with cloud where the noise passes `cover`. */
        shape(n, cover) {
            if (n <= cover - this.EDGE) return 0;
            const edge = clamp((n - cover + this.EDGE) / (2 * this.EDGE), 0, 1);
            const core = clamp((n - cover) / 0.12, 0, 1);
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
        BASE_DRIFT: 10,       // px/s downwind in an average breeze
        GUST_DRIFT: 42,       // extra px/s at full gust (average gusts)
        SPAWN_RAIN: 0.12,     // extra chance per tree per second in a downpour (rain beats leaves down)
        RAIN_FALL: 2,         // a downpour makes wet leaves fall this much faster...
        RAIN_DRIFT: 0.4,      // ...and drift this much less
        // Deep foliage greens (darker than the grass; the leaf's ground shadow
        // keeps it readable), plus one muted olive for variety.
        COLORS: [
            [52, 112, 34], [44, 98, 30], [62, 126, 40], [38, 88, 28],
            [112, 118, 44]
        ],

        list: [],
        pool: [],             // spent leaves, reused so falling leaves allocate nothing
        paints: new Map(),    // packed rgb -> {color, base, light, dark}: a leaf's colour and its fill styles, shared
        grid: null,
        lastSeconds: null,
        random: Math.random,
        // Optional: (grid, x, y) -> {rate, leaves} for the tree there, or null for
        // the defaults. rate multiplies how often it drops a leaf; leaves is its
        // sprite's leaf pixels, [x, y, r, g, b] in a SPRITE_SIZE sprite: a leaf
        // starts at one of them, in its colour. No leaf pixels, no leaves.
        source: null,
        SPRITE_SIZE: 32,

        reset() {
            this.recycle();
            this.grid = null;
            this.lastSeconds = null;
        },

        /** Every leaf back to the pool. */
        recycle() {
            for (const leaf of this.list) this.pool.push(leaf);
            this.list.length = 0;
        },

        /** The shared paint for colour (r, g, b): the colour and its body, highlight and edge fill styles. */
        paint(r, g, b) {
            const key = (r << 16) | (g << 8) | b;
            let paint = this.paints.get(key);
            if (!paint) {
                const rgb = c => `rgb(${c.join(',')})`;
                const color = Object.freeze([r, g, b]);
                paint = {
                    color,
                    base: rgb(color),
                    light: rgb(color.map(c => Math.min(255, Math.floor(c * 1.15 + 20)))),
                    dark: rgb(color.map(c => Math.floor(c * 0.6)))
                };
                this.paints.set(key, paint);
            }
            return paint;
        },

        /**
         * Advance to `seconds`. Leaves ride Game.Wind (its strength, gusts and
         * direction); `rain` (0-1, rain not snow) knocks more down and drags
         * them to the ground sooner.
         */
        update(grid, seconds, rain = 0, yard = null) {
            const area = yard ? yard.yardTrees : grid;
            // New area (or first frame): start fresh.
            if (area !== this.grid || this.lastSeconds === null) {
                this.recycle();
                this.grid = area;
                this.lastSeconds = seconds;
                return;
            }
            const dt = clamp(seconds - this.lastSeconds, 0, 0.1);
            this.lastSeconds = seconds;
            if (dt <= 0) return;

            const T = Game.config.TILE_SIZE;
            const cols = yard ? Game.config.SCREEN_WIDTH : gridWidth(grid);
            const rows = yard ? Game.config.SCREEN_HEIGHT : gridHeight(grid);

            const wind = Game.Wind;
            const heavy = 1 - this.RAIN_DRIFT * rain;
            // Move, and keep the ones still airborne in order, in place.
            const list = this.list;
            let kept = 0;
            for (let i = 0; i < list.length; i++) {
                const leaf = list[i];
                leaf.age += dt;
                // Blown downwind: a steady drift plus a push from each passing gust.
                const gust = wind.gust(leaf.x / T + (yard?.yardOffset.x ?? 0), leaf.y / T + (yard?.yardOffset.y ?? 0), seconds);
                const speed = (this.BASE_DRIFT * wind.strength + gust * this.GUST_DRIFT * wind.gusts) * heavy;
                const ease = Math.min(1, dt * 1.5);
                leaf.vx += (speed * wind.dirX - leaf.vx) * ease;
                leaf.vy = (leaf.vy || 0) + (speed * wind.dirY - (leaf.vy || 0)) * ease;
                leaf.x += (leaf.vx + Math.sin(seconds * 5 + leaf.phase) * 9) * dt;
                leaf.y += (leaf.vy + leaf.fall * (1 + this.RAIN_FALL * rain) + Math.cos(seconds * 3.7 + leaf.phase) * 5) * dt;
                if (leaf.age >= leaf.life || leaf.x > cols * T + 8 || leaf.x < -8 || leaf.y > rows * T + 8 || leaf.y < -8) {
                    this.pool.push(leaf);
                } else {
                    list[kept++] = leaf;
                }
            }
            list.length = kept;

            const shed = (px, py, span, x, y, source) => {
                if (source && (source.rate <= 0 || (source.leaves && !source.leaves.length))) return;
                const rate = (this.SPAWN_IDLE + this.SPAWN_GUST * wind.gust(x, y, seconds) * wind.gusts + this.SPAWN_RAIN * rain) *
                    (source ? source.rate : 1);
                if (this.random() >= rate * dt) return;
                let lx, ly, paint;
                if (source && source.leaves) {
                    // From a real leaf of the sprite, in its colour.
                    const leaf = source.leaves[Math.floor(this.random() * source.leaves.length)];
                    lx = px + (leaf[0] + this.random()) * span / this.SPRITE_SIZE;
                    ly = py + (leaf[1] + this.random()) * span / this.SPRITE_SIZE;
                    paint = this.paint(leaf[2], leaf[3], leaf[4]);
                } else {
                    lx = px + (0.2 + this.random() * 0.6) * span;
                    ly = py + (0.1 + this.random() * 0.4) * span;
                    const [r, g, b] = this.COLORS[Math.floor(this.random() * this.COLORS.length)];
                    paint = this.paint(r, g, b);
                }
                const leaf = this.pool.pop() ?? {};
                leaf.x = lx;
                leaf.y = ly;
                leaf.vx = this.BASE_DRIFT * wind.strength * wind.dirX * heavy;
                leaf.vy = this.BASE_DRIFT * wind.strength * wind.dirY * heavy;
                leaf.fall = 6 + this.random() * 8;
                leaf.age = 0;
                // Rain brings them down sooner.
                leaf.life = (this.LIFE_MIN + this.random() * (this.LIFE_MAX - this.LIFE_MIN)) * (1 - 0.35 * rain);
                leaf.phase = this.random() * Math.PI * 2;
                leaf.color = paint.color;
                leaf.paint = paint;
                this.list.push(leaf);
            };
            if (yard) {
                for (const tree of yard.yardTrees) {
                    if (this.list.length >= this.MAX) return;
                    shed(tree.px,tree.py,tree.span,tree.windX,tree.windY,tree.source);
                }
                return;
            }
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    if (this.list.length >= this.MAX) return;
                    if (grid[y][x].kind === 'tree') shed(x*T,y*T,T,x,y,this.source?.(grid,x,y));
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
     * Fireflies gather around trees, tall grass and ferns after sunset, wander
     * near their home tile and blink on their own rhythm. Plants host them in
     * proportion to how much water is within WATER_RANGE (see waterCount). Like real fireflies they are busiest in
     * the first couple of hours after sunset, dwindle towards midnight and are
     * gone well before dawn (see SCHEDULE). Positions are pixels relative to the
     * active grid's top-left; the renderer draws them.
     */
    Game.Fireflies = {
        MAX: 160,
        PER_WATER_TILE: 0.1,  // fireflies at peak activity (before the cap) per water tile near a tree, summed over trees
        WATER_RANGE: 4,       // tiles: water this close to a tree counts towards its fireflies
        LIFE_MIN: 12,         // seconds each one lingers before fading away
        LIFE_MAX: 26,
        SPEED_MIN: 2,         // px/s
        SPEED_MAX: 5,
        HOME_RANGE: 0.42,     // tiles a firefly strays from its tree's canopy centre
        CANOPY_Y: 0.38,       // canopy centre, as a fraction of the tile height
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
        pool: [],             // faded fireflies, reused so the swarm allocates nothing
        grid: null,
        lastSeconds: null,
        random: Math.random,

        reset() {
            this.recycle();
            this.grid = null;
            this.lastSeconds = null;
            this._treeCache = null;
        },

        /** Every firefly back to the pool. */
        recycle() {
            for (const f of this.list) this.pool.push(f);
            this.list.length = 0;
        },

        /** Share of the full swarm (0-1) out at a given time, from SCHEDULE. */
        activity(minutes) {
            const day = Game.Clock.MINUTES_PER_DAY;
            const sinceSunset = ((minutes - Game.Clock.sunset()) % day + day) % day;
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

        /** Water tiles within WATER_RANGE tiles (straight-line) of (x, y). */
        waterCount(grid, x, y) {
            const r = this.WATER_RANGE;
            const cols = gridWidth(grid), rows = gridHeight(grid);
            let count = 0;
            for (let dy = -r; dy <= r; dy++) {
                const ty = y + dy;
                if (ty < 0 || ty >= rows) continue;
                for (let dx = -r; dx <= r; dx++) {
                    const tx = x + dx;
                    if (tx < 0 || tx >= cols || dx * dx + dy * dy > r * r) continue;
                    if (Tile.isWater(grid[ty][tx])) count++;
                }
            }
            return count;
        },

        /** Trees and meadow plants weighted by nearby water (cached per grid). */
        treesIn(grid) {
            if (this._treeCache && this._treeCache.grid === grid) return this._treeCache.trees;
            const trees = [];
            for (let y = 0; y < gridHeight(grid); y++) {
                for (let x = 0; x < gridWidth(grid); x++) {
                    if (grid[y][x].kind !== 'tree') {
                        const plant = Game.Foliage.meadowClump(grid,x,y);
                        if (!plant || (plant.needsTree && !Game.Foliage.besideTree(grid,x,y))) continue;
                    }
                    const weight = this.waterCount(grid, x, y);
                    if (weight > 0) trees.push({x, y, weight});
                }
            }
            this._treeCache = {grid, trees};
            return trees;
        },

        /** Trees' total weight (a tree without one counts as 1). */
        treeWeight(trees) {
            let total = 0;
            for (const t of trees) total += t.weight === undefined ? 1 : t.weight;
            return total;
        },

        /** Pick a tree at random, in proportion to its weight. */
        pickTree(trees) {
            let r = this.random() * this.treeWeight(trees);
            for (const t of trees) {
                r -= t.weight === undefined ? 1 : t.weight;
                if (r < 0) return t;
            }
            return trees[trees.length - 1];
        },

        /** How many should be out; `shelter` (0-1) is the share kept in by rain or cold. */
        targetCount(trees, minutes, shelter = 0) {
            return Math.min(this.MAX, Math.round(this.treeWeight(trees) * this.PER_WATER_TILE * this.activity(minutes) * clamp(1 - shelter, 0, 1)));
        },

        /** Shelter from the weather: even a drizzle keeps most in; they don't fly below about 55°F. */
        shelter(rain, tempF) {
            return Math.max(clamp(rain * 4, 0, 1), clamp((62 - tempF) / 8, 0, 1));
        },

        update(grid, seconds, minutes, shelter = 0) {
            if (grid !== this.grid || this.lastSeconds === null) {
                // New screen: it's already been dark here, so the fireflies are
                // already out. Fill to the full population at once, at staggered
                // points in their lives so they don't all fade in together.
                this.recycle();
                this.grid = grid;
                this.lastSeconds = seconds;
                const trees = this.treesIn(grid);
                const target = this.targetCount(trees, minutes, shelter);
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

            // Move and age, keeping the ones still out in order, in place.
            const list = this.list;
            let kept = 0;
            for (let i = 0; i < list.length; i++) {
                const f = list[i];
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
                if (f.age >= f.life) this.pool.push(f);
                else list[kept++] = f;
            }
            list.length = kept;

            // Keep the population in step with the darkness and the trees nearby.
            const trees = this.treesIn(grid);
            const target = this.targetCount(trees, minutes, shelter);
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

        /** Add one firefly in a canopy, at a tree picked at random by its water (see pickTree). */
        spawn(grid, trees) {
            if (!trees.length) return null;
            const T = Game.config.TILE_SIZE;
            const cols = gridWidth(grid);
            const rows = gridHeight(grid);

            const home = this.pickTree(trees);
            const homeX = (home.x + 0.5) * T;
            const homeY = (home.y + this.CANOPY_Y) * T;
            const angle = this.random() * Math.PI * 2;
            const dist = this.random() * this.HOME_RANGE * 0.8 * T;
            const firefly = this.pool.pop() ?? {};
            firefly.homeX = homeX;
            firefly.homeY = homeY;
            firefly.x = clamp(homeX + Math.cos(angle) * dist, 2, cols * T - 2);
            firefly.y = clamp(homeY + Math.sin(angle) * dist, 2, rows * T - 2);
            firefly.heading = this.random() * Math.PI * 2;
            firefly.speed = this.SPEED_MIN + this.random() * (this.SPEED_MAX - this.SPEED_MIN);
            firefly.phase = this.random() * Math.PI * 2;
            firefly.period = this.PERIOD_MIN + this.random() * (this.PERIOD_MAX - this.PERIOD_MIN);
            firefly.blinkOffset = this.random() * 10;
            firefly.age = 0;
            firefly.life = this.LIFE_MIN + this.random() * (this.LIFE_MAX - this.LIFE_MIN);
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
})();
