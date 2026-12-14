// Route the handheld controls through the same screen and held-key handlers as the keyboard.
Game.MobileControls = (() => {
    const shell = document.querySelector('.handheld');
    const held = new Map();

    function keyFor(control) {
        const screen = Game.Screens.name();
        switch (control) {
            case 'Start':
                if (screen === 'start') return 'Enter';
                if (screen === 'gameOver') return 'r';
                if (screen === 'notice' || (screen === 'angler' && Game.Screens.top().mode === 'intro')
                    || (screen === 'catch' && Game.Screens.top().catch.page === 'guide')) return 'Enter';
                return screen === 'game' ? 'i' : 'Escape';
            case 'Select':
                if (screen === 'menu') return 'e';
                if (screen === 'cast') return 't';
                if (screen === 'start' || screen === 'settings') return 'o';
                return 'm';
            case 'A':
                if (screen === 'start') return 'Enter';
                if (screen === 'gameOver') return 'r';
                if (screen === 'game') return 'f';
                return 'Enter';
            case 'B': return screen === 'game' ? ' ' : 'Escape';
            default: return control;
        }
    }

    // A button (no key given) goes first to the top screen, which can take
    // it itself (Game.Screens.control); otherwise it's pressed as its key.
    function press(id, button, key) {
        button.classList.add('is-held');
        if (key === undefined) {
            const control = button.dataset.control;
            if (Game.Screens.control(control)) { held.set(id, {button, key: null}); return; }
            key = keyFor(control);
        }
        held.set(id, {button, key});
        const event = new KeyboardEvent('keydown', {key, code: key === ' ' ? 'Space' : key, cancelable: true});
        Game.Keys.press(key, event);
        Game.Screens.input(key, event);
    }

    // The stick. The whole left pane is its touch area, and where the thumb
    // comes down is the centre: touching never moves you, and you don't have
    // to look for the stick. The drawn stick jumps under the thumb.
    // - Dead zone, in screen pixels so it feels the same on any phone: a
    //   direction takes hold past ENGAGE, and lets go only back inside
    //   RELEASE, so a thumb resting at the edge doesn't flicker.
    // - Four 90° sectors; the direction held keeps an extra STICKY degrees
    //   either side, so a thumb near a diagonal doesn't flip between two.
    // - Leash: pushed past the rim, the centre is dragged along behind the
    //   thumb, so reversing takes a short flick, not a drag back across.
    // - Held, a direction repeats like a held key (first after REPEAT_DELAY,
    //   then every REPEAT_EVERY) for menus and aiming; walking ignores
    //   repeats and keeps going on the held key by itself.
    const pane = shell.querySelector('.left-pane');
    const stick = pane.querySelector('.joystick');
    const knob = stick.querySelector('.knob');
    const ENGAGE = 10, RELEASE = 6;              // px from the centre
    const STICKY = 15;                           // degrees
    const REPEAT_DELAY = 350, REPEAT_EVERY = 110; // ms
    const SECTORS = [['ArrowRight', 0], ['ArrowDown', 90], ['ArrowLeft', 180], ['ArrowUp', -90]];
    let thumb = null;   // {pointer, origin, home, key, repeat}: the touch on the stick, in the stick's own frame

    // Held upright, the whole controller is turned a quarter (styles.css):
    // screen points are turned back into the controller's own frame.
    function local(event) {
        const turn = getComputedStyle(shell).transform;
        if (!turn || turn === 'none') return {x: event.clientX, y: event.clientY};
        const m = new DOMMatrix(turn).inverse();
        return {x: m.a * event.clientX + m.c * event.clientY, y: m.b * event.clientX + m.d * event.clientY};
    }

    const LEASH = 40;                            // px: the most the knob travels, and how far behind the centre trails
    const reach = () => Math.min(LEASH, stick.offsetWidth / 2 - knob.offsetWidth / 4);

    function sectorFor(dx, dy, current) {
        const angle = Math.atan2(dy, dx) * 180 / Math.PI;
        const off = centre => Math.abs(((angle - centre + 540) % 360) - 180);
        const held = SECTORS.find(([key]) => key === current);
        if (held && off(held[1]) <= 45 + STICKY) return current;
        return SECTORS.reduce((best, s) => off(s[1]) < off(best[1]) ? s : best)[0];
    }

    function hold(key) {
        if (key === thumb.key) return;
        clearTimeout(thumb.repeat);
        if (thumb.key) release(thumb.pointer);
        stick.classList.add('is-held');   // release() unlights it; the thumb is still down
        thumb.key = key;
        if (!key) return;
        press(thumb.pointer, stick, key);
        const again = () => {
            Game.Screens.input(key, new KeyboardEvent('keydown', {key, code: key, repeat: true, cancelable: true}));
            thumb.repeat = setTimeout(again, REPEAT_EVERY);
        };
        thumb.repeat = setTimeout(again, REPEAT_DELAY);
    }

    function moveThumb(event) {
        const p = local(event);
        let dx = p.x - thumb.origin.x, dy = p.y - thumb.origin.y;
        const length = Math.hypot(dx, dy), r = reach();
        if (length > r) {
            // The leash: the centre follows, staying one reach behind the thumb.
            const pull = (length - r) / length;
            thumb.origin.x += dx * pull;
            thumb.origin.y += dy * pull;
            dx -= dx * pull;
            dy -= dy * pull;
        }
        stick.style.transform = `translate(${thumb.origin.x - thumb.home.x}px, ${thumb.origin.y - thumb.home.y}px)`;
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        const distance = Math.hypot(dx, dy);
        if (!thumb.key && distance < ENGAGE) return;
        if (thumb.key && distance < RELEASE) { hold(null); return; }
        hold(sectorFor(dx, dy, thumb.key));
    }

    function letGoOfStick() {
        if (!thumb) return;
        hold(null);
        thumb = null;
        stick.classList.remove('is-held');
        stick.style.transform = '';
        knob.style.transform = '';
    }

    pane.addEventListener('pointerdown', event => {
        if (thumb || event.button !== 0 || event.target.closest('[data-control]')) return;   // Select is its own button
        event.preventDefault();
        event.stopPropagation();
        pane.setPointerCapture(event.pointerId);
        // The stick's centre at rest, then the thumb's touch as the new centre.
        const rect = stick.getBoundingClientRect();
        const home = local({clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2});
        thumb = {pointer: event.pointerId, origin: local(event), home, key: null, repeat: null};
        stick.classList.add('is-held');
        moveThumb(event);
    });
    pane.addEventListener('pointermove', event => {
        if (thumb && event.pointerId === thumb.pointer) moveThumb(event);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        pane.addEventListener(type, event => {
            if (thumb && event.pointerId === thumb.pointer) letGoOfStick();
        });
    }

    function release(id) {
        const input = held.get(id);
        if (!input) return;
        held.delete(id);
        const others = [...held.values()];
        if (input.key !== null && !others.some(other => other.key === input.key)) Game.Keys.release(input.key);
        if (!others.some(other => other.button === input.button)) input.button.classList.remove('is-held');
    }

    shell.addEventListener('pointerdown', event => {
        const button = event.target.closest('[data-control]');
        if (!button || event.button !== 0) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        press(event.pointerId, button);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        shell.addEventListener(type, event => release(event.pointerId));
    }
    shell.addEventListener('click', event => {
        const button = event.target.closest('[data-control]');
        if (button && event.detail === 0) {
            press('activation', button);
            release('activation');
        }
    });
    function releaseAll() {
        letGoOfStick();
        for (const id of held.keys()) release(id);
    }
    window.addEventListener('blur', releaseAll);
    window.addEventListener('resize', releaseAll);
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
    return {active: Game.handheld};
})();
