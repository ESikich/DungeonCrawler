// Fishing: the pole, shores and what's in the water, casting and catching, the rules, and tackle.
const {run, assert} = require('./harness');

function testFishingPoleDelivery() {
    const cottage = run(`(() => {
        Game.Controller.initGame();
        const eid = Game.world.playerEid;
        const pos = Game.ECS.getComponent(eid,'position');
        const grid = Game.world.grid;
        const home = Game.Places.get(Game.Cottage.key);
        const dry = grid.map(row => row.map(() => Game.Tile.grass()));
        const rejectsDry = !Game.Cottage.findSite(dry,Game.Dungeons.entranceHere(),[],home.section);
        const generated = Game.OverworldGen.generateOverworldSection(home.section).grid;
        Game.OverworldGen.matchOverworldSeams(generated,home.section);
        const sameWater = grid.every((row,y) => row.every((tile,x) =>
            Game.Tile.isWater(tile) === Game.Tile.isWater(generated[y][x])));
        const originalBank = generated[home.bank.y][home.bank.x];
        const naturalBank = originalBank.kind === 'sand' || Game.Tile.isGrass(originalBank);
        const door = cottageDoor();
        function sleepInBed(hour) {
            Game.Cottage.enter(door.x,door.y);
            const [,bx,by] = home.layout.furniture.find(([kind]) => kind === 'bed');
            for (const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,2]]) {
                pos.x = Math.floor(bx)+dx;
                pos.y = Math.round(by)+dy;
                if (home.grid[pos.y]?.[pos.x]?.walkable && Game.Cottage.besideBed(eid)) break;
            }
            Game.state.timeMinutes = hour * 60;
            if (!Game.Camp.useBed(eid)) throw new Error('Could not use cottage bed');
            const sleep = Game.state.sleep;
            const woke = Game.Clock.updateSleep(sleep.startMs + sleep.durationMs);
            Game.Camp.wakeUp(woke,eid,sleep);
            Game.Cottage.leave();
        }
        sleepInBed(12);
        const nap = !Game.ECS.getEntitiesWith(['item']).some(e => Game.ECS.getComponent(e,'item').effect === 'fish');
        sleepInBed(23);
        sleepInBed(23);
        Object.assign(pos,home.bank);
        const items = Game.ECS.getEntitiesAt(pos.x,pos.y).map(e => Game.ECS.getComponent(e,'item')?.name);
        Game.Items.pickupAt(pos.x,pos.y);
        return {rejectsDry,sameWater,naturalBank,nap,needsPole:!Game.Fishing.canFish(eid),
            pole: !items.includes('Fishing Pole'), tackle: !items.includes('Tackle Box')};
    })()`);
    assert(Object.values(cottage).every(Boolean), 'sleeping leaves the natural shore free of dragon rewards');
}

function testFishingStorageRewards() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const eid = Game.world.playerEid, inv = Game.ECS.getComponent(eid, 'inventory');
        const p = Game.ECS.getComponent(eid, 'position');
        const pickup = id => {
            Game.Items.create(id, p.x, p.y);
            Game.Items.pickupAt(p.x, p.y);
        };
        Object.assign(p, {x: 12, y: 8});
        for (let y = p.y - 1; y <= p.y + 1; y++) {
            for (let x = p.x - 1; x <= p.x + 1; x++) Game.world.grid[y][x] = Game.Tile.grass();
        }
        Game.world.grid[p.y][p.x + 1] = Game.Tile.water();
        const T = Game.Tackle;
        const gatherLoose = ['worm', 'minnow'].every(id => {
            const session = T.startGather(id);
            if (!session) return false;
            const result = T.updateGather(session, 60, () => 0.99);
            const stack = inv.items.findIndex(it => it.bait === id);
            if (stack < 0 || T.count('bait', id) !== result.got) return false;
            Game.Items.useInventoryItem(stack);
            const tied = T.current()?.bait === id;
            inv.items.splice(stack, 1);
            return tied;
        });
        Game.world.grid[p.y][p.x + 1] = Game.Tile.sand();
        Game.state.day = 140;  // winter, away from the water, before earning any gear
        const earlyBait = ['worm', 'minnow'].every(id => {
            Game.Screens.input('t', {key: 't', preventDefault() {}});
            if (!Game.Screens.is('tackle')) return false;
            T.state().row = T.rows().findIndex(row => row.id === id);
            Game.Screens.input('Enter', {key: 'Enter', preventDefault() {}});
            const g = Game.Screens.top().gather;
            if (!g || g.id !== id) return false;
            let draws = 0;
            const result = T.updateGather(g, 60, () => draws++ === 0 ? 0 : 0.99);   // empty net roll, no bonus lure
            Game.Screens.reset('game');
            const index = inv.items.findIndex(it => it.bait === id);
            if (result.got !== 1 || index < 0) return false;
            inv.items.splice(index, 1);
            return true;
        });
        inv.capacity = 4;
        Game.state.playerGold = 50;
        pickup('fishingPole');
        pickup('lureSpinner');
        Game.Angler.buy('worm');
        const land = () => Game.Fishing.decide({species: 'bluegill', size: {lb: 0.4, inches: 7}}, true).kept;
        const slots = () => Game.Items.packItems(inv).length;
        const packed = land() && slots() === 3 && Game.Fishing.stringerFish().length === 1;
        inv.capacity = 3;
        const full = !Game.Angler.buy('spoon').ok && Game.state.playerGold === 46;
        T.state().row = T.rows().findIndex(r => r.id === 'bottom-worm');
        const looseBottom = T.choose()?.rig === 'bottom-worm' && T.current()?.id === 'bottom-worm';
        const worms = inv.items.findIndex(it => it.bait === 'worm');
        Game.Items.useInventoryItem(worms);
        Game.Tackle.spendBait(Game.Tackle.current());
        const price = Game.Angler.stock().find(row => row.id === 'stringer').price;
        const gold = Game.state.playerGold;
        const bought = Game.Angler.buy('stringer', false).ok && Game.Fishing.hasStringer()
            && !Game.Angler.buy('stringer', false).ok && Game.state.playerGold === gold - price;
        const strung = slots() === 3 && land() && slots() === 3 && Game.Fishing.stringerFish().length === 2;
        pickup('tackleBox');
        const stowed = slots() === 0 && Game.Tackle.count('bait', 'worm') === 11
            && Game.Tackle.count('lure', 'spinner') === 2;
        Game.Fishing.updateCleaning(Game.Fishing.startCleaning(), 100);
        const stone = {kind:'stone',name:'Lake stone'};
        inv.items.push(stone);
        T.storageRows().find(r => r.name === 'Stow Lake stone').move();
        const stored = !inv.items.includes(stone) && slots() === 1;
        T.storageRows().find(r => r.name === 'Unpack Lake stone').move();
        const returned = inv.items.some(it => it.name === stone.name);
        inv.items = inv.items.filter(it => it.name !== stone.name);
        return {bought, stored, returned, looseBottom, earlyBait, gatherLoose, packed, full, strung, stowed, fillets: slots() === 1 && Game.Items.packItems(inv)[0].id === 'fillets'};
    })()`);
    assert(Object.values(result).every(Boolean), 'dragon fishing storage: ' + JSON.stringify(result));
}

function testShoreChunks() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            Game.ECS.getEntitiesWith(['item', 'position']).forEach(e => Game.ECS.destroyEntity(e));
            Game.Items.createFromData(Game.Items.dataFor('fishingPole'), p.x, p.y);
            Game.Items.pickupAt(p.x, p.y);
            Game.Screens.reset('game');
            const index = inv.items.findIndex(item => item.effect === 'fish');
            const home = {x: 12, y: 8};

            function clearAround(make) {
                const grid = Game.world.grid;
                for (let y = home.y - 2; y <= home.y + 2; y++) {
                    for (let x = home.x - 2; x <= home.x + 2; x++) {
                        if (Game.Util.inBounds(x, y)) grid[y][x] = Game.Tile.grass();
                    }
                }
                if (make) make(grid);
                p.x = home.x; p.y = home.y;
            }
            const last = () => (Game.world.messages[Game.world.messages.length - 1] || {}).text || '';

            // Away from water: nothing.
            clearAround();
            const dryUse = Game.Items.useInventoryItem(index);
            const dryMsg = last();
            const dryDepth = Game.Areas.depth();

            // In each direction, the shore chunk faces the water.
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            const faces = dirs.map(([dx, dy]) => {
                // A real pond (a lone water tile is tidied away when the screen reloads).
                clearAround(grid => {
                    for (let k = -1; k <= 1; k++) {
                        for (let d = 1; d <= 2; d++) {
                            grid[home.y + dy * d + (dx !== 0 ? k : 0)][home.x + dx * d + (dy !== 0 ? k : 0)] = Game.Tile.water();
                        }
                    }
                });
                Game.Places.save();
                const used = Game.Items.useInventoryItem(index);
                const g = Game.world.grid;
                const here = g[p.y][p.x];
                const ahead = g[p.y + dy] && g[p.y + dy][p.x + dx];
                const behind = g[p.y - dy] && g[p.y - dy][p.x - dx];
                const isWater = Game.Tile.isWater;
                // The far edge (beyond the water) is water all along.
                const W = g[0].length, H = g.length;
                let farWater = true;
                for (let i = 0; i < (dx !== 0 ? H : W); i++) {
                    const fx = dx > 0 ? W - 1 : dx < 0 ? 0 : i;
                    const fy = dy > 0 ? H - 1 : dy < 0 ? 0 : i;
                    if (!isWater(g[fy][fx])) farWater = false;
                }
                const r = {used, atShore: Game.Areas.where() === 'shore', standOn: here.walkable,
                    waterAhead: isWater(ahead), landBehind: !!behind && !isWater(behind) && behind.walkable, farWater,
                    arriveX: p.x, arriveY: p.y};
                // Walk off the land edge: back on the spot fished from.
                Game.Turn.move(eid, dx > 0 ? -1 : dx < 0 ? W : p.x, dy > 0 ? -1 : dy < 0 ? H : p.y);
                r.backHome = Game.Areas.depth() === 0 && p.x === home.x && p.y === home.y;
                // Coming back finds the same shore, arriving at the same spot.
                const arrived = {x: r.arriveX, y: r.arriveY};
                Game.Items.useInventoryItem(index);
                r.sameArrival = (Game.Areas.where() === 'shore') && p.x === arrived.x && p.y === arrived.y;
                Game.Turn.move(eid, dx > 0 ? -1 : dx < 0 ? W : p.x, dy > 0 ? -1 : dy < 0 ? H : p.y);
                return r;
            });

            // At the shore, the pole casts (no turn); a return visit finds the same shore.
            home.x -= 1;   // a fresh spot (shores are kept per spot and direction)
            clearAround(grid => { grid[home.y][home.x + 1] = Game.Tile.ocean(); });
            Game.Places.save();
            Game.Items.useInventoryItem(index);
            const first = JSON.stringify(Game.world.grid.map(row => row.map(t => t.kind)));
            const oceanShore = Game.world.grid.some(row => row.some(t => t.kind === 'ocean'));
            const castUse = Game.Items.useInventoryItem(index);
            const castMode = {mode: Game.Screens.name(), target: Game.Screens.find('cast') && Game.Screens.find('cast').target};
            Game.Screens.find('cast').cancel();
            const stillShore = (Game.Areas.where() === 'shore');
            // Walking off a side edge also leads back home.
            Game.Turn.move(eid, p.x, -1);
            const sideHome = Game.Areas.depth() === 0 && p.x === home.x && p.y === home.y;
            Game.Items.useInventoryItem(index);
            const same = JSON.stringify(Game.world.grid.map(row => row.map(t => t.kind))) === first;

            return {dryUse, dryMsg, dryDepth, faces, oceanShore, castUse, castMode, stillShore, sideHome, same};
        })();
    `);
    assert(!result.dryUse && /WATER/.test(result.dryMsg) && result.dryDepth === 0,
        'away from water the fishing pole should say to find water');
    result.faces.forEach((f, i) => {
        assert(f.used && f.atShore, 'using the pole beside water should go to the shore (direction ' + i + ')');
        assert(f.standOn && f.waterAhead && f.landBehind && f.farWater,
            'the shore should put land behind the player and water ahead, toward the water they faced (got ' + JSON.stringify(f) + ')');
        assert(f.backHome, 'walking off the land edge should return to the spot fished from (direction ' + i + ')');
        assert(f.sameArrival, 'a second visit should arrive at the same place on the beach (direction ' + i + ', got ' + JSON.stringify(f) + ')');
    });
    assert(result.oceanShore, 'a shore on the ocean should have ocean water');
    assert(result.castUse && result.castMode.mode === 'cast' && result.castMode.target && result.stillShore,
        'at the shore the pole should open the cast cursor and stay there');
    assert(result.sideHome, 'walking off a side edge of the shore should return home too');
    assert(result.same, 'returning to the same spot should find the same shore');
}

