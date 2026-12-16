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
    const cottageTile = kind => kind === 'cottageWall' || kind === 'cottageDoor';
    const SHADOW_TINT = [0, 12, 28];   // shadows are lit by blue skylight, so they lean blue
    // The sun and the moon are discs about 0.53 degrees across, not points.
    const SOURCE_RADIUS = 0.265 * Math.PI / 180;
    const SHADOW_MAX_TILES = 30;       // shadows are clipped this far out (past the play area)
    const SHADOW_PIXEL_BUDGET = 30000; // most pixels to compute per shadow; long low-sun shadows use coarser pixels
    let shadowCanvas = null;   // the screen's light multiplier, made each frame from the rest layers
    let shadowCtx = null;

    // Direct sun or moonlight. Clouds block it where they are: the cloud
    // layer shades the ground and erases cast shadows beneath it.
    function directLight(minutes) {
        return Game.Clock.shadowLight(minutes);
    }

    // A turn moves the simulation clock immediately. Keep a separate visual
    // pose so another turn can start from the shadow currently on screen.
    let motion = null;
    function poseAt(track, at) {
        const t = Math.min(1, (at - track.start) / track.duration);
        if (t >= 1) return track.to;
        const mix = t * t * (3 - 2 * t);
        return {
            angle: track.from.angle + track.arc * mix,
            reach: track.from.reach + (track.to.reach - track.from.reach) * mix,
            strength: track.from.strength + (track.to.strength - track.from.strength) * mix
        };
    }

    function visualLight() {
        const minute = Game.Clock.totalMinutes(), at = performance.now();
        const sleeping = Game.Clock.isSleeping();
        if (!motion || motion.minute !== minute || motion.world !== Game.world || motion.sleeping !== sleeping) {
            let light = directLight(Game.Clock.minutes());
            const delta = motion ? minute - motion.minute : Infinity;
            const glide = motion && motion.world === Game.world && !motion.sleeping && !sleeping &&
                delta > 0 && delta <= 30 && at - motion.lastDraw < 1000;
            const previous = glide && poseAt(motion, at);
            const strength = light.strength;
            // Let the last visible silhouette fade at the horizon. A change
            // from moon to sun must never rotate a shadow across the sky.
            if (glide && strength <= 0.01 && previous.strength > 0.01) light = motion.light;
            const to = {angle: Math.atan2(light.dirY, light.dirX),
                reach: Math.min(SHADOW_MAX_TILES, light.length), strength};
            let from = to;
            if (glide) from = motion.light.source === light.source && previous.strength > 0.01
                ? previous : {...to, strength: 0};
            const difference = to.angle - from.angle;
            motion = {world: Game.world, minute, sleeping, light, from, to,
                arc: Math.atan2(Math.sin(difference), Math.cos(difference)),
                start: from === to ? -Infinity : at,
                duration: delta === 1 ? 900 : Game.Walk.stepMs(Game.world.playerEid)};
        }
        motion.lastDraw = at;
        return poseAt(motion, at);
    }

    function shadowsActive() {
        return Game.Areas.outdoors() && visualLight().strength > 0.01;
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
    // light moves, so it is cached. Stored as the light blocked: black, with
    // alpha = the share of light the caster stops (transparent = fully lit).
    // Shadows then pile up with ordinary source-over, which works out the same
    // as multiplying the light let through: 1 - (1 - a)(1 - b). Multiply as a
    // blend mode is expensive on phone GPUs (each draw copies what's beneath
    // it first), and this layer is redrawn every frame as the trees sway.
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

        const canvas = takeCanvas(cols, rows);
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
                const i = (py * cols + px) * 4;
                data[i] = data[i + 1] = data[i + 2] = 0;
                data[i + 3] = Math.round(255 * (1 - lit));
            }
        }
        c.putImageData(image, 0, 0);
        sprite = {canvas, left, top, width: cols * step, height: rows * step};
        shadowSprites.set(key, sprite);
        if (shadowSprites.size > 64) {
            const oldest = shadowSprites.keys().next().value;
            giveBack(shadowSprites.get(oldest).canvas);
            shadowSprites.delete(oldest);
        }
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


    // Canvases are reused, not made fresh for every shadow. The sun moves each
    // game minute, so new shadow shapes are made all the time, and phone
    // browsers are slow to free canvas memory: thrown-away canvases pile up
    // and the game gets slower with every step. Working canvases go back to
    // the pool as soon as they're used; a cached shape goes back when the
    // cache drops it, unless the shadows on screen are still drawn from it.
    const canvasPool = [];
    const CANVAS_POOL_MAX = 24;

    function takeCanvas(width, height) {
        const canvas = canvasPool.pop() || document.createElement('canvas');
        canvas.width = width;     // also clears it and resets its drawing state
        canvas.height = height;
        return canvas;
    }

    function giveBack(canvas) {
        if (!canvas || canvasPool.length >= CANVAS_POOL_MAX) return;
        if (rests.some(rest => rest.canvases.has(canvas))) return;   // still drawn on screen
        canvasPool.push(canvas);
    }

    // A tree's shadow is built in parts (blur bands, see rasterBlurBands) on
    // working canvases kept in memory, not on the GPU, and blurred here in
    // script, not with a canvas filter. On a phone, building them on the GPU
    // (a fresh texture for every resized canvas, an upload for every part, a
    // filter pass for every blur) kept the GPU busy long enough to drop
    // frames whenever the sun moved, which outdoors is every step. Only the
    // finished shadow goes to the GPU (toGpu), once: it's drawn every frame.
    const workPool = [];
    function takeWork(width, height) {
        let canvas = workPool.pop();
        if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.getContext('2d', {willReadFrequently: true});   // keeps it off the GPU
        }
        canvas.width = width;
        canvas.height = height;
        return canvas;
    }
    function giveBackWork(canvas) {
        if (workPool.length < CANVAS_POOL_MAX) workPool.push(canvas);
    }
    /** Shadow part `part` ({canvas, left, top, width, height}) copied onto a GPU canvas; its working canvas goes back. */
    function toGpu(part) {
        if (!part) return part;
        const canvas = takeCanvas(part.canvas.width, part.canvas.height);
        canvas.getContext('2d').drawImage(part.canvas, 0, 0);
        giveBackWork(part.canvas);
        return {canvas, left: part.left, top: part.top, width: part.width, height: part.height};
    }

    // Gaussian blur of a w x h buffer in place, standard deviation sigma
    // (cells), edges treated as empty. On the phone it matched the canvas
    // filter blur(sigma) it replaced to within 3/255. Narrow blurs: separable,
    // a kernel out to 3 sigma. Wider ones, where that kernel gets costly: three
    // box blurs, which come out close to a Gaussian at a cost that doesn't
    // grow with sigma (box widths whose variances add up to sigma squared).
    const BOX_BLUR_FROM = 3;
    let blurTemp = new Float32Array(0);
    // Rendering can start with JS while the optional accelerator loads.
    let blurWasm = null;
    if (typeof window !== 'undefined' && typeof fetch === 'function' && typeof WebAssembly !== 'undefined') {
        fetch('assets/shadow-blur.wasm').then(response => {
            if (!response.ok) throw new Error('Shadow blur unavailable');
            return response.arrayBuffer();
        }).then(bytes => WebAssembly.instantiate(bytes)).then(({instance}) => {
            blurWasm = instance.exports;
        }).catch(() => {}); // The JS implementation handles blocked or unavailable Wasm.
    }

    function gaussianBlur(buf, w, h, sigma) {
        const size = w * h;
        const base = 65536; // reserve the first Wasm page for module data
        const scratch = base + size * 4, weights = scratch + size * 4;
        const r = Math.ceil(sigma * 3);
        let cells;
        if (blurWasm) {
            const memory = blurWasm.memory;
            const missing = weights + (2 * r + 1) * 4 - memory.buffer.byteLength;
            try {
                if (missing > 0) memory.grow(Math.ceil(missing / 65536));
                cells = new Float32Array(memory.buffer, base, size);
                cells.set(buf);
            } catch (error) {
                if (!(error instanceof RangeError)) throw error;
                blurWasm = null;
            }
        }
        if (!cells && blurTemp.length < size) blurTemp = new Float32Array(size);
        const tmp = blurTemp;
        if (sigma >= BOX_BLUR_FROM) {
            let narrow = Math.floor(Math.sqrt(4 * sigma * sigma + 1));
            if (narrow % 2 === 0) narrow--;
            const wide = narrow + 2;
            const narrowPasses = Math.round((12 * sigma * sigma - 3 * narrow * narrow - 12 * narrow - 9) / (-4 * narrow - 4));
            if (cells) {
                blurWasm.boxes(base, scratch, w, h, narrow, narrowPasses);
                buf.set(cells);
                return;
            }
            for (let i = 0; i < 3; i++) {
                const r = ((i < narrowPasses ? narrow : wide) - 1) / 2;
                boxPass(buf, tmp, w, h, r, 1, w);     // along rows
                boxPass(tmp, buf, h, w, r, w, 1);     // along columns
            }
            return;
        }
        const kernel = cells ? new Float32Array(blurWasm.memory.buffer, weights, 2 * r + 1) : new Float32Array(2 * r + 1);
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += kernel[i + r] = Math.exp(-i * i / (2 * sigma * sigma));
        for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
        if (cells) {
            blurWasm.gaussian(base, scratch, weights, w, h, r);
            buf.set(cells);
            return;
        }
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
                let v = 0;
                const k0 = Math.max(-r, -x), k1 = Math.min(r, w - 1 - x);
                for (let k = k0; k <= k1; k++) v += buf[row + x + k] * kernel[k + r];
                tmp[row + x] = v;
            }
        }
        for (let y = 0; y < h; y++) {
            const k0 = Math.max(-r, -y), k1 = Math.min(r, h - 1 - y);
            for (let x = 0; x < w; x++) {
                let v = 0;
                for (let k = k0; k <= k1; k++) v += tmp[(y + k) * w + x] * kernel[k + r];
                buf[y * w + x] = v;
            }
        }
    }
    // One box blur pass of radius r over `n` lines of `len` cells, cells
    // `step` apart and lines `stride` apart; outside the buffer is empty.
    function boxPass(src, dst, len, n, r, step, stride) {
        const inv = 1 / (2 * r + 1);
        for (let line = 0; line < n; line++) {
            const base = line * stride;
            let acc = 0;
            for (let k = 0; k <= Math.min(r, len - 1); k++) acc += src[base + k * step];
            for (let i = 0; i < len; i++) {
                dst[base + i * step] = acc * inv;
                const add = i + r + 1, sub = i - r;
                if (add < len) acc += src[base + add * step];
                if (sub >= 0) acc -= src[base + sub * step];
            }
        }
    }

    function shadowHash(a, b, c) {
        const h = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
        return h - Math.floor(h);
    }

    /**
     * Rasterise shadow points into a sprite of the light blocked (black, alpha =
     * share blocked; transparent = lit). A point is [x, y, leaf, h, wood]: `leaf` is its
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
        // Keep sharp contact edges supersampled. A penumbra wider than a
        // screen pixel already filters out detail above display resolution.
        let q = soft >= 1 ? 1 : 2;
        if (soft >= 4 && points.every(p => !p[4])) q = 0.5;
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
        // Black, alpha = the light blocked (see shadowSprite), softened
        // (penumbra). Around it is transparent: no shadow.
        const alpha = depth;
        for (let o = 0; o < depth.length; o++) {
            if (depth[o] || wood[o]) alpha[o] = Math.round((1 - Math.exp(-depth[o]) * (1 - wood[o])) * 255);
        }
        if (soft * q > 0.3) gaussianBlur(alpha, bw, bh, soft * q);
        const canvas = takeWork(bw, bh);
        const cc = canvas.getContext('2d');
        const img = cc.createImageData(bw, bh);
        for (let o = 0; o < alpha.length; o++) img.data[o * 4 + 3] = Math.round(alpha[o]);
        cc.putImageData(img, 0, 0);
        return {canvas, left, top, width: bw / q, height: bh / q};
    }

    /**
     * Rasterise points whose blur grows with height: points are grouped into
     * bands of similar blur (steps of sqrt 2), each band is blurred on its
     * own, and the bands are layered together (each blocks its share of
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
        if (parts.length === 1) return toGpu(parts[0]);
        let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
        for (const part of parts) {
            left = Math.min(left, part.left); top = Math.min(top, part.top);
            right = Math.max(right, part.left + part.width); bottom = Math.max(bottom, part.top + part.height);
        }
        // Composite at the sharpest band's resolution, within the same pixel budget.
        let q = Math.max(...parts.map(part => part.canvas.width / part.width));
        while (q > 0.25 && (right - left) * (bottom - top) * q * q > SHADOW_PIXEL_BUDGET * 4) q /= 2;
        const canvas = takeWork(Math.max(1, Math.ceil((right - left) * q)), Math.max(1, Math.ceil((bottom - top) * q)));
        const c = canvas.getContext('2d');
        c.imageSmoothingEnabled = true;
        for (const part of parts) {
            c.drawImage(part.canvas, (part.left - left) * q, (part.top - top) * q, part.width * q, part.height * q);
        }
        for (const part of parts) giveBackWork(part.canvas);   // merged: the bands are done with
        return toGpu({canvas, left, top, width: canvas.width / q, height: canvas.height / q});
    }

    const anchorCache = new Map();
    const TREE_ELEVATIONS = [2, 5, 10, 20, 35, 50, 70, 85];

    function cacheTree(cache, key, sprite) {
        cache.set(key, sprite);
        if (cache.size > TREE_SHADOW_CACHE_MAX) {
            const oldest = cache.keys().next().value;
            const dropped = cache.get(oldest);
            cache.delete(oldest);
            if (dropped.lower) giveBack(dropped.lower.canvas);
            if (dropped.upper) giveBack(dropped.upper.canvas);
        }
        return sprite;
    }

    // Reference silhouettes point down the canvas. The expensive canopy raster
    // is shared across every bearing and nearby elevations.
    function referenceTree(name, elevation) {
        const shape = Game.TreeArt.shape(name);
        if (!shape) return null;
        const T = Game.config.TILE_SIZE;
        const altitude = elevation * Math.PI / 180;
        const dx = 0, dy = 1;
        const key = [name, elevation, T].join('|');
        let cached = anchorCache.get(key);
        if (cached) {
            // The first anchor must stay live while we fetch its neighbour.
            anchorCache.delete(key);
            anchorCache.set(key, cached);
            return cached;
        }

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
        return cacheTree(anchorCache, key, cached);
    }

    function treeShadow(name, light) {
        const shape = Game.TreeArt.shape(name);
        if (!shape) return null;
        const T = Game.config.TILE_SIZE;
        const degrees = Math.PI / 180;
        const alt = Math.max(0.5, light.altitude);
        const angle = Math.atan2(light.dirY, light.dirX);
        // A prefetched time and the visible time can fall in the same bucket.
        // Always render the bucket's own angle, independent of request order.
        const elevation = Math.round(alt * 32) / 32;
        const bearing = Math.round(angle / degrees * 32) / 32;
        const key = [name, elevation, bearing, T].join('|');
        let cached = treeShadows.get(key);
        if (cached) return cached;

        const anchors = TREE_ELEVATIONS;
        const upper = anchors.find(a => a >= elevation) ?? anchors[anchors.length - 1];
        const lower = elevation >= upper ? upper : anchors[Math.max(0, anchors.indexOf(upper) - 1)];
        const fraction = lower === upper ? 0 : (elevation - lower) / (upper - lower);
        const dx = Math.cos(bearing * degrees), dy = Math.sin(bearing * degrees);
        const reach = a => Math.min(SHADOW_MAX_TILES, 1 / Math.tan(a * degrees));
        const samples = (lower === upper ? [lower] : [lower, upper]).map(a => ({
            sprite: referenceTree(name, a),
            stretch: reach(elevation) / reach(a),
            weight: a === lower ? 1 - fraction : fraction
        }));
        function project(part) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const {sprite, stretch} of samples) {
                const p = sprite[part];
                if (!p) continue;
                for (const x of [p.left, p.left + p.width]) {
                    for (const y of [p.top, p.top + p.height]) {
                        const px = dy * x + dx * stretch * y;
                        const py = -dx * x + dy * stretch * y;
                        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
                        minY = Math.min(minY, py); maxY = Math.max(maxY, py);
                    }
                }
            }
            if (!Number.isFinite(minX)) return null;
            const left = Math.floor(minX), top = Math.floor(minY);
            const width = Math.max(1, Math.ceil(maxX) - left);
            const height = Math.max(1, Math.ceil(maxY) - top);
            const canvas = takeCanvas(width, height), g = canvas.getContext('2d');
            g.globalCompositeOperation = 'lighter';
            for (const {sprite, stretch, weight} of samples) {
                const p = sprite[part];
                if (!p) continue;
                g.globalAlpha = weight;
                g.setTransform(dy, -dx, dx * stretch, dy * stretch, -left, -top);
                g.drawImage(p.canvas, p.left, p.top, p.width, p.height);
            }
            return {canvas, left, top, width, height};
        }
        cached = {lower: project('lower'), upper: project('upper')};
        return cacheTree(treeShadows, key, cached);
    }

    // Casters start at rest on an alpha layer per grid, in the grid's own
    // pixels (a yard's: the screen's), so the grid can move on screen
    // (a slide draws two of them, moving, every frame) without rebuilding it.
    // Its geometry is rebuilt only when the light (whole game minutes), the
    // grid or its casters change. Between rebuilds wind updates repaint only
    // the portions swept by moving canopies.
    // Each: {grid, originX, originY, W, H, T, day, minutes, kinds, casters,
    // canvases, casterCanvas, casterCtx}; most recently drawn last.
    const rests = [];
    const RESTS_KEPT = 3;       // a slide's two grids, and one to come back to
    const SHADOW_REDRAW_SHARE = 0.75;   // past this share of casters to redraw, redraw them all

    // The sun moves every game minute, and building the new shadow shapes in
    // the frame the minute turns over is a visible hitch on a phone. So while
    // the browser is idle, prepare one shape at a time for the next turn.
    // A walking turn can skip several game minutes.
    const idle = typeof window !== 'undefined' && window.requestIdleCallback
        ? (fn) => window.requestIdleCallback(fn, {timeout: 500})
        : (fn) => setTimeout(fn, 30);
    let preparing = null;   // what the queued shapes are for; a newer rebuild replaces it

    function prepareAhead(used) {
        const now = Game.Clock.minutes();
        const day = Game.Clock.MINUTES_PER_DAY;
        const nextStep = Math.max(1, Game.Clock.wholeMinutesAfter(Game.Clock.turnMinutes()));
        // Camera movement can rebuild the rest layer several times in the same
        // minute. Keep the pending work when the lighting and shapes still match.
        // Tree rasterization is the expensive job. Put tree:* ahead of rock.
        const shapes = Array.from(used).sort().reverse();
        const key = [Game.Clock.day(), now, nextStep, Game.config.TILE_SIZE, ...shapes].join('|');
        if (preparing?.key === key) return;
        const jobs = [];
        const light = directLight((now + nextStep) % day);
        if (light.up && light.strength > 0.01) {
            for (const shape of shapes) {
                jobs.push(shape.startsWith('tree:') ? () => treeShadow(shape.slice(5), light) : () => shadowSprite(shape, light));
            }
        }
        const token = preparing = {key};
        const step = () => {
            if (preparing !== token || !jobs.length) return;
            jobs.shift()();
            idle(step);
        };
        idle(step);
    }

    function restCurrent(rest, grid, originX, originY, W, H, T, rows, cols, yard, minutes) {
        if (!rest || rest.grid !== grid || rest.originX !== originX || rest.originY !== originY ||
            rest.W !== W || rest.H !== H || rest.T !== T ||
            rest.day !== Game.Clock.day() || rest.minutes !== minutes ||
            rest.yardTrees !== yard?.yardTrees || rest.foliageDay !== yard?.foliageDay) return false;
        if (yard) return true;
        if (rest.kinds.length !== rows * cols) return false;
        // A caster cut down, placed or changed (the grid object stays the same).
        const kinds = rest.kinds;
        for (let y = 0, i = 0; y < rows; y++) {
            const row = grid[y];
            for (let x = 0; x < cols; x++, i++) if ((row[x].caveCell ?? row[x].kind) !== kinds[i]) return false;
        }
        return true;
    }

    // Project the foundation, eaves, roof ridge and chimney as one building.
    function cottageShadow(light,T,footprint) {
        const reach = Math.min(light.length,SHADOW_MAX_TILES/2.5);
        const box = (x0,y0,x1,y1,z) => [[x0,y0,z],[x1,y0,z],[x1,y1,z],[x0,y1,z]];
        const base = box(0.19,1.28,2.81,2.94,0);
        const eaves = box(0.06,1.16,2.94,2.97,1.12);
        const ridge = [[0.06,1.85,1.98],[2.94,1.85,1.98]];
        const chimney = box(0.35,1.52,0.76,1.91,2.48);
        const faces = [base,eaves,chimney,[eaves[0],eaves[1],ridge[1],ridge[0]],
            [eaves[2],eaves[3],ridge[0],ridge[1]],
            [eaves[0],ridge[0],eaves[3]],[eaves[1],eaves[2],ridge[1]]];
        for (let i=0;i<4;i++) {
            const j=(i+1)%4;
            faces.push([base[i],base[j],eaves[j],eaves[i]]);
            faces.push([chimney[i],chimney[j],[...chimney[j].slice(0,2),1.5],[...chimney[i].slice(0,2),1.5]]);
        }
        // Fit the same roof to the larger cutaway floor plan before projecting it.
        if (footprint) {
            const depthScale = footprint.rows / 1.66;
            const yardReach = Math.min(light.length, SHADOW_MAX_TILES / (2.5 * depthScale));
            return projectShadow(faces.map(face => face.map(([x,y,z]) =>
                [(x-0.19)*footprint.cols/2.62,(y-1.28)*depthScale,z*depthScale])),light,T,yardReach);
        }
        return projectShadow(faces,light,T,reach);
    }

    // Tile units from the upper-left of the cave sprite. A high, broad crown
    // joins two lower stone shoulders that reach down either side of the path.
    function caveShadow(light,T) {
        const faces = [];
        function outcrop(outline, cx, cy, height) {
            const foot = outline.map(([x,y]) => [x,y,0]);
            const ledge = outline.map(([x,y]) => [cx+(x-cx)*0.90,cy+(y-cy)*0.88,height*0.55]);
            const crown = outline.map(([x,y]) => [cx+(x-cx)*0.62,cy+(y-cy)*0.60,height]);
            faces.push(foot,crown);
            for (let i=0;i<foot.length;i++) {
                const j=(i+1)%foot.length;
                faces.push([foot[i],foot[j],ledge[j],ledge[i]], [ledge[i],ledge[j],crown[j],crown[i]]);
            }
        }
        outcrop([[0.14,1.13],[0.38,0.76],[1.12,0.60],[2.15,0.66],[2.74,0.86],
            [2.87,1.32],[2.64,1.86],[0.44,1.92],[0.14,1.64]],1.48,1.25,1.48);
        outcrop([[0.17,1.52],[0.79,1.41],[1.15,1.78],[1.10,2.70],
            [0.87,2.93],[0.34,2.86],[0.13,2.55]],0.63,2.13,0.84);
        outcrop([[1.87,1.72],[2.48,1.42],[2.85,1.58],[2.91,2.56],
            [2.64,2.85],[2.11,2.92],[1.87,2.67]],2.39,2.12,0.91);
        return projectShadow(faces,light,T,Math.min(light.length,SHADOW_MAX_TILES/1.48));
    }

    function projectShadow(faces,light,T,reach) {
        const project = ([x,y,z]) => [(x+light.dirX*z*reach)*T,(y+light.dirY*z*reach)*T];
        const polygons = faces.map(face=>face.map(project));
        const points = polygons.flat();
        const xs = points.map(p=>p[0]), ys = points.map(p=>p[1]);
        const left = Math.floor(Math.min(...xs)), top = Math.floor(Math.min(...ys));
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(Math.max(...xs))-left+1;
        canvas.height = Math.ceil(Math.max(...ys))-top+1;
        const g = canvas.getContext('2d');
        g.translate(-left,-top);
        // Fill the union once so shared roof and wall edges leave no antialiased seams.
        g.beginPath();
        for (const polygon of polygons) {
            const [a,b,c] = polygon;
            if ((b[0]-a[0])*(c[1]-a[1]) < (b[1]-a[1])*(c[0]-a[0])) polygon.reverse();
            g.moveTo(...polygon[0]);
            for (const point of polygon.slice(1)) g.lineTo(...point);
            g.closePath();
        }
        g.fill();
        return {canvas,left,top};
    }

    /** The casters of `grid` as drawn at rest: [{canvas, x, y, w, h, tx, ty (tile, if it sways), sway}]. */
    function buildRestShadows(old, grid, originX, originY, light, W, H, T, rows, cols, yard, minutes) {
        const sprites = {};
        const used = new Set();    // the shadow shapes this screen needs, prepared ahead for the next light
        const day = Game.TreeArt.today();
        const kinds = yard ? [] : new Array(rows * cols);
        const casters = [];
        const add = (canvas, x, y, w, h, baseX, baseY, sways, tx, ty) =>
            casters.push({canvas, x, y, w, h, baseX, baseY, tx: sways ? tx : null, ty, sway: 0});
        function addTree(name,baseX,baseY,scale,windX,windY) {
            const shadow = Game.TreeArt.shape(name) ? treeShadow(name,light) : null;
            function part(sprite,sways) {
                if (sprite) add(sprite.canvas,baseX+sprite.left*scale,baseY+sprite.top*scale,
                    sprite.width*scale,sprite.height*scale,baseX,baseY,sways,windX,windY);
            }
            if (shadow) {
                used.add('tree:'+name);
                part(shadow.lower,false);
                part(shadow.upper,true);
            } else {
                used.add('tree');
                part(sprites.tree ||= shadowSprite('tree',light),true);
            }
        }
        if (yard) {
            const house = cottageShadow(light,T,{rows,cols});
            add(house.canvas,originX+house.left,originY+house.top,house.canvas.width,house.canvas.height,
                originX+cols*T/2,originY+rows*T/2,false);
            for (const tree of yard.yardTrees) {
                const {px,py,span,windX,windY} = tree;
                addTree(tree.shadowShape || 'summer',px+span/2,py+SHADOW_CASTERS.tree.groundY*span,span/T,windX,windY);
            }
        } else {
            for (let y = 0, i = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++, i++) {
                    const tile = grid[y][x];
                    const kind = tile.kind;
                    kinds[i] = tile.caveCell ?? kind;
                    if (tile.caveCell !== undefined) {
                        if (tile.caveCell === 4) {
                            const s = caveShadow(light,T);
                            add(s.canvas,originX+(x-1)*T+s.left,originY+(y-1)*T+s.top,s.canvas.width,s.canvas.height,
                                originX+(x+0.5)*T,originY+(y+0.5)*T,false);
                        }
                        continue;
                    }
                    if (kind === 'cottageWall' && grid[y][x].cell === 0) {
                        const s = cottageShadow(light,T);
                        add(s.canvas,originX+x*T+s.left,originY+y*T+s.top,s.canvas.width,s.canvas.height,
                            originX+(x+1.5)*T,originY+(y+2)*T,false);
                        continue;
                    }
                    const caster = SHADOW_CASTERS[kind];
                    if (!caster) continue;
                    const tree = kind === 'tree';
                    const baseX = originX + x * T + Math.round(T / 2);
                    const baseY = originY + y * T + Math.round(T * caster.groundY);
                    if (tree) {
                        // Cast from the sprite's own shape (summer, or its fall
                        // stage); the trunk stays put, the canopy sways.
                        const look = Game.TreeArt.look(grid, x, y, day);
                        const name = !look || look.state.summer ? 'summer' : 'fall' + look.state.stage;
                        addTree(name,baseX,baseY,1,x,y);
                        continue;
                    }
                    const sprite = sprites[kind] || (sprites[kind] = shadowSprite(kind, light));
                    used.add(kind);
                    add(sprite.canvas, baseX + sprite.left, baseY + sprite.top, sprite.width, sprite.height, baseX, baseY, tree, x, y);
                }
            }
        }
        if (Game.state.sleep?.kind !== 'night') prepareAhead(used);

        // The grid's layers carry over, or the least recently drawn grid's.
        let layers = old;
        if (!layers && rests.length >= RESTS_KEPT) layers = rests.shift();
        const casterCanvas = layers ? layers.casterCanvas : document.createElement('canvas');
        if (casterCanvas.width !== W || casterCanvas.height !== H) {
            casterCanvas.width = W;
            casterCanvas.height = H;
        }
        const g = casterCanvas.getContext('2d');
        g.save();
        g.clearRect(0, 0, W, H);
        g.beginPath();
        if (yard) g.rect(0,0,W,H);
        else g.rect(originX, originY, cols * T, rows * T);
        g.clip();
        g.globalCompositeOperation = 'source-over';
        g.imageSmoothingEnabled = true;
        for (const c of casters) g.drawImage(c.canvas, c.x, c.y, c.w, c.h);
        g.restore();

        const rest = {grid, originX, originY, W, H, T, yardTrees:yard?.yardTrees, foliageDay:yard?.foliageDay, day: Game.Clock.day(), minutes, kinds, casters,
            canvases: new Set(casters.map(c => c.canvas)),   // kept out of the canvas pool while on screen
            casterCanvas, casterCtx: g};
        if (old) rests.splice(rests.indexOf(old), 1);
        rests.push(rest);
        return rest;
    }

    // Returns whether the shadows moved. Retaining (whole-pixel origin), it
    // only brings rest.casterCanvas up to date; the caller copies it onto g.
    function drawRest(g, rest, dx, dy, seconds, shift) {
        // Keep the raw shadow layer between frames. Only casters whose
        // rounded displacement changed expose pixels that need repainting.
        // At a fractional origin (a yard's), the grid clip has partially
        // covered edge pixels. Start those frames from rest to avoid blending
        // into the same edge repeatedly.
        const retainSway = Number.isInteger(rest.originX) && Number.isInteger(rest.originY);
        if (!retainSway) {
            g.clearRect(0, 0, g.canvas.width, g.canvas.height);
            g.drawImage(rest.casterCanvas, dx, dy);
        }
        const casters = rest.casters;
        const dirty = [];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const c of casters) {
            const previous = retainSway ? c.sway : 0;
            c.sway = c.tx !== null && shift ? Math.round(Game.Wind.lean(c.tx, c.ty, seconds) * shift) : 0;
            if (c.sway === previous) continue;
            const x0 = Math.floor(c.x + Math.min(previous, c.sway)) - 1, y0 = Math.floor(c.y) - 1;
            const x1 = Math.ceil(c.x + c.w + Math.max(previous, c.sway)) + 1, y1 = Math.ceil(c.y + c.h) + 1;
            dirty.push(x0, y0, x1, y1);
            minX = Math.min(minX, x0); minY = Math.min(minY, y0);
            maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1);
        }
        if (dirty.length) {
            const layer = retainSway ? rest.casterCtx : g;
            layer.save();
            if (!retainSway) layer.translate(dx, dy);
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
            layer.globalCompositeOperation = 'source-over';
            layer.beginPath();
            layer.rect(0, 0, rest.W, rest.H);
            layer.clip();
            if (!all) {
                layer.beginPath();
                for (let i = 0; i < dirty.length; i += 4) layer.rect(dirty[i], dirty[i + 1], dirty[i + 2] - dirty[i], dirty[i + 3] - dirty[i + 1]);
                layer.clip();
            }
            layer.clearRect(0, 0, rest.W, rest.H);   // inside the clip: just the patches
            layer.imageSmoothingEnabled = true;
            for (const c of all ? casters : redraw) layer.drawImage(c.canvas, c.x + c.sway, c.y, c.w, c.h);
            layer.restore();
        }
        return !retainSway || dirty.length > 0;
    }

    function drawGliding(g, rest, light, pose, dx, dy, seconds, shift) {
        // Rotate and stretch the cached endpoint sprites around their
        // ground contacts. No silhouette is rasterized for an in-between pose.
        const x = light.dirX, y = light.dirY;
        const u = Math.cos(pose.angle), v = Math.sin(pose.angle);
        const scale = pose.reach / Math.max(0.001, Math.min(light.length, SHADOW_MAX_TILES));
        const a = u*scale*x + v*y, b = v*scale*x - u*y;
        const c = u*scale*y - v*x, d = v*scale*y + u*x;
        g.clearRect(0, 0, g.canvas.width, g.canvas.height);
        g.save();
        g.beginPath();
        g.rect(dx, dy, rest.W, rest.H);
        g.clip();
        g.globalCompositeOperation = 'source-over';
        for (const caster of rest.casters) {
            const sway = caster.tx === null ? 0 : Math.round(Game.Wind.lean(caster.tx, caster.ty, seconds) * shift);
            g.setTransform(a, b, c, d, dx + caster.baseX + sway, dy + caster.baseY);
            g.drawImage(caster.canvas, caster.x-caster.baseX, caster.y-caster.baseY, caster.w, caster.h);
        }
        g.restore();
    }

    // Shadows go on one layer as the light blocked (alpha), piled up with
    // source-over: where leafy shadows overlap the light passes both (darker,
    // but never past full shade). The layer is then turned into a light
    // multiplier (white = lit) and multiplied onto the scene: the one
    // multiply blend of the frame.
    function renderShadows(ctx, grid, originX, originY, yard) {
        const now = Game.Clock.minutes();
        const pose = visualLight();
        if (pose.strength <= 0.01) return;
        const light = motion.light;

        // A night passes in five seconds. Aim for at least 60 geometry updates
        // over the night; strength, cloud cover and wind still follow each frame.
        let minutes = now, geometry = light;
        const sleep = Game.state.sleep;
        if (sleep?.kind === 'night') {
            const interval = Math.max(1, Math.min(8, Math.floor((sleep.to - sleep.from) / 60)));
            const elapsed = Game.Clock.totalMinutes() - sleep.from;
            const sampleMinute = Math.max(0, now - elapsed % interval);
            if (sampleMinute !== now) {
                const sample = directLight(sampleMinute);
                if (sample.source === light.source && sample.up && sample.strength > 0.01) {
                    minutes = sampleMinute;
                    geometry = sample;
                }
            }
        }

        const T = Game.config.TILE_SIZE;
        const W = Game.config.SCREEN_PIXEL_WIDTH;
        const H = Game.config.SCREEN_PIXEL_HEIGHT;
        const rows = gridHeight(grid);
        const cols = gridWidth(grid);
        // The rest layer covers the grid, in its own pixels, and goes on the
        // screen's layer at (dx, dy); a yard's covers the screen, as drawn.
        const dx = yard ? 0 : originX, dy = yard ? 0 : originY;
        const LW = yard ? W : cols * T, LH = yard ? H : rows * T;
        const localX = originX - dx, localY = originY - dy;
        let rest = rests.find(r => r.grid === grid) || null;
        let built = false;
        if (!restCurrent(rest, grid, localX, localY, LW, LH, T, rows, cols, yard, minutes)) {
            rest = buildRestShadows(rest, grid, localX, localY, geometry, LW, LH, T, rows, cols, yard, minutes);
            built = true;
        } else if (rests[rests.length - 1] !== rest) {
            rests.splice(rests.indexOf(rest), 1);
            rests.push(rest);
        }
        if (!shadowCanvas) {
            shadowCanvas = document.createElement('canvas');
            shadowCtx = shadowCanvas.getContext('2d');
        }
        if (shadowCanvas.width !== W || shadowCanvas.height !== H) {
            shadowCanvas.width = W;
            shadowCanvas.height = H;
            finished.rest = null;
        }
        const gliding = pose !== motion.to &&
            (pose.reach !== motion.to.reach || pose.angle !== motion.to.angle);
        const seconds = animationSeconds(), shift = Game.Wind.MAX_SHIFT * 0.8;
        const k = SHADOW_OPACITY * pose.strength;
        // A cloud blocks the sun, so cast shadows fade out beneath it instead
        // of stacking with the cloud's shade (mask: white, alpha = density).
        const mask = Game.WeatherView.cloudMask(yard?.yardOffset);
        const g = shadowCtx;
        g.save();
        g.globalCompositeOperation = 'copy';
        const moved = gliding ? (drawGliding(g, rest, geometry, pose, dx, dy, seconds, shift), true)
            : drawRest(g, rest, dx, dy, seconds, shift);
        // The finished layer is kept: made again only when a shadow moved a
        // pixel, the light's strength changed or a cloud drifted over.
        const f = finished, maskVersion = mask ? mask.version : -1;
        if (!moved && !built && f.rest === rest && f.dx === dx && f.dy === dy && f.k === k && f.mask === maskVersion) {
            g.restore();
            multiplyOnto(ctx);
            return;
        }
        Object.assign(f, {rest: gliding ? null : rest, dx, dy, k, mask: maskVersion});
        if (!gliding && Number.isInteger(rest.originX) && Number.isInteger(rest.originY)) {
            g.clearRect(0, 0, g.canvas.width, g.canvas.height);
            g.drawImage(rest.casterCanvas, dx, dy);
        }

        // Light blocked (alpha a) -> light multiplier 1 - k·a per channel,
        // blue-leaning as skylight fills shadows: colour the shadow
        // 1 - k·(1 - tint) where it is, then put white behind it, which
        // gives colour·a + white·(1 - a). Both are plain alpha blends.
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = `rgb(${SHADOW_TINT.map(t => 255 - Math.round(255 * Math.min(1, k) * (1 - t / 255))).join(',')})`;
        g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'destination-over';
        g.fillStyle = '#fff';
        g.fillRect(0, 0, W, H);

        if (mask) {
            g.globalCompositeOperation = 'source-over';
            g.imageSmoothingEnabled = true;
            g.drawImage(mask.canvas, 0, 0, mask.canvas.width * mask.cell, mask.canvas.height * mask.cell);
        }
        g.restore();
        multiplyOnto(ctx);
    }

    // What the finished shadow layer (shadowCanvas) was made for (renderShadows).
    const finished = {rest: null, dx: 0, dy: 0, k: 0, mask: -1};

    function multiplyOnto(ctx) {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(shadowCanvas, 0, 0);
        ctx.restore();
    }

    return {
        /** Whether tiles of kind `kind` cast a shadow (and so are drawn over it). */
        isCaster(kind) { return cottageTile(kind) || !!SHADOW_CASTERS[kind]; },
        /** Whether shadows are being cast now (outdoors, with the sun or moon up). */
        active: shadowsActive,
        /** Multiply the shadows of `grid` (drawn at originX, originY) onto `ctx`. */
        render: renderShadows
    };
})();
