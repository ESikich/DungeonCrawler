/** =========================
 *  The angler: Nils, who fishes from the shore wherever you do. Walk
 *  into him to talk. He gives fishing tips, sells bait, lures, a spare
 *  tackle box, waders and coffee, and buys the fillets you've cleaned.
 *
 *  His tips come from the same odds the fish follow (Game.Fishing): what
 *  bites best right now, on which rig and where in reach, then what the
 *  weather, the light, the water and the season are doing, then the
 *  things he's learned over the years. So when he says "jig and minnow
 *  on the rocks to the north-east", that is the best cast there is.
 *
 *  He's an entity with an 'npc' component, standing on the shoreline a few
 *  steps from where you come down to the water (arrive, called by
 *  Game.Areas.enterShore). He fishes one area at a time: an overworld
 *  screen (Game.Areas.fishingArea), at any shore on it, out in the open or
 *  in the forests inside it. He's in
 *  the first area you fish, and waits there until you've met him: the
 *  first talk is his introduction, a few pages on how fishing works
 *  (intro), and he stays in that area the rest of the day. After that
 *  he's out fishing one day in three, rolled the first time you go down
 *  to the water that day, and then he's in the first area you fish, all
 *  day. Going back and forth to the water doesn't bring him, and he
 *  doesn't follow you to other areas. Walking into him emits npc.talked (see Game.Turn); the 'angler'
 *  screen shows the talk and the shop, and calls back here.
 *  ========================= */

