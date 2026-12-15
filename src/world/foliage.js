/**
 * Fall foliage: when each tree turns, how far its colour goes, and when it
 * drops its leaves.
 *
 * Timing follows the standard leaf-senescence model (Delpierre et al. 2009,
 * later fitted to New England fall colour): once the days get shorter than a
 * species' threshold, colouring starts, and each cool day pushes it along
 * (colder = more). Frosty nights push harder. When a tree reaches full
 * colour it starts dropping leaves after a few days; windy and rainy days
 * strip them faster. All of it runs on Game.WeatherSim, so a warm September
 * gives a late fall, an early cold snap an early one, and the same world
 * seed always gives the same fall.
 * scripts/calibrate-foliage.js checks the timing against the Twin Cities: color starts
 * in late September, the metro peaks mid to late October with maples before
 * oaks, and most trees are bare by early November. Some oaks hold brown
 * leaves all winter.
 *
 * Every tree has a species (in stands) and its own quirks: a few days early
 * or late, a final colour around its species', a shade and a patch pattern
 * (see the renderer). Colour is a position along PATH: 0 green, 1 gold,
 * 2 amber, 3 orange, 4 scarlet, 5 crimson; in between blends two ramps.
 *
 * Spring is a placeholder for now: trees stay bare until LEAF_OUT, then
 * summer returns.
 */
