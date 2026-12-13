// Bubba keeps one forest camp at a time. The first camp waits until the
// player talks to him. Later visits share one presence roll per game day.
Game.Bubba = (() => {
    'use strict';
    const NAME = 'Bubba';
    const LOOK = {sprite: 'bubba', portrait: 'bubbaPortrait', glyph: 'B', color: 'tan'};
    const I = Game.Items;
    const knife = I.dataFor('skinningKnife');
    const furPrice = 3;
    const recipe = {leather: 3, fur: 2};
    const state = () => Game.state.bubba || (Game.state.bubba = {met: false, camp: null, day: null});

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

    function arrive(direction, rng = Math.random) {
        if (Game.Areas.where() !== 'forest') return;
        const s = state(), key = Game.Areas.placeKey(), day = Game.Clock.day();
        if (!s.met && !s.camp) s.camp = key;
        if (s.met && s.day !== day) {
            s.camp = rng() < 1 / 3 ? key : null;
            s.day = day;
        }
        const ecs = Game.ECS;
        const existing = ecs.getEntitiesWith(['npc']).find(eid => ecs.getComponent(eid, 'npc').id === 'bubba');
        if (key !== s.camp) {
            if (existing !== undefined) ecs.destroyEntity(existing);
            return;
        }
        if (existing !== undefined && ecs.getComponent(existing, 'npc').campPlaced) return existing;
        const player = ecs.getComponent(Game.world.playerEid, 'position');
        const spot = campSpot(player, direction);
        const eid = existing ?? ecs.createEntity();
        ecs.addComponent(eid, 'position', spot);
        ecs.addComponent(eid, 'npc', {id: 'bubba', campPlaced: true});
        ecs.addComponent(eid, 'descriptor', {name: NAME, ...LOOK});
        ecs.addComponent(eid, 'blocker', {passable: true});
        Game.MessageSystem.add('A man in a bush hat looks up from his leatherwork.');
        return eid;
    }
    Game.Events.on('world.slid', e => {
        const eid = arrive(e.direction);
        if (eid !== undefined && !state().introduced) Game.Events.emit('npc.talked', {eid, npc: 'bubba', direction: e.direction});
    });

    function nearby() {
        if (Game.Areas.where() !== 'forest') return;
        const ecs = Game.ECS;
        const player = ecs.getComponent(Game.world.playerEid, 'position');
        return ecs.getEntitiesWith(['npc', 'position']).find(eid => {
            const pos = ecs.getComponent(eid, 'position');
            return ecs.getComponent(eid, 'npc').id === 'bubba' &&
                Math.abs(pos.x - player.x) + Math.abs(pos.y - player.y) <= 1;
        });
    }

    function greeting() {
        const s = state();
        const first = !s.met;
        s.met = true;
        s.day = Game.Clock.day();
        return first ? "Anyway, if you bring me leather and fur, I can fit you for armor. Need a skinning knife?"
            : "Good to see you. What can I do for you?";
    }

    function introduction(direction) {
        const s = state();
        if (s.introduced) return null;
        s.introduced = true;
        const heading = direction && (direction.x ? (direction.x > 0 ? 'east' : 'west')
            : direction.y > 0 ? 'south' : direction.y < 0 ? 'north' : null);
        return [
            heading ? "I'm Bubba. Passing through? You're headed " + heading + ". Keep going that way through the trees and you'll come out on the " + heading + " side of this patch."
                : "I'm Bubba. Passing through? Whichever side of the woods you leave by, that's where you'll come out on your map.",
            heading ? "Same rule all the way in. If you enter another thicket, leave it on the " + heading + " side. You'll be back in this patch, just past the thicket. Keep heading " + heading + " to cross the rest."
                : "Same rule all the way in. Cross a thicket inside this one and you'll come out in this patch, just past that thicket. Then carry on across this patch.",
            "Each patch fits in one square on the map outside it. The deeper you go, the less ground each step covers. Time passes at the same pace.",
            "If the weather turns, head for thicker cover. Less rain gets through, and the trees break the wind. That's where I'd try to get a fire going.",
            "Keep an eye on the brush after sundown. Bobcats like the thick woods. If one comes after you, run. You can always come back in daylight."
        ];
    }

    const menu = [
        {id: 'lesson', name: 'How do I work a pelt?'},
        {id: 'knife', name: 'Buy a skinning knife (' + knife.price + ' gold)'},
        {id: 'armor', name: 'Make leather armor (' + recipe.leather + ' leather, ' + recipe.fur + ' fur)'},
        {id: 'fur', name: 'Sell fur (' + furPrice + ' gold each)'},
        {id: 'bye', name: 'Leave camp'}
    ];

    function trade(id) {
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        const material = key => I.dataFor(key).name;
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
    return {NAME, LOOK, menu, greeting, introduction, trade, arrive, nearby};
})();
