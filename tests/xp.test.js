// XP besides kills: landing and cleaning fish, and finding new places.
const {run, assert} = require('./harness');

function testXpFromFishingAndExploring() {
    const result = run(`
        (function() {
            const F = Game.Fishing, ECS = Game.ECS;
            const out = {};
            Game.Controller.initGame();
            const xp = () => Game.stats.totalXpGained;
            out.startXp = xp();   // the start screen isn't a discovery

            // Going into a dungeon: XP the first time, not again on the way back.
            Game.ECS.getComponent(Game.world.playerEid, 'progress').level = 5;   // a dungeon deep enough to go down
            let before = xp();
            Game.Dungeons.enter();
            out.floorXp = xp() - before;
            before = xp();
            const top = Game.state.floor;
            Game.Dungeons.descend();
            out.floorBelowXp = Game.state.floor !== top ? xp() - before : 'could not descend';
            Game.Dungeons.exit();
            before = xp();
            Game.Dungeons.enter();
            out.floorAgainXp = xp() - before;
            Game.Dungeons.exit();

            // Fishing: a pond to the east, down to the shore, and a fish that bites at once.
            const eid = Game.world.playerEid;
            const p = ECS.getComponent(eid, 'position');
            const inv = ECS.getComponent(eid, 'inventory');
            ECS.getEntitiesWith(['item', 'position']).forEach(e => ECS.destroyEntity(e));
            p.x = Math.max(4, Math.min(p.x, 16)); p.y = Math.max(4, Math.min(p.y, 10));
            const g = Game.world.grid;
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x - 3; x <= p.x + 3; x++) g[y][x] = Game.Tile.grass();
            for (let y = p.y - 3; y <= p.y + 3; y++) for (let x = p.x + 1; x <= p.x + 3; x++) g[y][x] = Game.Tile.water();
            Game.Places.save();
            inv.items.length = 0;
            inv.items.push(JSON.parse(JSON.stringify(Game.Items.dataFor('fishingPole'))));
            Game.state.timeMinutes = 12 * 60;
            Game.Weather.force = 0;
            before = xp();
            Game.Items.useInventoryItem(0);                 // down to the shore: a new place
            out.shoreXp = xp() - before;
            Game.Screens.reset('game');
            const seq = values => { let i = 0; return () => values[i++ % values.length]; };
            const water = F.startTarget();
            before = xp();
            const first = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            out.firstCatch = {caught: first.caught, xp: xp() - before};
            F.decide(first.catch, true);
            before = xp();
            const again = F.cast(water.x, water.y, seq([0.999, 0.0, 0.5, 0.5, 0.5, 0.5, 0.01]));
            out.againCatch = {caught: again.caught, xp: xp() - before};
            F.decide(again.catch, false);

            // Cleaning the one kept.
            before = xp();
            const cleaning = F.startCleaning();
            while (F.updateCleaning(cleaning, 10) !== 'done') {}
            out.cleanXp = xp() - before;
            return out;
        })()
    `);
    assert(result.startXp === 0, 'starting a game should give no XP: ' + JSON.stringify(result));
    assert(result.floorXp === 5 && result.floorAgainXp === 0, 'going into a dungeon gives XP once: ' + JSON.stringify(result));
    assert(result.floorBelowXp === 0, 'the floors below give no XP: ' + JSON.stringify(result));
    assert(result.shoreXp === 0, 'a fishing shore gives no XP: ' + JSON.stringify(result));
    assert(result.firstCatch.caught && result.againCatch.caught, 'both casts should land a fish: ' + JSON.stringify(result));
    assert(result.firstCatch.xp >= 5 && result.firstCatch.xp - result.againCatch.xp === 3,
        'a catch gives XP, with more for a new kind: ' + JSON.stringify(result));
    assert(result.againCatch.xp >= 2 && result.againCatch.xp < 12, 'a catch gives less than a big monster: ' + JSON.stringify(result));
    assert(result.cleanXp >= 1 && result.cleanXp <= 4, 'cleaning a fish gives a little XP: ' + JSON.stringify(result));
}

function testLevelUpFanfare() {
    // Levelling up out of a fight: the banner at once, with the new level and
    // what it gave. In a fight, not until the story gets to it.
    const result = run(`
        (function() {
            Game.Controller.initGame();
            const prog = Game.ECS.getComponent(Game.world.playerEid, 'progress');
            const F = Game.Fanfare;
            F.reset();
            const level = prog.level;
            Game.Combat.gainXP(prog.next - prog.xp);
            const banner = F.current();
            const shown = banner && {level: banner.level, gains: banner.gains, text: F.gainsText(banner.gains)};
            F.reset();
            return {level, now: prog.level, shown, expected: Game.Combat.levelGains(level + 1)};
        })();
    `);
    const show = JSON.stringify(result);
    assert(result.now === result.level + 1, 'enough XP should level up: ' + show);
    assert(result.shown && result.shown.level === result.now, 'levelling up should put up the banner with the new level: ' + show);
    assert(JSON.stringify(result.shown.gains) === JSON.stringify(result.expected), 'the banner should show what the level gave: ' + show);
    assert(/\+10 Max HP/.test(result.shown.text) && /Strength/.test(result.shown.text), 'the banner should spell out the gains: ' + show);
}

function testDungeonKillXPByEnemyLevel() {
    const result = run(`(() => {
        const ecs = Game.ECS;
        const monsters = Object.values(Game.Monsters.registry);
        const dragon = Game.Monsters.dataFor('dragon');
        const deep = Game.Monsters.scaleForFloor(dragon, -10);
        if (deep.xpValue.xp !== 43 || deep.health.maxHp !== 86 ||
            dragon.xpValue.xp !== 30 || dragon.health.maxHp !== 60) return 'depth scaling';
        for (const entryLevel of [1, 5, 10]) {
            Game.Controller.initGame();
            const hero = Game.world.playerEid, prog = ecs.getComponent(hero, 'progress');
            while (prog.level < entryLevel) Game.Combat.gainXP(prog.next - prog.xp);
            Game.Dungeons.enter();
            Game.Dungeons.exit();
            // Return stronger, and one point short of the following level.
            Game.Combat.gainXP(prog.next - prog.xp);
            Game.Combat.gainXP(prog.next - 1);
            const before = Game.stats.totalXpGained;
            Game.Dungeons.enter();
            if (before !== Game.stats.totalXpGained) return 'entry paid twice';
            for (let floor = 1; floor <= entryLevel; floor++) {
                const expected = new Map(monsters.map(m => [m.sprite, Game.Monsters.scaleForFloor(m, -floor).xpValue.xp]));
                const foes = [...ecs.getEntitiesWith(['ai'])];
                if (entryLevel === 5) foes.reverse(); // Dragon first on the final floor.
                for (const eid of foes) {
                    const xp = expected.get(ecs.getComponent(eid, 'descriptor').sprite);
                    const previous = Game.stats.totalXpGained;
                    Game.Combat.kill(eid, hero);
                    if (Game.stats.totalXpGained - previous !== xp) return 'variable kill reward';
                }
                if (floor < entryLevel) {
                    Object.assign(ecs.getComponent(hero, 'position'), Game.Dungeons.downStairs());
                    Game.Dungeons.descend();
                }
            }
        }
        return true;
    })()`);
    assert(result === true, 'kill XP should follow enemy depth across entry levels, revisits and kill orders: ' + result);
}

module.exports = {testXpFromFishingAndExploring, testLevelUpFanfare, testDungeonKillXPByEnemyLevel};
