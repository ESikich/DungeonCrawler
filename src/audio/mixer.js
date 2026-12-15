'use strict';

const liveFrame = new URLSearchParams(location.search).has('live') ? window.frameElement : null;
const mix = Game.SoundMix;
const serialize = () => 'Game.SoundMix = ' + JSON.stringify(mix, null, 2) + ';\n';
let saved = serialize();
let file;
let audio;
const playing = new Map();
const statusLine = document.querySelector('#status');
if (liveFrame) {
    document.querySelector('#live-link').hidden = true;
    statusLine.textContent = 'Sliders adjust the running game immediately.';
}
const channelNames = {ambient: 'Ambience', sfx: 'Sound effects', music: 'Music'};
const channelFor = url => Game.SoundLoops[url] ? 'ambient' : url.includes('/music/') ? 'music' : 'sfx';

function updatePreview(url, preview) {
    const gain = mix.master * mix.channels[channelFor(url)] * mix.sounds[url];
    preview.gain.gain.setTargetAtTime(gain, audio.currentTime, 0.015);
}

function slider(name, values, key) {
    const label = document.createElement('label');
    const title = document.createElement('span');
    title.textContent = name;
    const input = document.createElement('input');
    Object.assign(input, {type: 'range', min: 0, max: 200, value: Math.round(values[key] * 100)});
    const output = document.createElement('output');
    output.textContent = input.value + '%';
    input.oninput = () => {
        values[key] = Number(input.value) / 100;
        output.textContent = input.value + '%';
        statusLine.textContent = serialize() === saved ? 'Saved balance.' : 'Unsaved changes.';
        liveFrame?.dispatchEvent(new CustomEvent('mixchange', {detail: structuredClone(mix)}));
        playing.forEach((preview, url) => updatePreview(url, preview));
    };
    label.append(title, input, output);
    return label;
}

// A piece of music's or a long loop's parts, in order (null: it's one file).
function partsOf(url) {
    const m = (Game.SoundMusic && Game.SoundMusic[url]) || (Game.SoundLoops[url] && Game.SoundLoops[url].dir ? Game.SoundLoops[url] : null);
    if (!m) return null;
    return Array.from({length: m.count}, (_, k) => `${m.dir}/${String(k).padStart(2, '0')}.ogg`);
}

function stop(url) {
    const preview = playing.get(url);
    if (!preview) return;
    playing.delete(url);
    preview.element.pause();
    preview.source.disconnect();
    preview.gain.disconnect();
    preview.button.textContent = 'Play';
    preview.button.setAttribute('aria-pressed', 'false');
}

async function toggle(url, button) {
    if (playing.has(url)) return stop(url);
    try {
        audio ??= new AudioContext();
        const parts = partsOf(url);
        const element = new Audio(parts ? parts[0] : url);
        element.loop = !parts && Boolean(Game.SoundLoops[url]);
        const source = audio.createMediaElementSource(element);
        const gain = audio.createGain();
        source.connect(gain).connect(audio.destination);
        const preview = {element, gain, source, button};
        playing.set(url, preview);
        updatePreview(url, preview);
        button.textContent = 'Stop';
        button.setAttribute('aria-pressed', 'true');
        element.onended = () => stop(url);
        // Music and long loops are built in parts (Game.SoundMusic, Game.SoundLoops),
        // played one after another (a loop's round and round). Close enough
        // to judge a level by; the game joins them exactly.
        if (parts) {
            const loops = Boolean(Game.SoundLoops[url]);
            let k = 0;
            element.onended = () => {
                if (playing.get(url) !== preview) return;
                if (++k >= parts.length) { if (!loops) return stop(url); k = 0; }
                element.src = parts[k];
                element.play().catch(() => stop(url));
            };
        }
        await audio.resume();
        if (playing.get(url) === preview) await element.play();
    } catch (error) {
        if (error.name === 'AbortError') return;
        stop(url);
        statusLine.textContent = 'Preview failed: ' + error.message;
    }
}

const outputs = document.querySelector('#outputs');
outputs.append(slider('Master', mix, 'master'));
for (const [channel, name] of Object.entries(channelNames)) outputs.append(slider(name, mix.channels, channel));

const groups = new Map();
for (const url of Object.keys(mix.sounds)) {
    const parts = url.split('/');
    const group = parts.slice(2, -1).join(' / ');
    if (!groups.has(group)) {
        const section = document.createElement('section');
        const heading = document.createElement('h2');
        heading.textContent = group;
        section.append(heading);
        document.querySelector('#library').append(section);
        groups.set(group, section);
    }
    const row = document.createElement('div');
    row.className = 'track';
    row.dataset.path = url.toLowerCase();
    const name = parts.pop().split('.')[0].replace(/([A-Z0-9]+)/g, ' $1');
    const button = document.createElement('button');
    button.textContent = 'Play';
    button.setAttribute('aria-label', 'Preview ' + group + ' ' + name);
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => toggle(url, button);
    row.append(button, slider(name, mix.sounds, url));
    groups.get(group).append(row);
}
document.querySelector('#filter').oninput = event => {
    const query = event.target.value.toLowerCase().trim().replace(/\s/g, '');
    for (const section of groups.values()) {
        for (const row of section.querySelectorAll('.track')) row.hidden = !row.dataset.path.includes(query);
        section.hidden = !section.querySelector('.track:not([hidden])');
    }
};
document.querySelector('#stop').onclick = () => Array.from(playing.keys()).forEach(stop);

window.onbeforeunload = event => {
    if (serialize() !== saved) event.preventDefault();
};

document.querySelector('#save').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
        const contents = serialize();
        if (window.showOpenFilePicker) {
            if (!file) [file] = await window.showOpenFilePicker({types: [{description: 'Project sound-mix.js', accept: {'text/javascript': ['.js']}}]});
            const existing = await (await file.getFile()).text();
            if (file.name !== 'sound-mix.js' || existing.replace(/\r\n/g, '\n') !== saved) {
                file = null;
                throw new Error('Select the matching project sound-mix.js. Reload the mixer if the file changed.');
            }
            const stream = await file.createWritable();
            await stream.write(contents);
            await stream.close();
            saved = contents;
            statusLine.textContent = 'Saved sound-mix.js.';
        } else {
            const href = URL.createObjectURL(new Blob([contents], {type: 'text/javascript'}));
            const link = document.createElement('a');
            Object.assign(link, {href, download: 'sound-mix.js'});
            link.click();
            setTimeout(() => URL.revokeObjectURL(href), 1000);
            statusLine.textContent = 'Downloaded sound-mix.js. Replace the project copy to keep this balance.';
        }
    } catch (error) {
        if (error.name !== 'AbortError') statusLine.textContent = error.message;
    } finally {
        button.disabled = false;
    }
};
