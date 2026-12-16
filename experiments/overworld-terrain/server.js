// Local monitor for the offline trainer. The bundled run is available on first launch.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {randomInt} = require('node:crypto');
const {spawn} = require('node:child_process');

const port = Number(process.env.PORT || 8092);
const output = path.resolve(__dirname, '../../perf-results/overworld-terrain');
fs.mkdirSync(output, {recursive: true});
const initialDir = process.argv[2] ? path.resolve(process.argv[2]) : __dirname;
let stateFile = path.join(initialDir, 'run.json');
let checkpoint = path.join(initialDir, 'terrain.pt');
let checkpointWorlds = JSON.parse(fs.readFileSync(stateFile, 'utf8')).trainWorlds;
let running = false;
let issue = '';
let action = '';
let searching = false;

const parameters = {
    spacing: ['--spacing', 2, 8, true], forest: ['--forest-bias', -2, 2],
    water: ['--water-bias', -2, 2], rock: ['--rock-bias', -2, 2],
    testWorlds: ['--test-worlds', 1, 256, true], testStart: ['--test-start', 0, 2 ** 32 - 256, true],
    epochs: ['--epochs', 1, 150, true], trainWorlds: ['--train-worlds', 8, 2048, true],
    bridgeWeight: ['--bridge-weight', 0, 20], waterPenalty: ['--water-penalty', 0, 20],
    learningRate: ['--learning-rate', 0.0001, 0.01]
};

function argumentsFor(mode, settings) {
    if (!settings || Array.isArray(settings) || typeof settings !== 'object') throw Error('Expected run settings.');
    const first = settings.testStart ?? randomInt(4096, 2000000000);
    const options = {testWorlds: mode === 'sample' ? 16 : 128, ...settings, testStart: first};
    const args = [];
    for (const [key, value] of Object.entries(options)) {
        if (!Object.hasOwn(parameters, key)) throw Error('Unknown control: ' + key);
        const [flag, min, max, integer] = parameters[key];
        if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
            throw Error(key + ' must be ' + (integer ? 'a whole number ' : '') + 'between ' + min + ' and ' + max + '.');
        args.push(flag, String(value));
    }
    if (first < (mode === 'sample' ? checkpointWorlds : settings.trainWorlds ?? 512))
        throw Error('These worlds overlap the training split. Choose fresh worlds or fewer training worlds.');
    return args;
}

function launch(mode, settings) {
    const options = argumentsFor(mode, settings);
    const dir = fs.mkdtempSync(path.join(output, 'run-'));
    const report = path.join(dir, 'run.json');
    const previous = stateFile;
    const weights = mode === 'train' ? path.join(dir, 'terrain.pt') : checkpoint;
    stateFile = report;
    issue = '';
    running = true;
    action = mode === 'train' ? 'Starting training' : 'Generating samples';
    const args = [path.join(__dirname, 'train.py'), '--dashboard-state', report, '--checkpoint', weights,
        ...options];
    if (mode === 'sample') args.push('--evaluate');
    const job = spawn(process.env.TERRAIN_PYTHON || 'python', args, {windowsHide: true, stdio: ['ignore', 'ignore', 'pipe']});
    let error = '';
    job.stderr.on('data', chunk => { error = (error + chunk).slice(-2000); });
    job.on('error', err => { error = err.message; });
    job.on('close', code => {
        running = false;
        if (code === 0) {
            checkpoint = weights;
            if (mode === 'train') checkpointWorlds = settings.trainWorlds ?? 512;
        }
        else {
            issue = error.trim() || 'Trainer exited with code ' + code;
            stateFile = previous;
        }
    });
}

function findSimilar(settings) {
    const {likes, ...controls} = settings;
    if (!Array.isArray(likes) || !likes.length || likes.length > 128 || !likes.every(item =>
        item && Number.isInteger(item.seed) && item.seed >= 0 && item.seed < 2 ** 32 &&
        typeof item.tiles === 'string' && /^[0-7]{425}$/.test(item.tiles)))
        throw Error('Choose between 1 and 128 overworld maps to search from.');
    for (const key of ['spacing', 'forest', 'water', 'rock']) {
        const [, min, max, integer] = parameters[key], value = controls[key];
        if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
            throw Error('Invalid search setting: ' + key);
    }
    const first = randomInt(Math.max(4096, checkpointWorlds), 2000000000);
    return new Promise((resolve, reject) => {
        const job = spawn(process.env.TERRAIN_PYTHON || 'python', [path.join(__dirname, 'similar.py'), checkpoint, String(first)],
            {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
        let result = '', error = '';
        job.stdout.on('data', chunk => { result += chunk; });
        job.stderr.on('data', chunk => { error = (error + chunk).slice(-2000); });
        job.once('error', reject);
        job.stdin.on('error', reject);
        job.once('close', code => code === 0 ? resolve(result) : reject(Error(error || 'Search failed.')));
        job.stdin.end(JSON.stringify(settings));
    });
}

const files = {'/': ['dashboard.html', 'text/html'], '/dashboard.js': ['dashboard.js', 'application/javascript'],
    '/board.js': ['board.js', 'application/javascript'], '/board-render.js': ['board-render.js', 'application/javascript'],
    '/dashboard.css': ['dashboard.css', 'text/css']};
const boardRoutes = require('./board-server')(port, () => checkpoint,
    process.env.TERRAIN_BOARD_DIR || path.join(output, 'continuous-' + port));
http.createServer(async (req, res) => {
    if (await boardRoutes(req, res)) return;
    const send = (status, type, body) => {
        res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'});
        res.end(body);
    };
    if (req.method === 'GET' && Object.hasOwn(files, req.url)) {
        const [file, type] = files[req.url];
        return send(200, type, fs.readFileSync(path.join(__dirname, file)));
    }
    if (req.method === 'GET' && req.url === '/state') {
        const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
        return send(200, 'application/json', JSON.stringify({state, running, searching, issue, action, run: stateFile ===
            path.join(__dirname, 'run.json') ? 'recorded' : path.basename(path.dirname(stateFile))}));
    }
    if (req.method === 'POST' && ['/train', '/sample', '/similar'].includes(req.url)) {
        // Training is a local action initiated by this page.
        if (!['http://127.0.0.1:' + port, 'http://localhost:' + port].includes(req.headers.origin))
            return send(403, 'text/plain', 'Open the local dashboard to start a run.');
        const similar = req.url === '/similar';
        if (running || searching) return send(409, 'text/plain', 'A run or map search is already in progress.');
        try {
            let body = '';
            for await (const chunk of req) {
                if (body.length + chunk.length > (similar ? 98304 : 4096)) return send(413, 'text/plain', 'Run settings are too large.');
                body += chunk.toString('utf8');
            }
            if (running || searching) return send(409, 'text/plain', 'A run or map search is already in progress.');
            const settings = body ? JSON.parse(body) : {};
            if (similar) {
                searching = true;
                try { return send(200, 'application/json', await findSimilar(settings)); }
                finally { searching = false; }
            }
            launch(req.url.slice(1), settings);
        } catch (err) {
            return send(400, 'text/plain', err.message);
        }
        return send(202, 'text/plain', 'Started');
    }
    send(404, 'text/plain', 'Not found');
}).listen(port, '127.0.0.1', () => console.log('Terrain dashboard at http://127.0.0.1:' + port));
