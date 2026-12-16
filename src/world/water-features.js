/** =========================
 *  Water Features - reeds, lily pads, underwater weeds and rocks in the
 *  water of shore chunks (see Game.Areas.enterShore). On the overworld,
 *  deeper ocean tiles also carry the ocean weeds layer (kelp).
 *
 *  Features are layers on a water tile (tile.features, bottom first), which
 *  stays lake 'water' or 'ocean' underneath, so everything that looks for
 *  water still finds it. Rocks, weeds and lily pads stack, in that order
 *  from the bottom up, and favour each other (weeds take hold on and around
 *  rocks; lily pads float over weed beds and submerged rocks):
 *    rock     - anywhere: any depth of water, and dry on the beach sand;
 *               they block the way
 *    weeds    - under the surface, in beds that follow the bottom: each kind
 *               keeps to a band of depth (pondweed shallower, kelp deeper),
 *               and its beds stretch along the depth contours
 *    lilyPad  - lake water close to shore (the first 3 tiles out),
 *               floating over the rest
 *    reeds    - lake shallows (wading depth) right along the edge, the
 *               stands spilling onto the wet sand or bank beside the water
 *               (never by the ocean); on top, but never on a rock
 *
 *  The bottom has its own shape (shapeBottom): depth grows away from shore,
 *  with gentle shelves, shoals and holes, shown by the water's tones.
 *
 *  The art is drawn here in code (32x32, a few variants of each); reeds bend
 *  with the wind and weeds sway in the current. Rocks in the water and weeds
 *  are under the surface: they are faded into the colour of the water they
 *  lie in (more so the deeper it is), cooled, and rippled a little (see
 *  underwater). Lily pads and reeds are on the surface and keep their colours.
 *  ========================= */

