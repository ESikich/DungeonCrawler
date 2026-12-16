Game.Cottage = (() => {
    const key = 'house:start';

    const retention = 0.5 ** (1/120); // Half the indoor/outdoor difference disappears in two hours.
    const hearthRise = 0.16; // Heat added by a lit hearth, in °F per game minute.
    const burnMinutes = 60;

    const maxSolarGain = 8; // Fahrenheit degrees added to the equilibrium temperature under a high, clear sun.
    // The room forgets where it started within a day (12 half-lives: 1/4096 of
    // the difference is left), so it's never worked out from further back:
    // past that, it starts at the outdoor temperature a day before. A day is
    // 24 weather lookups (see climate), cheap enough for one frame.
    const memoryMinutes = 24 * 60;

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
        if (minute - start.at > memoryMinutes) start = initialClimate(minute - memoryMinutes,home.hearth);
        let {temp,lit} = start;
        let burnUntil = start.burnUntil ?? (lit ? start.at+burnMinutes : 0);
        // The outdoor pull is looked up on the hour and eased between hours
        // (a weather lookup is the costly part); the room and its hearth still
        // go a minute at a time, so the fire lights and dies on the minute.
        let hour = null, from = 0, to = 0;
        for (let m = start.at; m < minute; m++) {
            const h = m - m % 60;
            if (h !== hour) {
                from = h === hour + 60 ? to : sunlitTarget(h);
                to = sunlitTarget(h + 60);
                hour = h;
            }
            const target = from + (to - from)*(m - h)/60;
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

    // Tiles each piece takes up (as generateCottage lays them out), from its
    // left column and its rounded top row.
    const footprints = {bed:[1,2],chair:[1,1],table:[2,1],couch:[2,1]};

    /** Whether the player stands right beside (not diagonally) one of the furniture `kinds`. */
    function besideFurniture(playerEid, kinds) {
        if (Game.Areas.where() !== 'cottage') return false;
        const pos = Game.ECS.getComponent(playerEid,'position');
        if (!pos) return false;
        return homeRecord().layout.furniture.some(([kind,x,y]) => {
            if (!kinds.includes(kind) || !footprints[kind]) return false;
            const [w,h] = footprints[kind], left = Math.floor(x), top = Math.round(y);
            const dx = Math.max(left-pos.x,0,pos.x-(left+w-1));
            const dy = Math.max(top-pos.y,0,pos.y-(top+h-1));
            return dx+dy === 1;
        });
    }

    const besideBed = playerEid => besideFurniture(playerEid,['bed']);

    // Somewhere to sit a while: a chair, the table or the couch.
    const SEATS = ['chair','table','couch'];
    const besideSeat = playerEid => besideFurniture(playerEid,SEATS);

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
        startHearthFire(room);
        Game.MessageSystem.add('You strike the tinderbox and light the hearth.');
        return true;
    }

    function startHearthFire(room) {
        room.lit = true;
        room.burnUntil = room.at + burnMinutes;
    }

    function askMaraForFire(meal) {
        const room = climate(), home = homeRecord();
        if (!home.hearth) return "There's no fireplace here.";
        if (room.at < home.maraWoodReadyAt) return "I can't spare any more wood yet. Give me a full day from the last fire.";
        if (room.lit) return "The fire's still burning. Keep your food.";
        const inv = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
        if (meal) {
            const index = inv.items.indexOf(meal);
            if (index < 0 || meal.effect !== 'food') return "Have you got a meal to spare?";
            Game.Items.takeOne(inv, index);
        } else if (!Game.Fishing.giveFilletServing(inv)) {
            return "Bring me a meal or 4 oz of fish fillets and I'll light the fireplace.";
        }
        startHearthFire(room);
        home.maraWoodReadyAt = room.at + Game.Clock.MINUTES_PER_DAY;
        Game.Controller.saveNow();
        return "Thank you for the food. There, that'll warm you up.";
    }

    const directions = [[-1,0],[1,0],[0,-1],[0,1]];
    const openGround = tile => tile && (Game.Tile.isGrass(tile) || tile.kind === 'sand');

    // Distance to the nearest wall, including diagonal approaches.
    function wallDistance(x,y,left,top) {
        return Math.max(left-x,x-left-2,top-y,y-top-2,0);
    }

    function siteRoutes(grid, doorstep, occupied) {
        const width = grid[0].length;
        const distance = grid.map(row => row.map(() => -1));
        distance[doorstep.y][doorstep.x] = 0;
        const cells = [doorstep];
        let reachesEdge = false;
        for (const {x,y} of cells) {
            if (x === 0 || y === 0 || x === width-1 || y === grid.length-1) reachesEdge = true;
            for (const [dx,dy] of directions) {
                const nx = x+dx, ny = y+dy, tile = grid[ny]?.[nx];
                if (!tile?.walkable || (nx === occupied?.x && ny === occupied.y) || tile.kind === 'cottageDoor' || tile.kind === 'dungeonEntrance' ||
                    distance[ny][nx] >= 0) continue;
                distance[ny][nx] = distance[y][x]+1;
                cells.push({x:nx,y:ny});
            }
        }
        return {distance,cells,reachesEdge};
    }

    function fishingBank(grid,routes) {
        return routes.cells.find(({x,y}) => {
            const steps = routes.distance[y][x];
            return steps > 0 && steps <= 8 && openGround(grid[y][x]) &&
                directions.some(([dx,dy]) => Game.Tile.isWater(grid[y+dy]?.[x+dx]));
        });
    }

    function arrivalSpot(grid,routes,left,top,entrance) {
        let best = null;
        for (const {x,y} of routes.cells) {
            const walk = routes.distance[y][x], wall = wallDistance(x,y,left,top);
            if (walk < 5 || walk > 9 || wall < 4 || wall > 8 || !openGround(grid[y][x])) continue;
            if (x < 1 || y < 1 || x >= grid[0].length-1 || y >= grid.length-1) continue;
            if (Math.max(Math.abs(x-entrance.x),Math.abs(y-entrance.y)) < 4) continue;
            const exits = directions.filter(([dx,dy]) => openGround(grid[y+dy]?.[x+dx])).length;
            if (exits < 2) continue;
            const score = exits - 2*Math.abs(walk-7);
            if (!best || score > best.score) best = {x,y,score};
        }
        return best;
    }

    function findSite(grid, entrance, bridges, section) {
        const width = grid[0].length;
        let best = null;
        for (let top = 1; top < grid.length-4; top++) {
            for (let left = 1; left < width-4; left++) {
                const caveGap = wallDistance(entrance.x,entrance.y,left,top);
                if (caveGap < 7) continue;
                const doorstep = {x:left+1, y:top+3};
                if (!openGround(grid[doorstep.y][doorstep.x])) continue;
                if (!grid.slice(top,top+3).every(row => row.slice(left,left+3).every(openGround))) continue;
                const candidate = grid.slice();
                candidate.place = grid.place;
                for (let y = 0; y < 3; y++) {
                    candidate[top+y] = grid[top+y].slice();
                    for (let x = 0; x < 3; x++) {
                        const door = x === 1 && y === 2;
                        candidate[top+y][left+x] = Object.assign(Game.Tile.grass(), {
                            kind:door ? 'cottageDoor' : 'cottageWall', walkable:door,
                            opaque:!door, sprite:'starterCottage', cell:y*3+x
                        });
                    }
                }
                const routes = siteRoutes(candidate,doorstep);
                const bank = fishingBank(candidate,routes);
                if (!bank) continue;
                const caveWalk = routes.distance[entrance.y+1][entrance.x];
                if (!routes.reachesEdge || routes.cells.length < Game.OverworldGen.MIN_START_LAND_TILES ||
                    caveWalk < 13) continue;
                if (!bridges.some(p => routes.distance[p.y][p.x] >= 0 &&
                    Game.OverworldGen.validBridge(candidate,p.x,p.y))) continue;
                const arrival = arrivalSpot(candidate,routes,left,top,entrance);
                if (!arrival) continue;
                const margin = Math.min(left,top,width-left-3,grid.length-top-3);
                const bankWalk = routes.distance[bank.y][bank.x];
                const score = arrival.score + Math.min(margin,3) - Math.abs(bankWalk-4);
                if (!best || score > best.score) {
                    best = {grid:candidate,spawn:{x:arrival.x,y:arrival.y},entrance,section,bank,score};
                }
            }
        }
        if (best) {
            climate();
            Object.assign(homeRecord(), {bank:best.bank,section});
        }
        return best;
    }

    const trainer = {NAME: 'Mara', LOOK: {sprite: 'mara', portrait: 'maraPortrait', glyph: 'M', color: 'teal'}};

    function trainerId() {
        return Game.ECS.getEntitiesWith(['npc']).find(eid => Game.ECS.getComponent(eid, 'npc').id === 'mara');
    }

    function besideTrainer() {
        if (Game.Areas.where() !== 'cottage') return false;
        const pos = Game.ECS.getComponent(Game.world.playerEid, 'position');
        const npc = Game.ECS.getComponent(trainerId(), 'position');
        return !!npc && Math.abs(npc.x - pos.x) + Math.abs(npc.y - pos.y) === 1;
    }

    function placeTrainer() {
        const home = Game.Places.live(), grid = home.grid;
        // Rugs draw at fractional tile offsets. Keep Mara's entire tile clear of the cloth.
        const coverings = home.layout.furniture.filter(([name]) => name === 'rug' || name === 'runner');
        const onCloth = p => coverings.some(([name,x,y]) =>
            p.x + 1 > x && p.x < x + (name === 'rug' ? 3 : 1) &&
            p.y + 1 > y && p.y < y + (name === 'rug' ? 2 : 3));
        const existing = trainerId();
        const entry = {x: home.entryX, y: grid.length - 2};
        const {cells} = siteRoutes(grid, entry);
        const keepsPassagesOpen = p => siteRoutes(grid, entry, p).cells.length === cells.length - 1;
        if (existing !== undefined) {
            const p = Game.ECS.getComponent(existing, 'position');
            if (cells.slice(1).some(c => c.x === p.x && c.y === p.y) &&
                grid[p.y][p.x].kind !== 'cottageExit' && !onCloth(p) && keepsPassagesOpen(p)) return;
        }
        const candidates = cells.slice(1).filter(p => !onCloth(p) && grid[p.y][p.x].kind !== 'cottageExit' &&
            !Game.ECS.getEntitiesAt(p.x, p.y).length);
        // The flood fill visits the shortest walks first. Greet the player near
        // the landing, leaving the way through each furnished room clear.
        const spot = candidates.find(keepsPassagesOpen);
        if (!spot) return;
        if (existing !== undefined) {
            Object.assign(Game.ECS.getComponent(existing, 'position'), spot);
            return;
        }
        const eid = Game.ECS.createEntity();
        Game.ECS.addComponent(eid, 'position', spot);
        Game.ECS.addComponent(eid, 'npc', {id: 'mara'});
        Game.ECS.addComponent(eid, 'descriptor', {name: trainer.NAME, ...trainer.LOOK});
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
        placeTrainer();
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
        const home = Game.Places.live();
        const outside = home.outside;
        Game.Places.save();
        Game.Places.showOverworld(home.section || {x:0,y:0});
        arrive(outside,'You step outside.');
    }
    return {key,trainer,placeTrainer,besideTrainer,askMaraForFire,findSite,enter,leave,climate,hearthWarmth,litHearth,besideBed,besideSeat,besideHearth,besideLitHearth,lightHearth};
})();
