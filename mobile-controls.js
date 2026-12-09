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

    function press(id, button, key = keyFor(button.dataset.control)) {
        held.set(id, {button, key});
        button.classList.add('is-held');
        const event = new KeyboardEvent('keydown', {key, code: key === ' ' ? 'Space' : key, cancelable: true});
        Game.Keys.press(key, event);
        Game.Screens.input(key, event);
    }

    // The stick: the knob follows the thumb, and whichever way it's pushed
    // further, across or up and down, holds that arrow key. Near the middle
    // nothing is held; once a direction is held, the other axis has to pull
    // clearly ahead to take over, so a thumb near a diagonal doesn't flicker.
    const stick = shell.querySelector('.joystick');
    const knob = stick.querySelector('.knob');
    const DEAD_ZONE = 0.3;      // of the stick's reach
    const SWITCH_MARGIN = 1.25; // the other axis must be this much further to change direction
    let stickPointer = null;

    function stickDirection(x, y, current) {
        if (Math.hypot(x, y) < DEAD_ZONE) return null;
        const across = x < 0 ? 'ArrowLeft' : 'ArrowRight', upDown = y < 0 ? 'ArrowUp' : 'ArrowDown';
        const ax = Math.abs(x), ay = Math.abs(y);
        if (current === 'ArrowLeft' || current === 'ArrowRight') return ay > ax * SWITCH_MARGIN ? upDown : across;
        if (current === 'ArrowUp' || current === 'ArrowDown') return ax > ay * SWITCH_MARGIN ? across : upDown;
        return ax >= ay ? across : upDown;
    }

    function moveStick(event) {
        // Held upright, the whole controller is turned a quarter (styles.css),
        // so the thumb's movement on screen is turned back into the stick's own frame.
        const rect = stick.getBoundingClientRect();
        let dx = event.clientX - (rect.left + rect.width / 2);
        let dy = event.clientY - (rect.top + rect.height / 2);
        const turn = getComputedStyle(shell).transform;
        if (turn && turn !== 'none') {
            const m = new DOMMatrix(turn).inverse();
            [dx, dy] = [m.a * dx + m.c * dy, m.b * dx + m.d * dy];
        }
        const reach = stick.offsetWidth / 2 - knob.offsetWidth / 4;
        const length = Math.hypot(dx, dy);
        const fit = length > reach ? reach / length : 1;   // the knob stops at the rim
        knob.style.transform = `translate(${dx * fit}px, ${dy * fit}px)`;
        const current = held.get(stickPointer)?.key || null;
        const next = stickDirection(dx / reach, dy / reach, current);
        if (next === current) return;
        if (current) release(stickPointer);
        if (next) press(stickPointer, stick, next);
        else stick.classList.add('is-held');   // touching, but in the middle
    }

    function letGoOfStick() {
        if (stickPointer === null) return;
        release(stickPointer);
        stickPointer = null;
        stick.classList.remove('is-held');
        knob.style.transform = '';
    }

    stick.addEventListener('pointerdown', event => {
        if (stickPointer !== null || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        stick.setPointerCapture(event.pointerId);
        stickPointer = event.pointerId;
        stick.classList.add('is-held');
        moveStick(event);
    });
    stick.addEventListener('pointermove', event => {
        if (event.pointerId === stickPointer) moveStick(event);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        stick.addEventListener(type, event => {
            if (event.pointerId === stickPointer) letGoOfStick();
        });
    }

    function release(id) {
        const input = held.get(id);
        if (!input) return;
        held.delete(id);
        const others = [...held.values()];
        if (!others.some(other => other.key === input.key)) Game.Keys.release(input.key);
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