function testWaterFeatures() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const home = {x: p.x, y: p.y};
            const isWater = Game.Tile.isWater;
            // Visit many shores (different spots), lake and ocean, and tally what grows where.
            function survey(make, spots, row) {
                // Keep the survey on this screen even when the cottage spawns at an edge.
                const startX = Math.max(0, Math.min(home.x - 6, Game.world.grid[0].length - spots));
                const tally = {reeds: 0, lilyPad: 0, weeds: 0, rock: 0, onLand: 0, reedsOffEdge: 0,
                    lilyAtEdge: 0, walkableRock: 0, unwalkableReeds: 0, water: 0, covered: 0,
                    stacked: 0, rockWeeds: 0, weedsLily: 0, outOfOrder: 0, reedsOnRock: 0,
                    beachRocks: 0, deepRocks: 0, onLandNotRock: 0, landReeds: 0, landReedsAway: 0,
                    weedsOffBand: 0, weedSuit: 0, weedCount: 0, bandSuit: 0, bandCount: 0, shoals: 0, noDepth: 0, lilyFar: 0, weedTiles: 0, weedsWithFriends: 0};
                const order = Game.WaterFeatures.LAYERS;
                let first = null, again = null;
                for (let i = 0; i < spots; i++) {
                    p.x = startX + i; p.y = row;
                    Game.world.grid[p.y][p.x] = Game.Tile.grass();   // somewhere the player could stand
                    Game.Places.save();
                    const w = make();
                    Game.Areas.enterShore(1, 0, w);
                    const g = Game.world.grid;
                    const dist = Game.WaterFeatures.distancesFromLand(g);
                    g.forEach((row, y) => row.forEach((t, x) => {
                        if (isWater(t)) {
                            tally.water++;
                            if (typeof t.depth !== 'number') tally.noDepth++;
                            if (t.walkable && dist[y][x] > 1) tally.shoals++;
                            // How well the depth suits weeds: over the band, and where weeds grow (off rocks).
                            const suit = Game.WaterFeatures.weedSuitability(t.depth, t.kind === 'ocean');
                            if (suit > 0) { tally.bandSuit += suit; tally.bandCount++; }
                            const f = t.features || [];
                            if (f.includes('weeds') && !f.includes('rock')) { tally.weedSuit += suit; tally.weedCount++; }
                        }
                        if (!t.features) return;
                        const f = t.features, has = k => f.includes(k);
                        tally.covered++;
                        f.forEach(k => tally[k]++);
                        if (f.length > 1) tally.stacked++;
                        if (has('rock') && has('weeds')) tally.rockWeeds++;
                        if (has('weeds') && has('lilyPad')) tally.weedsLily++;
                        if (f.some((k, i) => i > 0 && order.indexOf(f[i - 1]) >= order.indexOf(k))) tally.outOfOrder++;
                        if (has('reeds') && has('rock')) tally.reedsOnRock++;
                        const besideLake = [-1, 0, 1].some(dy => [-1, 0, 1].some(dx =>
                            g[y + dy] && g[y + dy][x + dx] && g[y + dy][x + dx].kind === 'water'));
                        if (!isWater(t) && t.kind === 'sand' && f.join() === 'rock') tally.beachRocks++;
                        else if (!isWater(t) && f.join() === 'reeds') {
                            tally.landReeds++;
                            if (!besideLake) tally.landReedsAway++;
                        } else if (!isWater(t)) tally.onLandNotRock++;
                        if (has('rock') && dist[y][x] >= 4) tally.deepRocks++;
                        if (has('weeds') && !has('rock') && Game.WaterFeatures.weedSuitability(t.depth, t.kind === 'ocean') <= 0) tally.weedsOffBand++;
                        if (has('weeds')) {
                            tally.weedTiles++;
                            const friends = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) =>
                                g[y + dy] && g[y + dy][x + dx] && (g[y + dy][x + dx].features || []).includes('weeds')).length;
                            if (friends >= 2) tally.weedsWithFriends++;
                        }
                        if (has('reeds') && isWater(t) && dist[y][x] !== 1) tally.reedsOffEdge++;
                        if (has('reeds') && !t.walkable) tally.unwalkableReeds++;
                        if (has('lilyPad') && dist[y][x] > 3) tally.lilyFar++;
                        if (has('rock') && t.walkable) tally.walkableRock++;
                    }));
                    if (i === 0) first = JSON.stringify(g.map(row => row.map(t => (t.features || []).join('+'))));
                    Game.Turn.move(eid, -1, p.y);
                    if (i === 0) {
                        p.x = startX; p.y = row;
                        Game.Areas.enterShore(1, 0, make());
                        again = JSON.stringify(Game.world.grid.map(row => row.map(t => (t.features || []).join('+'))));
                        Game.Turn.move(eid, -1, p.y);
                    }
                }
                tally.sameAgain = first === again;
                return tally;
            }
            const lake = survey(() => Game.Tile.water(), 10, home.y);
            const ocean = survey(() => Game.Tile.ocean(), 10, home.y > 0 ? home.y - 1 : 1);   // other spots: shores are kept per spot
            p.x = home.x; p.y = home.y;
            return {lake, ocean};
        })();
    `);
    const {lake, ocean} = result;
    assert(lake.reeds > 0 && lake.lilyPad > 0 && lake.weeds > 0 && lake.rock > 0,
        'lake shores should grow reeds, lily pads, weeds and rocks (got ' + JSON.stringify(lake) + ')');
    assert(ocean.reeds === 0 && ocean.lilyPad === 0 && ocean.weeds > 0 && ocean.rock > 0,
        'ocean shores should have kelp and rocks but no reeds or lily pads (got ' + JSON.stringify(ocean) + ')');
    assert(lake.onLandNotRock === 0 && ocean.onLandNotRock === 0, 'on land, only beach rocks and reeds should appear');
    assert(lake.landReeds > 0 && lake.landReedsAway === 0, 'reed stands should spill onto the ground right beside a lake, no further');
    assert(ocean.landReeds === 0, 'reeds should not grow by the ocean');
    assert(lake.beachRocks + ocean.beachRocks > 0, 'rocks should turn up on the beach too');
    assert(lake.deepRocks + ocean.deepRocks > 0, 'rocks should turn up in deep water too');
    const clumpy = (lake.weedsWithFriends + ocean.weedsWithFriends) / (lake.weedTiles + ocean.weedTiles);
    assert(clumpy > 0.6, 'weeds should grow in clumps, most next to other weeds (got ' + clumpy.toFixed(2) + ')');
    assert(lake.reedsOffEdge === 0, 'reeds should grow only right along the edge');
    assert(lake.lilyFar === 0, 'lily pads should stay close to shore');
    assert(lake.noDepth === 0 && ocean.noDepth === 0, 'every water tile of a shore should have a depth');
    assert(lake.shoals + ocean.shoals > 0, 'the bottom should have shoals shallow enough to wade, away from the edge');
    assert(lake.weedsOffBand === 0 && ocean.weedsOffBand === 0, 'weeds should keep to their band of depth');
    for (const t of [lake, ocean]) {
        const atWeeds = t.weedSuit / t.weedCount, overBand = t.bandSuit / t.bandCount;
        assert(atWeeds > overBand + 0.1,
            'weeds should gather toward their best depth (suitability ' + atWeeds.toFixed(2) + ' where they grow vs ' + overBand.toFixed(2) + ' over the band)');
    }
    assert(lake.walkableRock === 0 && ocean.walkableRock === 0, 'rocks in the water should block the way');
    assert(lake.unwalkableReeds === 0, 'reeds in the shallows should not block wading');
    assert(lake.stacked > 0 && lake.rockWeeds + ocean.rockWeeds > 0 && lake.weedsLily > 0,
        'rocks, weeds and lily pads should stack on the same tiles (got ' + JSON.stringify(lake) + ')');
    assert(lake.outOfOrder === 0 && ocean.outOfOrder === 0, 'layers should go rocks, then weeds, then lily pads (bottom up)');
    assert(lake.reedsOnRock === 0, 'reeds should not grow on a rock');
    const share = lake.covered / lake.water;
    assert(share > 0.08 && share < 0.5, 'features should cover some of the water, not all (got ' + share.toFixed(2) + ')');
    assert(lake.sameAgain && ocean.sameAgain, 'a shore should look the same on a return visit');
}

function testFishing() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const F = Game.Fishing;
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const out = {};

            // --- The odds, in set conditions ---
            const hab = (layers, depth, ocean) => ({layers, around: [layers, ['open']], depth, ocean: !!ocean});
            const at = (day, minutes, weather) => Object.assign(F.environment(day * 1440 + minutes),
                {cover: 0.2, wind: 6, rain: 0, pressureTrend: 0, frontPhase: 0.45}, weather || {});
            const share = (env, h, id) => {
                const list = F.rates(env, h);
                const total = list.reduce((s, x) => s + x.rate, 0);
                const r = list.find(x => x.id === id);
                return {share: r ? r.rate / total : 0, total, top: list[0] && list[0].id};
            };
            const JUL = 313, JAN = 131, SEP = 9;
            const rocks = hab(['rock'], 4.5), weeds = hab(['weeds'], 2.6), lily = hab(['lilyPad'], 1.4);
            out.walleyeDusk = share(at(JUL, 21 * 60 + 5), rocks, 'walleye').share;
            out.walleyeNoon = share(at(JUL, 13 * 60 + 20), rocks, 'walleye').share;
            out.bullheadNight = share(at(JUL, 0), lily, 'bullhead').share;
            out.bullheadNoon = share(at(JUL, 13 * 60 + 20), lily, 'bullhead').share;
            out.frontComing = share(at(JUL, 13 * 60 + 20, {cover: 0.9, wind: 13, pressureTrend: -2, frontPhase: 0.75}), weeds, 'perch').total;
            out.bluebird = share(at(JUL, 13 * 60 + 20, {cover: 0, wind: 9, pressureTrend: 2, frontPhase: 0.08}), weeds, 'perch').total;
            out.walleyeClear = share(at(JUL, 13 * 60 + 20, {cover: 0}), rocks, 'walleye').share;
            out.walleyeCloudy = share(at(JUL, 13 * 60 + 20, {cover: 1}), rocks, 'walleye').share;
            const oceanList = F.rates(at(JUL, 12 * 60), hab(['weeds'], 2, true)).map(x => x.id);
            const lakeList = F.rates(at(SEP, 7 * 60), hab(['open'], 6)).map(x => x.id);
            out.oceanWarmFish = ['bluegill', 'largemouth', 'pumpkinseed', 'carp'].filter(id => oceanList.includes(id));
            out.lakeSalmon = ['coho', 'chinook'].filter(id => lakeList.includes(id));
            out.deepSummerTop = share(at(JUL, 12 * 60), hab(['open'], 8), 'cisco').top;
            out.shallowSummerCisco = share(at(JUL, 12 * 60), weeds, 'cisco').share;
            const ice = at(JAN, 12 * 60);
            out.iced = ice.iced;
            out.iceWeeds = share(ice, weeds, 'perch');
            out.iceNightBurbot = share(at(JAN, 23 * 60), hab(['rock'], 6), 'burbot').share;
            out.cohoRun = share(at(SEP, 7 * 60), hab(['open'], 5, true), 'coho').share;
            out.cohoSummer = share(at(JUL - 60, 7 * 60), hab(['open'], 5, true), 'coho').share;
            // Spots: edges, drop-offs and two layers together.
            const noon = at(JUL, 13 * 60 + 20);
            const rateFor = (h, id) => (F.rates(noon, h).find(x => x.id === id) || {rate: 0}).rate;
            const spot = (layers, depth, extra) => Object.assign(hab(layers, depth), {edge: 0, steep: 1}, extra || {});
            out.pikeEdge = rateFor(spot(['weeds'], 3, {edge: 1}), 'pike') / rateFor(spot(['weeds'], 3), 'pike');
            out.walleyeDrop = rateFor(spot(['rock'], 4.5, {steep: 3}), 'walleye') / rateFor(spot(['rock'], 4.5), 'walleye');
            out.weedyRocks = rateFor(spot(['rock', 'weeds'], 3.5), 'smallmouth') / rateFor(spot(['rock'], 3.5), 'smallmouth');
            out.spotText = F.describeSpot(spot(['rock', 'weeds'], 4, {edge: 1, edgeOf: 'weeds', steep: 3}));
            // Lake trout come in shallow when the big water is cold, and go deep in summer.
            out.troutShallowMay = share(at(252, 9 * 60), hab(['rock'], 3, true), 'laketrout').share;
            out.troutShallowAug = share(at(344, 9 * 60), hab(['rock'], 3, true), 'laketrout').share;
            out.julyLake = F.environment(JUL * 1440 + 720).water.lake;
            out.janLake = F.environment(JAN * 1440 + 720).water.lake;

            // --- Casting at a real shore ---
            Game.ECS.getEntitiesWith(['item', 'position']).forEach(e => Game.ECS.destroyEntity(e));
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.water();
            Game.Places.save();
            inv.items.length = 0;
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('fishingPole'))));
            Game.state.timeMinutes = 12 * 60;
            Game.Weather.force = 0;
            Game.Items.useInventoryItem(0);                 // down to the shore
            Game.Screens.reset('game');
            Game.Screens.input('f', {key: 'f', preventDefault() {}});   // the pole again (F): aim
            out.mode = Game.Screens.name();
            out.poleInPack = Game.Items.packItems(inv).length === 1;
            // Fishing gear can be picked up with the pack full.
            const filler = [];
            while (!Game.Items.packFull(inv)) { const rock = {id: 'filler', name: 'Rock'}; filler.push(rock); inv.items.push(rock); }
            Game.Items.create('tackleBox', p.x, p.y);
            Game.Items.pickupAt(p.x, p.y);
            out.boxWhenFull = Game.Tackle.owned();
            if (Game.Screens.is('notice')) Game.Screens.close();   // its "You found..." card
            for (const rock of filler) inv.items.splice(inv.items.indexOf(rock), 1);
            inv.items.splice(inv.items.findIndex(it => it.effect === 'tackle'), 1);
            inv.items.push(Game.Items.dataFor('stringer'));
            const aim = Game.Screens.find('cast') && Game.Screens.find('cast').target;
            out.aimInRange = !!aim && F.inRange(p.x, p.y, aim.x, aim.y);
            const realSpot = aim && F.habitatAt(Game.world.grid, aim.x, aim.y);
            out.realSpotShape = !!realSpot && realSpot.edge >= 0 && realSpot.edge <= 1 && Number.isFinite(realSpot.steep);
            out.aimOnWater = !!aim && !!F.habitatAt(Game.world.grid, aim.x, aim.y);
            // The aim can't go past the range (straight out along the player's row).
            aim.x = p.x; aim.y = p.y;
            for (let i = 0; i < 10; i++) Game.Screens.find('cast').moveAim(1, 0);
            out.aimCapped = F.inRange(p.x, p.y, aim.x, aim.y) && aim.x - p.x === F.RANGE;
            // A cast that bites at once: rng gives a short wait, the first species, a size (length, then condition), and a landing.
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            const water = F.startTarget();
            const before = Game.Clock.totalMinutes();
            const caught = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            out.caught = caught;
            out.waited = Game.Clock.totalMinutes() - before;
            // The fish waits for a choice (on the catch screen): first the field guide page (a new kind), then keep or release.
            out.pendingBag = inv.items.filter(it => it.kind === 'fish').length;
            Game.Screens.open('catch', {catch: caught.catch});
            out.catchState = {mode: Game.Screens.name(), page: caught.catch && caught.catch.page};
            const guideCard = F.catchCard(caught.catch);
            out.guide = {title: guideCard.title, headings: (guideCard.sections || []).map(x => x.heading), text: (guideCard.sections || []).map(x => x.lines.join(' ')).join(' ')};
            Game.Screens.input('Enter', {preventDefault() {}});   // past the guide page
            out.guideTurned = caught.catch.page;
            Game.Screens.find('catch').decide(true);
            out.afterKeep = Game.Screens.name();
            out.fishInBag = inv.items.filter(it => it.kind === 'fish').length;
            out.onStringer = F.stringerFish().length;
            out.log = JSON.parse(JSON.stringify(Game.state.fishLog));
            out.moment = Game.Clock.momentText(1 * 1440 + 7 * 60 + 19);
            // The same fish again goes straight to the choice; let it go.
            const repeat = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            out.repeatPage = repeat.catch && repeat.catch.page;
            out.repeatCard = repeat.catch ? F.catchCard(repeat.catch) : null;
            F.decide(repeat.catch, false);
            out.decideTwice = F.decide(repeat.catch, true);
            out.releasedBagSame = inv.items.filter(it => it.kind === 'fish').length === 0 && F.stringerFish().length === 1;
            // A cast with no bite takes the full wait.
            const before2 = Game.Clock.totalMinutes();
            const miss = F.cast(water.x, water.y, seq([1e-12]));
            out.miss = {bite: miss.bite, waited: Game.Clock.totalMinutes() - before2};
            // Fishing a spot hard slows it down: it bites slower than the same
            // spot unfished, at the same moment. (Not slower than before the
            // casts: the clock runs while fishing, and the hour or the weather
            // turning can speed the bite up more than the pressure slows it.)
            for (let i = 0; i < 10; i++) F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.99]));
            const pressEnv = F.environment();
            const unfished = F.rates(pressEnv, F.habitatAt(Game.world.grid, water.x, water.y), 0).reduce((sum, s) => sum + s.rate, 0);
            out.pressured = F.odds(water.x, water.y, pressEnv).perHour < unfished * 0.7;
            // ...but only around that spot: a few tiles off, the fish are fresh.
            out.pressureNear = F.pressureHere(Game.Weather.now(), water.x, water.y + 1) > 0;
            out.pressureFar = F.pressureHere(Game.Weather.now(), water.x, water.y + 3);
            // Land isn't a cast.
            const land = F.cast(p.x - 1, p.y, seq([0.5]));
            out.landRefused = !land.ok && land.reason === 'land';
            // A thunderstorm stops fishing.
            Game.Weather.force = 1;
            const storm = F.cast(water.x, water.y, seq([0.999]));
            Game.Weather.force = 0;
            out.thunderRefused = !storm.ok && storm.reason === 'thunder';
            // In play, a cast runs in real time: the wait, then the hook set by hand.
            const rt = {};
            // The 'fishing' screen holds the cast and runs it each frame; Space strikes, Esc reels in.
            let run = null;
            const begin = rng => { run = F.startCast(water.x, water.y, rng); Game.Screens.open('fishing', {run, target: water}); };
            const tick = seconds => { Game.Screens.update(seconds, Date.now()); return run.phase; };
            const press = key => Game.Screens.input(key, {key, preventDefault() {}});
            const runUntil = (phase, limit = 400) => { let r; for (let i = 0; i < limit; i++) { r = tick(0.05); if (r === phase || r === 'done') break; } return r; };
            const t0 = Game.Clock.totalMinutes();
            begin(seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5]));
            rt.mode = Game.Screens.name();
            const plannedWait = run.plan.wait;
            tick(0.25);
            rt.partWait = Game.Clock.totalMinutes() - t0;     // a quarter second: a minute
            rt.bite = runUntil('bite');
            rt.waited = Game.Clock.totalMinutes() - t0 === plannedWait;
            const hk = run.hook;
            rt.hook = {width: hk.width, speed: hk.speed};
            hk.pos = hk.start + hk.width / 2;
            press('Enter');
            rt.strike = run.phase === 'reel' ? 'hooked' : run.phase;
            rt.reel = runUntil('done');
            const landed = Game.Screens.find('catch');
            rt.afterReel = {mode: Game.Screens.name(), took: Game.Clock.totalMinutes() - t0 - plannedWait, land: run.plan.land,
                expect: F.landMinutes(Math.hypot(water.x - Game.ECS.getComponent(Game.world.playerEid, 'position').x, water.y - Game.ECS.getComponent(Game.world.playerEid, 'position').y)),
                caught: !!landed && landed.catch === run.result.catch};
            rt.landTimes = [0, 3, 8].map(d => F.landMinutes(d));
            landed.catch.page = 'choice';
            landed.shownAt = -Infinity;   // (up long enough to take a key)
            press('r');
            rt.backToCast = Game.Screens.name();
            // Striking outside the zone loses it.
            begin(seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5]));
            runUntil('bite');
            const hk2 = run.hook;
            hk2.pos = hk2.start > 0.05 ? 0 : 1;
            rt.miss = F.setHook(run);
            Game.Screens.find('fishing').closeIfDone();
            rt.afterMiss = {mode: Game.Screens.name(), fishing: Game.Screens.has('fishing'), catch: Game.Screens.has('catch')};
            // Waiting too long loses it too.
            begin(seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5]));
            runUntil('bite');
            rt.slow = runUntil('done');
            rt.slowMode = Game.Screens.name();
            // Reeling in before a bite.
            begin(seq([1e-12]));
            tick(0.5);
            press('Escape');
            rt.reeledIn = run.phase === 'done' && run.result.reeledIn && Game.Screens.name() === 'cast';
            // No bite: the whole wait runs, then back to aiming.
            const t1 = Game.Clock.totalMinutes();
            begin(seq([1e-12]));
            rt.none = runUntil('done', 1000);
            rt.noneWait = Game.Clock.totalMinutes() - t1;
            rt.noneMode = Game.Screens.name();
            // Big fish: a smaller target, a faster marker.
            const pk = F.BY_ID.pike;
            const small = F.hooksetFor(pk, {inches: 16, lb: 1}), big = F.hooksetFor(pk, {inches: 40, lb: 18});
            rt.bigHarder = big.width < small.width && big.speed > small.speed;
            out.realtime = rt;
            // Putting the pole away with a fish on the stringer: clean it or let it go first.
            Game.Screens.find('cast').cancel();
            out.stringerMode = Game.Screens.name();
            const stringerCard = F.stringerCard();
            const kept = F.stringerFish()[0];
            const cleanTime = F.cleanMinutes(F.BY_ID[kept.species], kept.size);
            // Marking it to let go and back.
            F.markStringer(0); const marked = F.stringerFish()[0].choice;
            F.markStringer(0);
            const beforeClean = Game.Clock.totalMinutes();
            Game.Screens.find('stringer').done();
            // Cleaning plays out over real time: a second in, it's partway.
            const cleaningMode = Game.Screens.name();
            const cleaning = Game.Screens.find('cleaning').cleaning;
            F.updateCleaning(cleaning, 1);
            const partway = {took: Game.Clock.totalMinutes() - beforeClean, fillets: inv.items.filter(it => it.kind === 'fish').length,
                done: F.cleaningNow(cleaning) && F.cleaningNow(cleaning).done};
            // Stopping keeps the fish (and its progress) on the stringer.
            Game.Screens.find('cleaning').stop();
            const stopped = {mode: Game.Screens.name(), left: F.stringerFish().length, minutes: F.stringerCard().rows[0].minutes};
            Game.Screens.find('stringer').done();
            // The cleaning screen runs it each frame, and puts the pole away when done.
            for (let i = 0; i < 200 && Game.Screens.is('cleaning'); i++) Game.Screens.update(0.25, Date.now());
            const finished = !Game.Screens.has('cleaning');
            out.cleaned = {cleaningMode, partway, stopped, finished, rows: stringerCard.rows.length, marked, cast: Game.Screens.has('cast'),
                took: Game.Clock.totalMinutes() - beforeClean, cleanTime, stringer: Game.state.stringer, mode: Game.Screens.name(),
                fillets: inv.items.filter(it => it.kind === 'fish' && it.raw).length};
            // Letting them all go takes no time and adds nothing.
            Game.Screens.open('cast', {target: F.startTarget()});
            F.decide(F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01])).catch, true);
            Game.Screens.find('cast').cancel();
            F.markStringer(0, 'release');
            const beforeRelease = Game.Clock.totalMinutes();
            Game.Screens.find('stringer').done();
            out.releasedAll = {took: Game.Clock.totalMinutes() - beforeRelease,
                fillets: inv.items.filter(it => it.kind === 'fish').length, mode: Game.Screens.name()};
            Game.Screens.open('cast', {target: F.startTarget()});
            // Eating a fish heals.
            const hp = Game.ECS.getComponent(eid, 'health');
            hp.hp = Math.max(1, hp.maxHp - 30);
            const hpBefore = hp.hp;
            const fishIndex = inv.items.findIndex(it => it.kind === 'fish');
            const fish = inv.items[fishIndex];
            const lbBefore = fish.lb, value = fish.value, serving = Math.min(F.SERVING_LB, fish.lb), healBefore = fish.heal;
            // Hungry enough to eat, and no upset stomach from the raw fish (see testHunger).
            Game.Hunger.setLevel(50, true);
            const savedRandom = Math.random;
            Math.random = () => 0.99;
            Game.Items.useInventoryItem(fishIndex);
            Math.random = savedRandom;
            out.ate = {healed: hp.hp - hpBefore, expected: Math.min(healBefore, hp.maxHp - hpBefore), value,
                gone: !inv.items.includes(fish), eaten: lbBefore - (inv.items.includes(fish) ? fish.lb : 0), serving};
            // Fillets stack by kind, a running total of weight: two walleye add up; a bluegill gets its own.
            const bag = {items: [], capacity: 5};
            const w1 = F.fishItem(F.BY_ID.walleye, {inches: 18, lb: 2}), w2 = F.fishItem(F.BY_ID.walleye, {inches: 15, lb: 0.5});
            F.addFillets(bag, w1);
            F.addFillets(bag, F.fishItem(F.BY_ID.bluegill, {inches: 8, lb: 0.5}));
            F.addFillets(bag, w2);
            const wall = bag.items.find(it => it.species === 'walleye');
            out.merged = {count: bag.items.length, lb: wall.lb, name: wall.name, hp: wall.hp, parts: w1.heal + w2.heal,
                kinds: bag.items.map(it => it.name)};
            const servings = []; let guard = 0;
            while (wall.lb > 0 && guard++ < 10) servings.push(F.eatFillets(wall));
            out.merged.servings = servings.length; out.merged.totalHeal = servings.reduce((a, m) => a + m.heal, 0);
            Game.Screens.find('cast').cancel();
            out.afterCancel = Game.Screens.name();
            // Sizes stay within each species' bounds.
            let sizesOk = true;
            const rng = seq([0.001, 0.999, 0.3, 0.7, 0.5]);
            for (const sp of F.SPECIES) for (let i = 0; i < 20; i++) {
                const z = F.rollSize(sp, rng);
                if (!(z.lb > 0 && z.inches > 0 && z.inches <= sp.size.max && Math.abs(z.lb - 0.92 * F.standardWeight(sp, z.inches)) <= 0.25 * F.standardWeight(sp, z.inches) + 0.01)) sizesOk = false;
            }
            out.sizesOk = sizesOk;
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.walleyeDusk > r.walleyeNoon * 2, 'walleye should bite far more at dusk than at noon (' + r.walleyeDusk.toFixed(2) + ' vs ' + r.walleyeNoon.toFixed(2) + ')');
    assert(r.bullheadNight > r.bullheadNoon * 2, 'bullhead should bite at night');
    assert(r.frontComing > r.bluebird * 1.5, 'fish should bite better ahead of a front than after one (' + r.frontComing.toFixed(2) + ' vs ' + r.bluebird.toFixed(2) + '/h)');
    assert(r.walleyeCloudy > r.walleyeClear, 'walleye should like overcast days');
    assert(r.oceanWarmFish.length === 0, 'warm-water lake fish should not bite in the ocean (got ' + r.oceanWarmFish + ')');
    assert(r.lakeSalmon.length === 0, 'salmon should not bite in lakes');
    assert(r.deepSummerTop === 'cisco' && r.shallowSummerCisco < 0.02, 'in summer cisco should keep to the cold deep water');
    assert(r.pikeEdge > 1.2, 'pike should bite better on a weed edge (x' + r.pikeEdge.toFixed(2) + ')');
    assert(r.walleyeDrop > 1.1, 'walleye should bite better on a drop-off (x' + r.walleyeDrop.toFixed(2) + ')');
    assert(r.weedyRocks > 1.03, 'weedy rocks should beat bare rocks for smallmouth (x' + r.weedyRocks.toFixed(2) + ')');
    assert(/weed edge/.test(r.spotText) && /drop-off/.test(r.spotText), 'the spot description should name edges and drop-offs (got ' + r.spotText + ')');
    assert(r.troutShallowMay > r.troutShallowAug * 2, 'lake trout should come shallow in cold spring water, not in August (' + r.troutShallowMay.toFixed(3) + ' vs ' + r.troutShallowAug.toFixed(3) + ')');
    assert(r.realSpotShape, 'a real shore spot should know its edge and bottom steepness');
    assert(r.julyLake > 70 && r.janLake < 37, 'lake water should follow the season (July ' + r.julyLake.toFixed(0) + 'F, Jan ' + r.janLake.toFixed(0) + 'F)');
    assert(r.iced && r.iceWeeds.total > 0.2 && r.iceWeeds.top === 'perch', 'ice fishing should work, perch first (got ' + JSON.stringify(r.iceWeeds) + ')');
    assert(r.iceNightBurbot > 0.3, 'burbot should bite on winter nights');
    assert(r.cohoRun > r.cohoSummer * 1.5, 'coho should run in the fall');
    assert(r.mode === 'cast' && r.aimInRange && r.aimOnWater, 'using the pole at the shore should aim at water in range');
    assert(r.boxWhenFull, 'the tackle box should go on the fishing page even with the pack full');
    assert(r.poleInPack, 'the fishing pole should take a pack slot before the tackle box');
    assert(r.aimCapped, 'the aim should stop at ' + 4 + ' tiles');
    assert(r.stringerMode === 'stringer', 'Esc with fish on the stringer should ask what to do with them (got ' + r.stringerMode + ')');
    assert(r.cleaned.cleaningMode === 'cleaning' && r.cleaned.partway.took === Math.min(2, r.cleaned.cleanTime)
        && (r.cleaned.cleanTime <= 2 || (r.cleaned.partway.fillets === 0 && r.cleaned.partway.done === 2)),
        'cleaning should run with real time, not all at once: ' + JSON.stringify(r.cleaned.partway));
    assert(r.cleaned.cleanTime <= 2 || (r.cleaned.stopped.mode === 'stringer' && r.cleaned.stopped.left === 1
        && r.cleaned.stopped.minutes === r.cleaned.cleanTime - 2), 'stopping should keep the fish and its progress: ' + JSON.stringify(r.cleaned.stopped));
    assert(r.cleaned.finished && r.cleaned.mode === 'game' && r.cleaned.cast === false && r.cleaned.stringer === null && r.cleaned.rows === 1
        && r.cleaned.marked === 'release' && r.cleaned.fillets === 1 && r.cleaned.took === r.cleaned.cleanTime && r.cleaned.took >= 2,
        'cleaning should take time and put raw fillets in the bag: ' + JSON.stringify(r.cleaned));
    assert(r.releasedAll.took === 0 && r.releasedAll.fillets === 1 && r.releasedAll.mode === 'game',
        'letting the stringer go should take no time and add nothing: ' + JSON.stringify(r.releasedAll));
    assert(r.caught.ok && r.caught.caught && r.pendingBag === 0 && r.fishInBag === 0 && r.onStringer === 1 && r.afterKeep === 'cast',
        'a landed fish should wait for a choice, go in the bag when kept, and leave you aiming again (got ' + JSON.stringify(r.caught) + ')');
    assert(r.catchState.mode === 'catch' && r.catchState.page === 'guide' && /^New fish/.test(r.guide.title)
        && ['Where and when', 'Eating', 'Minnesota rules'].every(h => r.guide.headings.includes(h)) && /Season|limit/i.test(r.guide.text),
        'the first of a kind should open a field guide page: where and how, eating, and the rules (got ' + JSON.stringify(r.guide) + ')');
    assert(r.waited >= 1 + 6 && r.waited <= 30 + 11, 'waiting for a bite, and landing the fish, should run the clock (got ' + r.waited + ' min)');
    assert(r.log[r.caught.species] && r.log[r.caught.species].caught === 1, 'a first catch should be logged');
    const entry = r.log[r.caught.species];
    assert(entry && Number.isFinite(entry.bestAt) && Number.isFinite(entry.firstAt) && Number.isFinite(entry.lastAt), 'the log should record when fish were caught');
    assert(r.moment === 'Sep 7, 2019 07:19', 'catch times should read as a date and time (got ' + r.moment + ')');
    assert(r.repeatPage === 'choice' && r.releasedBagSame, 'a repeat catch should go straight to keep-or-release, and releasing should leave the bag alone');
    assert(r.guideTurned === 'choice', 'Enter on the field guide page should turn to keep-or-release');
    assert(r.decideTwice === null, 'a fish already decided should not be decided again');
    assert(r.repeatCard && /^You caught a /.test(r.repeatCard.title) && r.repeatCard.lines.some(l => /Caught so far: 2/.test(l)),
        'every landed fish should show a card, not just the first of its kind (got ' + JSON.stringify(r.repeatCard) + ')');
    assert(!r.miss.bite && r.miss.waited === 15, 'a plain pole cast with no bite should stop after 15 minutes');
    assert(r.pressured, 'fishing one spot hard should slow the bite');
    assert(r.pressureNear && r.pressureFar === 0, 'pressure should stay around the spot fished, not the whole shore');
    assert(r.landRefused, 'casting onto land should be refused');
    assert(r.thunderRefused, 'fishing should stop in a thunderstorm');
    const rt = r.realtime;
    assert(rt.mode === 'fishing' && rt.partWait === 1 && rt.bite === 'bite' && rt.waited,
        'a cast should wait in real time for its bite: ' + JSON.stringify(rt));
    assert(rt.strike === 'hooked' && rt.reel === 'done' && rt.afterReel.mode === 'catch' && rt.afterReel.caught && rt.afterReel.took === rt.afterReel.land && rt.afterReel.land === rt.afterReel.expect
        && rt.landTimes.join() === '6,8,11',
        'striking in the zone should hook the fish and reel it in: ' + JSON.stringify(rt));
    assert(rt.backToCast === 'cast', 'after the catch, back to aiming');
    assert(rt.miss === 'missed' && rt.afterMiss.mode === 'cast' && !rt.afterMiss.fishing && !rt.afterMiss.catch,
        'striking outside the zone should lose the fish: ' + JSON.stringify(rt.afterMiss));
    assert(rt.slow === 'done' && rt.slowMode === 'cast', 'not striking in time should lose the fish');
    assert(rt.reeledIn, 'Esc while waiting should reel in');
    assert(rt.none === 'done' && rt.noneWait === 15 && rt.noneMode === 'cast', 'the plain pole should return to aiming after 15 minutes without a bite: ' + JSON.stringify(rt));
    assert(rt.bigHarder, 'a big fish should be harder to hook');
    assert(rt.hook.width >= 0.08 && rt.hook.width <= 0.4 && rt.hook.speed > 0, 'the hook set should have a sensible zone and speed');
    assert(r.ate.healed === r.ate.expected && r.ate.healed > 0 && r.ate.value > 0 && Math.abs(r.ate.eaten - r.ate.serving) < 1e-9
        && (r.ate.gone || r.ate.serving === 0.25), 'eating fillets should heal and use up a serving: ' + JSON.stringify(r.ate));
    assert(r.merged.count === 2 && Math.abs(r.merged.lb - 1) < 1e-9 && r.merged.hp === r.merged.parts && /^Walleye fillets \(1\.0 lb\)$/.test(r.merged.name)
        && r.merged.servings === 4 && r.merged.totalHeal === r.merged.hp,
        'fillets should stack by kind, a running total of weight, eaten a serving at a time: ' + JSON.stringify(r.merged));
    assert(r.afterCancel === 'game', 'Esc should put the pole away');
    assert(r.sizesOk, 'fish lengths should stay within their species bounds, and weights near the standard weight for the length');
}

function testShoreTime() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const out = {};
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.water();
            Game.Places.save();
            const overworldTurn = Game.Clock.minutesPerTurn();
            Game.Areas.enterShore(1, 0, Game.Tile.water());
            out.atShore = Game.Areas.where() === 'shore';
            // A step's time: by the ground it lands on.
            const pos = Game.ECS.getComponent(eid, 'position');
            const g = Game.world.grid;
            const on = (tile) => { g[pos.y][pos.x] = tile; return Game.Clock.minutesPerTurn(); };
            out.steps = {sand: on(Game.Tile.sand()), light: on(Game.Tile.lightGrass()), grass: on(Game.Tile.grass()),
                dark: on(Game.Tile.darkGrass()), wading: on(Game.Tile.shallowWater())};
            // Two steps on sand make a minute.
            g[pos.y][pos.x] = Game.Tile.sand();
            const t0 = Game.Clock.totalMinutes();
            Game.Clock.advance(); Game.Clock.advance();
            out.sandTwo = Game.Clock.totalMinutes() - t0;
            out.overworldTurn = overworldTurn;
            return out;
        })();
    `);
    assert(result.atShore, 'the fishing pole should zoom into a shore');
    const s = result.steps;
    assert(s.sand === 0.5 && s.light === 1 && s.grass === 2 && s.dark === 4 && s.wading === 2,
        'shore steps should take sand 30 s, light grass 1 min, then doubling, wading 2 min: ' + JSON.stringify(s));
    assert(result.sandTwo === 1, 'two steps on sand should take a minute (got ' + result.sandTwo + ')');
}

