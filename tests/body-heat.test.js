// Body heat and wetness (Game.BodyHeat): how warm it feels (wind chill,
// heat index, sun and shade, shelter from the wind, a fire, being wet,
// underground), body heat drifting toward its target, the stages and what
// they do, getting wet and drying off, and sleeping through it.
const {run, assert} = require('./harness');

function testBodyHeat() {
    const result = run(`
        (function() {
            const B = Game.BodyHeat, C = Game.Clock, W = Game.Weather;
            const out = {};
            const texts = () => Game.world.messages.map(m => m.text);
            const set = (o) => { W.releaseOverrides(); W.force = null; Object.assign(W.overrides, {precip: 0}, o); };

            Game.Controller.initGame();
            out.fresh = B.level() === 0 && B.wet() === 0 && B.tag() === null && B.wetTag() === null;
            const eid = Game.world.playerEid;
            const pos = Game.ECS.getComponent(eid, 'position');
            const grid = Game.world.grid;
            const hp = Game.ECS.getComponent(eid, 'health');
            const clear = () => {
                for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
                    if ((dx || dy) && Game.Util.inBounds(pos.x + dx, pos.y + dy)) grid[pos.y + dy][pos.x + dx] = Game.Tile.grass();
                }
                for (const other of Game.ECS.getAllEntities()) if (other !== eid) Game.ECS.destroyEntity(other);
            };
            clear();
            const reset = () => { B.setLevel(0, true); B.setWet(0, true); Game.state.bodyHeat.at = C.preciseMinutes(); };
            // Run the clock for 'minutes', a turn (5 minutes) at a time.
            const spend = (minutes, activity = 'rest') => {
                for (let m = 0; m < minutes; m += 5) { C.advance(5); B.update(activity); }
            };

            // --- The formulas ---
            out.chill = Math.round(B.windChill(0, 15));        // NWS table: -19
            out.noChill = B.windChill(60, 20);
            out.heatIndex = Math.round(B.heatIndex(90, 70));   // NWS: 105.9
            out.noHeat = B.heatIndex(75, 90);

            // --- How warm it feels ---
            Game.state.timeMinutes = 2 * 60;   // night: no sun
            set({temp: 30, wind: 15, cover: 1});
            const night = B.breakdown();
            out.nightChill = Math.round(night.chill);
            out.nightSun = night.sun;
            out.walking = B.feelsLike('walk') - B.feelsLike('rest');
            // Behind a tree on the side the wind comes from: half the wind.
            set({temp: 30, wind: 15, cover: 1, windDir: 0});  // from the north
            grid[pos.y - 1][pos.x] = Game.Tile.tree();
            out.leeWind = B.breakdown().wind;
            grid[pos.y - 1][pos.x] = Game.Tile.grass();
            grid[pos.y + 1][pos.x] = Game.Tile.tree();
            out.windwardWind = B.breakdown().wind;
            clear();
            // The midday sun, and shade next to a tree.
            Game.state.timeMinutes = 13 * 60;
            set({temp: 70, wind: 5, cover: 0});
            out.sun = B.breakdown().sun;
            grid[pos.y][pos.x + 1] = Game.Tile.tree();
            out.shade = B.breakdown().sun;
            clear();
            set({temp: 70, wind: 5, cover: 1});
            out.overcast = B.breakdown().sun;
            // Underground: the cave buffers the surface temperature swing.
            set({temp: -20, wind: 30});
            Game.state.area = 'dungeon';
            out.winterCave = B.feelsLike();
            set({temp: 90, wind: 30});
            out.summerCave = B.feelsLike();
            Game.state.area = 'outdoors';
            // A fire: warmer the closer.
            set({temp: 20, wind: 0, cover: 1});
            Game.state.timeMinutes = 2 * 60;
            Game.Campfire.place(pos.x + 3, pos.y, 600);
            out.fireAt = [3, 2, 1, 0].map(d => (Game.ECS.getComponent(Game.Campfire.fires()[0].eid, 'position').x = pos.x + d + (d ? 0 : 5), Game.Campfire.warmthAt(pos.x, pos.y)));
            clear();
            // Wet: colder, more in the wind.
            set({temp: 50, wind: 0, cover: 1});
            B.setWet(100, true);
            out.wetCalm = B.breakdown().wetChill;
            set({temp: 50, wind: 10, cover: 1});
            out.wetWindy = B.breakdown().wetChill;
            B.setWet(0, true);

            // --- Body heat drifts toward its target ---
            out.targets = [70, 50, 40, 85, 95, -20, 150].map(f => B.targetFor(f));
            set({temp: 20, wind: 0, cover: 1});    // feels 20: target -48
            reset();
            Game.world.messages = [];
            spend(60);
            out.afterHour = B.level();
            spend(180);
            out.afterFour = B.level();
            out.saidChilly = texts().includes(B.COLD[1].message);
            out.coldTag = B.tag();
            // A dry walker gradually gets chilly underground.
            reset();
            Game.state.area = 'dungeon';
            Game.world.messages = [];
            spend(240, 'walk');
            out.undergroundStage = B.stage().key;
            Game.state.area = 'outdoors';

            // --- What the stages do ---
            const strength = level => (B.setLevel(level, true), Game.Effects.stat(eid, 'strength'));
            out.strength = [0, -60, -80, -100, 60, 80, 100].map(strength);
            out.otherStrength = (B.setLevel(-100, true), B.statPenalty(eid + 999, 'strength'));
            out.heatTag = (B.setLevel(80, true), B.tag());
            // Messages: further out says so, back to comfortable too.
            B.setLevel(0, true);
            Game.world.messages = [];
            B.setLevel(-30); B.setLevel(-60); B.setLevel(-40); B.setLevel(-60); B.setLevel(0);
            out.stageMessages = texts();

            // Hypothermic: health drains, but never the last of it.
            set({temp: -30, wind: 20, cover: 1});
            B.setLevel(-100, true);
            Game.state.bodyHeat.at = C.preciseMinutes();
            hp.hp = 50;
            spend(60);
            out.hypothermicHourHp = hp.hp;
            hp.hp = 2;
            spend(120);
            out.hypothermicFloor = hp.hp;

            // --- Wet ---
            Game.state.timeMinutes = 12 * 60;
            set({temp: 60, wind: 5, cover: 1, precip: 0.6});
            reset();
            Game.world.messages = [];
            spend(45);
            out.rainHalfHour = B.wet();
            out.saidWet = texts().includes(B.WET_STAGES[1].message) && texts().includes(B.WET_STAGES[2].message);
            // Even a drizzle dampens you: nothing dries while it's still coming down.
            set({temp: 75, wind: 15, cover: 1, precip: 0.1});
            reset();
            spend(60);
            out.drizzleHour = B.wetTag();
            set({temp: 60, wind: 5, cover: 1, precip: 0.6});
            reset();
            grid[pos.y][pos.x + 1] = Game.Tile.tree();
            spend(45);
            out.underTreeHalfHour = B.wet();
            clear();
            // Drying: in mild shade, then by a fire.
            set({temp: 60, wind: 0, cover: 1});
            reset(); B.setWet(100, true);
            spend(60);
            out.dryHour = 100 - B.wet();
            reset(); B.setWet(100, true);
            Game.Campfire.place(pos.x + 1, pos.y, 600);
            spend(60);
            out.fireDryHour = 100 - B.wet();
            clear();
            // Wading in: soaked at once.
            reset();
            Game.world.messages = [];
            grid[pos.y][pos.x] = Game.Tile.shallowWater();
            B.update('walk');
            out.wadeWet = B.wet();
            out.wadeSays = texts();
            grid[pos.y][pos.x] = Game.Tile.grass();
            // Dried off: says so.
            set({temp: 75, wind: 10, cover: 0});
            Game.world.messages = [];
            spend(8 * 60);
            out.driedSays = texts().includes("You've dried off.");

            // --- Asleep: it follows the clock, and waking up says how it went ---
            set({temp: 5, wind: 10, cover: 1});
            reset();
            Game.Camp.collapse(eid);
            const sleep = Game.state.sleep;
            C.updateSleep(sleep.startMs + C.SLEEP_SECONDS * 1000);
            B.whileSleeping(sleep);
            out.sleptLevel = B.level();
            out.wakeNote = B.wakeNote();
            Game.state.sleep = null;

            W.releaseOverrides();
            return out;
        })()
    `);

    const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
    const show = JSON.stringify(result);

    assert(result.fresh, `a new run should start comfortable and dry: ${show}`);

    assert(result.chill === -19 && result.noChill === 60, `wind chill should follow the NWS formula, only when cold: ${show}`);
    assert(result.heatIndex === 106 && result.noHeat === 75, `heat index should follow the NWS formula, only when hot: ${show}`);

    assert(result.nightChill === -11 && result.nightSun === 0 && result.walking === 8,
        `30°F in a 15 mph wind should feel 11° colder at night, walking 8° warmer: ${show}`);
    assert(near(result.leeWind, 7.5) && near(result.windwardWind, 15), `a tree on the side the wind comes from should block half of it: ${show}`);
    assert(result.sun > 8 && result.sun < 12 && near(result.shade, result.sun * 0.6) && near(result.overcast, result.sun * 0.25),
        `the midday sun should add 8-12°, less in shade or under cloud: ${show}`);
    assert(result.winterCave === 21 && result.summerCave === 25, `caves should temper surface weather: ${show}`);
    assert(JSON.stringify(result.fireAt) === '[12,25,35,0]', `a fire should warm 12/25/35° at 3/2/1 steps, nothing far off: ${show}`);
    assert(near(result.wetCalm, -15) && near(result.wetWindy, -20), `being soaked should feel 15° colder, 20° in a 10 mph wind: ${show}`);

    assert(JSON.stringify(result.targets) === JSON.stringify([0, 0, -16, 0, 30, -100, 100]),
        `the target should be 0 from 50-85°F, 1.6 a degree colder, 3 a degree hotter: ${show}`);
    assert(result.afterHour < -28 && result.afterHour > -33 && result.afterFour < -45 && result.afterFour > -48,
        `at 20°F, body heat should get most of the way to -48 in an hour, nearly all in four: ${show}`);
    assert(result.saidChilly && result.coldTag === 'CHILLY', `getting chilly should say so: ${show}`);
    assert(result.undergroundStage === 'chilly', `four hours walking underground should feel chilly: ${show}`);

    assert(JSON.stringify(result.strength) === JSON.stringify([14, 14, 12, 11, 14, 12, 11]),
        `freezing and overheated should cost 2 STR, hypothermic and heatstroke 3: ${show}`);
    assert(result.otherStrength === 0 && result.heatTag === 'OVERHEATED', `only the player feels it: ${show}`);
    const said = result.stageMessages;
    assert(said.length === 4 && said[0] === "You're getting chilly." && /cold/.test(said[1]) && said[2] === said[1] && said[3] === "You've warmed up.",
        `stages should say so going further out (not coming back in), and warming up all the way should too: ${show}`);

    assert(result.hypothermicHourHp === 47, `hypothermia should cost 3 HP an hour: ${show}`);
    assert(result.hypothermicFloor === 1, `the cold alone should never take the last HP: ${show}`);

    assert(result.rainHalfHour > 50 && result.rainHalfHour < 75 && result.saidWet, `45 minutes in steady rain should get you wet: ${show}`);
    assert(result.underTreeHalfHour < result.rainHalfHour * 0.4, `a tree should keep most of the rain off: ${show}`);
    assert(result.dryHour > 8 && result.dryHour < 15 && result.fireDryHour > 90, `drying should take hours, by a fire under one: ${show}`);
    assert(result.wadeWet === 100 && result.wadeSays.includes('You wade into the water.'), `wading in should soak you: ${show}`);
    assert(result.driedSays, `drying off should say so: ${show}`);
    assert(result.drizzleHour === 'DAMP', `an hour of drizzle should leave you damp: ${show}`);

    assert(result.sleptLevel < -80 && /cold/.test(result.wakeNote), `a night out at 5°F with no fire should leave you freezing: ${show}`);
}


