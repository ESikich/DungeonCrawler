// The frame of the game: events, a fresh state, the screen stack, and how the modules and scripts fit together.
const fs = require('fs');
const path = require('path');
const {browserScripts} = require('../scripts/manifest');
const {run, assert, rootDir} = require('./harness');

const HELPERS = ['randInt', 'randomSeed', 'animationSeconds', 'inBounds', 'gridWidth', 'gridHeight', 'findTile',
    'gridOrigin', 'parseColor', 'clamp'];

function testEventBus() {
    const result = run(`
        let kept = 0, stopped = 0, after = 0;
        Game.Events.on('smoke.bus', () => kept++);
        const stop = Game.Events.on('smoke.bus', () => { stopped++; stop(); });
        Game.Events.on('smoke.bus', () => after++);   // still called when one before it stops itself
        Game.Events.on('smoke.bus', () => { throw new Error('smoke'); });
        const error = console.error; console.error = () => {};
        Game.Events.emit('smoke.bus');
        Game.resetAll();
        Game.Events.emit('smoke.bus');
        console.error = error;
        delete Game.Events.listeners['smoke.bus'];
        ({kept, stopped, after});
    `);

    assert(result.kept === 2, 'listeners should last the life of the page, through resetAll()');
    assert(result.stopped === 1, 'the function on() returns should stop the listener');
    assert(result.after === 2, 'a listener stopping itself, or throwing, should not skip the others');
}