function testTackle() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const F = Game.Fishing, T = Game.Tackle;
            const out = {};
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            // Summer evening odds at a weedy edge and on a rocky drop-off.
            Game.state.day = 300; Game.state.timeMinutes = 19 * 60; Game.Weather.force = 0;
            const env = F.environment();
            const weedEdge = {layers: ['weeds'], around: [['weeds'], ['open'], ['open'], ['weeds'], ['open'], ['weeds'], ['open'], ['open']], depth: 2, ocean: false, edge: 1, edgeOf: 'weeds', steep: 0.5};
            const dropOff = {layers: ['rock'], around: [['rock'], ['open'], ['rock'], ['open'], ['open'], ['rock'], ['open'], ['open']], depth: 4, ocean: false, edge: 0.8, edgeOf: 'rocks', steep: 2.5};
            const rate = (h, rigId, id, e = env) => (F.rates(e, h, 0, rigId ? T.RIG[rigId] : null).find(s => s.id === id) || {rate: 0}).rate;
            out.pikeSpoon = rate(weedEdge, 'spoon', 'pike'); out.pikeWorm = rate(weedEdge, 'bobber-worm', 'pike');
            out.gillWorm = rate(weedEdge, 'bobber-worm', 'bluegill'); out.gillSpoon = rate(weedEdge, 'spoon', 'bluegill');
            out.walleyeJigDrop = rate(dropOff, 'jig-minnow', 'walleye'); out.walleyeJigFlat = rate(Object.assign({}, dropOff, {steep: 0.3}), 'jig-minnow', 'walleye');
            const openBottom = {layers: ['open'], around: [['open'], ['open'], ['open'], ['open'], ['open'], ['open'], ['open'], ['open']], depth: 5, ocean: false, edge: 0, edgeOf: 'weeds', steep: 0.5};
            out.bullheadBottom = rate(openBottom, 'bottom-worm', 'bullhead') / Math.max(1e-9, rate(openBottom, 'bobber-worm', 'bullhead'));
            out.bottomInWeeds = rate(weedEdge, 'bottom-worm', 'bullhead') < rate(openBottom, 'bottom-worm', 'bullhead') * 10;
            // Topwater: calm dusk beats bright calm midday. Dusk is the evening
            // minute with the most low light (19:00 in July is still broad
            // day), and the wind is held light and the sky clear for both,
            // so the world's random weather can't decide it.
            Game.Weather.overrides.wind = 4; Game.Weather.overrides.cover = 0;
            const today = Game.state.day * 1440;
            let duskEnv = F.environment(today + 17 * 60);
            for (let m = 17 * 60; m <= 23 * 60; m += 5) {
                const e = F.environment(today + m);
                if (e.low > duskEnv.low) duskEnv = e;
            }
            const noonEnv = F.environment(today + 12 * 60);
            out.duskLow = duskEnv.low;
            out.topDusk = rate(weedEdge, 'topwater', 'largemouth', duskEnv); out.topNoon = rate(weedEdge, 'topwater', 'largemouth', noonEnv);
            Game.Weather.releaseOverrides();
            // No casting lures through the ice.
            out.iceCast = T.factor(T.RIG.spinner, F.BY_ID.pike, env, weedEdge, 34, true);
            out.iceUsable = T.usable(T.RIG.spinner, true).ok;
            out.iceJig = T.factor(T.RIG['jig-minnow'], F.BY_ID.walleye, env, dropOff, 34, true) > 0;
            // In play: a tackle box makes the rig count; bait goes on a bite; none left, no cast.
            const g = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g[y][x] = Game.Tile.water();
            Game.Places.save();
            out.noBoxRig = T.current();
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('tackleBox'))));
            out.boxRig = T.current() && T.current().id;
            Game.Areas.enterShore(1, 0, Game.Tile.water());
            const water = F.startTarget();
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            T.state().bait.worm = 2;
            const bobberWait = F.startCast(water.x, water.y, seq([0, 0.99]), T.current());
            const startMinute = Game.Clock.totalMinutes();
            F.updateFishing(bobberWait, 10 / F.WAIT_MINUTES_PER_SECOND);
            const stillWaiting = bobberWait.phase === 'wait';
            F.updateFishing(bobberWait, 5 / F.WAIT_MINUTES_PER_SECOND);
            out.bobberTimeout = stillWaiting && bobberWait.result?.waited === 15 && !bobberWait.result.bite
                && Game.Clock.totalMinutes() - startMinute === 15;
            const before = T.state().bait.worm;
            // (wait, snag check, species, size x4, landed)
            const r1 = F.cast(water.x, water.y, seq([0.999, 0.99, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]), T.current());
            const biteMsg = Game.world.messages.map(m => m.text).filter(t => /a bite!/.test(t)).pop() || '';
            if (r1.catch) F.decide(r1.catch, false);
            out.baitSpent = {bite: r1.bite, before, after: T.state().bait.worm, msg: biteMsg};
            // Missing the hook set in real time: the message says the bait went with it.
            T.state().bait.worm = 5;
            const miss = F.startCast(water.x, water.y, seq([0.999, 0.99, 0.0, 0.5, 0.5, 0.5, 0.5]), T.current());
            for (let i = 0; i < 400 && miss.phase === 'wait'; i++) F.updateFishing(miss, 0.05);
            miss.hook.pos = miss.hook.start > 0.05 ? 0 : 1;
            F.setHook(miss);
            out.missMsg = (Game.world.messages[Game.world.messages.length - 1] || {}).text || '';
            T.state().bait.worm = 1;
            out.lastNote = T.spendBait(T.current());
            T.state().bait.worm = 0;
            const r2 = F.cast(water.x, water.y, seq([0.5]), T.current());
            out.outOfBait = {ok: r2.ok, reason: r2.reason};
            // A snag breaks off a lure.
            T.state().rig = 'spinner'; T.state().lures.spinner = 1;
            const snagRng = seq([0.02, 0.0, 0.0, 0.5, 0.9]);   // a long wait, it snags, a minute in, on some tile, and doesn't come free
            const r3 = F.cast(water.x, water.y, snagRng, T.current());
            out.snag = {snag: r3.snag, spinners: T.state().lures.spinner};
            // A casting lure fishes its retrieve: the tiles from where it lands back toward the angler.
            const me = Game.ECS.getComponent(eid, 'position');
            const far = (() => {   // the water tile a lure can reach farthest from the angler
                let best = null;
                const R = F.LURE_RANGE;
                for (let y = me.y - R; y <= me.y + R; y++) for (let x = me.x - R; x <= me.x + R; x++) {
                    if (!Game.Util.inBounds(x, y) || !F.inRange(me.x, me.y, x, y, R) || !F.habitatAt(Game.world.grid, x, y)) continue;
                    const d = Math.hypot(x - me.x, y - me.y);
                    if (!best || d > best.d) best = {x, y, d};
                }
                return best;
            })();
            const rt = F.retrieveFrom(Game.world.grid, me.x, me.y, far.x, far.y);
            const steps = rt.tiles.map((t, i) => i && Math.max(Math.abs(t.x - rt.tiles[i - 1].x), Math.abs(t.y - rt.tiles[i - 1].y)));
            out.retrieve = {n: rt.tiles.length, first: rt.tiles[0].x === far.x && rt.tiles[0].y === far.y, w0: rt.tiles[0].w,
                adjacent: steps.slice(1).every(s => s === 1), period: rt.period,
                water: rt.tiles.every(t => F.habitatAt(Game.world.grid, t.x, t.y)),
                notMe: rt.tiles.every(t => t.x !== me.x || t.y !== me.y)};
            // Where the lure is matches the minutes each tile is fished (what the odds use).
            let mismatches = 0;
            for (let m = 0; m < rt.period * 2; m += 0.05) {
                const l = F.lureAt(rt, m), tau = m % rt.period;
                const owner = rt.tiles.findIndex((t, i) => { const [a, b] = F.occupancy(rt, i); return tau >= a && tau < b; });
                if (l.tile !== owner) mismatches++;
            }
            out.lureMismatches = mismatches;
            // A spinner's bite happens on a tile of the retrieve, at a minute the lure is over it.
            Game.Weather.force = 0;
            T.state().lures.spinner = 3;
            const bites = [];
            // A bite every time (a quick wait, no snag), then seeded draws for the fish, the tile and its size.
            const biting = seed => { let n = 0, s = seed; return () => n++ === 0 ? 0.999 : n === 2 ? 0.99 : (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; };
            for (let k = 0; k < 40; k++) {
                const run = F.startCast(far.x, far.y, biting(k + 1), T.current());
                if (!run.ok || !run.plan.sp) continue;
                const l = F.lureAt(run.plan.retrieve, run.plan.wait);
                bites.push({onTile: l.tile === run.plan.at.i, inPath: !!run.plan.retrieve.tiles[run.plan.at.i]});
                if (bites.length >= 10) break;
            }
            out.lureBites = {n: bites.length, ok: bites.every(b => b.onTile && b.inPath)};
            // The retrieve draws through every part of it (settling, coming in, in the air), the bite and reeling in.
            const drawn = [];
            const ctx = new Proxy({canvas: {width: 960, height: 640}}, {
                get: (o, k) => k in o ? o[k] : (...a) => { if (k === 'moveTo' || k === 'arc') drawn.push(a.map(Number).every(Number.isFinite)); },
                set: (o, k, v) => { o[k] = v; return true; }
            });
            let rendered = 'none';
            const realDraw = Game.Draw;
            Game.Draw = Object.assign({}, realDraw, {gridOrigin: () => ({x: 0, y: 0})});   // (headless: no renderer to place the grid)
            try {
                const lureRun = (() => { for (let k = 0; k < 40; k++) { const r = F.startCast(far.x, far.y, biting(100 + k), T.current()); if (r.ok && r.plan.sp) return r; } return null; })();
                if (lureRun) {
                    Game.Screens.open('fishing', {run: lureRun, target: {x: far.x, y: far.y}});
                    const screen = Game.Screens.find('fishing');
                    for (let m = 0; m < lureRun.plan.retrieve.period; m += 0.25) { lureRun.waited = Math.floor(m); lureRun.carry = m % 1; screen.render(ctx); }
                    lureRun.phase = 'bite'; lureRun.hook = F.hooksetFor(lureRun.plan.sp, lureRun.plan.size); screen.render(ctx);
                    lureRun.phase = 'reel'; lureRun.reeled = 4; lureRun.carry = 0; screen.render(ctx);
                    lureRun.phase = 'done'; Game.Screens.find('fishing').closeIfDone();
                    if (Game.Screens.has('catch')) Game.Screens.close('catch');
                    rendered = drawn.length > 0 && drawn.every(Boolean) ? 'ok' : 'bad coordinates';
                }
            } catch (e) { rendered = String(e && e.stack || e); }
            Game.Draw = realDraw;
            out.rendered = rendered;
            // A bobber fishes only where it lands, and doesn't reach as far as a lure.
            // A bobber fishes the warm water a few feet down; a bottom rig the cold water under it (deep, in July).
            const july = F.environment(300 * 1440 + 12 * 60);
            const spotAt = depth => ({layers: ['open'], around: [], depth, ocean: false, edge: 0, steep: 0});
            const tempFor = (rig, depth) => F.rates(july, spotAt(depth), 0, T.RIG[rig]).find(x => x.id === 'bluegill').factors.temp;
            out.layers = {deepBobber: tempFor('bobber-worm', 8), deepBottom: tempFor('bottom-worm', 8),
                shallowBobber: tempFor('bobber-worm', 1.5), shallowBottom: tempFor('bottom-worm', 1.5), surface: july.water.lake,
                // a topwater plug on the surface over deep water vs in the shallows, for a largemouth (July dusk)
                topwater: (() => {
                    const dusk = F.environment(300 * 1440 + 21 * 60 + 15);
                    const tw = depth => F.rates(dusk, spotAt(depth), 0, T.RIG.topwater).find(x => x.id === 'largemouth').factors.tackle;
                    return {deep: tw(8), shallow: tw(1.5)};
                })()};
            out.reach = {far: +far.d.toFixed(2), lure: F.rangeFor(T.RIG.spinner), bottom: F.rangeFor(T.RIG['bottom-worm']), bobber: F.rangeFor(T.RIG['bobber-worm']), jig: F.rangeFor(T.RIG.jig), bare: F.rangeFor(null)};
            T.state().rig = 'bobber-worm'; T.state().bait.worm = 3;
            out.bobberFar = F.startCast(far.x, far.y, biting(7), T.current()).reason;
            let near = null;
            for (let y = me.y - F.RANGE; y <= me.y + F.RANGE && !near; y++) for (let x = me.x - F.RANGE; x <= me.x + F.RANGE && !near; x++) {
                if (Game.Util.inBounds(x, y) && F.inRange(me.x, me.y, x, y) && F.habitatAt(Game.world.grid, x, y)) near = {x, y};
            }
            out.bobberPlan = near ? (r => r.ok ? !r.plan.retrieve : r.reason)(F.startCast(near.x, near.y, biting(8), T.current())) : 'n/a';
            T.state().rig = 'spinner';
            // Gathering: worms in the grass near the shore (in September).
            const pos = Game.ECS.getComponent(eid, 'position');
            Game.world.grid[pos.y][pos.x] = Game.Tile.darkGrass();
            const opts = T.gatherOptions();
            out.gatherOk = Object.fromEntries(opts.map(o => [o.id, o.ok]));
            Game.world.grid[pos.y][pos.x] = Game.Tile.grass();
            out.plainGrassWorms = T.gatherOptions().find(o => o.id === 'worm').ok;
            Game.world.grid[pos.y][pos.x] = Game.Tile.sand();
            out.sandWorms = T.gatherOptions().find(o => o.id === 'worm').ok;
            Game.world.grid[pos.y][pos.x] = Game.Tile.darkGrass();
            const worms = T.state().bait.worm;
            const t0 = Game.Clock.totalMinutes();
            const gathering = T.startGather('worm');
            let res = null; for (let i = 0; i < 100 && !res; i++) res = T.updateGather(gathering, 0.5);
            out.gatherOnce = T.finishGather(gathering) === null;
            out.gathered = {res: !!res, took: Game.Clock.totalMinutes() - t0, minutes: T.GATHER.worm.minutes, more: T.state().bait.worm >= worms};
            out.liveBaitCounts = ['worm', 'minnow'].every(id => {
                const before = T.state().bait[id];
                const session = T.startGather(id);
                T.updateGather(session, 1, () => 0.999);
                const found = session.got;
                const during = T.state().bait[id];
                const stopped = T.finishGather(session, () => 0.999);
                return found > 0 && during === before + found && stopped.got === found && T.state().bait[id] === during;
            });
            // A lure picked up goes in the tackle box, not the bag.
            const n = inv.items.length, spoons = T.state().lures.spoon;
            Game.Items.create('lureSpoon', pos.x, pos.y);
            Game.Items.pickupAt ? Game.Items.pickupAt(pos.x, pos.y) : Game.Items.pickupItemsAt(pos.x, pos.y);
            out.lurePickup = {bag: inv.items.length === n, spoons: T.state().lures.spoon - spoons};
            out.guide = F.catchCard({species: 'walleye', size: {inches: 15, lb: 1}, item: F.fishItem(F.BY_ID.walleye, {inches: 15, lb: 1}), page: 'guide'})
                .sections[1].lines.join(' ');
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.pikeSpoon > 2 * r.pikeWorm, 'pike should take a spoon far better than a worm: ' + JSON.stringify(r));
    assert(r.gillWorm > 3 * r.gillSpoon, 'bluegill should take a worm far better than a spoon');
    assert(r.walleyeJigDrop > 1.3 * r.walleyeJigFlat, 'a jig should fish a drop-off best');
    assert(r.bullheadBottom > 1.3, 'on an open bottom, a bottom rig should beat a bobber for bullheads: ' + r.bullheadBottom);
    assert(r.duskLow > 0.9, 'the dusk moment should be low light (got ' + r.duskLow + ')');
    assert(r.topDusk > 1.5 * r.topNoon, 'topwater should work best in low light: ' + r.topDusk + ' vs ' + r.topNoon);
    assert(r.iceCast === 0 && !r.iceUsable && r.iceJig, 'no casting lures through the ice, but jigging works');
    assert(r.bobberTimeout, 'a bobber cast without a bite should finish after 15 game minutes');
    assert(r.noBoxRig === null && r.boxRig === 'bobber-worm', 'without a tackle box it is a bare hook; with one, the starter rig');
    assert(r.baitSpent.bite && r.baitSpent.after === r.baitSpent.before - 1, 'a bite should use up a worm: ' + JSON.stringify(r.baitSpent));
    assert(/Only 1 worm left!/.test(r.baitSpent.msg), 'the bite should tell how much bait is left: ' + r.baitSpent.msg);
    assert(/spits the hook\. It took your worm \(4 left\)\./.test(r.missMsg), 'a missed hook set should say the worm is gone: ' + r.missMsg);
    assert(/last worm/.test(r.lastNote), 'spending the last worm should say so: ' + r.lastNote);
    assert(!r.outOfBait.ok && r.outOfBait.reason === 'rig', 'with no worms left, the rig should not cast');
    assert(r.snag.snag && r.snag.spinners === 0, 'a snag that does not come free should lose the spinner: ' + JSON.stringify(r.snag));
    const rt = r.retrieve;
    assert(rt.n >= 1 && rt.first && rt.w0 === 1.5 && rt.adjacent && rt.water && rt.notMe,
        'a retrieve should run over water from the landing tile, tile by tile, toward the angler: ' + JSON.stringify(rt));
    assert(r.lureMismatches === 0, 'the lure should be over each tile exactly when that tile is fished: ' + r.lureMismatches + ' mismatches');
    assert(r.lureBites.n >= 3 && r.lureBites.ok, 'a lure bite should come on a tile of the retrieve, with the lure over it: ' + JSON.stringify(r.lureBites));
    assert(r.rendered === 'ok', 'a lure on its retrieve should draw in every phase: ' + r.rendered);
    assert(r.bobberPlan === true, 'a bobber should fish only where it is cast, not a retrieve: ' + r.bobberPlan);
    assert(r.layers.deepBobber > 2 * r.layers.deepBottom && Math.abs(r.layers.shallowBobber - r.layers.shallowBottom) < 1e-9,
        'over deep summer water a bobber should fish the warm layer, the bottom rig the cold; in the shallows they match: ' + JSON.stringify(r.layers));
    assert(r.layers.topwater.shallow > 0 && r.layers.topwater.deep >= 0.4 * r.layers.topwater.shallow,
        'a topwater plug should fish the warm surface over deep water too (only the depth rule halves it): ' + JSON.stringify(r.layers.topwater));
    assert(r.reach.lure === 8 && r.reach.bottom === 6 && r.reach.bobber === 4 && r.reach.jig === 4 && r.reach.bare === 4, 'lures cast 8 tiles, bottom rigs 6, everything else 4: ' + JSON.stringify(r.reach));
    assert(r.reach.far <= 4 || r.bobberFar === 'range', 'a bobber should not reach where only a lure can: ' + JSON.stringify(r.reach) + ' ' + r.bobberFar);
    assert(r.gatherOk.worm && r.gatherOk.minnow && r.plainGrassWorms && r.sandWorms, 'worms on grass or sand, minnows by the water: ' + JSON.stringify(r));
    assert(r.gathered.res && r.gathered.took === r.gathered.minutes && r.gathered.more, 'gathering should take its time: ' + JSON.stringify(r.gathered));
    assert(r.gatherOnce, 'a finished gathering should not pay out again');
    assert(r.liveBaitCounts, 'worm and minnow counts should update during gathering and hold when stopped');
    assert(r.lurePickup.bag && r.lurePickup.spoons === 1, 'a found lure should go in the tackle box: ' + JSON.stringify(r.lurePickup));
    assert(/Takes .* best\./.test(r.guide), 'the field guide should say what a fish takes: ' + r.guide);
}

