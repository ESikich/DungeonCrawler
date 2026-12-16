'use strict';
const $ = id => document.getElementById(id);
const terrain = [
    ['Grass', '#89a769'], ['Sand', '#e1c48b'], ['Trees', '#406e50'], ['Rock', '#859082'],
    ['Water', '#699dae'], ['Ocean', '#477b92'], ['Bridge', '#b68959'], ['Cave', '#29382d'],
];
let state, runId, frame = 0, world = 0, playback, follow = true;
let active = false, pending = false, revision = '', requestIssue = '';
const biasKeys = ['forest', 'water', 'rock'];
const trainingKeys = ['trainWorlds', 'epochs', 'learningRate', 'bridgeWeight', 'waterPenalty'];
let initializedControls = false;
const oddsLabel = shift => Number((2 ** shift).toFixed(2)) + '×';
const likesKey = 'dungeonCrawler.terrain.likedMaps.v2';
try { localStorage.removeItem('dungeonCrawler.terrain.likedMaps.v1'); } catch {}
let mapRenderer;
const inspector = $('prediction').closest('details');
const rendererFrame = $('boardRenderer');
async function loadRenderer() {
    const renderer = rendererFrame.contentWindow;
    if (!renderer.mapArtReady) return;
    await renderer.mapArtReady;
    mapRenderer = renderer;
    if (inspector.open) { renderMaps(); renderCollection(); }
}
rendererFrame.addEventListener('load', loadRenderer);
loadRenderer();
inspector.addEventListener('toggle', () => {
    if (inspector.open) { renderMaps(); renderCollection(); }
});
let likes = readLikes(), selectedMap, matches = [], finding = false, connected = false;

function readLikes() {
    try {
        const saved = JSON.parse(localStorage.getItem(likesKey) || '[]');
        return Array.isArray(saved) ? saved.filter(item => item && Number.isSafeInteger(item.seed) &&
            Number.isInteger(item.section?.x) && Number.isInteger(item.section?.y) &&
            typeof item.tiles === 'string' && /^[0-7]{425}$/.test(item.tiles)).slice(0, 128) : [];
    } catch { return []; }
}

function isLiked(map) { return !!map && likes.some(item => item.tiles === map.tiles); }

function likeControls() {
    const liked = isLiked(selectedMap);
    $('likeMap').disabled = !selectedMap;
    $('likeMap').textContent = liked ? '♥ Liked' : '♡ Like this map';
    $('likeMap').setAttribute('aria-pressed', liked);
    $('likeMap').classList.toggle('liked', liked);
    $('likedLink').textContent = 'View liked maps (' + likes.length + ')';
    $('findSimilar').disabled = !connected || !likes.length || finding || active || pending;
}

function toggleLike(map) {
    if (!map) return;
    if (isLiked(map)) likes = likes.filter(item => item.tiles !== map.tiles);
    else {
        if (likes.length >= 128) {
            $('searchStatus').textContent = 'Your collection has 128 maps. Remove one to save another.';
            return;
        }
        likes.push({seed: map.seed, section: map.section, tiles: map.tiles});
    }
    renderCollection();
    try { localStorage.setItem(likesKey, JSON.stringify(likes)); }
    catch { $('searchStatus').textContent = 'Browser storage is unavailable. Your likes will last for this tab session.'; }
}

function mapButton(map, favorite) {
    const button = document.createElement('button'), thumb = document.createElement('canvas');
    const caption = document.createElement('span');
    const liked = isLiked(map);
    button.type = 'button';
    button.setAttribute('aria-pressed', liked);
    const action = liked ? 'Remove from liked maps' : 'Like map';
    button.setAttribute('aria-label', action + ', seed ' + map.seed);
    button.title = action;
    caption.textContent = (favorite ? '× ' : liked ? '♥ ' : '♡ ') + 'Seed ' + map.seed;
    if (!mapRenderer?.drawCheckedMap(map, thumb)) return null;
    button.append(thumb, caption);
    if (!favorite) {
        const mix = document.createElement('span');
        const forest = map.tiles.match(/2/g)?.length ?? 0, water = map.tiles.match(/[45]/g)?.length ?? 0;
        const percent = count => Math.round(100 * count / map.tiles.length) + '%';
        mix.textContent = percent(forest) + ' forest · ' + percent(water) + ' water';
        const reason = document.createElement('span');
        reason.textContent = 'Similar to seed ' + map.likeSeed;
        button.append(mix, reason);
    }
    button.onclick = () => toggleLike(map);
    return button;
}