Game.Angler = (function() {
    'use strict';
    const {gridWidth, gridHeight} = Game.Util;
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const NAME = 'Nils';
    // His sprite on the shore and his portrait in the talk (assets/sprites/npcs,
    // portraits); the glyph on its plate until they load.
    const LOOK = {glyph: '@', color: 'rgb(255,214,150)', plate: 'rgb(96,52,22)', sprite: 'angler', portrait: 'anglerPortrait'};

    function descriptor() {
        return {name: NAME, glyph: LOOK.glyph, color: LOOK.color, plate: LOOK.plate, sprite: LOOK.sprite};
    }

    /**
     * What the run keeps about him: whether you've met, where his wisdom
     * left off (tip), the things about you he's told lately (told), and his
     * last talk ({key, said}: the same again until the time of day or the
     * weather changes), the area he waits in until you meet (waitAt), and
     * whether and where he's fishing today ({day, here, area}).
     */
    function fresh() {
        return {met: false, tip: 0, told: [], last: null, waitAt: null, today: null};
    }

    function state() {
        if (!Game.state.angler) Game.state.angler = fresh();
        return Game.state.angler;
    }

    function playerPos() {
        return Game.ECS.getComponent(Game.world.playerEid, 'position');
    }

    // --- Where he stands ---

    /** His entity in the live place, or null. */
    function find() {
        return Game.ECS.getEntitiesWith(['npc', 'position'])
            .find(eid => Game.ECS.getComponent(eid, 'npc').id === 'angler') || null;
    }

    /**
     * Where he stands on `grid`: dry land at the water's edge, about three
     * steps from (px, py), on the sand if there is any; never on the player
     * or anything else. Worked out from the grid alone, so it's the same
     * spot each time. Null if the shore has no edge to stand on.
     */
    function spotFor(grid, px, py) {
        const W = gridWidth(grid), H = gridHeight(grid);
        const water = (x, y) => x >= 0 && y >= 0 && x < W && y < H && Tile.isWater(grid[y][x]);
        let best = null;
        for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                const t = grid[y][x];
                if (!t.walkable || Tile.isWater(t) || (x === px && y === py)) continue;
                if (!(water(x + 1, y) || water(x - 1, y) || water(x, y + 1) || water(x, y - 1))) continue;
                if (Game.ECS.getEntitiesAt(x, y).length) continue;
                const d = Math.hypot(x - px, y - py);
                if (d < 1.5) continue;   // not right on top of you
                const score = Math.abs(d - 3) + (t.kind === 'sand' ? 0 : 0.5) + (x + y * W) * 1e-6;
                if (!best || score < best.score) best = {x, y, score};
            }
        }
        return best && {x: best.x, y: best.y};
    }

    function greetingSpot(grid, p) {
        const queue = [{x:p.x,y:p.y,steps:0}], seen = new Set([p.x+','+p.y]);
        let landing = null, closeBank = null;
        const directions = [[1,0],[-1,0],[0,1],[0,-1]];
        for (const {x,y,steps} of queue) {
            if (steps && Math.hypot(x-p.x,y-p.y) <= Game.Effects.visionRadius(Game.world.playerEid) &&
                Game.Vision.hasLineOfSight(p.x,p.y,x,y)) {
                landing ||= {x,y};
                if (directions.some(([dx,dy]) => grid[y+dy]?.[x+dx] && Tile.isWater(grid[y+dy][x+dx]))) {
                    if (Math.hypot(x-p.x,y-p.y) >= 1.5) return {x,y};
                    closeBank ||= {x,y};
                }
            }
            if (steps === 3) continue;
            for (const [dx,dy] of directions) {
                const nx=x+dx, ny=y+dy, key=nx+','+ny, tile=grid[ny]?.[nx];
                if (seen.has(key) || !tile?.walkable || Tile.isWater(tile) || Game.ECS.getEntitiesAt(nx,ny).length) continue;
                seen.add(key);
                queue.push({x:nx,y:ny,steps:steps+1});
            }
        }
        return closeBank || landing;
    }

    const PRESENT_CHANCE = 1 / 3;   // once you've met him: the share of days he's out fishing

    /**
     * Whether he's fishing area `area` today. Whether he's out at all is
     * rolled with `rng` the first time you go down to the water each day;
     * if he is, the first area you fish is his for the day.
     */
    function fishingHere(area, rng) {
        const s = state();
        const day = Game.Clock.day();
        if (!s.today || s.today.day !== day) s.today = {day, here: rng() < PRESENT_CHANCE, area: null};
        if (!s.today.here) return false;
        if (!s.today.area) s.today.area = area;
        return s.today.area === area;
    }

    /**
     * The player has come down to a shore. Until you've met him, Nils is
     * in the first area you fish (and stays on that shore, with its place,
     * until you talk); after that, he's there if it's the area he's fishing
     * today (see fishingHere). Returns his entity, or null if he isn't there.
     */
    function arrive(rng = Math.random) {
        if (Game.Areas.where() !== 'shore') return null;
        const s = state();
        const area = Game.Areas.fishingArea();
        const already = find();
        if (s.met) {
            // He moves around: gone from where he was, here if this is where he's fishing today.
            if (already) Game.ECS.destroyEntity(already);
            if (!fishingHere(area, rng)) return null;
        } else {
            // Not met yet: he waits for you in the first area you fished.
            if (!s.waitAt) s.waitAt = area;
            if (s.waitAt !== area) return null;
            if (already) {
                // (One met before he had his sprite gets it now.)
                Object.assign(Game.ECS.getComponent(already, 'descriptor'), descriptor());
                return already;
            }
        }
        const p = playerPos();
        const shore = Game.Places.live();
        const saved = shore.anglerSpot;
        const vacant = saved && Game.world.grid[saved.y]?.[saved.x]?.walkable &&
            !Game.ECS.getEntitiesAt(saved.x,saved.y).length;
        const spot = vacant ? saved : p && (greetingSpot(Game.world.grid,p) || spotFor(Game.world.grid, p.x, p.y));
        if (!spot) return null;
        if (!saved) shore.anglerSpot = {x:spot.x,y:spot.y};
        const eid = Game.ECS.createEntity();
        Game.ECS.addComponent(eid, 'position', {x: spot.x, y: spot.y});
        Game.ECS.addComponent(eid, 'descriptor', descriptor());
        Game.ECS.addComponent(eid, 'blocker', {passable: false});
        Game.ECS.addComponent(eid, 'npc', {id: 'angler'});
        return eid;
    }

    // --- Talk ---

    const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
    const uncap = s => s.charAt(0).toLowerCase() + s.slice(1);

    // Kinds that are their own plural: three walleye, a mess of perch.
    const SAME_PLURAL = /(pike|perch|bass|trout|salmon|sturgeon|carp|walleye|cisco|burbot|muskellunge)$/;

    /** Fish of species `sp` in his words: 'bluegills', 'black bullheads', 'northern pike'. */
    function plural(sp) {
        const name = sp.name.toLowerCase();
        return SAME_PLURAL.test(name) ? name : name + 's';
    }
    const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];

    function compass(dx, dy) {
        return COMPASS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
    }

    /** A spot in his words: 'the weed line in about 9 feet of water'. */
    function spotWords(h) {
        const F = Game.Fishing;
        const has = k => h.layers.includes(k);
        const feet = Math.max(1, Math.round(h.depth * F.FEET_PER_DEPTH));
        let what;
        if (h.edge >= 0.75) what = h.edgeOf === 'rocks' ? 'the edge of the rocks' : 'the weed line';
        else if (F.structureOf(h) >= 0.5) what = 'the drop-off';
        else if (has('rock') && has('weeds')) what = 'the weedy rocks';
        else if (has('lilyPad')) what = 'the lily pads';
        else if (has('rock')) what = 'the rocks';
        else if (has('weeds')) what = 'the weeds';
        else if (has('reeds')) what = 'the reeds';
        else what = 'open water';
        return what + ' in about ' + feet + ' feet of water';
    }

    /**
     * The best cast in reach of the player now, for every rig: {byRig: {id:
     * {rig, x, y, h, perHour, top}}, best} (best: the rig with the most bites
     * an hour at its best spot), by the same odds a cast gets (Game.Fishing.odds).
     */
    function bestNow(env) {
        const F = Game.Fishing, p = playerPos(), grid = Game.world.grid;
        const byRig = {};
        if (!p) return {byRig, best: null};
        // Each tile's rates for each rig, worked out once: a lure's retrieves
        // cross the same tiles over and over.
        const cache = {};
        const ratesAt = (rig, x, y) => {
            const k = rig.id + ':' + x + ',' + y;
            return cache[k] || (cache[k] = F.rates(env, F.habitatAt(grid, x, y), F.pressureHere(env.t, x, y), rig));
        };
        const reach = F.LURE_RANGE;
        for (let y = p.y - reach; y <= p.y + reach; y++) {
            for (let x = p.x - reach; x <= p.x + reach; x++) {
                if (!grid[y] || !Tile.isWater(grid[y][x])) continue;
                const h = F.habitatAt(grid, x, y);
                for (const rig of Game.Tackle.RIGS) {
                    if (!F.inRange(p.x, p.y, x, y, F.rangeFor(rig))) continue;
                    // As Game.Fishing.odds has it: a lure fishes its retrieve, the rest the tile cast to.
                    const r = F.fishesRetrieve(rig) ? F.retrieveFrom(grid, p.x, p.y, x, y) : null;
                    const list = r ? F.retrieveRates(env, r, null, rig, tile => ratesAt(rig, tile.x, tile.y)).list : ratesAt(rig, x, y);
                    const perHour = list.reduce((sum, s) => sum + s.rate, 0);
                    if (!(perHour > 0)) continue;
                    const now = byRig[rig.id];
                    if (!now || perHour > now.perHour) {
                        byRig[rig.id] = {rig, x, y, h, perHour, top: list[0],
                            species: list.map(s => ({id: s.id, name: s.name, share: s.rate / perHour}))};
                    }
                }
            }
        }
        let best = null;
        for (const id in byRig) if (!best || byRig[id].perHour > best.perHour) best = byRig[id];
        return {byRig, best};
    }

    /** What he says about the best cast now: the rig, the spot, the fish; and about yours, if it's no good. */
    function bestTip(found) {
        const best = found.best;
        if (!best || best.perHour < 0.15) {
            return "Slow everywhere right now, I won't lie. Some days they just don't eat. Come back at dawn or dusk.";
        }
        const p = playerPos();
        const d = Math.hypot(best.x - p.x, best.y - p.y);
        const cast = d >= 6 ? 'a long cast' : d <= 2.5 ? 'a short cast' : 'a cast';
        const rig = best.rig.name.toLowerCase().replace(' + ', ' and ');
        let text = "Right now? I'd tie on a " + rig + ' and put it on ' + spotWords(best.h) + ', ' + cast
            + ' to the ' + compass(best.x - p.x, best.y - p.y) + '. ' + cap(plural(best.top))
            + ' ought to be on it.';
        const T = Game.Tackle;
        const yours = T.current();
        if (yours && yours.id !== best.rig.id) {
            const mine = found.byRig[yours.id];
            if (!mine || mine.perHour < 0.5 * best.perHour) text += ' That ' + yours.name.toLowerCase() + " you've got on won't do much today.";
        }
        if (T.owned()) {
            const u = T.usable(best.rig, false);
            if (!u.ok && !/ice/.test(u.why)) text += " You've " + u.why + "? I've got some.";
        }
        return text;
    }

    /** What the sky, the water, the light and the season are doing, in his words. */
    function conditionTips(env, ocean) {
        const tips = [];
        const iced = env.iced && !ocean;
        const water = Math.round(env.water[ocean ? 'ocean' : 'lake']);
        if (iced) {
            tips.push("Lake's locked up tight. Jig and minnow through the ice: perch and walleye keep right on biting, and burbot after dark."
                + " Set a couple of tip-ups with minnows while you jig, and keep an eye out for the flags.");
        } else {
            let t = 'Water is about ' + water + ' degrees.';
            if (water < 45) t += " Cold. Fish don't chase in cold water: a jig or live bait, slow and close.";
            else if (water >= 72) t += ' Warm. Panfish and bass are up shallow; the cold-water fish have gone deep.';
            else if (water >= 58 && water < 72) t += ' Just about perfect. Most everything is feeding.';
            tips.push(t);
        }
        if (env.wind > 22) tips.push('Too rough to fish well in this wind. Let it lie down some.');
        else if (env.wind >= 8 && !iced) tips.push('That chop on the water helps. Walleye feel safer when they can\'t see out.');
        if (env.pressureTrend < -0.7) tips.push("Barometer's dropping: weather's coming. Fish feed hard ahead of a front. Get your line wet now.");
        else if (env.frontPhase < 0.22 && env.cover < 0.4) tips.push('Bluebird sky after a cold front. Fish get lockjaw. Go slow, go deep.');
        if (env.thunder > 0.3) tips.push('Lightning! Nobody fishes in that with a long rod in his hands. Wait it out.');
        if (env.low > 0.4) {
            tips.push(env.morning ? 'Dawn is the magic hour. Walleye and bass come up shallow to feed.'
                : 'Here comes the evening bite. Walleye move up onto the rocks at dusk, crappie onto the weed edges.');
        } else if (env.night > 0.7 && !iced) {
            tips.push("Night's for bullheads and walleye, and burbot when it's cold. A bottom rig: a bobber's no good when you can't see it.");
        } else if (env.day > 0.7) {
            if (env.cover > 0.7) tips.push("Nice gray day. Walleye don't mind the daylight so much under a cloud.");
            else if (env.sunAlt > 35 && env.wind < 8 && !iced) tips.push("Sun's high and the water's flat. The shy ones slide deep or tuck into cover till evening.");
        }
        if (env.rain > 0.3 && Game.Weather.snow(env.t) < 0.5) tips.push("Fish don't mind the rain. Rain stirs up the bullheads and carp, if anything.");
        return tips;
    }

    /** The seasonal runs going on now, in this water. */
    function runTips(env, ocean) {
        const tips = [];
        for (const sp of Game.Fishing.SPECIES) {
            if (!(sp.abundance[ocean ? 'ocean' : 'lake'] > 0)) continue;
            for (const [from, to] of sp.runs || []) {
                if (env.doy >= from + 3 && env.doy <= to - 3) {
                    tips.push('The ' + plural(sp) + ' are running! Where to find them: ' + uncap((Game.Fishing.GUIDE[sp.id] || {}).where || ''));
                }
            }
        }
        return tips;
    }

    /** What he says about you: a closed season on what's biting, a kind you've never caught, a spot fished out, bait running low. */
    function personalTips(env, found) {
        const tips = [];
        const best = found.best;
        const F = Game.Fishing, T = Game.Tackle;
        if (best && best.top) {
            const s = Game.FishingRules.season(best.top.id, Game.Astro.date(Game.Clock.day()));
            if (s && s.open === false && s.why) tips.push('Mind you, the ' + plural(best.top) + ' have to go back: ' + s.why + '.');
        }
        // A kind that bites here that you've never landed.
        const log = Game.state.fishLog || {};
        const shares = {};
        for (const id in found.byRig) for (const s of found.byRig[id].species) shares[s.id] = Math.max(shares[s.id] || 0, s.share);
        const fresh = Object.keys(shares).filter(id => !log[id] && shares[id] >= 0.08).sort((a, b) => shares[b] - shares[a])[0];
        if (fresh) {
            const sp = F.BY_ID[fresh];
            const takes = T.bestFor(fresh);
            tips.push('Ever caught ' + (/^[aeiou]/i.test(sp.name) ? 'an ' : 'a ') + sp.name.toLowerCase() + "? There's some in here. Where to look: "
                + uncap((F.GUIDE[fresh] || {}).where || '') + (takes ? ' They like ' + takes + '.' : ''));
        }
        // The water in reach fished hard lately.
        const p = playerPos();
        if (p) {
            let pressed = 0;
            for (let y = p.y - F.RANGE; y <= p.y + F.RANGE; y++) {
                for (let x = p.x - F.RANGE; x <= p.x + F.RANGE; x++) pressed = Math.max(pressed, F.pressureHere(env.t, x, y));
            }
            if (pressed > 1.5) tips.push("You've been pounding that water. Fish wise up. Walk down the shore a ways; it'll come back in a few hours.");
        }
        if (!T.owned()) {
            tips.push("Short on gold? Dig worms on grass or net minnows by the shallows. Use them from your pack, then bring me the fillets.");
        } else {
            const rig = T.current();
            const left = rig && rig.bait ? T.state().bait[rig.bait] || 0 : null;
            if (left !== null && left <= 2) tips.push('Getting low on ' + T.BAIT[rig.bait].name.toLowerCase() + ". I've got a bucket of them here.");
        }
        return tips;
    }

    // What he's learned over the years: all true of how the fish here behave.
    const WISDOM = [
        'Fish the edges, where the weeds or the rocks meet open water. That\'s where the hunters lie in wait.',
        'Drop-offs hold fish. A jig worked down the slope is hard to beat, and it\'s the way to fish cold water.',
        'Dig your worms in the grass after a rain, or at night when the nightcrawlers come up.',
        'Leeches hide when the water\'s cold. Look for them in warm, weedy shallows, best after dark.',
        'A spot slows down when you fish it hard, but it comes back in a few hours. Walk the shore.',
        'Casting lures cover the most water. A spinner or a spoon goes a long way, and fishes the whole way back.',
        'Topwater is for calm, warm evenings. On a windy day, don\'t bother.',
        'A bottom rig gets out deeper and sits there. Mind the rocks, though: they eat hooks and sinkers.',
        'Spoons for pike and trout, crankbaits for walleye and bass. A pike will hit about anything that flashes.',
        'Walleye: six a day, and only one over twenty inches. Pike from 22 to 26 inches go back.',
        'Big fish come off more than little ones. Every old-timer has a story about the one that got away.',
        'Lily pads in summer: bass under them, bluegill all around them.',
        'Out on the big water it\'s colder: lake trout and salmon. The salmon crowd in close in the fall.',
        'Clean your fish before you leave the water. Fillets keep. And I\'ll buy any you can\'t eat.',
        'Raw fish fills you up, but it can turn your stomach. Get a fire going and cook it. Heals you better, too.',
        'Never build your fire in the rain. And bring it plenty of wood: a fire burns out in a couple of hours.',
        'A falling barometer is the best friend a fisherman has. Clear skies after a front, the worst.'
    ];

    const CONDITIONS_SAID = 3;   // the water, and the two things after it that matter most now
    const TOLD_KEPT = 12;        // how many things about you he remembers saying

    const ENOUGH = [
        "That's enough jawing. Time to get back to fishing.",
        "Fish won't catch themselves. Time to get back to fishing.",
        "That's all I've got for now. Go on, get your line wet.",
        "Talk's cheap. Time to get back to fishing."
    ];

    /**
     * What he has to say in a talk, four things: the best cast now; the
     * water, the weather and the light; one more thing, something about now
     * or about you he hasn't said lately (a run on, a fish you've never
     * caught, a spot fished out...) or else the next of his years of wisdom;
     * then back to fishing.
     *
     * Talk to him again while the time of day and the weather are as they
     * were (see moment) and he says the same four things. When either
     * changes, he looks again and has something new.
     */
    function tips() {
        const env = Game.Fishing.environment();
        const s = state();
        const key = moment(env);
        const last = s.last;
        if (last && last.key === key) return last.said.slice();
        // Something's changed: the third thing is one he hasn't said lately.
        if (last) remember(last.said[2]);
        const grid = Game.world.grid;
        const ocean = grid.some(row => row.some(t => t.kind === 'ocean'));
        const found = bestNow(env);
        const told = s.told || (s.told = []);
        const news = runTips(env, ocean).concat(personalTips(env, found)).find(t => !told.includes(t));
        const said = [bestTip(found), conditionTips(env, ocean).slice(0, CONDITIONS_SAID).join(' '),
            news || WISDOM[s.tip % WISDOM.length], ENOUGH[Math.floor(Math.random() * ENOUGH.length)]];
        s.last = {key, said};
        return said.slice();
    }

    /**
     * The time of day and the weather in broad strokes, as a key: his talk
     * stays the same until it changes. Time of day: night, dawn, morning,
     * afternoon, dusk (and the day itself). Weather: the sky (clear, partly
     * cloudy, overcast), rain, snow or storm, the wind (calm, breezy,
     * rough), the barometer (falling, steady, the clear sky after a front)
     * and whether the lake is frozen.
     */
    function moment(env) {
        const time = env.night > 0.7 ? 'night' : env.low > 0.4 ? (env.morning ? 'dawn' : 'dusk')
            : env.minutes < 12 * 60 ? 'morning' : 'afternoon';
        const sky = env.cover < 0.3 ? 'clear' : env.cover < 0.7 ? 'partly' : 'overcast';
        const wet = env.thunder > 0.3 ? 'storm' : env.rain > 0.3 ? (Game.Weather.snow(env.t) > 0.5 ? 'snow' : 'rain') : 'dry';
        const wind = env.wind > 22 ? 'rough' : env.wind >= 8 ? 'breezy' : 'calm';
        const glass = env.pressureTrend < -0.7 ? 'falling' : env.frontPhase < 0.22 && env.cover < 0.4 ? 'postfront' : 'steady';
        return [Math.floor(env.t / 1440), time, sky, wet, wind, glass, env.iced ? 'iced' : 'open'].join(',');
    }

    // He's said `text` in a talk now over: the next new talk brings something else.
    function remember(text) {
        const s = state();
        const i = WISDOM.indexOf(text);
        if (i !== -1) { s.tip = (i + 1) % WISDOM.length; return; }
        const list = s.told || (s.told = []);
        if (list.includes(text)) return;
        list.push(text);
        if (list.length > TOLD_KEPT) list.shift();
    }

    // The first time you meet: who he is, and fishing in a few words. The
    // last page is what he says over his menu.
    const INTRO = [
        "Well, hello there! Name's Nils. I've fished these waters longer than you've been alive. New to this? Let me give you the short version.",
        `Casting is easy. Get your pole out (press ${Game.controlHint('F', 'A')}) down here at the water, pick a spot with the ${Game.controlHint('arrow keys', 'stick')} and press ${Game.controlHint('Enter', 'A')}. Then wait. When a fish bites, a marker sweeps across a bar: strike with ${Game.controlHint('Space', 'A')} while it's in the green. Too soon or too late and it spits the hook.`,
        "Where you cast matters. Fish like cover: weeds, lily pads, rocks. Best of all are the edges, where the cover meets open water, and the drop-offs where it gets deep. Some kinds like it shallow, some deep.",
        "When you fish matters too. Dawn and dusk are best for most fish. Clouds, a little wind and weather coming in all help. A bright, calm noon is slow going.",
        `To choose a rig or gather bait, press ${Game.controlHint('T', 'Select')} while you're aiming. A bobber and worm for panfish, a jig for walleye, lures for pike and bass. Live bait runs out, so dig worms or net minnows. Or buy some from me.`,
        "Keep what the law allows and let the rest go. Keep your fish on the stringer and clean them into fillets when you like. Cook them over a fire and eat them to fill up and heal, or sell them to me. And don't fish one spot to death. Walk the shore.",
        "I move around, so I won't be at every shore. Hope to see you around. Now, what can I do for you?"
    ];

    /**
     * The first time you talk to him: his introduction, pages of what he
     * says (from then on you've met, and he comes and goes). Null after.
     */
    function intro() {
        const s = state();
        if (s.met) return null;
        s.met = true;
        s.today = {day: Game.Clock.day(), here: true, area: Game.Areas.fishingArea()};   // the day you meet him, he stays about
        return INTRO.slice();
    }

    const FAREWELLS = ['Hope to see you around.', 'Tight lines. Hope to see you around.', "Good luck out there. Maybe I'll see you around."];

    /** What he says as you go: he may not be at the next shore. */
    function farewell() {
        return FAREWELLS[Math.floor(Math.random() * FAREWELLS.length)];
    }

    /** What he says when you walk up (after the first time): a word about the hour and the weather. */
    function greeting() {
        const env = Game.Fishing.environment();
        if (env.thunder > 0.3) return 'Get that rod down, there\'s lightning about!';
        let hello = env.night > 0.7 ? "Couldn't sleep either, huh?"
            : env.low > 0.4 ? (env.morning ? "Mornin'. Best time of day, this." : "Evenin'. Here comes the bite.")
            : env.minutes < 12 * 60 ? "Mornin'." : 'Afternoon.';
        if (env.rain > 0.3 && Game.Weather.snow(env.t) > 0.5) hello += ' Bit of snow never hurt anybody.';
        else if (env.rain > 0.3) hello += " Wet one, isn't it?";
        else if (env.iced) hello += ' Cold enough for you?';
        return 'Well, look who it is! ' + hello + ' What can I do for you?';
    }

    // --- The shop ---

    // What he sells: live bait by the half dozen (leeches only when the water's
    // warm enough to find them), lures one at a time,
    // waders while you have none, coffee, and a sandwich.
    const STOCK = [
        {id: 'worm', bait: 'worm', qty: 6, price: 4, name: 'Worms (6)', desc: 'Fat nightcrawlers. Panfish, perch, bullheads: everything eats a worm.'},
        {id: 'leech', bait: 'leech', qty: 6, price: 9, name: 'Leeches (6)', desc: 'Ribbon leeches, a walleye and smallmouth favourite.'},
        {id: 'minnow', bait: 'minnow', qty: 6, price: 7, name: 'Minnows (6)', desc: 'Lively fatheads, for crappie, walleye and pike.'},
        {id: 'jig', lure: 'jig', price: 5, name: 'Jig', desc: 'A jig head and a soft plastic. Snags lose them; keep a few.'},
        {id: 'spinner', lure: 'spinner', price: 8, name: 'Spinner', desc: 'Flash and thump. Pike, bass and anything that hunts.'},
        {id: 'spoon', lure: 'spoon', price: 12, name: 'Spoon', desc: 'A wobbling spoon: pike, lake trout and salmon.'},
        {id: 'crankbait', lure: 'crankbait', price: 15, name: 'Crankbait', desc: 'Dives and wiggles like a baitfish: walleye, bass, pike, muskie.'},
        {id: 'topwater', lure: 'topwater', price: 18, name: 'Topwater plug', desc: 'For calm, warm evenings. Bass and pike blow up on it.'},
        {id: 'stringer', item: 'stringer', price: 8, name: 'Stringer', desc: 'Keep your whole catch together and review it for cleaning.'},
        {id: 'bedroll', item: 'bedroll', price: Game.Items.dataFor('bedroll').price, name: 'Sleeping Bag', desc: 'Roll it out to camp overnight, nap, or shelter from a storm.'},
        {id: 'waders', item: 'waders', price: 30, name: 'Waders', desc: 'His old chest waders. Walk the shallows and stay dry, but they\'re heavy going.'},
        {id: 'skinningKnife', item: 'skinningKnife', price: Game.Items.dataFor('skinningKnife').price, name: 'Skinning Knife', desc: 'Work a pelt into leather and fur. One knife lasts.'},
        {id: 'tipUp', item: 'tipUp', price: 12, name: 'Tip-up', desc: 'For the ice: set it with a minnow and watch for the flag. Pike and walleye love them.'},
        {id: 'thermos', item: 'thermos', price: 6, name: 'Thermos of coffee', desc: 'Hot and black. Takes the edge off being tired.'},
        {id: 'sandwich', item: 'sandwich', price: 5, name: 'Sandwich', desc: 'Ham and cheese on rye, from his cooler. Fills you up.'}
    ];

    /** Tip-ups the player has: in the pack, and set out on the ice. */
    function tipUpsOwned(inv) {
        const packed = inv ? inv.items.filter(it => it.effect === 'tipUp').reduce((n, it) => n + Game.Items.countOf(it), 0) : 0;
        return packed + Game.TipUps.out();
    }

    /** What's for sale now: each with {id, name, desc, price, ok, why, have} (have: how many you've got). */
    function stock() {
        const T = Game.Tackle;
        const water = Game.Fishing.environment().water.lake;
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const gold = Game.state.playerGold || 0;
        const out = [];
        for (const s of STOCK) {
            if (s.item === 'stringer' && Game.Fishing.hasStringer()) continue;
            if (s.item === 'bedroll' && inv?.items.some(it => it.effect === 'sleep')) continue;
            if (s.item === 'waders' && inv && inv.items.some(it => it.effect === 'waders')) continue;
            if (s.item === 'skinningKnife' && inv?.items.some(it => it.effect === 'skinningKnife')) continue;
            if (s.item === 'tipUp' && tipUpsOwned(inv) >= Game.TipUps.MAX_OUT) continue;
            let ok = true, why = '';
            if (s.bait === 'leech' && water < 50) { ok = false; why = 'none till the water warms'; }
            else if ((s.bait || s.lure) && !T.owned() && Game.Items.roomFor(inv,
                T.supply(s.bait ? 'bait' : 'lure', s.bait || s.lure)) < (s.qty || 1)) { ok = false; why = 'your pack is full'; }
            else if (s.item && Game.Items.roomFor(inv, Game.Items.dataFor(s.item)) < 1) { ok = false; why = 'your pack is full'; }
            else if (gold < s.price) { ok = false; why = 'not enough gold'; }
            const have = s.bait ? T.count('bait', s.bait) : s.lure ? T.count('lure', s.lure)
                : inv ? inv.items.filter(it => it.id === s.item).reduce((n, it) => n + Game.Items.countOf(it), 0) : 0;
            out.push({id: s.id, name: s.name, desc: s.desc, price: s.price, ok, why, have});
        }
        return out;
    }

    /** Buy `id` from his stock. Returns {ok, say}: what he says to it. */
    function buy(id, showNotice = true) {
        const s = STOCK.find(x => x.id === id);
        const row = stock().find(x => x.id === id);
        if (!s || !row) return {ok: false, say: "Don't have any of that."};
        if (!row.ok) {
            const say = row.why === 'not enough gold' ? "That's " + s.price + " gold, friend. Catch me something and we'll talk."
                : row.why === 'your pack is full' ? "You've no room to carry it." : 'Sorry, ' + row.why + '.';
            return {ok: false, say};
        }
        const T = Game.Tackle;
        if (s.bait) {
            T.change('bait', s.bait, s.qty);
        } else if (s.lure) {
            T.change('lure', s.lure, 1);
        } else {
            const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
            const data = JSON.parse(JSON.stringify(Game.Items.dataFor(s.item)));
            data.id = s.item;
            Game.Items.addToPack(inv, data);   // (onto a stack of the same, if there's one)
            if (showNotice) Game.Items.showNotice(data);
        }
        Game.state.playerGold -= s.price;
        addMessage('You buy ' + s.name.replace(/ \(\d+\)$/, '').toLowerCase() + ' from ' + NAME + ' for ' + s.price + ' gold.');
        const say = s.bait ? 'There you go, half a dozen. Keep them cool.'
            : s.lure ? 'Good choice. Try not to leave it in the rocks.'
            : s.item === 'thermos' ? 'Careful, it\'s hot.'
            : s.item === 'sandwich' ? 'Made it this morning. Ham and cheese, nothing fancy.'
            : s.item === 'stringer' ? 'Thread your catch on here. Clean it when you get home.'
            : s.item === 'bedroll' ? 'Find a spot by the water before dark.'
            : s.item === 'skinningKnife' ? 'Pick a pelt from your pack and put that blade to work.'
            : s.item === 'waders' ? 'Mind you don\'t go in over the top. They fill up quick.'
            : s.item === 'tipUp' ? 'Watch for the flag. When it\'s up, run!'
            : 'Take care of it. It\'s caught a lot of fish.';
        return {ok: true, say};
    }

    /** The fillets in your pack he'd buy: each {index (in the inventory), name, value}. */
    function sellable() {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        if (!inv) return [];
        return inv.items.map((it, index) => ({it, index}))
            .filter(e => e.it.id === 'fillets' && e.it.value > 0)
            .map(e => ({index: e.index, name: e.it.name, value: Math.round(e.it.value), species: e.it.species}));
    }

    /** Sell him the fillets at inventory `index`. Returns {ok, say, gold}. */
    function sell(index) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const item = inv && inv.items[index];
        if (!item || item.id !== 'fillets' || !(item.value > 0)) return {ok: false, say: "I only buy fish, friend."};
        const gold = Math.round(item.value);
        inv.items.splice(index, 1);
        Game.state.playerGold += gold;
        Game.stats.goldCollected += gold;
        addMessage('You sell ' + item.name.toLowerCase() + ' to ' + NAME + ' for ' + gold + ' gold. (Total: ' + Game.state.playerGold + ')');
        const kind = (Game.Fishing.BY_ID[item.species] || {}).name || 'fish';
        const good = Game.Fishing.BY_ID[item.species] && Game.Fishing.BY_ID[item.species].food >= 1.1;
        return {ok: true, gold, say: (good ? 'Oh, ' + kind.toLowerCase() + '! That\'s good eating. ' : 'Fair enough. ') + gold + ' gold it is.'};
    }

    return {NAME, LOOK, STOCK, WISDOM, ENOUGH, fresh, state, find, spotFor, arrive, bestNow, tips, moment, intro, farewell, greeting, INTRO, FAREWELLS, PRESENT_CHANCE, stock, buy, sellable, sell};
})();

// His coffee: drink it to feel less tired.
Game.Items.register('thermos', {
    kind: 'food', spawns: false, name: 'Thermos of Coffee', sprite: 'thermosOfCoffee', glyph: '!', color: 'brown', rarity: 'common', stack: 5,
    desc: 'Hot black coffee from Nils. Takes the edge off being tired.', effect: 'coffee'
});

// His sandwich: eat it to fill up (see the 'food' effect in Game.Hunger).
Game.Items.register('sandwich', {
    kind: 'food', spawns: false, name: 'Sandwich', sprite: 'sandwich', glyph: '%', color: 'yellow', rarity: 'common',
    desc: 'Ham and cheese on rye, from Nils\'s cooler. Fills you up.', effect: 'food', fill: 30, heal: 8
});

Game.Items.registerEffect('coffee', () => {
    const before = Game.Tiredness.level();
    Game.Tiredness.setLevel(before - 25, true);
    Game.MessageSystem.add(before >= 40 ? 'You drink the hot coffee. You feel more awake.' : 'You drink the hot coffee. Not bad at all.');
    return true;
});