function testFishingRules() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const R = Game.FishingRules;
            const d = (year, month, day) => ({year, month, day});
            const open = (id, date) => R.season(id, date).open;
            const out = {
                opener2019: R.opener(2019), opener2020: R.opener(2020),
                walleyeSep: open('walleye', d(2019, 9, 7)), walleyeJan: open('walleye', d(2020, 1, 15)),
                walleyeApr: open('walleye', d(2020, 4, 1)), walleyeAprWhy: R.season('walleye', d(2020, 4, 1)).why,
                walleyeOpener: open('walleye', d(2020, 5, 9)),
                bassCatchRelease: open('largemouth', d(2020, 5, 15)), bassHarvest: open('largemouth', d(2020, 5, 30)),
                muskieDec: open('muskie', d(2019, 12, 15)), muskieJune: open('muskie', d(2020, 6, 10)),
                troutOct: open('laketrout', d(2019, 10, 15)), troutFeb: open('laketrout', d(2020, 2, 1)),
                sturgeon: open('sturgeon', d(2019, 9, 7)), bluegillMar: open('bluegill', d(2020, 3, 15))
            };
            const sep = d(2019, 9, 7);
            const t = R.freshTally(0);
            out.pikeSlot = R.verdict('pike', 24, sep, t);
            out.pikeSmall = R.verdict('pike', 20, sep, t).keep;
            R.count('walleye', 22, t);
            out.secondBigWalleye = R.verdict('walleye', 23, sep, t);
            out.smallWalleye = R.verdict('walleye', 15, sep, t).keep;
            for (let i = 0; i < 20; i++) R.count('bluegill', 7, t);
            out.overSunfish = R.verdict('pumpkinseed', 6, sep, t);
            out.carp = R.verdict('carp', 25, sep, t).keep;
            out.shortMuskie = R.verdict('muskie', 50, sep, t);

            // In a cast: a fish the rules won't let you keep goes back, but is logged.
            const F = Game.Fishing;
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.water();
            Game.Places.save();
            Game.state.timeMinutes = 12 * 60; Game.Weather.force = 0;
            Game.Areas.enterShore(1, 0, Game.Tile.water());
            const water = F.startTarget();
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            const realVerdict = R.verdict;
            R.verdict = () => ({keep: false, why: 'testing the rules'});
            const before = inv.items.length;
            const res = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            R.verdict = realVerdict;
            const card = res.catch && F.catchCard(Object.assign({}, res.catch, {page: 'choice'}));
            F.decide(res.catch, true);     // trying to keep it anyway
            out.released = {caught: res.caught, legal: res.legal, bagSame: inv.items.length === before,
                logged: !!(Game.state.fishLog[res.species] && Game.state.fishLog[res.species].caught === 1),
                canKeep: card && card.canKeep, card: card && card.lines.join(' '), mode: Game.Screens.name()};
            // A keeper counts toward today's limit, once kept.
            const second = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            const decided = F.decide(second.catch, true);
            // (Rough fish such as rock bass have no limit to count toward.)
            const hasLimit = !!R.GROUP[second.species];
            out.keptCounts = !!decided && decided.kept && R.todaysLimits().length === (hasLimit ? 1 : 0);
            out.keptDebug = JSON.stringify({decided, limits: R.todaysLimits(), tally: R.todaysTally(), mode: Game.Screens.name()});
            out.describe = R.describe('walleye', d(2019, 9, 7)).join(' ');
            out.describeClosed = R.describe('muskie', d(2019, 12, 15)).join(' ');
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.opener2019.month === 5 && r.opener2019.day === 11 && r.opener2020.day === 9, 'the opener should be May 11, 2019 and May 9, 2020');
    assert(r.walleyeSep && r.walleyeJan && !r.walleyeApr && r.walleyeOpener, 'walleye should be open from the opener through February');
    assert(/May 9/.test(r.walleyeAprWhy), 'a closed season should say when it opens (got ' + r.walleyeAprWhy + ')');
    assert(!r.bassCatchRelease && r.bassHarvest, 'bass should be catch-and-release until Memorial Day weekend');
    assert(!r.muskieDec && r.muskieJune, 'muskie should be open June to December 1');
    assert(!r.troutOct && r.troutFeb, 'lake trout should be closed in the fall and open on the winter ice');
    assert(!r.sturgeon && r.bluegillMar, 'sturgeon go back; sunfish are open all year');
    assert(!r.pikeSlot.keep && /22 to 26/.test(r.pikeSlot.why) && r.pikeSmall, 'pike from 22 to 26 inches should go back');
    assert(!r.secondBigWalleye.keep && r.smallWalleye, 'only one walleye over 20 inches a day');
    assert(!r.overSunfish.keep && /20 sunfish/.test(r.overSunfish.why), 'sunfish should stop at the daily limit of 20 (bluegill and pumpkinseed together)');
    assert(r.carp, 'carp have no limit');
    assert(!r.shortMuskie.keep, 'a muskie under 54 inches should go back');
    assert(r.released.caught && !r.released.legal && !r.released.canKeep && r.released.bagSame && r.released.logged
        && /testing the rules/.test(r.released.card) && r.released.mode !== 'catch',
        'a fish the rules forbid should only be let go, still logged, and the card should say why (got ' + JSON.stringify(r.released) + ')');
    assert(/limit: 6 walleye/.test(r.describe) && /one over 20/.test(r.describe) && /Open today/.test(r.describe), 'the field guide should give the walleye rules (got ' + r.describe + ')');
    assert(/Not today/.test(r.describeClosed) && /June/.test(r.describeClosed), 'the field guide should say when a closed season opens (got ' + r.describeClosed + ')');
    assert(r.keptCounts, 'a kept fish should count toward today\'s limit (' + r.keptDebug + ')');
}

