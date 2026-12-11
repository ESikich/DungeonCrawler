Game.Cottage = (() => {
    const key = 'house:start';

    const retention = 0.5 ** (1/120); // Half the indoor/outdoor difference disappears in two hours.
    const hearthRise = 0.16; // Heat added by a lit hearth, in °F per game minute.
    const burnMinutes = 60;

    const maxSolarGain = 8; // Fahrenheit degrees added to the equilibrium temperature under a high, clear sun.

    function sunlitTarget(minute) {
        const day = Math.floor(minute / Game.Clock.MINUTES_PER_DAY);
        const localMinute = minute - day * Game.Clock.MINUTES_PER_DAY;
        const sun = Game.Astro.sun(Game.Astro.toUTC(day,localMinute));
        const height = Math.max(0,Math.sin(sun.altitude*Math.PI/180));
        const weather = Game.Weather.conditions(minute);
        const cover = Game.Weather.forced() ? Game.Weather.cover(minute) : weather.cover;
        return weather.temp + maxSolarGain*height*(1-0.85*cover);
    }

    function homeRecord() {
        return Game.Places.get(key) || Game.Places.add(key,{layout:generateCottage(Game.world.overworldSeed,{requireFireplace:true})});
    }

    function initialClimate(minute, hearth) {
        const temp = Game.Weather.conditions(minute).temp;
        const lit = !!hearth && Math.round(temp) < 60;
        return {at:minute,temp,lit,burnUntil:lit ? minute+burnMinutes : 0};
    }

    function climate(t = Game.Clock.totalMinutes()) {
        const home = homeRecord();
        const now = Game.Clock.totalMinutes();
        const minute = Math.min(now,Math.floor(t));
        if (home.hearth === undefined) {
            home.hearth = home.layout.furniture.find(([name])=>name==='wall-fireplace' || name==='fireplace') || null;
        }
        if (!home.climate || now < home.climate.at) {
            home.previousClimate = null;
            home.climate = initialClimate(minute,home.hearth);
        }
        const current = home.climate;
        if (minute === current.at) return current;
        // Body heat can sample earlier minutes of the last turn after the HUD has drawn it.
        const past = minute < current.at;
        let start = current;
        if (past) {
            start = home.previousClimate;
            if (!start || minute < start.at) {
                return initialClimate(minute,home.hearth);
            }
        }
        let {temp,lit} = start;
        let burnUntil = start.burnUntil ?? (lit ? start.at+burnMinutes : 0);
        let target;
        for (let m = start.at; m < minute; m++) {
            if (m === start.at || m % 5 === 0) target = sunlitTarget(m - m % 5);
            temp = target + (temp - target)*retention + (lit ? hearthRise : 0);
            // The thermostat uses the same whole degrees as the indoor thermometer.
            const displayed = Math.round(temp);
            const at = m+1;
            if (lit && at < burnUntil) continue;
            lit = !!home.hearth && displayed < (lit ? 67 : 60);
            burnUntil = lit ? at+burnMinutes : 0;
        }
        const result = {at:minute,temp,lit,burnUntil};
        if (!past) {
            home.previousClimate = current;
            home.climate = result;
        }
        return result;
    }

    const hearthShare = 0.5; // A hearth warms half as much as a campfire the same number of steps away.

    /** Degrees (°F) the hearth adds at `pos` (whether or not it's lit: the caller asks). */
    function hearthWarmth(pos) {
        const hearth = homeRecord().hearth;
        if (!hearth || !pos) return 0;
        // Steps from the hearth, which spans the two tiles of wall above the tiles in front of it.
        const [,x,y] = hearth;
        const left = Math.floor(x), row = Math.round(y);
        const dx = Math.max(0,left-pos.x,pos.x-(left+1));
        const d = Math.max(dx,Math.abs(pos.y-row));
        const warmth = Game.Campfire.FIRE_WARMTH;
        return d < warmth.length ? warmth[d]*hearthShare : 0;
    }

    /** Where the hearth's fire is, in tiles, while it burns; otherwise null. */
    function litHearth() {
        const hearth = homeRecord().hearth;
        if (!hearth || !climate().lit) return null;
        const [,x,y] = hearth;
        return {x:x+0.25,y:y+0.5};   // its middle, as hearthWarmth measures from
    }

    function besideBed(playerEid) {
        if (Game.Areas.where() !== 'cottage') return false;
        const pos = Game.ECS.getComponent(playerEid,'position');
        if (!pos) return false;
        return homeRecord().layout.furniture.some(([kind,x,y]) => {
            if (kind !== 'bed') return false;
            const dx = Math.abs(pos.x-Math.floor(x)), top = Math.round(y);
            return dx+Math.max(top-pos.y,0,pos.y-top-1) === 1;
        });
    }

    function besideHearth(playerEid) {
        if (Game.Areas.where() !== 'cottage' || !homeRecord().hearth) return false;
        const pos = Game.ECS.getComponent(playerEid,'position');
        const [,x,y] = homeRecord().hearth;
        // The two tiles directly in front of the hearth face.
        return !!pos && pos.y === Math.round(y)+1 &&
            pos.x >= Math.floor(x) && pos.x <= Math.floor(x)+1;
    }

    function besideLitHearth(playerEid) {
        return besideHearth(playerEid) && climate().lit;
    }

    function lightHearth(playerEid) {
        const room = climate();
        if (!besideHearth(playerEid)) {
            Game.MessageSystem.add(homeRecord().hearth ? 'Stand in front of the fireplace to light it.' : 'There is no fireplace in this cottage.');
            return false;
        }
        if (room.lit) {
            Game.MessageSystem.add('The hearth is already burning.');
            return false;
        }
        room.lit = true;
        room.burnUntil = room.at + burnMinutes;
        Game.MessageSystem.add('You strike the tinderbox and light the hearth.');
        return true;
    }

    function place(grid, spawn) {
        climate();
        const left = spawn.x + 1, top = spawn.y - 3;
        // Keep a walkable border so the building can't cut the start trail off.
        for (let y = -1; y <= 3; y++) {
            for (let x = -1; x <= 3; x++) {
                const row = grid[top+y], col = left+x;
                if (x < 0 || x > 2 || y < 0 || y > 2) {
                    if (!Game.Tile.isGrass(row[col])) row[col] = Game.Tile.grass();
                    continue;
                }
                const door = x === 1 && y === 2;
                const tile = Game.Tile.grass();
                Object.assign(tile, {kind:door ? 'cottageDoor' : 'cottageWall',
                    walkable:door, opaque:!door, sprite:'starterCottage', cell:y*3+x});
                row[col] = tile;
            }
        }
    }

    function enter(x, y) {
        Game.Soundscape.door();
        Game.Places.save();
        const home = homeRecord();
        if (!home.grid) {
            const {layout} = home;
            const width = layout.rows[0].length;
            const grid = layout.rows.map((row,ry) => Array.from(row,(cell,rx) => {
                if (cell === '#') return Game.Tile.wall();
                const tile = Game.Tile.floor();
                tile.walkable = !layout.solidCells.has(ry*width+rx);
                if (ry === layout.rows.length-1 && cell === '+') tile.kind = 'cottageExit';
                return tile;
            }));
            const entryX = layout.rows.at(-1).indexOf('+');
            Object.assign(home,{grid,entryX,outside:{x,y:y+1}});
        }
        Game.Places.showCottage();
        arrive({x:home.entryX,y:home.grid.length-2}, 'You step into the cottage.');
    }

    function arrive(position, message) {
        Object.assign(Game.ECS.getComponent(Game.world.playerEid,'position'),position);
        Game.Turn.noteAreaChange();
        Game.Vision.resetPlayer(8);
        Game.Vision.update(Game.world.playerEid);
        Game.MessageSystem.add(message);
    }

    function leave() {
        Game.Soundscape.door();
        const outside = Game.Places.live().outside;
        Game.Places.save();
        Game.Places.showOverworld({x:0,y:0});
        arrive(outside,'You step outside.');
    }
    return {key,place,enter,leave,climate,hearthWarmth,litHearth,besideBed,besideHearth,besideLitHearth,lightHearth};
})();