function testEveryEventIsHeard() {
    // Events are how the rules tell the view something happened: one that
    // nothing listens to is dead code, so each one emitted needs a listener.
    const code = browserScripts.map(file => fs.readFileSync(path.join(rootDir, file), 'utf8')).join('\n');
    const names = re => new Set([...code.matchAll(re)].map(m => m[1]));
    const heard = names(/Events\.on\('([^']+)'/g);
    const unheard = [...names(/Events\.emit\('([^']+)'/g)].filter(name => !heard.has(name));
    assert(unheard.length === 0, 'events emitted with nothing listening: ' + unheard.join(', '));
}

function testStateResetsToFresh() {
    const result = run(`
        Game.Controller.init({canvasId: 'gameCanvas', renderer: fakeRenderer, inputHandler: fakeInput});
        Game.Controller.initGame();
        const held = Game.state;
        Object.assign(Game.state, {playerGold: 99, goldMultiplier: 3, turnCount: 4, day: 5,
            fishLog: {walleye: {caught: 1}}, stringer: {fish: [1], row: 0}, smokeStray: true});
        Game.state.tackle.bait.worm = 0;
        Game.Controller.initGame();
        Game.Screens.open('menu');
        Game.Controller.initGame();
        const afterInit = JSON.parse(JSON.stringify(Game.state));
        const screensAfterInit = Game.Screens.list().join(',');
        Game.state.playerGold = 7;
        Game.resetAll();
        const fresh = JSON.parse(JSON.stringify(Game.freshState()));
        const screensAfterReset = Game.Screens.list().join(',');
        const entitiesAfterReset = Game.ECS.getEntityCount();
        Game.Controller.initGame();
        Game.state.playerGold = 7;
        Game.Controller.resetGame();
        const afterRestart = JSON.parse(JSON.stringify(Game.state));
        const restart = {screens: Game.Screens.list().join(','), entities: Game.ECS.getEntityCount(),
            player: !!Game.ECS.getComponent(Game.world.playerEid, 'position')};
        ({afterInit, afterReset: JSON.parse(JSON.stringify(Game.state)), fresh, sameObject: held === Game.state,
          screensAfterInit, screensAfterReset, entitiesAfterReset, afterRestart, restart});
    `);

    assert(JSON.stringify(result.afterInit) === JSON.stringify(result.fresh), 'initGame() should leave the state exactly as freshState()');
    assert(JSON.stringify(result.afterReset) === JSON.stringify(result.fresh), 'resetAll() should leave the state exactly as freshState()');
    assert(result.screensAfterInit === 'game', 'initGame() should leave only the game screen open (got ' + result.screensAfterInit + ')');
    assert(result.screensAfterReset === 'start', 'resetAll() should go back to the start screen (got ' + result.screensAfterReset + ')');
    assert(result.entitiesAfterReset === 0, 'resetAll() should leave no entities behind (got ' + result.entitiesAfterReset + ')');
    assert(JSON.stringify(result.afterRestart) === JSON.stringify(result.fresh), 'resetGame() should start from freshState()');
    assert(result.restart.screens === 'game' && result.restart.player && result.restart.entities >= 1,
        'resetGame() should go straight into a new game (got ' + JSON.stringify(result.restart) + ')');
    assert(result.fresh.tackle && result.fresh.tackle.bait.worm > 0, 'a fresh state should carry the starter tackle box');
    assert(result.sameObject, 'resets should keep the same Game.state object');
}

function testSkyUpdatesWithoutRenderer() {
    const result = run(`
        Game.Controller.init({canvasId: 'gameCanvas', renderer: fakeRenderer, inputHandler: fakeInput});
        Game.Controller.initGame();
        Game.Weather.shown.lastSeconds = null;
        Game.Wind.travel = null;
        Game.Controller.update();
        const out = {ticked: Game.Weather.shown.lastSeconds !== null, driven: Game.Wind.travel !== null,
          drift: Number.isFinite(Game.Clouds.driftX) && Number.isFinite(Game.Clouds.driftY)};
        Game.Wind.undrive();   // later tests expect the steady, undriven wind
        out;
    `);

    assert(result.ticked, 'Controller.update() should ease the shown sky (Game.Weather.tick), not the renderer');
    assert(result.driven, 'Controller.update() should drive the wind');
    assert(result.drift, 'Controller.update() should keep the cloud drift finite');
}

function testScreenStack() {
    const result = run(`(function() {
            Game.Controller.init({canvasId: 'gameCanvas', renderer: fakeRenderer, inputHandler: fakeInput});
            Game.Controller.initGame();
            const S = Game.Screens;
            const key = (k) => S.input(k, {key: k, code: k === ' ' ? 'Space' : k, preventDefault() {}});
            const out = {base: S.list().join(',')};

            // Keys go to the top screen: the game opens menus, each closes back to it.
            key('i'); out.inventory = S.name();
            key('Escape'); out.closedInventory = S.name();
            key('Escape'); out.paused = S.name();
            key('w'); out.pauseIgnoresMoves = S.name();
            key('Escape'); out.resumed = S.name();
            // The menu's pages turn with Q and E (and left/right off the items
            // page), wrap round the box, and it opens on the page left on. The
            // fishing page offers bait gathering even before there is a pole.
            key('i');
            const menu = S.top();
            const pages = [menu.page()];
            key('e'); pages.push(menu.page());
            key('Enter'); out.earlyBait = S.is('tackle');
            key('Escape');
            key('e'); pages.push(menu.page());
            key('q'); pages.push(menu.page());
            key('q'); key('q'); key('q'); pages.push(menu.page());
            for (let i = 0; i < 40; i++) S.update(0.05, Date.now());
            out.menuSettles = menu.yaw === menu.turn * 72;
            out.pages = pages.join(',');
            key('Escape'); key('i'); out.reopensOn = S.top().page();
            S.top().showPage('items'); key('Escape');
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('fishingPole'))));
            key('i'); key('e'); out.withPole = S.top().page();
            key('Escape');
            inv.items.splice(inv.items.findIndex(it => it.effect === 'fish'), 1);
            // The catch log only while fishing: not on land, but from aiming a cast.
            key('l'); out.logOnLand = S.name();
            S.open('cast', {target: {x: 0, y: 0}});
            key('l'); out.log = S.name(); key('l'); S.close();
            out.baseStays = S.close() === false && S.is('game');

            // The clock runs with the game on top, and stops under a menu.
            Game.state.timeMinutes = 12 * 60;
            Game.Weather.force = 0;
            const t0 = Game.Clock.totalMinutes();
            for (let i = 0; i < 8; i++) S.update(0.25, Date.now());   // a game minute a second, outdoors by day
            out.gameTicks = Game.Clock.totalMinutes() > t0;
            S.open('menu');
            const t1 = Game.Clock.totalMinutes();
            for (let i = 0; i < 8; i++) S.update(0.25, Date.now());
            out.menuHolds = Game.Clock.totalMinutes() === t1;
            S.reset('game');
            Game.Weather.force = null;

            // Drawing: the base scene, then the top screen; one that shows what's below adds the screen under it.
            const drawn = [];
            const def = (name, extra) => S.define(name, Object.assign({render() { drawn.push(name); }}, extra));
            def('tBase', {opaque: true}); def('tPanel'); def('tPanel2'); def('tOver', {showsBelow: true});
            S.reset('tBase'); S.open('tPanel'); S.open('tPanel2'); S.open('tOver');
            S.render(null);
            out.drawn = drawn.join(',');
            // Back is the screen underneath; show() replaces a screen of the same name on top.
            S.close();
            out.back = S.name();
            S.show('tPanel2'); S.show('tPanel2');
            out.shown = S.list().join(',');
            // A refused screen doesn't open.
            def('tNo', {create() { return false; }});
            out.refused = S.open('tNo') === null && S.is('tPanel2');

            // Sleep: input is held, and the screen closes itself when the sleep ends.
            Game.Controller.initGame();
            Game.Clock.startSleep(Date.now() - 60000, 'night');
            S.open('sleep');
            key('i'); out.sleepHoldsKeys = S.name();
            S.update(0.1, Date.now());
            out.wokeBack = S.name();

            // Dying opens game over on top of whatever was open.
            Game.Controller.initGame();
            S.open('menu');
            const hp = Game.ECS.getComponent(Game.world.playerEid, 'health');
            const foe = Game.Monsters.createFromData(Game.Monsters.dataFor('goblin'), 0, 0);
            hp.hp = 1;
            const st = Game.ECS.getComponent(foe, 'stats'); if (st) { st.accuracy = 999; st.strength = 999; }
            for (let i = 0; i < 20 && hp.hp > 0; i++) Game.Combat.strike(foe, Game.world.playerEid);
            out.died = hp.hp <= 0;
            out.gameOver = S.list().join(',');
            out.gameOverHeld = (key('i'), S.name());
            Game.Controller.initGame();
            return out;
        })();
    `);

    assert(result.base === 'game', 'a new game should start with only the game screen');
    assert(result.inventory === 'menu' && result.closedInventory === 'game', 'I should open the menu and Esc close it');
    assert(result.earlyBait && result.pages === 'items,fishing,settings,fishing,status' && result.reopensOn === 'status',
        'Q/E and left/right should turn the menu round its pages (including bait gathering without a pole), and it should reopen on the last: ' + JSON.stringify(result));
    assert(result.withPole === 'fishing', 'with a fishing pole the menu should show the fishing page: ' + JSON.stringify(result));
    assert(result.menuSettles, 'the menu box should finish turning onto the page');
    assert(result.paused === 'menu' && result.pauseIgnoresMoves === 'menu' && result.resumed === 'game', 'Esc should open the menu and close it: ' + JSON.stringify(result));
    assert(result.logOnLand === 'game' && result.log === 'log', 'L should open the catch log only while fishing: ' + JSON.stringify(result));
    assert(result.baseStays, 'closing should never remove the base scene');
    assert(result.gameTicks && result.menuHolds, 'the clock should run in the game and stop under a menu: ' + JSON.stringify(result));
    assert(result.drawn === 'tBase,tPanel2,tOver', 'drawing should be the base, the top panel, then what shows over it (got ' + result.drawn + ')');
    assert(result.back === 'tPanel2' && result.shown === 'tBase,tPanel,tPanel2' && result.refused, 'back, show() and refusals: ' + JSON.stringify(result));
    assert(result.sleepHoldsKeys === 'sleep' && result.wokeBack === 'game', 'sleep should hold keys and close itself when over: ' + JSON.stringify(result));
    assert(!result.died || (result.gameOver === 'game,menu,gameOver' && result.gameOverHeld === 'gameOver'), 'dying should open game over on top: ' + JSON.stringify(result));
}

function testModulesKeepTheirNames() {
    // src/gameplay/items.js, src/gameplay/camp.js and src/gameplay/monsters.js keep their helpers to themselves:
    // other files go through Game.Items, Game.Camp and Game.Monsters.
    const names = ['ItemEffects', 'ItemHelpers', 'ItemRegistry', 'registerItem', 'itemDataFor',
        'createItem', 'createItemFromData', 'spawnItemsAvoiding', 'dropLoot', 'pickupItemsAt',
        'useInventoryItem', 'dropInventoryItem', 'campSiteAt', 'campHint', 'wakeUp',
        'MonsterBehaviors', 'MonsterRegistry', 'MonsterHelpers', 'registerMonster',
        'monsterDataFor', 'createMonsterFromData', 'spawnMonstersModular', 'processMonsterAI',
        // The shared helpers are Game.Util, Game.Tile, Game.Room and Game.MessageSystem.
        ...HELPERS, 'Tile', 'Room', 'addMessage', 'updateMessages', 'refill'];
    const leaked = run(`${JSON.stringify(names)}.filter(name => typeof globalThis[name] !== 'undefined' || (() => { try { return eval(name) !== undefined; } catch (e) { return false; } })())`);
    assert(leaked.length === 0, 'module helpers should not be globals: ' + leaked.join(', '));
}

function testHelpersComeFromTheirModules() {
    // A script that uses a shared helper takes it at the top of its scope
    // (const {clamp} = Game.Util, const {Tile} = Game, const {add: addMessage}
    // = Game.MessageSystem). The browser-only scripts never run in these
    // tests, so this is checked in the source.
    const code = text => text.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const missing = [];
    for (const file of browserScripts) {
        if (file === 'src/core/utils.js' || file === 'src/world/tiles.js') continue;
        const text = code(fs.readFileSync(path.join(rootDir, file), 'utf8'));
        const declared = new Set();
        for (const m of text.matchAll(/const \{([^}]*)\} = Game(?:\.Util|\.MessageSystem)?;/g)) {
            for (const part of m[1].split(',')) declared.add(part.split(':').pop().trim());
        }
        for (const name of [...HELPERS, 'Tile', 'Room', 'addMessage']) {
            const used = new RegExp('(^|[^.\\w$\'"])' + name + '\\b(?!\\s*:)').test(text);
            if (used && !declared.has(name)) missing.push(file + ': ' + name);
        }
    }
    assert(missing.length === 0, 'scripts should take the helpers they use from Game.Util, Game or Game.MessageSystem: ' + missing.join(', '));
}

