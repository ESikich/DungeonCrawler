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
                    (x % spacing === offset && y % spacing === offset) ||
                    (entrance && Math.abs(x - entrance.x) <= 1 && Math.abs(y - entrance.y) <= 1)) {
                    input[id * size + i] = 1;
                    pinned.push({x, y});
                } else hidden.push({x, y, i});
            }
        }
        const logits = terrainLogits(input, layers, w, h);
        for (const cell of hidden) {
            const scores = Array.from({length: bridge}, (_, k) => logits[k * size + cell.i]);
            const peak = Math.max(...scores);
            let sum = 0;
            cell.cumulative = scores.map(score => (sum += Math.exp(score - peak)));
            cell.nearBridge = grid.slice(cell.y - 1, cell.y + 2).some(row =>
                row.slice(cell.x - 1, cell.x + 2).some(tile => tile.kind === 'bridge'));
        }
        let seed = Game.world.overworldSeed ^ Math.imul(section.x, 73856093) ^ Math.imul(section.y, 19349663);
        for (let attempt = 0; attempt < 24; attempt++) {
            const predicted = ids.map(row => row.slice());
            for (const {x, y, cumulative, nearBridge} of hidden) {
                // Fixed coordinates cannot be redrawn. On later tries retain the two bridge banks.
                if (attempt >= 12 && nearBridge) continue;
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                const roll = seed / 2 ** 32 * cumulative[bridge - 1];
                predicted[y][x] = cumulative.findIndex(limit => roll < limit);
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
