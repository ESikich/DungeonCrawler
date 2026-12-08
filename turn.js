/** =========================
 *  Turn: moving (or attacking by walking into something), and one player
 *  action and what follows it: the monsters' turn (Game.Monsters), their
 *  blows (Game.Combat), vision (Game.Vision), effects and the clock.
 *  ========================= */

Game.Turn = (function() {
    'use strict';

    const {inBounds} = Game.Util;
    const {add: addMessage} = Game.MessageSystem;

    // The turn under way: whether the player attacked (the monsters don't
    // strike back on that turn), whether they changed area (the monsters
    // there get no free hit on arrival), and their actions so far with a
    // speed boost.
    let playerAttacked = false;
    let changedArea = false;
    let speedActions = 0;

    // The moves asked for and not yet made, [{eid, toX, toY}], in order: the
    // player's, then the monsters' (see queueMove).
    let moves = [];

    /**
     * Move `eid` to (toX, toY) now: off the edge of an outdoor screen, an
     * attack on whatever blocks the way, or a step (the player picks up
     * what's there and arrives: stairs, a dungeon entrance...).
     */
    function move(eid, toX, toY) {
        const pos = Game.ECS.getComponent(eid, 'position');
        if (!pos) return;
        const isPlayer = eid === Game.world.playerEid;

        const stepX = Math.sign(toX - pos.x);
        const stepY = Math.sign(toY - pos.y);

        // Turn to face the way they're going: left or right (sprites face
        // right; the renderer mirrors -1), up or down (see renderEntityImage).
        const desc = Game.ECS.getComponent(eid, 'descriptor');
        if (desc && desc.facing) {
            if (stepX) desc.facing = stepX;
            if (stepX || stepY) desc.heading = stepX ? 'side' : stepY < 0 ? 'up' : 'down';
        }

        if (isPlayer && Game.Areas.outdoors() && Game.Areas.leaveOutdoors(toX, toY, stepX, stepY)) return;
        if (!inBounds(toX, toY)) {
            if (isPlayer) addMessage("Can't go that way!");
            return;
        }
        if (!Game.world.grid[toY][toX].walkable) return;
        const fromX = pos.x;
        const fromY = pos.y;

        const at = Game.ECS.getEntitiesAt(toX, toY);
        for (let i = 0; i < at.length; i++) {
            const tid = at[i];
            if (tid === eid) continue;
            // Someone to talk to (Old Nils at the shore): the player walking
            // into them talks; nobody walks through them.
            if (Game.ECS.getComponent(tid, 'npc')) {
                if (isPlayer) Game.Events.emit('npc.talked', {eid: tid, npc: Game.ECS.getComponent(tid, 'npc').id});
                return;
            }
            // Nobody walks into a campfire.
            if (Game.ECS.getComponent(tid, 'campfire')) {
                if (isPlayer) addMessage("That's hot! Better not walk into the fire.");
                return;
            }
            const blocker = Game.ECS.getComponent(tid, 'blocker');
            if (blocker && !blocker.passable) {
                const th = Game.ECS.getComponent(tid, 'health');
                if (th && th.hp > 0) {
                    Game.Combat.attack(eid, tid);
                    return;
                }
            }
        }

        pos.x = toX;
        pos.y = toY;

        if (isPlayer) {
            Game.Items.pickupAt(toX, toY);
            Game.Areas.arriveAt(toX, toY, fromX, fromY);
        }
    }

    /** Carry out the queued moves, in the order they were asked for. */
    function processMoves() {
        const queued = moves;
        moves = [];
        for (const m of queued) move(m.eid, m.toX, m.toY);
    }

    return {
        move,

        /** Ask for `eid` to move to (toX, toY): made in turn, by process() (see move). */
        queueMove(eid, toX, toY) {
            moves.push({eid, toX, toY});
        },

        /** The player attacked this turn. */
        noteAttack() {
            playerAttacked = true;
        },

        /** The player moved to another area (a dungeon floor, or back outside) this turn. */
        noteAreaChange() {
            changedArea = true;
        },

        /** A new game: no turn under way. */
        reset() {
            playerAttacked = false;
            changedArea = false;
            speedActions = 0;
            moves = [];
        },

        // One player action. With a speed boost the player acts twice
        // per turn: the first action returns true (the monsters wait),
        // the second runs the rest of the turn. Returns whether the
        // player gets another action before the monsters move.
        process() {
            playerAttacked = false;
            const playerEid = Game.world.playerEid;
            const pos = Game.ECS.getComponent(playerEid, 'position');
            const from = pos ? pos.x + ',' + pos.y : null;
            // The time since the last turn was spent resting; an exhausted
            // player may nod off and lose this action.
            Game.BodyHeat.update('rest');
            Game.Tiredness.update('rest');
            Game.Hunger.update('rest');
            if (Game.Tiredness.nodsOff(Game.Clock.minutesPerTurn())) moves = moves.filter(m => m.eid !== playerEid);
            processMoves();
            const moved = !!pos && pos.x + ',' + pos.y !== from;
            const activity = playerAttacked ? 'fight' : (moved ? 'walk' : 'rest');

            if (Game.Effects.has(Game.world.playerEid, 'speed')) {
                speedActions++;
                Game.Vision.updateAll();
                if (speedActions < 2) return true;
            }
            speedActions = 0;

            Game.Monsters.processAI();
            processMoves();
            Game.Vision.updateAll();

            if (!playerAttacked && !changedArea) {
                Game.Combat.enemyAttacks();
            }

            Game.Effects.tick(Game.world.playerEid);
            changedArea = false;
            Game.state.turnCount++;
            // A tired player is slower: their steps take longer. So is one in waders.
            Game.Clock.advance(Game.Clock.minutesPerTurn() * Game.Tiredness.stepFactor(activity) * Game.Waders.stepFactor(activity));
            Game.BodyHeat.afterTime(activity);
            Game.Tiredness.afterTime(activity, playerEid);
            Game.Hunger.afterTime(activity);
            Game.Weather.afterTurn();
            return false;
        }
    };
})();