function testHandheldFishingButtons() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const F = Game.Fishing, S = Game.Screens;
            const eid = Game.world.playerEid, p = Game.ECS.getComponent(eid, 'position');
            Game.ECS.getComponent(eid, 'inventory').items.push(Game.Items.dataFor('stringer'));
            const g0 = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g0[y][x] = Game.Tile.water();
            Game.Places.save();
            Game.state.timeMinutes = 12 * 60; Game.Weather.force = 0;
            Game.Areas.enterShore(1, 0, Game.Tile.water());
            S.reset('game');
            const water = F.startTarget();
            S.open('cast', {target: water});
            const seq = (values) => { let i = 0; return () => values[i++ % values.length]; };
            const land = () => {
                const c = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01])).catch;
                c.page = 'choice';
                return S.open('catch', {catch: c});
            };
            const out = {};
            // Pressed the moment the fish comes up (mashing the strike): taken, and nothing happens.
            let screen = land();
            out.earlyTaken = S.control('B');
            out.earlyStillUp = S.is('catch');
            screen.shownAt = -Infinity;
            out.aTaken = S.control('A');
            out.aKept = !S.has('catch') && F.stringerFish().length === 1;
            screen = land(); screen.shownAt = -Infinity;
            S.control('B');
            out.bReleased = !S.has('catch') && F.stringerFish().length === 1;
            // One that must go back: A does nothing, B lets it go.
            screen = land(); screen.shownAt = -Infinity;
            screen.catch.mustRelease = 'You have to let it go: testing.';
            S.control('A');
            out.aRefused = S.is('catch');
            S.control('B');
            out.bLetGo = !S.has('catch') && F.stringerFish().length === 1;
            // The guide page turns by its keys: not taken.
            screen = land(); screen.catch.page = 'guide';
            out.guideNotTaken = S.control('A') === false;
            S.close('catch');
            // The stringer: A cleans the fish picked and B lets it go, each moving down; Start is done.
            screen = land(); screen.shownAt = -Infinity; S.control('A');
            out.two = F.stringerFish().length;
            S.find('cast').cancel();
            out.stringer = S.name();
            const s = Game.state.stringer;
            s.fish.forEach((f, i) => F.markStringer(i, 'clean'));
            s.row = 0;
            S.control('B');
            out.afterB = {first: s.fish[0].choice, row: s.row};
            S.control('B');
            out.afterLast = {second: s.fish[1].choice, row: s.row};
            S.control('A');
            out.reCleaned = s.fish[1].choice;
            S.control('Select');
            out.carried = S.is('game') && F.stringerFish().length === 2;
            S.open('tackle');
            S.input('ArrowRight', {preventDefault() {}});
            S.input('Enter', {key:'Enter',preventDefault() {}});
            out.review = S.is('stringer');
            S.control('Start');
            out.startDone = S.name();
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.earlyTaken && r.earlyStillUp, 'a button pressed as the fish comes up should do nothing: ' + JSON.stringify(r));
    assert(r.aTaken && r.aKept && r.bReleased, 'on the catch, A should keep it and B let it go: ' + JSON.stringify(r));
    assert(r.aRefused && r.bLetGo, 'a fish that must go back: A does nothing, B lets it go: ' + JSON.stringify(r));
    assert(r.guideNotTaken, 'the guide page should turn by its keys');
    assert(r.two === 2 && r.stringer === 'stringer', 'two fish on the stringer: ' + JSON.stringify(r));
    assert(r.afterB.first === 'release' && r.afterB.row === 1 && r.afterLast.second === 'release' && r.afterLast.row === 1 && r.reCleaned === 'clean',
        'on the stringer, B should let the fish go and A clean it, each moving down to the last: ' + JSON.stringify(r));
    assert(r.carried && r.review && r.startDone !== 'stringer', 'Select should carry the fish and storage should reopen them for cleaning: ' + JSON.stringify(r));
}

