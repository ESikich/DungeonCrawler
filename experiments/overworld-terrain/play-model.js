// Run the live PyTorch snapshot on the same sparse sketch the board uses.
// Tensors are channel-first, with zero padding and ReLU between convolutions.
function terrainLogits(input, layers, width, height) {
    const size = width * height;
    for (const [index, layer] of layers.entries()) {
        const {kernel, dilation, inputs, weights, bias} = layer;
        const output = new Float32Array(bias.length * size);
        const pad = Math.floor(kernel / 2) * dilation;
        let weight = 0;
        for (let out = 0; out < bias.length; out++) {
            const channel = out * size;
            output.fill(bias[out], channel, channel + size);
            for (let inc = 0; inc < inputs; inc++) {
                for (let ky = 0; ky < kernel; ky++) {
                    const dy = ky * dilation - pad;
                    for (let kx = 0; kx < kernel; kx++) {
                        const dx = kx * dilation - pad, factor = weights[weight++];
                        const left = Math.max(0, -dx), right = Math.min(width, width - dx);
                        for (let y = Math.max(0, -dy); y < Math.min(height, height - dy); y++) {
                            const dst = channel + y * width, src = inc * size + (y + dy) * width + dx;
                            for (let x = left; x < right; x++) output[dst + x] += input[src + x] * factor;
                        }
                    }
                }
            }
        }
        if (index < layers.length - 1) {
            for (let i = 0; i < output.length; i++) output[i] = Math.max(0, output[i]);
        }
        input = output;
    }
    return input;
}

// The browser counterpart of spatial_sample in continuous.py. Draw terrain classes
// from the CNN with nearby cells sharing some of the same random variation.
function spatialSample(logits, w, h, random) {
    const size = w * h, stride = w + 2;
    const white = new Float32Array(stride * (h + 2));
    const best = new Float32Array(size).fill(-Infinity), tiles = new Uint8Array(size);
    for (let channel = 0; channel < logits.length / size; channel++) {
        for (let i = 0; i < white.length; i += 2) {
            const radius = Math.sqrt(-2 * Math.log(1 - random())), angle = 2 * Math.PI * random();
            white[i] = radius * Math.cos(angle);
            if (i + 1 < white.length) white[i + 1] = radius * Math.sin(angle);
        }
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const p = y * stride + x, q = p + stride, r = q + stride, i = y * w + x;
            const z = (white[p] + 2 * white[p+1] + white[p+2] +
                2 * (white[q] + 2 * white[q+1] + white[q+2]) +
                white[r] + 2 * white[r+1] + white[r+2]) / 6;
            const noise = -Math.log(Math.log1p(Math.exp(-(1.5976 * z + .07056 * z**3))));
            const score = logits[channel * size + i] + noise;
            if (score > best[i]) { best[i] = score; tiles[i] = channel; }
        }
    }
    return tiles;
}

