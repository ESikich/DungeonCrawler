// Compare the full-day reference against the last retained sprite, at the
// current minute's light intensity. The returned indices are raster minutes.
module.exports = async function measureShadowChanges(names, lightAt, treeAt, rockAt, opacity, casters) {
    const surface = document.createElement('canvas');
    const ctx = surface.getContext('2d', {willReadFrequently: true});
    const threshold = 6, ground = 128; // display levels (0–255), neutral midtone ground

    const tileSize = Game.config.TILE_SIZE;
    const rockImage = new Image();
    rockImage.src = 'assets/sprites/terrain/rock.png';
    await rockImage.decode();
    surface.width = surface.height = tileSize;
    ctx.drawImage(rockImage, 0, 0, tileSize, tileSize);
    const rockAlpha = ctx.getImageData(0, 0, tileSize, tileSize).data.filter((_, i) => i % 4 === 3);

    // Guaranteed caster coverage at each shadow pixel. Allow the canopy image
    // and its upper shadow to sway in opposite directions for a conservative bound.
    function cover(name, upper) {
        const rock = name === 'rock';
        const alpha = rock ? rockAlpha : Game.TreeArt.shape(name).alpha;
        const size = rock ? tileSize : 32;
        const coverage = new Uint8Array(tileSize * tileSize);
        const reach = rock ? 0 : Math.round(Game.Wind.MAX_SHIFT) + (upper ? Math.round(Game.Wind.MAX_SHIFT * 0.8) : 0);
        for (let y = 0; y < tileSize; y++) for (let x = reach; x < tileSize-reach; x++) {
            let min = 255;
            for (let offset = -reach; offset <= reach; offset++) {
                min = Math.min(min, alpha[Math.floor(y * size/tileSize)*size + Math.floor((x+offset)*size/tileSize)]);
            }
            coverage[y*tileSize+x] = min;
        }
        return {coverage, baseY: Math.round(tileSize * casters[rock ? 'rock' : 'tree'].groundY)};
    }
    function mask(part, caster) {
        if (!part) return null;
        const x = Math.floor(part.left), y = Math.floor(part.top);
        const w = Math.ceil(part.left + part.width) - x, h = Math.ceil(part.top + part.height) - y;
        surface.width = w;
        surface.height = h;
        ctx.drawImage(part.canvas, part.left - x, part.top - y, part.width, part.height);
        const rgba = ctx.getImageData(0, 0, w, h).data, alpha = new Uint8Array(w * h);
        for (let i = 0; i < alpha.length; i++) {
            const tx = x + i % w + Math.round(tileSize/2), ty = y + Math.floor(i/w) + caster.baseY;
            const blocked = tx >= 0 && tx < tileSize && ty >= 0 && ty < tileSize ? caster.coverage[ty*tileSize+tx] : 0;
            alpha[i] = Math.round(rgba[i*4+3] * (1 - blocked/255));
        }
        return {x, y, w, h, alpha};
    }
    function difference(a, b) {
        if (!a && !b) return 0;
        const left = Math.min((a || b).x, (b || a).x), top = Math.min((a || b).y, (b || a).y);
        const endX = Math.max(a ? a.x+a.w : left, b ? b.x+b.w : left);
        const lastRow = new Uint8Array(endX-left);
        let peak = 0;
        for (let y = top; y < Math.max(a ? a.y+a.h : top, b ? b.y+b.h : top); y++) {
            const ay = a && y >= a.y && y < a.y+a.h, by = b && y >= b.y && y < b.y+b.h;
            let leftDelta = 0, upperLeft = 0;
            for (let x = left; x < endX; x++) {
                const av = ay && x >= a.x && x < a.x+a.w ? a.alpha[(y-a.y)*a.w + x-a.x] : 0;
                const bv = by && x >= b.x && x < b.x+b.w ? b.alpha[(y-b.y)*b.w + x-b.x] : 0;
                const delta = Math.abs(av-bv), upper = lastRow[x-left];
                peak = Math.max(peak, delta/2, (delta + leftDelta + upper + upperLeft)/4);
                lastRow[x-left] = delta;
                leftDelta = delta;
                upperLeft = upper;
            }
        }
        return peak;
    }
    const schedule = {day: Game.Clock.day(), tileSize: Game.config.TILE_SIZE, threshold, ground,
        solarNoon: Game.Clock.solarDay().noon, litRanges: [], frames: {}, changes: {}};
    const lights = Array.from({length: 1440}, (_, m) => lightAt(m));
    for (let i = 0; i < lights.length; i++) {
        if (!lights[i].up || lights[i].strength <= 0.01) continue;
        const last = schedule.litRanges.at(-1);
        if (last && last.end === i && last.source === lights[i].source) last.end++;
        else schedule.litRanges.push({source: lights[i].source, start:i, end:i+1});
    }
    for (const name of [...names, 'rock']) {
        const lowerCover = cover(name, false), upperCover = cover(name, true);
        const frames = schedule.frames[name] = Array(1440).fill(-1);
        const changes = schedule.changes[name] = [];
        const firstMinute = new Map();
        let retained, selected, candidateSprite, candidate, previous, diff;
        for (const {start, end} of schedule.litRanges) {
            retained = null;
            for (let minute = start; minute < end; minute++) {
                const light = lights[minute];
                const sprite = name === 'rock' ? rockAt('rock', light) : treeAt(name, light);
                if (!firstMinute.has(sprite)) firstMinute.set(sprite, minute);
                if (candidateSprite !== sprite) {
                    candidate = name === 'rock' ? [mask(sprite, lowerCover)] :
                        [mask(sprite.lower, lowerCover), mask(sprite.upper, upperCover)];
                    candidateSprite = sprite;
                    previous = null;
                }
                if (previous !== retained || !retained) {
                    // For integer canopy sway, the sum of per-layer peak errors
                    // bounds the error in their source-over composite at every offset.
                    diff = retained ? candidate.reduce((sum, part, i) => sum + difference(part, retained[i]), 0) : Infinity;
                    previous = retained;
                }
                if (!retained || diff * Math.min(1, opacity * light.strength) * ground / 255 >= threshold) {
                    retained = candidate;
                    selected = firstMinute.get(sprite);
                    changes.push(minute);
                }
                frames[minute] = selected;
            }
        }
    }
    return schedule;
};