function renderCollection() {
    $('favorites').replaceChildren(...likes.map(map => mapButton(map, true)).filter(Boolean));
    $('matches').replaceChildren(...matches.map(map => mapButton(map, false)).filter(Boolean));
    if (!matches.length && !finding && !$('searchStatus').dataset.searched)
        $('searchStatus').textContent = likes.length ? 'Ready to search from your liked maps.' : 'Choose a map in the inspector to start.';
    likeControls();
}

async function searchSimilar() {
    if ($('findSimilar').disabled) return;
    if (!$('spacing').checkValidity()) {
        document.querySelector('.controls details').open = true;
        $('spacing').reportValidity();
        return;
    }
    const settings = {likes: likes.map(map => ({...map})), spacing: +$('spacing').value};
    for (const key of biasKeys) settings[key] = +$(key).value;
    finding = true;
    likeControls();
    $('train').disabled = $('sample').disabled = true;
    $('searchStatus').dataset.searched = 'true';
    $('searchStatus').textContent = 'Generating terrain and checking 64 fresh worlds…';
    try {
        const response = await fetch('/similar', {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(settings)});
        if (!response.ok) throw Error(await response.text());
        const result = await response.json();
        matches = result.matches;
        $('searchStatus').textContent = result.passing + ' of ' + result.worlds + ' worlds had a passing layout. ' +
            'Showing ' + matches.length + ' distinct matches from ' + settings.likes.length +
            (settings.likes.length === 1 ? ' liked map.' : ' liked maps.');
    } catch (err) { $('searchStatus').textContent = 'Search failed. ' + err.message; }
    finally { finding = false; renderCollection(); await refresh(); }
}

function controlsChanged() {
    for (const key of biasKeys) document.querySelector('output[for="' + key + '"]').value = oddsLabel(+$(key).value);
    $('sample').textContent = $('batch').value === 'current' ? 'Score these worlds' : 'New samples';
}

function applyRunControls(s) {
    const training = s.training || {};
    const values = {spacing: s.spacing ?? 4, trainWorlds: s.trainWorlds, epochs: s.epochs,
        learningRate: training.learningRate ?? .002, bridgeWeight: training.bridgeWeight ?? 5,
        waterPenalty: training.waterPenalty ?? 4, ...s.bias};
    for (const [key, value] of Object.entries(values)) $(key).value = value;
    controlsChanged();
}

// Scores are stored per tile in the model's output-class order. Only unknown tiles compete.
function previewMap(sample, original, offsets) {
    if (!sample.scores) {
        sample.scores = new Float32Array(Uint8Array.from(atob(sample.logits), char => char.charCodeAt(0)).buffer);
    }
    const tiles = original.split('');
    for (let i = 0; i < tiles.length; i++) {
        if (sample.sketch[i] !== '.') continue;
        const start = i * offsets.length;
        let best = 0;
        for (let k = 1; k < offsets.length; k++) {
            if (sample.scores[start + k] + offsets[k] > sample.scores[start + best] + offsets[best]) best = k;
        }
        tiles[i] = String(best);
    }
    return tiles.join('');
}

function chart() {
    const c = $('chart'), ctx = c.getContext('2d'), w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);
    const losses = state.history.filter(f => f.loss !== null);
    ctx.strokeStyle = '#dde2d5';
    for (const y of [10, h / 2, h - 10]) {
        ctx.beginPath(); ctx.moveTo(5, y); ctx.lineTo(w - 5, y); ctx.stroke();
    }
    if (!losses.length) return;
    const top = Math.max(...losses.map(f => f.loss)) * 1.04;
    const coords = f => [6 + (w - 12) * f.epoch / state.epochs, h - 10 - (h - 20) * f.loss / top];
    ctx.strokeStyle = '#427658'; ctx.lineWidth = 3; ctx.beginPath();
    losses.forEach((f, i) => i ? ctx.lineTo(...coords(f)) : ctx.moveTo(...coords(f)));
    ctx.stroke();
    const selected = state.history[frame];
    if (selected?.loss != null) {
        ctx.fillStyle = '#244f37'; ctx.beginPath(); ctx.arc(...coords(selected), 5, 0, 2 * Math.PI); ctx.fill();
    }
}