Game.Foliage = (function() {
    const {gridWidth, gridHeight, clamp} = Game.Util;
    const LATITUDE = 44.98;

    // Leaf ramps, dark -> light, 16 steps, exactly as in assets/source/foliage/foliageRamps.png
    // (scripts/build-foliage-art.js matches the sprite sheet against these).
    const SOURCE_RAMPS = {
        gold: [[32, 28, 22], [44, 35, 24], [57, 42, 26], [80, 58, 26], [102, 73, 25], [125, 88, 24], [148, 104, 24], [161, 117, 27], [175, 130, 29], [188, 143, 32], [202, 156, 34], [215, 169, 37], [225, 182, 56], [235, 196, 76], [245, 210, 95], [255, 223, 114]],
        amber: [[35, 27, 23], [50, 34, 24], [65, 40, 26], [87, 52, 26], [109, 64, 25], [131, 75, 24], [153, 87, 24], [168, 98, 27], [183, 109, 29], [199, 120, 32], [214, 131, 34], [229, 142, 37], [236, 155, 54], [242, 168, 72], [248, 182, 89], [255, 195, 106]],
        orange: [[37, 26, 22], [53, 32, 25], [69, 39, 28], [90, 46, 28], [112, 52, 28], [133, 58, 29], [154, 65, 29], [167, 75, 31], [180, 85, 33], [194, 94, 36], [207, 104, 38], [220, 114, 40], [229, 128, 50], [238, 142, 60], [246, 155, 71], [255, 169, 81]],
        scarlet: [[36, 25, 26], [54, 30, 32], [71, 35, 38], [90, 36, 40], [110, 36, 41], [129, 36, 42], [148, 37, 44], [161, 44, 46], [173, 51, 48], [186, 57, 51], [198, 64, 53], [211, 71, 55], [219, 80, 60], [227, 90, 66], [235, 100, 71], [243, 109, 76]],
        crimson: [[33, 25, 29], [48, 29, 36], [64, 33, 43], [80, 34, 46], [96, 34, 50], [112, 34, 54], [128, 35, 57], [139, 39, 60], [150, 43, 63], [162, 46, 67], [173, 50, 70], [184, 54, 73], [196, 63, 80], [208, 72, 86], [220, 81, 92], [232, 90, 99]],
        // Summer green, fitted to assets/sprites/terrain/tree.png's canopy.
        green: [[22, 30, 20], [15, 55, 32], [19, 70, 33], [23, 78, 37], [26, 87, 39], [33, 100, 43], [37, 113, 45], [46, 123, 44], [48, 130, 45], [61, 138, 42], [71, 150, 42], [83, 159, 40], [99, 171, 39], [118, 184, 45], [144, 201, 60], [169, 221, 73]]
    };
    // Dead oak leaves: the amber ramp, browned and dulled.
    SOURCE_RAMPS.withered = SOURCE_RAMPS.amber.map(c => {
        const grey = (c[0] + c[1] + c[2]) / 3;
        return [Math.round((c[0] * 0.55 + grey * 0.45) * 0.8), Math.round((c[1] * 0.55 + grey * 0.45) * 0.72), Math.round((c[2] * 0.55 + grey * 0.45) * 0.62)];
    });

    // What is drawn: the fall ramps toned down for the CRT, which boosts
    // saturation and brightness on top (so bright, saturated leaves glow).
    // SATURATION scales colour away from grey (1 = as painted). BRIGHTNESS
    // scales the ramp, dimming the light steps a little more than the dark
    // ones. The darkest steps outline the canopy and every leaf clump; as
    // painted they are near-black, so they are lifted toward a dark shade of
    // the ramp's own colour (OUTLINE_LIFT: how far, for step 0; less for 1-3).
    // The green ramp is left alone so turning trees match the summer sprite.
    const SATURATION = 0.58;
    const BRIGHTNESS = 0.92;
    const OUTLINE_LIFT = 0.6;
    function displayRamp(ramp) {
        return ramp.map((c, k) => {
            let out = c;
            if (k < 4) {
                const t = OUTLINE_LIFT * (1 - k / 4);
                out = out.map((v, i) => v + (ramp[4][i] * 0.85 - v) * t);
            }
            const grey = 0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2];
            const scale = BRIGHTNESS - (1 - BRIGHTNESS) * 0.8 * (k / 15);
            return out.map(v => clamp(Math.round((grey + (v - grey) * SATURATION) * scale), 0, 255));
        });
    }
    const RAMPS = {green: SOURCE_RAMPS.green};
    for (const name in SOURCE_RAMPS) if (name !== 'green') RAMPS[name] = displayRamp(SOURCE_RAMPS[name]);
    const PATH = ['green', 'gold', 'amber', 'orange', 'scarlet', 'crimson'];

    // Species. dayLength: colouring can start once days are shorter (hours).
    // base: daily mean (°F) below which a day counts as cool. photo: push per
    // hour of day length under dayLength (so warm falls still turn). need: the
    // total that means full colour. lag: days at full colour before leaves
    // start to fall; fall: days a calm fall takes to strip the tree.
    // end: how far along PATH it goes; share: how common it is.
    // need and fall are fitted to the targets in scripts/calibrate-foliage.js.
    const SPECIES = {
        aspen:      {dayLength: 12.3, base: 62, photo: 1.2, need: 222, lag: 3, fall: 21, end: 1.0, share: 0.18},
        birch:      {dayLength: 12.3, base: 62, photo: 1.2, need: 244, lag: 4, fall: 21, end: 1.6, share: 0.12},
        sugarMaple: {dayLength: 12.25, base: 61, photo: 1.2, need: 228, lag: 4, fall: 22.5, end: 3.0, share: 0.2},
        redMaple:   {dayLength: 12.45, base: 63, photo: 1.2, need: 254, lag: 3, fall: 21, end: 5.0, share: 0.18},
        oak:        {dayLength: 11.8, base: 58, photo: 1.2, need: 272, lag: 8, fall: 23, end: 4.0, share: 0.32}
    };
    const SPECIES_NAMES = Object.keys(SPECIES);
    const MARCESCENT = 0.45;         // share of oaks that keep some withered leaves all winter
    const MARCESCENT_HOLD = 0.62;    // ...they stop dropping here (the 1/3 stage)
    const FROST_F = 30;              // nights below this push colouring along
    const HARD_FREEZE_F = 25;        // and nights below this loosen leaves
    const LEAF_OUT = 128;            // day of year (~May 8): placeholder spring, summer trees return
    const GREEN_UP = 108;            // day of year (~Apr 18): grass starts greening again
    const STAND_CELL = 5;            // tiles: trees of one species grow in stands about this size
    const STAND_LOYALTY = 0.65;      // share of trees that match their stand

    // --- hashing / noise (deterministic per world seed) ---
    function seed() {
        return (Game.world && Game.world.overworldSeed) | 0;
    }
    function hash(a, b, salt) {
        let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(salt | 0, 2246822519) ^ Math.imul(seed() + 13, 3266489917);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        return (h >>> 0) / 4294967296;
    }
    function hashString(s) {
        let h = 2166136261;
        for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
        return h | 0;
    }
    function pickSpecies(u) {
        let acc = 0;
        for (const name of SPECIES_NAMES) {
            acc += SPECIES[name].share;
            if (u < acc) return name;
        }
        return SPECIES_NAMES[SPECIES_NAMES.length - 1];
    }
    /** The stand a world position belongs to: nearest jittered cell centre (Voronoi). */
    function standSpecies(wx, wy) {
        const cx = Math.floor(wx / STAND_CELL), cy = Math.floor(wy / STAND_CELL);
        let best = Infinity, species = null;
        for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
                const px = (cx + i + hash(cx + i, cy + j, 31)) * STAND_CELL;
                const py = (cy + j + hash(cx + i, cy + j, 32)) * STAND_CELL;
                const d = (px - wx) * (px - wx) + (py - wy) * (py - wy);
                if (d < best) {
                    best = d;
                    species = pickSpecies(hash(cx + i, cy + j, 33));
                }
            }
        }
        return species;
    }

    // --- calendar ---
    function dayLength(doy) {
        const decl = 23.44 * Math.sin(2 * Math.PI * (284 + doy) / 365) * Math.PI / 180;
        const lat = LATITUDE * Math.PI / 180;
        const cosH = clamp(-Math.tan(lat) * Math.tan(decl), -1, 1);
        // Sunrise to sunset (upper limb, refraction): about 8 minutes longer than the geometric day.
        return 24 * Math.acos(cosH) / Math.PI + 0.13;
    }
    function isLeap(year) {
        return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    }
    /**
     * Day of the year of Aug 1 in the year of game day `day`. Asked for every
     * tree, several times a frame, so the last answer is kept (it only
     * changes when the day does).
     */
    let augDay = null, augDoy = 0;
    function augustDoy(day) {
        const whole = Math.floor(day);
        if (whole !== augDay) {
            augDay = whole;
            augDoy = isLeap(Game.Astro.date(whole).year) ? 213 : 212;
        }
        return augDoy;
    }
    /** Game day of Aug 1 in the year of game day `day`. */
    function august1(day) {
        const doy = Game.Climate.dayOfYear(day);
        const aug = augustDoy(day);
        return day - doy + aug;
    }

    // --- one fall, per species (cached by world seed + year) ---
    const SEASON_DAYS = 153;     // Aug 1 - Dec 31
    const seasons = new Map();

    function dailyWeather(day) {
        const S = Game.WeatherSim;
        let sum = 0, min = Infinity, gust = 0, rain = 0;
        for (let h = 1; h < 24; h += 3) {
            const w = S.at(day * 1440 + h * 60);
            sum += w.temp;
            min = Math.min(min, w.temp);
            gust = Math.max(gust, w.gust !== undefined ? w.gust : w.wind * 1.5);
            rain += w.precip * 3;
        }
        return {mean: sum / 8, min, gust, rain};
    }

    function season(day) {
        const start = august1(day);
        const key = seed() + '|' + start;
        let s = seasons.get(key);
        if (s) return s;
        const weather = [];
        let grassCold = 0;
        const grass = new Float32Array(SEASON_DAYS);
        for (let i = 0; i < SEASON_DAYS; i++) {
            const w = dailyWeather(start + i);
            weather.push(w);
            grassCold += Math.max(0, 45 - w.mean) + (w.min < HARD_FREEZE_F ? 6 : 0);
            grass[i] = clamp(grassCold / 260, 0, 1);
        }
        const doy0 = Game.Climate.dayOfYear(start);
        const species = {};
        for (const name of SPECIES_NAMES) {
            const sp = SPECIES[name];
            const colour = new Float32Array(SEASON_DAYS);
            const drop = new Float32Array(SEASON_DAYS);
            let sum = 0, peak = -1, fallen = 0;
            for (let i = 0; i < SEASON_DAYS; i++) {
                const w = weather[i];
                const light = dayLength(doy0 + i);
                if (light < sp.dayLength) {
                    sum += Math.max(0, sp.base - w.mean) + sp.photo * (sp.dayLength - light) * 4;
                    if (w.min < FROST_F) sum += (FROST_F - w.min) * 1.5;
                }
                colour[i] = clamp(sum / sp.need, 0, 1);
                if (peak < 0 && colour[i] >= 1) peak = i;
                if (peak >= 0 && i >= peak + sp.lag) {
                    // Calm fall rate, plus wind (gusts over 20 mph), rain and hard freezes.
                    let rate = 1 / sp.fall;
                    rate *= 1 + Math.max(0, w.gust - 20) / 15 + Math.min(1, w.rain / 10) * 0.6;
                    if (w.min < HARD_FREEZE_F) rate += 0.04;
                    fallen = Math.min(1, fallen + rate);
                }
                drop[i] = fallen;
            }
            species[name] = {colour, drop, peak};
        }
        s = {start, species, grass};
        if (seasons.size > 8) seasons.clear();
        seasons.set(key, s);
        return s;
    }

    function sample(arr, i) {
        if (i <= 0) return arr[0];
        if (i >= arr.length - 1) return arr[arr.length - 1];
        const a = Math.floor(i);
        return arr[a] + (arr[a + 1] - arr[a]) * (i - a);
    }

    // --- trees ---
    /** A tree's fixed traits, from where it stands. `wx, wy` place it in the world (stands), `id` makes it unique. */
    function genes(wx, wy, idA, idB) {
        const u = (salt) => hash(idA, idB, salt);
        const species = u(1) < STAND_LOYALTY ? standSpecies(wx, wy) : pickSpecies(u(2));
        const sp = SPECIES[species];
        // Gaussian day offset (Box-Muller), sd 4 days.
        const g = Math.sqrt(-2 * Math.log(Math.max(1e-6, u(3)))) * Math.cos(2 * Math.PI * u(4));
        return {
            species,
            offset: clamp(g * 4, -10, 10),
            dropOffset: (u(5) - 0.5) * 6,
            end: clamp(sp.end + (u(6) - 0.5) * 1.6, 0.7, 5),
            shade: [-1, 0, 0, 1][Math.floor(u(7) * 4)],
            patch: Math.floor(u(8) * 8),
            patchAmt: 0.8 + u(9),
            marcescent: species === 'oak' && u(10) < MARCESCENT
        };
    }

    const SUMMER = {summer: true, bare: false, stage: 0, pos: 0, wither: 0, progress: 0, leafRate: 1};

    /**
     * What a tree looks like on game day `day` (fractional days blend):
     *   summer: true -> the regular summer tree sprite
     *   otherwise stage (0 full, 1 two-thirds, 2 one-third, 3 bare), pos
     *   (along PATH), progress (0-1 of its own colouring, for patchiness),
     *   wither (0-1 toward dead brown) and leafRate (falling-leaf multiplier).
     */
    function state(day, g) {
        const whole = Math.floor(day);
        const doy = Game.Climate.dayOfYear(whole);
        const aug = augustDoy(whole);
        if (doy >= LEAF_OUT && doy < aug) return SUMMER;
        if (doy < LEAF_OUT) {
            // Winter into spring: bare, or a marcescent oak's withered leaves.
            return g.marcescent
                ? {summer: false, bare: false, stage: 2, pos: g.end, progress: 1, wither: 1, leafRate: 0.15}
                : {summer: false, bare: true, stage: 3, pos: g.end, progress: 1, wither: 0, leafRate: 0};
        }
        const s = season(whole);
        const sp = s.species[g.species];
        const i = day - s.start - g.offset;
        const progress = sample(sp.colour, i);
        let drop = sample(sp.drop, i - g.dropOffset);
        if (g.marcescent) drop = Math.min(drop, MARCESCENT_HOLD);
        const pos = progress * g.end;
        if (pos < 0.12 && drop <= 0) return SUMMER;
        const stage = drop < 0.2 ? 0 : drop < 0.5 ? 1 : drop < 0.8 ? 2 : 3;
        // Oak leaves brown after they peak.
        let wither = 0;
        if (g.species === 'oak' && sp.peak >= 0) {
            wither = clamp((i - sp.peak - SPECIES.oak.lag) / 25, 0, g.marcescent ? 1 : 0.7);
        }
        // Leaves falling: lots while the tree is dropping, a trickle while colouring.
        const dropRate = (sample(sp.drop, i - g.dropOffset + 1) - sample(sp.drop, i - g.dropOffset - 1)) / 2;
        const leafRate = stage === 3 ? 0 : 1 + progress * 0.8 + dropRate * 70;
        return {summer: false, bare: stage === 3, stage, pos, progress, wither, leafRate};
    }

    // --- colours ---
    function lerp(a, b, t) {
        return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
    }
    /** The 16-step ramp at `pos` along PATH, browned by `wither`. */
    function rampAt(pos, wither = 0) {
        pos = clamp(pos, 0, PATH.length - 1);
        const i = Math.min(Math.floor(pos), PATH.length - 2);
        const t = pos - i;
        const a = RAMPS[PATH[i]], b = RAMPS[PATH[i + 1]];
        const out = [];
        for (let k = 0; k < 16; k++) {
            let c = lerp(a[k], b[k], t);
            if (wither > 0) c = lerp(c, RAMPS.withered[k], wither);
            out.push(c);
        }
        return out;
    }

    // --- ground and water ---
    // Dormant grass (late fall): tan-olive. Each grass tone keeps its lightness.
    function grassFade(day) {
        const whole = Math.floor(day);
        const doy = Game.Climate.dayOfYear(whole);
        const aug = augustDoy(whole);
        if (doy < GREEN_UP) return 1;
        if (doy < LEAF_OUT) return 1 - (doy - GREEN_UP) / (LEAF_OUT - GREEN_UP);
        if (doy < aug) return 0;
        const s = season(whole);
        return sample(s.grass, day - s.start);
    }
    function grassColor(rgb, fade) {
        if (fade <= 0) return rgb;
        const l = 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2];
        // Olive at the midpoint, tan when fully dormant.
        const olive = [l * 0.95 + 8, l * 1.05 + 4, l * 0.5];
        const tan = [l * 1.18 + 10, l * 1.0 + 4, l * 0.62];
        const target = fade < 0.5 ? lerp(rgb, olive, fade * 2) : lerp(olive, tan, (fade - 0.5) * 2);
        return target.map(v => clamp(Math.round(v), 0, 255));
    }
    function waterColor(rgb, fade) {
        if (fade <= 0) return rgb;
        // Colder water: a little darker and greyer.
        const grey = (rgb[0] + rgb[1] + rgb[2]) / 3;
        const t = fade * 0.45;
        return [rgb[0] * (1 - t) + grey * 0.7 * t, rgb[1] * (1 - t) + grey * 0.8 * t, rgb[2] * (1 - t * 0.6)].map(v => clamp(Math.round(v), 0, 255));
    }

    // --- grids: where a grid's trees are in the world ---
    // Every outdoor grid carries `place` (set when it is generated):
    // {kind: 'overworld', x, y} for a section, or {kind: 'forest', key,
    // section, rootX, rootY} for a forest chunk. So any copy of a grid shows
    // the same trees.
    // Trees are cached per place, shared by all copies.
    const placeTrees = new Map();
    const PLACE_CACHE_MAX = 64;

    function placeInfo(place) {
        const W = Game.config.SCREEN_WIDTH, H = Game.config.SCREEN_HEIGHT;
        const key = place.kind === 'forest' ? 'f:' + place.key : 'o:' + place.x + ',' + place.y;
        let info = placeTrees.get(key);
        if (info && info.seed === seed()) return info;
        info = place.kind === 'forest'
            // A forest's species carry on from around the overworld tree its path started at.
            ? {forest: true, ox: place.section.x * W + place.rootX, oy: place.section.y * H + place.rootY, id: hashString(place.key)}
            : {forest: false, ox: place.x * W, oy: place.y * H};
        info.seed = seed();
        info.trees = new Map();
        placeTrees.set(key, info);
        if (placeTrees.size > PLACE_CACHE_MAX) placeTrees.delete(placeTrees.keys().next().value);
        return info;
    }

    function treeGenes(info, x, y, cols, rows) {
        const k = x + y * 4096;
        let g = info.trees.get(k);
        if (!g) {
            g = info.forest
                ? genes(info.ox + (x - cols / 2) * 0.25, info.oy + (y - rows / 2) * 0.25, info.id ^ x, y * 7919 + 1)
                : genes(info.ox + x, info.oy + y, info.ox + x, info.oy + y);
            info.trees.set(k, g);
        }
        return g;
    }

    function meadowClump(grid, col, row, yard = Game.Tile.cottageYard(grid,col,row)) {
        const tile = grid[row][col];
        if (!Game.Tile.isGrass(tile) || tile.caveCell !== undefined || tile.features || yard) return null;
        const place = grid.place;
        const section = place?.section || place;
        const x = col + (section?.x || 0) * Game.config.SCREEN_WIDTH + (place?.rootX || 0);
        const y = row + (section?.y || 0) * Game.config.SCREEN_HEIGHT + (place?.rootY || 0);
        return meadowClumpAt(x, y, grid[row][col].kind);
    }

    function meadowClumpAt(x, y, kind) {
        const seed = (Game.world.overworldSeed || 1) * 0.00001;
        const scatter = Game.Wind.hash(x,y,7);
        const density = Math.sin(x*0.59 + y*0.27 + seed) + Math.sin(y*0.83 - x*0.19 - seed)
            + 0.55*Math.sin(x*0.27 - y*0.38 + seed);
        const threshold = (kind === 'darkGrass' ? 0.65 : kind === 'lightGrass' ? 1.65 : 1.35) + 0.4*scatter;
        // Marginal patches can grow along a tree line. Check their neighbours
        // when drawing so clearing a tree also opens up that patch.
        if (density < threshold - 0.6) return null;
        return {scatter, needsTree: density < threshold};
    }

    function besideTree(grid, x, y) {
        for (let row = y-1; row <= y+1; row++) {
            for (let col = x-1; col <= x+1; col++) {
                if (grid[row]?.[col]?.kind === 'tree') return true;
            }
        }
        return false;
    }

    return {
        meadowClump, meadowClumpAt, besideTree,
        RAMPS, SOURCE_RAMPS, PATH, SPECIES, LEAF_OUT,
        dayLength, season, genes, state, rampAt,
        grassFade, grassColor, waterColor,

        /** Genes of the tree at (x, y) of `grid`, or null if the grid has no place (indoors). */
        treeAt(grid, x, y) {
            if (!grid || !grid.place) return null;
            return treeGenes(placeInfo(grid.place), x, y, gridWidth(grid), gridHeight(grid));
        },

        /** Game day now, with the time of day as a fraction. */
        today() {
            return Game.Clock.day() + Game.Clock.minutes() / 1440;
        },

        reset() {
            seasons.clear();
            placeTrees.clear();
        }
    };
})();
