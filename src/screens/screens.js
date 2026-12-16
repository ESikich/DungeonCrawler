/** =========================
 *  Screens: what's on screen, as a stack
 *  =========================
 *
 *  The bottom of the stack is a full scene: the start screen, or the game
 *  (the world and the HUD). Everything else is pushed on top of it and
 *  popped off when done, so "back" is always the screen underneath:
 *
 *    game > cast > fishing          a cast out, from aiming at the shore
 *    game > cast > catch            a fish landed: keep or let it go
 *    game > tackle > gather         gathering bait, from the tackle box
 *    game > menu > tackle           the tackle box, opened from the menu
 *
 *  Only the top screen gets keys, clicks and update(dt), so it alone says
 *  whether the clock runs (see the 'game' screen). A screen is drawn over
 *  the base scene; one that `showsBelow` (a notice, sleep) also
 *  shows the screen it was opened over.
 *
 *  A screen is defined once (define) and opened with arguments (open): its
 *  methods run with `this` as the open screen, which holds its own state.
 *    create(args)     set up; return false to refuse to open
 *    update(dt, now)  each frame, while on top
 *    input(key, e)    a key, while on top (call e.preventDefault() to keep it)
 *    click(e)         a mouse press, while on top
 *    control(button)  a handheld button ('A', 'B', 'Start' or 'Select'), while on
 *                     top: return true to take it; otherwise it comes to input()
 *                     as a key (see Game.MobileControls)
 *    render(ctx, top) draw (top: whether it's the top screen)
 *    controls(handheld)  the keys for the controls line along the bottom
 *                     (e.g. ['A CAST', 'B PUT AWAY']), while on top; a screen
 *                     without it (a panel with its keys in it) leaves the line
 *                     empty rather than wrong (drawn by Game.HUD)
 *    opaque           a full scene: nothing under it is drawn
 *    showsBelow       draw the screen under it too
 */