function renderMaps() {
    const sample = state?.samples[world], current = state?.history[frame];
    if (!sample || !current) return;
    const adjusted = current.epoch === state.epochs && sample.logits &&
        biasKeys.some(key => +$(key).value !== (state.bias?.[key] ?? 0));
    const offsets = [0, 0, +$('forest').value, +$('rock').value, +$('water').value, +$('water').value]
        .map(shift => shift * Math.LN2);
    const maps = adjusted ? current.maps.map((map, i) => previewMap(state.samples[i], map, offsets)) : current.maps;
    $('mapEpoch').textContent = adjusted ? 'Odds preview' : 'Epoch ' + current.epoch;
    $('epoch').innerHTML = current.epoch + ' <small>/ ' + state.epochs + '</small>';
    $('loss').textContent = current.loss?.toFixed(3) ?? '\u2014';
    $('scrub').value = frame;
    if (!inspector.open || !mapRenderer) return;
    const candidates = maps.map((tiles, i) => ({seed: state.samples[i].seed, section: state.samples[i].section, tiles}));
    if ($('samples').children.length !== state.samples.length) {
        $('samples').replaceChildren(...state.samples.map((s, i) => {
            const button = document.createElement('button');
            button.setAttribute('aria-label', 'View sample ' + (i + 1) + ', seed ' + s.seed);
            button.title = 'Seed ' + s.seed;
            button.append(document.createElement('canvas'));
            button.onclick = () => { world = i; renderMaps(); };
            return button;
        }));
    }
    const buttons = Array.from($('samples').children);
    buttons.forEach((button, i) => {
        button.hidden = !mapRenderer.drawCheckedMap(candidates[i], button.firstChild);
    });
    if (buttons[world].hidden) {
        const passing = buttons.findIndex(button => !button.hidden);
        if (passing >= 0) world = passing;
    }
    const preview = $('prediction');
    selectedMap = buttons[world].hidden ? null : candidates[world];
    preview.hidden = !selectedMap;
    preview.getContext('2d').clearRect(0, 0, preview.width, preview.height);
    if (selectedMap) {
        const thumb = buttons[world].firstChild;
        preview.width = thumb.width;
        preview.height = thumb.height;
        preview.getContext('2d').drawImage(thumb, 0, 0);
    }
    $('coordinate').textContent = selectedMap ? 'Section (' + selectedMap.section.x + ', ' + selectedMap.section.y + ')' : '';
    $('seed').textContent = selectedMap ? 'Seed ' + selectedMap.seed : '';
    $('rule').textContent = selectedMap ? 'Passes the water, bridge and cave checks.' : 'No sample passed at these settings.';
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', i === world && !!selectedMap));
    likeControls();
    chart();
}

function renderMetrics() {
    $('tested').textContent = state.testWorlds + ' held-out worlds';
    $('scoredSettings').textContent = 'Run settings · Hints every ' + (state.spacing ?? 4) + ' tiles · ' +
        biasKeys.map(key => key + ' ' + oddsLabel(state.bias?.[key] ?? 0)).join(' · ');
    const rows = Object.keys(state.metrics).length ?
        [['network', 'Neural network'], ['nearest', 'Nearest tile'], ['source', 'Game generator']].map(([key, label]) => {
            const m = state.metrics[key];
            const row = document.createElement('tr');
            row.className = key;
            const values = [label, m.pass + ' / ' + state.testWorlds,
                m.accuracy == null ? '—' : (100 * m.accuracy).toFixed(1) + '%',
                m.isolatedWater, m.badBridge + ' / ' + m.hasBridge, m.cutOffCave + ' / ' + m.hasCave];
            for (const value of values) {
                const cell = document.createElement(row.childElementCount ? 'td' : 'th');
                cell.textContent = value;
                row.append(cell);
            }
            return row;
        }) : [];
    $('metrics').replaceChildren(...rows);
    if (!rows.length) {
        const cell = $('metrics').insertRow().insertCell();
        cell.colSpan = 6; cell.textContent = 'Waiting for held-out evaluation…';
    }
}

function stopPlayback() {
    clearInterval(playback); playback = null;
    $('play').textContent = '▶'; $('play').setAttribute('aria-label', 'Play epoch history');
}