// Waders (Game.Waders), from Nils: worn, wading keeps you dry, but
// walking tires you faster and each step takes longer and looks slower.
function testWaders() {
    const result = run(`
        (function() {
            const B = Game.BodyHeat, C = Game.Clock, A = Game.Angler, Wd = Game.Waders;
            const out = {};
            const texts = () => Game.world.messages.map(m => m.text);
            Game.Controller.initGame();
            Game.Weather.releaseOverrides();
            Object.assign(Game.Weather.overrides, {temp: 65, wind: 5, precip: 0});
            const eid = Game.world.playerEid;
            const pos = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const grid = Game.world.grid;
            Game.Items.showNotice = () => {};

            out.starterSet = ['head', 'body', 'hands', 'legs', 'feet'].every(slot => {
                const it = Game.Items.wornIn(inv, slot);
                return it && it.rarity === 'common' && it.effect === 'clothing';
            }) && Game.Items.packItems(inv).length === 0;
            const trousers = Game.Items.wornIn(inv, 'legs');

            // --- Buying them: 30 gold, and only one pair ---
            Game.state.playerGold = 10;
            out.tooPoor = A.buy('waders').ok;
            Game.state.playerGold = 40;
            out.bought = A.buy('waders');
            out.goldLeft = Game.state.playerGold;
            const waders = inv.items.find(it => it.id === 'waders');
            out.inPack = !!waders;
            out.soldOut = !A.stock().some(r => r.id === 'waders');

            // --- Not worn: no effect ---
            out.offTiring = Wd.tiringFactor('walk');
            out.offStep = Wd.stepFactor('walk');
            out.stepMs = Game.Walk.STEP_MS;
            out.offGlide = Game.Walk.stepMs(eid);

            // --- Worn ---
            out.used = Game.Items.useInventoryItem(inv.items.indexOf(waders));
            out.kept = inv.items.includes(waders);
            out.worn = Wd.worn();
            out.onTiring = [Wd.tiringFactor('rest'), Wd.tiringFactor('walk')];
            out.onStep = [Wd.stepFactor('rest'), Wd.stepFactor('walk')];
            out.onGlide = Game.Walk.stepMs(eid);
            out.otherGlide = Game.Walk.stepMs(eid + 999);
            // A step in waders takes longer, and tires more.
            Game.Tiredness.setLevel(0, true);
            Game.Tiredness.update('rest');
            const t0 = C.preciseMinutes();
            grid[pos.y][pos.x + 1] = Game.Tile.grass();
            for (const other of Game.ECS.getEntitiesAt(pos.x + 1, pos.y)) Game.ECS.destroyEntity(other);
            Game.Controller.handleMove(1, 0);
            out.stepMinutes = C.preciseMinutes() - t0;
            // Wading in: dry.
            B.setWet(0, true);
            Game.world.messages = [];
            grid[pos.y][pos.x] = Game.Tile.shallowWater();
            B.update('walk');
            out.wadeWet = B.wet();
            // Taking them off in the water: soaked.
            Game.Items.useInventoryItem(inv.items.indexOf(waders));
            out.offInWater = {worn: Wd.worn(), wet: B.wet(), says: texts().some(t => /rushes in/.test(t))};
            grid[pos.y][pos.x] = Game.Tile.grass();

            // --- Worn, they're in the legs slot, out of the pack; from the menu they stay open ---
            const S = Game.Screens;
            S.reset('game');
            const menu = S.open('menu');
            menu.selectIndex(inv.items.indexOf(waders));
            menu.use();
            out.slot = {open: S.is('menu'), inLegs: Game.Items.wornIn(inv, 'legs') === waders,
                cursorOnLegs: menu.cursor.area === 'gear' && menu.cursor.slot === 'legs',
                outOfPack: !Game.Items.packItems(inv).includes(waders)};
            // With the pack full they can't come off.
            const filler = [];
            while (!Game.Items.packFull(inv)) { const it = {name: 'Rock', desc: 'Filler.'}; filler.push(it); inv.items.push(it); }
            out.fullPackFits = Game.Items.packItems(inv).length === inv.capacity && inv.items.filter(it => it.worn).length === 5;
            menu.use();
            out.fullStaysOn = waders.worn && !!menu.notice && /full/.test(menu.notice.text);
            menu.selectIndex(inv.items.indexOf(trousers));
            menu.use();
            out.swapped = Game.Items.wornIn(inv, 'legs') === trousers && !Wd.worn() && Game.Items.packFull(inv);
            menu.selectIndex(inv.items.indexOf(waders));
            menu.use();
            inv.items = inv.items.filter(it => !filler.includes(it));
            // The cursor: right from the legs goes to the pack, left from the pack's first column to the gear.
            menu.move(1, 0);
            out.toPack = menu.cursor.area === 'pack';
            menu.cursor = {area: 'pack', cell: 0};
            menu.move(-1, 0);
            out.toGear = menu.cursor.area === 'gear' && menu.cursor.slot === 'body';
            menu.move(0, -1);
            out.upToHead = menu.cursor.slot === 'head';
            S.reset('game');

            // --- Dropping them takes them off ---
            Game.Items.dropInventoryItem(inv.items.indexOf(waders));
            out.droppedWorn = Wd.worn() || waders.worn;

            Game.Weather.releaseOverrides();
            return out;
        })()
    `);
    const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
    const show = JSON.stringify(result);

    assert(result.starterSet && result.swapped, `starter clothes should fill the gear slots and swap with packed waders: ${show}`);
    assert(result.tooPoor === false && result.bought.ok && result.goldLeft === 10 && result.inPack && result.soldOut,
        `Nils should sell one pair of waders for 30 gold: ${show}`);
    assert(near(result.offTiring, 1) && near(result.offStep, 1) && result.offGlide === result.stepMs,
        `waders in the pack should do nothing: ${show}`);
    assert(result.used && result.kept && result.worn, `using them should put them on, and keep them: ${show}`);
    assert(JSON.stringify(result.onTiring) === '[1,1.3]' && JSON.stringify(result.onStep) === '[1,1.3]',
        `worn, walking should tire 1.3x and take 1.3x as long: ${show}`);
    assert(near(result.onGlide, result.stepMs * 1.4) && result.otherGlide === result.stepMs, `worn, the player's steps should glide slower: ${show}`);
    assert(near(result.stepMinutes, 5 * 1.3, 0.01), `an overworld step in waders should take 6.5 minutes: ${show}`);
    assert(result.wadeWet === 0, `wading in waders should keep you dry: ${show}`);
    assert(!result.offInWater.worn && result.offInWater.wet === 100 && result.offInWater.says, `taking them off in the water should soak you: ${show}`);
    assert(result.slot.open && result.slot.inLegs && result.slot.cursorOnLegs && result.slot.outOfPack,
        `worn from the menu, they should go in the legs slot, out of the pack, with the menu still open: ${show}`);
    assert(result.fullPackFits && result.fullStaysOn, `worn gear shouldn't take a pack slot, and can't come off with the pack full: ${show}`);
    assert(result.toPack && result.toGear && result.upToHead, `the menu cursor should move between the gear and the pack: ${show}`);
    assert(!result.droppedWorn, `dropping them should take them off: ${show}`);
}
function testHearthWarmth() {
    const result = run(`(function() {
        Game.Controller.initGame();
        const move = (dx, dy) => Game.Controller.handleMove(dx, dy);
        const door = cottageDoor();
        Object.assign(Game.ECS.getComponent(Game.world.playerEid,'position'), {x:door.x,y:door.y+1});
        move(0,-1);
        const inside = Game.Areas.where() === 'cottage';
        const hearth = Game.Places.live().layout.furniture.find(([kind]) => kind === 'wall-fireplace' || kind === 'fireplace');
        const left = Math.floor(hearth[1]), row = Math.round(hearth[2]);
        const at = (x, y) => Game.Cottage.hearthWarmth({x, y});
        const out = {inside, front: [at(left, row + 1), at(left + 1, row + 1)], two: at(left, row + 2),
            corner: at(left + 2, row + 2), three: at(left - 1, row + 3), far: at(left, row + 9)};
        // Drying: faster in front of a lit hearth than across the room, and no faster when it's out.
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position'), saved = {x: pos.x, y: pos.y};
        const room = Game.Cottage.climate(), t = Game.Clock.totalMinutes();
        const rate = (x, y, lit) => { Object.assign(pos, {x, y}); room.lit = lit; return Game.BodyHeat.wetRate(t); };
        out.dryFront = rate(left, row + 1, true);
        out.dryFar = rate(left, row + 9, true);
        out.dryCold = rate(left, row + 1, false);
        Object.assign(pos, saved);
        Game.Controller.initGame();
        return out;
    })()`);
    const W = run('Game.Campfire.FIRE_WARMTH'), show = JSON.stringify(result);
    assert(result.inside, 'the test should be in the cottage');
    assert(result.front.every(w => w === W[1] / 2), 'in front of the hearth, half what beside a campfire gives: ' + show);
    assert(result.two === W[2] / 2 && result.corner === W[2] / 2 && result.three === W[3] / 2, 'farther off, half a campfire at the same steps: ' + show);
    assert(result.far === 0, 'across the house, nothing: ' + show);
    assert(result.dryFront < result.dryFar && result.dryFar === result.dryCold && result.dryCold < 0,
        'a lit hearth should dry you faster up close; across the room, or cold, just the room: ' + show);
}

