// Isolated game renderer shared by the four cards. No player, HUD or game loop.
Game.state = Game.freshState();
Game.world = Game.freshWorld();
Game.stats = Game.freshStats();
Game.state.timeMinutes = 12 * 60;
Game.Renderer.init('surface');
const boardArtReady = Promise.all(['tree', 'rock', 'sand', 'bridge', 'bridgeVertical', 'overworld-cave',
    'tall-grass', 'woodland-fern', 'starter-cottage'].map(name => {
    const image = new Image();
    image.src = '/assets/sprites/terrain/' + name + '.png';
    return image.decode();
}));

const rules = terrainRules(Game);
const surface = document.getElementById('surface');
const crtCanvas = document.createElement('canvas');
crtCanvas.width = surface.width;
crtCanvas.height = surface.height;
let crt;
try {
    crt = new CRTShader(crtCanvas);
    if (crt.gl) {
        crt.setOutdoors(true);
        crt.settings.blur = Game.Display?.settings.blur ?? crt.settings.blur;
        crt.scanLines = CRTShader.scanlineCount(surface.height, 1);
    }
} catch (error) { console.warn('Using canvas CRT fallback', error); }

function copyScreen(target) {
    target.width = surface.width;
    target.height = surface.height;
    const ctx = target.getContext('2d');
    if (crt?.gl && !crt.gl.isContextLost() && crt.render(surface)) {
        ctx.drawImage(crtCanvas, 0, 0);
        target.dataset.crt = 'webgl';
        return;
    }
    const {width, height} = surface;
    ctx.fillStyle = '#090909';
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, width, height, 25);
    ctx.clip();
    ctx.filter = 'blur(1px) brightness(1.08) saturate(1.12)';
    ctx.drawImage(surface, 0, 0);
    ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0, 0, 0, .15)';
    for (let y = 0; y < height; y += 3) ctx.fillRect(0, y, width, 1);
    const shade = ctx.createRadialGradient(width/2, height/2, height/3, width/2, height/2, width*.6);
    shade.addColorStop(0, 'transparent');
    shade.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    target.dataset.crt = 'canvas';
}

const originals = new Map();
function orientGrid(grid, entrance, cottage, section, flipX, flipY) {
    if (!flipX && !flipY) return cottage ? Game.Cottage.withExterior(grid, cottage.left, cottage.top) : grid;
    const rows = flipY ? grid.slice().reverse() : grid;
    const oriented = rows.map(row => flipX ? row.slice().reverse() : row.slice());
    oriented.place = grid.place;
    let door = entrance;
    if (entrance) {
        const x = flipX ? grid[0].length - 1 - entrance.x : entrance.x;
        const y = flipY ? grid.length - 1 - entrance.y : entrance.y;
        door = {x, y};
        // Move the cave's 3x3 footprint as one sprite, with its opening facing down.
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                oriented[y + dy][x + dx] = grid[entrance.y + dy][entrance.x + dx];
            }
        }
        if (flipY && !rules.assess(oriented, {x, y}).pass) {
            return orientGrid(grid, entrance, cottage, section, flipX, false);
        }
    }
    if (cottage) {
        const left = flipX ? grid[0].length - 3 - cottage.left : cottage.left;
        const top = flipY ? grid.length - 3 - cottage.top : cottage.top;
        // The front door stays on the south side. A reflected doorstep can face water.
        if (flipY && !rules.cottageSite(oriented, door, section, {left, top})) {
            return orientGrid(grid, entrance, cottage, section, flipX, false);
        }
        return Game.Cottage.withExterior(oriented, left, top);
    }
    return oriented;
}

function checkedGrid(card) {
    const gen = Game.OverworldGen;
    Game.world.overworldSeed = card.seed;
    Game.world.overworldSection = card.section;
    const key = [card.seed, card.section.x, card.section.y].join('/');
    let original = originals.get(key);
    if (!original) {
        original = gen.generateOverworldSection(card.section);
        gen.matchOverworldSeams(original.grid, card.section);
        if (originals.size >= 32) originals.delete(originals.keys().next().value);
        originals.set(key, original);
    }
    const ids = card.tiles.match(/.{25}/g).map(row => Array.from(row, Number));
    const grid = rules.decode(ids, original.grid);
    const check = rules.assess(grid, original.entrance);
    if (!check.pass || !check.hasLand) return null;
    // The deal UUID keeps the tile orientation stable across redraws and reloads.
    const bits = typeof card.id === 'string' ? parseInt(card.id.slice(-1), 16) : 0;
    return orientGrid(grid, original.entrance, card.cottage, card.section, bits & 1, bits & 2);
}

window.drawCheckedMap = (card, target) => {
    const grid = checkedGrid(card);
    if (!grid) {
        target.getContext('2d').clearRect(0, 0, target.width, target.height);
        return false;
    }
    Game.Renderer.renderOverworldPreview(grid);
    copyScreen(target);
    return true;
};
window.paintBoardMap = async (card, target) => {
    await boardArtReady;
    if (!window.drawCheckedMap(card, target)) throw Error('Map failed terrain checks.');
};
window.mapArtReady = boardArtReady;
