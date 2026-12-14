// Builds src/render/foliage-art.js from assets/source/foliage/treeFall.png.
//
// The sheet has 4 leaf stages (columns: full, 2/3, 1/3, bare) in 5 colours
// (rows: gold, amber, orange, scarlet, crimson). Every leaf pixel is one of
// the 16 steps of its row's ramp (Game.Foliage.SOURCE_RAMPS), at the same
// place in every row, so the sheet comes apart into, per stage:
//   index  - ramp step of each leaf pixel (255 = not a leaf)
//   alpha  - its opacity
//   branch - everything else (trunk, branches), RGBA
// The game repaints leaves with any ramp. It also lists the summer tree's
// (assets/sprites/terrain/tree.png) leaf pixels, so falling leaves can start from them.
// Decoding here, not in the browser,
// keeps semi-transparent pixels exact (a canvas premultiplies alpha, and
// reading pixels back shifts their colours) and works from file:// too.
//
//   node scripts/build-foliage-art.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const rootDir = path.resolve(__dirname, '..');
const SHEET = path.join(rootDir, 'assets', 'source', 'foliage', 'treeFall.png');
const SUMMER = path.join(rootDir, 'assets', 'sprites', 'terrain', 'tree.png');
const OUT = path.join(rootDir, 'src/render/foliage-art.js');
const ROWS = ['gold', 'amber', 'orange', 'scarlet', 'crimson'];
const SIZE = 32;

/** Decode an 8-bit RGBA, non-interlaced PNG. */
function decodePng(buf) {
    let pos = 8, width = 0, height = 0;
    const idat = [];
    while (pos < buf.length) {
        const len = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        const data = buf.subarray(pos + 8, pos + 8 + len);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error('expected 8-bit RGBA, non-interlaced');
        } else if (type === 'IDAT') {
            idat.push(data);
        }
        pos += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const stride = width * 4;
    const px = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)];
        for (let x = 0; x < stride; x++) {
            const v = raw[y * (stride + 1) + 1 + x];
            const a = x >= 4 ? px[y * stride + x - 4] : 0;
            const b = y > 0 ? px[(y - 1) * stride + x] : 0;
            const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0;
            let p;
            switch (filter) {
                case 0: p = v; break;
                case 1: p = v + a; break;
                case 2: p = v + b; break;
                case 3: p = v + ((a + b) >> 1); break;
                case 4: {
                    const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c);
                    p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
                    break;
                }
                default: throw new Error('bad PNG filter ' + filter);
            }
            px[y * stride + x] = p & 255;
        }
    }
    return {width, height, px};
}

const context = vm.createContext({console, navigator: {}, window: {}, document: {addEventListener() {}, getElementById() { return null; }, createElement() { return {}; }}});
for (const file of ['src/core/globals.js', 'src/core/utils.js', 'src/core/clock.js', 'src/world/astro.js', 'src/world/climate.js', 'src/world/foliage.js']) {
    vm.runInContext(fs.readFileSync(path.join(rootDir, file), 'utf8'), context, {filename: file});
}
const RAMPS = vm.runInContext('Game.Foliage.SOURCE_RAMPS', context);
const lookup = ROWS.map(name => new Map(RAMPS[name].map((c, i) => [c.join(','), i])));

const {width, px} = decodePng(fs.readFileSync(SHEET));
const at = (x, y) => (y * width + x) * 4;
const stages = [];
let leaves = 0, mismatched = 0;
for (let stage = 0; stage < 4; stage++) {
    const index = Buffer.alloc(SIZE * SIZE, 255);
    const alpha = Buffer.alloc(SIZE * SIZE);
    const branch = Buffer.alloc(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            const p = at(stage * SIZE + x, y);
            if (!px[p + 3]) continue;
            // A leaf matches its row's ramp in every row; check them all, so a
            // pixel that happens to be off in one row is still caught.
            let found = -1, rowsMatched = 0;
            for (let r = 0; r < ROWS.length; r++) {
                const q = at(stage * SIZE + x, r * SIZE + y);
                const i = lookup[r].get(px[q] + ',' + px[q + 1] + ',' + px[q + 2]);
                if (i !== undefined && px[q + 3]) {
                    rowsMatched++;
                    if (found < 0) found = i;
                }
            }
            const o = y * SIZE + x;
            if (found >= 0) {
                index[o] = found;
                alpha[o] = px[p + 3];
                leaves++;
                if (rowsMatched < ROWS.length) mismatched++;
            } else {
                branch.set(px.subarray(p, p + 4), o * 4);
            }
        }
    }
    stages.push({index: index.toString('base64'), alpha: alpha.toString('base64'), branch: branch.toString('base64')});
}

// The summer tree's canopy: green, opaque, mid-to-light pixels (the dark ones
// are outline and shadow), as [x, y, r, g, b].
const summer = decodePng(fs.readFileSync(SUMMER));
const summerLeaves = [];
// Its shape, for shadows: opacity, and which pixels are leaves (1) or wood (0).
const summerAlpha = Buffer.alloc(SIZE * SIZE), summerLeaf = Buffer.alloc(SIZE * SIZE);
for (let y = 0; y < summer.height; y++) {
    for (let x = 0; x < summer.width; x++) {
        const p = (y * summer.width + x) * 4;
        const [r, g, b, a] = summer.px.subarray(p, p + 4);
        summerAlpha[y * SIZE + x] = a;
        summerLeaf[y * SIZE + x] = a && g > r && g >= b ? 1 : 0;
        if (a === 255 && g > r && g >= b && r + g + b >= 190) summerLeaves.push([x, y, r, g, b]);
    }
}

const source = `// Generated by scripts/build-foliage-art.js from assets/source/foliage/treeFall.png. Do not edit.
// Leaf index maps, opacity and branch layers for the 4 fall leaf stages
// (full, 2/3, 1/3, bare), 32x32 each, base64, and the summer tree's leaf
// pixels [x, y, r, g, b] and shape (opacity, leaf or wood). See that script
// for the format.
Game.FoliageArt = {
    size: ${SIZE},
    summerLeaves: ${JSON.stringify(summerLeaves)},
    summerShape: {alpha: '${summerAlpha.toString('base64')}', leaf: '${summerLeaf.toString('base64')}'},
    stages: ${JSON.stringify(stages, null, 4).replace(/\n/g, '\n    ')}
};
`;
fs.writeFileSync(OUT, source);
console.log(`wrote ${path.relative(rootDir, OUT)}: ${leaves} leaf pixels (${mismatched} matched in only some rows), ${summerLeaves.length} summer leaf pixels`);