Game.WaterFeatures = (function() {
    'use strict';
    const {clamp} = Game.Util;
    const {Tile} = Game;

    // Layer order, bottom to top.
    const LAYERS = ['rock', 'weeds', 'lilyPad', 'reeds'];

    // --- Placement ---

    function hashString(text) {
        let h = 2166136261;
        for (let i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0) % 1000003;
    }

    function random(hash, x, y, salt) {
        const n = Math.sin(hash * 0.731 + x * 197.13 + y * 389.71 + salt * 71.3) * 10000;
        return n - Math.floor(n);
    }

    // Smooth noise 0-1 with blobs about `scale` tiles across, for patches.
    function patchField(hash, x, y, salt, scale) {
        const fx = x / scale, fy = y / scale;
        const i = Math.floor(fx), j = Math.floor(fy);
        let tx = fx - i, ty = fy - j;
        tx = tx * tx * (3 - 2 * tx);
        ty = ty * ty * (3 - 2 * ty);
        const v = (a, b) => random(hash, a, b, salt);
        const top = v(i, j) + (v(i + 1, j) - v(i, j)) * tx;
        const bottom = v(i, j + 1) + (v(i + 1, j + 1) - v(i, j + 1)) * tx;
        return top + (bottom - top) * ty;
    }

    function isWater(tile) {
        return Tile.isWater(tile);
    }

    /** Steps from each water tile to the nearest land (1 = right at the edge); null on land. */
    function distancesFromLand(grid) {
        const H = grid.length, W = grid[0].length;
        const dist = grid.map(row => row.map(() => null));
        const queue = [];
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                if (!isWater(grid[y][x])) { dist[y][x] = 0; queue.push([x, y]); }
            }
        }
        for (let q = 0; q < queue.length; q++) {
            const [x, y] = queue[q];
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H || dist[ny][nx] !== null) continue;
                    dist[ny][nx] = dist[y][x] + 1;
                    queue.push([nx, ny]);
                }
            }
        }
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) if (!isWater(grid[y][x])) dist[y][x] = null;
        }
        return dist;
    }

    // Where each kind of weed grows: around `peak` depth (in tiles, see
    // shapeBottom), out to `spread` either side. Light runs out in deep water.
    const WEED_BANDS = {
        lake: {peak: 2.6, spread: 1.8},
        ocean: {peak: 4.2, spread: 2.6}
    };

    function weedSuitability(depth, ocean) {
        const band = WEED_BANDS[ocean ? 'ocean' : 'lake'];
        return 1 - Math.abs(depth - band.peak) / band.spread;   // > 0 inside the band
    }

    /**
     * Give the water of `grid` a bottom: tile.depth, in tiles, grows with
     * distance from land, with broad shelves and holes and smaller humps
     * on top; and re-tone the water to show it (shallow and wadeable down to
     * deep). The tiles right at the edge stay shallow.
     */
    function shapeBottom(grid, hash, dist) {
        const patch = (x, y, salt, scale) => patchField(hash, x, y, salt, scale);
        for (let y = 0; y < grid.length; y++) {
            for (let x = 0; x < grid[y].length; x++) {
                const d = dist[y][x];
                if (d === null) continue;
                const ocean = grid[y][x].kind === 'ocean';
                const depth = d === 1 ? 1
                    : Math.max(1.2, d + (patch(x, y, 60, 4.5) - 0.5) * 3 + (patch(x, y, 61, 2.2) - 0.5) * 1.2);
                const tile = depth <= 1.6 ? (ocean ? Tile.shallowOcean() : Tile.shallowWater())
                    : depth <= 3.5 ? (ocean ? Tile.ocean() : Tile.water())
                    : depth <= 5.5 ? (ocean ? Tile.midDeepOcean() : Tile.midDeepWater())
                    : (ocean ? Tile.veryDeepOcean() : Tile.veryDeepWater());
                tile.depth = Math.round(depth * 10) / 10;
                grid[y][x] = tile;
            }
        }
    }

    /**
     * Shape the bottom of `grid`'s water (see shapeBottom) and mark features on it.
     * `key` makes the same place always grow the same way.
     */
    function scatter(grid, key) {
        const hash = hashString(key + '#water');
        const dist = distancesFromLand(grid);
        const H = grid.length, W = grid[0].length;
        const r = (x, y, salt) => random(hash, x, y, salt);
        const patch = (x, y, salt, scale) => patchField(hash, x, y, salt, scale);
        const isSand = tile => tile.kind === 'sand';
        shapeBottom(grid, hash, dist);
        const depthAt = (x, y) => grid[y][x].depth;

        // Rocks first, anywhere (water of any depth, or the beach): the other
        // layers grow around them. Some come in little groups.
        const rocks = grid.map((row, y) => row.map((tile, x) => {
            if (dist[y][x] === null && !isSand(tile)) return false;
            return r(x, y, 20) < 0.025 + (patch(x, y, 21, 4) > 0.8 ? 0.1 : 0);
        }));

        const besideLake = (x, y) => {
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const t = grid[y + dy] && grid[y + dy][x + dx];
                    if (t && t.kind === 'water') return true;
                }
            }
            return false;
        };

        // Weed beds follow the bottom: a tile grows weeds by how well its
        // depth suits them (best at the band's peak) together with a patchy
        // field that breaks the band into beds. So beds run along the depth
        // contours, widest where the bottom stays at their depth (shelves),
        // with a ragged edge and clear water between. On top of that, most
        // rocks hold a small tuft-bed (their tops stand shallower than the
        // bottom around them, so even deep ones can).
        const WEED_THRESHOLD = 0.55;   // bed score needed (see weedScore)
        function weedScore(x, y) {
            const ocean = grid[y][x].kind === 'ocean';
            return weedSuitability(depthAt(x, y), ocean) * 0.8
                + (patch(x, y, 40, ocean ? 3.5 : 2.8) - 0.5) * 1.3
                + (r(x, y, 52) - 0.5) * 0.25;
        }
        const rockBeds = [];
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                if (dist[y][x] === null || !rocks[y][x] || r(x, y, 42) >= 0.75) continue;
                const ocean = grid[y][x].kind === 'ocean';
                const depth = depthAt(x, y);
                if (Math.max(weedSuitability(depth, ocean), weedSuitability(depth - 1.5, ocean)) <= 0) continue;
                rockBeds.push({x, y, radius: (ocean ? 0.2 : 0.3) + r(x, y, 51) * 0.5});
            }
        }
        // How deep inside a bed (x, y) is: > 1 inside, > 1.3 in the thick of it.
        function bedDepth(x, y) {
            let best = weedScore(x, y) / WEED_THRESHOLD;
            const ragged = 0.75 + 0.5 * r(x, y, 53);
            for (const bed of rockBeds) {
                const d = Math.hypot(x - bed.x, y - bed.y) * ragged;
                best = Math.max(best, (bed.radius + 0.5) / Math.max(0.5, d));
            }
            return best;
        }

        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const tile = grid[y][x];
                const d = dist[y][x];
                const rock = rocks[y][x];
                if (d === null) {
                    // Land: rocks on the beach, and reed stands spilling out
                    // of the lake onto the ground right beside it.
                    if (rock) {
                        tile.features = ['rock'];
                        tile.walkable = false;
                    } else if (tile.walkable && (tile.kind === 'sand' || Tile.isGrass(tile))
                        && besideLake(x, y) && patch(x, y, 10, 3.5) > 0.5 && r(x, y, 12) < 0.55) {
                        tile.features = ['reeds'];
                    }
                    continue;
                }
                const ocean = tile.kind === 'ocean';
                const layers = [];
                if (rock) layers.push('rock');

                const depth = tile.depth;
                const suits = weedSuitability(depth, ocean);
                const inBed = bedDepth(x, y);
                // In a bed, at a depth that suits (a rock's top always does).
                const weeds = inBed > 1 && (suits > 0 || rock);
                if (weeds) {
                    layers.push('weeds');
                    if (inBed < 1.3 || suits < 0.25) tile.weedsThin = true;   // a bed's edge: a single tuft
                }

                // Lily pads float in shallow water near shore (their stems
                // reach the bottom), thickest nearest the edge, over weed beds
                // and over rocks under the surface.
                if (!ocean && d <= 3 && depth <= 3.2) {
                    const lilyPatch = patch(x, y, 30, 3);
                    const near = depth <= 1.6 ? 0.9 : depth <= 2.5 ? 0.75 : 0.5;
                    const lily = rock ? r(x, y, 32) < 0.45
                        : lilyPatch > (weeds ? 0.42 : 0.55) && r(x, y, 31) < near;
                    if (lily) layers.push('lilyPad');
                }

                if (!ocean && !rock && d === 1 && tile.walkable && patch(x, y, 10, 3.5) > 0.5 && r(x, y, 11) < 0.85) {
                    layers.push('reeds');
                }

                if (!layers.length) continue;
                tile.features = layers;
                if (rock) tile.walkable = false;
            }
        }
        return grid;
    }

    /** Take any rock off `tile` (to keep a path open), leaving the other layers. */
    function clearRock(tile) {
        if (!tile.features || !tile.features.includes('rock')) return false;
        tile.features = tile.features.filter(k => k !== 'rock');
        if (!tile.features.length) delete tile.features;
        tile.walkable = true;
        return true;
    }

    // --- Art ---

    const SIZE = 32;
    const VARIANTS = 6;
    const BENDS = [-2, -1, 0, 1, 2];   // sway frames, in pixels at the tip
    const sprites = [];                // by spriteIndex -> canvas

    // A tiny seeded generator, so each variant always looks the same.
    function seeded(seed) {
        let s = seed >>> 0 || 1;
        return () => {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            return s / 4294967296;
        };
    }

    function blank() {
        const canvas = document.createElement('canvas');
        canvas.width = SIZE;
        canvas.height = SIZE;
        const c = canvas.getContext('2d');
        const image = c.createImageData(SIZE, SIZE);
        const put = (x, y, rgb, a = 1) => {
            x = Math.round(x); y = Math.round(y);
            if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
            const i = (y * SIZE + x) * 4;
            const keep = image.data[i + 3] / 255 * (1 - a);   // over what's there
            const total = a + keep;
            for (let k = 0; k < 3; k++) image.data[i + k] = Math.round((rgb[k] * a + image.data[i + k] * keep) / total);
            image.data[i + 3] = Math.round(total * 255);
        };
        // The pixels stay on the canvas too, so underwater() can read them without a slow readback.
        return {canvas, put, done: () => { c.putImageData(image, 0, 0); canvas.pixels = image.data; }};
    }

    // How far a pixel `up` rows above the base of a stalk `height` tall shifts at bend `bend`.
    function sway(bend, up, height) {
        return Math.round(bend * Math.pow(Math.max(0, up) / height, 1.6));
    }

    // `dry`: growing on the bank (no rings in the water at their feet).
    function drawReeds(variant, bend, dry) {
        const art = blank();
        const rand = seeded(1000 + variant * 77 + (dry ? 5 : 0));
        const greens = [[92, 138, 48], [118, 152, 60], [70, 112, 42], [134, 160, 74]];
        const ripple = [170, 210, 235];
        const stalks = 8 + Math.floor(rand() * 5);
        for (let s = 0; s < stalks; s++) {
            const baseX = 4 + rand() * 24;
            const baseY = 25 + rand() * 6;
            const height = 15 + rand() * 13;
            const colour = greens[Math.floor(rand() * greens.length)];
            const lean = (rand() - 0.5) * 3;
            for (let up = 0; up < height; up++) {
                const x = baseX + lean * up / height + sway(bend, up, height);
                art.put(x, baseY - up, colour);
            }
            // A cattail on some: a brown head just under the tip.
            if (rand() < 0.45) {
                const headTop = Math.round(height - 2);
                for (let up = headTop - 5; up < headTop; up++) {
                    const x = baseX + lean * up / height + sway(bend, up, height);
                    art.put(x, baseY - up, [112, 70, 34]);
                    art.put(x + 1, baseY - up, [92, 56, 28]);
                }
            } else if (rand() < 0.6) {
                // Or a leaf blade arching off to one side.
                const side = rand() < 0.5 ? -1 : 1;
                const from = Math.round(height * 0.3);
                for (let k = 0; k < 6; k++) {
                    const up = from + k;
                    const x = baseX + lean * up / height + side * (k * 0.8) + sway(bend, up, height);
                    art.put(x, baseY - up + Math.floor(k * k / 12), colour);
                }
            }
            // Rings in the water where the stalk comes up; on land, a dark root.
            if (dry) {
                art.put(baseX, baseY + 1, [58, 70, 30], 0.6);
            } else {
                art.put(baseX - 1, baseY + 1, ripple, 0.55);
                art.put(baseX + 1, baseY + 1, ripple, 0.55);
            }
        }
        art.done();
        return art.canvas;
    }

    // Weeds grow in tufts: strands bunched from a few roots. The thick of a
    // bed has two or three tufts; its edge (thin) just one.
    function drawWeeds(variant, bend, ocean, thin) {
        const art = blank();
        const rand = seeded(2000 + variant * 131 + (ocean ? 7 : 0) + (thin ? 500 : 0));
        // Their own colours: underwater() fades them into the water.
        const colours = ocean ? [[112, 122, 46], [138, 136, 54], [90, 106, 42]] : [[64, 150, 70], [88, 170, 76], [48, 126, 62]];
        const tufts = [];
        const tuftCount = thin ? 1 : 2 + Math.floor(rand() * 2);
        for (let t = 0; t < tuftCount; t++) {
            tufts.push({x: 6 + rand() * 20, y: 24 + rand() * 7, strands: thin ? 3 + Math.floor(rand() * 2) : 4 + Math.floor(rand() * 3)});
        }
        const strands = [];
        tufts.forEach(t => { for (let k = 0; k < t.strands; k++) strands.push(t); });
        for (const tuft of strands) {
            const baseX = tuft.x + (rand() - 0.5) * 5;
            const baseY = tuft.y + rand() * 2;
            const height = (ocean ? 16 : 10) + rand() * (ocean ? 14 : 10);
            const colour = colours[Math.floor(rand() * colours.length)];
            const phase = rand() * Math.PI * 2;
            for (let up = 0; up < height; up++) {
                const wave = Math.sin(up * 0.38 + phase) * 1.4;
                const x = baseX + wave + sway(bend, up, height);
                // Thicker low down, thinning toward the tip.
                art.put(x, baseY - up, colour, 0.9);
                if (up < height * 0.6) art.put(x + 1, baseY - up, colour, 0.75);
                // Leaves: little side blobs every few pixels (kelp: wide fronds).
                if (up % 4 === 2) art.put(x + (wave > 0 ? 2 : -1), baseY - up, colour, 0.75);
                if (ocean && up % 3 === 1) art.put(x + 2, baseY - up, colour, 0.6);
            }
        }
        art.done();
        return art.canvas;
    }

    function drawLilyPad(variant) {
        const art = blank();
        const rand = seeded(3000 + variant * 53);
        const pads = 1 + Math.floor(rand() * 2.4);
        const placed = [];
        for (let p = 0; p < pads; p++) {
            const r = pads === 1 ? 10 + rand() * 3 : 6 + rand() * 3;
            let cx = 0, cy = 0;
            for (let tries = 0; tries < 12; tries++) {
                cx = r + 1 + rand() * (SIZE - 2 * r - 2);
                cy = r + 1 + rand() * (SIZE - 2 * r - 3);
                if (placed.every(o => Math.hypot(o.x - cx, o.y - cy) > o.r + r + 1)) break;
            }
            placed.push({x: cx, y: cy, r});
            const notch = rand() * Math.PI * 2;
            for (let y = Math.floor(cy - r - 1); y <= cy + r + 2; y++) {
                for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
                    const dx = x + 0.5 - cx, dy = (y + 0.5 - cy) * 1.15;   // a little flattened: seen at an angle
                    const d = Math.hypot(dx, dy);
                    if (d > r) {
                        // Shadow on the water just below the pad.
                        if (Math.hypot(dx, (y - 1 + 0.5 - cy) * 1.15) <= r) art.put(x, y, [16, 52, 96], 0.35);
                        continue;
                    }
                    let gap = Math.atan2(dy, dx) - notch;
                    gap = Math.atan2(Math.sin(gap), Math.cos(gap));
                    if (Math.abs(gap) < 0.28 && d > 1) continue;                 // the notch
                    const edge = d > r - 1;
                    const lit = dx + dy < -r * 0.4;
                    const colour = edge ? [42, 104, 44] : lit ? [104, 178, 72] : [66, 144, 54];
                    art.put(x, y, colour);
                    // Veins from the middle.
                    if (!edge && d > 1.5 && Math.abs(Math.sin((Math.atan2(dy, dx) - notch) * 3)) < 0.08) art.put(x, y, [52, 124, 48]);
                }
            }
            // A flower on some pads.
            if (rand() < 0.35) {
                const petal = rand() < 0.5 ? [246, 240, 244] : [238, 168, 196];
                const fx = Math.round(cx + (rand() - 0.5) * r * 0.6), fy = Math.round(cy - r * 0.2);
                [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1]].forEach(([dx, dy]) => art.put(fx + dx, fy + dy, petal));
                art.put(fx, fy - 2, petal);
                art.put(fx, fy, [244, 206, 72]);
            }
        }
        art.done();
        return art.canvas;
    }

    // `dry`: on the beach, with a shadow on the sand. In the water the rock
    // lies under the surface (underwater() fades it into the water).
    function drawRock(variant, ocean, dry) {
        const art = blank();
        const rand = seeded(4000 + variant * 97 + (ocean ? 3 : 0) + (dry ? 11 : 0));
        const stones = variant === 2 ? 2 : 1;
        for (let s = 0; s < stones; s++) {
            const rx = stones === 1 ? 9 + rand() * 3 : 5 + rand() * 2;
            const ry = rx * (0.7 + rand() * 0.15);
            const cx = stones === 1 ? 16 + (rand() - 0.5) * 3 : (s === 0 ? 11 : 22);
            const cy = stones === 1 ? 17 : (s === 0 ? 15 : 20);
            if (dry) {
                // A soft shadow on the sand, down and to the right.
                for (let y = Math.floor(cy); y <= cy + ry + 2; y++) {
                    for (let x = Math.floor(cx - rx); x <= cx + rx + 2; x++) {
                        if (Math.hypot((x + 0.5 - cx - 1.5) / rx, (y + 0.5 - cy - 1.5) / ry) <= 1) art.put(x, y, [70, 58, 30], 0.35);
                    }
                }
            }
            const lumps = [rand(), rand(), rand(), rand()].map(v => 0.85 + v * 0.25);
            for (let y = Math.floor(cy - ry - 1); y <= cy + ry + 1; y++) {
                for (let x = Math.floor(cx - rx - 1); x <= cx + rx + 1; x++) {
                    const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry;
                    const angle = Math.atan2(dy, dx);
                    const lump = lumps[Math.floor(((angle + Math.PI) / (Math.PI * 2)) * 4) % 4];
                    const d = Math.hypot(dx, dy) / lump;
                    if (d > 1) continue;
                    const shade = clamp(0.62 - dx * 0.25 - dy * 0.35 + (1 - d) * 0.2, 0.25, 1);
                    const base = ocean ? [118, 116, 108] : [112, 114, 106];
                    art.put(x, y, base.map(c => Math.round(c * shade * 1.25)));
                }
            }
        }
        art.done();
        return art.canvas;
    }

    // `where`: 'lake', 'ocean' or 'land' (dry rocks, reeds on the bank); `thin`: a weed bed's edge.
    // Each sprite has a number (spriteIndex): its slot in `sprites`, and with
    // a depth step its underwater copy's slot in `underwaterSprites`. Drawn
    // every frame for every feature, so no key strings are built for them.
    const KIND_INDEX = {rock: 0, weeds: 1, lilyPad: 2, reeds: 3};   // (as LAYERS)
    const WHERE_INDEX = {lake: 0, ocean: 1, land: 2};
    // depthOf's 0.0 to 1.0 in thirtieths: its tenths (by tone) and fifteenths (the ocean's distance to shore).
    const DEPTH_STEPS = 31;

    function spriteIndex(kind, where, variant, bend, thin) {
        return ((((KIND_INDEX[kind] * 3 + WHERE_INDEX[where]) * VARIANTS + variant) * BENDS.length
            + bend - BENDS[0]) * 2) + (thin ? 1 : 0);
    }

    function sprite(kind, where, variant, bend, thin) {
        const index = spriteIndex(kind, where, variant, bend, thin);
        let art = sprites[index];
        if (!art) {
            const ocean = where === 'ocean';
            if (kind === 'reeds') art = drawReeds(variant, bend, where === 'land');
            else if (kind === 'weeds') art = drawWeeds(variant, bend, ocean, thin);
            else if (kind === 'lilyPad') art = drawLilyPad(variant);
            else art = drawRock(variant, ocean, where === 'land');
            sprites[index] = art;
        }
        return art;
    }

    /**
     * How deep a water tile looks, 0 (shallows) to 1 (deepest): on the
     * overworld's ocean from its distance to shore, in fifteenths (several
     * within each flat colour band); elsewhere from its tone, in tenths.
     */
    const depthByBlue = new Float32Array(256).fill(-1);
    function depthOf(tile) {
        if (tile.kind === 'ocean' && Number.isFinite(tile.shoreDistance)) {
            return clamp(tile.shoreDistance / 15, 0.1, 1);
        }
        const blue = tile.color[2];
        let depth = depthByBlue[blue];
        if (depth < 0) depth = depthByBlue[blue] = Math.round(clamp((230 - blue) / 130, 0.1, 0.95) * 10) / 10;
        return depth;
    }

    const underwaterSprites = [];      // by spriteIndex and depth step -> canvas

    /**
     * `base` as seen under water at `depth` (0-1): greyer the deeper it lies,
     * cooled (less red, more blue), and some rows nudged a pixel sideways,
     * like light bending at the surface. The wash toward the water's colour
     * comes from drawing it partly see-through over the water tile, so one
     * copy serves every tile at that depth whatever its exact tone.
     */
    // The sprite numbered `index` (spriteIndex), `base`, seen under water `depth` deep.
    function underwater(index, base, depth) {
        const k = index * DEPTH_STEPS + Math.round(depth * (DEPTH_STEPS - 1));
        if (underwaterSprites[k]) return underwaterSprites[k];
        const src = base.pixels || base.getContext('2d').getImageData(0, 0, SIZE, SIZE).data;
        const canvas = document.createElement('canvas');
        canvas.width = SIZE;
        canvas.height = SIZE;
        const c = canvas.getContext('2d');
        const out = c.createImageData(SIZE, SIZE);
        const wash = 0.18 + 0.36 * depth;      // how much of the water's colour shows through
        const grey = 0.2 + 0.25 * depth;
        const cool = [0.8, 0.95, 1.12];
        const opacity = (1 - 0.18 * depth) * (1 - wash);
        for (let y = 0; y < SIZE; y++) {
            const shift = (y % 6 === 2 || y % 6 === 3) ? 1 : 0;   // refraction ripple
            for (let x = 0; x < SIZE; x++) {
                const sx = x - shift;
                if (sx < 0) continue;
                const i = (y * SIZE + sx) * 4, o = (y * SIZE + x) * 4;
                const a = src[i + 3];
                if (!a) continue;
                const lum = 0.3 * src[i] + 0.59 * src[i + 1] + 0.11 * src[i + 2];
                for (let ch = 0; ch < 3; ch++) {
                    const greyed = src[i + ch] + (lum - src[i + ch]) * grey;
                    out.data[o + ch] = clamp(Math.round(greyed * cool[ch]), 0, 255);
                }
                out.data[o + 3] = Math.round(a * opacity);
            }
        }
        c.putImageData(out, 0, 0);
        underwaterSprites[k] = canvas;
        return canvas;
    }

    /**
     * Paint every base sprite ahead of time, a few per idle moment after the
     * game loads, so the first frame at a shore doesn't stall making them.
     */
    function warm() {
        if (typeof document === 'undefined' || typeof window === 'undefined') return;
        const jobs = [];
        for (let v = 0; v < VARIANTS; v++) {
            for (const bend of BENDS) {
                jobs.push(['reeds', 'lake', v, bend], ['reeds', 'land', v, bend]);
                for (const where of ['lake', 'ocean']) jobs.push(['weeds', where, v, bend, false], ['weeds', where, v, bend, true]);
            }
            jobs.push(['lilyPad', 'lake', v, 0]);
            for (const where of ['lake', 'ocean', 'land']) jobs.push(['rock', where, v, 0]);
        }
        // Then the rocks as seen under water at each depth (weeds sway, so they're made as needed).
        for (let v = 0; v < VARIANTS; v++) {
            for (const where of ['lake', 'ocean']) {
                for (let d = 1; d <= 10; d++) jobs.push(() => underwater(spriteIndex('rock', where, v, 0), sprite('rock', where, v, 0), d / 10));
            }
        }
        const idle = window.requestIdleCallback
            ? (fn) => window.requestIdleCallback(fn, {timeout: 2000})
            : (fn) => setTimeout(() => {
                const end = performance.now() + 5;
                fn({timeRemaining: () => Math.max(0, end - performance.now())});
            }, 50);
        const step = (deadline) => {
            // Even a generous idle deadline should leave room for the next touch.
            const end = performance.now() + 5;
            do {
                const job = jobs.shift();
                if (typeof job === 'function') job(); else sprite(...job);
            } while (jobs.length && performance.now() < end && deadline.timeRemaining() > 2);
            if (jobs.length) idle(step);
        };
        idle(step);
    }

    // Which variant a layer shows at (x, y), and where its weeds are in
    // their sway: fixed by position, so worked out once a position (as rippleAt).
    const variantRows = [], weedPhaseRows = [];
    function variantAt(x, y) {
        const row = variantRows[y] ??= [];
        return row[x] ??= Math.floor(random(17, x, y, 5) * VARIANTS);
    }
    function weedPhaseAt(x, y) {
        const row = weedPhaseRows[y] ??= [];
        return row[x] ??= random(23, x, y, 9) * Math.PI * 2;
    }

    /**
     * Draw the feature layers on `tile` (at tile (x, y), screen (px, py)),
     * bottom first. `seconds` drives the reeds' sway in the wind and the
     * weeds' in the current.
     */
    // `frozen`: the water's iced over. Then the weeds are hidden under it and
    // the lily pads gone for the winter; rocks stick up through, and the
    // dead reeds stand.
    function draw(ctx, tile, x, y, px, py, seconds, surfaceGrid, frozen = false) {
        if (!tile.features) {
            if (surfaceGrid) drawSurface(ctx, tile, surfaceGrid, x, y, px, py, seconds);
            return;
        }
        if (frozen) {
            // (Rocks poke up through the ice dry, as on the beach.)
            for (const kind of tile.features) {
                if (kind === 'rock') drawLayer(ctx, kind, tile, x, y, px, py, seconds, 'land');
                else if (kind === 'reeds') drawLayer(ctx, kind, tile, x, y, px, py, seconds);
            }
            return;
        }
        for (const kind of tile.features) {
            if (kind === 'rock' || kind === 'weeds') drawLayer(ctx, kind, tile, x, y, px, py, seconds);
        }
        if (surfaceGrid) drawSurface(ctx, tile, surfaceGrid, x, y, px, py, seconds);
        for (const kind of tile.features) {
            if (kind === 'lilyPad' || kind === 'reeds') drawLayer(ctx, kind, tile, x, y, px, py, seconds);
        }
    }

    // Ripple variation depends only on local tile coordinates. The same row
    // and column can share these constants across all shore and overworld grids.
    const rippleRows = [];
    function rippleAt(x, y) {
        const row = rippleRows[y] ??= [];
        let ripple = row[x];
        if (!ripple) {
            const seed = random(31, x, y, 7);
            ripple = {period: 2.8 + seed * 1.6, phase: seed * 11,
                heightOffset: random(37, x, y, 3) * 17, bankStart: 3 + Math.floor(seed * 12)};
            row[x] = ripple;
        }
        return ripple;
    }

    function drawSurface(ctx, tile, grid, x, y, px, py, seconds) {
        const wind = Game.Wind;
        const gust = Math.min(1, wind.strength) * wind.gust(x, y, seconds);
        const ripple = rippleAt(x, y);
        const phase = (seconds / ripple.period + ripple.phase) % 1;
        const glint = Math.max(0, 1 - Math.abs(phase - 0.5) * 3);
        const light = Math.min(1, glint * 0.85 + gust * 0.55);
        // Each frame for every water tile: fixed colours faded with
        // globalAlpha (the same pixels as an rgba() fill), so no colour
        // strings are made.
        const alpha = ctx.globalAlpha;
        if (light > 0.08) {
            const rx = px + 5 + Math.floor(ripple.phase + (phase - 0.5) * 7 * wind.dirX);
            const ry = py + 6 + Math.floor(ripple.heightOffset + (phase - 0.5) * 5 * wind.dirY);
            const crest = 4 + Math.round(light * 5);
            ctx.globalAlpha = alpha * light * 0.75;
            ctx.fillStyle = 'rgb(5,46,109)';
            ctx.fillRect(rx + 1, ry + 2, crest, 2);
            ctx.globalAlpha = alpha * light;
            ctx.fillStyle = 'rgb(110,210,252)';
            ctx.fillRect(rx, ry, crest, 2);
            ctx.fillRect(rx + crest, ry - 1, 3, 1);
            ctx.globalAlpha = alpha;
        }
        if ((tile.depth ?? tile.shoreDistance) !== 1) return;
        const wave = (1 + Math.sin(seconds * 1.8 - (x + y) * 0.8)) / 2;
        if (wave < 0.35) return;
        const inset = 1 + Math.round((1 - wave) * 3);
        const start = ripple.bankStart;
        const length = 4 + Math.round(wave * 8);
        ctx.globalAlpha = alpha * wave * (tile.kind === 'ocean' ? 0.85 : 0.65);
        ctx.fillStyle = 'rgb(100,208,250)';
        if (isBank(grid[y][x - 1])) ctx.fillRect(px + inset, py + start, 1, length);
        if (isBank(grid[y][x + 1])) ctx.fillRect(px + SIZE - 1 - inset, py + start, 1, length);
        if (isBank(grid[y - 1]?.[x])) ctx.fillRect(px + start, py + inset, length, 1);
        if (isBank(grid[y + 1]?.[x])) ctx.fillRect(px + start, py + SIZE - 1 - inset, length, 1);
        ctx.globalAlpha = alpha;
    }

    function isBank(tile) {
        return tile && tile.kind !== 'bridge' && !isWater(tile);
    }

    function drawLayer(ctx, kind, tile, x, y, px, py, seconds,
        where = tile.kind === 'ocean' ? 'ocean' : tile.kind === 'water' ? 'lake' : 'land') {
        let bend = 0;
        if (kind === 'reeds') {
            bend = Math.round(Game.Wind.lean(x, y, seconds) * 2);
        } else if (kind === 'weeds') {
            bend = Math.round(Math.sin(seconds * 0.7 + weedPhaseAt(x, y)) * 1.6);
        }
        bend = clamp(bend, BENDS[0], BENDS[BENDS.length - 1]);
        // Each layer picks its own variant, so stacked layers don't line up the same way.
        const variant = variantAt(x + KIND_INDEX[kind] * 31, y);
        const thin = kind === 'weeds' && !!tile.weedsThin;
        let art = sprite(kind, where, variant, bend, thin);
        if ((kind === 'rock' || kind === 'weeds') && where !== 'land') {
            art = underwater(spriteIndex(kind, where, variant, bend, thin), art, depthOf(tile));
        }
        ctx.drawImage(art, px, py, SIZE, SIZE);
    }

    return {LAYERS, WEED_BANDS, weedSuitability, scatter, clearRock, distancesFromLand, draw, warm};
})();
