/** =========================
 *  Fishing screens: aiming a cast, the cast playing out, the catch, the
 *  stringer and cleaning, the tackle box and gathering bait, the catch
 *  log, and Nils at the shore (Game.Angler). See Game.Screens; the fishing itself is Game.Fishing and Game.Tackle.
 *  Each screen holds what it's showing (the tile aimed at, the cast out, the
 *  fish landed, the cleaning or gathering under way), passes it to the
 *  fishing functions, and opens the next screen from what they return.
 *  ========================= */

(function() {
    'use strict';
    const {inBounds, clamp} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const Keys = Game.Keys;
    const Screens = Game.Screens;
    let ctx = null;
    let canvas = null;

    function bind(context) {
        ctx = context;
        canvas = context.canvas;
    }

    // The controls line (see Game.HUD) under a job that takes a while: only stopping it.
    const stopKeys = handheld => [handheld ? 'B STOP' : 'ESC STOP'];

    // --- Aiming a cast (target: the tile aimed at) ---

    /** How far the rig tied on now can be cast (tiles). */
    function aimRange() {
        return Game.Fishing.rangeFor(Game.Tackle.current());
    }

    // The fishing pole, used at the shore (see Game.Items), starts aiming.
    Game.Events.on('fishing.aimStarted', e => Screens.open('cast', {target: e.target}));

    Screens.define('cast', {
        create(args) {
            if (!args.target) return false;
            this.target = {x: args.target.x, y: args.target.y};
        },

        input(key, e) {
            e.preventDefault();
            this.keepAimInRange();
            const step = Keys.direction(key);
            if (step) this.moveAim(step[0], step[1]);
            else if (Keys.isConfirm(key, e)) this.confirm();
            else if (key === 'Escape') this.cancel();
            else if (Keys.is(key, 't')) Screens.open('tackle');
            else if (Keys.is(key, 'l')) Screens.open('log');
        },

        // For the controls line along the bottom (see Game.HUD).
        controls(handheld) {
            const tackle = Game.Tackle.owned();
            return handheld
                ? ['STICK AIM', 'A CAST', 'B PUT AWAY'].concat(tackle ? 'SELECT TACKLE' : 'SELECT RIGS / BAIT')
                : ['ARROWS AIM', 'ENTER CAST', 'ESC PUT AWAY'].concat(tackle ? 'T TACKLE' : 'T RIGS / BAIT', 'L LOG');
        },

        /** Move the aim a tile, within range of the player (for what's tied on). */
        moveAim(dx, dy) {
            const c = this.target;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!c || !p) return;
            const x = c.x + dx, y = c.y + dy;
            if (!inBounds(x, y) || !Game.Fishing.inRange(p.x, p.y, x, y, aimRange())) return;
            c.x = x;
            c.y = y;
        },

        /** After changing to a rig that doesn't cast as far: pull the aim back in toward the player. */
        keepAimInRange() {
            const c = this.target;
            const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
            if (!c || !p) return;
            const R = aimRange(), F = Game.Fishing;
            if (F.inRange(p.x, p.y, c.x, c.y, R)) return;
            // Along the same line: the farthest water in range, or failing that the farthest tile.
            const dx = c.x - p.x, dy = c.y - p.y;
            let fallback = null;
            for (let k = 32; k >= 0; k--) {
                const x = p.x + Math.round(dx * k / 32), y = p.y + Math.round(dy * k / 32);
                if (!F.inRange(p.x, p.y, x, y, R)) continue;
                if (inBounds(x, y) && Tile.isWater(Game.world.grid[y][x])) { c.x = x; c.y = y; return; }
                if (!fallback) fallback = {x, y};
            }
            if (fallback) { c.x = fallback.x; c.y = fallback.y; }
        },

        /** Cast: it plays out in real time on the 'fishing' screen (the wait, the bite, reeling in). */
        confirm() {
            const c = this.target;
            const run = Game.Fishing.startCast(c.x, c.y);
            if (run.ok && Screens.open('fishing', {run, target: c})) Game.Soundscape.cast();
            else if (run.reason === 'land') addMessage('Cast into the water!');
            else if (run.reason === 'thunder') this.cancel();
        },

        /** Put the pole away: with fish on the stringer, first decide which to clean and which to let go. */
        cancel() {
            if (Game.Fishing.stringerFish().length) {
                Game.state.stringer.row = 0;
                Screens.open('stringer');
                return;
            }
            Screens.close(this);
        },

        render(context) {
            bind(context);
            this.keepAimInRange();   // (back from the tackle box with a shorter rig)
            renderCastOverlay(this.target, Game.world.playerEid);
        }
    });

    // --- A cast out (run: the cast in progress, from Game.Fishing.startCast) ---

    // A fish on a tip-up (Game.TipUps): fought as on a cast, straight from the hook set.
    Game.Events.on('tipUp.fight', e => {
        const screen = Screens.open('fishing', {run: e.run, target: e.target, tipUp: true});
        if (screen) screen.hooked();
    });

    // --- A tip-up with no fish on (eid): bait it again, pull it up, or leave it ---

    Game.Events.on('tipUp.tend', e => Screens.open('tipUp', {eid: e.eid}));

    Screens.define('tipUp', {
        create(args) {
            if (args.eid === undefined || !Game.ECS.getComponent(args.eid, 'tipUp')) return false;
            this.eid = args.eid;
            this.sel = 0;
        },

        input(key, e) {
            e.preventDefault();
            if (e.repeat) return;
            const rows = Game.TipUps.options(this.eid);
            const step = Keys.direction(key);
            if (step && step[1] !== 0) this.sel = (this.sel + step[1] + rows.length) % rows.length;
            else if (Keys.isConfirm(key, e)) this.pick(rows[this.sel]);
            else if (key === 'Escape') Screens.close(this);
        },

        // Handheld: A does the row picked, B leaves it be.
        control(button) {
            if (button === 'A') this.pick(Game.TipUps.options(this.eid)[this.sel]);
            else if (button === 'B') Screens.close(this);
            else return false;
            return true;
        },

        pick(row) {
            if (!row || !row.ok) return;
            Game.TipUps.choose(this.eid, row.id);
            Screens.close(this);
        },

        render(context) {
            bind(context);
            renderTipUpOverlay(Game.TipUps.status(this.eid), Game.TipUps.options(this.eid), this.sel);
        }
    });

    function renderTipUpOverlay(status, rows, sel) {
        const rowH = 26, panelWidth = 460;
        const panelHeight = 110 + rows.length * rowH + 30;
        const panelX = Math.round((canvas.width - panelWidth) / 2);
        const panelY = Math.round((canvas.height - panelHeight) / 2);
        ctx.save();
        ctx.fillStyle = 'rgba(15,30,45,0.95)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#7bf';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = Game.font(24);
        ctx.fillStyle = 'yellow';
        ctx.fillText('Tip-up', panelX + 24, panelY + 32);
        ctx.font = Game.font(16);
        ctx.fillStyle = '#bcd';
        ctx.fillText(status, panelX + 24, panelY + 62, panelWidth - 48);
        let y = panelY + 96;
        rows.forEach((r, i) => {
            if (i === sel) {
                ctx.fillStyle = 'rgba(120,190,255,0.18)';
                ctx.fillRect(panelX + 20, y - rowH / 2 + 1, panelWidth - 40, rowH - 2);
                ctx.fillStyle = '#7bf';
                ctx.font = Game.font(18);
                ctx.fillText('>', panelX + 26, y);
            }
            ctx.font = Game.font(18);
            ctx.fillStyle = r.ok ? '#e8e8f0' : '#678';
            ctx.fillText(r.name, panelX + 44, y);
            if (r.why) {
                ctx.font = Game.font(16);
                ctx.fillStyle = r.ok ? '#9ab' : '#c96';
                ctx.fillText(r.why, panelX + 320, y);
            }
            y += rowH;
        });
        ctx.font = Game.font(16);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#9ab';
        ctx.fillText(Game.controlHint('Up/Down pick   Enter: do it   Esc: leave it', 'Stick: pick   A: do it   B: leave it'), canvas.width / 2, panelY + panelHeight - 18);
        ctx.restore();
    }

    Screens.define('fishing', {
        create(args) {
            if (!args.run) return false;
            this.run = args.run;
            this.target = args.target;
            this.tipUp = !!args.tipUp;
        },

        // The clock runs while waiting and reeling in.
        update(dt) {
            Game.Fishing.updateFishing(this.run, dt);
            this.closeIfDone();
        },

        // Strike at a bite, or reel in before one.
        input(key, e) {
            e.preventDefault();
            if (Keys.isConfirm(key, e)) this.strike();
            else if (key === 'Escape' && Game.Fishing.reelIn(this.run)) Game.Soundscape.reel({empty: true});
            this.closeIfDone();
        },

        // For the controls line along the bottom (see Game.HUD): while
        // waiting, setting the hook (ready for the bite) and reeling in; at
        // the bite, setting the hook; nothing to press while reeling.
        controls(handheld) {
            const phase = this.run.phase;
            const hook = handheld ? 'A SET HOOK' : 'SPACE SET HOOK';
            if (phase === 'wait') return [hook, handheld ? 'B REEL IN' : 'ESC REEL IN'];
            if (phase === 'bite') return [hook];
            return [];
        },

        // A click sets the hook, as Space does.
        click(e) {
            e.preventDefault();
            this.strike();
            this.closeIfDone();
        },

        /** Set the hook. */
        strike() {
            if (Game.Fishing.setHook(this.run) === 'hooked') this.hooked();
        },

        /** The fish is on: a splash, and the reel clicking until it's landed (see closeIfDone). */
        hooked() {
            Game.Soundscape.splash('hook');
            this.reel = Game.Soundscape.reel().sound;
        },

        /** When the cast is over: back to aiming, or on to the fish landed. */
        closeIfDone() {
            if (this.run.phase !== 'done' || !Screens.close(this)) return;
            if (this.reel) this.reel.stop(0.2);
            const landed = this.run.result && this.run.result.catch;
            if (landed && Screens.open('catch', {catch: landed, tipUp: this.tipUp})) Game.Soundscape.splash('land');
        },

        render(context) {
            bind(context);
            renderFishingOverlay(this.run, this.target, Game.world.playerEid);
        }
    });

    // --- A fish landed (catch: the choice waiting, see Game.Fishing.decide): the field guide page for a new kind, then keep or let go ---

    // Keys are ignored this long (ms) after the choice comes up: the strike or
    // reel-in being mashed shouldn't land in it and keep or lose the fish.
    const CHOICE_SETTLE = 350;

    Screens.define('catch', {
        create(args) {
            if (!args.catch) return false;
            this.catch = args.catch;
            this.tipUp = !!args.tipUp;
            this.shownAt = Date.now();
        },

        /** The choice has been up long enough to take a key. */
        settled() {
            return Date.now() - this.shownAt >= CHOICE_SETTLE;
        },

        input(key, e) {
            e.preventDefault();
            const c = this.catch;
            if (c.page === 'guide') {
                if (Keys.isConfirm(key, e) || key === 'Escape' || key === 'ArrowRight') { c.page = 'choice'; this.shownAt = Date.now(); }
                return;
            }
            if (e.repeat || !this.settled()) return;
            if (Keys.is(key, 'k')) this.decide(true);
            else if (Keys.is(key, 'r')) this.decide(false);
            else if (Keys.direction(key)) {
                if (!c.mustRelease) c.choice = c.choice === 'keep' ? 'release' : 'keep';
            } else if (Keys.isConfirm(key, e)) this.decide(c.choice === 'keep');
        },

        // Handheld: A keeps it (when it may be kept), B lets it go. The guide page turns as by keys.
        control(button) {
            const c = this.catch;
            if (c.page === 'guide') return false;
            if (!this.settled()) return true;
            if (button === 'A' && !c.mustRelease) this.decide(true);
            else if (button === 'B') this.decide(false);
            return true;
        },

        /**
         * Keep it or let it go, then back to aiming. Off a tip-up, with no
         * pole out, a fish kept goes to the stringer to clean or let go now.
         * Returns Game.Fishing.decide's result.
         */
        decide(keep) {
            const result = Game.Fishing.decide(this.catch, keep);
            Screens.close(this);
            if (this.tipUp && result && result.kept && !Screens.has('cast')) {
                Game.state.stringer.row = 0;
                Screens.open('stringer');
            }
            return result;
        },

        render(context) {
            bind(context);
            renderCatchOverlay(Game.Fishing.catchCard(this.catch));
        }
    });

    // --- Done fishing: clean or let go each fish on the stringer (Game.state.stringer) ---

    Game.Events.on('fishing.reviewCatch', () => Screens.open('stringer'));

    Screens.define('stringer', {
        input(key, e) {
            e.preventDefault();
            const s = Game.state.stringer;
            const fish = Game.Fishing.stringerFish();
            if (!s || !fish.length) { this.done(); return; }
            const F = Game.Fishing;
            const step = Keys.direction(key);
            if (step && step[1] !== 0) {
                s.row = (s.row + fish.length + step[1]) % fish.length;
            } else if (step || Keys.isSpace(e)) {
                F.markStringer(s.row);
            } else if (Keys.is(key, 'c')) {
                fish.forEach((f, i) => F.markStringer(i, 'clean'));
            } else if (Keys.is(key, 'r')) {
                fish.forEach((f, i) => F.markStringer(i, 'release'));
            } else if (key === 'Enter') {
                this.done();
            } else if (Keys.is(key, 'k')) {
                this.carry();
            } else if (key === 'Escape') {
                Screens.close(this);   // keep fishing
            }
        },

        // Handheld: A cleans the fish picked and B lets it go, each then on to
        // the next one down; Start is done, Select goes back to fishing.
        control(button) {
            const s = Game.state.stringer;
            const fish = Game.Fishing.stringerFish();
            if (!s || !fish.length) { this.done(); return true; }
            if (button === 'A' || button === 'B') {
                const want = button === 'A' ? 'clean' : 'release';
                Game.Fishing.markStringer(s.row, want);
                if (fish[s.row].choice === want) s.row = Math.min(s.row + 1, fish.length - 1);   // (no room for the fillets: stays)
            } else if (button === 'Start') this.done();
            else if (button === 'Select') this.carry();
            else Screens.close(this);
            return true;
        },

        carry() {
            Screens.close(this);
            Screens.close('cast');
        },

        /** Done choosing: cleaning plays out over time, or with nothing to clean, the pole goes away now. */
        done() {
            const cleaning = Game.Fishing.startCleaning();
            if (cleaning) {
                Screens.swap('cleaning', {cleaning});
                return;
            }
            Screens.close(this);
            Screens.close('cast');
        },

        render(context) {
            if (!Game.state.stringer) return;
            bind(context);
            renderStringerOverlay(Game.Fishing.stringerCard());
        }
    });

    // --- Cleaning fish (cleaning: from Game.Fishing.startCleaning): the clock runs with it, a fish at a time ---

    Screens.define('cleaning', {
        create(args) {
            if (!args.cleaning) return false;
            this.cleaning = args.cleaning;
        },

        update(dt) {
            if (Game.Fishing.updateCleaning(this.cleaning, dt) === 'done') {
                Screens.close(this);
                Screens.close('cast');
            }
        },

        input(key, e) {
            e.preventDefault();
            if (key === 'Escape') this.stop();
        },

        controls: stopKeys,

        /** Stop partway: back to the stringer, to finish or let the rest go. */
        stop() {
            Screens.swap('stringer');
        },

        render(context) {
            bind(context);
            renderCleaningOverlay(Game.Fishing.cleaningNow(this.cleaning), Game.Fishing.stringerFish().length, this.cleaning);
        }
    });

    // --- The tackle box: pick a rig, or gather bait ---

    // The tackle box, used from the inventory (see Game.Items).
    Game.Events.on('tackle.opened', () => Screens.open('tackle'));

    Screens.define('tackle', {
        input(key, e) {
            e.preventDefault();
            const step = Keys.direction(key);
            if (step && step[0]) {
                this.storage = !this.storage;
                this.storageRow = 0;
            } else if (this.storage && (step || Keys.isConfirm(key,e))) {
                const rows = Game.Tackle.storageRows();
                if (step) this.storageRow = (this.storageRow + step[1] + rows.length) % rows.length;
                else {
                    const row = rows[Math.min(this.storageRow,rows.length-1)];
                    if (row.ok) row.move();
                    this.storageRow = Math.min(this.storageRow,Game.Tackle.storageRows().length-1);
                }
            } else if (step && step[1] !== 0) Game.Tackle.moveRow(step[1]);
            else if (Keys.isConfirm(key, e)) {
                const picked = Game.Tackle.choose();
                if (picked && picked.gather) Screens.open('gather', {gather: picked.gather});
                else if (picked && picked.rig) Screens.close(this);
            } else if (key === 'Escape' || Keys.is(key, 't')) Screens.close(this);
        },

        render(context) {
            bind(context);
            const card = Game.Tackle.card();
            if (this.storage) {
                const all = Game.Tackle.storageRows();
                const first = Math.max(0,Math.min(this.storageRow-5,all.length-12));
                card.rows = all.slice(first,first+12);
                card.row = this.storageRow-first;
                card.title = Game.Tackle.owned() ? 'Tackle box storage' : 'Stringer';
            }
            renderTackleOverlay(card);
        }
    });

    // --- Gathering bait (gather: from Game.Tackle.startGather): the clock runs with it; then back to the tackle box ---

    Screens.define('gather', {
        create(args) {
            if (!args.gather) return false;
            this.gather = args.gather;
        },

        update(dt) {
            if (Game.Tackle.updateGather(this.gather, dt)) Screens.close(this);
        },

        input(key, e) {
            e.preventDefault();
            if (key === 'Escape') {   // stop early: keep what's found
                Game.Tackle.finishGather(this.gather);
                Screens.close(this);
            }
        },

        controls: stopKeys,

        render(context) {
            bind(context);
            renderGatherOverlay(this.gather);
        }
    });

    // --- The catch log ---

    Screens.define('log', {
        input(key, e) {
            e.preventDefault();
            if (Keys.is(key, 'l') || key === 'Escape') Screens.close(this);
        },

        render(context) {
            bind(context);
            renderFishLogOverlay(Game.state);
        }
    });

    // --- Nils, the angler at the shore (Game.Angler): his tips, his shop, and selling him fish ---

    // Walking into him (see Game.Turn).
    Game.Events.on('npc.talked', e => { if (e.npc === 'angler') Screens.open('angler'); });
    Game.Events.on('npc.talked', e => { if (e.npc === 'luna') Screens.open('luna', e); });
    Game.Events.on('npc.talked', e => { if (e.npc === 'mara') Screens.open('trainer'); });

    Screens.define('trainer', {
        tradeRows() {
            const price = Game.Combat.talentResetCost();
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            const meals = inv.items.filter(item => item.effect === 'food');
            return [{name: 'Leave'}, {name: 'Reset all talents', price,
                ok: Game.state.talents.length > 0 && Game.state.playerGold >= price},
                {name: 'Light the fireplace for 4 oz of fish fillets'},
                ...meals.filter((meal, i) => meals.findIndex(item => item.name === meal.name) === i)
                    .map(meal => ({name: 'Light the fireplace for 1 ' + meal.name, meal}))];
        },
        create() {
            this.pages = Game.state.trainedByMara
                ? ["Want to try different talents? I can return every point you've spent so you can choose again."]
                : ["I'm Mara. I used to train adventurers out on the trail. These days I teach by the fire. Come warm your hands.",
                    "Wet clothes chill you fast. Dry off by a fire. Pack food, too. You'll get hungry faster in the cold, and an empty belly makes for poor sleep. There's a bed here when you're tired.",
                    "It gets dangerous out there after dark. Until you've got a sleeping bag, promise me you'll be back under this roof before sundown.",
                    "There's a dragon at the bottom of each dungeon. Bring one down and you'll earn gear for the road. The first one earns you a fishing pole.",
                    "Here's a talent point. Pick a move that suits you. Each level earns another point, and you can train in more than one tree."];
            if (Game.state.nextDragonReward === 'tinderbox' && !Game.state.heardTinderboxHint) {
                const hint = "There's a tinderbox to be had in another dungeon, if you can best its dragon.";
                if (Game.state.trainedByMara) this.pages[0] = hint + " Want to change your talents while you're here?";
                else this.pages.unshift(hint);
                Game.state.heardTinderboxHint = true;
                Game.Controller.saveNow();
            }
            this.page = 0;
            this.say = this.pages[0];
            this.sel = 0;
            if (Game.state.trainedByMara) this.rows = this.tradeRows();
        },
        input(key, e) {
            e.preventDefault();
            if (e.repeat) return;
            if (key === 'Escape') { Screens.close(this); return; }
            if (Game.state.trainedByMara) {
                const step = Keys.direction(key);
                if (step && step[1]) this.sel = Game.Util.clamp(this.sel + step[1], 0, this.rows.length - 1);
                if (!Keys.isConfirm(key, e)) return;
                if (!this.sel) { Screens.close(this); return; }
                if (this.sel >= 2) {
                    this.say = Game.Cottage.askMaraForFire(this.rows[this.sel].meal);
                    this.rows = this.tradeRows();
                    this.sel = 0;
                    return;
                }
                if (!Game.Combat.resetTalents()) {
                    this.say = Game.state.talents.length
                        ? "Come back when you've got the gold."
                        : "You've still got all your points. Open Talents in your menu to spend them.";
                    return;
                }
                Screens.close(this);
                Game.MessageSystem.add('Mara refunded your spent talent points.');
                Screens.open('menu').showPage('talents');
                Game.Controller.saveNow();
                return;
            }
            if (!Keys.isConfirm(key, e)) return;
            if (++this.page < this.pages.length) { this.say = this.pages[this.page]; return; }
            Screens.close(this);
            // Keep the starting point already spent by characters from before Mara's introduction.
            if (Game.state.talents.length) Game.state.legacyTalentCredit = 1;
            Game.state.trainedByMara = true;
            Game.MessageSystem.add('Mara gave you a talent point.');
            Screens.open('menu').showPage('talents');
            Game.Controller.saveNow();
        },
        render(context) {
            bind(context);
            if (Game.state.trainedByMara) {
                this.hint = Game.controlHint('Up/down: choose   Enter: confirm   Esc: leave', 'Stick: choose   A: confirm   B: leave');
                renderTraderOverlay(this, this.rows, Game.Cottage.trainer, 'Cottage trainer');
                return;
            }
            const last = this.page === this.pages.length - 1;
            this.hint = last ? Game.controlHint('Enter: accept point', 'A: accept point')
                : Game.controlHint('Enter: continue', 'A: continue');
            renderTraderOverlay(this, [], Game.Cottage.trainer, 'Cottage trainer');
        }
    });

    Screens.define('luna', {
        create({direction, boundary}) {
            this.sel = 0;
            if (boundary) {
                this.rows = Game.Luna.passMenu;
                this.mode = 'menu';
                this.say = "Hi, I'm Luna, the park agent. Glad you're here. You'll need a forest pass before you head in. It helps us clear fallen trees and repair the footbridges. It's " + Game.Luna.passPrice + " gold, and you only pay once.";
                return;
            }
            this.rows = Game.Luna.menu;
            this.greeting = Game.Luna.greeting();
            this.pages = Game.Luna.introduction(direction);
            this.page = 0;
            this.mode = this.pages ? 'intro' : 'menu';
            this.say = this.pages ? this.pages[0] : this.greeting;
        },
        input(key, e) {
            e.preventDefault();
            if (this.mode === 'intro') {
                if (e.repeat) return;
                if (key !== 'Escape' && !Keys.isConfirm(key, e)) return;
                if (key !== 'Escape' && ++this.page < this.pages.length) {
                    this.say = this.pages[this.page];
                    return;
                }
                this.mode = 'menu';
                this.say = this.greeting;
                return;
            }
            const rows = this.rows;
            const step = Keys.direction(key);
            if (step && step[1]) {
                this.sel = (this.sel + step[1] + rows.length) % rows.length;
                return;
            }
            if (key === 'Escape') { Screens.close(this); return; }
            if (e.repeat) return;
            if (key >= '1' && key <= String(rows.length)) this.sel = Number(key) - 1;
            else if (!Keys.isConfirm(key, e)) return;
            const id = rows[this.sel].id;
            if (id === 'bye') Screens.close(this);
            else {
                this.say = Game.Luna.trade(id);
                if (id === 'pass' && Game.state.forestPass) {
                    this.rows = [{id: 'bye', name: 'Head back to the trail'}];
                    this.sel = 0;
                }
            }
        },
        render(context) {
            bind(context);
            renderTraderOverlay(this, this.mode === 'intro' ? [] : this.rows, Game.Luna, 'federal park agent');
        }
    });

    const ANGLER_MENU = [
        {id: 'tip', name: 'Any tips?'},
        {id: 'buy', name: 'What are you selling?'},
        {id: 'sell', name: 'Want to buy some fish?'},
        {id: 'bye', name: 'See you around.'}
    ];

    Screens.define('angler', {
        // mode: 'intro' (the first time you meet: page of Game.Angler.intro's
        // pages, the last of which he says over the menu), 'menu', 'buy' or
        // 'sell'; sel: the row picked; say: what he's
        // saying; tips: his four things for this talk (worked out the first
        // time you ask, so they're about the moment you asked; the last sends
        // you back to fishing), and the next one.
        create() {
            this.sel = 0;
            this.tips = null;
            this.tipAt = 0;
            this.pages = Game.Angler.intro();
            if (this.pages) {
                const bag = Game.Angler.stock().find(row => row.id === 'bedroll');
                if (bag) {
                    this.mode = 'offer';
                    this.say = "You don't have a sleeping bag!? Once it's dark, find a tree or a rock right by the water. Stand beside it and use the bag from your pack. You'll sleep till dawn. Rest eases fatigue and helps your wounds heal. Want my spare for " + bag.price + " gold?";
                } else this.startIntro();
            } else {
                this.mode = 'menu';
                this.say = Game.Angler.greeting();
            }
        },

        startIntro() {
            this.mode = 'intro';
            this.page = 0;
            this.sel = 0;
            this.say = this.pages[0];
        },

        /** On through his introduction; its last page is said over the menu. */
        nextPage() {
            this.page++;
            this.say = this.pages[this.page];
            if (this.page >= this.pages.length - 1) this.mode = 'menu';
        },

        /** Walk away: he says goodbye (in the messages, as the talk closes). */
        leave() {
            addMessage(Game.Angler.NAME + ': "' + Game.Angler.farewell() + '"');
            Screens.close(this);
            if (this.boughtBag) Game.Items.showNotice(Game.Items.dataFor('bedroll'));
        },

        rows() {
            if (this.mode === 'intro') return [];
            if (this.mode === 'offer') return [{id: 'yes', name: 'Yes'}, {id: 'no', name: 'No'}];
            if (this.mode === 'buy') return Game.Angler.stock();
            if (this.mode === 'sell') {
                const fish = Game.Angler.sellable();
                const all = fish.reduce((sum, f) => sum + f.value, 0);
                return fish.map(f => ({id: 'one', index: f.index, name: f.name, price: f.value, ok: true}))
                    .concat(fish.length > 1 ? [{id: 'all', name: 'All of it', price: all, ok: true}] : []);
            }
            return ANGLER_MENU;
        },

        input(key, e) {
            e.preventDefault();
            if (e.repeat && Keys.isConfirm(key, e)) return;
            if (this.mode === 'intro') {
                if (Keys.isConfirm(key, e) || key === 'ArrowRight') this.nextPage();
                else if (key === 'Escape') { this.page = this.pages.length - 2; this.nextPage(); }   // skip to the end
                return;
            }
            const rows = this.rows();
            const step = Keys.direction(key);
            if (key === 'Escape') this.back();
            else if (step && step[1] !== 0 && rows.length) this.sel = (this.sel + step[1] + rows.length) % rows.length;
            else if (Keys.isConfirm(key, e)) this.pick(rows[this.sel]);
            else if (this.mode === 'menu' && key >= '1' && key <= String(ANGLER_MENU.length)) {
                this.sel = Number(key) - 1;
                this.pick(ANGLER_MENU[this.sel]);
            }
        },

        back() {
            if (this.mode === 'offer') { this.pick({id: 'no'}); return; }
            if (this.mode === 'menu') { this.leave(); return; }
            this.sel = ANGLER_MENU.findIndex(m => m.id === this.mode);
            this.mode = 'menu';
            this.say = 'Anything else?';
        },

        pick(row) {
            const A = Game.Angler;
            if (this.mode === 'offer') {
                if (!row) return;
                if (row.id === 'yes') {
                    const sale = A.buy('bedroll', false);
                    this.boughtBag = sale.ok;
                    this.say = sale.ok ? "Thank God. You'll die out here without one." : sale.say;
                } else {
                    this.say = "Are you sure? I guess you're close to home.";
                }
                this.pages.unshift(this.say);
                this.startIntro();
                return;
            }
            if (this.mode === 'menu') {
                if (!row) return;
                if (row.id === 'tip') this.nextTip();
                else if (row.id === 'bye') this.leave();
                else if (row.id === 'buy') {
                    this.mode = 'buy';
                    this.sel = 0;
                    this.say = 'Have a look. Gold only, no credit.';
                } else if (row.id === 'sell') {
                    if (!A.sellable().length) {
                        this.say = "You've got no fish on you. Clean what you catch and bring me the fillets.";
                        return;
                    }
                    this.mode = 'sell';
                    this.sel = 0;
                    this.say = "Let's see what you've got.";
                }
                return;
            }
            if (!row) return;
            if (this.mode === 'buy') {
                this.say = A.buy(row.id).say;
                return;
            }
            // Selling: one stack, or all of them (from the last, so the indexes hold).
            if (row.id === 'all') {
                let gold = 0;
                for (const f of A.sellable().reverse()) gold += A.sell(f.index).gold || 0;
                this.say = 'That\'s a fine mess of fish. ' + gold + ' gold, and worth every one.';
            } else {
                this.say = A.sell(row.index).say;
            }
            const left = this.rows().length;
            if (!left) { this.mode = 'menu'; this.sel = 2; }
            else this.sel = Math.min(this.sel, left - 1);
        },

        nextTip() {
            if (!this.tips) this.tips = Game.Angler.tips();
            // The last of them (back to fishing) he keeps saying.
            this.say = this.tips[Math.min(this.tipAt++, this.tips.length - 1)];
        },

        render(context) {
            bind(context);
            renderTraderOverlay(this, this.rows(), Game.Angler, 'the angler');
        }
    });

    // --- Drawing ---

    // The fishing panels are this wide at most, so one fits beside the line:
    // in a corner clear of the player and the aim, even with the line
    // straight up or down the middle of the handheld's zoomed-in view.
    const NARROW_PANEL = 330;
    // And this far in from the screen's edges (px): the CRT shader's warp
    // pushes the corners out by up to 11 px at the sides and 17 at the top
    // and bottom (see curve in crt-shader.js), so nearer the edge it's cut off.
    const PANEL_MARGIN = 26;

    // Tile (x, y) on the screen: {x0, y0, x1, y1} (px).
    function tileOnScreen(x, y) {
        const T = Game.config.TILE_SIZE, o = Game.Draw.gridOrigin(Game.world.grid);
        const a = Game.Camera.toScreen(o.x + x * T, o.y + y * T);
        const b = Game.Camera.toScreen(o.x + (x + 1) * T, o.y + (y + 1) * T);
        return {x0: a.x, y0: a.y, x1: b.x, y1: b.y};
    }

    /**
     * Where to put a fishing panel w by h, PANEL_MARGIN in from the screen's
     * edges, so it covers neither the tile aimed at (`target`) nor the
     * player, or failing both, not the aim: {x, y}. In a corner: along the
     * bottom if it can, else the top, the side away from the line first.
     */
    function placePanel(w, h, target) {
        const margin = PANEL_MARGIN;
        const W = Game.config.SCREEN_PIXEL_WIDTH, H = Game.config.SCREEN_PIXEL_HEIGHT;
        const p = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const aim = tileOnScreen(target.x, target.y), me = p ? tileOnScreen(p.x, p.y) : null;
        const lineX = me ? (aim.x0 + aim.x1 + me.x0 + me.x1) / 4 : (aim.x0 + aim.x1) / 2;
        const left = margin, right = W - w - margin;
        const xs = lineX > W / 2 ? [left, right] : [right, left];
        const over = (r, x, y) => r && r.x1 > x && r.x0 < x + w && r.y1 > y && r.y0 < y + h;
        let best = null;
        for (const y of [H - h - margin, margin]) {
            for (const x of xs) {
                const cost = (over(aim, x, y) ? 2 : 0) + (over(me, x, y) ? 1 : 0);
                if (!best || cost < best.cost) best = {x, y, cost};
            }
        }
        return best;
    }

    // `lines` ([text, colour]) broken where they're wider than `maxW` (px,
    // in the font set): between the parts set apart by three spaces, or else
    // between words. A line's colour carries on to its continuations.
    function wrapLines(lines, maxW) {
        const out = [];
        const fits = s => ctx.measureText(s).width <= maxW;
        for (const [text, colour] of lines) {
            const parts = text.split('   ').flatMap(part => fits(part) ? [part] : part.split(' ').reduce((acc, word) => {
                if (acc.length && fits(acc[acc.length - 1] + ' ' + word)) acc[acc.length - 1] += ' ' + word;
                else acc.push(word);
                return acc;
            }, []));
            let line = '';
            for (const part of parts) {
                if (line && !fits(line + '   ' + part)) { out.push([line, colour]); line = part; }
                else line = line ? line + '   ' + part : part;
            }
            out.push([line, colour]);
        }
        return out;
    }

    // Aiming a fishing cast: the water in reach, the line out to the
    // aimed tile, and what's there.
    function renderCastOverlay(cast, playerEid) {
        const p = Game.ECS.getComponent(playerEid, 'position');
        if (!p) return;
        const grid = Game.world.grid;
        const origin = Game.Draw.gridOrigin(grid);
        const T = Game.config.TILE_SIZE;
        const R = aimRange();
        Game.Camera.begin(ctx);   // the water in reach, the line and the aim are in the world; the panel isn't
        for (let y = p.y - R; y <= p.y + R; y++) {
            for (let x = p.x - R; x <= p.x + R; x++) {
                if (!inBounds(x, y) || !Game.Fishing.inRange(p.x, p.y, x, y, R)) continue;
                const t = grid[y][x];
                if (!Tile.isWater(t)) continue;
                ctx.fillStyle = 'rgba(255,255,255,0.10)';
                ctx.fillRect(origin.x + x * T, origin.y + y * T, T, T);
            }
        }
        // The line, from the player to the aim.
        ctx.strokeStyle = 'rgba(240,240,220,0.7)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(origin.x + (p.x + 0.5) * T, origin.y + (p.y + 0.5) * T);
        ctx.lineTo(origin.x + (cast.x + 0.5) * T, origin.y + (cast.y + 0.5) * T);
        ctx.stroke();
        ctx.setLineDash([]);
        const h = Game.Fishing.habitatAt(grid, cast.x, cast.y);
        ctx.strokeStyle = h ? '#ffe066' : '#f66';
        ctx.lineWidth = 2;
        ctx.strokeRect(origin.x + cast.x * T + 1, origin.y + cast.y * T + 1, T - 2, T - 2);
        Game.Camera.end(ctx);
        ctx.save();

        // (The keys are on the controls line along the bottom: see controls above.)
        let lines = [[Game.Fishing.describeSpot(h), '#def']];
        const rig = Game.Tackle.current();
        if (rig) {
            const count = rig.bait ? ' (' + Game.Tackle.count('bait', rig.bait) + ' ' + Game.Tackle.BAIT[rig.bait].name.toLowerCase() + ')'
                : rig.lure ? ' (' + Game.Tackle.count('lure', rig.lure) + ')' : '';
            lines.push(['Rig: ' + rig.name + count, '#ffe6aa']);
        }
        ctx.font = Game.font(18);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        lines = wrapLines(lines, NARROW_PANEL - 20);
        const w = Math.max(...lines.map(([l]) => ctx.measureText(l).width)) + 20;
        const boxH = 10 + lines.length * 20;
        const {x: bx, y: by} = placePanel(w, boxH, cast);
        ctx.fillStyle = 'rgba(10,25,45,0.88)';
        ctx.fillRect(bx, by, w, boxH);
        ctx.strokeStyle = '#7bf';
        ctx.strokeRect(bx, by, w, boxH);
        lines.forEach(([line, colour], i) => {
            ctx.fillStyle = colour;
            ctx.fillText(line, bx + 10, by + 15 + i * 20);
        });
        ctx.restore();
    }

    // Recorded species, with how many caught and the biggest.
    function renderFishLogOverlay(gameState) {
        const log = gameState.fishLog || {};
        const species = Game.Fishing.SPECIES;
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // Only what's been caught, in the order of the species list.
        const caught = species.filter(s => log[s.id]);
        const keptToday = Game.FishingRules.todaysLimits();
        const panelWidth = 780, panelHeight = Math.max(200, 160 + caught.length * 26);
        const panelX = (canvas.width - panelWidth) / 2;
        const panelY = (canvas.height - panelHeight) / 2;
        ctx.fillStyle = 'rgba(15,30,45,0.96)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#7bf';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#fff';
        ctx.font = Game.font(28);
        ctx.fillText('Catch Log', panelX + 22, panelY + 16);
        ctx.font = Game.font(18);
        const cols = {name: panelX + 24, count: panelX + 220, best: panelX + 320, when: panelX + 560};
        if (!caught.length) {
            ctx.fillStyle = '#bcd';
            ctx.fillText('No fish yet. Cast from a shore with your fishing pole.', cols.name, panelY + 70);
        } else {
            ctx.fillStyle = '#789';
            ctx.fillText('Fish', cols.name, panelY + 64);
            ctx.fillText('Caught', cols.count, panelY + 64);
            ctx.fillText('Best', cols.best, panelY + 64);
            ctx.fillText('Best caught', cols.when, panelY + 64);
        }
        caught.forEach((s, i) => {
            const e = log[s.id];
            const y = panelY + 92 + i * 26;
            ctx.fillStyle = Game.Draw.rarityColor(s.rarity || 'common');
            ctx.fillText(s.name, cols.name, y);
            ctx.fillStyle = '#bcd';
            ctx.fillText('x' + e.caught, cols.count, y);
            const lb = e.bestLb < 1 ? Math.round(e.bestLb * 16) + ' oz' : e.bestLb.toFixed(1) + ' lb';
            ctx.fillText(lb + ', ' + e.bestInches + ' in', cols.best, y);
            const at = e.bestAt !== undefined ? e.bestAt : e.firstAt;
            ctx.fillText(at !== undefined ? Game.Clock.momentText(at)
                : Game.Clock.momentText(e.firstDay * Game.Clock.MINUTES_PER_DAY).slice(0, -6), cols.when, y);
        });
        ctx.font = Game.font(18);
        ctx.fillStyle = '#9ab';
        ctx.fillText('Kept today: ' + (keptToday.length ? keptToday.join(', ') : 'nothing yet'), panelX + 24, panelY + panelHeight - 58);
        ctx.fillStyle = '#ccc';
        ctx.fillText(Game.controlHint('L/Esc: close', 'B: close'), panelX + 22, panelY + panelHeight - 28);
        ctx.restore();
    }

    // A fish just landed: the field guide page for the first of its kind,
    // then the choice to keep it or let it go.
    // The box around an image's opaque pixels, worked out once per image:
    // the fish art has room around it, and only the fish is wanted.
    const artBounds = new WeakMap();
    function opaqueBounds(image) {
        if (artBounds.has(image)) return artBounds.get(image);
        const w = image.naturalWidth || image.width, h = image.naturalHeight || image.height;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.drawImage(image, 0, 0);
        const data = g.getImageData(0, 0, w, h).data;
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (data[(y * w + x) * 4 + 3] === 0) continue;
                x0 = Math.min(x0, x); y0 = Math.min(y0, y);
                x1 = Math.max(x1, x); y1 = Math.max(y1, y);
            }
        }
        const box = x1 < 0 ? {x: 0, y: 0, w, h} : {x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1};
        artBounds.set(image, box);
        return box;
    }

    const CATCH_ART_SCALE = 2;   // the 64×64 fish, drawn at twice its size

    // Lay the specimen against a brass zero stop. Calibrate the inch marks to
    // the visible nose and tail, since each species has different sprite padding.
    function drawMeasuringBoard(art, box, inches, x, y, width, height) {
        const scale = Math.min(12 * inches / box.w, (height - 28) / box.h, (width - 48) / box.w);
        const w = Math.round(box.w * scale), h = Math.round(box.h * scale);
        const nose = x + 22;
        const baseline = y + height - 20;
        ctx.fillStyle = '#715441';
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = '#9d7854';
        ctx.fillRect(x, y, width, 2);
        ctx.fillStyle = '#604835';
        for (let plank = y + 16; plank < baseline; plank += 16) ctx.fillRect(x, plank, width, 1);
        ctx.fillStyle = '#e7c488';
        ctx.fillRect(nose - 3, y + 4, 3, height - 8);
        const step = w / inches;
        ctx.font = Game.font(12);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let i = 0; nose + i * step < x + width - 4; i++) {
            const tick = i % 5 === 0 ? 7 : 3;
            ctx.fillRect(Math.round(nose + i * step), baseline + 5 - tick, 1, tick);
            if (i % 5 === 0 && nose + i * step < x + width - 14) {
                ctx.fillText(i === 0 ? '0 in' : String(i), nose + i * step, baseline + 5);
            }
        }
        ctx.drawImage(art, box.x, box.y, box.w, box.h, nose, baseline - h, w, h);
    }

    function renderCatchOverlay(card) {
        ctx.save();
        // The fish (assets/sprites/fishLarge), in a band across the top of the panel.
        const art = card.species ? Game.Draw.sprite('fishLarge.' + card.species) : null;
        const artBox = art ? opaqueBounds(art) : null;
        const band = artBox ? (card.meter ? 94 : artBox.h * CATCH_ART_SCALE + 24) : 0;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const lineHeight = 22;
        const guide = !!card.sections;
        const bodyLines = guide
            ? card.sections.reduce((n, sec) => n + sec.lines.length + (sec.heading ? 1 : 0) + 0.5, 0)
            : card.lines.length;
        const panelWidth = guide ? 680 : 560;
        const meterHeight = !guide && card.meter ? 104 : 0;
        const panelHeight = Math.round(140 + bodyLines * lineHeight + (guide ? 0 : 60) + meterHeight + band);
        const panelX = Math.round((canvas.width - panelWidth) / 2);
        const panelY = Math.round((canvas.height - panelHeight) / 2);
        ctx.fillStyle = 'rgba(15,30,45,0.97)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#7bf';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
        if (artBox) {
            const w = artBox.w * CATCH_ART_SCALE, h = artBox.h * CATCH_ART_SCALE;
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            if (card.meter?.inches > 0) {
                drawMeasuringBoard(art, artBox, card.meter.inches, panelX + 16, panelY + 12, panelWidth - 32, band);
            } else {
                ctx.drawImage(art, artBox.x, artBox.y, artBox.w, artBox.h, Math.round(canvas.width / 2 - w / 2), panelY + 18, w, h);
            }
            ctx.restore();
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = Game.font(28);
        ctx.fillStyle = 'yellow';
        ctx.fillText(card.title, panelX + 24, panelY + band + 40);

        ctx.font = Game.font(18);
        let y = panelY + band + 88;
        if (guide) {
            for (const sec of card.sections) {
                if (sec.heading) {
                    ctx.fillStyle = '#7bf';
                    ctx.fillText(sec.heading, panelX + 24, y);
                    y += lineHeight;
                }
                ctx.fillStyle = '#e8e8f0';
                for (const line of sec.lines) {
                    ctx.fillText(line, panelX + 24, y);
                    y += lineHeight;
                }
                y += lineHeight / 2;
            }
            ctx.textAlign = 'center';
            ctx.font = Game.font(18);
            ctx.fillStyle = 'lime';
            ctx.fillText(Game.controlHint('[Enter] Next', '[A] Next'), canvas.width / 2, panelY + panelHeight - 24);
        } else {
            ctx.fillStyle = '#e8e8f0';
            for (const line of card.lines) {
                ctx.fillStyle = /^You have to|^Your bag/.test(line) || /let it go/.test(line) ? '#fc8' : '#e8e8f0';
                ctx.fillText(line, panelX + 24, y);
                y += lineHeight;
            }
            if (card.meter) renderSizeMeter(card.meter, panelX + 30, y + 30, panelWidth - 60);
            // The two choices.
            // Keeping it means cleaning it later: what that costs, under the button.
            const keepNote = card.cleanMinutes ? card.cleanMinutes + ' min to clean'
                + (card.stringerMinutes ? ' (' + (card.stringerMinutes + card.cleanMinutes) + ' in all)' : '') : '';
            const buttons = [['keep', Game.controlHint('[K] Keep it', '[A] Keep it'), card.canKeep, keepNote], ['release', Game.controlHint('[R] Let it go', '[B] Let it go'), true, 'no time']];
            const bw = 220, gap = 30, bh = 50;
            let bx = Math.round(canvas.width / 2 - bw - gap / 2);
            const by = panelY + panelHeight - 100;
            for (const [id, text, enabled, note] of buttons) {
                const selected = !Game.handheld() && card.choice === id;   // (handheld: A and B each pick one outright)
                ctx.fillStyle = selected ? 'rgba(120,190,255,0.25)' : 'rgba(255,255,255,0.05)';
                ctx.fillRect(bx, by, bw, bh);
                ctx.strokeStyle = selected ? '#7bf' : '#456';
                ctx.strokeRect(bx, by, bw, bh);
                ctx.textAlign = 'center';
                ctx.font = Game.font(18);
                ctx.fillStyle = !enabled ? '#567' : selected ? '#fff' : '#bcd';
                ctx.fillText(text, bx + bw / 2, by + 17);
                if (note && enabled) {
                    ctx.font = Game.font(16);
                    ctx.fillStyle = id === 'keep' ? '#ffe6aa' : '#9ab';
                    ctx.fillText(note, bx + bw / 2, by + 36);
                }
                bx += bw + gap;
            }
            ctx.font = Game.font(17);
            ctx.fillStyle = '#9ab';
            ctx.fillText(card.canKeep ? Game.controlHint('Arrows to choose, Enter to confirm', 'A: keep it   B: let it go') : Game.controlHint('[Enter] Let it go', '[B] Let it go'), canvas.width / 2, panelY + panelHeight - 26);
        }
        ctx.restore();
    }

    // A cast out: the line to a bobber, and a panel along the bottom of
    // the view: the wait (clock running), the hook set on a bite (strike
    // while the marker is in the zone), then reeling in.
    function renderFishingOverlay(f, cast, playerEid) {
        const p = Game.ECS.getComponent(playerEid, 'position');
        if (!p) return;
        const origin = Game.Draw.gridOrigin(Game.world.grid);
        const T = Game.config.TILE_SIZE;
        const now = Date.now();
        Game.Camera.begin(ctx);   // the line and the bobber (or lure) are in the world; the panel isn't
        const px = origin.x + (p.x + 0.5) * T, py = origin.y + (p.y + 0.5) * T;
        if (f.plan.retrieve) {
            renderRetrieve(f, origin, T, px, py, now);
            Game.Camera.end(ctx);
            renderFishingPanel(f, now, cast);
            return;
        }
        // The line and the bobber: it bobs while waiting, dips on a bite, and comes in while reeling.
        let bx = origin.x + (cast.x + 0.5) * T, by = origin.y + (cast.y + 0.5) * T;
        if (f.phase === 'reel') {
            const t = Math.min(1, ((f.reeled || 0) + f.carry) / f.plan.land);
            bx += (px - bx) * t * 0.85; by += (py - by) * t * 0.85;
        }
        const method = f.plan.rig?.method;
        if (method === 'bottom' || method === 'jig') {
            const jig = method === 'jig';
            if (jig && f.phase === 'wait') by -= 5 * Math.max(0, Math.sin(now / 380));
            const slack = f.phase === 'wait' && !jig ? 10 : 0;
            const twitch = f.phase === 'bite' ? Math.sin(now / 55) * 3 : 0;
            ctx.strokeStyle = f.phase === 'bite' ? '#fff8c8' : 'rgba(240,240,220,0.7)';
            ctx.lineWidth = f.phase === 'bite' ? 2 : 1;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.quadraticCurveTo((px + bx) / 2 + twitch, (py + by) / 2 + slack + twitch, bx, by);
            ctx.stroke();
            if (jig) {
                ctx.fillStyle = '#c3bf87';
                ctx.fillRect(bx - 2, by, 4, 2);
            }
            Game.Camera.end(ctx);
            renderFishingPanel(f, now, cast);
            return;
        }
        const bob = f.phase === 'wait' ? Math.sin(now / 350) * 1.5 : f.phase === 'bite' ? 3 + Math.sin(now / 60) * 2 : 0;
        if (f.phase === 'wait' && !Game.Fishing.isIced(f.plan.t, f.plan.h.ocean)) {
            const age = (f.waited + f.carry) / Game.Fishing.WAIT_MINUTES_PER_SECOND;
            if (age < 0.8) surfaceRing(bx, by, age / 0.8, 0.7);
        } else if (f.phase === 'bite') {
            surfaceRing(bx, by + 2, ((f.hook.window - f.hook.left) / 0.75) % 1, 0.65);
        }
        ctx.strokeStyle = f.phase === 'wait' ? 'rgba(240,240,220,0.6)' : 'rgba(255,255,240,0.95)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo((px + bx) / 2, Math.max(py, by) + (f.phase === 'wait' ? 10 : 0), bx, by + bob);
        ctx.stroke();
        ctx.fillStyle = '#f33';
        ctx.beginPath();
        ctx.arc(bx, by + bob - 2, 4, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(bx, by + bob - 2, 4, 0, Math.PI);
        ctx.fill();
        Game.Camera.end(ctx);
        renderFishingPanel(f, now, cast);
    }

    // Lure colours, by what's tied on.
    const LURE_COLORS = {spinner: '#dde4ee', spoon: '#f2c94c', crankbait: '#ff9a3c', topwater: '#8fe36b'};

    function surfaceRing(x, y, phase, opacity) {
        const radius = 4 + 11 * phase;
        ctx.strokeStyle = `rgba(222,246,255,${opacity * (1 - phase)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(x, y, radius, radius * 0.55, 0, 0, Math.PI * 2);
        ctx.stroke();
    }

    // A casting lure on its retrieve (see Game.Fishing.lureAt): it splashes
    // down where it was aimed, settles, comes back across the water with a
    // wake, lifts out at the shore and is cast again; a bite stops it where
    // it is, and a fish on comes in from there.
    function renderRetrieve(f, origin, T, px, py, now) {
        const F = Game.Fishing, r = f.plan.retrieve;
        const toScreen = q => ({x: origin.x + (q.x + 0.5) * T, y: origin.y + (q.y + 0.5) * T});
        const minute = f.phase === 'wait' ? f.waited + f.carry : f.plan.wait;
        const lure = F.lureAt(r, minute);
        let at = toScreen(lure), lift = 0;
        if (f.phase === 'wait' && lure.flight !== null) lift = Math.sin(Math.PI * lure.flight) * T * 0.9;
        if (f.phase === 'reel') {
            const t = Math.min(1, ((f.reeled || 0) + f.carry) / f.plan.land);
            at = {x: at.x + (px - at.x) * t * 0.85, y: at.y + (py - at.y) * t * 0.85};
        }
        // The line: slack in the air, tight in the water.
        ctx.strokeStyle = f.phase === 'wait' ? 'rgba(240,240,220,0.6)' : 'rgba(255,255,240,0.95)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo((px + at.x) / 2, (py + at.y) / 2 - lift * 0.6, at.x, at.y - lift);
        ctx.stroke();
        if (f.phase === 'wait' && lure.flight === null) {
            const since = ((minute % r.period) + r.period) % r.period;
            if (since < 1.2) {
                // Splashdown.
                surfaceRing(at.x, at.y, since / 1.2, 0.8);
            } else if (lure.tile !== 0 || since >= 1.5) {
                // A wake, spreading back the way it came.
                const dx = at.x - px, dy = at.y - py, len = Math.hypot(dx, dy) || 1;
                const ux = dx / len, uy = dy / len;
                ctx.strokeStyle = 'rgba(220,240,255,0.45)';
                ctx.beginPath();
                ctx.moveTo(at.x + (ux * 10 - uy * 5), at.y + (uy * 10 + ux * 5));
                ctx.lineTo(at.x, at.y);
                ctx.lineTo(at.x + (ux * 10 + uy * 5), at.y + (uy * 10 - ux * 5));
                ctx.stroke();
            }
        }
        // The lure: a glint that flickers as it turns.
        const color = LURE_COLORS[f.plan.rig && f.plan.rig.lure] || '#ddd';
        const flicker = f.phase === 'wait' && lure.flight === null ? 0.6 + 0.4 * Math.abs(Math.sin(now / 90)) : 1;
        ctx.globalAlpha = flicker;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(at.x, at.y - lift - 4);
        ctx.lineTo(at.x + 3, at.y - lift);
        ctx.lineTo(at.x, at.y - lift + 4);
        ctx.lineTo(at.x - 3, at.y - lift);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        if (f.phase === 'bite') {
            // The strike: boils on the surface where it hit.
            for (const k of [0, 0.5]) {
                const phase = ((now / 500) + k) % 1;
                ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - phase)})`;
                ctx.beginPath();
                ctx.arc(at.x, at.y, 5 + phase * 14, 0, Math.PI * 2);
                ctx.stroke();
            }
        }
    }

    // The panel along the bottom of the view: waiting, the hook set, or reeling in.
    // (cast: the tile cast to, which the panel keeps clear of; see placePanel.)
    function renderFishingPanel(f, now, cast) {
        ctx.save();
        const W = NARROW_PANEL, H = 92;
        const {x: x0, y: y0} = placePanel(W, H, cast);
        const mid = x0 + W / 2, textW = W - 20;
        ctx.fillStyle = 'rgba(10,25,45,0.9)';
        ctx.fillRect(x0, y0, W, H);
        ctx.strokeStyle = f.phase === 'bite' ? '#ffe066' : '#7bf';
        ctx.lineWidth = 2;
        ctx.strokeRect(x0, y0, W, H);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const barX = x0 + 24, barW = W - 48, barY = y0 + 40, barH = 16;
        const dots = '.'.repeat(1 + Math.floor(now / 400) % 3).padEnd(3, ' ');
        if (f.phase === 'wait') {
            ctx.font = Game.font(18);
            ctx.fillStyle = '#cde';
            ctx.fillText('Waiting for a bite' + dots, mid, y0 + 20, textW);
            const share = Math.min(1, (f.waited + f.carry) / f.plan.maxWait);
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(barX, barY + 4, barW, 8);
            ctx.fillStyle = 'rgba(120,190,255,0.6)';
            ctx.fillRect(barX, barY + 4, Math.round(barW * share), 8);
            ctx.font = Game.font(16);
            ctx.fillStyle = '#9ab';
            ctx.fillText(Game.Clock.text() + '   ' + f.waited + ' min', mid, y0 + 72, textW);
        } else if (f.phase === 'bite') {
            const h = f.hook;
            ctx.font = Game.font(18);
            ctx.fillStyle = '#ffe066';
            ctx.fillText(h.heavy ? 'A heavy bite! Set the hook!' : 'A bite! Set the hook!', mid, y0 + 20, textW);
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(barX, barY, barW, barH);
            ctx.fillStyle = 'rgba(90,200,120,0.85)';
            ctx.fillRect(barX + Math.round(barW * h.start), barY, Math.round(barW * h.width), barH);
            ctx.strokeStyle = '#9ab';
            ctx.lineWidth = 1;
            ctx.strokeRect(barX, barY, barW, barH);
            const mx = barX + barW * h.pos;
            ctx.fillStyle = '#fff';
            ctx.fillRect(Math.round(mx) - 2, barY - 5, 4, barH + 10);
            // Time left to strike.
            ctx.fillStyle = 'rgba(255,224,102,0.7)';
            ctx.fillRect(barX, barY + barH + 7, Math.round(barW * Math.max(0, h.left / h.window)), 3);
            ctx.font = Game.font(16);
            ctx.fillStyle = '#9ab';
            ctx.fillText('Set the hook in the green', mid, y0 + 76, textW);
        } else {
            ctx.font = Game.font(18);
            ctx.fillStyle = '#cde';
            ctx.fillText('Fish on! Reeling it in' + dots, mid, y0 + 20, textW);
            const share = Math.min(1, ((f.reeled || 0) + f.carry) / f.plan.land);
            ctx.fillStyle = 'rgba(255,255,255,0.08)';
            ctx.fillRect(barX, barY + 4, barW, 8);
            ctx.fillStyle = 'rgba(90,200,120,0.85)';
            ctx.fillRect(barX, barY + 4, Math.round(barW * share), 8);
            ctx.font = Game.font(16);
            ctx.fillStyle = '#9ab';
            ctx.fillText(Game.Clock.text(), mid, y0 + 72, textW);
        }
        ctx.restore();
    }

    // Putting the pole away: each fish on the stringer, to clean (it takes
    // time) or let go, with the total time and when it'll be done.
    function renderStringerOverlay(card) {
        const shown = 10;
        const rowH = 26;
        const first = clamp(card.row - shown + 1, 0, Math.max(0, card.rows.length - shown));
        const rows = card.rows.slice(first, first + shown);
        const panelWidth = 730;
        const panelHeight = 230 + rows.length * rowH;
        const panelX = Math.round((canvas.width - panelWidth) / 2);
        const panelY = Math.round((canvas.height - panelHeight) / 2);
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(15,30,45,0.97)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#7bf';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = Game.font(28);
        ctx.fillStyle = 'yellow';
        ctx.fillText(card.title, panelX + 24, panelY + 40);
        ctx.font = Game.font(18);
        ctx.fillStyle = '#bcd';
        ctx.fillText('Clean each fish to keep the fillets, or let it go.', panelX + 24, panelY + 78);
        // Column heads.
        const cx = {name: panelX + 40, size: panelX + 240, time: panelX + 455, choice: panelX + 550};
        let y = panelY + 110;
        ctx.font = Game.font(16);
        ctx.fillStyle = '#7bf';
        ctx.fillText('Fish', cx.name, y);
        ctx.fillText('Size', cx.size, y);
        ctx.fillText('Clean', cx.time, y);
        y += rowH;
        ctx.font = Game.font(18);
        rows.forEach((r, i) => {
            const selected = first + i === card.row;
            if (selected) {
                ctx.fillStyle = 'rgba(120,190,255,0.18)';
                ctx.fillRect(panelX + 20, y - rowH / 2 + 1, panelWidth - 40, rowH - 2);
                ctx.fillStyle = '#7bf';
                ctx.fillText('>', panelX + 24, y);
            }
            const clean = r.choice === 'clean';
            ctx.fillStyle = clean ? '#e8e8f0' : '#89a';
            ctx.fillText(r.name, cx.name, y);
            ctx.fillText(r.size, cx.size, y);
            ctx.fillText(r.minutes + ' min', cx.time, y);
            ctx.fillStyle = clean ? 'rgba(90,200,120,1)' : '#fc8';
            ctx.fillText(clean ? 'Clean it' : 'Let it go', cx.choice, y);
            y += rowH;
        });
        if (card.rows.length > shown) {
            ctx.fillStyle = '#89a';
            ctx.font = Game.font(16);
            ctx.textAlign = 'right';
            ctx.fillText((first + 1) + '-' + (first + rows.length) + ' of ' + card.rows.length, panelX + panelWidth - 24, panelY + 110);
            ctx.textAlign = 'left';
            ctx.font = Game.font(18);
        }
        y += 8;
        ctx.fillStyle = '#e8e8f0';
        ctx.fillText(card.summary, panelX + 24, y);
        y += 22;
        ctx.fillStyle = '#9ab';
        ctx.font = Game.font(16);
        ctx.fillText(card.note, panelX + 24, y);
        ctx.textAlign = 'center';
        ctx.font = Game.font(17);
        ctx.fillStyle = 'lime';
        ctx.fillText(Game.controlHint('[Enter] Finish   [K] Carry fish   [Esc] Back', '[Start] Finish   [Select] Carry fish'), canvas.width / 2, panelY + panelHeight - 44);
        ctx.fillStyle = '#9ab';
        ctx.fillText(Game.controlHint('Up/Down pick, Space switch, [C] clean all, [R] let all go', 'Up/Down: pick   A: clean it   B: let it go'), canvas.width / 2, panelY + panelHeight - 22);
        ctx.restore();
    }

    // The tackle box: rigs to tie on (dim when out of the bait or lure,
    // with why), then the ways to gather live bait here; the stock below.
    function renderTackleOverlay(card) {
        const rowH = 24;
        const panelWidth = 700;
        const rigs = card.rows.filter(r => r.kind === 'rig').length;
        const panelHeight = 200 + card.rows.length * rowH + 30;
        const panelX = Math.round((canvas.width - panelWidth) / 2);
        const panelY = Math.max(8, Math.round((canvas.height - panelHeight) / 2));
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(15,30,45,0.97)';
        ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
        ctx.strokeStyle = '#7bf';
        ctx.lineWidth = 2;
        ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.font = Game.font(26);
        ctx.fillStyle = 'yellow';
        ctx.fillText(card.title, panelX + 24, panelY + 34);
        ctx.font = Game.font(16);
        ctx.fillStyle = '#bcd';
        ctx.fillText('Live bait:  ' + card.bait, panelX + 24, panelY + 64, panelWidth - 48);
        if (rigs) ctx.fillText('Lures:      ' + card.lures.replace('Topwater plugs', 'Topwater').replace(/   /g, '  '), panelX + 24, panelY + 84, panelWidth - 48);
        let y = panelY + 116;
        card.rows.forEach((r, i) => {
            if (rigs && (i === 0 || i === rigs)) {
                ctx.font = Game.font(16);
                ctx.fillStyle = '#7bf';
                ctx.fillText(i === 0 ? 'Rig' : 'Gather bait', panelX + 24, y);
                y += rowH;
            }
            if (i === card.row) {
                ctx.fillStyle = 'rgba(120,190,255,0.18)';
                ctx.fillRect(panelX + 20, y - rowH / 2 + 1, panelWidth - 40, rowH - 2);
                ctx.fillStyle = '#7bf';
                ctx.font = Game.font(18);
                ctx.fillText('>', panelX + 26, y);
            }
            ctx.font = Game.font(18);
            ctx.fillStyle = r.ok ? '#e8e8f0' : '#678';
            ctx.fillText(r.name, panelX + 44, y);
            if (r.kind === 'rig' && r.selected) {
                ctx.fillStyle = 'rgba(90,200,120,1)';
                ctx.fillText('on the line', panelX + 290, y);
            }
            if (!r.ok) {
                ctx.fillStyle = '#c96';
                ctx.font = Game.font(16);
                ctx.fillText(r.why, panelX + 420, y);
            }
            y += rowH;
        });
        // What the highlighted row is for.
        const sel = card.rows[card.row];
        ctx.font = Game.font(16);
        ctx.fillStyle = '#cde';
        if (sel && sel.desc) ctx.fillText(sel.desc, panelX + 24, y + 8, panelWidth - 48);   // squeezed to fit if need be
        ctx.textAlign = 'center';
        ctx.fillStyle = '#9ab';
        const hint = rigs ? Game.controlHint('Up/Down pick   Enter: tie on / gather   Esc: close', 'Stick: pick   A: tie on / gather   B: close')
            : Game.controlHint('Up/Down pick   Enter: gather   Esc: close', 'Stick: pick   A: gather   B: close');
        ctx.fillText(rigs ? hint + '   Left/Right: storage' : 'Up/Down: pick   A/Enter: open or move   Left/Right: rigs', canvas.width / 2, panelY + panelHeight - 18, panelWidth-36);
        ctx.restore();
    }

    // Gathering bait: a band over the world, with the clock running.
    function renderGatherOverlay(g) {
        Game.Draw.progressBand(ctx, {
            title: {worm: 'Digging for worms', minnow: 'Netting minnows', leech: 'Looking for leeches'}[g.id] || g.name,
            share: (g.done + g.carry) / g.minutes,
            showClock: false,
            detail: g.got + ' gathered, ' + Game.Tackle.count('bait', g.id) + ' total',
            hint: 'Stop any time: you keep what you have',
            color: 'rgba(200,170,90,0.9)'
        });
    }

    // Cleaning fish: a band over the world (the clock visibly running),
    // with the fish being cleaned and how far along it is.
    function renderCleaningOverlay(now, left, cleaning) {
        if (!now) return;
        const total = left + (cleaning ? cleaning.cleaned : 0);
        const which = total > 1 ? '  (' + ((cleaning ? cleaning.cleaned : 0) + 1) + ' of ' + total + ')' : '';
        // This fish's progress.
        Game.Draw.progressBand(ctx, {
            title: 'Cleaning the ' + now.species.name.toLowerCase() + which,
            share: (now.done + (cleaning ? cleaning.carry : 0)) / now.needed,
            detail: now.done + ' of ' + now.needed + ' min',
            color: 'rgba(90,200,120,0.85)'
        });
    }

    // The size meter on the catch card: the lengths this kind runs to,
    // coloured by the size rules (green keep, yellow only so many a day,
    // red must go back), the typical middle 80% bracketed above with the
    // median, and a marker where this fish falls.
    function renderSizeMeter(meter, x, y, width) {
        const {lo, hi} = meter;
        const at = inches => x + (Math.min(hi, Math.max(lo, inches)) - lo) / (hi - lo) * width;
        const barH = 14;
        ctx.save();
        ctx.textBaseline = 'middle';
        // The size rules.
        const colours = {keep: 'rgba(90,200,120,0.75)', limited: 'rgba(230,200,80,0.8)', release: 'rgba(220,90,80,0.8)'};
        for (const z of meter.zones) {
            const a = at(Math.max(lo, z.from)), b = at(Math.min(hi, z.to));
            if (b <= a) continue;
            ctx.fillStyle = colours[z.kind];
            ctx.fillRect(a, y, b - a, barH);
        }
        ctx.strokeStyle = '#9ab';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, width, barH);
        // Typical: a bracket over the middle 80%, a tick at the median.
        const p10 = at(meter.p10), p90 = at(meter.p90), med = at(meter.median);
        ctx.strokeStyle = '#cde';
        ctx.beginPath();
        ctx.moveTo(p10, y - 4); ctx.lineTo(p10, y - 10); ctx.lineTo(p90, y - 10); ctx.lineTo(p90, y - 4);
        ctx.moveTo(med, y - 10); ctx.lineTo(med, y + barH);
        ctx.stroke();
        ctx.font = Game.font(16);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#cde';
        ctx.fillText('typical', (p10 + p90) / 2, y - 20);
        // Rule lines and the ends, labelled below.
        ctx.fillStyle = '#9ab';
        // Rule lines win; an end label that would touch one is dropped.
        const spans = [];
        for (const z of meter.zones) {
            if (!(z.from > lo && z.from < hi)) continue;
            const text = z.from + ' in', w = ctx.measureText(text).width, cx = at(z.from);
            ctx.fillText(text, cx, y + barH + 12);
            spans.push([cx - w / 2, cx + w / 2]);
        }
        const clear = (a, b) => spans.every(([s, e]) => b + 6 < s || a - 6 > e);
        const loText = Math.round(lo) + ' in', hiText = Math.round(hi) + ' in';
        const loW = ctx.measureText(loText).width, hiW = ctx.measureText(hiText).width;
        ctx.textAlign = 'left';
        if (clear(x, x + loW)) ctx.fillText(loText, x, y + barH + 12);
        ctx.textAlign = 'right';
        if (clear(x + width - hiW, x + width)) ctx.fillText(hiText, x + width, y + barH + 12);
        ctx.textAlign = 'center';
        // Where this fish falls.
        const fx = at(meter.inches);
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(fx, y + barH + 2); ctx.lineTo(fx - 7, y + barH + 13); ctx.lineTo(fx + 7, y + barH + 13);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(fx - 1, y - 2, 2, barH + 4);
        ctx.font = Game.font(16);
        ctx.fillText(meter.inches + ' in', fx, y + barH + 26);
        // What the colours mean, for the rules in play.
        const legend = [];
        for (const z of meter.zones) if (z.label) legend.push([colours[z.kind], z.label]);
        if (!legend.length) legend.push([colours.keep, 'any size can be kept']);
        ctx.font = Game.font(16);
        ctx.textAlign = 'left';
        let lx = x;
        for (const [colour, text] of legend) {
            ctx.fillStyle = colour;
            ctx.fillRect(lx, y + barH + 42, 10, 10);
            ctx.fillStyle = '#bcd';
            ctx.fillText(text, lx + 15, y + barH + 47);
            lx += 15 + ctx.measureText(text).width + 22;
        }
        ctx.restore();
    }
    // A character's 128×128 portrait in a frame at (x, y): the sprite `key`
    // (mirrored if `flip`, to face the other way), or `glyph` until it loads.
    function drawPortrait(key, x, y, P, flip, glyph, colour) {
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(x, y, P, P);
        const img = Game.Draw.sprite(key);
        if (img) {
            ctx.save();
            ctx.imageSmoothingEnabled = false;
            if (flip) {
                ctx.translate(x + P, y);
                ctx.scale(-1, 1);
                ctx.drawImage(img, 0, 0, P, P);
            } else {
                ctx.drawImage(img, x, y, P, P);
            }
            ctx.restore();
        } else {
            ctx.textAlign = 'center';
            ctx.font = Game.font(64);
            ctx.fillStyle = colour;
            ctx.fillText(glyph, x + P / 2, y + P / 2);
        }
        ctx.strokeStyle = '#c96';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, P, P);
    }
    // Talking to Nils: his portrait and yours facing each other, who he
    // is and what he's saying between them, your gold under yours, then the
    // menu, his stock or your fish (buying and selling, your gold goes over
    // the prices instead, where the eye is).
    function renderTraderOverlay(screen, rows, trader, role) {
        const panelWidth = 760;
        const rowH = 26;
        // His portrait at the top left, the hero's at the top right (mirrored to face him).
        const P = 128, pad = 20;
        const textX = panelX0 => panelX0 + pad + P + 20;
        const textW = panelWidth - 2 * (pad + P + 20);
        ctx.save();
        ctx.font = Game.font(18);
        const speech = Game.Draw.wrapLines(ctx, '"' + screen.say + '"', textW);
        const sel = rows[screen.sel];
        const descLines = screen.mode === 'buy' && sel && sel.desc ? 1 : 0;
        const header = Math.max(pad + P + 28, 92 + speech.length * 22);
        const trading = screen.mode === 'buy' || screen.mode === 'sell';
        const goldRow = trading ? 30 : 0;
        const panelHeight = header + 28 + goldRow + rows.length * rowH + descLines * 26 + 56;
        const panelX = Math.round((canvas.width - panelWidth) / 2);
        const panelY = Math.max(8, Math.round((canvas.height - panelHeight) / 2));
        Game.Draw.dim(ctx, 0.55);
        Game.Draw.panel(ctx, panelX, panelY, panelWidth, panelHeight, 'rgba(30,24,16,0.97)', '#c96');
        ctx.textBaseline = 'middle';
        const py = panelY + pad;
        drawPortrait(trader.LOOK.portrait, panelX + pad, py, P, false, trader.LOOK.glyph, trader.LOOK.color);
        const heroX = panelX + panelWidth - pad - P;
        drawPortrait('heroPortrait', heroX, py, P, true, '@', '#fff');
        const tx = textX(panelX);
        ctx.textAlign = 'left';
        ctx.font = Game.font(26);
        ctx.fillStyle = 'yellow';
        ctx.fillText(trader.NAME, tx, panelY + 38);
        ctx.font = Game.font(16);
        ctx.fillStyle = '#b98';
        ctx.fillText(role, tx + 2, panelY + 62);
        if (!trading && (trader !== Game.Cottage.trainer || Game.state.trainedByMara)) {
            ctx.textAlign = 'center';
            ctx.font = Game.font(18);
            ctx.fillStyle = '#fc0';
            ctx.fillText('Gold: ' + (Game.state.playerGold || 0), heroX + P / 2, py + P + 16);
        }
        ctx.textAlign = 'left';
        ctx.font = Game.font(18);
        ctx.fillStyle = '#f0e6d0';
        let y = panelY + 98;
        for (const line of speech) {
            ctx.fillText(line, tx, y);
            y += 22;
        }
        y = panelY + header + 28;
        if (trading) {
            // What you have to spend, over the price column.
            ctx.textAlign = 'left';
            ctx.font = Game.font(16);
            ctx.fillStyle = '#b98';
            ctx.fillText(screen.mode === 'buy' ? 'For sale' : 'Your catch', panelX + 44, y);
            ctx.textAlign = 'right';
            ctx.font = Game.font(20);
            ctx.fillStyle = '#fc0';
            ctx.fillText('Your gold: ' + (Game.state.playerGold || 0) + 'g', panelX + panelWidth - 30, y);
            ctx.strokeStyle = 'rgba(204,153,102,0.35)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(panelX + 24, y + 15.5);
            ctx.lineTo(panelX + panelWidth - 24, y + 15.5);
            ctx.stroke();
            y += goldRow;
        }
        // The choices.
        rows.forEach((r, i) => {
            if (i === screen.sel) {
                ctx.fillStyle = 'rgba(220,160,90,0.18)';
                ctx.fillRect(panelX + 20, y - rowH / 2 + 1, panelWidth - 40, rowH - 2);
                ctx.fillStyle = '#fc9';
                ctx.font = Game.font(18);
                ctx.textAlign = 'left';
                ctx.fillText('>', panelX + 26, y);
            }
            const ok = r.ok !== false;
            ctx.textAlign = 'left';
            ctx.font = Game.font(18);
            ctx.fillStyle = ok ? '#eee6d8' : '#887';
            ctx.fillText((screen.mode === 'menu' ? (i + 1) + '. ' : '') + r.name, panelX + 44, y);
            if (screen.mode === 'buy') {
                ctx.font = Game.font(16);
                ctx.fillStyle = '#9a8';
                ctx.fillText('have ' + r.have, panelX + 300, y);
                if (!ok) {
                    ctx.fillStyle = '#c96';
                    ctx.fillText(r.why, panelX + 390, y);
                }
            }
            if (r.price !== undefined) {
                ctx.textAlign = 'right';
                ctx.font = Game.font(18);
                ctx.fillStyle = ok ? '#fc0' : '#865';
                ctx.fillText((screen.mode === 'sell' ? '+' : '') + r.price + 'g', panelX + panelWidth - 30, y);
            }
            y += rowH;
        });
        if (descLines) {
            ctx.textAlign = 'left';
            ctx.font = Game.font(16);
            ctx.fillStyle = '#cdb';
            ctx.fillText(sel.desc, panelX + 32, y + 6);
        }
        ctx.textAlign = 'center';
        ctx.font = Game.font(16);
        ctx.fillStyle = '#a98';
        const keys = screen.hint || (screen.mode === 'intro' ? Game.controlHint('Enter: go on (', 'A: next (') + (screen.page + 1) + '/' + (trader === Game.Luna ? screen.pages.length : screen.pages.length - 1) + Game.controlHint(')   Esc: skip', ')   B: skip')
            : screen.mode === 'offer' ? Game.controlHint('Up/Down pick   Enter: answer   Esc: decline', 'Stick: pick   A: answer   B: decline')
            : screen.mode === 'menu' ? Game.controlHint('Up/Down pick   Enter: say it   Esc: leave', 'Stick: pick   A: say it   B: leave')
            : screen.mode === 'buy' ? Game.controlHint('Up/Down pick   Enter: buy   Esc: back', 'Stick: pick   A: buy   B: back') : Game.controlHint('Up/Down pick   Enter: sell   Esc: back', 'Stick: pick   A: sell   B: back'));
        ctx.fillText(keys, canvas.width / 2, panelY + panelHeight - 22);
        ctx.restore();
    }
})();
