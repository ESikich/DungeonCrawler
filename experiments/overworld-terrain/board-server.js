const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {browserScripts} = require('../../scripts/manifest');

const root = path.resolve(__dirname, '../..');
const assetTypes = {png: 'image/png', wasm: 'application/wasm', ttf: 'font/ttf', ogg: 'audio/ogg',
    webm: 'video/webm', gif: 'image/gif', mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4'};
const scripts = [...browserScripts.slice(0, browserScripts.indexOf('src/render/renderer.js') + 1), 'src/screens/draw.js', 'src/render/crt-shader.js',
    'experiments/overworld-terrain/terrain-rules.js'];
const rendererPage = '<!doctype html><base href="/"><canvas id="surface" width="800" height="544"></canvas>' +
    scripts.map(src => '<script src="/' + src + '"></script>').join('') + '<script src="/board-render.js"></script>';

module.exports = function boardRoutes(port, getCheckpoint, directory) {
    let worker, seq = 0;
    function start() {
        const child = spawn(process.env.TERRAIN_PYTHON || 'python',
            [path.join(__dirname, 'continuous.py'), directory, getCheckpoint()],
            {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
        const pending = new Map();
        let error = '';
        function failed(reason) {
            if (worker?.child === child) worker = null;
            for (const entry of pending.values()) entry.reject(Error(reason));
            pending.clear();
        }
        child.stderr.on('data', chunk => { error = (error + chunk).slice(-2000); });
        child.on('error', err => failed(err.message));
        child.stdin.on('error', err => failed(err.message));
        child.on('close', () => failed(error || 'Continuous trainer stopped.'));
        createInterface({input: child.stdout}).on('line', line => {
            const reply = JSON.parse(line), entry = pending.get(reply.seq);
            if (!entry) return;
            pending.delete(reply.seq);
            if (reply.error) entry.reject(Error(reply.error));
            else entry.resolve(reply.state);
        });
        return {child, request: command => new Promise((resolve, reject) => {
            const id = ++seq;
            pending.set(id, {resolve, reject});
            child.stdin.write(JSON.stringify({...command, seq: id}) + '\n');
        })};
    }

    return async function handle(req, res) {
        const url = new URL(req.url, 'http://localhost').pathname;
        const send = (code, type, data) => {
            res.writeHead(code, {'Content-Type': type, 'Cache-Control': 'no-store'});
            res.end(data);
            return true;
        };
        if (req.method === 'GET') {
            if (url === '/play') {
                const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
                    .replace('<title>Dungeon Durgon</title>', '<title>Play current model · Dungeon Durgon</title>')
                    .replace('</body>', '<script src="/experiments/overworld-terrain/terrain-rules.js"></script>' +
                        '<script src="/play-model.js"></script></body>');
                return send(200, 'text/html', html);
            }
            if (url === '/play-model.js') return send(200, 'application/javascript', fs.readFileSync(path.join(__dirname, 'play-model.js')));
            if (url === '/src/ui/styles.css') return send(200, 'text/css', fs.readFileSync(path.join(root, url)));
            if (url === '/board-renderer') return send(200, 'text/html', rendererPage);
            if (scripts.includes(url.slice(1)) || browserScripts.includes(url.slice(1)))
                return send(200, 'application/javascript', fs.readFileSync(path.join(root, url)));
            const asset = /^\/assets\/(?:[\w-]+\/)*[\w.-]+\.(\w+)$/.exec(url);
            if (asset && Object.hasOwn(assetTypes, asset[1])) {
                const file = path.join(root, url);
                if (!fs.existsSync(file)) return send(404, 'text/plain', 'Missing game asset');
                res.writeHead(200, {'Content-Type': assetTypes[asset[1]],
                    'Cache-Control': 'private, max-age=3600'});
                fs.createReadStream(file).pipe(res);
                return true;
            }
        }
        if (url !== '/board') return false;
        let command = {action: 'state'};
        if (req.method === 'POST') {
            if (!['http://127.0.0.1:' + port, 'http://localhost:' + port].includes(req.headers.origin))
                return send(403, 'text/plain', 'Use the local dashboard.');
            let body = '';
            for await (const chunk of req) {
                body += chunk;
                if (body.length > 1024) return send(413, 'text/plain', 'Board command is too large.');
            }
            try { command = JSON.parse(body); } catch { return send(400, 'text/plain', 'Invalid board command.'); }
            if (!['pick', 'clear', 'deal', 'style', 'pause', 'resume', 'samples', 'bin', 'remove', 'play-model', 'duel'].includes(command?.action))
                return send(400, 'text/plain', 'Unknown board command.');
        } else if (req.method !== 'GET') return send(405, 'text/plain', 'Unsupported method');
        try {
            worker ??= start();
            return send(200, 'application/json', JSON.stringify(await worker.request(command)));
        } catch (err) { return send(503, 'text/plain', err.message); }
    };
};
