/** =========================
 *  The battle screen: a fight (Game.Battle) played out on its own scene.
 *
 *  The foes stand on a stone dais at the top right, each with a box of
 *  their name and health at the top left; the hero stands at the bottom
 *  left, seen from behind, with a box of their portrait, level, health
 *  and XP. Under the scene is the window: the story told a line at a time
 *  (each line a beat from Game.Battle, with its animation: a lunge, a blow
 *  landing, a miss, a foe dissolving...), then the commands, FIGHT, ITEM,
 *  GUARD and RUN, and the lists they open (which foe, which item).
 *
 *  It opens over the world: white flashes, then blinds close, then the
 *  scene comes in. It ends by fading to black and back to the world (or,
 *  beaten, to game over).
 *
 *  Keys: arrows pick, Enter or Space confirms (and hurries the story on),
 *  Esc goes back. On the handheld the stick, A and B.
 *  ========================= */

(function() {
    'use strict';

    const Keys = Game.Keys;
    const Screens = Game.Screens;
    const {clamp} = Game.Util;

    // Timings, in ms.
    const INTRO_FLASH = 450;     // the world flashes
    const INTRO_BLINDS = 450;    // black blinds close over it
    const INTRO_ENTER = 450;     // the scene: everyone slides in
    const INTRO = INTRO_FLASH + INTRO_BLINDS + INTRO_ENTER;
    const OUTRO_DARK = 450;      // the scene fades to black
    const OUTRO_LIGHT = 450;     // then the black off the world
    const OUTRO_LOST = 1100;     // beaten: fades to red, then game over
    const CPS = 55;              // the story typed, characters a second
    const HOLD = 1200;           // a line stays this long once typed, then moves on
    const LUNGE = 280;           // a lunge; its blow lands part way through

    // Layout, for the 800×700 canvas.
    const PANEL_Y = 482;         // the window under the scene
    const FOE_FEET = 270;        // where the foes stand
    const FOE_CENTERS = [[575], [490, 665], [435, 575, 712], [412, 520, 628, 736]];
    const DAIS = {x: 575, y: 272, rx: 215, ry: 38};
    const HERO = {x: 200, feet: 476, size: 192};
    const HERO_DAIS = {x: 200, y: 470, rx: 180, ry: 34};
    const HERO_BOX = {x: 440, y: 336, w: 340, h: 128};

    const COMMANDS = [['FIGHT', 'fight'], ['ITEM', 'item'], ['GUARD', 'guard'], ['RUN', 'run']];

    // A battle begins (Game.Battle.begin): show it.
    Game.Events.on('battle.started', () => {
        if (!Screens.has('battle')) Screens.open('battle');
    });
    Game.Events.on('creative.changed', ({enabled}) => {
        const battle = Game.Battle.current();
        if (enabled && battle && battle.over !== 'lost') {
            Game.Battle.end();
            Screens.close('battle');
            if (Game.Clock.isSleeping() && !Screens.has('sleep')) Screens.open('sleep');
        }
    });

    const ease = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
    const playerEid = () => Game.world.playerEid;
    const heroMaxHp = () => Math.max(1, Game.Effects.maxHp(playerEid()));

    // Each 32px sprite pixel fills a whole 5x5, 4x4 or 3x3 block on the battle canvas.
    function foeSpot(i, n) {
        const xs = FOE_CENTERS[n - 1];
        const size = 32 * (n === 4 ? 3 : n === 3 ? 4 : 5);
        return {x: xs[i], feet: FOE_FEET, size, y: FOE_FEET - size / 2};
    }

    Screens.define('battle', {
        create() {
            const battle = Game.Battle.current();
            if (!battle) return false;
            Game.Soundscape.battleStart();
            this.battle = battle;
            this.opaque = false;            // the world shows through the intro, until the blinds close
            this.start = Date.now();
            this.mode = 'intro';            // intro, story, command, target, item, outro
            this.queue = Game.Battle.opening();
            this.beat = null;
            this.command = 0;
            this.commands = COMMANDS.concat(Game.Combat.talents.filter(t => (!t.parent || t.action) && Game.state.talents.includes(t.id))
                .map(t => [t.name, 'talent', t.id]));
            this.target = 0;
            this.items = [];
            this.itemAt = 0;
            this.note = null;               // said in place of the prompt (nothing to use...)
            this.down = new Set();          // foes whose fall has been shown
            // The health shown (it runs down to what the story's reached).
            const hp = this.queue.length ? this.queue[0].hp : {hero: hpNow(), foes: battle.foes.map(f => f.hp)};
            this.shown = {hero: hp.hero, foes: hp.foes.slice()};
            this.aim = {hero: hp.hero, foes: hp.foes.slice()};
            this.pendingHp = null;
            this.anims = {};                // by who ('hero', 'f0'...): {kind, at, dur}
            this.fx = [];                   // numbers, slashes, sparkles...
            this.shake = null;
            this.flash = null;
        },

        update(dt, now) {
            const t = now - this.start;
            if (this.mode === 'intro') {
                if (t >= INTRO_FLASH + INTRO_BLINDS) this.opaque = true;
                if (t >= INTRO) this.nextBeat(now);
            } else if (this.mode === 'story') {
                if (this.beat && !this.beforeChoice() && now >= this.beatEnds()) this.nextBeat(now);
            } else if (this.mode === 'outro') {
                const lost = this.battle.over === 'lost';
                if (!lost && now - this.outroAt >= OUTRO_DARK) this.opaque = false;
                if (now - this.outroAt >= (lost ? OUTRO_LOST : OUTRO_DARK + OUTRO_LIGHT)) this.finish();
            }

            // The health bars run towards what the story's reached.
            if (this.pendingHp && now >= this.pendingHp.at) {
                this.aim = {hero: this.pendingHp.hp.hero, foes: this.pendingHp.hp.foes.slice()};
                this.pendingHp = null;
            }
            const run = (shown, aim, max) => {
                const step = Math.max(1, max) * 1.4 * dt;
                return Math.abs(aim - shown) <= step ? aim : shown + Math.sign(aim - shown) * step;
            };
            this.shown.hero = run(this.shown.hero, this.aim.hero, heroMaxHp());
            this.battle.foes.forEach((f, i) => {
                this.shown.foes[i] = run(this.shown.foes[i] || 0, this.aim.foes[i] || 0, f.maxHp);
            });
            this.fx = this.fx.filter(f => now < f.at + f.dur);
        },

        input(key, e) {
            e.preventDefault();
            if (e.repeat && Keys.isConfirm(key, e)) return;
            const now = Date.now();
            const confirm = Keys.isConfirm(key, e);
            const back = key === 'Escape';
            const step = Keys.direction(key);

            switch (this.mode) {
                case 'intro':
                    if (confirm) this.start = now - INTRO;
                    break;
                case 'story':
                    if (!confirm || !this.beat) break;
                    if (!this.typed(now)) this.beat.rushed = true;
                    else this.nextBeat(now);
                    break;
                case 'outro':
                    if (confirm) this.finish();
                    break;
                case 'command':
                    if (step) {
                        // Wrap vertically within the selected column.
                        if (step[0] && (this.command ^ 1) < this.commands.length) this.command ^= 1;
                        if (step[1]) {
                            const col = this.command % 2;
                            const rows = Math.ceil((this.commands.length - col) / 2);
                            this.command = col + 2 * ((Math.floor(this.command / 2) + step[1] + rows) % rows);
                        }
                        this.note = null;
                    } else if (confirm) {
                        this.choose(now);
                    }
                    break;
                case 'target': {
                    const standing = this.standing();
                    if (step) {
                        this.note = null;
                        const at = standing.indexOf(this.target);
                        const by = step[0] || step[1];
                        this.target = standing[(at + by + standing.length) % standing.length];
                    } else if (confirm) {
                        const why = Game.Battle.unavailable(this.attack.id, this.battle.foes[this.target]);
                        if (why) this.note = why;
                        else this.act({...this.attack, target: this.target}, now);
                    } else if (back) {
                        this.mode = 'command';
                    }
                    break;
                }
                case 'item':
                    if (step) {
                        const n = this.items.length;
                        const by = step[0] + step[1] * 2;
                        this.itemAt = clamp(this.itemAt + by, 0, n - 1);
                    } else if (confirm) {
                        this.act({type: 'item', index: this.items[this.itemAt].index}, now);
                    } else if (back) {
                        this.mode = 'command';
                    }
                    break;
            }
        },

        render(context) {
            renderBattle(context, this, Date.now());
        },

        // --- The story ---

        /** The foes still up (by index), as the story has it. */
        standing() {
            return this.battle.foes.map((f, i) => i).filter(i => this.battle.foes[i].alive);
        },

        /** Whether the line under way is all typed out. */
        typed(now) {
            const b = this.beat;
            return !b || b.rushed || (now - this.beatAt) / 1000 * CPS >= b.text.length;
        },

        beforeChoice() {
            return !this.queue.length && !this.battle.over && !Game.Battle.asleep();
        },

        /** When a timed line moves on: once typed, its animation done, and a while to read it. */
        beatEnds() {
            const b = this.beat;
            const typing = b.rushed ? 0 : b.text.length / CPS * 1000;
            const anim = {die: 900, flee: 700, fall: 1000, strike: 650, miss: 600, item: 600, heal: 600}[b.kind] || 0;
            return this.beatAt + Math.max(typing, anim) + HOLD;
        },

        nextBeat(now) {
            this.beat = this.queue.shift() || null;
            if (!this.beat) {
                this.afterStory(now);
                return;
            }
            if (!this.beat.text) this.beat.text = '...';
            this.mode = 'story';
            this.beatAt = now;
            this.play(this.beat, now);
        },

        // The story's told: the commands again, or the end.
        afterStory(now) {
            if (this.battle.over) {
                this.mode = 'outro';
                this.outroAt = now;
                return;
            }
            this.mode = 'command';
            if (!this.battle.foes[this.target] || !this.battle.foes[this.target].alive) this.target = this.standing()[0] || 0;
            // Asleep, the player has no choice: the turn passes.
            if (Game.Battle.asleep()) this.act({type: 'sleep'}, now);
        },

        choose(now) {
            const [, what, id] = this.commands[this.command];
            if (what === 'fight' || what === 'talent') {
                this.note = Game.Battle.unavailable(id);
                if (this.note) {
                    return;
                }
                const talent = Game.Combat.talents.find(t => t.id === id);
                if (talent?.action === 'self' || talent?.action === 'all') {
                    this.act({type: what, id}, now);
                    return;
                }
                this.attack = {type: what, id};
                const standing = this.standing();
                if (standing.length === 1) {
                    this.act({...this.attack, target: standing[0]}, now);
                } else {
                    if (standing.indexOf(this.target) === -1) this.target = standing[0];
                    this.mode = 'target';
                }
            } else if (what === 'item') {
                this.items = Game.Battle.usableItems();
                if (!this.items.length) {
                    this.note = "You've nothing you can use.";
                } else {
                    this.itemAt = clamp(this.itemAt, 0, this.items.length - 1);
                    this.mode = 'item';
                }
            } else {
                this.act({type: what}, now);
            }
        },

        act(action, now) {
            this.note = null;
            this.queue = Game.Battle.act(action);
            this.nextBeat(now);
        },

        // The battle's over and told: back to the world, or to game over.
        finish() {
            const lost = this.battle.over === 'lost';
            Game.Battle.end();
            Screens.close(this);
            if (lost) Screens.open('gameOver');
            else if (Game.Clock.isSleeping() && !Screens.has('sleep')) Screens.open('sleep');   // still asleep: sleep it off
        },

        // --- Animations ---

        anim(who, kind, at, dur) {
            if (who === undefined || who === 'item') return;
            this.anims[who === 'hero' ? 'hero' : 'f' + who] = {kind, at, dur};
        },

        animOf(who, now) {
            const a = this.anims[who === 'hero' ? 'hero' : 'f' + who];
            if (!a || now < a.at) return null;
            return {kind: a.kind, p: clamp((now - a.at) / a.dur, 0, 1), done: now >= a.at + a.dur};
        },

        /** Where `who` ('hero' or a foe's index) is on the scene: {x, y} of its middle. */
        spot(who) {
            if (who === 'hero') return {x: HERO.x, y: HERO.feet - HERO.size / 2};
            const s = foeSpot(who, this.battle.foes.length);
            return {x: s.x, y: s.y};
        },

        // Start beat `b`'s animation: who lunges, what lands, the numbers.
        play(b, now) {
            const meteor = b.talent === 'meteor';
            const fire = b.breath || b.talent === 'firebolt' || meteor;
            const lingering = ['poison','burn','combustion'].includes(b.talent);
            const lunges = !fire && !lingering && b.actor !== undefined && b.actor !== 'item' && ['strike', 'miss', 'warded'].indexOf(b.kind) !== -1;
            const hit = now + (fire ? 300 : lunges ? LUNGE * 0.55 : b.actor === 'item' ? 150 : 0);
            if (lunges) this.anim(b.actor, 'lunge', now, LUNGE);
            const at = b.target !== undefined ? this.spot(b.target) : this.spot('hero');
            const onHero = b.target === 'hero';
            if (fire) this.fx.push({kind: 'breath', from: meteor ? {x: at.x - 110, y: -20} : this.spot(b.actor), to: at, at: now, dur: 500});

            const lands = {delay: Math.max(0, hit - now) / 1000};   // a sound, as the blow lands
            switch (b.kind) {
                case 'strike':
                    // (A bomb's blast isn't a blow.)
                    if (b.guarded) Game.Soundscape.combat('guard', lands);
                    else if (b.actor !== 'item') Game.Soundscape.combat(b.critical ? 'critical' : 'hit', lands);
                    this.anim(b.target, 'hurt', hit, 450);
                    const numberColor = b.critical ? '#ffe14d' : b.talent === 'poison' ? '#91dc70' : lingering ? '#ff995c' : '#fff';
                    this.number(at, String(b.amount), numberColor, hit, b.critical ? 40 : 32);
                    if (b.actor === 'hero' && !fire && !lingering) this.fx.push({kind: 'slash', x: at.x, y: at.y, at: hit - 60, dur: 260});
                    if (b.actor === 'item' || meteor || b.talent === 'combustion') this.fx.push({kind: 'boom', x: at.x, y: at.y, at: meteor ? hit : now, dur: 500});
                    if (onHero) {
                        this.shake = {at: hit, dur: 320, amp: b.critical ? 14 : 8};
                        this.flash = {at: hit, dur: 220, rgb: '200,0,0', alpha: 0.35};
                    } else if (b.critical) {
                        this.shake = {at: hit, dur: 300, amp: 10};
                    }
                    if (b.critical) this.flash = {at: hit, dur: 140, rgb: '255,255,255', alpha: 0.6};
                    break;
                case 'levelUp':
                    Game.Fanfare.levelUp({level: b.level, gains: Game.Combat.levelGains(b.level)});
                    break;
                case 'miss':
                    Game.Soundscape.combat('miss', {delay: Math.max(0, hit - now - 60) / 1000});   // the whoosh just ahead of the dodge
                    this.anim(b.target, 'dodge', hit, 380);
                    this.number(at, 'MISS', '#9cf', hit, 26);
                    break;
                case 'warded':
                    this.number(at, 'WARD', '#bdf', hit, 26);
                    this.flash = {at: hit, dur: 260, rgb: '120,170,255', alpha: 0.3};
                    break;
                case 'heal':
                    this.number(this.spot('hero'), '+' + b.amount, '#7f7', now, 32);
                    this.fx.push({kind: 'sparkle', x: HERO.x, y: HERO.feet - 40, at: now, dur: 900});
                    break;
                case 'die':
                    this.anim(b.target, 'die', now, 800);
                    this.down.add(b.target);
                    break;
                case 'item':
                    this.fx.push({kind: 'icon', item: b.item, x: HERO.x, y: HERO.feet - HERO.size - 10, at: now, dur: 900});
                    break;
                case 'guard':
                    this.anim('hero', 'guard', now, 700);
                    break;
                case 'flee':
                    this.anim('hero', 'flee', now, 600);
                    break;
                case 'fall':
                    this.anim('hero', 'fall', now, 1000);
                    break;
            }
            this.pendingHp = {at: hit, hp: b.hp};
        },

        number(at, text, color, when, px) {
            this.fx.push({kind: 'number', x: at.x, y: at.y - 30, text, color, px, at: when, dur: 950});
        }
    });

    function hpNow() {
        const h = Game.ECS.getComponent(playerEid(), 'health');
        return h ? Math.max(0, h.hp) : 0;
    }

    // --- Drawing ---

    function renderBattle(ctx, s, now) {
        const W = ctx.canvas.width, H = ctx.canvas.height;
        const t = now - s.start;
        ctx.save();
        ctx.textBaseline = 'alphabetic';

        // The intro over the world: flashes, then blinds.
        if (s.mode === 'intro' && t < INTRO_FLASH + INTRO_BLINDS) {
            if (t < INTRO_FLASH) {
                ctx.fillStyle = 'rgba(255,255,255,' + (0.8 * Math.abs(Math.sin(t / INTRO_FLASH * Math.PI * 3))).toFixed(3) + ')';
                ctx.fillRect(0, 0, W, H);
            } else {
                const p = (t - INTRO_FLASH) / INTRO_BLINDS;
                const bars = 10, bh = Math.ceil(H / bars);
                ctx.fillStyle = '#000';
                for (let i = 0; i < bars; i++) {
                    const w = W * clamp(p * 1.25 - (i % 2) * 0.15, 0, 1);
                    ctx.fillRect(i % 2 ? W - w : 0, i * bh, w, bh);
                }
            }
            ctx.restore();
            return;
        }
        // The outro's second half: the black lifting off the world.
        if (s.mode === 'outro' && s.battle.over !== 'lost' && now - s.outroAt >= OUTRO_DARK) {
            const p = (now - s.outroAt - OUTRO_DARK) / OUTRO_LIGHT;
            ctx.fillStyle = 'rgba(0,0,0,' + (1 - clamp(p, 0, 1)).toFixed(3) + ')';
            ctx.fillRect(0, 0, W, H);
            ctx.restore();
            return;
        }

        const enter = s.mode === 'intro' ? ease((t - INTRO_FLASH - INTRO_BLINDS) / INTRO_ENTER) : 1;

        // The scene, shaken by a heavy blow.
        ctx.save();
        if (s.shake && now >= s.shake.at && now < s.shake.at + s.shake.dur) {
            const amp = s.shake.amp * (1 - (now - s.shake.at) / s.shake.dur);
            ctx.translate(Math.round((Math.random() * 2 - 1) * amp), Math.round((Math.random() * 2 - 1) * amp));
        }
        drawBackdrop(ctx, W, now);
        drawDais(ctx, DAIS, enter);
        drawDais(ctx, HERO_DAIS, enter);
        drawFoes(ctx, s, now, enter);
        drawHero(ctx, s, now, enter);
        drawFx(ctx, s, now);
        ctx.restore();

        drawFoeBoxes(ctx, s, now, enter);
        drawHeroBox(ctx, s, enter);
        drawWindow(ctx, s, now, W, H);

        if (s.flash && now >= s.flash.at && now < s.flash.at + s.flash.dur) {
            const a = s.flash.alpha * (1 - (now - s.flash.at) / s.flash.dur);
            ctx.fillStyle = 'rgba(' + s.flash.rgb + ',' + a.toFixed(3) + ')';
            ctx.fillRect(0, 0, W, H);
        }
        if (s.mode === 'outro') {
            const lost = s.battle.over === 'lost';
            const p = clamp((now - s.outroAt) / (lost ? OUTRO_LOST : OUTRO_DARK), 0, 1);
            ctx.fillStyle = (lost ? 'rgba(40,0,0,' : 'rgba(0,0,0,') + p.toFixed(3) + ')';
            ctx.fillRect(0, 0, W, H);
        }
        ctx.restore();
    }

    // The dungeon behind the fight: a stone wall and a flagstone floor,
    // drawn once (with its own random stones) and kept; the torches flicker live.
    let backdrop = null;
    function backdropCanvas(W) {
        if (backdrop && backdrop.width === W) return backdrop;
        const c = document.createElement('canvas');
        if (!c.getContext) return null;
        c.width = W;
        c.height = PANEL_Y;
        const g = c.getContext('2d');
        let seed = 7;
        const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const WALL = 300;

        // The wall: courses of stone, each its own shade.
        g.fillStyle = '#141218';
        g.fillRect(0, 0, W, WALL);
        const rowH = 30, brickW = 72;
        for (let row = 0; row * rowH < WALL; row++) {
            const y = row * rowH;
            for (let x = -(row % 2) * brickW / 2; x < W; x += brickW) {
                const v = 38 + Math.floor(rand() * 16);
                g.fillStyle = `rgb(${v},${v - 3},${v + 7})`;
                g.fillRect(x + 2, y + 2, brickW - 4, rowH - 4);
                g.fillStyle = 'rgba(255,255,255,0.06)';
                g.fillRect(x + 2, y + 2, brickW - 4, 3);
                g.fillStyle = 'rgba(0,0,0,0.25)';
                g.fillRect(x + 2, y + rowH - 6, brickW - 4, 4);
                if (rand() < 0.18) {   // a crack
                    g.strokeStyle = 'rgba(0,0,0,0.35)';
                    g.lineWidth = 1;
                    g.beginPath();
                    const cx = x + 10 + rand() * (brickW - 20);
                    g.moveTo(cx, y + 4);
                    g.lineTo(cx + (rand() - 0.5) * 12, y + rowH / 2);
                    g.lineTo(cx + (rand() - 0.5) * 16, y + rowH - 5);
                    g.stroke();
                }
            }
        }
        // Darker up into the gloom.
        let shade = g.createLinearGradient(0, 0, 0, WALL);
        shade.addColorStop(0, 'rgba(0,0,0,0.7)');
        shade.addColorStop(0.6, 'rgba(0,0,0,0.15)');
        shade.addColorStop(1, 'rgba(0,0,0,0.35)');
        g.fillStyle = shade;
        g.fillRect(0, 0, W, WALL);

        // The floor: flagstones going off towards the wall.
        const floor = g.createLinearGradient(0, WALL, 0, PANEL_Y);
        floor.addColorStop(0, '#221f1b');
        floor.addColorStop(1, '#3d362d');
        g.fillStyle = floor;
        g.fillRect(0, WALL, W, PANEL_Y - WALL);
        g.strokeStyle = 'rgba(0,0,0,0.4)';
        g.lineWidth = 2;
        for (let k = 1; k <= 6; k++) {
            const y = WALL + (PANEL_Y - WALL) * Math.pow(k / 6, 1.7);
            g.beginPath();
            g.moveTo(0, y);
            g.lineTo(W, y);
            g.stroke();
        }
        const vx = W / 2, vy = 60;
        for (let x = -900; x <= W + 900; x += 130) {
            const along = (WALL - vy) / (PANEL_Y - vy);
            g.beginPath();
            g.moveTo(x, PANEL_Y);
            g.lineTo(x + (vx - x) * (1 - along), WALL);
            g.stroke();
        }
        // The foot of the wall in shadow, and the sides in the dark.
        shade = g.createLinearGradient(0, WALL - 10, 0, WALL + 40);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(0.3, 'rgba(0,0,0,0.6)');
        shade.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = shade;
        g.fillRect(0, WALL - 10, W, 50);
        const side = g.createRadialGradient(W / 2, PANEL_Y * 0.55, PANEL_Y * 0.3, W / 2, PANEL_Y * 0.55, W * 0.75);
        side.addColorStop(0, 'rgba(0,0,0,0)');
        side.addColorStop(1, 'rgba(0,0,0,0.65)');
        g.fillStyle = side;
        g.fillRect(0, 0, W, PANEL_Y);
        backdrop = c;
        return c;
    }

    const TORCHES = [{x: 352, y: 118}, {x: 778, y: 118}];

    function drawBackdrop(ctx, W, now) {
        const bg = backdropCanvas(W);
        if (bg) ctx.drawImage(bg, 0, 0);
        else {
            ctx.fillStyle = '#1b1820';
            ctx.fillRect(0, 0, W, PANEL_Y);
        }
        // Torches: a glow on the stone, a bracket, a flickering flame.
        TORCHES.forEach((torch, i) => {
            const f = 0.88 + 0.08 * Math.sin(now / 95 + i * 2) + 0.05 * Math.sin(now / 41 + i);
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            Game.Draw.softGlow(ctx, torch.x, torch.y, 190 * f, 0.32, [255, 170, 80], [200, 70, 20]);
            ctx.restore();
            ctx.fillStyle = '#2a2018';
            ctx.fillRect(torch.x - 4, torch.y + 4, 8, 26);
            ctx.fillStyle = '#4a3a2a';
            ctx.fillRect(torch.x - 9, torch.y + 2, 18, 6);
            ctx.fillStyle = '#ff8a1e';
            ctx.beginPath();
            ctx.ellipse(torch.x, torch.y - 6 * f, 8, 15 * f, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ffe27a';
            ctx.beginPath();
            ctx.ellipse(torch.x, torch.y - 2 * f, 4, 8 * f, 0, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    // A raised stone disc to stand on.
    function drawDais(ctx, d, enter) {
        ctx.save();
        ctx.globalAlpha = enter;
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.beginPath();
        ctx.ellipse(d.x, d.y + 8, d.rx + 6, d.ry + 4, 0, 0, Math.PI * 2);
        ctx.fill();
        const g = ctx.createLinearGradient(0, d.y - d.ry, 0, d.y + d.ry);
        g.addColorStop(0, '#6a604f');
        g.addColorStop(1, '#3a342b');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(d.x, d.y, d.rx, d.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,240,210,0.18)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(d.x, d.y - 2, d.rx - 10, d.ry - 7, 0, Math.PI, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
    }

    // Offsets for an animation `a` ({kind, p}) on someone facing `dir` (1: right and up, at the foes).
    function animOffset(a, dirX, dirY) {
        if (!a) return {x: 0, y: 0};
        const arc = Math.sin(a.p * Math.PI);
        switch (a.kind) {
            case 'lunge': return {x: dirX * 44 * arc, y: dirY * 34 * arc};
            case 'hurt': return {x: (a.done ? 0 : Math.sin(a.p * Math.PI * 8) * 7 * (1 - a.p)), y: 0};
            case 'dodge': return {x: -dirX * 36 * arc, y: 0};
            default: return {x: 0, y: 0};
        }
    }

    const blinking = a => a && a.kind === 'hurt' && !a.done && Math.floor(a.p * 7) % 2 === 1;

    function drawFoes(ctx, s, now, enter) {
        const n = s.battle.foes.length;
        s.battle.foes.forEach((f, i) => {
            if (f.gone) return;
            const a = s.animOf(i, now);
            if (s.down.has(i) && (!a || a.kind !== 'die' || a.done)) return;
            const spot = foeSpot(i, n);
            const off = animOffset(a, -1, 1);
            const bob = Math.sin(now / 1000 * 2.4 + i * 1.7) * 3;
            const x = Math.round(spot.x - spot.size / 2 + off.x + (1 - enter) * 460);
            const y = Math.round(spot.feet - spot.size + off.y + bob);
            if (blinking(a)) return;

            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.35)';
            ctx.beginPath();
            ctx.ellipse(spot.x + off.x + (1 - enter) * 460, spot.feet - 2, spot.size * 0.32, 9, 0, 0, Math.PI * 2);
            ctx.fill();
            const img = Game.Draw.sprite(f.sprite, f.tint);
            const dying = a && a.kind === 'die' ? a.p : 0;
            if (img) {
                const pic = dying ? dissolved(img, dying) : img;
                ctx.imageSmoothingEnabled = false;
                // Mirrored to face the hero (the side views face right).
                ctx.translate(x + spot.size, y);
                ctx.scale(-1, 1);
                if (pic === img) {
                    const h = img.naturalHeight || img.height;
                    ctx.drawImage(img, 0, 0, h, h, 0, 0, spot.size, spot.size);
                } else if (pic) {
                    ctx.drawImage(pic, 0, 0, spot.size, spot.size);
                } else {
                    ctx.globalAlpha = 1 - dying;
                    ctx.drawImage(img, 0, 0, spot.size, spot.size);
                }
            } else {
                ctx.globalAlpha = 1 - dying;
                ctx.font = Game.font(spot.size * 0.7);
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = f.color;
                ctx.fillText(f.glyph, x + spot.size / 2, y + spot.size / 2);
            }
            ctx.restore();
        });

        // Picking a foe: an arrow bobbing over it.
        if (s.mode === 'target') {
            const spot = foeSpot(s.target, n);
            const y = spot.feet - spot.size - 18 + Math.sin(now / 130) * 5;
            ctx.fillStyle = '#ffe14d';
            ctx.strokeStyle = '#000';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(spot.x - 14, y - 14);
            ctx.lineTo(spot.x + 14, y - 14);
            ctx.lineTo(spot.x, y + 2);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
    }

    // A foe falling: its pixels drop away at random, reddening as they go.
    const DISSOLVE_MASK = Array.from({length: 32 * 32}, () => Math.random());
    let dissolveCanvas = null;
    function dissolved(img, p) {
        try {
            if (!dissolveCanvas) {
                dissolveCanvas = document.createElement('canvas');
                dissolveCanvas.width = dissolveCanvas.height = 32;
            }
            const g = dissolveCanvas.getContext('2d');
            const h = img.naturalHeight || img.height;
            g.clearRect(0, 0, 32, 32);
            g.drawImage(img, 0, 0, h, h, 0, 0, 32, 32);
            const data = g.getImageData(0, 0, 32, 32);
            const px = data.data;
            const red = Math.min(1, p * 1.6) * 0.75;
            for (let k = 0; k < 32 * 32; k++) {
                if (DISSOLVE_MASK[k] < p) { px[k * 4 + 3] = 0; continue; }
                px[k * 4] += (255 - px[k * 4]) * red;
                px[k * 4 + 1] *= 1 - red * 0.7;
                px[k * 4 + 2] *= 1 - red * 0.7;
            }
            g.putImageData(data, 0, 0);
            return dissolveCanvas;
        } catch (e) {
            return null;   // (can't read the pixels: it just fades)
        }
    }

    function drawHero(ctx, s, now, enter) {
        const a = s.animOf('hero', now);
        const over = s.battle.over;
        if ((over === 'fled' || over === 'escaped') && a && a.kind === 'flee' && a.done) return;
        if (blinking(a)) return;
        const off = animOffset(a, 1, -1);
        let x = HERO.x - HERO.size / 2 + off.x - (1 - enter) * 420;
        let y = HERO.feet - HERO.size + off.y;
        let alpha = 1;
        if (a && a.kind === 'flee') x -= ease(a.p) * 460;
        if (a && a.kind === 'fall') {
            y += a.p * 26;
            alpha = 1 - a.p * 0.6;
        }
        if ((over === 'lost') && a && a.kind === 'fall' && a.done) alpha = 0.4;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath();
        ctx.ellipse(x + HERO.size / 2, HERO.feet - 4, HERO.size * 0.3, 10, 0, 0, Math.PI * 2);
        ctx.fill();
        // From behind: the idle strip, looping.
        const img = Game.Draw.sprite('heroIdleUp');
        if (img) {
            const h = img.naturalHeight || img.height;
            const frames = Math.max(1, Math.round((img.naturalWidth || img.width) / h));
            const frame = Math.floor(now / 1000 * 6) % frames;
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(img, frame * h, 0, h, h, x, y, HERO.size, HERO.size);
        } else {
            ctx.font = Game.font(120);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = 'royalBlue';
            ctx.fillText('@', x + HERO.size / 2, y + HERO.size / 2);
        }
        // Guarding: a shimmer of blue in front.
        if (a && a.kind === 'guard' || (s.battle.guarding && s.mode !== 'command')) {
            const p = a && a.kind === 'guard' ? a.p : 1;
            ctx.globalAlpha = alpha * (0.5 + 0.3 * Math.sin(now / 120)) * Math.min(1, p * 3);
            ctx.strokeStyle = '#8cf';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.ellipse(x + HERO.size / 2 + 30, y + HERO.size * 0.5, HERO.size * 0.42, HERO.size * 0.5, 0, -Math.PI * 0.75, Math.PI * 0.05);
            ctx.stroke();
        }
        ctx.restore();
    }

    function drawFx(ctx, s, now) {
        for (const f of s.fx) {
            if (now < f.at) continue;
            const p = clamp((now - f.at) / f.dur, 0, 1);
            ctx.save();
            switch (f.kind) {
                case 'number': {
                    const rise = ease(Math.min(1, p * 2.5)) * 36;
                    ctx.globalAlpha = p < 0.7 ? 1 : (1 - p) / 0.3;
                    ctx.font = Game.font(f.px || 32);
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    ctx.lineWidth = 6;
                    ctx.strokeStyle = '#000';
                    ctx.strokeText(f.text, f.x, f.y - rise);
                    ctx.fillStyle = f.color;
                    ctx.fillText(f.text, f.x, f.y - rise);
                    break;
                }
                case 'slash':
                    // Three quick strokes across the foe.
                    ctx.strokeStyle = 'rgba(255,255,255,' + (1 - p).toFixed(3) + ')';
                    ctx.lineWidth = 5;
                    ctx.lineCap = 'round';
                    for (let k = 0; k < 3; k++) {
                        const q = clamp(p * 2.2 - k * 0.25, 0, 1);
                        if (!q) continue;
                        const x0 = f.x + 40 - k * 24, y0 = f.y - 60;
                        ctx.beginPath();
                        ctx.moveTo(x0, y0);
                        ctx.lineTo(x0 - 80 * q, y0 + 110 * q);
                        ctx.stroke();
                    }
                    break;
                case 'breath':
                    for (let k = 0; k < 12; k++) {
                        const t = p * 1.7 - k * 0.06;
                        if (t < 0 || t > 1) continue;
                        const x = f.from.x + (f.to.x - f.from.x) * t;
                        const y = f.from.y + (f.to.y - f.from.y) * t + Math.sin(k * 2) * t * 16;
                        Game.Draw.softGlow(ctx, x, y, 8 + 17 * t, 0.85, [255, 230, 110], [240, 50, 0]);
                    }
                    break;
                case 'boom':
                    ctx.globalCompositeOperation = 'lighter';
                    Game.Draw.softGlow(ctx, f.x, f.y, 40 + 120 * ease(p), 0.9 * (1 - p), [255, 230, 150], [255, 80, 0]);
                    break;
                case 'sparkle':
                    ctx.fillStyle = 'rgba(140,255,140,' + (1 - p).toFixed(3) + ')';
                    for (let k = 0; k < 8; k++) {
                        const sx = f.x + Math.sin(k * 2.4) * 60;
                        const sy = f.y - p * 120 - (k % 3) * 24;
                        ctx.fillRect(sx - 1, sy - 6, 3, 13);
                        ctx.fillRect(sx - 6, sy - 1, 13, 3);
                    }
                    break;
                case 'icon': {
                    const img = Game.Draw.itemSprite(f.item);
                    ctx.globalAlpha = p < 0.7 ? 1 : (1 - p) / 0.3;
                    if (img) {
                        ctx.imageSmoothingEnabled = false;
                        ctx.drawImage(img, f.x - 24, f.y - ease(p) * 30 - 24, 48, 48);
                    }
                    break;
                }
            }
            ctx.restore();
        }
    }

    // --- The boxes and the window ---

    // A window in the old style: deep blue, a white border.
    function windowBox(ctx, x, y, w, h, border) {
        ctx.save();
        roundRect(ctx, x, y, w, h, 8);
        const g = ctx.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, 'rgba(36,52,170,0.96)');
        g.addColorStop(1, 'rgba(14,22,92,0.96)');
        ctx.fillStyle = g;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = border || '#f4f4ff';
        ctx.stroke();
        roundRect(ctx, x + 5, y + 5, w - 10, h - 10, 5);
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.stroke();
        ctx.restore();
    }

    function roundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    // A health bar: green, then yellow under half, red under a fifth.
    function hpBar(ctx, x, y, w, h, share) {
        share = clamp(share, 0, 1);
        ctx.fillStyle = '#111';
        ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
        ctx.fillStyle = '#3a3a3a';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = share > 0.5 ? '#3fd45a' : share > 0.2 ? '#f2c230' : '#ec3b3b';
        ctx.fillRect(x, y, Math.round(w * share), h);
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(x, y, Math.round(w * share), Math.max(1, Math.floor(h / 3)));
    }

    function fitText(ctx, text, maxWidth) {
        if (ctx.measureText(text).width <= maxWidth) return text;
        while (text.length > 1 && ctx.measureText(text + '…').width > maxWidth) text = text.slice(0, -1);
        return text + '…';
    }

    function drawFoeBoxes(ctx, s, now, enter) {
        ctx.save();
        ctx.globalAlpha = enter;
        s.battle.foes.forEach((f, i) => {
            const x = 20 - (1 - enter) * 340, y = 18 + i * 68, w = 300, h = 60;
            const down = s.down.has(i) || f.gone;
            const picked = s.mode === 'target' && s.target === i;
            windowBox(ctx, x, y, w, h, picked ? '#ffe14d' : null);
            ctx.font = Game.font(20);
            ctx.textAlign = 'left';
            ctx.fillStyle = down ? '#8890b0' : '#fff';
            const portraitKey = f.portrait || (f.sprite && f.sprite + 'Portrait');
            const portrait = portraitKey && Game.Draw.sprite(portraitKey, f.tint);
            const inset = portrait ? 52 : 0;
            if (portrait) {
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(portrait, x + 6, y + 5, 50, 50);
            }
            let label = f.level ? 'Lv ' + f.level + '  ' + f.name : f.name;
            if (!down && (s.mode === 'command' || s.mode === 'target')) {
                const effects = [f.frozen && 'Frozen', f.burn && 'Burn ' + f.burn.turns, f.poison && 'Poison ' + f.poison.turns].filter(Boolean);
                if (effects.length) label += ' · ' + effects.join(', ');
            }
            ctx.fillText(fitText(ctx, label, w - 28 - inset), x + 14 + inset, y + 25);
            ctx.font = Game.font(14);
            ctx.fillStyle = '#ffd34d';
            ctx.fillText('HP', x + 14 + inset, y + 47);
            hpBar(ctx, x + 46 + inset, y + 38, w - 64 - inset, 9, (s.shown.foes[i] || 0) / Math.max(1, f.maxHp));
        });
        ctx.restore();
    }

    function drawHeroBox(ctx, s, enter) {
        const eid = playerEid();
        const desc = Game.ECS.getComponent(eid, 'descriptor') || {};
        const prog = Game.ECS.getComponent(eid, 'progress') || {level: 1, xp: 0, next: 1};
        const max = heroMaxHp();
        ctx.save();
        ctx.font = Game.font(14);
        const tags = [];
        const addTag = (text, color) => { if (text) tags.push({text, color}); };
        for (const tag of [Game.Hunger.tag(), Game.Tiredness.tag(), Game.BodyHeat.tag(), Game.BodyHeat.wetTag()]) {
            addTag(tag, '#ffd097');
        }
        if (s.battle.guarding || s.beat && (s.beat.kind === 'guard' || s.beat.guarded)) addTag('GUARD', '#bfe3ff');
        for (const label of Game.Effects.labels(eid, true)) addTag(label, '#bfe3ff');

        // Keep each label and its duration together. Grow upward so the command window stays clear.
        let offset = 0, row = 0;
        for (const tag of tags) {
            const width = ctx.measureText(tag.text).width;
            if (offset && offset + width > HERO_BOX.w - 28) {
                row++;
                offset = 0;
            }
            tag.x = offset;
            tag.row = row;
            offset += width + 14;
        }
        const extra = tags.length ? 12 + row * 18 : 0;
        const b = {...HERO_BOX, y: HERO_BOX.y - extra, h: HERO_BOX.h + extra};
        const x = b.x + (1 - enter) * 380;
        ctx.globalAlpha = enter;
        windowBox(ctx, x, b.y, b.w, b.h);
        // The portrait, framed.
        const P = 96, px = x + 14, py = b.y + 16;
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.fillRect(px, py, P, P);
        const portrait = Game.Draw.sprite('heroPortrait');
        if (portrait) {
            ctx.imageSmoothingEnabled = false;
            ctx.drawImage(portrait, px, py, P, P);
        }
        ctx.strokeStyle = '#c9b38a';
        ctx.lineWidth = 2;
        ctx.strokeRect(px, py, P, P);

        const tx = px + P + 14, tw = b.w - (tx - x) - 16;
        ctx.textAlign = 'left';
        ctx.font = Game.font(21);
        ctx.fillStyle = '#fff';
        ctx.fillText(fitText(ctx, (desc.name || 'Hero').toUpperCase(), tw - 70), tx, b.y + 36);
        ctx.textAlign = 'right';
        ctx.font = Game.font(17);
        ctx.fillStyle = '#ffd34d';
        ctx.fillText('Lv ' + prog.level, tx + tw, b.y + 36);
        ctx.textAlign = 'left';
        ctx.font = Game.font(14);
        ctx.fillText('HP', tx, b.y + 60);
        hpBar(ctx, tx + 30, b.y + 51, tw - 30, 11, s.shown.hero / max);
        ctx.textAlign = 'right';
        ctx.font = Game.font(18);
        ctx.fillStyle = '#fff';
        ctx.fillText(Math.round(s.shown.hero) + ' / ' + max, tx + tw, b.y + 86);
        // XP to the next level: a thin blue bar.
        ctx.textAlign = 'left';
        ctx.font = Game.font(12);
        ctx.fillStyle = '#8cf';
        ctx.fillText('XP', tx, b.y + 104);
        ctx.fillStyle = '#111';
        ctx.fillRect(tx + 28, b.y + 97, tw - 28, 6);
        ctx.fillStyle = '#4ab0ff';
        ctx.fillRect(tx + 28, b.y + 97, Math.round((tw - 28) * clamp(prog.xp / Math.max(1, prog.next), 0, 1)), 6);
        ctx.font = Game.font(14);
        for (const tag of tags) {
            ctx.fillStyle = tag.color;
            ctx.fillText(tag.text, px + tag.x, b.y + 131 + tag.row * 18);
        }
        ctx.restore();
    }

    function drawWindow(ctx, s, now, W, H) {
        const x = 12, y = PANEL_Y, w = W - 24, h = H - PANEL_Y - 12;
        const blink = Math.floor(now / 380) % 2 === 0;
        const hint = (keys, touch) => {
            ctx.font = Game.font(14);
            ctx.textAlign = 'left';
            ctx.fillStyle = '#9fb0e0';
            ctx.fillText(Game.controlHint(keys, touch), x + 24, y + h - 20);
        };

        if (s.mode === 'command' || s.mode === 'target') {
            const split = 452;
            windowBox(ctx, x, y, split - x, h);
            windowBox(ctx, split + 12, y, W - 12 - split - 12, h);
            ctx.font = Game.font(24);
            ctx.textAlign = 'left';
            ctx.fillStyle = s.note ? '#ffd0a0' : '#fff';
            const selected = Game.Combat.talents.find(t => t.id === s.commands[s.command][2]);
            const prompt = s.note || (s.mode === 'target' ? 'Attack which foe?' : selected?.desc || 'What will you do?');
            Game.Draw.wrapLines(ctx, prompt, split - x - 48).forEach((line, i) => ctx.fillText(line, x + 24, y + 50 + i * 34));
            if (s.mode === 'target') hint('Arrows: pick   Enter: attack   Esc: back', 'Stick: pick   A: attack   B: back');

            const rx = split + 12;
            if (s.mode === 'command') {
                ctx.font = Game.font(s.commands.length > 4 ? 20 : 26);
                const spacing = h / (Math.ceil(s.commands.length / 2) + 1);
                s.commands.forEach(([label, , id], i) => {
                    const cx = rx + 34 + (i % 2) * 152, cy = y + spacing * (1 + Math.floor(i / 2));
                    ctx.fillStyle = Game.Battle.unavailable(id) ? '#8791a8' : '#fff';
                    ctx.fillText(label, cx, cy, 140);
                    if (i === s.command && blink) cursor(ctx, cx - 30, cy - 9);
                });
            } else {
                ctx.font = Game.font(21);
                s.standing().forEach((i, row) => {
                    const cy = y + 54 + row * 44;
                    ctx.fillStyle = '#fff';
                    ctx.fillText(fitText(ctx, s.battle.foes[i].name, 240), rx + 50, cy);
                    if (i === s.target && blink) cursor(ctx, rx + 22, cy - 8);
                });
            }
            return;
        }

        windowBox(ctx, x, y, w, h);
        if (s.mode === 'item') {
            ctx.font = Game.font(20);
            ctx.textAlign = 'left';
            ctx.fillStyle = '#ffd34d';
            ctx.fillText('Use which item?', x + 24, y + 34);
            const ROWS = 3, top = clamp(Math.floor(s.itemAt / 2) - 1, 0, Math.max(0, Math.ceil(s.items.length / 2) - ROWS));
            ctx.font = Game.font(19);
            for (let k = top * 2; k < Math.min(s.items.length, (top + ROWS) * 2); k++) {
                const {item} = s.items[k];
                const cx = x + 56 + (k % 2) * 370, cy = y + 70 + (Math.floor(k / 2) - top) * 34;
                const img = Game.Draw.itemSprite(item);
                if (img) {
                    ctx.imageSmoothingEnabled = false;
                    ctx.drawImage(img, cx, cy - 20, 26, 26);
                }
                ctx.fillStyle = Game.Draw.rarityColor(item.rarity);
                ctx.fillText(fitText(ctx, Game.Items.nameWithCount(item), 300), cx + 34, cy);
                if (k === s.itemAt && blink) cursor(ctx, cx - 26, cy - 8);
            }
            if (top > 0) arrow(ctx, x + w - 30, y + 54, -1);
            if ((top + ROWS) * 2 < s.items.length) arrow(ctx, x + w - 30, y + 142, 1);
            const chosen = s.items[s.itemAt];
            if (chosen && chosen.item.desc) {
                ctx.font = Game.font(15);
                ctx.fillStyle = '#cfe0ff';
                Game.Draw.wrapLines(ctx, chosen.item.desc, w - 48).slice(0, 1).forEach(line => ctx.fillText(line, x + 24, y + 168));
            }
            ctx.textAlign = 'right';
            ctx.font = Game.font(14);
            ctx.fillStyle = '#9fb0e0';
            ctx.fillText(Game.controlHint('Arrows: choose   Enter: use   Esc: back', 'Stick: choose   A: use   B: back'), x + w - 24, y + h - 14);
            return;
        }

        // The story: the line under way, typed out.
        const b = s.beat;
        if (!b) return;
        const shown = b.rushed ? b.text : b.text.slice(0, Math.floor((now - s.beatAt) / 1000 * CPS));
        ctx.font = Game.font(24);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#fff';
        Game.Draw.wrapLines(ctx, shown, w - 64).slice(0, 4).forEach((line, i) => ctx.fillText(line, x + 28, y + 50 + i * 36));
        const paused = s.beforeChoice();
        const action = s.typed(now) ? (paused ? 'continue' : 'skip') : 'show line';
        const pace = paused ? 'Your turn next' : 'Auto-advance';
        hint(pace + '   Enter to ' + action, pace + '   A to ' + action);
        if (paused && s.typed(now) && blink && s.mode === 'story') {
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.moveTo(x + w - 40, y + h - 32);
            ctx.lineTo(x + w - 22, y + h - 32);
            ctx.lineTo(x + w - 31, y + h - 20);
            ctx.closePath();
            ctx.fill();
        }
    }

    // The menu cursor: a white pointing hand's worth of triangle.
    function cursor(ctx, x, y) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(x, y - 10);
        ctx.lineTo(x + 16, y);
        ctx.lineTo(x, y + 10);
        ctx.closePath();
        ctx.fill();
    }

    // A small up (-1) or down (1) arrow: more of the list that way.
    function arrow(ctx, x, y, dir) {
        ctx.fillStyle = '#cfe0ff';
        ctx.beginPath();
        ctx.moveTo(x - 8, y - dir * 5);
        ctx.lineTo(x + 8, y - dir * 5);
        ctx.lineTo(x, y + dir * 6);
        ctx.closePath();
        ctx.fill();
    }
})();
