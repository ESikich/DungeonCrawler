// Data and rule checks for the offline terrain experiment. Uses the game's
// generator, tile factories and movement rules in the same VM as the smoke suite.
const fs = require('node:fs');
const {run} = require('../../tests/harness');
const Game = run('Game');
const gen = Game.OverworldGen;
const {kinds, encode, decode, assess} = require('./terrain-rules')(Game);

function benchmarkSection(index, seed) {
    const choices = [];
    for (let y = -4; y <= 4; y++) {
        for (let x = -4; x <= 4; x++) {
            if (x === 0 && y === 0) continue;
            // Include enough cave maps to measure access on the held-out set.
            if (index % 2 === 0 || gen.sectionHasDungeon({x, y})) choices.push({x, y});
        }
    }
    return choices[seed % choices.length] || {x: 1, y: 0};
}

function sectionAt(index, location) {
    // An odd multiplier permutes the 32-bit world indices into distinct seeds.
    const seed = (Math.imul(index + 1, 2654435761) + 731) >>> 0;
    Game.world.overworldSeed = seed;
    const section = location ?? benchmarkSection(index, seed);
    const {grid, entrance} = gen.generateOverworldSection(section);
    gen.matchOverworldSeams(grid, section);
    return {seed, section, grid, entrance};
}

const [command, first, count] = process.argv.slice(2);
if (command === 'data' || command === 'training-data' || command === 'board-data') {
    const requests = command === 'board-data' ? JSON.parse(fs.readFileSync(0, 'utf8'))
        : Array.from({length: Number(count)}, (_, n) => ({index: Number(first) + n}));
    const rows = requests.map(({index, section: location}) => {
        let built = sectionAt(index, location);
        if (command === 'training-data') {
            // Keep the seed in its training split. Try another section if its terrain fails.
            for (let attempt = 0; !assess(built.grid, built.entrance).pass; attempt++) {
                if (attempt === 64) throw Error('Unable to find a valid training section');
                built = sectionAt(index, {x: (built.seed % 31) - 25 + attempt % 8,
                    y: ((built.seed >>> 12) % 31) - 25 + Math.floor(attempt / 8)});
            }
        }
        const {seed, section, grid, entrance} = built;
        return {index, seed, section, terrain: encode(grid), entrance};
    });
    process.stdout.write(JSON.stringify({kinds, rows}));
} else if (command === 'constrain') {
    const accepted = JSON.parse(fs.readFileSync(0, 'utf8')).map(({index, section, prediction}) => {
        const {grid, entrance} = sectionAt(index, section);
        let candidate = prediction ? decode(prediction, grid) : grid;
        if (prediction) {
            gen.cleanupTinyWater(candidate);
            candidate = decode(encode(candidate), grid);
        }
        const check = assess(candidate, entrance);
        return check.pass && check.hasLand ? encode(candidate) : null;
    });
    process.stdout.write(JSON.stringify(accepted));
} else if (command === 'score') {
    const results = JSON.parse(fs.readFileSync(0, 'utf8')).map(({index, section, predictions}) => {
        const {grid, entrance} = sectionAt(index, section);
        const scores = {source: assess(grid, entrance)};
        for (const [name, ids] of Object.entries(predictions)) {
            scores[name] = assess(decode(ids, grid), entrance);
        }
        return scores;
    });
    process.stdout.write(JSON.stringify(results));
} else {
    throw new Error('Expected data FIRST COUNT, board-data or score');
}
