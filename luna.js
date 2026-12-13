// Luna keeps one forest camp at a time. The first camp waits until the
// player talks to her. After that, roll on a new day or a deeper descent.
Game.Luna = (() => {
    'use strict';
    const NAME = 'Luna';
    const passPrice = 30;
    const passMenu = [
        {id: 'pass', name: 'Buy a forest pass (' + passPrice + ' gold)'},
        {id: 'bye', name: 'Come back later'}
    ];
    function checkPass() {
        if (Game.state.forestPass) return true;
        Game.Events.emit('npc.talked', {npc: 'luna', boundary: true});
        return false;
    }
    const LOOK = {sprite: 'luna', portrait: 'lunaPortrait', glyph: 'L', color: 'olive'};
    const I = Game.Items;
    const knife = I.dataFor('skinningKnife');
    const furPrice = 3;
    const recipe = {leather: 3, fur: 2};
    const torchPelts = ['bearPelt', 'wolfPelt', 'coyotePelt', 'bobcatPelt'].map(id => I.dataFor(id).name);
    const state = () => Game.state.luna || (Game.state.luna = {met: false, camp: null, day: null});

    function campSpot(p, direction) {
        const grid = Game.world.grid;
        const side = {x: -direction.y, y: direction.x};
        const spots = [];
        for (const forward of [0, 1]) {
            for (const sign of [1, -1]) {
                const x = p.x + direction.x * forward + side.x * sign;
                const y = p.y + direction.y * forward + side.y * sign;
                if (grid[y]?.[x] && !Game.ECS.getEntitiesAt(x, y).length) spots.push({x, y});
            }
        }
        const ground = spots.find(({x, y}) => grid[y][x].walkable && !Game.Tile.isWater(grid[y][x]));
        if (ground) return ground;
        const clearing = spots.find(({x, y}) => grid[y][x].kind === 'tree');
        if (clearing) {
            grid[clearing.y][clearing.x] = Game.Tile.darkGrass();
            return clearing;
        }
        // At a narrow landing the entrance itself is always passable.
        return {x: p.x, y: p.y};
    }

    function arrive(direction, rng = Math.random, deeper = false) {
        if (Game.Areas.where() !== 'forest') return;
        const s = state(), key = Game.Areas.placeKey(), day = Game.Clock.day();
        if (!s.met && !s.camp) s.camp = key;
        if (s.met && s.day !== day) {
            s.camp = rng() < 1 / 3 ? key : null;
            s.day = day;
        } else if (s.met && deeper && s.camp !== key && rng() < 1 / 3) {
            s.camp = key;
        }
        const ecs = Game.ECS;
        const existing = ecs.getEntitiesWith(['npc']).find(eid => ecs.getComponent(eid, 'npc').id === 'luna');
        if (key !== s.camp) {
            if (existing !== undefined) ecs.destroyEntity(existing);
            return;
        }
        if (existing !== undefined && ecs.getComponent(existing, 'npc').campPlaced) return existing;
        const player = ecs.getComponent(Game.world.playerEid, 'position');
        const spot = campSpot(player, direction);
        const eid = existing ?? ecs.createEntity();
        ecs.addComponent(eid, 'position', spot);
        ecs.addComponent(eid, 'npc', {id: 'luna', campPlaced: true});
        ecs.addComponent(eid, 'descriptor', {name: NAME, ...LOOK});
        ecs.addComponent(eid, 'blocker', {passable: true});
        Game.MessageSystem.add('Luna sets down her leatherwork and waves you over.');
        return eid;
    }
    Game.Events.on('world.slid', e => {
        const eid = arrive(e.direction, Math.random, e.deeperForest);
        if (eid !== undefined && !state().introduced) Game.Events.emit('npc.talked', {eid, npc: 'luna', direction: e.direction});
    });

    function nearby() {
        if (Game.Areas.where() !== 'forest') return;
        const ecs = Game.ECS;
        const player = ecs.getComponent(Game.world.playerEid, 'position');
        return ecs.getEntitiesWith(['npc', 'position']).find(eid => {
            const pos = ecs.getComponent(eid, 'position');
            return ecs.getComponent(eid, 'npc').id === 'luna' &&
                Math.abs(pos.x - player.x) + Math.abs(pos.y - player.y) <= 1;
        });
    }

    function greeting() {
        const s = state();
        const first = !s.met;
        s.met = true;
        s.day = Game.Clock.day();
        return first ? "Bring me four whole pelts. One bear, one wolf, one coyote, one bobcat. I'll give you a trail torch for the lot."
            : "Good to see you. What can I do for you?";
    }

    function introduction(direction) {
        const s = state();
        if (s.introduced) return null;
        s.introduced = true;
        const heading = direction && (direction.x ? (direction.x > 0 ? 'east' : 'west')
            : direction.y > 0 ? 'south' : direction.y < 0 ? 'north' : null);
        return [
            "All right. Before you head on, take a look back at the gap you came through. Can you pick it out? Gets harder about ten steps in.",
            heading ? "You're headed " + heading + ". This whole patch is one square on your map. Cross it and leave it on the " + heading + " side. You'll come out one square " + heading + " of those trees."
                : "This whole patch is one square on your map. Pick a heading and cross the patch. The side you leave by is the side you'll come out on.",
            "Same thing happens every time you go deeper. Walk into a thicket and it opens up around you. Cross it, and you're back in the patch you just left, on the far side of that thicket. Keep going.",
            "My wife and I carry a trail torch even on trails we know. I want you to have one too. Take a wrong turn near sundown and you'll still be looking for the way out when the wolves find you.",
            "The torch marks where you came in, even in the thickest patch. Lose your bearings, look for that flame. It'll get you back to the way you know."
        ];
    }

    const menu = [
        {id: 'lesson', name: 'How do I work a pelt?'},
        {id: 'knife', name: 'Buy a skinning knife (' + knife.price + ' gold)'},
        {id: 'armor', name: 'Make leather armor (' + recipe.leather + ' leather, ' + recipe.fur + ' fur)'},
        {id: 'fur', name: 'Sell fur (' + furPrice + ' gold each)'},
        {id: 'torch', name: 'Trade pelts for a trail torch'},
        {id: 'bye', name: 'Leave camp'}
    ];

    function trade(id) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const material = key => I.dataFor(key).name;
        if (id === 'pass') {
            if (Game.state.forestPass) return "You're already signed in. Your pass is good whenever you come back.";
            if (Game.state.playerGold < passPrice) return "It's " + passPrice + " gold for the pass. Come see me when you've got it. I'll be here.";
            Game.state.playerGold -= passPrice;
            Game.state.forestPass = true;
            return "Here's your pass. You're welcome in the woods anytime. Do me a favor and get a trail torch before you go too deep. Bring me one whole pelt each from a bear, a wolf, a coyote and a bobcat, and I'll give you one.";
        }
        if (id === 'torch') {
            const s = state();
            if (s.trailTorch) return "You've got the torch. Look for its light where you came into the trees.";
            const pelts = torchPelts.map(name => inv.items.find(it => it.effect === 'pelt' && it.name === name));
            const missing = torchPelts.filter((name, i) => !pelts[i]);
            if (missing.length) {
                const hides = missing.map(name => 'a ' + name.toLowerCase());
                return "The torch marks the way back. I still need " + new Intl.ListFormat('en').format(hides) + ". Bring them whole.";
            }
            for (const pelt of pelts) I.takeOne(inv, inv.items.indexOf(pelt));
            s.trailTorch = true;
            return "Fine hides. Here's your trail torch. Each time you push into the trees, its light marks the spot you came in.";
        }
        if (id === 'knife') {
            if (inv.items.some(it => it.effect === 'skinningKnife')) return "The knife you've got will do the job.";
            if (Game.state.playerGold < knife.price) return "I can sell you one for " + knife.price + " gold. Come back when you've got it.";
            if (!I.addToPack(inv, knife)) return "Your pack looks full. Got room for a knife?";
            Game.state.playerGold -= knife.price;
            return "Here you go. Next time you get a pelt, select it in your pack to use the knife.";
        }
        if (id === 'fur') {
            const i = inv.items.findIndex(it => it.name === material('fur'));
            if (i < 0) return "I'm buying loose fur. If you've got a whole pelt, work it with your knife first.";
            I.takeOne(inv, i);
            Game.state.playerGold += furPrice;
            return "I'll use that for lining. Here's your " + furPrice + " gold.";
        }
        if (id === 'armor') {
            // Work on a copy of the material stacks. Commit only when the
            // finished armor fits, including slots freed by the recipe.
            const pack = {...inv, items: inv.items.map(it => it.effect === 'material' ? {...it} : it)};
            for (const [key, count] of Object.entries(recipe)) {
                for (let n = 0; n < count; n++) {
                    const i = pack.items.findIndex(it => it.name === material(key));
                    if (i < 0) return "I'll need three pieces of leather and two bundles of fur to make you a vest.";
                    I.takeOne(pack, i);
                }
            }
            if (!I.addToPack(pack, I.dataFor('leatherArmor'))) return "That vest takes up some room. Clear a spot in your pack and I'll make it.";
            inv.items = pack.items;
            return "Try that on. I left you room across the shoulders.";
        }
        return "Select a pelt in your pack while you're carrying a skinning knife. Each pelt gives you a piece of leather and a bundle of fur. I use both for armor.";
    }
    return {NAME, LOOK, menu, passMenu, passPrice, checkPass, greeting, introduction, trade, arrive, nearby};
})();