function modelTerrain(snapshot) {
    const rules = terrainRules(Game);
    if (snapshot.kinds.join() !== rules.kinds.join()) throw Error('Model terrain classes differ from the game.');
    const bridge = rules.kinds.indexOf('bridge'), spacing = snapshot.spacing, offset = Math.floor(spacing / 2);
    const layers = snapshot.layers.map(layer => ({...layer,
        weights: new Float32Array(Uint8Array.from(atob(layer.weights), c => c.charCodeAt(0)).buffer)}));
    return (grid, entrance, section) => {
        const ids = rules.encode(grid), h = grid.length, w = grid[0].length, size = h * w;
        const input = new Float32Array(size * rules.kinds.length), hidden = [];
        const pinned = [];
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const id = ids[y][x], i = y * w + x;
                if (!x || !y || x === w - 1 || y === h - 1 || id >= bridge ||
                    (snapshot.layoutContext && [ids[y-1][x], ids[y+1][x], ids[y][x-1], ids[y][x+1]].includes(bridge)) ||
                    (x % spacing === offset && y % spacing === offset) ||
                    (entrance && Math.abs(x - entrance.x) <= 1 && Math.abs(y - entrance.y) <= 1)) {
                    input[id * size + i] = 1;
                    pinned.push({x, y});
                } else hidden.push({x, y, i});
            }
        }
        function distribution(logits, cell) {
            const scores = Array.from({length: bridge}, (_, k) => logits[k * size + cell.i]);
            const peak = Math.max(...scores);
            let sum = 0;
            return scores.map(score => (sum += Math.exp(score - peak)));
        }
        const logits = terrainLogits(input, layers, w, h);
        for (const cell of hidden) {
            if (!snapshot.layoutContext) cell.cumulative = distribution(logits, cell);
            cell.nearBridge = grid.slice(cell.y - 1, cell.y + 2).some(row =>
                row.slice(cell.x - 1, cell.x + 2).some(tile => tile.kind === 'bridge'));
        }
        let seed = Game.world.overworldSeed ^ Math.imul(section.x, 73856093) ^ Math.imul(section.y, 19349663);
        function random() {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed / 2 ** 32;
        }
        function draw(cumulative) {
            const roll = random() * cumulative[bridge - 1];
            return cumulative.findIndex(limit => roll < limit);
        }
        for (let attempt = 0; attempt < 24; attempt++) {
            const predicted = ids.map(row => row.slice());
            let rest = hidden, second;
            if (snapshot.layoutContext) {
                const partial = input.slice();
                const phaseX = Math.floor(random() * 2), phaseY = Math.floor(random() * 2);
                const first = spatialSample(logits, w, h, random);
                rest = [];
                for (const cell of hidden) {
                    const {x, y, i} = cell;
                    const keepBank = attempt >= 12 && cell.nearBridge;
                    if (keepBank || (x % 2 === phaseX && y % 2 === phaseY)) {
                        if (!keepBank) predicted[y][x] = first[i];
                        partial[predicted[y][x] * size + i] = 1;
                    } else rest.push(cell);
                }
                second = spatialSample(terrainLogits(partial, layers, w, h), w, h, random);
            }
            for (const cell of rest) {
                // Fixed coordinates cannot be redrawn. On later tries retain the two bridge banks.
                if (attempt >= 12 && cell.nearBridge) continue;
                predicted[cell.y][cell.x] = second ? second[cell.i] : draw(cell.cumulative);
            }
            let candidate = rules.decode(predicted, grid);
            Game.OverworldGen.cleanupTinyWater(candidate);
            const clean = rules.encode(candidate);
            if (pinned.some(({x, y}) => clean[y][x] !== ids[y][x])) continue;
            candidate = rules.decode(clean, grid);
            const check = rules.assess(candidate, entrance);
            if (check.pass && check.hasLand) {
                candidate.place = {...grid.place, modelStep: snapshot.step};
                return candidate;
            }
        }
        return null;
    };
}

if (typeof module !== 'undefined') module.exports = {terrainLogits};
if (typeof window !== 'undefined') {
    Game.Save.useStore(null);
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'Model playtest');
    dialog.textContent = 'Loading the current terrain model…';
    dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.addEventListener('keydown', event => event.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
    window.addEventListener('DOMContentLoaded', async () => {
        try {
            const response = await fetch('/board', {method: 'POST', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({action: 'play-model'})});
            if (!response.ok) throw Error(await response.text());
            const snapshot = await response.json();
            Game.OverworldGen.completeTerrain = modelTerrain(snapshot);
            Game.Controller.initGame();
            Game.Events.on('world.slid', ({toGrid}) => {
                if (Game.Areas.where() === 'overworld' && toGrid.place?.modelStep === undefined)
                    Game.MessageSystem.add('Using game terrain here. No neural layout passed for this section.');
            });
            document.title = 'Terrain playtest · Update ' + snapshot.step;
            Game.MessageSystem.add('Playing terrain model from update ' + snapshot.step + '.');
            dialog.close();
            document.getElementById('gameCanvas').focus();
        } catch (error) {
            dialog.textContent = 'Could not start the terrain playtest. ' + error.message + ' ';
            const retry = document.createElement('button');
            retry.textContent = 'Try again';
            retry.onclick = () => location.reload();
            dialog.append(retry);
        }
    }, {once: true});
}
