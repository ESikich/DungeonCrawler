// Old Nils, the angler at the shore (Game.Angler): where he stands, talking
// to him, his tips, his shop and selling him fish.
const {run, assert} = require('./harness');

function testAngler() {
    const result = run(`
        (function() {
            const A = Game.Angler, ECS = Game.ECS;
            const out = {};
            Game.Controller.initGame();
            const eid = Game.world.playerEid;
            const p = ECS.getComponent(eid, 'position');
            const inv = ECS.getComponent(eid, 'inventory');
            ECS.getEntitiesWith(['item', 'position']).forEach(e => ECS.destroyEntity(e));
            ['fishingPole', 'tackleBox'].forEach(id => {
                Game.Items.createFromData(Game.Items.dataFor(id), p.x, p.y);
                Game.Items.pickupAt(p.x, p.y);
            });
            Game.Screens.reset('game');
            const pole = () => inv.items.findIndex(item => item.effect === 'fish');

            // A pond to the east, and down to its shore.
            const home = {x: Math.max(3, Math.min(p.x, 18)), y: Math.max(3, Math.min(p.y, 12))};
            const grid = Game.world.grid;
            for (let y = home.y - 2; y <= home.y + 2; y++) for (let x = home.x - 2; x <= home.x + 3; x++) grid[y][x] = Game.Tile.grass();
            for (let k = -1; k <= 1; k++) for (let d = 1; d <= 2; d++) grid[home.y + k][home.x + d] = Game.Tile.water();
            p.x = home.x; p.y = home.y;
            out.noNilsOverworld = A.find() === null;
            Game.Places.save();
            Game.Items.useInventoryItem(pole());
            out.atShore = Game.Areas.where() === 'shore';

            // He's there: on dry land at the water's edge, a few steps away.
            const gus = A.find();
            const g = Game.world.grid;
            const gp = gus && ECS.getComponent(gus, 'position');
            out.gus = !!gp;
            if (gp) {
                const water = (x, y) => g[y] && g[y][x] && Game.Tile.isWater(g[y][x]);
                out.dry = g[gp.y][gp.x].walkable && !water(gp.x, gp.y);
                out.byWater = water(gp.x + 1, gp.y) || water(gp.x - 1, gp.y) || water(gp.x, gp.y + 1) || water(gp.x, gp.y - 1);
                out.distance = Math.hypot(gp.x - p.x, gp.y - p.y);
                out.spot = {x: gp.x, y: gp.y};
            }
            // Until you've met him he waits: up the shore and back down, he's still there.
            Game.Turn.move(eid, -1, p.y);
            Game.Items.useInventoryItem(pole());
            const waiting = A.find() && ECS.getComponent(A.find(), 'position');
            out.waits = !!waiting && !!out.spot && waiting.x === out.spot.x && waiting.y === out.spot.y;
            // ...and only there: not at shores in other areas. (Another area stood in for.)
            const realArea = Game.Areas.fishingArea;
            const elsewhere = fn => { Game.Areas.fishingArea = () => 'somewhere else'; try { return fn(); } finally { Game.Areas.fishingArea = realArea; } };
            out.waitsOnlyThere = elsewhere(() => A.arrive(() => 0)) === null && !!A.find();

            // Walking into him talks to him; you don't walk through him.
            Game.Screens.reset('game');
            if (gp) {
                p.x = gp.x - 1; p.y = gp.y;
                if (!g[p.y][p.x].walkable) { p.x = gp.x; p.y = gp.y - 1; }
                const before = {x: p.x, y: p.y};
                Game.Controller.handleMove(gp.x - p.x, gp.y - p.y);
                out.talking = Game.Screens.name() === 'angler';
                out.stayed = p.x === before.x && p.y === before.y;
                out.nilsStayed = gp.x === out.spot.x && gp.y === out.spot.y;
            }
            // The first talk is his introduction, a page at a time; the last is said over his menu.
            const screen = Game.Screens.find('angler');
            const enter = () => screen.input('Enter', {key: 'Enter', preventDefault() {}});
            out.offer = screen?.mode === 'offer' && /sleeping bag/.test(screen.say) && screen.rows().length === 2;
            if (screen) {
                screen.input('ArrowDown', {preventDefault() {}});
                enter();
                out.declined = screen.mode === 'intro' && /close to home/.test(screen.say)
                    && screen.rows().length === 0;
                enter();
            }
            out.intro = !!screen && screen.mode === 'intro' && screen.say === A.INTRO[0] && /Nils/.test(screen.say);
            out.met = A.state().met;
            if (screen) for (let i = 1; i < A.INTRO.length; i++) enter();
            out.afterIntro = !!screen && screen.mode === 'menu' && screen.sel === 0 && /see you around/.test(screen.say);

            // Tips: four a talk. The first is the best cast now, naming a rig and a spot; then the water.
            const tips = A.tips();
            out.tipCount = tips.length;
            out.firstTip = tips[0];
            out.namesRig = Game.Tackle.RIGS.some(r => tips[0].toLowerCase().includes(r.name.toLowerCase().replace(' + ', ' and ')))
                || /slow everywhere/i.test(tips[0]);
            out.allText = tips.every(t => typeof t === 'string' && t.length > 10 && !/undefined|NaN/.test(t));
            out.water = /Water is about [0-9]+ degrees|locked up/.test(tips[1]);
            // Asking goes through the four, the last sending you back to fishing, and keeps saying it.
            if (screen) {
                const said = [];
                for (let i = 0; i < 6; i++) { screen.pick({id: 'tip'}); said.push(screen.say); }
                out.inOrder = said.slice(0, 4).join('|') === screen.tips.join('|');
                out.backToFishing = A.ENOUGH.includes(said[3]) && said[4] === said[3] && said[5] === said[3];
            }
            // Talking again with nothing changed: the same four things, even a few minutes on.
            Game.Clock.advance(3);
            const unchanged = A.moment(Game.Fishing.environment()) === Game.state.angler.last.key;
            const repeats = [A.tips(), A.tips(), A.tips()].map(t => t.join('|'));
            out.sameAgain = !unchanged || (repeats.every(t => t === repeats[0]) && repeats[0] === tips.join('|'));
            // When the time of day or the weather changes: something new in third place, each time.
            const thirds = [tips[2]];
            const changeTime = () => {
                const was = Game.state.angler.last.key;
                for (let i = 0; i < 48 && A.moment(Game.Fishing.environment()) === was; i++) Game.Clock.advance(30);
            };
            changeTime(); thirds.push(A.tips()[2]);
            Game.Weather.force = 0.8; Game.Weather.forceSnow = 0;   // a storm rolls in
            const stormKey = A.moment(Game.Fishing.environment());
            thirds.push(A.tips()[2]);
            out.weatherChanged = stormKey !== null && Game.state.angler.last.key === stormKey;
            Game.Weather.force = null; Game.Weather.forceSnow = null;
            changeTime(); thirds.push(A.tips()[2]);
            out.thirdsNew = new Set(thirds).size === thirds.length;

            // The shop: no gold, no sale.
            Game.state.playerGold = 0;
            const worms = () => Game.Tackle.state().bait.worm;
            const w0 = worms();
            out.broke = !A.buy('worm').ok && worms() === w0;
            Game.state.playerGold = 50;
            out.bought = A.buy('worm').ok && worms() === w0 + 6 && Game.state.playerGold === 46;
            const spoons = Game.Tackle.state().lures.spoon;
            out.lure = A.buy('spoon').ok && Game.Tackle.state().lures.spoon === spoons + 1 && Game.state.playerGold === 34;
            out.noSpareBox = !A.stock().some(s => s.id === 'tackleBox');
            out.thermos = A.buy('thermos').ok && inv.items.some(it => it.effect === 'coffee');
            Game.Tiredness.setLevel(60, true);
            Game.Items.useInventoryItem(inv.items.findIndex(it => it.effect === 'coffee'));
            out.coffee = Game.Tiredness.level();
            out.thermosGone = !inv.items.some(it => it.effect === 'coffee');

            // Selling fillets.
            Game.Fishing.addFillets(inv, Game.Fishing.fishItem(Game.Fishing.BY_ID.walleye, {lb: 2, inches: 17}));
            Game.Fishing.addFillets(inv, Game.Fishing.fishItem(Game.Fishing.BY_ID.bluegill, {lb: 0.4, inches: 7}));
            const fish = A.sellable();
            out.sellable = fish.length;
            const worth = fish.reduce((s, f) => s + f.value, 0);
            const gold0 = Game.state.playerGold;
            if (screen) {
                screen.pick({id: 'sell'});
                out.sellMode = screen.mode;
                const rows = screen.rows();
                screen.pick(rows[rows.length - 1]);   // all of it
                out.soldAll = Game.state.playerGold === gold0 + worth && A.sellable().length === 0 && screen.mode === 'menu';
            }
            out.notFish = !A.sell(inv.items.findIndex(it => it.effect === 'fish')).ok && pole() !== -1;

            // Goodbye: he hopes to see you around.
            if (screen) screen.pick({id: 'bye'});
            out.closed = Game.Screens.name() === 'game';
            out.farewell = /Nils: ".*see you around/.test(Game.world.messages[Game.world.messages.length - 1].text);
            // Met now, he comes and goes by the day. The day you met him he stays in that area,
            // and doesn't follow you to others.
            Game.Turn.move(eid, -1, p.y);
            out.home = Game.Areas.depth() === 0;
            Game.Items.useInventoryItem(pole());
            const there = A.find() && ECS.getComponent(A.find(), 'position');
            out.sameDay = !!there && !!out.spot && there.x === out.spot.x && there.y === out.spot.y
                && ECS.getEntitiesWith(['npc', 'position']).length === 1
                && elsewhere(() => A.arrive(() => 0)) === null && !!A.arrive(() => 0.9);
            // A day he's away, coming and going all day doesn't bring him...
            const nextDay = () => Game.Clock.advance(1440);
            nextDay();
            out.away = A.arrive(() => 0.9) === null && ECS.getEntitiesWith(['npc']).length === 0
                && [0, 0, 0].every(() => A.arrive(() => 0) === null);
            // ...and a day he's out, he's in the first area you fish, all day, and only there.
            nextDay();
            const first = elsewhere(() => A.arrive(() => 0));
            out.firstArea = !!first && Game.state.angler.today.area === 'somewhere else';
            out.notHere = A.arrive(() => 0) === null && [0, 0].every(() => A.arrive(() => 0) === null);
            out.backThere = elsewhere(() => [0.9, 0.9, 0].every(r => A.arrive(() => r) !== null));
            // Another day out, fishing here first: in his spot.
            nextDay();
            const ap = A.arrive(() => 0) && ECS.getComponent(A.find(), 'position');
            out.sameSpot = !!ap && ap.x === out.spot.x && ap.y === out.spot.y && ECS.getEntitiesWith(['npc']).length === 1;
            // One day in three.
            let present = 0;
            for (let i = 0; i < 600; i++) { A.state().today = null; if (A.arrive()) present++; }
            out.share = present / 600;
            A.state().today = null;
            // Clear skies: in a thunderstorm his greeting is a warning instead.
            Game.Weather.force = 0;
            out.later = A.arrive(() => 0) && Game.Screens.reset('game') && (() => {
                const gp2 = ECS.getComponent(A.find(), 'position');
                p.x = out.spot.x - 1; p.y = out.spot.y;
                if (!Game.world.grid[p.y][p.x].walkable) { p.x = out.spot.x; p.y = out.spot.y - 1; }
                Game.Controller.handleMove(gp2.x - p.x, gp2.y - p.y);
                const s2 = Game.Screens.find('angler');
                return s2 ? {mode: s2.mode, say: s2.say} : null;
            })();
            Game.Weather.force = null;
            Game.Screens.reset('game');

            // A shore in a forest is in the same area as the screen the forest is on.
            Game.Turn.move(eid, -1, p.y);
            const screenArea = Game.Places.overworldKey(Game.world.overworldSection);
            const ow = Game.world.grid;
            const tx = Math.min(p.x + 1, ow[0].length - 1);
            ow[p.y][tx] = Game.Tile.tree();
            Game.state.forestPass = true;
            Game.Areas.enterForest(tx, p.y, 1, 0);
            out.inForest = Game.Areas.where() === 'forest';
            const fg = Game.world.grid;
            for (let y = Math.max(0, p.y - 1); y <= Math.min(fg.length - 1, p.y + 1); y++) {
                for (let x = p.x; x <= Math.min(fg[0].length - 1, p.x + 3); x++) fg[y][x] = x >= p.x + 1 ? Game.Tile.water() : Game.Tile.grass();
            }
            Game.Places.save();
            Game.Items.useInventoryItem(pole());
            out.forestShore = Game.Areas.where() === 'shore' && Game.Areas.depth() === 2;
            out.forestArea = Game.Areas.fishingArea() === screenArea && A.state().today.area === screenArea;
            Game.Screens.reset('game');
            return out;
        })();
    `);
    const r = result;
    assert(r.noNilsOverworld && r.atShore, 'the pole should take the player down to a shore, with no Nils up top: ' + JSON.stringify(r));
    assert(r.gus && r.dry && r.byWater && r.distance >= 1.5 && r.distance <= 6,
        'Old Nils should stand on dry land at the water\'s edge a few steps from the player: ' + JSON.stringify(r));
    assert(r.talking && r.stayed && r.nilsStayed, 'walking into Nils should open the talk without moving either of you: ' + JSON.stringify(r));
    assert(r.waits && r.waitsOnlyThere, 'until you have met him, Nils should wait at the first shore, and not be at others: ' + JSON.stringify(r));
    assert(r.offer && r.declined, 'Nils continues the conversation after the sleeping bag offer');
    assert(r.intro && r.met && r.afterIntro, 'the first talk should be his introduction, ending at his menu with a hope to see you around: ' + JSON.stringify(r));
    assert(r.tipCount === 4 && r.namesRig && r.water && r.allText, 'a talk should give the best rig and spot, the water, one more, and back to fishing: ' + JSON.stringify(r));
    assert(r.inOrder && r.backToFishing, 'asking should go through the four, then keep sending you back to fishing: ' + JSON.stringify(r));
    assert(r.sameAgain, 'talking again with nothing changed should give the same four things: ' + JSON.stringify(r));
    assert(r.thirdsNew && r.weatherChanged, 'when the time of day or the weather changes he should have something new: ' + JSON.stringify(r));
    assert(r.broke, 'with no gold he should not sell');
    assert(r.bought && r.lure, 'buying should add bait and lures to the tackle box and take the gold: ' + JSON.stringify(r));
    assert(r.noSpareBox, 'with a tackle box already, he should not offer his spare');
    assert(r.thermos && r.coffee === 35 && r.thermosGone, 'his coffee should go in the pack and take 25 off tiredness when drunk: ' + JSON.stringify(r));
    assert(r.sellable === 2 && r.sellMode === 'sell' && r.soldAll, 'selling him all the fillets should pay what they\'re worth: ' + JSON.stringify(r));
    assert(r.notFish, 'he should only buy fish');
    assert(r.closed && r.farewell, 'leaving, he should hope to see you around: ' + JSON.stringify(r));
    assert(r.home && r.sameDay, 'the day you meet him, he should stay in that area and not follow you: ' + JSON.stringify(r));
    assert(r.away, 'a day he is away, going back and forth to the water should not bring him: ' + JSON.stringify(r));
    assert(r.firstArea && r.notHere && r.backThere && r.sameSpot, 'a day he is out, he should be in the first area fished, all day, and only there: ' + JSON.stringify(r));
    assert(r.share > 0.27 && r.share < 0.40, 'once met, he should be out fishing about one day in three (got ' + r.share + ')');
    assert(r.inForest && r.forestShore && r.forestArea, 'a shore in a forest should be in the same area as its overworld screen: ' + JSON.stringify({inForest: r.inForest, forestShore: r.forestShore, forestArea: r.forestArea}));
    assert(r.later && r.later.mode === 'menu' && /look who it is/.test(r.later.say), 'after the first meeting, a talk should start with a greeting, not the intro: ' + JSON.stringify(r.later));
}

module.exports = {testAngler};