Game.Screens = (function() {
    'use strict';

    const defs = {};
    let stack = [];

    function make(name, args) {
        const def = defs[name];
        if (!def) throw new Error('No such screen: ' + name);
        const screen = Object.create(def);
        screen.name = name;
        if (def.create && def.create.call(screen, args || {}) === false) return null;
        return screen;
    }

    function indexOf(target) {
        for (let i = stack.length - 1; i >= 0; i--) {
            if (stack[i] === target || stack[i].name === target) return i;
        }
        return -1;
    }

    return {
        define(name, def) {
            defs[name] = def;
        },

        /** The top screen, or null. */
        top() {
            return stack[stack.length - 1] || null;
        },

        /** The top screen's name, or null. */
        name() {
            const top = this.top();
            return top ? top.name : null;
        },

        is(name) {
            return this.name() === name;
        },

        has(name) {
            return indexOf(name) !== -1;
        },

        /** The topmost open screen called `name`, or null. */
        find(name) {
            const i = indexOf(name);
            return i === -1 ? null : stack[i];
        },

        /** Names from the bottom up, for debugging and tests. */
        list() {
            return stack.map(s => s.name);
        },

        /** In a game and not held up by the menu, a battle or game over. */
        inPlay() {
            return this.has('game') && !this.has('menu') && !this.has('battle') && !this.has('gameOver');
        },

        /** Open `name` on top. Returns the screen, or null if it refused. */
        /** The base scene: the bottom of the stack (or null). */
        base() {
            return stack[0] || null;
        },

        open(name, args) {
            Game.Frame?.invalidate();
            const screen = make(name, args);
            if (screen) stack.push(screen);
            return screen;
        },

        /** Open `name` on top, in place of the top screen if that's one already. */
        show(name, args) {
            return this.is(name) ? this.swap(name, args) : this.open(name, args);
        },

        /** Put `name` in place of the top screen. */
        swap(name, args) {
            Game.Frame?.invalidate();
            const screen = make(name, args);
            if (!screen) return null;
            if (stack.length) stack[stack.length - 1] = screen;
            else stack.push(screen);
            return screen;
        },

        /**
         * Close a screen: the top one, or the given screen, or the topmost
         * called by the given name. The base scene stays. Returns whether one closed.
         */
        close(target) {
            Game.Frame?.invalidate();
            const i = target === undefined ? stack.length - 1 : indexOf(target);
            if (i <= 0) return false;
            stack.splice(i, 1);
            return true;
        },

        /** Start over with only `name` (a base scene: 'start' or 'game'). */
        reset(name, args) {
            stack = [];
            return this.open(name, args);
        },

        update(dt, now) {
            const top = this.top();
            if (top && top.update) top.update(dt, now);
        },

        input(key, e) {
            const top = this.top();
            if (top && top.input) top.input(key, e);
        },

        /** A handheld button: whether the top screen took it itself (see control above). */
        control(button) {
            const top = this.top();
            return !!(top && top.control && top.control(button));
        },

        click(e) {
            const top = this.top();
            if (top && top.click) top.click(e);
        },

        /** The keys for the controls line along the bottom: the top screen's (see controls above), or none. */
        controls(handheld) {
            const top = this.top();
            return (top && top.controls && top.controls(handheld)) || [];
        },

        render(ctx) {
            if (!stack.length) return;
            // From the top down: each screen, the one under it while it shows
            // through, then the base scene under all of them.
            const layers = [];
            let i = stack.length - 1;
            while (i >= 0) {
                layers.push(stack[i]);
                if (stack[i].opaque) break;
                if (stack[i].showsBelow) { i--; continue; }
                while (i > 0 && !stack[i].opaque) i--;
                if (stack[i] !== layers[layers.length - 1]) layers.push(stack[i]);
                break;
            }
            const top = stack[stack.length - 1];
            for (let k = layers.length - 1; k >= 0; k--) {
                if (layers[k].render) layers[k].render(ctx, layers[k] === top);
            }
        }
    };
})();

// Key helpers for screens, and which keys are held down (fed by the page's
// keydown and keyup, see Game.InputHandler), so a held arrow keeps the hero
// walking from the moment it's pressed, without the system's repeat delay.
const heldKeys = [];   // keys down, in the order pressed (letters lower-case)
const keyName = key => key.length === 1 ? key.toLowerCase() : key;

Game.Keys = {
    /** A key went down (repeats ignored). */
    press(key, e) {
        if (e && e.repeat) return;
        this.release(key);
        heldKeys.push(keyName(key));
    },

    /** A key came up. */
    release(key) {
        const i = heldKeys.indexOf(keyName(key));
        if (i >= 0) heldKeys.splice(i, 1);
    },

    /** Every key up (the page lost focus, so their keyups won't come). */
    releaseAll() {
        heldKeys.length = 0;
    },

    /** The step [dx, dy] of the direction key pressed last of those still held, or null. */
    heldDirection() {
        for (let i = heldKeys.length - 1; i >= 0; i--) {
            const step = this.direction(heldKeys[i]);
            if (step) return step;
        }
        return null;
    },

    isSpace(e) {
        return e.key === ' ' || e.key === 'Spacebar' || e.code === 'Space';
    },

    /** Enter or Space: confirm. */
    isConfirm(key, e) {
        return key === 'Enter' || this.isSpace(e);
    },

    /** The step [dx, dy] for an arrow or WASD key, or null. */
    direction(key) {
        switch (key) {
            case 'ArrowUp': case 'w': case 'W': return [0, -1];
            case 'ArrowDown': case 's': case 'S': return [0, 1];
            case 'ArrowLeft': case 'a': case 'A': return [-1, 0];
            case 'ArrowRight': case 'd': case 'D': return [1, 0];
            default: return null;
        }
    },

    is(key, letter) {
        return key === letter || key === letter.toUpperCase();
    }
};
