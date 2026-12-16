/** =========================
 *  Thunderbolts: where lightning lands, and what it does to the player.
 *  =========================
 *
 *  In a storm, outdoors, the sky flickers with lightning (Game.Lightning).
 *  A close strike lands on a square of the area the player is in, every
 *  square as likely as any other, and it hits the player if
 *
 *    - it lands on the player's square, or
 *    - it lands on a tree next to the player (a tree is the tallest thing
 *      about, and draws it; standing beside one in a storm is asking for it), or
 *    - it lands on water and the player is standing in water within
 *      WATER_REACH tiles of it (the shock carries through the water),
 *
 *  unless the player is in the bedroll in the forest (Game.Camp.bedrollShelters:
 *  sheltering, asleep or napping, any level in), which keeps it off. Out on
 *  the overworld or at a shore, the bedroll is no help. A hit leaves the
 *  player on 1 health (it never kills) and exhausted.
 *
 *  Game.Controller.updateSky calls update() every frame, in a game; a
 *  strike only hits while the game is under way (not with a menu open).
 *  ========================= */

Game.Thunderbolts = (function() {
    'use strict';
    const {Tile} = Game;
    const {add: addMessage} = Game.MessageSystem;

    const WATER_REACH = 8;     // tiles: a strike on water reaches anyone in the water this close
    const EXHAUSTED = 90;      // tiredness a hit leaves you at, at least (exhausted: see Game.Tiredness)

    const tileAt = (x, y) => {
        const row = Game.world.grid && Game.world.grid[y];
        return row ? row[x] : null;
    };

    /** A square of the area, at random (with Game.Lightning's random, so tests can steer it). */
    function randomSquare() {
        const grid = Game.world.grid;
        if (!grid || !grid.length) return null;
        const random = Game.Lightning.random;
        const y = Math.floor(random() * grid.length);
        return {x: Math.floor(random() * grid[y].length), y};
    }

    /** Whether a strike landing on (x, y) hits the player; see the top of the file. */
    function hitsPlayer(x, y) {
        if (Game.Creative.enabled) return false;
        const eid = Game.world.playerEid;
        const pos = eid && Game.ECS.getComponent(eid, 'position');
        if (!pos || Game.Camp.bedrollShelters()) return false;
        const struck = tileAt(x, y);
        const steps = Math.max(Math.abs(pos.x - x), Math.abs(pos.y - y));
        if (steps === 0) return true;
        if (struck && struck.kind === 'tree' && steps === 1) return true;
        if (Tile.isWater(struck) && Tile.isWater(tileAt(pos.x, pos.y)) && Math.hypot(pos.x - x, pos.y - y) <= WATER_REACH) return true;
        return false;
    }

    /** The player is struck: down to 1 health, and exhausted. */
    function strikePlayer() {
        const eid = Game.world.playerEid;
        const hp = Game.ECS.getComponent(eid, 'health');
        if (hp && hp.hp > 1) hp.hp = 1;
        addMessage('LIGHTNING! The bolt knocks you flat. You can barely stand.');
        Game.Tiredness.setLevel(Math.max(Game.Tiredness.level(), EXHAUSTED));
    }

    return {
        WATER_REACH, EXHAUSTED,
        hitsPlayer,

        /**
         * A strike lands on (x, y): it hits the player if it should (see the
         * top of the file). Returns whether it did.
         */
        land(x, y) {
            if (!hitsPlayer(x, y)) return false;
            strikePlayer();
            return true;
        },

        /**
         * Call every frame, in a game, with animation seconds; `inPlay`:
         * whether the game is under way (no menu over it), so a strike can hit.
         */
        update(seconds, inPlay) {
            const outdoors = Game.Areas.outdoors();
            if (!outdoors && Game.Areas.where() !== 'cottage') return;
            const strike = Game.Lightning.update(seconds, Game.Weather.sky().storm);
            if (!outdoors || !strike || !strike.close) return;
            strike.tile = randomSquare();
            if (strike.tile && inPlay) this.land(strike.tile.x, strike.tile.y);
        }
    };
})();