// The cottage's climate is worked out from where it was last asked, but
// never from more than a day back: after longer, it starts at the outdoor
// temperature a day before, which leaves the same room as the whole history
// (the room forgets within a day). Asked in parts or at once, the same room.
// A day takes about one weather lookup per game hour.
function testCottageClimate() {
    const result = run(`(function() {
        Game.Controller.initGame();
        const home = Game.world.places[Game.Cottage.key];
        Game.Cottage.climate();
        const saved = structuredClone(home.climate);
        const start = Game.Clock.totalMinutes();
        const setNow = t => { Game.state.day = Math.floor(t / 1440); Game.state.timeMinutes = t % 1440; };
        const restore = () => { home.climate = structuredClone(saved); home.previousClimate = null; };
        // Most of a day away: at once, and asked along the way.
        const away = start + 20 * 60 + 17;
        setNow(away);
        const lookups = Game.Weather.conditions, counted = {n: 0};
        Game.Weather.conditions = function(t) { counted.n++; return lookups.call(this, t); };
        const once = structuredClone(Game.Cottage.climate());
        Game.Weather.conditions = lookups;
        restore();
        for (let t = start + 7; t < away; t += 133) { setNow(t); Game.Cottage.climate(); }
        setNow(away);
        const inParts = structuredClone(Game.Cottage.climate());
        // Three days away: from a day before, against the whole history (asked twice a day).
        const long = start + 3 * 1440 + 17;
        restore();
        setNow(long);
        const capped = structuredClone(Game.Cottage.climate());
        const from = long - 1440, outside = Game.Weather.conditions(from).temp;
        const lit = !!home.hearth && Math.round(outside) < 60;
        home.climate = {at: from, temp: outside, lit, burnUntil: lit ? from + 60 : 0};
        home.previousClimate = null;
        const fromDayBefore = structuredClone(Game.Cottage.climate());
        restore();
        let full;
        for (let t = start + 720; ; t = Math.min(long, t + 720)) { setNow(t); full = Game.Cottage.climate(); if (t === long) break; }
        full = structuredClone(full);
        Game.Controller.initGame();
        return {once, inParts, lookups: counted.n, capped, fromDayBefore, full};
    })()`);
    const show = JSON.stringify(result);
    assert(JSON.stringify(result.inParts) === JSON.stringify(result.once), 'asked in parts, the room should be the same as at once: ' + show);
    assert(result.lookups <= 23, 'working out 20 hours should take about one weather lookup an hour: ' + show);
    assert(JSON.stringify(result.capped) === JSON.stringify(result.fromDayBefore), 'after days away, the room should be worked out from the outdoor temperature a day before: ' + show);
    assert(Math.abs(result.capped.temp - result.full.temp) < 0.01 && result.capped.lit === result.full.lit,
        'worked out from a day before, the room should match the whole history: ' + show);
}

module.exports = {testBodyHeat, testWaders, testHearthWarmth, testCottageClimate};