function testRulesDontOpenScreens() {
    // The game's rules report what happened (events, return values); the
    // screens decide what to show. So the rules run without any screens.
    const rules = ['src/gameplay/vision.js', 'src/gameplay/combat.js', 'src/core/turn.js', 'src/gameplay/battle.js', 'src/gameplay/items.js', 'src/gameplay/camp.js', 'src/gameplay/monsters.js', 'src/world/areas.js', 'src/world/chunks.js',
        'src/fishing/fishing.js', 'src/fishing/fishing-catch.js', 'src/fishing/fishing-rules.js', 'src/fishing/tackle.js', 'src/core/clock.js', 'src/world/thunderbolts.js'];
    const offenders = rules.filter(file => /Game\.Screens\b/.test(fs.readFileSync(path.join(rootDir, file), 'utf8')));
    assert(offenders.length === 0, 'rule modules should not use Game.Screens: ' + offenders.join(', '));
}

function testOnlyAreasKnowsWhereThePlayerIs() {
    // Where the player is goes through Game.Areas (where, outdoors, depth,
    // timeScale, enterForest, enterShore): only src/world/areas.js uses the forest
    // and shore chunks (Game.Chunks), and only it and Game.Places read
    // Game.state.area.
    const allowed = new Set(['src/world/areas.js', 'src/world/places.js', 'src/world/chunks.js', 'src/core/globals.js']);
    const offenders = browserScripts.filter(file => !allowed.has(file) &&
        /Game\.Chunks\b|state\.area\b/.test(fs.readFileSync(path.join(rootDir, file), 'utf8')));
    assert(offenders.length === 0, 'ask Game.Areas where the player is, not Game.Chunks or Game.state.area: ' + offenders.join(', '));
}