function update(payload) {
    const s = payload.state;
    connected = true;
    active = payload.running || payload.searching;
    $('train').disabled = $('sample').disabled = active || pending || finding;
    likeControls();
    $('error').textContent = requestIssue || payload.issue || ''; $('error').hidden = !$('error').textContent;
    $('status').textContent = s?.phase || payload.action || 'Waiting';
    const key = [payload.run, s?.phase, s?.prepared, s?.history.length, active, payload.issue].join('|');
    if (key === revision) return;
    revision = key;
    if (runId !== payload.run) {
        stopPlayback(); frame = world = 0; follow = true; runId = payload.run;
        $('samples').replaceChildren();
        state = null;
        selectedMap = null;
        likeControls();
        for (const id of ['prediction', 'chart']) {
            const canvas = $(id);
            canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        }
        for (const id of ['coordinate', 'seed', 'mapEpoch', 'epoch', 'loss', 'worlds', 'device', 'tested', 'rule', 'scoredSettings'])
            $(id).textContent = '—';
        $('metrics').replaceChildren();
        $('scrub').value = 0;
    }
    if (!s || !s.history.length) {
        $('progress').textContent = 'Preparing sample maps…';
        $('scrub').disabled = $('play').disabled = true;
        return;
    }
    state = s;
    if (!initializedControls) {
        initializedControls = true;
        applyRunControls(s);
    }
    const latest = s.history.length - 1;
    frame = follow ? latest : Math.min(frame, latest);
    $('scrub').max = latest; $('scrub').disabled = $('play').disabled = latest < 1;
    $('worlds').textContent = s.trainWorlds;
    $('device').textContent = s.device.toUpperCase();
    $('progress').textContent = ({
        'Generating training maps': s.prepared + ' of ' + s.trainWorlds + ' training worlds prepared.',
        'Training': 'Learning from terrain sketches. Sample maps update each epoch.',
        'Checking constraints': 'Testing bridges, water and cave access on held-out worlds.',
        'Complete': latest ? 'Drag the timeline or press play to replay this run.' : 'Samples generated with the trained checkpoint.',
    })[s.phase] || s.phase;
    renderMaps(); renderMetrics();
}

async function refresh() {
    try {
        const response = await fetch('/state');
        if (!response.ok) throw Error('Dashboard unavailable');
        update(await response.json());
    } catch {
        $('status').textContent = 'Disconnected'; $('train').disabled = $('sample').disabled = true;
        connected = false; likeControls();
    }
}

async function launch(mode) {
    requestIssue = '';
    const options = {};
    const keys = [...biasKeys, 'spacing', ...(mode === 'train' ? trainingKeys : [])];
    for (const key of keys) {
        if (!$(key).validity.valid) {
            document.querySelector('.controls details').open = true;
            $(key).reportValidity();
            return;
        }
        options[key] = Number($(key).value);
    }
    if ($('testWorlds').value) options.testWorlds = Number($('testWorlds').value);
    if ($('batch').value === 'current' && state?.samples.length) {
        // Older reports store the actual seed. Invert sectionAt's permutation to recover its batch.
        options.testStart = state.testStart ?? (Math.imul(state.samples[0].seed - 731, 244002641) - 1) >>> 0;
        options.testWorlds ??= state.testWorlds;
    }
    pending = true; $('train').disabled = $('sample').disabled = true;
    stopPlayback();
    try {
        const response = await fetch('/' + mode, {method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(options)});
        if (!response.ok) throw Error(await response.text());
        pending = false; await refresh();
    } catch (error) {
        pending = false; requestIssue = error.message; $('error').textContent = requestIssue; $('error').hidden = false;
        $('train').disabled = $('sample').disabled = active;
    }
}

$('legend').replaceChildren(...[...terrain, ['Unknown', '#d4d8c9']].map(([name, color]) => {
    const label = document.createElement('span'), swatch = document.createElement('i');
    swatch.style.background = color; label.append(swatch, name); return label;
}));
for (const key of biasKeys) $(key).oninput = () => {
    stopPlayback();
    if (state?.samples[0]?.logits) { frame = state.history.length - 1; follow = true; }
    controlsChanged(); renderMaps();
};
$('batch').onchange = controlsChanged;
$('reset').onclick = () => {
    for (const input of document.querySelectorAll('.controls input')) input.value = input.defaultValue;
    $('batch').selectedIndex = $('testWorlds').selectedIndex = 0;
    controlsChanged(); renderMaps();
};
controlsChanged();
$('scrub').oninput = () => {
    stopPlayback(); frame = Number($('scrub').value);
    follow = frame === state.history.length - 1; renderMaps();
};
$('play').onclick = () => {
    if (playback) return stopPlayback();
    if (frame === state.history.length - 1) frame = 0;
    follow = false; renderMaps();
    $('play').textContent = 'Ⅱ'; $('play').setAttribute('aria-label', 'Pause epoch history');
    playback = setInterval(() => {
        if (frame < state.history.length - 1) { frame++; renderMaps(); }
        else { follow = true; stopPlayback(); }
    }, 180);
};
$('train').onclick = () => launch('train');
$('sample').onclick = () => launch('sample');
$('likeMap').onclick = () => toggleLike(selectedMap);
$('findSimilar').onclick = searchSimilar;
window.addEventListener('storage', event => {
    if (event.key === likesKey || event.key === null) { likes = readLikes(); renderCollection(); }
});
renderCollection();
(async function poll() { await refresh(); setTimeout(poll, active ? 700 : 2200); })();