// Frozen lakes: they freeze in early winter and thaw in spring, by the
// weather; walk out on the ice, stay dry, fish a hole at your feet. Thin ice
// won't hold you, or may give way; after ice-out, deep water blocks again,
// but someone caught out there can swim in.
function testLakeIce() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const grid = Game.world.grid;
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const T = Game.Tile;
            const out = {};
            // Keep the test lake on this screen, including all three swim steps.
            Object.assign(p, {x: Math.floor(grid[0].length / 2), y: Math.floor(grid.length / 2)});
            for (let y = p.y - 4; y <= p.y + 4; y++) {
                for (let x = p.x - 4; x <= p.x + 4; x++) if (Game.Util.inBounds(x, y)) grid[y][x] = T.grass();
            }
            Game.ECS.getEntitiesWith(['position']).filter(e => e !== eid).forEach(e => Game.ECS.destroyEntity(e));
            // A deep lake to the east, a rock frozen into it, and the ocean beside it.
            for (let x = p.x + 1; x <= p.x + 3; x++) grid[p.y][x] = T.water();
            const rock = T.water(); rock.features = ['rock'];
            grid[p.y + 1][p.x + 1] = rock;
            grid[p.y - 1][p.x + 1] = T.ocean();
            const home = {x: p.x, y: p.y};
            Game.Weather.force = 0;

            // The season: first ice and ice-out, as months, and the thickest it gets.
            const I = Game.Ice, season = I.season(I.seasonStart(131));
            let first = -1, last = -1, peak = 0;
            for (let i = 0; i < I.SEASON_DAYS; i++) {
                if (season.thick[i] > 0) { if (first < 0) first = i; last = i + 1; }
                peak = Math.max(peak, season.thick[i]);
            }
            out.firstIce = Game.Astro.date(season.start + first).month;
            out.iceOut = Game.Astro.date(season.start + last).month;
            out.peak = peak;
            // It freezes unevenly: at first ice the shallows are iced and the deep
            // water open; at the end, open water along the shore and ice out deep.
            const iced = (day, depth) => Game.Fishing.icedAt(Game.Fishing.environment(day * 1440), {depth, ocean: false});
            out.firstShallow = iced(season.start + first, 1); out.firstDeep = iced(season.start + first, 14);
            out.lastShallow = iced(season.start + last - 2, 1); out.lastDeep = iced(season.start + last - 2, 14);
            // Days when the ice over the lake (depth 6) is too thin to stand on, and thin but holding.
            const deep = d => I.thickness(d * 1440 + 720, 6);
            let tooThin = -1, thin = -1;
            for (let d = season.start + first; d < season.start + first + 40; d++) {
                if (tooThin < 0 && deep(d) > 0 && deep(d) < I.HOLD) tooThin = d;
                if (thin < 0 && deep(d) >= I.HOLD + 0.2 && deep(d) < I.SAFE - 0.2) thin = d;
            }
            out.tooThin = tooThin; out.thin = thin;
            if (tooThin >= 0) {
                Game.state.day = tooThin; Game.state.timeMinutes = 720;
                Game.world.messages = [];
                Game.Turn.move(eid, p.x + 1, p.y);
                out.thinBlocked = p.x === home.x && Game.world.messages.some(m => /too thin/.test(m.text));
            }
            if (thin >= 0) {
                Game.state.day = thin; Game.state.timeMinutes = 720;
                Game.state.bodyHeat = Game.BodyHeat.fresh();
                Game.BodyHeat.update('rest');
                const random = Math.random;
                Math.random = () => 0;
                Game.Turn.move(eid, p.x + 1, p.y);
                Math.random = random;
                out.brokeThrough = p.x === home.x + 1 && Game.BodyHeat.wet() >= 75;
                p.x = home.x; p.y = home.y;
                Game.state.bodyHeat = Game.BodyHeat.fresh();
            }

            Game.state.day = 131; Game.state.timeMinutes = 12 * 60;    // January
            out.janIce = T.isIce(grid[p.y][p.x + 1]);
            out.oceanIce = T.isIce(grid[p.y - 1][p.x + 1]);
            out.rockWalk = T.canWalk(rock);
            Game.Turn.move(eid, p.x + 1, p.y);
            Game.Turn.move(eid, p.x + 1, p.y);
            out.onIce = p.x === home.x + 2;
            Game.BodyHeat.update('walk');
            out.dryOnIce = Game.BodyHeat.wet() < 40;
            const target = Game.Fishing.startTarget();
            out.holeAtFeet = !!target && target.x === p.x && target.y === p.y;

            Game.state.day = 300;                                         // ice-out, still standing out there
            out.julIce = T.isIce(grid[home.y][home.x + 1]);
            Game.Turn.move(eid, p.x + 1, p.y);
            out.swamOut = p.x === home.x + 3;
            Game.Turn.move(eid, home.x, home.y);   // no jumping back over the water
            p.x = home.x; p.y = home.y;
            Game.Turn.move(eid, p.x + 1, p.y);
            out.blockedFromShore = p.x === home.x;
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert([11, 12].includes(r.firstIce) && r.iceOut === 4 && r.peak > 15 && r.peak < 30,
        'lakes should freeze in Nov-Dec and thaw in April, 15-30 inches at most: ' + JSON.stringify(r));
    assert(r.firstShallow && !r.firstDeep && !r.lastShallow && r.lastDeep,
        'fishing should go by the ice on the spot: shallows first in fall, deep last in spring: ' + JSON.stringify(r));
    assert(r.thinBlocked && r.brokeThrough, 'too-thin ice should stop you, thin ice may break: ' + JSON.stringify(r));
    assert(r.janIce && !r.oceanIce && !r.rockWalk, 'in January the lake should freeze but not the ocean, and rocks stay in the way: ' + JSON.stringify(r));
    assert(r.onIce && r.dryOnIce, 'you should walk out on the ice and stay dry: ' + JSON.stringify(r));
    assert(r.holeAtFeet, 'on the ice, fishing should start at your feet: ' + JSON.stringify(r));
    assert(!r.julIce && r.swamOut && r.blockedFromShore, 'after ice-out, deep water should block, but you can swim from it: ' + JSON.stringify(r));
}