function testAreaModulesDontCallUp() {
    // Game.Areas sits on top: the place store, the chunks, the dungeons and
    // the generators never call up into it. The generators return grids and
    // change nothing in the world.
    const code = file => fs.readFileSync(path.join(rootDir, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const below = ['src/world/places.js', 'src/world/chunks.js', 'src/world/dungeons.js', 'src/world/overworld-gen.js', 'src/world/dungeon-gen.js'];
    const callers = below.filter(file => /Game\.Areas\b/.test(code(file)));
    assert(callers.length === 0, 'these should not use Game.Areas: ' + callers.join(', '));
    const generators = ['src/world/overworld-gen.js', 'src/world/dungeon-gen.js'];
    const writers = generators.filter(file =>
        /Game\.world\.\w+(\[[^\]]*\])*\s*(=[^=]|\+\+|--|\+=|-=)/.test(code(file)));
    assert(writers.length === 0, 'generators should not change Game.world: ' + writers.join(', '));
}

function testItemsDontReachIntoOwners() {
    // The bedroll, the fishing pole, fillets and lures are added to Game.Items
    // by their own modules (registerEffect, registerPickup): src/gameplay/items.js
    // doesn't call into them.
    const code = fs.readFileSync(path.join(rootDir, 'src/gameplay/items.js'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const used = ['Camp', 'Fishing', 'Tackle'].filter(name => new RegExp('Game\\.' + name + '\\b').test(code));
    assert(used.length === 0, 'src/gameplay/items.js should not call into: ' + used.join(', '));
}

function testIndexScriptOrderMatchesManifest() {
    const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const scriptSources = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map(match => match[1]);

    assert(
        JSON.stringify(scriptSources) === JSON.stringify(browserScripts),
        'index.html script order should match scripts/manifest.js browserScripts'
    );
}

// Game.Walk: a step glides over STEP_MS, steps back to back keep one walk
// going, and anything bigger than a step (or another grid) snaps.
function testWalkGlides() {
    const result = run(`
        (function() {
            const W = Game.Walk, g = [], other = [];
            W.reset();
            const out = {};
            out.first = W.track(1, 5, 5, g, 1000);
            out.mid = W.track(1, 5, 6, g, 1000);           // stepped down
            out.half = W.track(1, 5, 6, g, 1090);
            out.next = W.track(1, 5, 7, g, 1150);          // the next step, before the last one ended
            out.done = W.track(1, 5, 7, g, 2000);
            out.jump = W.track(1, 9, 9, g, 2010);
            out.newGrid = W.track(1, 9, 8, other, 2020);
            return out;
        })()
    `);
    const near = (a, b) => Math.abs(a - b) < 1e-6;
    const show = JSON.stringify(result);
    assert(!result.first.walking && result.first.y === 5, `a new track stands where it is: ${show}`);
    assert(result.mid.walking && result.mid.y === 5, `a step starts from the old tile: ${show}`);
    assert(result.half.walking && near(result.half.y, 5.5), `halfway through the step: ${show}`);
    assert(result.next.walking && result.next.y > 5.5 && result.next.y < 7 && near(result.next.seconds, 0.15),
        `a step taken mid-step carries on from where it was drawn, in the same walk: ${show}`);
    assert(!result.done.walking && result.done.y === 7, `the step ends on the tile: ${show}`);
    assert(!result.jump.walking && result.jump.x === 9, `more than a step snaps: ${show}`);
    assert(!result.newGrid.walking && result.newGrid.y === 8, `another grid snaps: ${show}`);
}

// Starting from the start screen goes through "Loading...": the world is
// built once that has been on screen for two frames, then the loading screen
// stays over the game (its clock held) until it has drawn it unseen.
function testLoadingScreen() {
    const result = run(`(function() {
        const Screens = Game.Screens;
        const queued = [];
        const savedRaf = requestAnimationFrame;
        requestAnimationFrame = fn => { queued.push(fn); return queued.length; };
        const frame = () => queued.splice(0).forEach(fn => fn());
        Game.resetAll('start');
        const start = Screens.top();
        start.saved = null;
        Screens.input('Enter', {key: 'Enter', preventDefault() {}});
        const pressed = {screens: Screens.list().join('>'), loading: start.loading};
        frame();
        const afterOne = Screens.list().join('>');
        frame();
        const minutes = Game.Clock.totalMinutes();
        const built = {screens: Screens.list().join('>'), player: !!Game.world.playerEid};
        const loading = Screens.top();
        Screens.update(1, Date.now());
        const stillLoading = Screens.list().join('>');
        loading.drawn = 3;    // (headless, nothing draws: as if it had, slowly)
        Screens.update(1, Date.now());
        const unsettled = Screens.list().join('>');
        loading.settled = 2;  // then twice on time
        Screens.update(1, Date.now());
        const shown = Screens.list().join('>');
        requestAnimationFrame = savedRaf;
        return {pressed, afterOne, built, stillLoading, unsettled, shown, clockHeld: Game.Clock.totalMinutes() === minutes};
    })()`);
    const show = JSON.stringify(result);
    assert(result.pressed.screens === 'start' && result.pressed.loading, 'pressing start should show Loading... first: ' + show);
    assert(result.afterOne === 'start', 'the world should wait until Loading... has been drawn: ' + show);
    assert(result.built.screens === 'game>loading' && result.built.player, 'then the run is built under the loading screen: ' + show);
    assert(result.stillLoading === 'game>loading' && result.clockHeld, 'the loading screen should stay (the clock held) until it has drawn the game: ' + show);
    assert(result.unsettled === 'game>loading', 'the loading screen should wait while frames are slow: ' + show);
    assert(result.shown === 'game', 'then the game shows: ' + show);
}

module.exports = {
    testLoadingScreen,
    testEventBus,
    testEveryEventIsHeard,
    testStateResetsToFresh,
    testSkyUpdatesWithoutRenderer,
    testScreenStack,
    testModulesKeepTheirNames,
    testHelpersComeFromTheirModules,
    testRulesDontOpenScreens,
    testOnlyAreasKnowsWhereThePlayerIs,
    testAreaModulesDontCallUp,
    testItemsDontReachIntoOwners,
    testIndexScriptOrderMatchesManifest,
    testWalkGlides
};
