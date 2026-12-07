/** =========================
 *  Renderer Module - With Improved LOS Edge Lighting
 *  ========================= */

Game.Renderer = (function() {
    'use strict';
    
    // Private rendering state
    let canvas = null;
    let ctx = null;
    let lightCanvas = null;
    let lightCtx = null;
    const tileImages = {};
    
    // Private helper functions
    function renderGlyph(glyph, x, y, color) {
        ctx.font = `${Game.config.TILE_SIZE - 4}px monospace`;
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glyph, x + Game.config.TILE_SIZE / 2, y + Game.config.TILE_SIZE / 2);
    }
    
    function getItemRarityColor(rarity) {
        switch (rarity) {
            case 'epic': return '#ff99ff';
            case 'rare': return '#99ccff';
            default: return '#fff';
        }
    }

    function getTileGlyphColor(tile) {
        if (tile.glyph === '>' || tile.glyph === '<') return 'gold';
        if (tile.special === 'tree') return 'rgb(0, 45, 20)';
        if (tile.special === 'rock') return 'rgb(125, 80, 45)';
        if (tile.special === 'bridge') return 'rgb(82, 48, 24)';
        return 'white';
    }

    // Break text into lines no wider than maxWidth (in the current font), at spaces.
    function wrapLines(text, maxWidth) {
        const lines = [];
        let line = '';
        for (const word of String(text).split(' ')) {
            const next = line ? line + ' ' + word : word;
            if (line && ctx.measureText(next).width > maxWidth) {
                lines.push(line);
                line = word;
            } else {
                line = next;
            }
        }
        if (line) lines.push(line);
        return lines;
    }

    function loadTileImage(name, src) {
        const image = new Image();
        image.src = src;
        tileImages[name] = image;
    }

    function renderTileImage(tile, x, y) {
        const image = tileImages[tile.special];
        if (!image || !image.complete || image.naturalWidth === 0) return false;

        ctx.drawImage(image, x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        return true;
    }

    // Seconds for wind animation (kept small so sin() stays precise).
    function windSeconds() {
        return (Date.now() % 10000000) / 1000;
    }

    // Draw a tree bending in the wind. The sprite is cut into horizontal
    // slices, and each slice shifts a little less than the one above it: the
    // crown moves most, the canopy's lower edge less, and the trunk not at
    // all: it is stiff, so the tree bends in its leaves instead of sliding. Each slice moves in whole pixels (a smooth
    // per-row shear looked like jelly). The crown is one thick slice, so its
    // round top never breaks into steps; slices get thinner down where the
    // tree actually bends.
    const SWAY_SLICES = [0, 12, 18, 22, 32];     // slice boundaries, in rows of the 32-pixel tree
    const SWAY_BASE = 22 / 32;        // the trunk is stiff: fixed from its top (row 22) down
    const SWAY_CURVE = 0.4;           // < 1: the lower canopy follows the crown closely (fewer steps)

    /** How much of the full shift a slice centred at share `y` of the height gets: 1 at the top, 0 at the base. */
    function swayBend(y) {
        return Math.pow(clamp((SWAY_BASE - y) / SWAY_BASE, 0, 1), SWAY_CURVE);
    }

    function renderSwayingImage(image, x, y, lean) {
        const T = Game.config.TILE_SIZE;
        const shift = lean * Game.Wind.MAX_SHIFT;
        if (Math.round(shift) === 0 || Game.Perf.skip.sway) {
            ctx.drawImage(image, x, y, T, T);
            return;
        }
        const srcW = image.naturalWidth || image.width;
        const srcH = image.naturalHeight || image.height;
        for (let i = 0; i < SWAY_SLICES.length - 1; i++) {
            const top = Math.round(srcH * SWAY_SLICES[i] / 32);
            const rows = Math.round(srcH * SWAY_SLICES[i + 1] / 32) - top;
            if (rows <= 0) continue;
            const offset = Math.round(shift * swayBend((top + rows / 2) / srcH));
            const destTop = Math.round(T * top / srcH);
            const destBottom = Math.round(T * (top + rows) / srcH);
            ctx.drawImage(image, 0, top, srcW, rows, x + offset, y + destTop, T, destBottom - destTop);
        }
    }

    // --- Seasonal trees (Game.Foliage) ---
    // Game.FoliageArt (foliage-art.js, built from assets/source/foliage/treeFall.png by
    // scripts/build-foliage-art.js) holds 4 leaf stages (full, 2/3, 1/3, bare):
    // per stage, the ramp step of every leaf pixel and its opacity, plus the
    // branches. A tree is drawn by painting any ramp (or a blend, or patches of
    // several) onto its stage's map. Sprites are built in pixel buffers and
    // written once, never read back from a canvas (that would shift the
    // colours of semi-transparent pixels).
    const TREE_PATTERNS = 8;
    const TREE_CACHE_MAX = 800;
    const treeArt = {ready: false, index: [], alpha: [], branch: [], patterns: [], cache: new Map()};

    function decodeBase64(text) {
        const bin = atob(text);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    function prepareTreeArt() {
        try {
            for (const stage of Game.FoliageArt.stages) {
                const index = Int8Array.from(decodeBase64(stage.index), v => v === 255 ? -1 : v);
                treeArt.index.push(index);
                treeArt.alpha.push(decodeBase64(stage.alpha));
                treeArt.branch.push(decodeBase64(stage.branch));
            }
            prepareTreeShapes();
            // Leaf cover of the full sprite: falling leaves scale against it.
            treeArt.fullCover = treeArt.alpha[0].reduce((sum, a, i) => sum + (treeArt.index[0][i] >= 0 ? a / 255 : 0), 0);
            // Patch patterns: smooth blotches, plus the top and sides turning first.
            for (let n = 0; n < TREE_PATTERNS; n++) {
                const grid = [];
                for (let j = 0; j < 11; j++) {
                    grid.push([]);
                    for (let i = 0; i < 11; i++) {
                        const h = Math.sin(n * 91.7 + i * 12.9898 + j * 78.233) * 43758.5453;
                        grid[j].push(h - Math.floor(h));
                    }
                }
                const pattern = new Float32Array(1024);
                for (let y = 0; y < 32; y++) {
                    for (let x = 0; x < 32; x++) {
                        const fx = x / 4, fy = y / 4;
                        const i = Math.floor(fx), j = Math.floor(fy);
                        let tx = fx - i, ty = fy - j;
                        tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
                        const a = grid[j][i] + (grid[j][i + 1] - grid[j][i]) * tx;
                        const b = grid[j + 1][i] + (grid[j + 1][i + 1] - grid[j + 1][i]) * tx;
                        const exposure = (16 - y) / 16 * 0.35 + Math.abs(x - 15.5) / 16 * 0.25;
                        pattern[y * 32 + x] = a + (b - a) * ty - 0.5 + exposure;
                    }
                }
                treeArt.patterns.push(pattern);
            }
            treeArt.ready = true;
        } catch (e) {
            console.warn('Fall tree sprites unavailable:', e && e.message);
        }
    }

    /** A 32x32 canvas of a tree in state `st` (Game.Foliage.state) with traits `g`. */
    function fallTreeSprite(st, g) {
        const spread = g.patchAmt * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, st.progress)));
        const pos = Math.round(st.pos * 8) / 8;
        const wither = Math.round(st.wither * 8) / 8;
        const spreadQ = Math.round(spread * 4) / 4;
        const key = st.stage + '|' + pos + '|' + Math.round(g.end * 4) + '|' + wither + '|' + g.shade + '|' + g.patch + '|' + spreadQ;
        let sprite = treeArt.cache.get(key);
        if (sprite) {
            treeArt.cache.delete(key);
            treeArt.cache.set(key, sprite);     // most recently used last
            return sprite;
        }
        sprite = document.createElement('canvas');
        sprite.width = sprite.height = 32;
        const sctx = sprite.getContext('2d');
        const img = sctx.createImageData(32, 32);
        img.data.set(treeArt.branch[st.stage]);
        const index = treeArt.index[st.stage], alpha = treeArt.alpha[st.stage];
        const pattern = treeArt.patterns[g.patch % TREE_PATTERNS];
        const ramps = new Map();
        const top = g.end + 0.3;
        const leaves = [];      // its leaf pixels [x, y, r, g, b]: where falling leaves start, in their colours
        const solid = [];       // ...falling back to any solid leaf pixel
        let cover = 0;          // how much leaf it shows (opacity-weighted pixels)
        for (let i = 0; i < 1024; i++) {
            const k = index[i];
            if (k < 0) continue;
            // Patches run ahead of or behind the tree as a whole; quarter steps keep the palette small.
            let p = pos > 0 ? pos + spreadQ * pattern[i] : 0;
            p = Math.round(clamp(p, 0, top) * 4) / 4;
            let ramp = ramps.get(p);
            if (!ramp) {
                ramp = Game.Foliage.rampAt(p, wither);
                ramps.set(p, ramp);
            }
            const c = ramp[k > 0 ? clamp(k + g.shade, 1, 15) : 0];
            const o = i * 4;
            img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = alpha[i];
            // Leaves start from solid, mid-to-light pixels: the dark steps are
            // outline and canopy shadow, not darker leaves, and would fall as dirt specks.
            cover += alpha[i] / 255;
            if (alpha[i] >= 128) {
                const leaf = [i & 31, i >> 5, c[0], c[1], c[2]];
                solid.push(leaf);
                if (k >= 6) leaves.push(leaf);
            }
        }
        sprite.leaves = leaves.length ? leaves : solid;
        sprite.leafCover = cover;
        sctx.putImageData(img, 0, 0);
        treeArt.cache.set(key, sprite);
        if (treeArt.cache.size > TREE_CACHE_MAX) treeArt.cache.delete(treeArt.cache.keys().next().value);
        return sprite;
    }

    /** {state, genes} of the tree at (x, y) of `grid` on `day`, or null (no foliage info). */
    function treeLook(grid, x, y, day) {
        if (!Game.Foliage || day === null || !grid) return null;
        const genes = Game.Foliage.treeAt(grid, x, y);
        if (!genes) return null;
        return {genes, state: Game.Foliage.state(day, genes)};
    }

    // Falling leaves start from a leaf pixel of the tree's sprite as drawn, in
    // its colour, and fall in proportion to how much leaf the sprite shows
    // (relative to the full sprite; a summer tree counts as full), times how
    // fast the tree is dropping them. A sprite with no leaves drops none.
    function leafSource(day) {
        if (day === null || !treeArt.ready || !Game.FoliageArt.summerLeaves) return null;
        const summerLeaves = Game.FoliageArt.summerLeaves;
        const SUMMER = {rate: 1, leaves: summerLeaves};
        return (grid, x, y) => {
            const look = treeLook(grid, x, y, day);
            if (!look) return null;
            if (look.state.summer) return SUMMER;
            const sprite = fallTreeSprite(look.state, look.genes);
            return {rate: look.state.leafRate * sprite.leafCover / treeArt.fullCover, leaves: sprite.leaves};
        };
    }

    function foliageDay() {
        return Game.Foliage && Game.state.area === 'overworld' ? Game.Foliage.today() : null;
    }

    // Grass and water colours follow the season (dormant grass, colder water).
    const seasonTint = {fade: 0, colors: new Map()};
    function updateSeasonTint(day) {
        const fade = day === null ? 0 : Game.Foliage.grassFade(day);
        if (Math.abs(fade - seasonTint.fade) > 0.002) {
            seasonTint.fade = fade;
            seasonTint.colors.clear();
        }
    }
    function tintedFill(tile) {
        const fade = seasonTint.fade;
        const water = tile.special === 'water' || tile.special === 'ocean';
        // Grass, and the ground under trees (a tree tile's own colour is dark grass).
        const grass = (tile.walkable && (!tile.special || tile.special === 'grass')) || tile.special === 'tree';
        if (fade <= 0 || !(water || grass) || Game.state.area !== 'overworld') return `rgb(${tile.color.join(',')})`;
        const key = (water ? 'w' : 'g') + tile.color.join(',');
        let fill = seasonTint.colors.get(key);
        if (!fill) {
            const c = water ? Game.Foliage.waterColor(tile.color, fade) : Game.Foliage.grassColor(tile.color, fade);
            fill = `rgb(${c.join(',')})`;
            seasonTint.colors.set(key, fill);
        }
        return fill;
    }

    function renderCaster(tile, x, y, screenX, screenY, seconds, grid = null, day = null) {
        let image = tileImages[tile.special];
        if (tile.special === 'tree' && treeArt.ready) {
            const look = treeLook(grid, x, y, day);
            if (look && !look.state.summer) image = fallTreeSprite(look.state, look.genes);
        }
        const loaded = image && image.complete !== false && (image.naturalWidth || image.width) > 0;
        if (tile.special === 'tree' && Game.Wind) {
            const lean = Game.Wind.lean(x, y, seconds);
            if (loaded) {
                renderSwayingImage(image, screenX, screenY, lean);
            } else {
                renderGlyph(tile.glyph, screenX + lean * Game.Wind.MAX_SHIFT * 0.5, screenY, getTileGlyphColor(tile));
            }
            return;
        }
        if (loaded) {
            ctx.drawImage(image, screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        } else if (tile.glyph && tile.glyph !== '.') {
            renderGlyph(tile.glyph, screenX, screenY, getTileGlyphColor(tile));
        }
    }

    function renderEntityImage(desc, x, y) {
        const image = desc.sprite ? tileImages[desc.sprite] : null;
        if (!image || !image.complete || image.naturalWidth === 0) return false;

        ctx.drawImage(image, x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        return true;
    }

    function getMapTileColor(tile) {
        if (!tile) return '#050608';

        switch (tile.special) {
            case 'dungeonEntrance': return '#f6d365';
            case 'tree': return '#0f4f26';
            case 'rock': return '#77736b';
            case 'bridge': return '#9a632f';
            case 'sand': return '#c2aa65';
            case 'water': return tile.walkable ? '#48a7d8' : '#135ea8';
            case 'ocean': return tile.walkable ? '#45a4c8' : '#082f70';
            default: break;
        }

        if (tile.glyph === '<' || tile.glyph === '>') return '#f6d365';
        if (!tile.walkable) return '#33343a';
        return tintedFill(tile);
    }

    // Forest chunks can be smaller than the play area; center them in it.
    function gridOrigin(grid) {
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);
        return {
            x: Math.max(0, Math.floor((Game.config.DUNGEON_PIXEL_WIDTH - cols * Game.config.TILE_SIZE) / 2)),
            y: Math.max(0, Math.floor((Game.config.DUNGEON_PIXEL_HEIGHT - rows * Game.config.TILE_SIZE) / 2))
        };
    }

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
        return Game.state.area === 'overworld' && Game.Clock && directLight(Game.Clock.minutes()).strength > 0.01;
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
    const TREE_SWAY_ROW = 22;          // rows above this sway with the wind (SWAY_BASE)
    const LEAF_DENSITY = 0.12;         // optical depth per pixel of path through leaves (20 px of crown: 91% shade)
    const LEAF_DAPPLE = 0.5;           // leaves clump: density varies +-50% from point to point
    const SHADOW_SOFT_BASE = 0.35;     // px of extra softness everywhere (pixel-art edges)
    // The sun's disc blurs a shadow's edge by ~0.93% of the distance from the
    // caster to the ground, so the far tips of a long shadow are the softest.
    // Real twigs are far thinner than a pixel branch, so the physical blur is
    // scaled up to soften tips the way it does in life (1 = physical).
    const PENUMBRA_SCALE = 2.5;
    const TREE_SHADOW_CACHE_MAX = 60;
    const treeShapes = {};
    const treeShadows = new Map();

    function prepareTreeShapes() {
        const art = Game.FoliageArt;
        if (art.summerShape) {
            treeShapes.summer = {alpha: decodeBase64(art.summerShape.alpha), leaf: decodeBase64(art.summerShape.leaf)};
        }
        for (let stage = 0; stage < treeArt.index.length; stage++) {
            const alpha = new Uint8Array(1024), leaf = new Uint8Array(1024);
            for (let i = 0; i < 1024; i++) {
                if (treeArt.index[stage][i] >= 0) { alpha[i] = treeArt.alpha[stage][i]; leaf[i] = 1; }
                else alpha[i] = treeArt.branch[stage][i * 4 + 3];
            }
            treeShapes['fall' + stage] = {alpha, leaf};
        }
    }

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
        const shape = treeShapes[name];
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
            for (let x = 0; x < cols; x++, i++) if (row[x].special !== kinds[i]) return false;
        }
        return true;
    }

    /** The casters of `grid` as drawn at rest: [{canvas, x, y, w, h, tx, ty (tile, if it sways), sway}]. */
    function buildRestShadows(grid, originX, originY, light, W, H, T, rows, cols) {
        const sprites = {};
        for (const kind in SHADOW_CASTERS) sprites[kind] = shadowSprite(kind, light);
        const day = foliageDay();
        const kinds = new Array(rows * cols);
        const casters = [];
        const add = (canvas, x, y, w, h, sways, tx, ty) =>
            casters.push({canvas, x, y, w, h, tx: sways ? tx : -1, ty, sway: 0});
        for (let y = 0, i = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++, i++) {
                const kind = grid[y][x].special;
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
                    const look = treeLook(grid, x, y, day);
                    const name = !look || look.state.summer ? 'summer' : 'fall' + look.state.stage;
                    const shadow = treeShapes[name] ? treeShadow(name, light) : null;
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
    function renderShadows(grid, originX, originY) {
        const light = directLight(Game.Clock.minutes()); // the sun, or the moon at night
        if (!light.up || light.strength <= 0.01) return;

        const T = Game.config.TILE_SIZE;
        const W = Game.config.DUNGEON_PIXEL_WIDTH;
        const H = Game.config.DUNGEON_PIXEL_HEIGHT;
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
        const seconds = windSeconds();
        const shift = Game.Wind ? Game.Wind.MAX_SHIFT * 0.8 : 0;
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
        if (!Game.Perf.skip.clouds && updateCloudField()) {
            g.globalCompositeOperation = 'source-over';
            g.imageSmoothingEnabled = true;
            g.drawImage(cloudMaskCanvas, 0, 0, cloudMaskCanvas.width * CLOUD_CELL, cloudMaskCanvas.height * CLOUD_CELL);
        }
        g.restore();

        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.drawImage(shadowCanvas, 0, 0);
        ctx.restore();
    }

    // Cloud shadows are computed on a coarse grid (one sample per CLOUD_CELL
    // pixels) and stretched over the play area with smoothing, which keeps
    // them soft and cheap. Multiply, so they only ever darken.
    const CLOUD_CELL = 10;
    const CLOUD_UPDATES_PER_SECOND = 15; // the field drifts slowly; no need to rebuild it every frame
    let cloudCanvas = null;      // multiply layer: how much light reaches the ground
    let cloudCtx = null;
    let cloudImage = null;
    let cloudMaskCanvas = null;  // white, alpha = cloud density: fades cast shadows
    let cloudMaskCtx = null;
    let cloudMaskImage = null;
    let cloudKey = null;
    let cloudVisible = false;
    // Rain cells: the thickest parts of the cloud, darker, where light rain
    // falls; the weather says how much of the sky they take up. One value
    // per cloud cell, for Game.Rain to aim at.
    let rainCells = null;
    let rainCellsOn = false;

    // The clouds ride the wind on game time: their offset (in tiles) builds
    // up from the weather's wind for every game minute that passes, so they
    // turn and slow with it, stand still when the clock does (night between
    // turns, menus, deep forest), and race by while you sleep. The shown
    // offset eases after the true one, so a turn's minutes glide rather
    // than jump.
    const CLOUD_SPEED = 0.2;          // tiles per game minute in an average (10 mph) wind
    const CLOUD_EASE_SECONDS = 0.2;   // how quickly the shown clouds catch up
    const CLOUD_SNAP_TILES = 25;      // further behind than this (a long sleep, a time jump): snap
    const CLOUD_CARRY_SLACK = 2;      // minutes: a dropped clock fraction (at sunset) is not time running back
    const cloudTarget = {x: 0, y: 0, minutes: null};
    const cloudDrift = {x: 0, y: 0, last: null};

    /** Once a frame: move the clouds with the wind and set the trees' wind. */
    function updateWind(seconds) {
        const sky = Game.Weather.sky();
        const minutes = Game.Clock.preciseMinutes();
        let dm = cloudTarget.minutes === null ? 0 : minutes - cloudTarget.minutes;
        if (dm < 0 && dm > -CLOUD_CARRY_SLACK) dm = 0;
        else cloudTarget.minutes = minutes;
        cloudTarget.x += sky.windX * CLOUD_SPEED * dm;
        cloudTarget.y += sky.windY * CLOUD_SPEED * dm;

        const dt = cloudDrift.last === null ? 0 : clamp(seconds - cloudDrift.last, 0, 0.25);
        cloudDrift.last = seconds;
        const gx = cloudTarget.x - cloudDrift.x, gy = cloudTarget.y - cloudDrift.y;
        const k = Math.hypot(gx, gy) > CLOUD_SNAP_TILES ? 1 : 1 - Math.exp(-dt / CLOUD_EASE_SECONDS);
        cloudDrift.x += gx * k;
        cloudDrift.y += gy * k;
        // Trees, leaves and gust fronts follow the same wind.
        Game.Wind.drive(seconds, sky.windX, sky.windY, Math.hypot(sky.windX, sky.windY), sky.gusts);
    }

    // The cloud map is one continuous field over the whole world, seen
    // through a camera (in tiles). Every screen slide moves the camera one
    // screen the same way the terrain moves, and during the slide the field is
    // sampled through the moving view, so clouds glide with the ground and
    // stay where they were when you slide back.
    let cloudCamera = null;
    let cloudCameraSeed = null;
    let cloudLastTransition = null;

    function slideEase(transition) {
        const progress = Math.min(1, (Date.now() - transition.startTime) / transition.duration);
        return progress * progress * (3 - 2 * progress);
    }

    /** Top-left of the visible play area in world tiles, for the cloud map. */
    function cloudView() {
        const w = Game.config.DUNGEON_WIDTH, h = Game.config.DUNGEON_HEIGHT;
        if (!cloudCamera || cloudCameraSeed !== Game.world.overworldSeed) {
            const section = Game.world.overworldSection || {x: 0, y: 0};
            cloudCamera = {x: section.x * w, y: section.y * h};
            cloudCameraSeed = Game.world.overworldSeed;
            cloudLastTransition = Game.world.overworldTransition;
        }
        const transition = Game.world.overworldTransition;
        if (transition && transition !== cloudLastTransition) {
            cloudCamera.x += transition.direction.x * w;
            cloudCamera.y += transition.direction.y * h;
        }
        cloudLastTransition = transition;
        if (!transition) return {x: cloudCamera.x, y: cloudCamera.y};
        // Mid-slide the new screen sits (1 - eased) of a screen away.
        const remaining = 1 - slideEase(transition);
        return {
            x: cloudCamera.x - transition.direction.x * remaining * w,
            y: cloudCamera.y - transition.direction.y * remaining * h
        };
    }

    /** Rebuild the cloud layers if they are stale. Returns whether any cloud is on screen. */
    function updateCloudField() {
        if (Game.state.area !== 'overworld' || !Game.Clouds || !Game.Clock) return false;
        // The weather decides the clouds. They only show when there's sun or
        // moonlight for them to block, or rain cells to darken the sky.
        const sky = Game.Weather.sky();
        const sun = directLight(Game.Clock.minutes());
        const lit = sun.up && sun.strength > 0.01 && sky.cover > 0;
        rainCellsOn = sky.rainCells > 0;
        if (!lit && !rainCellsOn) return false;

        const T = Game.config.TILE_SIZE;
        const cols = Math.ceil(Game.config.DUNGEON_PIXEL_WIDTH / CLOUD_CELL) + 1;
        const rows = Math.ceil(Game.config.DUNGEON_PIXEL_HEIGHT / CLOUD_CELL) + 1;
        if (!cloudCanvas) {
            cloudCanvas = document.createElement('canvas');
            cloudCtx = cloudCanvas.getContext('2d');
            cloudMaskCanvas = document.createElement('canvas');
            cloudMaskCtx = cloudMaskCanvas.getContext('2d');
        }
        if (cloudCanvas.width !== cols || cloudCanvas.height !== rows || !cloudImage) {
            cloudCanvas.width = cloudMaskCanvas.width = cols;
            cloudCanvas.height = cloudMaskCanvas.height = rows;
            cloudImage = cloudCtx.createImageData(cols, rows);
            cloudMaskImage = cloudMaskCtx.createImageData(cols, rows);
            rainCells = new Float32Array(cols * rows);
            cloudKey = null;
        }

        const view = cloudView();
        const originX = view.x;
        const originY = view.y;
        const seconds = Math.floor(windSeconds() * CLOUD_UPDATES_PER_SECOND) / CLOUD_UPDATES_PER_SECOND;
        const driftX = cloudDrift.x, driftY = cloudDrift.y;
        const darken = lit ? sky.shade * sun.strength : 0;
        const cellDarken = sky.cellShade;
        const cellCover = Game.Clouds.threshold(sky.rainCells);
        const cover = Game.Clouds.threshold(sky.cover);
        const key = seconds + '|' + driftX.toFixed(3) + ',' + driftY.toFixed(3) + '|' + originX.toFixed(3) + ',' + originY.toFixed(3) + '|' + darken.toFixed(3) + '|' +
            cellDarken.toFixed(3) + '|' + cover.toFixed(3) + '|' + Game.world.overworldSeed;
        if (key === cloudKey) return cloudVisible;

        cloudKey = key;
        const data = cloudImage.data;
        const mask = cloudMaskImage.data;
        let any = false;
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const n = Game.Clouds.field(originX + x * CLOUD_CELL / T - driftX, originY + y * CLOUD_CELL / T - driftY, 0);
                const d = Game.Clouds.shape(n, cover);
                const cell = rainCellsOn ? Game.Clouds.shape(n, cellCover) : 0;
                rainCells[y * cols + x] = cell;
                if ((d > 0 && darken > 0) || cell > 0) any = true;
                const v = Math.round(255 * (1 - darken * d) * (1 - cellDarken * cell));
                const i = (y * cols + x) * 4;
                data[i] = v;
                data[i + 1] = v;
                data[i + 2] = Math.min(255, v + Math.round(6 * d * sun.strength)); // a hint of sky blue
                data[i + 3] = 255;
                mask[i] = mask[i + 1] = mask[i + 2] = 255;
                mask[i + 3] = Math.round(255 * d);
            }
        }
        cloudVisible = any;
        if (any) {
            cloudCtx.putImageData(cloudImage, 0, 0);
            cloudMaskCtx.putImageData(cloudMaskImage, 0, 0);
        }
        return cloudVisible;
    }

    function renderCloudShadows() {
        if (!Game.Perf.skip.clouds && updateCloudField()) {
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(cloudCanvas, 0, 0, cloudCanvas.width * CLOUD_CELL, cloudCanvas.height * CLOUD_CELL);
            ctx.restore();
        }
        // Under an overcast the colour drains out of the day.
        const grey = Game.state.area === 'overworld' && Game.Weather ? Game.Weather.grey() : 0;
        if (grey > 0.01 && !Game.Perf.skip.grey) {
            ctx.save();
            ctx.globalCompositeOperation = 'saturation';
            ctx.globalAlpha = grey;
            ctx.fillStyle = 'rgb(128,128,128)';
            ctx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
            ctx.restore();
        }
    }

    // Fog: a pale veil over everything, lit (and darkened at night) by the
    // light that follows; it thickens in slow drifting banks.
    function renderFog() {
        if (Game.state.area !== 'overworld' || !Game.Weather) return;
        const fog = Game.Weather.sky().fog;
        if (fog <= 0.01) return;
        const W = Game.config.DUNGEON_PIXEL_WIDTH, H = Game.config.DUNGEON_PIXEL_HEIGHT;
        const t = windSeconds();
        ctx.save();
        ctx.fillStyle = `rgba(214, 218, 222, ${0.55 * fog})`;
        ctx.fillRect(0, 0, W, H);
        // A few soft banks drifting with the wind.
        for (let i = 0; i < 4; i++) {
            const x = ((i * 0.31 + t * 0.006 * (1 + i * 0.3)) % 1.4 - 0.2) * W;
            const y = (0.15 + 0.23 * i) * H;
            const r = (0.35 + 0.1 * i) * W;
            const g = ctx.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, `rgba(224, 228, 232, ${0.25 * fog})`);
            g.addColorStop(1, 'rgba(224, 228, 232, 0)');
            ctx.fillStyle = g;
            ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
        }
        ctx.restore();
    }

    /** How thick the rain cloud is over a play-area pixel (0-1). */
    function rainCellAt(px, py) {
        if (!rainCellsOn || !rainCells || !cloudCanvas) return 0;
        const cols = cloudCanvas.width;
        const x = clamp(Math.floor(px / CLOUD_CELL), 0, cols - 1);
        const y = clamp(Math.floor(py / CLOUD_CELL), 0, cloudCanvas.height - 1);
        return rainCells[y * cols + x];
    }

    // Lightning: the sky flashes (screen blend, so it lifts even the night),
    // and a close strike draws its bolt with a glow.
    function renderLightning(seconds) {
        if (!Game.Lightning || Game.state.area !== 'overworld') return;
        const W = Game.config.DUNGEON_PIXEL_WIDTH, H = Game.config.DUNGEON_PIXEL_HEIGHT;
        const storm = Game.Weather.sky().storm;
        const strike = Game.Lightning.update(seconds, storm, W, H);
        if (strike && strike.close && Game.VisualEffects && Game.VisualEffects.DungeonShake) {
            Game.VisualEffects.DungeonShake.apply(3, 300);
        }
        const flash = Game.Lightning.flash(seconds);
        if (flash <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = `rgba(205, 215, 255, ${0.8 * flash})`;
        ctx.fillRect(0, 0, W, H);
        const bolt = Game.Lightning.strike && Game.Lightning.strike.bolt;
        const b = Game.Lightning.boltBrightness(seconds);
        if (bolt && b > 0.02) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineJoin = 'round';
            const path = () => {
                ctx.beginPath();
                for (const line of [bolt.main].concat(bolt.branches)) {
                    ctx.moveTo(line[0].x, line[0].y);
                    for (let i = 1; i < line.length; i++) ctx.lineTo(line[i].x, line[i].y);
                }
            };
            for (const [width, color] of [[9, `rgba(120, 140, 255, ${0.18 * b})`], [4, `rgba(170, 190, 255, ${0.45 * b})`], [1.6, `rgba(255, 255, 255, ${b})`]]) {
                path();
                ctx.lineWidth = width;
                ctx.strokeStyle = color;
                ctx.stroke();
            }
            // Where it hits: a burst of light on the ground.
            const glow = ctx.createRadialGradient(bolt.x, bolt.y, 0, bolt.x, bolt.y, 40);
            glow.addColorStop(0, `rgba(230, 235, 255, ${0.7 * b})`);
            glow.addColorStop(1, 'rgba(230, 235, 255, 0)');
            ctx.fillStyle = glow;
            ctx.fillRect(bolt.x - 40, bolt.y - 40, 80, 80);
        }
        ctx.restore();
    }

    function renderTimeOfDayTint() {
        if (Game.state.area !== 'overworld' || !Game.Clock) return;
        const light = Game.Weather ? Game.Weather.ambient(Game.Clock.minutes()) : Game.Clock.ambient(Game.Clock.minutes());
        if (light[0] >= 255 && light[1] >= 255 && light[2] >= 255) return;
        // Multiply = coloured light falling on the scene; it can only darken.
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = `rgb(${light.join(',')})`;
        ctx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
        ctx.restore();
    }

    function parseSectionKey(key) {
        const parts = key.split(',').map(Number);
        if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
        return {x: parts[0], y: parts[1]};
    }

    function getActiveEffects(status) {
        if (!status) return [];

        const effects = [];
        if (status.strengthBoost > 0) effects.push(`Strength +${status.strengthBonusAmount || status.strengthBoost} (${status.strengthBoost}t)`);
        if (status.speedBoost > 0) effects.push(`Speed (${status.speedBoost}t)`);
        if (status.lightBoost > 0) effects.push(`Vision (${status.lightBoost}t)`);
        if (status.accuracyBoost > 0) effects.push(`Accuracy +${status.accuracyBonusAmount || '?'} (${status.accuracyBoost}t)`);
        if (status.evasionBoost > 0) effects.push(`Evasion +${status.evasionBonusAmount || status.agilityBonusAmount || '?'} (${status.evasionBoost}t)`);
        if (status.clarityBoost > 0) effects.push(`Clarity (${status.clarityBoost}t)`);
        if (status.damageReductionBoost > 0) effects.push(`Guard (${status.damageReductionBoost}t)`);
        if (status.regenBoost > 0) effects.push(`Regen (${status.regenBoost}t)`);
        if (status.tempMaxHpBoost > 0) effects.push(`Max HP (${status.tempMaxHpBoost}t)`);
        if (status.glassFuryBoost > 0) effects.push(`Fury (${status.glassFuryBoost}t)`);
        if (status.wardingBoost > 0) effects.push(`Warding (${status.wardingBoost}t)`);
        if (status.poisoned > 0) effects.push(`Poison (${status.poisoned}t)`);
        if (status.bleeding > 0) effects.push(`Bleed (${status.bleeding}t)`);
        if (status.silenced > 0) effects.push(`Silence (${status.silenced}t)`);
        return effects;
    }
    
    // Public API
    return {
        // Initialization
        init(canvasId) {
            canvas = document.getElementById(canvasId);
            ctx = canvas.getContext('2d');
            
            if (!canvas || !ctx) {
                throw new Error('Canvas not supported or not found');
            }
            
            // Create offscreen lighting canvas
            lightCanvas = document.createElement('canvas');
            lightCanvas.width = Game.config.DUNGEON_PIXEL_WIDTH;
            lightCanvas.height = Game.config.DUNGEON_PIXEL_HEIGHT;
            lightCtx = lightCanvas.getContext('2d');

            loadTileImage('tree', 'assets/sprites/terrain/tree.png');
            if (Game.Foliage && Game.FoliageArt) prepareTreeArt();
            loadTileImage('rock', 'assets/sprites/terrain/rock.png');
            loadTileImage('sand', 'assets/sprites/terrain/sand.png');
            loadTileImage('dungeonEntrance', 'assets/sprites/terrain/dungeonEntrance.png');
            loadTileImage('downStairs', 'assets/sprites/terrain/dungeonEntrance.png');
            loadTileImage('dungeonExit', 'assets/sprites/terrain/dungeonExit.png');
            loadTileImage('slime', 'assets/sprites/monsters/slime.png');
            loadTileImage('orcWarrior', 'assets/sprites/monsters/orcWarrior.png');
            loadTileImage('goblin', 'assets/sprites/monsters/goblin.png');
            loadTileImage('giantRat', 'assets/sprites/monsters/giantRat.png');
            loadTileImage('berserker', 'assets/sprites/monsters/berserker.png');
            loadTileImage('skeletonWarrior', 'assets/sprites/monsters/skeletonWarrior.png');
            loadTileImage('giantSpider', 'assets/sprites/monsters/giantSpider.png');
            loadTileImage('caveTroll', 'assets/sprites/monsters/caveTroll.png');
            loadTileImage('bedroll', 'assets/sprites/items/bedroll.png');
            loadTileImage('fishing_pole', 'assets/sprites/items/fishing_pole.png');
            
            return true;
        },
        
        // Main render function
        render(gameState, world, playerEid) {
            ctx.fillStyle = 'black';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            switch (gameState.current) {
                case 'start':
                    this.renderStartScreen();
                    break;
                case 'playing':
                case 'paused':
                case 'gameOver':
                    if (playerEid) {
                        this.renderGameView(gameState, world, playerEid);
                    }
                    break;
            }
        },
        
        // Render game view
        renderGameView(gameState, world, playerEid) {
            const shakeOffset = Game.VisualEffects ? Game.VisualEffects.DungeonShake.getOffset() : {x: 0, y: 0};

            const P = Game.Perf;
            const off = P.skip;
            let t = P.begin();
            ctx.save();
            ctx.translate(shakeOffset.x, shakeOffset.y);
            if (Game.Weather) {
                Game.Weather.tick(windSeconds());
                updateWind(windSeconds());
            }
            t = P.lap('render.weather', t);
            if (world.overworldTransition) {
                this.renderOverworldTransition(world, playerEid);
                t = P.lap('render.slide', t);
            } else {
                this.renderDungeon(world, playerEid);   // times its own parts
                t = P.begin();
                this.renderEntities(playerEid, gridOrigin(world.dungeonGrid));
                this.renderExplosions(Game.effects.explosions);
                t = P.lap('render.entities', t);
                if (!off.lighting) this.renderLighting(playerEid);
                t = P.lap('render.lighting', t);
            }
            renderCloudShadows();
            t = P.lap('render.clouds', t);
            if (!off.fog) renderFog();
            t = P.lap('render.fog', t);
            // Rain falls through the light, so night and overcast dim it too.
            if (!off.rain) this.renderRain(world);
            t = P.lap('render.rain', t);
            if (!off.tint) renderTimeOfDayTint();
            if (Game.Weather) renderLightning(windSeconds());
            t = P.lap('render.tint', t);
            // Fireflies glow, so they go on top of the night lighting.
            if (!world.overworldTransition && !off.fireflies) this.renderFireflies(world);
            t = P.lap('render.fireflies', t);
            ctx.restore();
            
            if (!off.hud) {
                if (gameState.uiMode === 'game' && !gameState.sleep) this.renderCampHint(playerEid);

                // UI rendering (delegated to HUD module)
                Game.HUD.render(ctx, gameState, playerEid);
                Game.HUD.renderMessages(ctx, world.messages);
            }
            t = P.lap('render.hud', t);

            if (Game.VisualEffects) {
                Game.VisualEffects.render(ctx);
            }
            P.end('render.vfx', t);
            
            // Overlays
            if (gameState.uiMode === 'inventory') {
                this.renderInventoryOverlay(gameState, playerEid);
            } else if (gameState.uiMode === 'map') {
                this.renderOverworldMapOverlay(gameState, world);
            } else if (gameState.uiMode === 'cast' && gameState.cast) {
                this.renderCastOverlay(gameState.cast, playerEid);
            } else if (gameState.uiMode === 'log') {
                this.renderFishLogOverlay(gameState);
            } else if (gameState.uiMode === 'catch' && gameState.catch && Game.Fishing) {
                this.renderCatchOverlay(Game.Fishing.catchCard(gameState.catch));
            } else if (gameState.uiMode === 'stringer' && gameState.stringer && Game.Fishing) {
                this.renderStringerOverlay(Game.Fishing.stringerCard());
            } else if (gameState.uiMode === 'fishing' && gameState.fishing && gameState.cast && Game.Fishing) {
                this.renderFishingOverlay(gameState.fishing, gameState.cast, playerEid);
            } else if (gameState.uiMode === 'tackle' && Game.Tackle) {
                this.renderTackleOverlay(Game.Tackle.card());
            } else if (gameState.uiMode === 'gather' && gameState.gather) {
                this.renderGatherOverlay(gameState.gather);
            } else if (gameState.uiMode === 'cleaning' && Game.Fishing) {
                this.renderCleaningOverlay(Game.Fishing.cleaningNow(), Game.Fishing.stringerFish().length, gameState.cleaning);
            }
            if (gameState.uiMode === 'notice' && gameState.notice) this.renderNoticeOverlay(gameState.notice);
            if (gameState.sleep) this.renderSleepOverlay(gameState.sleep);
            if (gameState.current === 'paused') {
                this.renderMenuOverlay(gameState, playerEid);
            } else if (gameState.current === 'gameOver') {
                this.renderGameOverOverlay(gameState);
            }
        },
        
        // Start screen
        renderStartScreen() {
            ctx.font = '48px monospace';
            ctx.fillStyle = 'white';
            ctx.textAlign = 'center';
            ctx.fillText('DUNGEON DURGON', canvas.width / 2, canvas.height / 2 - 50);
            
            ctx.font = '24px monospace';
            ctx.fillStyle = 'lime';
            ctx.fillText('Press SPACE to start', canvas.width / 2, canvas.height / 2 + 20);
            
            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            ctx.fillText('WASD: Move | I: Inventory | R: Restart', canvas.width / 2, canvas.height / 2 + 60);
            
            ctx.textAlign = 'left';
        },
        
        // Dungeon rendering
        renderDungeon(world, playerEid) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return;

            this.renderGrid(world.dungeonGrid, vision, 0, 0);
        },

        renderGrid(grid, vision, offsetX, offsetY) {
            const origin = gridOrigin(grid);
            const rows = gridHeight(grid);
            const cols = gridWidth(grid);
            if (origin.x > 0 || origin.y > 0) {
                ctx.fillStyle = 'rgb(12,12,18)';
                ctx.fillRect(offsetX, offsetY, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
            }
            const left = offsetX + origin.x;
            const top = offsetY + origin.y;
            const outdoors = Game.state.area === 'overworld';
            const day = foliageDay();
            updateSeasonTint(day);
            const P = Game.Perf;
            const timed = grid === Game.world.dungeonGrid && !Game.world.overworldTransition;
            let t = P.begin();

            // Outdoors: ground first, then shadows, then trees/rocks on top
            // (trees swaying in the wind). Indoors tiles draw in one pass.
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    this.renderTile(grid[y][x], x, y, vision, left, top, outdoors);
                }
            }

            if (!outdoors) {
                if (timed) P.lap('render.ground', t);
                return;
            }
            // Reeds, lily pads, weeds and rocks in the water (shore chunks).
            if (Game.WaterFeatures) {
                const featureSeconds = windSeconds();
                for (let y = 0; y < rows; y++) {
                    for (let x = 0; x < cols; x++) {
                        const tile = grid[y][x];
                        if (!tile.features) continue;
                        Game.WaterFeatures.draw(ctx, tile, x, y,
                            left + x * Game.config.TILE_SIZE, top + y * Game.config.TILE_SIZE, featureSeconds);
                    }
                }
            }
            if (timed) t = P.lap('render.ground', t);
            if (shadowsActive() && !P.skip.shadows) renderShadows(grid, left, top);
            if (timed) t = P.lap('render.shadows', t);
            // Falling leaves go between the ground and the trees, so canopies
            // cover them. Only for the live grid (not the slide transition).
            if (timed && !P.skip.leaves) {
                this.renderLeaves(Game.world);
            }
            if (timed) t = P.lap('render.leaves', t);
            const seconds = windSeconds();
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    const tile = grid[y][x];
                    if (!SHADOW_CASTERS[tile.special]) continue;
                    renderCaster(tile, x, y,
                        left + x * Game.config.TILE_SIZE,
                        top + y * Game.config.TILE_SIZE,
                        seconds, grid, day);
                }
            }
            if (timed) P.end('render.trees', t);
        },

        renderLeaves(world) {
            if (!Game.Leaves) return;
            if (Game.state.area !== 'overworld') {
                if (Game.Leaves.list.length) Game.Leaves.reset();
                return;
            }
            const seconds = windSeconds();
            const sky = Game.Weather ? Game.Weather.sky() : {rain: 0, snow: 0};
            Game.Leaves.source = leafSource(foliageDay());
            Game.Leaves.update(world.dungeonGrid, seconds, sky.rain * (1 - sky.snow));
            const origin = gridOrigin(world.dungeonGrid);

            ctx.save();
            for (const leaf of Game.Leaves.list) {
                const alpha = Game.Leaves.opacity(leaf);
                if (alpha <= 0) continue;
                // Tumbling: the leaf flips between edge-on and face-on.
                const tumble = Math.abs(Math.sin(seconds * 7 + leaf.phase));
                const w = tumble > 0.66 ? 5 : tumble > 0.33 ? 4 : 2;
                const h = 4;
                const px = Math.round(origin.x + leaf.x);
                const py = Math.round(origin.y + leaf.y);
                // Shadow on the ground below the leaf: separates it from the
                // grass and makes it read as airborne.
                ctx.globalAlpha = alpha * 0.45;
                ctx.fillStyle = 'rgb(0, 24, 8)';
                ctx.fillRect(px + 3, py + 6, w, 2);
                ctx.globalAlpha = alpha;
                ctx.fillStyle = `rgb(${leaf.color.join(',')})`;
                ctx.fillRect(px, py, w, h);
                // Highlight and darker edge give the fleck some shape.
                ctx.fillStyle = `rgb(${leaf.color.map(c => Math.min(255, Math.floor(c * 1.15 + 20))).join(',')})`;
                ctx.fillRect(px, py, Math.max(1, w - 2), 1);
                ctx.fillStyle = `rgb(${leaf.color.map(c => Math.floor(c * 0.6)).join(',')})`;
                ctx.fillRect(px + w - 1, py + h - 1, 1, 1);
            }
            ctx.restore();
        },

        renderRain(world) {
            if (!Game.Rain || !Game.Weather) return;
            if (Game.state.area !== 'overworld') {
                if (Game.Rain.lastSeconds !== null) Game.Rain.reset();
                return;
            }
            const seconds = windSeconds();
            const T = Game.config.TILE_SIZE;
            const W = Game.config.DUNGEON_PIXEL_WIDTH;
            const H = Game.config.DUNGEON_PIXEL_HEIGHT;
            const grid = world.dungeonGrid;
            const origin = gridOrigin(grid);
            const sliding = !!world.overworldTransition;
            const sky = Game.Weather.sky();
            Game.Rain.update(seconds, sky.rain, W, H,
                (px, py) => Game.Wind.gust(px / T, py / T, seconds),
                (px, py) => {
                    if (sliding) return false;
                    const row = grid[Math.floor((py - origin.y) / T)];
                    const tile = row && row[Math.floor((px - origin.x) / T)];
                    return !!tile && (tile.special === 'water' || tile.special === 'ocean');
                },
                rainCellAt,
                {snow: sky.snow, windX: sky.windX});
            if (!Game.Rain.drops.length && !Game.Rain.splashes.length) return;

            ctx.save();
            ctx.lineCap = 'butt';
            // Streaks, batched into three depth bands (far drops are fainter).
            const bands = [[], [], []];
            const flakes = [];
            for (const d of Game.Rain.drops) {
                if (d.age < 0) continue;
                if (d.flake) { flakes.push(d); continue; }
                bands[Math.min(2, Math.floor((d.depth - 0.4) / 0.2))].push(d);
            }
            for (let b = 0; b < 3; b++) {
                if (!bands[b].length) continue;
                ctx.strokeStyle = `rgba(196, 214, 236, ${0.22 + 0.16 * b})`;
                ctx.lineWidth = b === 2 ? 1.4 : 1;
                ctx.beginPath();
                for (const d of bands[b]) {
                    const p = Game.Rain.position(d);
                    ctx.moveTo(p.x + p.tailX, p.y + p.tailY);
                    ctx.lineTo(p.x, p.y);
                }
                ctx.stroke();
            }
            // Snowflakes: soft white specks, brighter and bigger up close.
            // Each fades with globalAlpha over one colour: a fresh rgba()
            // string per flake (hundreds a frame) costs a colour parse each.
            ctx.fillStyle = 'rgb(245, 248, 255)';
            for (const d of flakes) {
                const p = Game.Rain.position(d);
                ctx.globalAlpha = (0.45 + 0.5 * d.depth) * Game.Rain.flakeAlpha(d);
                ctx.fillRect(Math.round(p.x), Math.round(p.y), d.size, d.size);
            }
            // Landings: ripple rings on water, a tiny crown of spray on land.
            ctx.strokeStyle = 'rgb(210, 228, 248)';
            ctx.fillStyle = 'rgb(214, 228, 244)';
            ctx.lineWidth = 1;
            for (const s of Game.Rain.splashes) {
                const t = s.age / s.life;
                const fade = 1 - t;
                if (s.water) {
                    const r = 1 + 5 * t * (0.6 + 0.4 * s.depth);
                    ctx.globalAlpha = 0.5 * fade;
                    ctx.beginPath();
                    ctx.ellipse(s.x, s.y, r, r * 0.55, 0, 0, Math.PI * 2);
                    ctx.stroke();
                } else {
                    const spread = 1 + 3 * t;
                    const lift = Math.sin(Math.PI * t) * 2.5 * s.depth;
                    ctx.globalAlpha = 0.55 * fade * s.depth;
                    ctx.fillRect(Math.round(s.x - spread), Math.round(s.y - lift), 1, 1);
                    ctx.fillRect(Math.round(s.x + spread), Math.round(s.y - lift), 1, 1);
                    if (t < 0.35) ctx.fillRect(Math.round(s.x) - 1, Math.round(s.y), 2, 1);
                }
            }
            ctx.restore();
        },

        renderFireflies(world) {
            if (!Game.Fireflies || Game.state.area !== 'overworld') return;
            const seconds = windSeconds();
            const shelter = Game.Weather ? Game.Fireflies.shelter(Game.Weather.sky().rain, Game.Weather.conditions().temp) : 0;
            Game.Fireflies.update(world.dungeonGrid, seconds, Game.Clock.minutes(), shelter);
            if (Game.Fireflies.list.length === 0) return;
            const origin = gridOrigin(world.dungeonGrid);

            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (const f of Game.Fireflies.list) {
                const glow = Game.Fireflies.glow(f, seconds);
                if (glow <= 0.02) continue;
                const cx = Math.round(origin.x + f.x);
                const cy = Math.round(origin.y + f.y);

                // A faint glow a few pixels across...
                ctx.fillStyle = `rgba(170, 240, 80, ${0.35 * glow})`;
                ctx.fillRect(cx - 1, cy - 2, 3, 5);
                ctx.fillRect(cx - 2, cy - 1, 5, 3);
                // ...around a tiny bright core.
                ctx.fillStyle = `rgba(250, 255, 190, ${glow})`;
                ctx.fillRect(cx, cy, glow > 0.6 ? 2 : 1, glow > 0.6 ? 2 : 1);
            }
            ctx.restore();
        },

        renderOverworldTransition(world, playerEid) {
            const transition = world.overworldTransition;
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!transition || !vision) return;

            const progress = Math.min(1, (Date.now() - transition.startTime) / transition.duration);
            const eased = slideEase(transition);
            const width = Game.config.DUNGEON_PIXEL_WIDTH;
            const height = Game.config.DUNGEON_PIXEL_HEIGHT;
            const dx = transition.direction.x;
            const dy = transition.direction.y;
            // Whole pixels: at a fractional offset every tile edge is
            // anti-aliased and the background shows through as grid lines.
            // The new screen is placed from the old one so they stay butted.
            const oldOffsetX = Math.round(-dx * eased * width);
            const oldOffsetY = Math.round(-dy * eased * height);
            const newOffsetX = oldOffsetX + dx * width;
            const newOffsetY = oldOffsetY + dy * height;

            this.renderGrid(transition.fromGrid, vision, oldOffsetX, oldOffsetY);
            this.renderGrid(transition.toGrid, vision, newOffsetX, newOffsetY);
            const toOrigin = gridOrigin(transition.toGrid);
            this.renderEntities(playerEid, {x: newOffsetX + toOrigin.x, y: newOffsetY + toOrigin.y});

            if (progress >= 1) {
                world.overworldTransition = null;
            }
        },
        
        renderTile(tile, x, y, vision, offsetX = 0, offsetY = 0, deferCasterImage = false) {
            const screenX = x * Game.config.TILE_SIZE + offsetX;
            const screenY = y * Game.config.TILE_SIZE + offsetY;
            const isOverworld = Game.state.area === 'overworld';
            const isVisible = isOverworld || vision.visible.has(`${x},${y}`);
            const isSeen = isOverworld || vision.seen.has(`${x},${y}`);

            if (isVisible) {
                // Fully visible
                ctx.fillStyle = tintedFill(tile);
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);

                if (deferCasterImage && SHADOW_CASTERS[tile.special]) {
                    return;
                }

                if (renderTileImage(tile, screenX, screenY)) {
                    return;
                }

                // Water features (Game.WaterFeatures) draw over the plain tile instead of its wave mark.
                if (tile.glyph && tile.glyph !== '.' && !tile.features) {
                    renderGlyph(tile.glyph, screenX, screenY, getTileGlyphColor(tile));
                }
            } else if (isSeen) {
                // Memory (dimmed)
                const dimColor = tile.color.map(c => Math.floor(c / 4));
                ctx.fillStyle = `rgb(${dimColor.join(',')})`;
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            } else {
                // Unseen
                ctx.fillStyle = 'rgb(20,20,30)';
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            }
        },
        
        // Entity rendering
        renderEntities(playerEid, offset = {x: 0, y: 0}) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return;
            
            const entities = Game.ECS.getEntitiesWith(['position', 'descriptor']);
            
            for (const eid of entities) {
                const pos = Game.ECS.getComponent(eid, 'position');
                const desc = Game.ECS.getComponent(eid, 'descriptor');
                const hp = Game.ECS.getComponent(eid, 'health');
                const isOverworld = Game.state.area === 'overworld';
                
                // Skip dead entities or invisible ones
                if ((hp && hp.hp <= 0) || (!isOverworld && !vision.visible.has(`${pos.x},${pos.y}`))) {
                    continue;
                }
                
                this.renderEntity(eid, pos, desc, hp, offset);
            }
            
            // Reset text alignment
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        },
        
        renderEntity(eid, pos, desc, hp, offset = {x: 0, y: 0}) {
            const screenX = pos.x * Game.config.TILE_SIZE + offset.x;
            const screenY = pos.y * Game.config.TILE_SIZE + offset.y;
            const pulsedColor = desc.glyph === '@'
                ? desc.color
                : (Game.VisualEffects?.ColorPulse?.getColor(eid, desc.color) || desc.color);
            const color = parseColor(pulsedColor);

            if (desc.glyph === '@') {
                ctx.fillStyle = 'rgb(0, 70, 32)';
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            }
            
            if (!renderEntityImage(desc, screenX, screenY)) {
                // Render entity glyph
                ctx.font = `${Game.config.TILE_SIZE - 2}px monospace`;
                ctx.fillStyle = `rgb(${color.join(',')})`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(desc.glyph, screenX + Game.config.TILE_SIZE / 2, screenY + Game.config.TILE_SIZE / 2);
            }
            
            // Health bar for damaged non-player entities
            if (hp && hp.hp < hp.maxHp && desc.glyph !== '@') {
                if (Game.VisualEffects?.HealthBars?.renderEntityHealthBar) {
                    Game.VisualEffects.HealthBars.renderEntityHealthBar(ctx, screenX, screenY, hp, {
                        animated: true,
                        offsetY: -6
                    });
                } else {
                    this.renderEntityHealthBar(screenX, screenY, hp);
                }
            }
        },
        
        renderEntityHealthBar(x, y, hp) {
            const barWidth = Game.config.TILE_SIZE - 4;
            const barHeight = 4;
            const barX = x + 2;
            const barY = y - 2;
            
            // Background
            ctx.fillStyle = 'rgba(100,0,0,0.8)';
            ctx.fillRect(barX, barY, barWidth, barHeight);
            
            // Fill
            const fillPercent = hp.hp / hp.maxHp;
            const fillWidth = barWidth * fillPercent;
            
            if (fillPercent > 0.6) {
                ctx.fillStyle = 'rgba(0,255,0,0.8)';
            } else if (fillPercent > 0.3) {
                ctx.fillStyle = 'rgba(255,255,0,0.8)';
            } else {
                ctx.fillStyle = 'rgba(255,0,0,0.8)';
            }
            
            ctx.fillRect(barX, barY, fillWidth, barHeight);
        },
        
        // Lighting system with improved LOS edge visibility
        renderLighting(playerEid) {
            if (Game.state.area === 'overworld') return;

            const pos = Game.ECS.getComponent(playerEid, 'position');
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!pos || !vision) return;
            
            this.setupLightCanvas();
            this.renderMemoryLayer(vision);
            this.renderVisionGradient(pos, vision);
            
            // Apply lighting to main canvas
            ctx.drawImage(lightCanvas, 0, 0);
        },
        
        setupLightCanvas() {
            if (lightCanvas.width !== Game.config.DUNGEON_PIXEL_WIDTH || 
                lightCanvas.height !== Game.config.DUNGEON_PIXEL_HEIGHT) {
                lightCanvas.width = Game.config.DUNGEON_PIXEL_WIDTH;
                lightCanvas.height = Game.config.DUNGEON_PIXEL_HEIGHT;
            }
            
            lightCtx.clearRect(0, 0, lightCanvas.width, lightCanvas.height);
            lightCtx.globalCompositeOperation = 'source-over';
            lightCtx.fillStyle = 'rgba(0,0,0,1)';
            lightCtx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
        },
        
        renderMemoryLayer(vision) {
            if (!vision.seen || vision.seen.size === 0) return;
            
            lightCtx.globalCompositeOperation = 'destination-out';
            lightCtx.beginPath();
            
            vision.seen.forEach(key => {
                if (!vision.visible.has(key)) {
                    const [x, y] = key.split(',').map(Number);
                    const tileX = x * Game.config.TILE_SIZE;
                    const tileY = y * Game.config.TILE_SIZE;
                    lightCtx.rect(tileX, tileY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
                }
            });
            
            lightCtx.fillStyle = `rgba(0,0,0,${Game.config.MEMORY_REVEAL})`;
            lightCtx.fill();
        },
        
        // IMPROVED: LOS edge visibility matches memory level
        renderVisionGradient(pos, vision) {
            const centerX = (pos.x + 0.5) * Game.config.TILE_SIZE;
            const centerY = (pos.y + 0.5) * Game.config.TILE_SIZE;
            // Extend radius to cover the corners of the farthest tiles
            const radius = (vision.radius + 0.7) * Game.config.TILE_SIZE;
            
            // Create the main gradient
            const gradient = lightCtx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
            const gamma = 2.2;
            const alphaFunction = t => 1 - Math.pow(t, gamma);
            
            // Memory reveal value (what non-LOS areas show)
            const memoryReveal = Game.config.MEMORY_REVEAL;
            
            gradient.addColorStop(0.00, `rgba(0,0,0,${alphaFunction(0.00)})`);
            gradient.addColorStop(0.50, `rgba(0,0,0,${alphaFunction(0.50)})`);
            gradient.addColorStop(0.75, `rgba(0,0,0,${alphaFunction(0.75)})`);
            gradient.addColorStop(0.90, `rgba(0,0,0,${alphaFunction(0.90)})`);
            // IMPROVED: Instead of going to 0, stop at memory reveal level
            gradient.addColorStop(1.00, `rgba(0,0,0,${memoryReveal})`);
            
            lightCtx.save();
            lightCtx.beginPath();
            
            // Create visibility mask
            vision.visible.forEach(key => {
                const [x, y] = key.split(',').map(Number);
                const tileX = x * Game.config.TILE_SIZE;
                const tileY = y * Game.config.TILE_SIZE;
                lightCtx.rect(tileX, tileY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            });
            
            lightCtx.clip();
            lightCtx.globalCompositeOperation = 'destination-out';
            lightCtx.fillStyle = gradient;
            lightCtx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
            lightCtx.restore();
            lightCtx.globalCompositeOperation = 'source-over';
        },
        
        // Explosions
        renderExplosions(explosions) {
            if (!explosions || !Array.isArray(explosions)) return;
            
            const now = Date.now();
            
            for (const explosion of explosions) {
                const elapsed = now - explosion.startTime;
                const progress = elapsed / explosion.duration;
                
                if (progress >= 1) continue;
                
                this.renderExplosionEffect(explosion, progress);
            }
        },
        
        renderExplosionEffect(explosion, progress) {
            const centerX = (explosion.x + 0.5) * Game.config.TILE_SIZE;
            const centerY = (explosion.y + 0.5) * Game.config.TILE_SIZE;
            
            // Multiple expanding circles
            const waveColors = ['#ff6600', '#ff9900', '#ffcc00'];
            
            for (let wave = 0; wave < 3; wave++) {
                const waveProgress = Math.max(0, progress - wave * 0.1);
                if (waveProgress <= 0) continue;
                
                const currentRadius = waveProgress * explosion.maxRadius * Game.config.TILE_SIZE;
                const alpha = (1 - waveProgress) * 0.8;
                
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.strokeStyle = waveColors[wave];
                ctx.lineWidth = 4 - wave;
                ctx.beginPath();
                ctx.arc(centerX, centerY, currentRadius, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }
            
            // Inner flash effect
            if (progress < 0.3) {
                const flashAlpha = (1 - progress / 0.3) * 0.4;
                ctx.save();
                ctx.globalAlpha = flashAlpha;
                ctx.fillStyle = '#ffff00';
                ctx.beginPath();
                ctx.arc(centerX, centerY, explosion.radius * Game.config.TILE_SIZE * 0.7, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        },
        
        // Overlays
        renderInventoryOverlay(gameState, playerEid) {
            const inventory = Game.ECS.getComponent(playerEid, 'inventory');
            
            // Background overlay
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            // Inventory panel
            const panelWidth = 620;
            const panelHeight = 590;
            const panelX = (canvas.width - panelWidth) / 2;
            const panelY = (canvas.height - panelHeight) / 2;
            
            // Panel background
            ctx.fillStyle = 'rgba(20,20,40,0.95)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
            
            // Title
            ctx.fillStyle = '#fff';
            ctx.font = '30px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const itemCount = inventory ? inventory.items.length : 0;
            const capacity = inventory ? inventory.capacity : 0;
            ctx.fillText(`Inventory (${itemCount}/${capacity})`, panelX + 22, panelY + 18);
            
            // Render items
            if (!inventory || inventory.items.length === 0) {
                ctx.fillStyle = '#bbb';
                ctx.font = '24px monospace';
                ctx.fillText('(empty)', panelX + 22, panelY + 86);
            } else {
                ctx.font = '20px monospace';
                ctx.textBaseline = 'alphabetic';
                
                const rowHeight = 28;
                const selectedIndex = clamp(gameState.invSelIndex, 0, inventory.items.length - 1);
                const itemsToShow = Math.min(inventory.items.length, 12);
                
                for (let i = 0; i < itemsToShow; i++) {
                    const itemY = panelY + 88 + i * rowHeight;
                    
                    // Selection highlight
                    if (i === selectedIndex) {
                        ctx.fillStyle = 'rgba(60,60,120,0.85)';
                        ctx.fillRect(panelX + 16, itemY - 20, panelWidth - 32, rowHeight);
                    }
                    
                    // Item text
                    const item = inventory.items[i];
                    const rarityColor = getItemRarityColor(item.rarity);
                    ctx.fillStyle = rarityColor;
                    ctx.fillText(`${(i + 1)}. ${item.name || 'Item'}`, panelX + 24, itemY);
                }
                
                // Why the selected item couldn't be used just now, where the
                // player is looking (it's in the HUD updates too).
                const notice = gameState.invNotice;
                if (notice && notice.index === selectedIndex) {
                    ctx.font = '17px monospace';
                    ctx.textBaseline = 'top';
                    const lines = wrapLines(notice.text, panelWidth - 68).slice(0, 3);
                    const boxY = panelY + 414;
                    const boxH = 16 + lines.length * 21;
                    ctx.fillStyle = 'rgba(90,60,10,0.9)';
                    ctx.fillRect(panelX + 16, boxY, panelWidth - 32, boxH);
                    ctx.strokeStyle = '#fc6';
                    ctx.lineWidth = 2;
                    ctx.strokeRect(panelX + 16, boxY, panelWidth - 32, boxH);
                    ctx.fillStyle = '#ffe9b0';
                    lines.forEach((line, i) => ctx.fillText(line, panelX + 30, boxY + 9 + i * 21));
                }

                // Description at the very bottom - just above instructions
                const selectedItem = inventory.items[selectedIndex];
                if (selectedItem) {
                    ctx.font = '16px monospace';
                    ctx.fillStyle = '#9cf';
                    ctx.textBaseline = 'top';
                    const lines = wrapLines(selectedItem.desc || 'No description.', panelWidth - 44);
                    if (lines.length > 2) lines.splice(2, lines.length, lines[1] + '...');
                    lines.forEach((line, i) => ctx.fillText(line, panelX + 22, panelY + panelHeight - 82 + i * 20));
                }
            }
            
            // Instructions at very bottom
            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            ctx.textBaseline = 'top';
            ctx.fillText('Up/Down: select   Enter: use   D: drop   I/Esc: close', panelX + 22, panelY + panelHeight - 30);
        },
        
        renderInventoryPanel(x, y, width, height, inventory, selectedIndex) {
            // Panel background
            ctx.fillStyle = 'rgba(20,20,40,0.95)';
            ctx.fillRect(x, y, width, height);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, width, height);
            
            // Title
            ctx.fillStyle = '#fff';
            ctx.font = '30px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const itemCount = inventory ? inventory.items.length : 0;
            const capacity = inventory ? inventory.capacity : 0;
            ctx.fillText(`Inventory (${itemCount}/${capacity})`, x + 22, y + 18);
            
            // Instructions - Split into multiple lines and ensure they fit
            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            const instructY = y + height - 52;
            ctx.fillText('Up/Down or W/S: select   Enter/Space: use   D: drop', x + 22, instructY);
            ctx.fillText('I/Esc: close inventory', x + 22, instructY + 22);
            
            // Item list - Reserve more space for instructions
            this.renderInventoryItems(x + 22, y + 86, width - 44, height - 170, inventory, selectedIndex);
        },
        
        renderInventoryItems(x, y, width, height, inventory, selectedIndex) {
            if (!inventory || inventory.items.length === 0) {
                ctx.fillStyle = '#bbb';
                ctx.font = '24px monospace';
                ctx.fillText('(empty)', x, y);
                return;
            }
            
            ctx.font = '20px monospace';
            ctx.textBaseline = 'alphabetic';
            
            const rowHeight = 28;
            selectedIndex = clamp(selectedIndex, 0, inventory.items.length - 1);
            
            // Reserve space for description (2 lines max)
            const descriptionSpace = 40;
            const availableHeight = height - descriptionSpace;
            const maxVisibleItems = Math.floor(availableHeight / rowHeight);
            
            // Always show all items up to capacity (12)
            const itemsToShow = Math.min(inventory.items.length, 12);
            
            for (let i = 0; i < itemsToShow; i++) {
                const itemY = y + i * rowHeight + 20;
                
                // Selection highlight
                if (i === selectedIndex) {
                    ctx.fillStyle = 'rgba(60,60,120,0.85)';
                    ctx.fillRect(x - 8, itemY - 20, width, rowHeight);
                }
                
                // Item text
                const item = inventory.items[i];
                const rarityColor = getItemRarityColor(item.rarity);
                ctx.fillStyle = rarityColor;
                ctx.fillText(`${(i + 1)}. ${item.name || 'Item'}`, x, itemY);
            }
            
            // Item description at bottom - keep it compact
            if (inventory.items[selectedIndex]) {
                const selectedItem = inventory.items[selectedIndex];
                const detailsY = y + availableHeight + 10;
                
                ctx.font = '16px monospace';
                ctx.fillStyle = '#9cf';
                ctx.textBaseline = 'top';
                
                // Single line description, truncate if too long
                const desc = selectedItem.desc || 'No description.';
                const maxChars = Math.floor(width / 9);
                const displayDesc = desc.length > maxChars ? desc.substring(0, maxChars - 3) + '...' : desc;
                ctx.fillText(displayDesc, x, detailsY);
            }
        },

        renderOverworldMapOverlay(gameState, world) {
            updateSeasonTint(foliageDay());
            ctx.fillStyle = 'rgba(0,0,0,0.82)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const entries = [];
            const sections = world.overworldSections || {};
            for (const key in sections) {
                const section = parseSectionKey(key);
                const grid = sections[key];
                if (!section || !grid || grid.length === 0) continue;
                entries.push({key: key, section: section, grid: grid});
            }

            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.font = '28px monospace';
            ctx.fillStyle = '#f4f4f4';
            ctx.fillText('Overworld Map', canvas.width / 2, 24);

            if (entries.length === 0) {
                ctx.font = '20px monospace';
                ctx.fillStyle = '#aaa';
                ctx.fillText('No visited chunks', canvas.width / 2, 82);
                return;
            }

            let minX = entries[0].section.x;
            let maxX = entries[0].section.x;
            let minY = entries[0].section.y;
            let maxY = entries[0].section.y;
            for (let i = 1; i < entries.length; i++) {
                minX = Math.min(minX, entries[i].section.x);
                maxX = Math.max(maxX, entries[i].section.x);
                minY = Math.min(minY, entries[i].section.y);
                maxY = Math.max(maxY, entries[i].section.y);
            }

            const maxVisibleChunks = 6;
            const current = world.overworldSection || {x: 0, y: 0};
            const view = gameState.mapView || {x: minX, y: minY};
            let displayView = {x: view.x, y: view.y};
            const transition = gameState.mapTransition;
            if (transition && transition.from && transition.to) {
                const elapsed = Date.now() - transition.startTime;
                const progress = Math.min(1, elapsed / transition.duration);
                const eased = progress * progress * (3 - 2 * progress);
                displayView = {
                    x: transition.from.x + (transition.to.x - transition.from.x) * eased,
                    y: transition.from.y + (transition.to.y - transition.from.y) * eased
                };
                if (progress >= 1) {
                    gameState.mapTransition = null;
                }
            }
            const viewMinX = view.x;
            const viewMinY = view.y;
            const viewMaxX = Math.min(maxX, viewMinX + maxVisibleChunks - 1);
            const viewMaxY = Math.min(maxY, viewMinY + maxVisibleChunks - 1);
            const visibleEntries = entries.filter(function(entry) {
                return entry.section.x >= viewMinX - 1 && entry.section.x <= viewMaxX + 1 &&
                    entry.section.y >= viewMinY - 1 && entry.section.y <= viewMaxY + 1;
            });
            const chunkCols = viewMaxX - viewMinX + 1;
            const chunkRows = viewMaxY - viewMinY + 1;
            const tileW = Game.config.DUNGEON_WIDTH;
            const tileH = Game.config.DUNGEON_HEIGHT;
            const gap = 4;
            const maxMapWidth = canvas.width - 80;
            const maxMapHeight = Math.max(120, canvas.height - 160);
            const cellByWidth = Math.floor((maxMapWidth - gap * (chunkCols - 1)) / (chunkCols * tileW));
            const cellByHeight = Math.floor((maxMapHeight - gap * (chunkRows - 1)) / (chunkRows * tileH));
            const cellSize = Math.max(1, Math.min(8, cellByWidth, cellByHeight));
            const chunkW = tileW * cellSize;
            const chunkH = tileH * cellSize;
            const mapW = chunkCols * chunkW + (chunkCols - 1) * gap;
            const mapH = chunkRows * chunkH + (chunkRows - 1) * gap;
            const originX = Math.floor((canvas.width - mapW) / 2);
            const originY = Math.floor((canvas.height - mapH) / 2) + 14;
            const slideX = (view.x - displayView.x) * (chunkW + gap);
            const slideY = (view.y - displayView.y) * (chunkH + gap);
            const playerPos = Game.ECS.getComponent(world.playerEid, 'position');
            const playerBlinkOn = Math.floor(Date.now() / 350) % 2 === 0;

            for (let i = 0; i < visibleEntries.length; i++) {
                const entry = visibleEntries[i];
                const chunkX = originX + (entry.section.x - viewMinX) * (chunkW + gap) + slideX;
                const chunkY = originY + (entry.section.y - viewMinY) * (chunkH + gap) + slideY;

                for (let y = 0; y < tileH; y++) {
                    for (let x = 0; x < tileW; x++) {
                        ctx.fillStyle = getMapTileColor(entry.grid[y] && entry.grid[y][x]);
                        ctx.fillRect(chunkX + x * cellSize, chunkY + y * cellSize, cellSize, cellSize);
                    }
                }

                for (let y = 0; y < tileH; y++) {
                    for (let x = 0; x < tileW; x++) {
                        const tile = entry.grid[y] && entry.grid[y][x];
                        if (!tile || tile.special !== 'dungeonEntrance') continue;
                        ctx.fillStyle = '#000';
                        ctx.fillRect(chunkX + x * cellSize, chunkY + y * cellSize, cellSize, cellSize);
                    }
                }

                if (playerBlinkOn && playerPos &&
                    entry.section.x === current.x && entry.section.y === current.y) {
                    const markerSize = Math.max(cellSize, 3);
                    const markerX = chunkX + playerPos.x * cellSize + Math.floor((cellSize - markerSize) / 2);
                    const markerY = chunkY + playerPos.y * cellSize + Math.floor((cellSize - markerSize) / 2);
                    ctx.fillStyle = '#ff1f1f';
                    ctx.fillRect(markerX, markerY, markerSize, markerSize);
                }

                ctx.strokeStyle = entry.section.x === current.x && entry.section.y === current.y ? '#ffffff' : 'rgba(160,160,180,0.55)';
                ctx.lineWidth = entry.section.x === current.x && entry.section.y === current.y ? 2 : 1;
                ctx.strokeRect(chunkX - 1, chunkY - 1, chunkW + 2, chunkH + 2);
            }

            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            ctx.textAlign = 'center';
            ctx.fillText('Arrows/WASD: scroll   M/Esc: close', canvas.width / 2, canvas.height - 34);
            ctx.textAlign = 'left';
        },
        
        // While carrying the bedroll outdoors, a small badge says when the
        // player is standing somewhere it would work.
        renderCampHint(playerEid) {
            const text = Game.Items.campHint ? Game.Items.campHint(playerEid) : null;
            if (!text) return;
            ctx.save();
            ctx.font = '16px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const icon = tileImages.bedroll;
            const hasIcon = icon && icon.complete && icon.naturalWidth > 0;
            const w = ctx.measureText(text).width + (hasIcon ? 44 : 20);
            const h = 30;
            const x = 10;
            const y = Game.config.DUNGEON_PIXEL_HEIGHT - h - 10;
            ctx.fillStyle = 'rgba(10,40,20,0.85)';
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = '#7f7';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, w, h);
            if (hasIcon) {
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(icon, x + 6, y + 3, 24, 24);
            }
            ctx.fillStyle = '#cfc';
            ctx.fillText(text, x + (hasIcon ? 36 : 10), y + h / 2 + 1);
            ctx.restore();
        },

        // Aiming a fishing cast: the water in reach, the line out to the
        // aimed tile, and what's there.
        renderCastOverlay(cast, playerEid) {
            const p = Game.ECS.getComponent(playerEid, 'position');
            if (!p || !Game.Fishing) return;
            const grid = Game.world.dungeonGrid;
            const origin = gridOrigin(grid);
            const T = Game.config.TILE_SIZE;
            const R = Game.Fishing.RANGE;
            ctx.save();
            for (let y = p.y - R; y <= p.y + R; y++) {
                for (let x = p.x - R; x <= p.x + R; x++) {
                    if (!inBounds(x, y) || !Game.Fishing.inRange(p.x, p.y, x, y)) continue;
                    const t = grid[y][x];
                    if (t.special !== 'water' && t.special !== 'ocean') continue;
                    ctx.fillStyle = 'rgba(255,255,255,0.10)';
                    ctx.fillRect(origin.x + x * T, origin.y + y * T, T, T);
                }
            }
            // The line, from the player to the aim.
            ctx.strokeStyle = 'rgba(240,240,220,0.7)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(origin.x + (p.x + 0.5) * T, origin.y + (p.y + 0.5) * T);
            ctx.lineTo(origin.x + (cast.x + 0.5) * T, origin.y + (cast.y + 0.5) * T);
            ctx.stroke();
            ctx.setLineDash([]);
            const h = Game.Fishing.habitatAt(grid, cast.x, cast.y);
            ctx.strokeStyle = h ? '#ffe066' : '#f66';
            ctx.lineWidth = 2;
            ctx.strokeRect(origin.x + cast.x * T + 1, origin.y + cast.y * T + 1, T - 2, T - 2);

            const lines = [Game.Fishing.describeSpot(h), 'Arrows: aim   Enter: cast   Esc: put away'];
            const rig = Game.Tackle && Game.Tackle.current();
            if (rig) {
                const s = Game.Tackle.state();
                const count = rig.bait ? ' (' + (s.bait[rig.bait] || 0) + ' ' + Game.Tackle.BAIT[rig.bait].name.toLowerCase() + ')'
                    : rig.lure ? ' (' + (s.lures[rig.lure] || 0) + ')' : '';
                lines.splice(1, 0, 'Rig: ' + rig.name + count + '   T: tackle box');
            }
            ctx.font = '16px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 20;
            const boxH = 10 + lines.length * 20;
            const bx = 10, by = Game.config.DUNGEON_PIXEL_HEIGHT - boxH - 10;
            ctx.fillStyle = 'rgba(10,25,45,0.88)';
            ctx.fillRect(bx, by, w, boxH);
            ctx.strokeStyle = '#7bf';
            ctx.strokeRect(bx, by, w, boxH);
            lines.forEach((line, i) => {
                ctx.fillStyle = i === 0 ? '#def' : /^Rig:/.test(line) ? '#ffe6aa' : '#9ab';
                ctx.fillText(line, bx + 10, by + 15 + i * 20);
            });
            ctx.restore();
        },

        // The catch log: every species, with how many caught and the biggest.
        renderFishLogOverlay(gameState) {
            if (!Game.Fishing) return;
            const log = gameState.fishLog || {};
            const species = Game.Fishing.SPECIES;
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            // Only what's been caught, in the order of the species list.
            const caught = species.filter(s => log[s.id]);
            const keptToday = Game.FishingRules ? Game.FishingRules.todaysLimits() : [];
            const panelWidth = 780, panelHeight = Math.max(200, 160 + caught.length * 26);
            const panelX = (canvas.width - panelWidth) / 2;
            const panelY = (canvas.height - panelHeight) / 2;
            ctx.fillStyle = 'rgba(15,30,45,0.96)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#7bf';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillStyle = '#fff';
            ctx.font = '28px monospace';
            ctx.fillText('Catch Log', panelX + 22, panelY + 16);
            ctx.font = '17px monospace';
            ctx.fillStyle = '#9ab';
            ctx.textAlign = 'right';
            ctx.fillText(caught.length + ' of ' + species.length + ' kinds', panelX + panelWidth - 22, panelY + 24);
            ctx.textAlign = 'left';
            const cols = {name: panelX + 24, count: panelX + 220, best: panelX + 290, when: panelX + 540};
            if (!caught.length) {
                ctx.fillStyle = '#bcd';
                ctx.fillText('No fish yet. Cast from a shore with your fishing pole.', cols.name, panelY + 70);
            } else {
                ctx.fillStyle = '#789';
                ctx.fillText('Fish', cols.name, panelY + 64);
                ctx.fillText('Caught', cols.count, panelY + 64);
                ctx.fillText('Best', cols.best, panelY + 64);
                ctx.fillText('Best caught', cols.when, panelY + 64);
            }
            caught.forEach((s, i) => {
                const e = log[s.id];
                const y = panelY + 92 + i * 26;
                ctx.fillStyle = getItemRarityColor(s.rarity || 'common');
                ctx.fillText(s.name, cols.name, y);
                ctx.fillStyle = '#bcd';
                ctx.fillText('x' + e.caught, cols.count, y);
                const lb = e.bestLb < 1 ? Math.round(e.bestLb * 16) + ' oz' : e.bestLb.toFixed(1) + ' lb';
                ctx.fillText(lb + ', ' + e.bestInches + ' in', cols.best, y);
                const at = e.bestAt !== undefined ? e.bestAt : e.firstAt;
                ctx.fillText(at !== undefined ? Game.Clock.momentText(at)
                    : Game.Clock.momentText(e.firstDay * Game.Clock.MINUTES_PER_DAY).slice(0, -6), cols.when, y);
            });
            ctx.font = '16px monospace';
            ctx.fillStyle = '#9ab';
            ctx.fillText('Kept today: ' + (keptToday.length ? keptToday.join(', ') : 'nothing yet'), panelX + 24, panelY + panelHeight - 58);
            ctx.fillStyle = '#ccc';
            ctx.fillText('L/Esc: close', panelX + 22, panelY + panelHeight - 28);
            ctx.restore();
        },

        // A fish just landed: the field guide page for the first of its kind,
        // then the choice to keep it or let it go.
        renderCatchOverlay(card) {
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            const lineHeight = 22;
            const guide = !!card.sections;
            const bodyLines = guide
                ? card.sections.reduce((n, sec) => n + sec.lines.length + (sec.heading ? 1 : 0) + 0.5, 0)
                : card.lines.length;
            const panelWidth = guide ? 680 : 560;
            const meterHeight = !guide && card.meter ? 104 : 0;
            const panelHeight = Math.round(140 + bodyLines * lineHeight + (guide ? 0 : 60) + meterHeight);
            const panelX = Math.round((canvas.width - panelWidth) / 2);
            const panelY = Math.round((canvas.height - panelHeight) / 2);
            ctx.fillStyle = 'rgba(15,30,45,0.97)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#7bf';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = '28px monospace';
            ctx.fillStyle = 'yellow';
            ctx.fillText(card.title, panelX + 24, panelY + 40);

            ctx.font = '17px monospace';
            let y = panelY + 88;
            if (guide) {
                for (const sec of card.sections) {
                    if (sec.heading) {
                        ctx.fillStyle = '#7bf';
                        ctx.fillText(sec.heading, panelX + 24, y);
                        y += lineHeight;
                    }
                    ctx.fillStyle = '#e8e8f0';
                    for (const line of sec.lines) {
                        ctx.fillText(line, panelX + 24, y);
                        y += lineHeight;
                    }
                    y += lineHeight / 2;
                }
                ctx.textAlign = 'center';
                ctx.font = '16px monospace';
                ctx.fillStyle = 'lime';
                ctx.fillText('[Enter] Next', canvas.width / 2, panelY + panelHeight - 24);
            } else {
                ctx.fillStyle = '#e8e8f0';
                for (const line of card.lines) {
                    ctx.fillStyle = /^You have to|^Your bag/.test(line) || /let it go/.test(line) ? '#fc8' : '#e8e8f0';
                    ctx.fillText(line, panelX + 24, y);
                    y += lineHeight;
                }
                if (card.meter) this.renderSizeMeter(card.meter, panelX + 30, y + 30, panelWidth - 60);
                // The two choices.
                // Keeping it means cleaning it later: what that costs, under the button.
                const keepNote = card.cleanMinutes ? card.cleanMinutes + ' min to clean'
                    + (card.stringerMinutes ? ' (' + (card.stringerMinutes + card.cleanMinutes) + ' in all)' : '') : '';
                const buttons = [['keep', '[K] Keep it', card.canKeep, keepNote], ['release', '[R] Let it go', true, 'no time']];
                const bw = 220, gap = 30, bh = 50;
                let bx = Math.round(canvas.width / 2 - bw - gap / 2);
                const by = panelY + panelHeight - 100;
                for (const [id, text, enabled, note] of buttons) {
                    const selected = card.choice === id;
                    ctx.fillStyle = selected ? 'rgba(120,190,255,0.25)' : 'rgba(255,255,255,0.05)';
                    ctx.fillRect(bx, by, bw, bh);
                    ctx.strokeStyle = selected ? '#7bf' : '#456';
                    ctx.strokeRect(bx, by, bw, bh);
                    ctx.textAlign = 'center';
                    ctx.font = '17px monospace';
                    ctx.fillStyle = !enabled ? '#567' : selected ? '#fff' : '#bcd';
                    ctx.fillText(text, bx + bw / 2, by + 17);
                    if (note && enabled) {
                        ctx.font = '13px monospace';
                        ctx.fillStyle = id === 'keep' ? '#ffe6aa' : '#9ab';
                        ctx.fillText(note, bx + bw / 2, by + 36);
                    }
                    bx += bw + gap;
                }
                ctx.font = '15px monospace';
                ctx.fillStyle = '#9ab';
                ctx.fillText(card.canKeep ? 'Arrows to choose, Enter to confirm' : '[Enter] Let it go', canvas.width / 2, panelY + panelHeight - 26);
            }
            ctx.restore();
        },

        // A cast out: the line to a bobber, and a panel along the bottom of
        // the view: the wait (clock running), the hook set on a bite (strike
        // while the marker is in the zone), then reeling in.
        renderFishingOverlay(f, cast, playerEid) {
            const p = Game.ECS.getComponent(playerEid, 'position');
            if (!p) return;
            const origin = gridOrigin(Game.world.dungeonGrid);
            const T = Game.config.TILE_SIZE;
            const now = Date.now();
            ctx.save();
            // The line and the bobber: it bobs while waiting, dips on a bite, and comes in while reeling.
            let bx = origin.x + (cast.x + 0.5) * T, by = origin.y + (cast.y + 0.5) * T;
            const px = origin.x + (p.x + 0.5) * T, py = origin.y + (p.y + 0.5) * T;
            if (f.phase === 'reel') {
                const t = Math.min(1, ((f.reeled || 0) + f.carry) / Game.Fishing.LAND_MINUTES);
                bx += (px - bx) * t * 0.85; by += (py - by) * t * 0.85;
            }
            const bob = f.phase === 'wait' ? Math.sin(now / 350) * 1.5 : f.phase === 'bite' ? 3 + Math.sin(now / 60) * 2 : 0;
            ctx.strokeStyle = f.phase === 'wait' ? 'rgba(240,240,220,0.6)' : 'rgba(255,255,240,0.95)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.quadraticCurveTo((px + bx) / 2, Math.max(py, by) + (f.phase === 'wait' ? 10 : 0), bx, by + bob);
            ctx.stroke();
            ctx.fillStyle = '#f33';
            ctx.beginPath();
            ctx.arc(bx, by + bob - 2, 4, Math.PI, 0);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(bx, by + bob - 2, 4, 0, Math.PI);
            ctx.fill();
            if (f.phase === 'bite') {
                ctx.strokeStyle = `rgba(255,255,255,${0.5 + 0.5 * Math.sin(now / 80)})`;
                ctx.beginPath();
                ctx.arc(bx, by + 2, 9 + (now / 40) % 8, 0, Math.PI * 2);
                ctx.stroke();
            }

            // The panel.
            const W = 520, H = 92;
            const x0 = Math.round((canvas.width - W) / 2), y0 = Game.config.DUNGEON_PIXEL_HEIGHT - H - 12;
            ctx.fillStyle = 'rgba(10,25,45,0.9)';
            ctx.fillRect(x0, y0, W, H);
            ctx.strokeStyle = f.phase === 'bite' ? '#ffe066' : '#7bf';
            ctx.lineWidth = 2;
            ctx.strokeRect(x0, y0, W, H);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const barX = x0 + 24, barW = W - 48, barY = y0 + 40, barH = 16;
            const dots = '.'.repeat(1 + Math.floor(now / 400) % 3).padEnd(3, ' ');
            if (f.phase === 'wait') {
                ctx.font = '18px monospace';
                ctx.fillStyle = '#cde';
                ctx.fillText('Waiting for a bite' + dots, canvas.width / 2, y0 + 20);
                const share = Math.min(1, (f.waited + f.carry) / Game.Fishing.MAX_WAIT);
                ctx.fillStyle = 'rgba(255,255,255,0.08)';
                ctx.fillRect(barX, barY + 4, barW, 8);
                ctx.fillStyle = 'rgba(120,190,255,0.6)';
                ctx.fillRect(barX, barY + 4, Math.round(barW * share), 8);
                ctx.font = '14px monospace';
                ctx.fillStyle = '#9ab';
                ctx.fillText(Game.Clock.text() + '   ' + f.waited + ' min   [Esc] Reel in', canvas.width / 2, y0 + 72);
            } else if (f.phase === 'bite') {
                const h = f.hook;
                ctx.font = 'bold 18px monospace';
                ctx.fillStyle = '#ffe066';
                ctx.fillText(h.heavy ? 'A heavy bite! Set the hook!' : 'A bite! Set the hook!', canvas.width / 2, y0 + 20);
                ctx.fillStyle = 'rgba(255,255,255,0.08)';
                ctx.fillRect(barX, barY, barW, barH);
                ctx.fillStyle = 'rgba(90,200,120,0.85)';
                ctx.fillRect(barX + Math.round(barW * h.start), barY, Math.round(barW * h.width), barH);
                ctx.strokeStyle = '#9ab';
                ctx.lineWidth = 1;
                ctx.strokeRect(barX, barY, barW, barH);
                const mx = barX + barW * h.pos;
                ctx.fillStyle = '#fff';
                ctx.fillRect(Math.round(mx) - 2, barY - 5, 4, barH + 10);
                // Time left to strike.
                ctx.fillStyle = 'rgba(255,224,102,0.7)';
                ctx.fillRect(barX, barY + barH + 7, Math.round(barW * Math.max(0, h.left / h.window)), 3);
                ctx.font = '14px monospace';
                ctx.fillStyle = '#9ab';
                ctx.fillText('[Space] or click to strike in the green', canvas.width / 2, y0 + 76);
            } else {
                ctx.font = '18px monospace';
                ctx.fillStyle = '#cde';
                ctx.fillText('Fish on! Reeling it in' + dots, canvas.width / 2, y0 + 20);
                const share = Math.min(1, ((f.reeled || 0) + f.carry) / Game.Fishing.LAND_MINUTES);
                ctx.fillStyle = 'rgba(255,255,255,0.08)';
                ctx.fillRect(barX, barY + 4, barW, 8);
                ctx.fillStyle = 'rgba(90,200,120,0.85)';
                ctx.fillRect(barX, barY + 4, Math.round(barW * share), 8);
                ctx.font = '14px monospace';
                ctx.fillStyle = '#9ab';
                ctx.fillText(Game.Clock.text(), canvas.width / 2, y0 + 72);
            }
            ctx.restore();
        },

        // Putting the pole away: each fish on the stringer, to clean (it takes
        // time) or let go, with the total time and when it'll be done.
        renderStringerOverlay(card) {
            const shown = 10;
            const rowH = 26;
            const first = clamp(card.row - shown + 1, 0, Math.max(0, card.rows.length - shown));
            const rows = card.rows.slice(first, first + shown);
            const panelWidth = 640;
            const panelHeight = 230 + rows.length * rowH;
            const panelX = Math.round((canvas.width - panelWidth) / 2);
            const panelY = Math.round((canvas.height - panelHeight) / 2);
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = 'rgba(15,30,45,0.97)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#7bf';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.font = '28px monospace';
            ctx.fillStyle = 'yellow';
            ctx.fillText(card.title, panelX + 24, panelY + 40);
            ctx.font = '16px monospace';
            ctx.fillStyle = '#bcd';
            ctx.fillText('Your stringer: clean each fish to keep it, or let it go.', panelX + 24, panelY + 78);
            // Column heads.
            const cx = {name: panelX + 40, size: panelX + 250, time: panelX + 420, choice: panelX + 500};
            let y = panelY + 110;
            ctx.font = '14px monospace';
            ctx.fillStyle = '#7bf';
            ctx.fillText('Fish', cx.name, y);
            ctx.fillText('Size', cx.size, y);
            ctx.fillText('Clean', cx.time, y);
            y += rowH;
            ctx.font = '16px monospace';
            rows.forEach((r, i) => {
                const selected = first + i === card.row;
                if (selected) {
                    ctx.fillStyle = 'rgba(120,190,255,0.18)';
                    ctx.fillRect(panelX + 20, y - rowH / 2 + 1, panelWidth - 40, rowH - 2);
                    ctx.fillStyle = '#7bf';
                    ctx.fillText('>', panelX + 24, y);
                }
                const clean = r.choice === 'clean';
                ctx.fillStyle = clean ? '#e8e8f0' : '#89a';
                ctx.fillText(r.name, cx.name, y);
                ctx.fillText(r.size, cx.size, y);
                ctx.fillText(r.minutes + ' min', cx.time, y);
                ctx.fillStyle = clean ? 'rgba(90,200,120,1)' : '#fc8';
                ctx.fillText(clean ? 'Clean it' : 'Let it go', cx.choice, y);
                y += rowH;
            });
            if (card.rows.length > shown) {
                ctx.fillStyle = '#89a';
                ctx.font = '13px monospace';
                ctx.textAlign = 'right';
                ctx.fillText((first + 1) + '-' + (first + rows.length) + ' of ' + card.rows.length, panelX + panelWidth - 24, panelY + 110);
                ctx.textAlign = 'left';
                ctx.font = '16px monospace';
            }
            y += 8;
            ctx.fillStyle = '#e8e8f0';
            ctx.fillText(card.summary, panelX + 24, y);
            y += 22;
            ctx.fillStyle = '#9ab';
            ctx.font = '14px monospace';
            ctx.fillText(card.note, panelX + 24, y);
            ctx.textAlign = 'center';
            ctx.font = '15px monospace';
            ctx.fillStyle = 'lime';
            ctx.fillText('[Enter] Done   [Esc] Keep fishing', canvas.width / 2, panelY + panelHeight - 44);
            ctx.fillStyle = '#9ab';
            ctx.fillText('Up/Down pick, Space switch, [C] clean all, [R] let all go', canvas.width / 2, panelY + panelHeight - 22);
            ctx.restore();
        },

        // The tackle box: rigs to tie on (dim when out of the bait or lure,
        // with why), then the ways to gather live bait here; the stock below.
        renderTackleOverlay(card) {
            const rowH = 24;
            const panelWidth = 700;
            const rigs = card.rows.filter(r => r.kind === 'rig').length;
            const panelHeight = 200 + card.rows.length * rowH + 30;
            const panelX = Math.round((canvas.width - panelWidth) / 2);
            const panelY = Math.max(8, Math.round((canvas.height - panelHeight) / 2));
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = 'rgba(15,30,45,0.97)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#7bf';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.font = '26px monospace';
            ctx.fillStyle = 'yellow';
            ctx.fillText(card.title, panelX + 24, panelY + 34);
            ctx.font = '14px monospace';
            ctx.fillStyle = '#bcd';
            ctx.fillText('Live bait:  ' + card.bait, panelX + 24, panelY + 64);
            ctx.fillText('Lures:      ' + card.lures, panelX + 24, panelY + 84);
            let y = panelY + 116;
            card.rows.forEach((r, i) => {
                if (i === 0 || i === rigs) {
                    ctx.font = '14px monospace';
                    ctx.fillStyle = '#7bf';
                    ctx.fillText(i === 0 ? 'Rig' : 'Gather bait', panelX + 24, y);
                    y += rowH;
                }
                if (i === card.row) {
                    ctx.fillStyle = 'rgba(120,190,255,0.18)';
                    ctx.fillRect(panelX + 20, y - rowH / 2 + 1, panelWidth - 40, rowH - 2);
                    ctx.fillStyle = '#7bf';
                    ctx.font = '16px monospace';
                    ctx.fillText('>', panelX + 26, y);
                }
                ctx.font = '16px monospace';
                ctx.fillStyle = r.ok ? '#e8e8f0' : '#678';
                ctx.fillText(r.name, panelX + 44, y);
                if (r.kind === 'rig' && r.selected) {
                    ctx.fillStyle = 'rgba(90,200,120,1)';
                    ctx.fillText('on the line', panelX + 290, y);
                }
                if (!r.ok) {
                    ctx.fillStyle = '#c96';
                    ctx.font = '14px monospace';
                    ctx.fillText(r.why, panelX + 420, y);
                }
                y += rowH;
            });
            // What the highlighted row is for.
            const sel = card.rows[card.row];
            ctx.font = '14px monospace';
            ctx.fillStyle = '#cde';
            if (sel && sel.desc) ctx.fillText(sel.desc, panelX + 24, y + 8);
            ctx.textAlign = 'center';
            ctx.fillStyle = '#9ab';
            ctx.fillText('Up/Down pick   Enter: tie on / gather   Esc: close', canvas.width / 2, panelY + panelHeight - 18);
            ctx.restore();
        },

        // Gathering bait: a band over the world, with the clock running.
        renderGatherOverlay(g) {
            const y = canvas.height / 2;
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.25)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = 'rgba(10,20,30,0.85)';
            ctx.fillRect(0, y - 62, canvas.width, 124);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const verb = {worm: 'Digging for worms', minnow: 'Netting minnows', leech: 'Looking for leeches'}[g.id] || g.name;
            ctx.font = '26px monospace';
            ctx.fillStyle = '#cde';
            ctx.fillText(verb + '.'.repeat(1 + Math.floor(Date.now() / 400) % 3).padEnd(3, ' '), canvas.width / 2, y - 34);
            const bw = 360, bx = Math.round(canvas.width / 2 - bw / 2), by = y - 6;
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(bx, by, bw, 12);
            ctx.fillStyle = 'rgba(200,170,90,0.9)';
            ctx.fillRect(bx, by, Math.round(bw * Math.min(1, (g.done + g.carry) / g.minutes)), 12);
            ctx.strokeStyle = '#9ab';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, bw, 12);
            ctx.font = '17px monospace';
            ctx.fillStyle = '#ffe6aa';
            ctx.fillText(Game.Clock.text() + '   ' + g.done + ' of ' + g.minutes + ' min', canvas.width / 2, y + 26);
            ctx.font = '14px monospace';
            ctx.fillStyle = '#9ab';
            ctx.fillText('[Esc] Stop (keep what you have)', canvas.width / 2, y + 48);
            ctx.restore();
        },

        // Cleaning fish: a band over the world (the clock visibly running),
        // with the fish being cleaned and how far along it is.
        renderCleaningOverlay(now, left, cleaning) {
            if (!now) return;
            const y = canvas.height / 2;
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.25)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = 'rgba(10,20,30,0.85)';
            ctx.fillRect(0, y - 62, canvas.width, 124);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const dots = '.'.repeat(1 + Math.floor(Date.now() / 400) % 3);
            const total = left + (cleaning ? cleaning.cleaned : 0);
            const which = total > 1 ? '  (' + ((cleaning ? cleaning.cleaned : 0) + 1) + ' of ' + total + ')' : '';
            ctx.font = '26px monospace';
            ctx.fillStyle = '#cde';
            ctx.fillText(('Cleaning the ' + now.species.name.toLowerCase() + dots.padEnd(3, ' ')) + which, canvas.width / 2, y - 34);
            // This fish's progress.
            const bw = 360, bx = Math.round(canvas.width / 2 - bw / 2), by = y - 6;
            const share = Math.min(1, (now.done + (cleaning ? cleaning.carry : 0)) / now.needed);
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(bx, by, bw, 12);
            ctx.fillStyle = 'rgba(90,200,120,0.85)';
            ctx.fillRect(bx, by, Math.round(bw * share), 12);
            ctx.strokeStyle = '#9ab';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, bw, 12);
            ctx.font = '17px monospace';
            ctx.fillStyle = '#ffe6aa';
            ctx.fillText(Game.Clock.text() + '   ' + now.done + ' of ' + now.needed + ' min', canvas.width / 2, y + 26);
            ctx.font = '14px monospace';
            ctx.fillStyle = '#9ab';
            ctx.fillText('[Esc] Stop', canvas.width / 2, y + 48);
            ctx.restore();
        },

        // The size meter on the catch card: the lengths this kind runs to,
        // coloured by the size rules (green keep, yellow only so many a day,
        // red must go back), the typical middle 80% bracketed above with the
        // median, and a marker where this fish falls.
        renderSizeMeter(meter, x, y, width) {
            const {lo, hi} = meter;
            const at = inches => x + (Math.min(hi, Math.max(lo, inches)) - lo) / (hi - lo) * width;
            const barH = 14;
            ctx.save();
            ctx.textBaseline = 'middle';
            // The size rules.
            const colours = {keep: 'rgba(90,200,120,0.75)', limited: 'rgba(230,200,80,0.8)', release: 'rgba(220,90,80,0.8)'};
            for (const z of meter.zones) {
                const a = at(Math.max(lo, z.from)), b = at(Math.min(hi, z.to));
                if (b <= a) continue;
                ctx.fillStyle = colours[z.kind];
                ctx.fillRect(a, y, b - a, barH);
            }
            ctx.strokeStyle = '#9ab';
            ctx.lineWidth = 1;
            ctx.strokeRect(x, y, width, barH);
            // Typical: a bracket over the middle 80%, a tick at the median.
            const p10 = at(meter.p10), p90 = at(meter.p90), med = at(meter.median);
            ctx.strokeStyle = '#cde';
            ctx.beginPath();
            ctx.moveTo(p10, y - 4); ctx.lineTo(p10, y - 10); ctx.lineTo(p90, y - 10); ctx.lineTo(p90, y - 4);
            ctx.moveTo(med, y - 10); ctx.lineTo(med, y + barH);
            ctx.stroke();
            ctx.font = '13px monospace';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#cde';
            ctx.fillText('typical', (p10 + p90) / 2, y - 20);
            // Rule lines and the ends, labelled below.
            ctx.fillStyle = '#9ab';
            // Rule lines win; an end label that would touch one is dropped.
            const spans = [];
            for (const z of meter.zones) {
                if (!(z.from > lo && z.from < hi)) continue;
                const text = z.from + ' in', w = ctx.measureText(text).width, cx = at(z.from);
                ctx.fillText(text, cx, y + barH + 12);
                spans.push([cx - w / 2, cx + w / 2]);
            }
            const clear = (a, b) => spans.every(([s, e]) => b + 6 < s || a - 6 > e);
            const loText = Math.round(lo) + ' in', hiText = Math.round(hi) + ' in';
            const loW = ctx.measureText(loText).width, hiW = ctx.measureText(hiText).width;
            ctx.textAlign = 'left';
            if (clear(x, x + loW)) ctx.fillText(loText, x, y + barH + 12);
            ctx.textAlign = 'right';
            if (clear(x + width - hiW, x + width)) ctx.fillText(hiText, x + width, y + barH + 12);
            ctx.textAlign = 'center';
            // Where this fish falls.
            const fx = at(meter.inches);
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.moveTo(fx, y + barH + 2); ctx.lineTo(fx - 7, y + barH + 13); ctx.lineTo(fx + 7, y + barH + 13);
            ctx.closePath();
            ctx.fill();
            ctx.fillRect(fx - 1, y - 2, 2, barH + 4);
            ctx.font = 'bold 14px monospace';
            ctx.fillText(meter.inches + ' in', fx, y + barH + 26);
            // What the colours mean, for the rules in play.
            const legend = [];
            for (const z of meter.zones) if (z.label) legend.push([colours[z.kind], z.label]);
            if (!legend.length) legend.push([colours.keep, 'any size can be kept']);
            ctx.font = '13px monospace';
            ctx.textAlign = 'left';
            let lx = x;
            for (const [colour, text] of legend) {
                ctx.fillStyle = colour;
                ctx.fillRect(lx, y + barH + 42, 10, 10);
                ctx.fillStyle = '#bcd';
                ctx.fillText(text, lx + 15, y + barH + 47);
                lx += 15 + ctx.measureText(text).width + 22;
            }
            ctx.restore();
        },

        // A popup explaining something new (e.g. a core item when first found).
        renderNoticeOverlay(state) {
            const page = state.pages[state.page] || state.pages[0];
            const notice = {title: page.title, lines: page.lines, sprite: state.sprite};
            const last = state.page >= state.pages.length - 1;
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const lineHeight = 22;
            const panelWidth = 520;
            const panelHeight = 130 + notice.lines.length * lineHeight;
            const panelX = Math.round((canvas.width - panelWidth) / 2);
            const panelY = Math.round((canvas.height - panelHeight) / 2);
            ctx.fillStyle = 'rgba(20,20,40,0.96)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

            const image = notice.sprite ? tileImages[notice.sprite] : null;
            const hasImage = image && image.complete && image.naturalWidth > 0;
            if (hasImage) {
                ctx.save();
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(image, panelX + 24, panelY + 18, 48, 48);
                ctx.restore();
            }
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = '28px monospace';
            ctx.fillStyle = 'yellow';
            ctx.fillText(notice.title, panelX + (hasImage ? 88 : 24), panelY + 42);

            ctx.font = '17px monospace';
            ctx.fillStyle = '#e8e8f0';
            for (let i = 0; i < notice.lines.length; i++) {
                ctx.fillText(notice.lines[i], panelX + 24, panelY + 92 + i * lineHeight);
            }

            ctx.textAlign = 'center';
            ctx.font = '16px monospace';
            ctx.fillStyle = 'lime';
            const pageText = state.pages.length > 1 ? `  (${state.page + 1}/${state.pages.length})` : '';
            ctx.fillText((last ? '[Enter] Got it' : '[Enter] Next') + pageText, canvas.width / 2, panelY + panelHeight - 24);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        },

        // Asleep on the bedroll: the world stays visible (so night can be seen
        // turning to dawn) under a dark band with the clock racing ahead.
        renderSleepOverlay(sleep) {
            const t = Math.min(1, Math.max(0, (Date.now() - sleep.startMs) / sleep.durationMs));
            const fade = Math.min(1, t * 6, (1 - t) * 6);   // dim in, then out at the end
            ctx.fillStyle = `rgba(0,0,0,${0.35 * fade})`;
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const y = canvas.height / 2;
            ctx.fillStyle = `rgba(0,0,0,${0.6 * fade})`;
            ctx.fillRect(0, y - 40, canvas.width, 80);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const dots = '.'.repeat(1 + Math.floor(Date.now() / 400) % 3);
            ctx.font = '28px monospace';
            ctx.fillStyle = `rgba(200,210,255,${fade})`;
            const label = sleep.kind === 'shelter' ? 'Waiting out the storm' : 'Sleeping';
            ctx.fillText(label + dots.padEnd(3, ' '), canvas.width / 2, y - 12);
            ctx.font = '18px monospace';
            ctx.fillStyle = `rgba(255,230,170,${fade})`;
            const healed = sleep.healed > 0 ? `   +${sleep.healed} HP` : '';
            ctx.fillText(Game.Clock.text() + healed, canvas.width / 2, y + 18);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        },

        renderMenuOverlay(gameState, playerEid) {
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const panelWidth = 520;
            const panelHeight = 530;
            const panelX = (canvas.width - panelWidth) / 2;
            const panelY = (canvas.height - panelHeight) / 2;
            const health = Game.ECS.getComponent(playerEid, 'health');
            const stats = Game.ECS.getComponent(playerEid, 'stats');
            const progress = Game.ECS.getComponent(playerEid, 'progress');
            const inventory = Game.ECS.getComponent(playerEid, 'inventory');
            const status = Game.ECS.getComponent(playerEid, 'status');
            const effects = getActiveEffects(status);
            const forestDepth = Game.Forest ? Game.Forest.depth() : 0;
            const area = gameState.area !== 'overworld'
                ? `Floor ${gameState.floor}`
                : (forestDepth > 0 ? (Game.Forest.atShore() ? 'Shore' : `Forest (L${forestDepth})`) : 'Overworld');

            ctx.fillStyle = 'rgba(20,20,40,0.96)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.font = '38px monospace';
            ctx.fillStyle = 'yellow';
            ctx.fillText('MENU', canvas.width / 2, panelY + 22);

            ctx.textAlign = 'left';
            ctx.font = '18px monospace';
            ctx.fillStyle = '#fff';
            const leftX = panelX + 34;
            const rightX = panelX + 286;
            let y = panelY + 98;

            ctx.fillStyle = '#ddd';
            ctx.fillText(`Location: ${area}`, leftX, y);
            ctx.fillText(`Health: ${health ? `${health.hp}/${health.maxHp}` : '-'}`, rightX, y);
            y += 28;

            const levelText = progress ? `${progress.level} (${progress.xp}/${progress.next} XP)` : '-';
            ctx.fillText(`Level: ${levelText}`, leftX, y);
            if (stats) ctx.fillText(`STR: ${stats.strength}`, rightX, y);
            y += 28;

            ctx.fillText(`Turn: ${gameState.turnCount}`, leftX, y);
            if (stats) ctx.fillText(`AGI: ${stats.agility}`, rightX, y);
            y += 28;

            ctx.fillText(`Date: ${Game.Clock.dateText()}`, leftX, y);
            y += 28;

            ctx.fillText(`Time: ${Game.Clock.text()}`, leftX, y);
            Game.HUD.drawMoon(ctx, rightX + 8, y + 9, 8, Game.Clock.moonPhase(), 1);
            ctx.fillText(Game.Clock.moonPhaseName(), rightX + 24, y);
            y += 28;

            ctx.fillText(`Gold: ${gameState.playerGold}`, leftX, y);
            if (stats) ctx.fillText(`ACC: ${stats.accuracy}`, rightX, y);
            y += 28;

            const itemText = inventory ? `${inventory.items.length}/${inventory.capacity}` : '-';
            ctx.fillText(`Inventory: ${itemText}`, leftX, y);
            if (stats) ctx.fillText(`EVA: ${stats.evasion}`, rightX, y);
            y += 34;

            if (Game.Weather) {
                // The weather outside (even when underground: you know what you left).
                const w = Game.Weather.conditions();
                ctx.fillStyle = '#88f';
                ctx.fillText(`WEATHER  ${Game.Weather.label()}`, leftX, y);
                y += 28;
                ctx.fillStyle = '#ddd';
                ctx.fillText(`Temp: ${Math.round(w.temp)}°F`, leftX, y);
                ctx.fillText(`Wind: ${Game.WeatherSim.compass(w.windDir)} ${Math.round(w.wind)} mph`, rightX, y);
                y += 28;
                ctx.fillText(`Dew point: ${Math.round(w.dew)}°F`, leftX, y);
                ctx.fillText(`Humidity: ${Math.round(w.humidity)}%`, rightX, y);
                y += 28;
                ctx.fillText(`Clouds: ${Math.round(w.cover * 100)}%`, leftX, y);
                ctx.fillText(`Pressure: ${Math.round(w.pressure)} hPa`, rightX, y);
                y += 34;
            }

            ctx.fillStyle = '#88f';
            ctx.fillText('STATUS', leftX, y);
            y += 28;

            ctx.fillStyle = effects.length ? '#8f8' : '#aaa';
            ctx.fillText(effects.length ? effects.slice(0, 2).join(' | ') : 'Clear', leftX, y);

            ctx.textAlign = 'center';
            ctx.font = '18px monospace';
            ctx.fillStyle = '#ccc';
            ctx.fillText('ESC: resume    R: restart', canvas.width / 2, panelY + panelHeight - 44);

            ctx.textAlign = 'left';
        },
        
        renderGameOverOverlay(gameState) {
            ctx.fillStyle = 'rgba(20,0,0,0.95)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            const centerX = canvas.width / 2;
            let y = 50;
            
            // Title
            ctx.font = '48px monospace';
            ctx.fillStyle = '#ff6666';
            ctx.textAlign = 'center';
            ctx.fillText('GAME OVER', centerX, y);
            y += 70;
            
            // Death info
            ctx.font = '20px monospace';
            ctx.fillStyle = '#ffaaaa';
            ctx.fillText(`Killed by: ${Game.stats.killedBy}`, centerX, y);
            y += 25;
            ctx.fillText(`Cause: ${Game.stats.deathCause}`, centerX, y);
            y += 50;
            
            // Statistics
            this.renderGameOverStats(centerX, y, gameState);
            
            // Restart instruction
            ctx.font = '24px monospace';
            ctx.fillStyle = '#88ff88';
            ctx.fillText('Press R to restart', centerX, canvas.height - 40);
            
            ctx.textAlign = 'left';
        },
        
        renderGameOverStats(centerX, startY, gameState) {
            // Calculate survival time
            const survivalTime = Game.stats.endTime - Game.stats.startTime;
            const minutes = Math.floor(survivalTime / 60000);
            const seconds = Math.floor((survivalTime % 60000) / 1000);
            
            const lineHeight = 22;
            let y = startY;
            
            // Header
            ctx.font = '18px monospace';
            ctx.fillStyle = 'white';
            ctx.fillText('═══ FINAL STATISTICS ═══', centerX, y);
            y += lineHeight * 1.5;
            
            // Two-column layout
            ctx.textAlign = 'left';
            const leftX = centerX - 180;
            const rightX = centerX + 40;
            
            // Left column
            y = this.renderStatsColumn(leftX, y, lineHeight, [
                { header: 'SURVIVAL', color: '#ffdd88' },
                { text: `Turns Survived: ${gameState.turnCount}` },
                { text: `Time Played: ${minutes}m ${seconds}s` },
                { text: `Floors Descended: ${Game.stats.floorsDescended}` },
                { text: `Deepest Floor: ${Math.abs(gameState.floor)}` },
                { text: `Final Level: ${Game.stats.highestLevel}` },
                { spacing: 10 },
                { header: 'COMBAT', color: '#88ddff' },
                { text: `Enemies Killed: ${Game.stats.enemiesKilled}` },
                { text: `Damage Dealt: ${Game.stats.totalDamageDealt}` },
                { text: `Damage Taken: ${Game.stats.totalDamageTaken}` }
            ]);
            
            // Right column
            this.renderStatsColumn(rightX, startY + lineHeight * 1.5, lineHeight, [
                { header: 'PROGRESSION', color: '#ffdd88' },
                { text: `Total XP Gained: ${Game.stats.totalXpGained}` },
                { text: `Gold Collected: ${Game.stats.goldCollected}` },
                { text: `Final Gold: ${gameState.playerGold}` },
                { spacing: 10 },
                { header: 'ITEMS', color: '#88ff88' },
                { text: `Items Picked Up: ${Game.stats.itemsPickedUp}` },
                { text: `Potions Used: ${Game.stats.potionsUsed}` },
                { text: `Bombs Used: ${Game.stats.bombsUsed}` }
            ]);
        },
        
        renderStatsColumn(x, startY, lineHeight, items) {
            let y = startY;
            
            for (const item of items) {
                if (item.header) {
                    ctx.fillStyle = item.color;
                    ctx.fillText(item.header, x, y);
                    y += lineHeight;
                    ctx.fillStyle = 'white';
                } else if (item.text) {
                    ctx.fillText(item.text, x, y);
                    y += lineHeight;
                } else if (item.spacing) {
                    y += item.spacing;
                }
            }
            
            return y;
        },
        
        // Getters for external access
        getCanvas() { return canvas; },
        getContext() { return ctx; }
    };
})();