// Tip-ups: set one on the ice with a minnow; the flag goes up on a bite, and
// walking into it fights the fish; too late and the bait's gone. Either way
// it's left empty: walking into it with no flag opens its menu, to bait it
// again or pull it up. Left out at the thaw, it's lost. Nils sells them,
// two at most.
function testTipUps() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const inv = Game.ECS.getComponent(eid, 'inventory');
            const g = Game.world.grid;
            const out = {};
            Game.Weather.force = 0;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) if (Game.Util.inBounds(x, y)) g[y][x] = Game.Tile.water();
            Game.ECS.getEntitiesWith(['position']).filter(e => e !== eid).forEach(e => Game.ECS.destroyEntity(e));
            Game.Places.save();
            Game.state.day = 140; Game.state.timeMinutes = 10 * 60;    // midwinter
            Game.Areas.enterShore(1, 0, Game.Tile.water());
            Game.Screens.reset('game');
            Game.state.playerGold = 100;
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('tackleBox'))));
            const T = Game.Tackle, TU = Game.TipUps;
            T.state().bait.minnow = 3;

            // Nils sells them, up to two.
            out.sells = Game.Angler.stock().some(s => s.id === 'tipUp');
            Game.Angler.buy('tipUp'); Game.Angler.buy('tipUp');
            out.soldOut = !Game.Angler.stock().some(s => s.id === 'tipUp');
            const tipItem = () => inv.items.findIndex(it => it.effect === 'tipUp');
            out.packed = Game.Items.countOf(inv.items[tipItem()]);

            // Setting one: on the ice beside you, a minnow spent.
            const pp = Game.ECS.getComponent(eid, 'position');
            // Out on the ice, with more ice beside.
            const G = Game.world.grid, ice = (x, y) => G[y] && Game.Tile.canWalk(G[y][x]) && Game.Tile.isIce(G[y][x]);
            find: for (let y = 1; y < G.length - 1; y++) for (let x = 1; x < G[0].length - 1; x++) {
                if (ice(x, y) && ice(x + 1, y) && ice(x - 1, y) && ice(x, y - 1) && ice(x, y + 1)) { pp.x = x; pp.y = y; break find; }
            }
            out.onIce = Game.Tile.isIce(G[pp.y][pp.x]);
            out.set = Game.Items.useInventoryItem(tipItem());
            const tips = TU.here();
            out.count = tips.length; out.out = TU.out(); out.minnows = T.state().bait.minnow;
            out.packedAfter = Game.Items.countOf(inv.items[tipItem()]);
            const tu = tips[0];

            // A flag: watch says so, and walking into it fights the fish.
            const now = Game.Clock.totalMinutes();
            Object.assign(tu.tip, {flagAt: now - 1, dropAt: now + 20, species: 'walleye',
                size: Game.Fishing.rollSize(Game.Fishing.BY_ID.walleye, () => 0.5), land: 2});
            Game.world.messages = [];
            TU.watch();
            out.flagSaid = Game.world.messages.some(m => /flag's up/.test(m.text));
            Game.Turn.move(eid, tu.x, tu.y);
            out.screen = Game.Screens.name();
            const fight = Game.Screens.top();
            out.phase = fight.run && fight.run.phase;
            fight.run.hook.pos = fight.run.hook.start + fight.run.hook.width / 2;
            out.hooked = Game.Fishing.setHook(fight.run);
            for (let i = 0; i < 100 && fight.run.phase !== 'done'; i++) fight.update(0.5);
            out.afterFight = Game.Screens.name();
            out.landed = !!(fight.run.result && fight.run.result.catch);
            const tip = Game.ECS.getComponent(tu.eid, 'tipUp');
            out.leftEmpty = !tip.baited && T.state().bait.minnow === 2;
            if (Game.Screens.is('catch')) Game.Screens.top().decide(false);
            while (!Game.Screens.is('game')) Game.Screens.close();

            // Empty, walking into it opens its menu: bait it again.
            Game.Turn.move(eid, tu.x, tu.y);
            out.menu = Game.Screens.name();
            out.menuRows = TU.options(tu.eid).map(r => r.id).join(',');
            Game.Screens.top().pick(TU.options(tu.eid)[0]);
            out.rebaited = tip.baited && T.state().bait.minnow === 1 && Game.Screens.is('game');

            // Too late: the bait's gone, and it's left empty.
            const later = Game.Clock.totalMinutes();
            Object.assign(tip, {flagAt: later - 40, dropAt: later - 10, species: 'pike'});
            Game.world.messages = [];
            Game.Turn.move(eid, tu.x, tu.y);
            out.stripped = Game.world.messages.some(m => /minnow is gone/.test(m.text)) && !tip.baited && Game.Screens.is('game');

            // Baited with the last minnow, then pulled up from the menu: the minnow back in the box.
            Game.Turn.move(eid, tu.x, tu.y);
            Game.Screens.top().pick(TU.options(tu.eid)[0]);
            out.lastMinnow = T.state().bait.minnow;
            tip.flagAt = null;
            Game.Turn.move(eid, tu.x, tu.y);
            out.baitedRows = TU.options(tu.eid).map(r => r.id).join(',');
            Game.Screens.top().pick(TU.options(tu.eid).find(r => r.id === 'pull'));
            out.pulled = TU.here().length === 0 && TU.out() === 0 && Game.Items.countOf(inv.items[tipItem()]) === 2;
            out.minnowBack = T.state().bait.minnow;

            // Left out at the thaw: lost, wherever you are, and no longer counted.
            Game.Items.useInventoryItem(tipItem());
            const left = TU.here()[0];
            out.lostAt = left.tip.lostAt;
            out.lostInSpring = left.tip.lostAt !== null && Game.Astro.date(Math.floor(left.tip.lostAt / 1440)).month >= 3;
            out.countedBefore = TU.out();
            Game.state.day = Math.floor(left.tip.lostAt / 1440) + 1;
            out.countedAfter = TU.out();
            Game.world.messages = [];
            TU.watch();
            out.lost = TU.here().length === 0 && Game.world.messages.some(m => /gone to the bottom/.test(m.text));

            // In open water a tip-up gets nothing.
            out.summerNone = TU.plan(Game.world.grid, tu.x, tu.y, 300 * 1440 + 600).flagAt === null;
            Game.Weather.force = null;
            return out;
        })();
    `);
    const r = result;
    assert(r.sells && r.soldOut && r.packed === 2, 'Nils should sell tip-ups, two at most: ' + JSON.stringify(r));
    assert(r.onIce && r.set && r.count === 1 && r.out === 1 && r.minnows === 2 && r.packedAfter === 1,
        'a tip-up should set on the ice with a minnow: ' + JSON.stringify(r));
    assert(r.flagSaid && r.screen === 'fishing' && r.phase === 'bite' && r.hooked === 'hooked' && r.landed && r.leftEmpty,
        'a flag should be fought from the hook set, leaving the tip-up empty: ' + JSON.stringify(r));
    assert(r.menu === 'tipUp' && r.menuRows === 'bait,pull,leave' && r.rebaited, 'an empty tip-up\'s menu should bait it again: ' + JSON.stringify(r));
    assert(r.stripped, 'too late, the bait should be gone and the tip-up left empty: ' + JSON.stringify(r));
    assert(r.lastMinnow === 0 && r.baitedRows === 'pull,leave' && r.pulled && r.minnowBack === 1,
        'a baited tip-up can be pulled up, its minnow back in the box: ' + JSON.stringify(r));
    assert(r.lostInSpring && r.countedBefore === 1 && r.countedAfter === 0 && r.lost,
        'a tip-up left out at the thaw should be lost: ' + JSON.stringify(r));
    assert(r.summerNone, 'a tip-up should get nothing in open water: ' + JSON.stringify(r));
}

// The HUD offers fishing only where the pole would work: beside water, or at the shore within reach of it.
function testCanFish() {
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const F = Game.Fishing, eid = Game.world.playerEid;
            const p = Game.ECS.getComponent(eid, 'position');
            const g = Game.world.grid;
            const fill = (dx0, dx1, make) => {
                for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + dx0; x <= p.x + dx1; x++) if (Game.Util.inBounds(x, y)) g[y][x] = make();
            };
            fill(-3, 3, () => Game.Tile.grass());
            const out = {};
            out.noPole = F.canFish();
            Game.ECS.getEntitiesWith(['item', 'position']).forEach(e => Game.ECS.destroyEntity(e));
            Game.Items.createFromData(Game.Items.dataFor('fishingPole'), p.x, p.y);
            Game.Items.pickupAt(p.x, p.y);
            out.dryLand = F.canFish();
            fill(2, 3, () => Game.Tile.water());
            out.twoAway = F.canFish();
            fill(1, 3, () => Game.Tile.water());
            out.beside = F.canFish();
            Game.Dungeons.enter();
            out.underground = F.canFish();
            Game.Dungeons.exit();
            return out;
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.noPole === false, 'no fishing without a pole: ' + show);
    assert(result.dryLand === false && result.twoAway === false, 'no fishing away from the water: ' + show);
    assert(result.beside === true, 'fishing right beside the water: ' + show);
    assert(result.underground === false, 'no fishing underground: ' + show);
}

module.exports = {
    testCanFish,
    testFishingPoleDelivery,
    testFishingStorageRewards,
    testShoreChunks,
    testWaterFeatures,
    testFishing,
    testShoreTime,
    testTackle,
    testFishingRules,
    testHandheldFishingButtons,
    testLakeIce,
    testTipUps
};
