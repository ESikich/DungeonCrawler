/** =========================
 *  Turn: moving (or starting a battle by walking into a monster), and one
 *  player action and what follows it: the monsters' turn (Game.Monsters),
 *  a battle if one reaches the player (Game.Battle), vision (Game.Vision),
 *  effects and the clock.
 *  ========================= */

Game.Turn = (function() {
    'use strict';

    const {inBounds} = Game.Util;
    const {Tile} = Game;
    const ICE_PLUNGE = 25;   // body heat lost falling through the ice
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
     * Move `eid` to (toX, toY) now: off the edge of an outdoor screen, a
     * battle if the player and a monster walk into each other, or a step (the player picks up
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
        const fromX = pos.x;
        const fromY = pos.y;
        const dest = Game.world.grid[toY][toX];
        if (!Tile.canWalk(dest)) {
            // Out in deep water (the ice went out under them): swim for it.
            const here = Game.world.grid[fromY][fromX];
            const swimming = Tile.isWater(here) && !Tile.canWalk(here);
            if (!swimming || !Tile.isWater(dest) || (dest.features && dest.features.includes('rock'))) {
                if (isPlayer && Tile.isIce(dest)) addMessage('The ice is too thin to hold you there.');
                return;
            }
        }

        const at = Game.ECS.getEntitiesAt(toX, toY);
        for (let i = 0; i < at.length; i++) {
            const tid = at[i];
            if (tid === eid) continue;
            const npc = Game.ECS.getComponent(tid, 'npc');
            if (npc) {
                if (isPlayer && npc.id === 'luna') continue;
                if (isPlayer) Game.Events.emit('npc.talked', {eid: tid, npc: npc.id});
                return;
            }
            // Walking into a tip-up tends it (Game.TipUps); nobody walks over one.
            if (Game.ECS.getComponent(tid, 'tipUp')) {
                if (isPlayer) Game.TipUps.bump(tid);
                return;
            }
            // Nobody walks into a campfire.
            if (Game.ECS.getComponent(tid, 'campfire')) {
                if (isPlayer) addMessage("That's hot! Better not walk into the fire.");
                return;
            }
            // The player and a monster walking into each other fight it out
            // (Game.Battle); monsters only bump into each other.
            const blocker = Game.ECS.getComponent(tid, 'blocker');
            if (blocker && !blocker.passable) {
                const th = Game.ECS.getComponent(tid, 'health');
                if (th && th.hp > 0) {
                    if (isPlayer) Game.Battle.begin(tid, 'player');
                    // Resolve monster contact after all monsters have taken their step.
                    // engageAdjacent then sees the complete group for the opening round.
                    return;
                }
            }
        }

        pos.x = toX;
        pos.y = toY;

        if (isPlayer) {
            Game.Items.pickupAt(toX, toY);
            Game.Areas.arriveAt(toX, toY, fromX, fromY);
            if (Math.random() < Game.Ice.breakChance(Game.Ice.onTile(dest) || Game.Ice.SAFE)) breakThrough(dest);
        }
    }

    // Thin ice gave way under the player: in the shallows, a bootful of
    // icy water (none in waders); out deeper, a plunge.
    function breakThrough(tile) {
        if (tile.walkable) {
            if (Game.Waders.worn()) {
                addMessage('The thin ice cracks under your waders. Good thing you have them on.');
                return;
            }
            addMessage('The thin ice cracks under you, and you are standing in icy water!');
            Game.BodyHeat.update('rest');
            Game.BodyHeat.setWet(Math.max(Game.BodyHeat.wet(), Game.BodyHeat.WET.wading));
            return;
        }
        addMessage('CRACK! The ice gives way and you plunge into the freezing water! You haul yourself out, soaked.');
        Game.BodyHeat.update('rest');
        Game.BodyHeat.setWet(100);
        Game.BodyHeat.setLevel(Game.BodyHeat.level() - ICE_PLUNGE);
    }

    /**
     * Time passes after one player action, `activity` ('walk', 'rest' or
     * 'fight'): effects count down, and the clock, body heat, tiredness,
     * hunger and the weather move on.
     */
    function passTime(activity) {
        const playerEid = Game.world.playerEid;
        Game.Effects.tick(playerEid);
        Game.state.turnCount++;
        // A tired player is slower: their steps take longer. So is one in waders.
        Game.Clock.advance(Game.Clock.turnMinutes(activity));
        Game.BodyHeat.afterTime(activity);
        Game.Tiredness.afterTime(activity, playerEid);
        Game.Hunger.afterTime(activity);
        Game.Weather.afterTurn();
    }

    // The time since the last turn was spent resting.
    function restedSince() {
        Game.BodyHeat.update('rest');
        Game.Tiredness.update('rest');
        Game.Hunger.update('rest');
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
            Game.Frame?.invalidate();
            playerAttacked = false;
            const playerEid = Game.world.playerEid;
            const pos = Game.ECS.getComponent(playerEid, 'position');
            const from = pos ? pos.x + ',' + pos.y : null;
            // An exhausted player may nod off and lose this action.
            Game.Monsters.updateWildlife();
            restedSince();
            const intended = moves.some(m => m.eid === playerEid) ? 'walk' : 'rest';
            if (Game.Tiredness.nodsOff(Game.Clock.minutesPerTurn(intended))) moves = moves.filter(m => m.eid !== playerEid);
            processMoves();
            const moved = !!pos && pos.x + ',' + pos.y !== from;
            // Resolve the player's approach before monsters get their steps.
            if (moved && !changedArea && !Game.Battle.current()) Game.Battle.engageAdjacent('player');
            if (Game.Battle.current()) {
                speedActions = 0;
                moves = [];
                // What the player sees from where they stepped (the world
                // shows again when the battle ends, lit from here).
                Game.Vision.updateAll();
                return false;
            }
            const activity = playerAttacked ? 'fight' : (moved ? 'walk' : 'rest');

            if (Game.Effects.has(Game.world.playerEid, 'speed')) {
                speedActions++;
                Game.Vision.updateAll();
                if (speedActions < 2) return true;
            }
            speedActions = 0;

            if (changedArea) Game.Monsters.updateWildlife();
            Game.Monsters.processAI();
            processMoves();
            Game.Vision.updateAll();

            // Awake monsters next to the player start a battle (one that
            // walked into them already has).
            if (!playerAttacked && !changedArea) Game.Battle.engageAdjacent('foes');

            changedArea = false;
            passTime(activity);
            Game.Monsters.updateWildlife();
            return false;
        },

        /**
         * The monsters take a turn while the player can't act (collapsed
         * asleep, see Game.Camp.stirWhileCollapsed): they move, and awake
         * ones that reach the player start a battle, striking first.
         * Returns whether a battle started.
         */
        monstersAct() {
            Game.Monsters.updateWildlife();
            Game.Monsters.processAI();
            processMoves();
            Game.Vision.updateAll();
            Game.Battle.engageAdjacent('foes');
            return !!Game.Battle.current();
        },

        /**
         * A round of a battle (Game.Battle) passes: a turn of fighting; or,
         * asleep (collapsed), a turn's sleep, waking once its time is up.
         */
        battleRound() {
            const sleep = Game.state.sleep;
            if (sleep) {
                Game.Effects.tick(Game.world.playerEid);
                Game.state.turnCount++;
                Game.Clock.advance(Math.max(1, Game.Clock.minutesPerTurn('rest')));
                Game.Tiredness.restWhileSleeping(sleep);
                Game.Hunger.whileSleeping(sleep);
                Game.BodyHeat.whileSleeping(sleep);
                if (Game.Clock.totalMinutes() >= sleep.to) {
                    Game.Clock.wake();
                    addMessage('You wake with a start, in the middle of a fight!');
                }
                return;
            }
            restedSince();
            passTime('fight');
        }
    };
})();
