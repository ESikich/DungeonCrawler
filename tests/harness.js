// The headless game the smoke tests share: the game's scripts (those that
// don't need a real page; see scripts/manifest.js) loaded once into one Node
// vm context, with stand-ins for the renderer and input. Tests run code in
// it with run() and check results with assert().
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {smokeScripts} = require('../scripts/manifest');

const rootDir = path.resolve(__dirname, '..');

const context = vm.createContext({
    console,
    structuredClone,    // (the saved game's stand-in store copies as IndexedDB does)
    setTimeout,
    clearTimeout,
    navigator: {userAgent: 'node-smoke-test'},
    window: {},
    document: {
        addEventListener() {},
        getElementById() { return null; },
        createElement() { return {}; }
    },
    alert(message) {
        throw new Error(message);
    },
    requestAnimationFrame() {
        return 0;
    },
    cancelAnimationFrame() {}
});

function run(code) {
    return vm.runInContext(code, context);
}

function loadScript(file) {
    const source = fs.readFileSync(path.join(rootDir, file), 'utf8');
    vm.runInContext(source, context, {filename: file});
}

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

function initializeSession() {
    run(`
        Game.Controller.init({
            canvasId: 'smokeCanvas',
            renderer: fakeRenderer,
            inputHandler: fakeInput
        });
        Game.Controller.initGame();
    `);
}

for (const script of smokeScripts) {
    loadScript(script);
}

run(`
    globalThis.cottageDoor = () => {
        const grid = Game.world.grid;
        const y = grid.findIndex(row => row.some(tile => tile.kind === 'cottageDoor'));
        return {x:grid[y].findIndex(tile => tile.kind === 'cottageDoor'),y};
    };
    globalThis.fakeRenderer = {
        init() { return true; },
        render() {}
    };
    globalThis.fakeInput = {
        setup() {}
    };
`);

module.exports = {run, assert, rootDir, initializeSession};
