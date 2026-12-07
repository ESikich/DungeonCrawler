/** =========================
 *  Shadows: what trees and rocks cast in sun and moonlight outdoors, from
 *  the light's real direction and size (umbra and penumbra), with tree
 *  shadows cast from each tree's sprite and swaying with its canopy, and
 *  faded where clouds block the light (Game.WeatherView.cloudMask).
 *  ========================= */

Game.Shadows = (function() {
    'use strict';
    const {animationSeconds, gridWidth, gridHeight, clamp} = Game.Util;

    // Things that cast shadows outdoors, as simple 3D shapes in tile units
    // (one tile = a tree's height): spheres at (x, y) from the caster's base
    // point, centre height z, radius r. groundY is where the base sits in its
    // tile. A tree is a round canopy on a thin trunk; a rock is a squat dome.
    const SHADOW_CASTERS = {
        tree: {
            groundY: 0.98,                        // the trunk meets the ground at the sprite's bottom edge
            spheres: [
                {x: 0, y: 0, z: 0.6, r: 0.4},     // canopy: matches the sprite, ~0.2 to 1 tile up
                {x: 0, y: 0, z: 0.09, r: 0.09},   // trunk
                {x: 0, y: 0, z: 0.24, r: 0.09}
            ]
        },
        rock: {
            groundY: 0.6,
            spheres: [{x: 0, y: 0, z: 0.15, r: 0.4}]  // top at 0.55 tiles
        }
    };
    const SHADOW_OPACITY = 0.36;
    const SHADOW_TINT = [0, 12, 28];   // shadows are lit by blue skylight, so they lean blue
    // The sun and the moon are discs about 0.53 degrees across, not points.
    const SOURCE_RADIUS = 0.265 * Math.PI / 180;
    const SHADOW_MAX_TILES = 30;       // shadows are clipped this far out (past the play area)
    const SHADOW_PIXEL_BUDGET = 30000; // most pixels to compute per shadow; long low-sun shadows use coarser pixels
    let shadowCanvas = null;
    let shadowCtx = null;

    // Direct sun or moonlight. Clouds block it where they are: the cloud
    // layer shades the ground and erases cast shadows beneath it.
    function directLight(minutes) {
        return Game.Clock.shadowLight(minutes);
    }

    function shadowsActive() {
        return Game.Areas.outdoors() && directLight(Game.Clock.minutes()).strength > 0.01;
    }

    // Fraction of a light disc of angular radius `sigma` hidden by a disc of
    // angular radius `alpha` whose centre is `beta` away (overlap of two
    // circles on the sky). Exact for a sphere in front of the sun or moon.
    function discCoverage(alpha, sigma, beta) {
        if (beta >= alpha + sigma) return 0;
        if (beta <= alpha - sigma) return 1;
        if (beta <= sigma - alpha) return (alpha * alpha) / (sigma * sigma);
        const a2 = alpha * alpha, s2 = sigma * sigma, b2 = beta * beta;
        const area = a2 * Math.acos(clamp((b2 + a2 - s2) / (2 * beta * alpha), -1, 1))
            + s2 * Math.acos(clamp((b2 + s2 - a2) / (2 * beta * sigma), -1, 1))
            - 0.5 * Math.sqrt(Math.max(0, (-beta + alpha + sigma) * (beta + alpha - sigma) * (beta - alpha + sigma) * (beta + alpha + sigma)));
        return clamp(area / (Math.PI * s2), 0, 1);
    }

    // A caster's shadow for the current sun (or moon), computed per pixel:
    // at each ground point, the share of the light's disc its spheres hide.
    // This gives real umbra and penumbra (sharp near the caster, soft far
    // away). All casters of a kind share it, and it only changes when the
    // light moves, so it is cached. Stored as the light let through: black =
    // full shadow, on opaque white.
    const shadowSprites = new Map();
    function shadowSprite(kind, light) {
        const T = Game.config.TILE_SIZE;
        const altitude = Math.max(light.altitude, 0.5) * Math.PI / 180;
        const dirLength = Math.hypot(light.dirX, light.dirY) || 1;
        const dx = light.dirX / dirLength, dy = light.dirY / dirLength;   // shadow direction on the ground
        const key = kind + '|' + altitude.toFixed(4) + '|' + dx.toFixed(4) + '|' + dy.toFixed(4) + '|' + T;
        let sprite = shadowSprites.get(key);
        if (sprite) return sprite;

        const cosAlt = Math.cos(altitude), sinAlt = Math.sin(altitude), cotAlt = cosAlt / sinAlt;
        const toLight = [-dx * cosAlt, -dy * cosAlt, sinAlt];
        const spheres = SHADOW_CASTERS[kind].spheres;

        // Bounds: each sphere's shadow is an ellipse around where its centre
        // projects, stretched along the shadow, plus its penumbra.
        let minX = 0, maxX = 0, minY = 0, maxY = 0;
        for (const sp of spheres) {
            const reach = Math.min(sp.z * cotAlt, SHADOW_MAX_TILES);
            const gx = sp.x + dx * reach, gy = sp.y + dy * reach;
            const penumbra = (sp.z / sinAlt) * Math.tan(SOURCE_RADIUS) * 2;
            const along = Math.min(sp.r / sinAlt, SHADOW_MAX_TILES) + penumbra / sinAlt + 1 / T;
            const across = sp.r + penumbra + 1 / T;
            const hx = Math.hypot(along * dx, across * dy), hy = Math.hypot(along * dy, across * dx);
            minX = Math.min(minX, gx - hx, sp.x - sp.r); maxX = Math.max(maxX, gx + hx, sp.x + sp.r);
            minY = Math.min(minY, gy - hy, sp.y - sp.r); maxY = Math.max(maxY, gy + hy, sp.y + sp.r);
        }
        const cap = SHADOW_MAX_TILES;
        minX = Math.max(minX, -cap); maxX = Math.min(maxX, cap);
        minY = Math.max(minY, -cap); maxY = Math.min(maxY, cap);
        const left = Math.floor(minX * T), top = Math.floor(minY * T);
        const width = Math.max(1, Math.ceil(maxX * T) - left), height = Math.max(1, Math.ceil(maxY * T) - top);
        // Pixel size: 1 normally; coarser for huge (faint, very soft) low-sun shadows.
        const step = Math.max(1, Math.ceil(Math.sqrt(width * height / SHADOW_PIXEL_BUDGET)));
        const cols = Math.ceil(width / step), rows = Math.ceil(height / step);

        const canvas = document.createElement('canvas');
        canvas.width = cols;
        canvas.height = rows;
        const c = canvas.getContext('2d');
        const image = c.createImageData(cols, rows);
        const data = image.data;
        for (let py = 0; py < rows; py++) {
            const y = (top + (py + 0.5) * step) / T;
            for (let px = 0; px < cols; px++) {
                const x = (left + (px + 0.5) * step) / T;
                let lit = 1;
                for (const sp of spheres) {
                    const vx = sp.x - x, vy = sp.y - y, vz = sp.z;
                    const dist = Math.sqrt(vx * vx + vy * vy + vz * vz);
                    let cover;
                    if (dist <= sp.r) {
                        cover = 1;
                    } else {
                        const alpha = Math.asin(sp.r / dist);
                        const cosBeta = (vx * toLight[0] + vy * toLight[1] + vz * toLight[2]) / dist;
                        if (cosBeta <= 0) continue;
                        cover = discCoverage(alpha, SOURCE_RADIUS, Math.acos(Math.min(1, cosBeta)));
                    }
                    lit *= 1 - cover;
                }
                const v = Math.round(255 * lit);
                const i = (py * cols + px) * 4;
                data[i] = data[i + 1] = data[i + 2] = v;
                data[i + 3] = 255;
            }
        }
        c.putImageData(image, 0, 0);
        sprite = {canvas, left, top, width: cols * step, height: rows * step};
        if (shadowSprites.size > 64) shadowSprites.clear();
        shadowSprites.set(key, sprite);
        return sprite;
    }

    // --- Tree shadows cast from the sprite ---
    // The sprite is read as a solid: each row is a slice of the tree at that
    // height (row 31.4 = the ground, 32 rows = one tile tall), and each slice
    // is taken to be round, as deep as it is wide. Every opaque pixel becomes
    // a short column of points through that depth, and each point's shadow is
    // the light's ray carried down to the ground. So a full canopy casts a
    // round shadow at noon and a long one at sunset, always attached to the
    // trunk; a sparse slice (a thinning tree) gets fewer points through its
    // depth. Trunk and branches are thin, so they cast as a flat silhouette
    // facing the light: a bare tree's shadow is its branches, not a blob.
    // Leaves let light through, and each one the light passes takes its share:
    // what gets through is multiplied leaf by leaf (exp of the summed
    // density along the ray), so the thick middle of a crown is deep shade
    // and its thin rim pale and broken, and two crowns overlapping darken a
    // little more, never past full shade. Wood blocks all light.
    // The edge softens with height, by the sun's size (sharp at the trunk).
    // Shape depends only on the leaf stage, not colour, so there are five
    // shapes (summer + four fall stages), cached per light direction.
    const TREE_GROUND_ROW = 31.36;     // where the trunk meets the ground (SHADOW_CASTERS.tree.groundY)
    const TREE_SWAY_ROW = 22;          // rows above this sway with the wind (the renderer's SWAY_BASE)
    const LEAF_DENSITY = 0.12;         // optical depth per pixel of path through leaves (20 px of crown: 91% shade)
    const LEAF_DAPPLE = 0.5;           // leaves clump: density varies +-50% from point to point
    const SHADOW_SOFT_BASE = 0.35;     // px of extra softness everywhere (pixel-art edges)
    // The sun's disc blurs a shadow's edge by ~0.93% of the distance from the
    // caster to the ground, so the far tips of a long shadow are the softest.
    // Real twigs are far thinner than a pixel branch, so the physical blur is
    // scaled up to soften tips the way it does in life (1 = physical).
    const PENUMBRA_SCALE = 2.5;
    const TREE_SHADOW_CACHE_MAX = 60;
    const treeShadows = new Map();


    function shadowHash(a, b, c) {
        const h = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
        return h - Math.floor(h);
    }

    /**
     * Rasterise shadow points into a sprite of the light let through (white =
     * lit, on opaque white). A point is [x, y, leaf, h, wood]: `leaf` is its
     * leaves' optical depth times the ground area it covers, spread along a
     * streak in `dir`; `wood` the share of light its wood blocks, a
     * 1-pixel stamp along that streak. Leaf depth adds up (light through
     * several leaves multiplies); wood merges by max (opaque wood is opaque).
     */
    function rasterTreeShadow(points, dir, streak, soft, size) {
        if (!points.length) return null;
        const pad = Math.ceil(soft * 3) + 2;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        const ex = Math.abs(dir[0]) * streak / 2 + size, ey = Math.abs(dir[1]) * streak / 2 + size;
        for (const p of points) {
            minX = Math.min(minX, p[0] - ex); maxX = Math.max(maxX, p[0] + ex);
            minY = Math.min(minY, p[1] - ey); maxY = Math.max(maxY, p[1] + ey);
        }
        const left = Math.floor(minX) - pad, top = Math.floor(minY) - pad;
        const width = Math.ceil(maxX) + pad - left, height = Math.ceil(maxY) + pad - top;
        // Supersample 2x for smooth edges; coarser for huge (very long, faint) shadows.
        let q = 2;
        while (q > 0.25 && width * height * q * q > SHADOW_PIXEL_BUDGET * 4) q /= 2;
        const bw = Math.max(1, Math.ceil(width * q)), bh = Math.max(1, Math.ceil(height * q));
        const depth = new Float32Array(bw * bh);   // leaves: optical depth
        const wood = new Float32Array(bw * bh);    // wood: share of light blocked
        const box = size * q;                       // one sprite pixel, in buffer cells
        const blk = Math.max(1, Math.round(box));
        const steps = Math.max(1, Math.ceil(streak * q / Math.min(1, box)));
        for (const p of points) {
            const amount = p[2] / steps;   // optical depth x area, per sample
            for (let s = 0; s < steps; s++) {
                const t = ((s + 0.5) / steps - 0.5) * streak;
                const fx = (p[0] + dir[0] * t - left) * q, fy = (p[1] + dir[1] * t - top) * q;
                if (amount > 0) {
                    // Spread over a one-pixel box, by area, so the sum is exact
                    // (no seams where neighbouring boxes meet).
                    const x0 = fx - box / 2, y0 = fy - box / 2;
                    const density = amount / (size * size);   // per unit area
                    for (let yy = Math.floor(y0); yy < Math.ceil(y0 + box); yy++) {
                        if (yy < 0 || yy >= bh) continue;
                        const oy = Math.min(yy + 1, y0 + box) - Math.max(yy, y0);
                        if (oy <= 0) continue;
                        for (let xx = Math.floor(x0); xx < Math.ceil(x0 + box); xx++) {
                            if (xx < 0 || xx >= bw) continue;
                            const ox = Math.min(xx + 1, x0 + box) - Math.max(xx, x0);
                            if (ox > 0) depth[yy * bw + xx] += density * ox * oy;
                        }
                    }
                }
                if (p[4] > 0) {
                    const cx = Math.floor(fx - blk / 2 + 0.5), cy = Math.floor(fy - blk / 2 + 0.5);
                    for (let j = 0; j < blk; j++) {
                        const yy = cy + j;
                        if (yy < 0 || yy >= bh) continue;
                        for (let i = 0; i < blk; i++) {
                            const xx = cx + i;
                            if (xx < 0 || xx >= bw) continue;
                            const o = yy * bw + xx;
                            if (wood[o] < p[4]) wood[o] = p[4];
                        }
                    }
                }
            }
        }
        const raw = document.createElement('canvas');
        raw.width = bw; raw.height = bh;
        const rc = raw.getContext('2d');
        const img = rc.createImageData(bw, bh);
        for (let o = 0; o < depth.length; o++) {
            const v = Math.round(Math.exp(-depth[o]) * (1 - wood[o]) * 255);
            img.data[o * 4] = img.data[o * 4 + 1] = img.data[o * 4 + 2] = v;
            img.data[o * 4 + 3] = 255;
        }
        rc.putImageData(img, 0, 0);
        // Soften (penumbra); opaque white around it keeps 'multiply' merging exact.
        const canvas = document.createElement('canvas');
        canvas.width = bw; canvas.height = bh;
        const cc = canvas.getContext('2d');
        cc.fillStyle = '#fff';
        cc.fillRect(0, 0, bw, bh);
        if (soft * q > 0.3) cc.filter = `blur(${(soft * q).toFixed(2)}px)`;
        cc.drawImage(raw, 0, 0);
        return {canvas, left, top, width: bw / q, height: bh / q};
    }

    /**
     * Rasterise points whose blur grows with height: points are grouped into
     * bands of similar blur (steps of sqrt 2), each band is blurred on its
     * own, and the bands are multiplied together (each passes its share of
     * the light), so the base stays crisp and the far tips go soft.
     */
    function rasterBlurBands(points, dir, streak, blurAt, size) {
        if (!points.length) return null;
        const bands = new Map();
        for (const p of points) {
            const level = Math.max(0, Math.round(2 * Math.log2(blurAt(p[3]) / SHADOW_SOFT_BASE)));
            if (!bands.has(level)) bands.set(level, []);
            bands.get(level).push(p);
        }
        const parts = [];
        for (const [level, list] of bands) {
            const part = rasterTreeShadow(list, dir, streak, SHADOW_SOFT_BASE * Math.pow(2, level / 2), size);
            if (part) parts.push(part);
        }
        if (parts.length === 1) return parts[0];
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, q = Infinity;
        for (const part of parts) {
            left = Math.min(left, part.left); top = Math.min(top, part.top);
            right = Math.max(right, part.left + part.width); bottom = Math.max(bottom, part.top + part.height);
            q = Math.min(q, part.canvas.width / part.width);
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil((right - left) * q));
        canvas.height = Math.max(1, Math.ceil((bottom - top) * q));
        const c = canvas.getContext('2d');
        c.fillStyle = '#fff';
        c.fillRect(0, 0, canvas.width, canvas.height);
        c.globalCompositeOperation = 'multiply';
        c.imageSmoothingEnabled = true;
        for (const part of parts) {
            c.drawImage(part.canvas, (part.left - left) * q, (part.top - top) * q, part.width * q, part.height * q);
        }
        return {canvas, left, top, width: canvas.width / q, height: canvas.height / q};
    }

    /** {lower, upper} shadow sprites (trunk, swaying crown) of tree shape `name` under `light`, in px from the trunk base. */
    function treeShadow(name, light) {
        const shape = Game.TreeArt.shape(name);
        if (!shape) return null;
        const T = Game.config.TILE_SIZE;
        const altitude = Math.max(light.altitude, 0.5) * Math.PI / 180;
        const dirLength = Math.hypot(light.dirX, light.dirY) || 1;
        const dx = light.dirX / dirLength, dy = light.dirY / dirLength;
        const key = name + '|' + (Math.round(altitude * 180 / Math.PI * 4) / 4) + '|' + Math.round(Math.atan2(dy, dx) * 180 / Math.PI * 2) / 2 + '|' + T;
        let cached = treeShadows.get(key);
        if (cached) return cached;

        const scale = T / 32;
        const cot = Math.min(Math.cos(altitude) / Math.sin(altitude), SHADOW_MAX_TILES);
        // A ray crosses a leaf volume v over ground area v / sin(altitude), so
        // a point carries v x density / sin(altitude) of optical depth x area
        // (sin from the capped cot, to match the capped length).
        const slant = Math.sqrt(1 + cot * cot);
        const dir = [dx, dy], perp = [-dy, dx];
        const lower = [], upper = [];
        for (let sy = 0; sy < 32; sy++) {
            let minX = 32, maxX = -1, count = 0;
            for (let sx = 0; sx < 32; sx++) {
                if (shape.alpha[sy * 32 + sx] > 24) { minX = Math.min(minX, sx); maxX = Math.max(maxX, sx); count++; }
            }
            if (maxX < 0) continue;
            const half = (maxX - minX + 1) / 2, centre = (minX + maxX + 1) / 2;
            // How full the slice is: sparse slices get few points through their depth.
            const density = clamp(count / (maxX - minX + 1) * 1.15, 0.12, 1);
            const h = Math.max(0, TREE_GROUND_ROW - (sy + 0.5));
            const list = sy < TREE_SWAY_ROW ? upper : lower;
            for (let sx = 0; sx < 32; sx++) {
                const a = shape.alpha[sy * 32 + sx];
                if (a <= 24) continue;
                const u = sx + 0.5 - 16;
                const off = sx + 0.5 - centre;
                const depth = Math.sqrt(Math.max(0.25, half * half - off * off));
                // Enough points through the depth to join up, given how long each streak is.
                const leaf = shape.leaf[sy * 32 + sx];
                const k = leaf ? Math.max(1, Math.round((2 * depth / Math.max(0.75, cot)) * density)) : 1;
                // The leaves this point stands for: a 1 x 1 x (depth share)
                // block, thinned in a sparse slice.
                const volume = 2 * depth * density / k;
                for (let j = 0; j < k; j++) {
                    const jitter = leaf && density < 1 ? (shadowHash(sx, sy, j) - 0.5) * (2 * depth / k) : 0;
                    const d = leaf ? -depth + (j + 0.5) * (2 * depth / k) + jitter : 0;
                    const clump = 1 + LEAF_DAPPLE * (2 * shadowHash(sy, sx, j + 7) - 1);
                    const leafDepth = leaf ? LEAF_DENSITY * clump * volume * slant * (a / 255) * scale * scale : 0;
                    const along = h * cot + d;
                    list.push([(u * perp[0] + along * dir[0]) * scale, (u * perp[1] + along * dir[1]) * scale, leafDepth, h, leaf ? 0 : a / 255]);
                }
            }
        }
        // Penumbra: each point's shadow blurs by its distance to the ground
        // (height / sin(altitude)) times the sun's angular diameter. The
        // penumbra's full width is about 3 standard deviations of the blur.
        const blurAt = (h) => PENUMBRA_SCALE * (h * scale / Math.sin(altitude)) * Math.tan(SOURCE_RADIUS * 2) / 3 + SHADOW_SOFT_BASE;
        const streak = Math.max(1, cot) * scale;
        cached = {
            lower: rasterBlurBands(lower, dir, streak, blurAt, scale),
            upper: rasterBlurBands(upper, dir, streak, blurAt, scale)
        };
        treeShadows.set(key, cached);
        if (treeShadows.size > TREE_SHADOW_CACHE_MAX) treeShadows.delete(treeShadows.keys().next().value);
        return cached;
    }

    // The shadows of every caster at rest (no sway) are kept on their own
    // layer, rebuilt only when the light (whole game minutes), the grid, its
    // place on screen or its casters change. Each frame copies it and redraws
    // just the patches under trees whose canopy is swayed off rest: idle sway
    // rounds to no shift, so that is only the trees a gust is passing.
    let restCanvas = null;
    let restCtx = null;
    let rest = null;            // {grid, originX, originY, W, H, T, day, minutes, kinds, casters}
    const SHADOW_REDRAW_SHARE = 0.75;   // past this share of casters to redraw, redraw them all

    function restCurrent(grid, originX, originY, W, H, T, rows, cols) {
        if (!rest || rest.grid !== grid || rest.originX !== originX || rest.originY !== originY ||
            rest.W !== W || rest.H !== H || rest.T !== T ||
            rest.day !== Game.Clock.day() || rest.minutes !== Game.Clock.minutes() ||
            rest.kinds.length !== rows * cols) return false;
        // A caster cut down, placed or changed (the grid object stays the same).
        const kinds = rest.kinds;
        for (let y = 0, i = 0; y < rows; y++) {
            const row = grid[y];
            for (let x = 0; x < cols; x++, i++) if (row[x].kind !== kinds[i]) return false;
        }
        return true;
    }

    /** The casters of `grid` as drawn at rest: [{canvas, x, y, w, h, tx, ty (tile, if it sways), sway}]. */
    function buildRestShadows(grid, originX, originY, light, W, H, T, rows, cols) {
        const sprites = {};
        for (const kind in SHADOW_CASTERS) sprites[kind] = shadowSprite(kind, light);
        const day = Game.TreeArt.today();
        const kinds = new Array(rows * cols);
        const casters = [];
        const add = (canvas, x, y, w, h, sways, tx, ty) =>
            casters.push({canvas, x, y, w, h, tx: sways ? tx : -1, ty, sway: 0});
        for (let y = 0, i = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++, i++) {
                const kind = grid[y][x].kind;
                kinds[i] = kind;
                const caster = SHADOW_CASTERS[kind];
                if (!caster) continue;
                const sprite = sprites[kind];
                const tree = kind === 'tree';
                const baseX = originX + x * T + Math.round(T / 2);
                const baseY = originY + y * T + Math.round(T * caster.groundY);
                if (tree) {
                    // Cast from the sprite's own shape (summer, or its fall
                    // stage); the trunk stays put, the canopy sways.
                    const look = Game.TreeArt.look(grid, x, y, day);
                    const name = !look || look.state.summer ? 'summer' : 'fall' + look.state.stage;
                    const shadow = Game.TreeArt.shape(name) ? treeShadow(name, light) : null;
                    if (shadow) {
                        const {lower, upper} = shadow;
                        if (lower) add(lower.canvas, baseX + lower.left, baseY + lower.top, lower.width, lower.height, false);
                        if (upper) add(upper.canvas, baseX + upper.left, baseY + upper.top, upper.width, upper.height, true, x, y);
                        continue;
                    }
                }
                add(sprite.canvas, baseX + sprite.left, baseY + sprite.top, sprite.width, sprite.height, tree, x, y);
            }
        }

        if (!restCanvas) {
            restCanvas = document.createElement('canvas');
            restCtx = restCanvas.getContext('2d');
        }
        if (restCanvas.width !== W || restCanvas.height !== H) {
            restCanvas.width = W;
            restCanvas.height = H;
        }
        const g = restCtx;
        g.save();
        g.globalCompositeOperation = 'source-over';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, W, H);
        g.beginPath();
        g.rect(originX, originY, cols * T, rows * T);
        g.clip();
        g.globalCompositeOperation = 'multiply';
        g.imageSmoothingEnabled = true;
        for (const c of casters) g.drawImage(c.canvas, c.x, c.y, c.w, c.h);
        g.restore();

        rest = {grid, originX, originY, W, H, T, day: Game.Clock.day(), minutes: Game.Clock.minutes(), kinds, casters};
    }

    // Shadows go on one layer as the light let through (white = lit),
    // multiplied together: where leafy shadows overlap the light passes both
    // (darker, but never past full shade, as opaque shadow is already 0).
    // The layer is then turned into a light multiplier and multiplied onto
    // the scene.
    function renderShadows(ctx, grid, originX, originY) {
        const light = directLight(Game.Clock.minutes()); // the sun, or the moon at night
        if (!light.up || light.strength <= 0.01) return;

        const T = Game.config.TILE_SIZE;
        const W = Game.config.SCREEN_PIXEL_WIDTH;
        const H = Game.config.SCREEN_PIXEL_HEIGHT;
        const rows = gridHeight(grid);
        const cols = gridWidth(grid);
        if (!restCurrent(grid, originX, originY, W, H, T, rows, cols)) {
            buildRestShadows(grid, originX, originY, light, W, H, T, rows, cols);
        }
        if (!shadowCanvas) {
            shadowCanvas = document.createElement('canvas');
            shadowCtx = shadowCanvas.getContext('2d');
        }
        if (shadowCanvas.width !== W || shadowCanvas.height !== H) {
            shadowCanvas.width = W;
            shadowCanvas.height = H;
        }
        const g = shadowCtx;
        g.save();
        g.globalCompositeOperation = 'copy';
        g.drawImage(restCanvas, 0, 0);

        // A tree's canopy (and so most of its shadow) sways with the wind.
        // The patches it covers at rest and swayed are redrawn from white,
        // with every caster that reaches into them (1 px spare for smoothing).
        const casters = rest.casters;
        const seconds = animationSeconds();
        const shift = Game.Wind.MAX_SHIFT * 0.8;
        const dirty = [];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const c of casters) {
            c.sway = c.tx >= 0 && shift ? Math.round(Game.Wind.lean(c.tx, c.ty, seconds) * shift) : 0;
            if (!c.sway) continue;
            const x0 = Math.floor(c.x + Math.min(0, c.sway)) - 1, y0 = Math.floor(c.y) - 1;
            const x1 = Math.ceil(c.x + c.w + Math.max(0, c.sway)) + 1, y1 = Math.ceil(c.y + c.h) + 1;
            dirty.push(x0, y0, x1, y1);
            minX = Math.min(minX, x0); minY = Math.min(minY, y0);
            maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1);
        }
        if (dirty.length) {
            const redraw = [];
            for (const c of casters) {
                const x0 = c.x + Math.min(0, c.sway) - 1, y0 = c.y - 1;
                const x1 = c.x + c.w + Math.max(0, c.sway) + 1, y1 = c.y + c.h + 1;
                if (x1 <= minX || x0 >= maxX || y1 <= minY || y0 >= maxY) continue;
                for (let i = 0; i < dirty.length; i += 4) {
                    if (x1 > dirty[i] && x0 < dirty[i + 2] && y1 > dirty[i + 1] && y0 < dirty[i + 3]) {
                        redraw.push(c);
                        break;
                    }
                }
            }
            const all = redraw.length > casters.length * SHADOW_REDRAW_SHARE;
            g.globalCompositeOperation = 'source-over';
            g.beginPath();
            g.rect(originX, originY, cols * T, rows * T);
            g.clip();
            if (!all) {
                g.beginPath();
                for (let i = 0; i < dirty.length; i += 4) g.rect(dirty[i], dirty[i + 1], dirty[i + 2] - dirty[i], dirty[i + 3] - dirty[i + 1]);
                g.clip();
            }
            g.fillStyle = '#fff';
            g.fillRect(0, 0, W, H);
            g.globalCompositeOperation = 'multiply';
            g.imageSmoothingEnabled = true;
            for (const c of all ? casters : redraw) g.drawImage(c.canvas, c.x + c.sway, c.y, c.w, c.h);
        }
        g.restore();

        // Light let through -> light multiplier: invert to the share of light
        // blocked, scale by opacity (blue-leaning, as skylight fills
        // shadows), then invert back, so lit ground = white.
        const k = SHADOW_OPACITY * light.strength;
        g.save();
        g.globalCompositeOperation = 'difference';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'multiply';
        g.fillStyle = `rgb(${SHADOW_TINT.map(t => Math.round(255 * Math.min(1, k) * (1 - t / 255))).join(',')})`;
        g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'difference';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, W, H);

        // A cloud blocks the sun, so cast shadows fade out beneath it instead
        // of stacking with the cloud's shade (mask: white, alpha = density).
        const mask = Game.WeatherView.cloudMask();
        if (mask) {
            g.globalCompositeOperation = 'source-over';
            g.imageSmoothingEnabled = true;
            g.drawImage(mask.canvas, 0, 0, mask.canvas.width * mask.cell, mask.canvas.height * mask.cell);
        }
        g.restore();

        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(shadowCanvas, 0, 0);
        ctx.restore();
    }

    return {
        /** Whether tiles of kind `kind` cast a shadow (and so are drawn over it). */
        isCaster(kind) { return !!SHADOW_CASTERS[kind]; },
        /** Whether shadows are being cast now (outdoors, with the sun or moon up). */
        active: shadowsActive,
        /** Multiply the shadows of `grid` (drawn at originX, originY) onto `ctx`. */
        render: renderShadows
    };
})();
