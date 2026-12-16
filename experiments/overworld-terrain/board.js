(() => {
    const el = id => document.getElementById(id);
    const godMode = el('godMode');
    const godModeKey = 'dungeonDurgon.godMode';
    function syncGodMode() {
        try { godMode.checked = localStorage.getItem(godModeKey) === 'true'; }
        catch { godMode.disabled = true; }
    }
    syncGodMode();
    godMode.addEventListener('change', () => {
        try { localStorage.setItem(godModeKey, String(godMode.checked)); }
        catch { syncGodMode(); }
    });
    window.addEventListener('storage', event => {
        if (event.key === godModeKey || event.key === null) syncGodMode();
    });
    const renderer = el('boardRenderer');
    const ready = new Promise(resolve => {
        if (renderer.contentWindow.paintBoardMap) resolve();
        else renderer.addEventListener('load', resolve, {once: true});
    });
    let board, busy = false, revision = 0;

    async function fetchBoard(command) {
        const response = await fetch('/board', command ? {method: 'POST',
            headers: {'Content-Type': 'application/json'}, body: JSON.stringify(command)} : {});
        if (!response.ok) throw Error(await response.text());
        return response.json();
    }

    function zoomMap(canvas, seed) {
        const target = el('mapZoom').querySelector('canvas');
        target.width = canvas.width; target.height = canvas.height;
        target.getContext('2d').drawImage(canvas, 0, 0);
        el('zoomCaption').textContent = 'Seed ' + seed;
        el('mapZoom').showModal();
    }

    const binPageSize = 8;
    let binMaps = [], binPage = 0, binKey = null;

    function renderBinPage() {
        binPage = Math.max(0, Math.min(binPage, Math.ceil(binMaps.length / binPageSize) - 1));
        const start = binPage * binPageSize;
        const page = binMaps.slice(start, start + binPageSize);
        el('binPrev').disabled = binPage === 0;
        el('binNext').disabled = start + page.length >= binMaps.length;
        el('binRange').textContent = page.length
            ? 'Maps ' + (start + 1) + '–' + (start + page.length) + ' of ' + binMaps.length
            : 'Your training bin is empty.';
        el('binMaps').replaceChildren(...page.map(map => {
            const item = document.createElement('article'), footer = document.createElement('footer');
            const preview = document.createElement('button'), canvas = document.createElement('canvas');
            const label = document.createElement('div'), weight = document.createElement('strong');
            const seed = document.createElement('small'), remove = document.createElement('button');
            item.className = 'card';
            preview.className = 'bin-preview';
            preview.disabled = true;
            preview.setAttribute('aria-label', 'View map ' + map.seed + ' at full size');
            preview.append(canvas);
            preview.onclick = () => zoomMap(canvas, map.seed);
            weight.textContent = Math.round(map.elo) + ' Elo · ' + map.weight + (map.weight === 1 ? ' pick' : ' picks');
            seed.textContent = 'Seed ' + map.seed;
            label.append(weight, seed);
            remove.textContent = 'Remove';
            remove.disabled = busy;
            remove.setAttribute('aria-label', 'Remove map ' + map.seed + ' from training');
            remove.onclick = () => request({action: 'remove', id: map.id});
            footer.append(label, remove);
            item.append(preview, footer);
            ready.then(async () => {
                if (!item.isConnected) return;
                await renderer.contentWindow.paintBoardMap(map, canvas);
                preview.disabled = false;
            }).catch(() => { preview.textContent = 'Preview unavailable'; });
            return item;
        }));
    }

    async function refreshBin() {
        if (!board || !el('rankedBin').open) return;
        const key = board.picks + '/' + board.binSize;
        if (binKey === key) return;
        binKey = key;
        try {
            const result = await fetchBoard({action: 'bin'});
            if (binKey !== key) return;
            binMaps = result.maps;
            renderBinPage();
            if (el('binMessage').dataset.failed) el('binMessage').textContent = '';
            delete el('binMessage').dataset.failed;
        } catch (err) {
            if (binKey !== key) return;
            binKey = null;
            el('binMessage').dataset.failed = 'true';
            el('binMessage').textContent = 'Could not load the training bin. ' + err.message;
        }
    }

    async function sampleGallery() {
        const button = el('newGallery');
        if (button.disabled) return;
        button.disabled = true;
        el('galleryStatus').textContent = 'Generating samples…';
        try {
            const {cards, step} = await fetchBoard({action: 'samples'});
            await ready;
            const samples = await Promise.all(cards.map(async card => {
                const open = document.createElement('button'), canvas = document.createElement('canvas');
                await renderer.contentWindow.paintBoardMap(card, canvas);
                open.append(canvas, 'Seed ' + card.seed);
                open.setAttribute('aria-label', 'View sample ' + card.seed + ' at full size');
                open.onclick = () => zoomMap(canvas, card.seed);
                return open;
            }));
            el('galleryMaps').replaceChildren(...samples);
            el('galleryStatus').textContent = 'Generated at live update ' + step;
        } catch (err) { el('galleryStatus').textContent = 'Could not generate samples. ' + err.message; }
        finally { button.disabled = false; }
    }

    function buttons() {
        el('boardPause').disabled = el('boardClear').disabled = busy || !board;
        const picks = Array.from(el('boardCards').querySelectorAll('button[data-pick]'));
        const allReady = picks.length === 4 && picks.every(button => button.dataset.ready);
        for (const button of picks) button.disabled = busy || !allReady;
        for (const button of el('binMaps').querySelectorAll('footer button')) button.disabled = busy;
    }

    async function drawCard(card, slot) {
        const item = document.createElement('article');
        item.className = 'board-card card';
        const pick = document.createElement('button'), canvas = document.createElement('canvas');
        pick.dataset.pick = card.id;
        pick.setAttribute('aria-label', 'Add map ' + card.seed + ' to training');
        pick.disabled = true;
        pick.append(canvas);
        const footer = document.createElement('div');
        const seed = document.createElement('span');
        seed.textContent = 'Seed ' + card.seed;
        const zoom = document.createElement('button');
        zoom.textContent = 'Full size';
        zoom.disabled = true;
        footer.append(seed, zoom);
        item.append(pick, footer);
        const previous = el('boardCards').children[slot];
        if (previous) previous.replaceWith(item);
        else el('boardCards').append(item);
        buttons();
        pick.onclick = () => request({action: 'pick', id: card.id,
            ids: Array.from(el('boardCards').querySelectorAll('[data-pick]'), button => button.dataset.pick)});
        zoom.onclick = () => zoomMap(canvas, card.seed);
        await ready;
        await renderer.contentWindow.paintBoardMap(card, canvas);
        pick.dataset.ready = 'true'; zoom.disabled = false;
        buttons();
    }

    async function display(next) {
        board = next;
        refreshBin();
        el('boardMode').textContent = next.paused ? 'Training paused' :
            next.binSize ? 'Training on your picks' : 'Waiting for your first active pick';
        if (next.freshNN) {
            const {wins, rounds} = next.freshNN;
            el('freshNN').textContent = 'Fresh NN wins · ' + wins + ' / ' + rounds + ' eligible votes' +
                (rounds ? ' (' + (100 * wins / rounds).toFixed(1) + '%)' : '');
        }
        el('boardMix').textContent = next.reviewCount + ' returning · ' + (next.cards.length - next.reviewCount) + ' fresh';
        if (next.binSize !== undefined) el('binSize').textContent =
            next.binSize + (next.binSize === 1 ? ' map in training bin' : ' maps in training bin');
        if (next.runPickCounts) {
            const {NN, Game} = next.runPickCounts;
            const total = NN + Game;
            el('boardCount').textContent = total + (total === 1 ? ' pick this run' : ' picks this run');
            el('pickSplit').textContent = 'NN ' + NN + ' · Map generator ' + Game;
            const lead = NN === Game ? 'Tied' : (NN > Game ? 'NN' : 'Map generator') + ' leads by ' + Math.abs(NN - Game);
            el('pickLead').textContent = total ? (100 * NN / total).toFixed(1) + '% NN · ' + lead : '';
        }
        el('boardStep').textContent = next.baseEpochs + ' base epochs · ' + next.step + (next.step === 1 ? ' live update' : ' live updates');
        el('boardLoss').textContent = next.loss == null ? '' : 'Loss ' + next.loss.toFixed(3);
        el('boardPause').textContent = next.paused ? 'Resume training' : 'Pause training';
        await Promise.all(next.cards.map((card, i) => {
            const prior = el('boardCards').children[i]?.querySelector('[data-pick]');
            if (prior?.dataset.pick !== card.id || !prior.dataset.ready) return drawCard(card, i);
        }));
        buttons();
    }

    async function request(command) {
        if (busy) return;
        const tick = ++revision;
        if (command) { busy = true; buttons(); }
        try {
            const next = await fetchBoard(command);
            if (tick !== revision) return;
            await display(next);
            if (command?.action === 'pick') el('boardMessage').textContent = next.pickRecorded
                ? 'Pick recorded.' : 'The board changed. Pick your favorite from the current four.';
            else if (command?.action === 'remove') el('binMessage').textContent = 'Map removed from training.';
            else if (command?.action === 'clear') el('boardMessage').textContent =
                next.cards.every(card => !command.ids.includes(card.id)) ? 'Four maps dealt.' : 'Showing the latest board.';
            else if (el('boardMessage').dataset.failed) el('boardMessage').textContent = '';
            delete el('boardMessage').dataset.failed;
        } catch (err) {
            if (tick !== revision) return;
            if (command?.action === 'remove') el('binMessage').textContent = 'Could not remove the map. ' + err.message;
            el('boardMessage').textContent = 'Could not update the board. ' + err.message;
            el('boardMessage').dataset.failed = 'true';
        } finally { if (command) { busy = false; buttons(); } }
    }
    el('zoomClose').onclick = () => el('mapZoom').close();
    el('rankedBin').ontoggle = refreshBin;
    el('binPrev').onclick = () => { binPage--; renderBinPage(); };
    el('binNext').onclick = () => { binPage++; renderBinPage(); };
    el('liveGallery').ontoggle = () => { if (el('liveGallery').open) sampleGallery(); };
    el('newGallery').onclick = sampleGallery;
    el('boardClear').onclick = () => request({action: 'clear', ids: board.cards.map(card => card.id)});
    el('boardPause').onclick = () => request({action: board.paused ? 'resume' : 'pause'});
    (async function poll() { await request(); setTimeout(poll, 1700); })();
})();
