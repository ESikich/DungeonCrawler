const {run, assert} = require('./harness');

function testBubba() {
    const result = run(`(() => {
        Game.Controller.initGame();
        const player = Game.world.playerEid;
        const pos = Game.ECS.getComponent(player, 'position');
        const inv = Game.ECS.getComponent(player, 'inventory');
        const npcs = () => Game.ECS.getEntitiesWith(['npc']).filter(id => Game.ECS.getComponent(id, 'npc').id === 'bubba');
        const press = key => Game.Screens.input(key, {key, preventDefault() {}});
        const realNow = Date.now;
        let now = realNow() + 1000000;
        Date.now = () => now;
        try {
            Object.assign(pos, {x: 8, y: 8});
            Game.world.grid[8][9] = Game.Tile.grass();
            Game.world.grid[8][10] = Game.Tile.tree();
            Game.Keys.press('d', {});
            press('d');
            now += Game.Walk.STEP_MS;
            Game.Screens.update(0);
            const heldAtEdge = pos.x === 9 && Game.Areas.depth() === 0;
            now += 500;
            Game.Screens.update(0);
            if (Game.Screens.name() !== 'bubba' || Game.Screens.top().mode !== 'intro') return {heldAtEdge};
            press('Enter');
            if (!Game.Screens.top().say.includes('leave it on the east side')) return {heldAtEdge};
            for (let i = 1; i < Game.Screens.top().pages.length; i++) press('Enter');
            if (Game.Screens.top().mode !== 'menu') return {heldAtEdge};
            press('Escape');
            const firstSpot = Game.ECS.getComponent(npcs()[0], 'position');
            const camp = {...firstSpot};
            const entrance = {...pos};
            const first = Game.Areas.depth() === 1 && npcs().length === 1 &&
                Math.abs(camp.x - pos.x) <= 1 && Math.abs(camp.y - pos.y) <= 1 &&
                !(camp.x === pos.x + 1 && camp.y === pos.y);
            const grid = Game.world.grid;
            Game.Turn.move(player, camp.x, camp.y);
            if (Game.Screens.name() !== 'game' || pos.x !== camp.x || pos.y !== camp.y) return {first};
            press('f');
            if (Game.Screens.name() !== 'bubba' || Game.Screens.top().mode !== 'menu') return {first};
            press('Escape');
            Game.Turn.move(player, entrance.x, entrance.y);
            if (firstSpot.x !== camp.x || firstSpot.y !== camp.y) return {first};
            grid[pos.y][pos.x + 1] = Game.Tile.tree();
            now += Game.Slide.DURATION_MS + 30;
            Game.Screens.update(0);
            const pausedAgain = Game.Areas.depth() === 1;
            Game.Keys.release('d');
            Game.Keys.press('d', {});
            press('d');
            now += 449;
            Game.Screens.update(0);
            if (Game.Areas.depth() !== 1) return {pausedAgain};
            now++;
            Game.Screens.update(0);
            const deliberate = Game.Areas.depth() === 2 && npcs().length === 0;
            Game.Turn.move(player, -1, pos.y);
            if (npcs().length !== 1) return {first, deliberate};
            const npc = Game.ECS.getComponent(npcs()[0], 'position');
            if (npc.x !== camp.x || npc.y !== camp.y) return {first, deliberate};
            Game.Turn.move(player, npc.x, npc.y);
            press('Enter');
            const talking = Game.Screens.name() === 'bubba';
            Game.state.playerGold = 18;
            press('2');
            const bought = Game.state.playerGold === 0 && inv.items.some(it => it.effect === 'skinningKnife');
            for (const id of ['leather','fur']) Game.Items.addToPack(inv, {...Game.Items.dataFor(id), count: 3});
            press('4');
            const sold = Game.state.playerGold === 3;
            press('3');
            press('Escape');
            const armor = inv.items.findIndex(it => it.armor);
            const protectedHero = armor >= 0 && Game.Items.useInventoryItem(armor) && Game.Effects.takeHit(player, 10) === 7;
            Game.state.day++;
            Game.Bubba.arrive({x:1,y:0}, () => 0.9);
            Game.Bubba.arrive({x:1,y:0}, () => 0);
            const absent = npcs().length === 0;
            Game.state.day++;
            Game.Bubba.arrive({x:1,y:0}, () => 0.32);
            return {heldAtEdge, first, pausedAgain, deliberate, talking, bought, sold, protectedHero, absent, returned: npcs().length === 1};
        } finally {
            Game.Keys.releaseAll();
            Date.now = realNow;
            Game.Controller.initGame();
        }
    })()`);
    assert(Object.keys(result).length === 10 && Object.values(result).every(Boolean),
        'forest input, encounter, workshop and daily presence: ' + JSON.stringify(result));
}

module.exports = {testBubba};
