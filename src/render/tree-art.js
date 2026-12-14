/** =========================
 *  Tree art: the seasonal tree sprites, drawn from Game.FoliageArt for each
 *  tree's state (Game.Foliage), where falling leaves start from, and each
 *  leaf stage's shape for the shadows (Game.Shadows).
 *  ========================= */

Game.TreeArt = (function() {
    'use strict';
    const {clamp} = Game.Util;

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
        if (treeArt.ready) return;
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
        if (day === null || !grid) return null;
        const genes = Game.Foliage.treeAt(grid, x, y);
        if (!genes) return null;
        return {genes, state: Game.Foliage.state(day, genes)};
    }

    // Falling leaves start from a leaf pixel of the tree's sprite as drawn, in
    // its colour, and fall in proportion to how much leaf the sprite shows
    // (relative to the full sprite; a summer tree counts as full), times how
    // fast the tree is dropping them. A sprite with no leaves drops none.
    function canopyLeaves(state, sprite) {
        if (!treeArt.ready) return null;
        if (state.summer) return {rate:1, leaves:Game.FoliageArt.summerLeaves};
        return {rate:state.leafRate * sprite.leafCover / treeArt.fullCover, leaves:sprite.leaves};
    }

    function leafSource(day) {
        if (day === null || !treeArt.ready || !Game.FoliageArt.summerLeaves) return null;
        const summer = {rate:1, leaves:Game.FoliageArt.summerLeaves};
        return (grid, x, y) => {
            const look = treeLook(grid, x, y, day);
            if (!look) return null;
            if (look.state.summer) return summer;
            return canopyLeaves(look.state, fallTreeSprite(look.state, look.genes));
        };
    }

    function foliageDay() {
        return Game.Areas.outdoors() ? Game.Foliage.today() : null;
    }

    // Each leaf stage's shape (opacity, and which pixels are leaf), for
    // shadows cast from the sprite (see Game.Shadows).
    const treeShapes = {};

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

    return {
        /** Decode the art (once, when the renderer starts). */
        prepare: prepareTreeArt,
        isReady() { return treeArt.ready; },
        sprite: fallTreeSprite,
        look: treeLook,
        leafSource,
        canopyLeaves,
        /** The shape of leaf stage `name` ('summer', 'fall0'...'fall3'), or null. */
        shape(name) { return treeShapes[name] || null; },
        /** The day the trees are drawn for: today outdoors, null elsewhere. */
        today: foliageDay
    };
})();
