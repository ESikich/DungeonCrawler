/** =========================
 *  Renderer: draws the world each frame (the screens draw over it; see
 *  Game.Screens). Terrain and its trees and rocks swaying in the wind,
 *  entities, the dungeon's light and line of sight, falling leaves and
 *  fireflies. Its parts: Game.TreeArt (seasonal tree sprites),
 *  Game.Shadows (cast shadows), Game.WeatherView (clouds, fog, rain,
 *  lightning, the light of the hour), Game.VisualEffects (shake, damage
 *  numbers, explosions).
 *  ========================= */

Game.Renderer = (function() {
    'use strict';
    const {animationSeconds, gridWidth, gridHeight, gridOrigin, parseColor, clamp} = Game.Util;
    const {Tile} = Game;
    
    // Private rendering state
    let canvas = null;
    let ctx = null;
    let lightCanvas = null;
    let lightCtx = null;
    const lightKey = {};          // what lightCanvas was drawn for (renderLighting)
    const tileImages = {};
    const cottageWindowsOnScreen = [];
    const caveTorchesOnScreen = [];
    const cottageSurfaces = new WeakMap();
    // Noted once at load, so a room entered after the art arrives is drawn on its
    // very first frame (a then() per room would land a frame late).
    let cottageArtLoaded = false;
    CottageArt.ready.then(() => { cottageArtLoaded = true; });
    const cottageRug = ['#293a46','#426775','#9cb3a1','#e0d0a8'];
    
    // Private helper functions
    function renderGlyph(glyph, x, y, color, target = ctx) {
        target.font = Game.font(Game.config.TILE_SIZE - 4);
        target.fillStyle = color;
        target.textAlign = 'center';
        target.textBaseline = 'middle';
        target.fillText(glyph, x + Game.config.TILE_SIZE / 2, y + Game.config.TILE_SIZE / 2);
    }
    
    function getTileGlyphColor(tile) {
        if (tile.kind === 'downStairs' || tile.kind === 'dungeonExit') return 'gold';
        if (tile.kind === 'tree') return 'rgb(0, 45, 20)';
        if (tile.kind === 'rock') return 'rgb(125, 80, 45)';
        if (tile.kind === 'bridge') return 'rgb(82, 48, 24)';
        return 'white';
    }

    // How fast the campfire sprite's frames go by.
    const CAMPFIRE_FPS = 8;

    function loadTileImage(name, src) {
        const image = new Image();
        image.onload = () => { groundVersion++; Game.Frame?.invalidate(); };
        image.src = src;
        tileImages[name] = image;
    }

    // Fish (32×32 for the pack, 64×64 for the catch screen) by species id,
    // and bait and lures by their Game.Tackle id: loaded as 'fish.bluegill',
    // 'fishLarge.bluegill', 'lure.worm'.
    const FISH_ART = ['bluegill', 'pumpkinseed', 'largemouth', 'bullhead', 'perch', 'crappie', 'pike', 'muskie', 'walleye',
        'smallmouth', 'rockbass', 'cisco', 'burbot', 'laketrout', 'coho', 'chinook', 'sturgeon', 'carp', 'sucker'];
    const LURE_ART = ['worm', 'leech', 'minnow', 'jig', 'spinner', 'spoon', 'crankbait', 'topwater'];
    // Items drawn from one grey sprite, tinted with the item's own colour
    // (an item's `tint`): potions, elixirs, scrolls and relics.
    const ITEM_ART = ['travelHood', 'travelCape', 'handWraps', 'trousers', 'travelBoots',
        'tackleBox', 'tipUp', 'tinderbox', 'waders', 'sandwich', 'thermosOfCoffee', 'trailRation', 'cookedFishFillet',
        'potionBottle', 'elixirFlask', 'scroll', 'relic', 'bomb', 'goldCoin'];

    // Tinted copies of grey sprites, made once each: by name and colour.
    const tinted = {};
    function tintedImage(name, image, color) {
        const key = name + '|' + color;
        if (tinted[key]) return tinted[key];
        const c = document.createElement('canvas');
        c.width = image.naturalWidth;
        c.height = image.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(image, 0, 0);
        // 'color' keeps the sprite's light and shade and takes the colour's
        // hue (so white, grey or silver items stay grey); then cut back to its shape.
        g.globalCompositeOperation = 'color';
        g.fillStyle = color;
        g.fillRect(0, 0, c.width, c.height);
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(image, 0, 0);
        tinted[key] = c;
        return c;
    }

    // Floor tiles share a kind. Their existing palette selects the atlas cell.
    const floorCells = {
        '50,50,50': 0,      // ordinary
        '70,70,100': 1,     // special
        '100,100,150': 2,   // secret
        '150,150,50': 3,    // treasure
        '100,50,50': 4,     // danger
        '100,50,30': 5,     // scorched ground near lava
        '120,60,30': 6,     // lava chamber
        '150,70,20': 7,     // hot ground around the central pool
        '50,100,150': 8,    // ice chamber
        '100,50,150': 9     // shrine
    };

    function renderTileImage(tile, x, y, target, col, row) {
        const image = tileImages[tile.sprite || tile.kind];
        if (!image || !image.complete || image.naturalWidth === 0) return false;
        if (tile.sprite === 'starterCottage') {
            target.drawImage(image,tile.cell%3*32,Math.floor(tile.cell/3)*32,32,32,x,y,32,32);
            // The covered log rack sits inside the right wall's footprint,
            // even where the cottage is built right against the shoreline.
            if (tile.cell === 8) {
                target.fillStyle = '#3a2d25';
                target.fillRect(x+3,y+14,27,17);
                for (let row=0;row<3;row++) {
                    const offset = row%2*3;
                    for (let log=0;log<3;log++) {
                        const lx=x+4+offset+log*7, ly=y+15+row*5;
                        target.fillStyle = '#997148';
                        target.fillRect(lx,ly,6,4);
                        target.fillStyle = '#d7ad75';
                        target.fillRect(lx,ly+1,4,2);
                    }
                }
                target.fillStyle = '#514034';
                target.fillRect(x+1,y+11,30,5);
                target.fillStyle = '#aa8662';
                target.fillRect(x+2,y+10,28,3);
            }
            return true;
        }

        if (tile.kind === 'wall') {
            // Choose by map position so scrolling and camera shake keep the same masonry.
            const hash = Math.imul(col, 73856093) ^ Math.imul(row, 19349663);
            const cell = (hash >>> 8) & 3;
            target.drawImage(image, cell % 2 * 32, Math.floor(cell / 2) * 32, 32, 32,
                x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            return true;
        }
        if (tile.kind === 'floor') {
            const cell = floorCells[tile.color.join(',')];
            if (cell === undefined) return false;
            target.drawImage(image, cell % 5 * 32, Math.floor(cell / 5) * 32, 32, 32,
                x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            return true;
        }
        target.drawImage(image, x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        return true;
    }

    function paintGroundTile(target, tile, x, y, deferCaster, col, row) {
        const size = Game.config.TILE_SIZE;
        target.fillStyle = tintedFill(tile);
        target.fillRect(x, y, size, size);
        if (Tile.isIce(tile)) {
            paintIceDetail(target, x, y, col, row);
            return;
        }
        // Shore water shows its bottom contours beneath the separate feature layer.
        if (hasShoreGradient(tile)) return;
        if (deferCaster && Game.Shadows.isCaster(tile.kind)) return;
        if (renderTileImage(tile, x, y, target, col, row)) return;
        if (tile.glyph && tile.glyph !== '.' && !tile.features && !Tile.isWater(tile)) {
            renderGlyph(tile.glyph, x, y, getTileGlyphColor(tile), target);
        }
    }

    // Dress the ground against the cottage foundation. Looking up its cells
    // also gives cottages in existing saves the same yard.
    function paintCottageYard(brush, yard, x, y, size) {
        if (!yard) return;
        const approach = yard === 'approach';
        const rect = (color, dx, dy, w, h) => {
            brush.fillStyle = color;
            brush.fillRect(x*size+dx,y*size+dy,w,h);
        };
        if (yard === 'doorstep' || approach) {
            // Three worn, uneven flagstones lead up to the threshold.
            rect('#827050',4,0,24,approach ? 24 : 32);
            for (const [dx,dy,w] of [[5,0,21],[9,9,19],[4,19,16]]) {
                rect('#615c4c',dx,dy+2,w,5);
                rect('#928976',dx+1,dy,w-3,5);
                rect('#afa590',dx+3,dy,w-8,1);
            }
        } else if (yard === 'woodpile') {
            rect('rgba(33,28,19,0.35)',4,23,27,4);
            for (const [dx,dy] of [[3,17],[8,20],[11,15],[7,12]]) {
                rect('#49382e',dx,dy+1,17,5);
                rect('#775238',dx+1,dy,15,4);
                rect('#966945',dx+2,dy,12,1);
                rect('#b99264',dx+14,dy+1,4,4);
                rect('#76543a',dx+15,dy+2,2,2);
            }
        } else {
            const side = yard === 'rightBorder' ? 4 : 1;
            const dormant = seasonTint.fade > 0.5;
            // Split rails frame each planting bed and leave the door gap open.
            rect('#493729',1,12,30,5);
            rect('#bd9566',1,12,30,2);
            rect('#614431',1,21,30,4);
            for (const dx of [2,26]) {
                rect('#513d30',dx,8,5,20);
                rect('#ab8054',dx,6,3,20);
                rect('#d1af7f',dx,6,4,2);
            }
            for (const [dx,dy,w] of [[side+1,8,11],[side+8,3,13],[side+14,9,12]]) {
                rect('rgba(29,36,24,0.35)',dx,dy+6,w+1,4);
                rect(dormant?'#555142':'#394e37',dx,dy+2,w,6);
                rect(dormant?'#746b50':'#526947',dx+1,dy,w-3,6);
                rect(dormant?'#96855e':'#829058',dx+3,dy-1,4,2);
                if (!dormant) {
                    rect('#e1bd76',dx+2,dy+1,3,3);
                    rect('#ead6a5',dx+7,dy+3,3,2);
                }
            }
        }
    }

    // A cutaway yard behind the indoor room. Keep its path aligned with the
    // actual exit, since both the floor plan and door vary between cottages.
    function drawIndoorSurroundings(room, grid, origin, offsetX, offsetY) {
        const width = Game.config.SCREEN_PIXEL_WIDTH, height = Game.config.SCREEN_PIXEL_HEIGHT;
        const tree = imageReady('tree');
        if (!room.yard || room.yard.width !== width || room.yard.height !== height || room.yardTree !== tree) {
            const yard = document.createElement('canvas');
            yard.width = width;
            yard.height = height;
            const g = yard.getContext('2d');
            g.imageSmoothingEnabled = false;
            const size = Game.config.TILE_SIZE;
            const bottom = origin.y + grid.length*size;
            const right = origin.x + grid[0].length*size;
            const door = origin.x + (Game.Places.live().entryX+0.5)*size;
            const doorstep = Game.Places.live().outside;
            room.yardOffset = {x:doorstep.x+0.5-door/size, y:doorstep.y-bottom/size};
            room.yardTrees = [];
            room.yardPlants = [];
            let seed = (Game.world.overworldSeed >>> 0) || 1;
            const random = () => ((seed = (Math.imul(seed,1664525)+1013904223) >>> 0) / 4294967296);
            g.fillStyle = '#4b553b';
            g.fillRect(0,0,width,height);
            for (let y=0;y<height;y+=5) {
                for (let x=0;x<width;x+=7) {
                    const px = x+Math.floor(random()*6), py = y+Math.floor(random()*4);
                    g.fillStyle = random()<0.5 ? '#414d36' : '#606748';
                    g.fillRect(px,py,4,1);
                    g.fillRect(px+1,py-2,1,2);
                }
            }
            const pathCenter = y => door + Math.round(Math.sin((y-bottom)/40)*12);
            for (let y=bottom-16;y<height;y+=2) {
                const x = pathCenter(y);
                g.fillStyle = '#8d795a';
                g.fillRect(x-14-Math.floor(random()*3),y,30+Math.floor(random()*4),2);
                g.fillStyle = '#706449';
                g.fillRect(x-12+Math.floor(random()*24),y,3,1);
            }
            if (tree) {
                for (let y=-32;y<height;y+=31) {
                    for (let x=-24;x<width;x+=35) {
                        const px = x+Math.floor(random()*18), py = y+Math.floor(random()*12);
                        const span = 34+Math.floor(random()*17);
                        if (random()<0.32 || (px+span>origin.x-9 && px<right+9 &&
                            py+span>origin.y-8 && py<bottom+7)) continue;
                        if (py+span>=bottom && Math.abs(px+span/2-pathCenter(py+span/2))<span/2+21) continue;
                        const windX = room.yardOffset.x + px/size, windY = room.yardOffset.y + py/size;
                        const section = Game.world.overworldSection;
                        const wx = section.x*Game.config.SCREEN_WIDTH + Math.floor(windX);
                        const wy = section.y*Game.config.SCREEN_HEIGHT + Math.floor(windY);
                        room.yardTrees.push({px,py,span,windX,windY,genes:Game.Foliage.genes(wx,wy,wx,wy)});

                    }
                }
            }
            const section = Game.world.overworldSection;
            for (let py = 0; py < height; py += size) {
                for (let px = 0; px < width; px += size) {
                    if (px + size > origin.x && px < right && py + size > origin.y && py < bottom) continue;
                    if (py + size >= bottom && Math.abs(px + size/2 - pathCenter(py + size)) < size/2 + 16) continue;
                    const x = Math.floor(section.x * Game.config.SCREEN_WIDTH + room.yardOffset.x + px/size);
                    const y = Math.floor(section.y * Game.config.SCREEN_HEIGHT + room.yardOffset.y + py/size);
                    const clump = Game.Foliage.meadowClumpAt(x, y, 'grass');
                    if (!clump) continue;
                    if (clump.needsTree && !room.yardTrees.some(t =>
                        Math.abs(t.px + t.span/2 - px - size/2) < size * 1.5 &&
                        Math.abs(t.py + t.span - py - size) < size * 1.5)) continue;
                    room.yardPlants.push({px, py, x, y, clump});
                }
            }
            room.foliageDay = null;
            room.yard = yard;
            room.yardTree = tree;
        }
        ctx.drawImage(room.yard,offsetX,offsetY);
        const seconds = animationSeconds();
        const day = Game.Foliage.today();
        const plants = meadowPlantArt(Game.Foliage.grassFade(day));
        for (const plant of room.yardPlants) {
            drawMeadowPlant(plants, plant.clump, offsetX + plant.px, offsetY + plant.py, plant.x, plant.y, seconds);
        }
        if (Game.TreeArt.isReady() && room.foliageDay !== day) {
            for (const canopy of room.yardTrees) {
                const state = Game.Foliage.state(day,canopy.genes);
                canopy.shadowShape = state.summer ? 'summer' : 'fall'+state.stage;
                canopy.image = state.summer ? tree : Game.TreeArt.sprite(state,canopy.genes);
                canopy.source = Game.TreeArt.canopyLeaves(state,canopy.image);
            }
            room.foliageDay = day;
        }
        if (!Game.Perf.skip.shadows) {
            ctx.save();
            ctx.translate(offsetX,offsetY);
            Game.Shadows.render(ctx,grid,origin.x,origin.y,room);
            ctx.restore();
        }
        for (const canopy of room.yardTrees) {
            const lean = Game.Wind.lean(canopy.windX,canopy.windY,seconds);
            renderSwayingImage(canopy.image || tree,offsetX+canopy.px,offsetY+canopy.py,lean,canopy.span);
        }
        if (!Game.Perf.skip.leaves) {
            const sky = Game.Weather.sky();
            Game.Leaves.update(grid,seconds,sky.rain*(1-sky.snow),room);
            drawLeaves(seconds,offsetX,offsetY);
        }
        // Paint the weather behind the room so the opaque walls and floor
        // shelter it while the irregular cutaway still exposes the yard.
        ctx.save();
        ctx.translate(offsetX,offsetY);
        drawOutdoorWeather(null,seconds,Game.Perf.begin(),room.yardOffset);
        ctx.restore();
    }

    function drawLeaves(seconds,left,top) {
        ctx.save();
        for (const leaf of Game.Leaves.list) {
            const alpha = Game.Leaves.opacity(leaf);
            const paint = leaf.paint ?? Game.Leaves.paint(leaf.color[0], leaf.color[1], leaf.color[2]);
            if (alpha <= 0) continue;
            // Tumbling: the leaf flips between edge-on and face-on.
            const tumble = Math.abs(Math.sin(seconds * 7 + leaf.phase));
            const w = tumble > 0.66 ? 5 : tumble > 0.33 ? 4 : 2;
            const h = 4;
            const px = Math.round(left + leaf.x);
            const py = Math.round(top + leaf.y);
            // Shadow on the ground below the leaf: separates it from the
            // grass and makes it read as airborne.
            ctx.globalAlpha = alpha * 0.45;
            ctx.fillStyle = 'rgb(0, 24, 8)';
            ctx.fillRect(px + 3, py + 6, w, 2);
            ctx.globalAlpha = alpha;
            ctx.fillStyle = paint.base;
            ctx.fillRect(px, py, w, h);
            // Highlight and darker edge give the fleck some shape.
            ctx.fillStyle = paint.light;
            ctx.fillRect(px, py, Math.max(1, w - 2), 1);
            ctx.fillStyle = paint.dark;
            ctx.fillRect(px + w - 1, py + h - 1, 1, 1);
        }
        ctx.restore();
    }

    function drawOutdoorWeather(world, seconds, t, yardOffset) {
        const P = Game.Perf;
        Game.WeatherView.renderClouds(ctx,yardOffset);
        t = P.lap('render.clouds',t);
        if (!P.skip.fog) Game.WeatherView.renderFog(ctx);
        t = P.lap('render.fog',t);
        if (!P.skip.rain) Game.WeatherView.renderRain(ctx,world);
        t = P.lap('render.rain',t);
        if (!P.skip.tint) Game.WeatherView.renderTint(ctx,caveTorchesOnScreen);
        Game.WeatherView.renderLightning(ctx,seconds);
        return t;
    }

    const roundableGround = new Set(['grass','lightGrass','darkGrass','tree','rock','sand','water','ocean']);
    const cornerWidths = Array.from({length:14}, (_, row) =>
        Math.round(14 - Math.sqrt(14**2 - (13.5-row)**2)));

    // All four tiles at a junction must pick the same backing terrain, including
    // diagonal ties. Prefer the prevalent material, then the prevalent shade.
    function cornerBacking(grid, x, y) {
        const tiles = [grid[y][x], grid[y][x+1], grid[y+1][x], grid[y+1][x+1]];
        const materials = tiles.map(t => Tile.isWater(t) ? 'water' :
            Tile.isGrass(t) || t.kind === 'tree' ? 'grass' : t.kind);
        const colors = tiles.map(tintedFill);
        let best = 0, bestScore = -1;
        for (let i = 0; i < 4; i++) {
            if (!roundableGround.has(tiles[i].kind)) continue;
            let score = 0;
            for (let j = 0; j < 4; j++) {
                if (materials[i] === materials[j]) score += 5;
                if (colors[i] === colors[j]) score++;
            }
            if (score > bestScore) {
                best = i;
                bestScore = score;
            }
        }
        return tiles[best];
    }

    function paintGroundCorners(brush, grid, x, y, size) {
        const tile = grid[y][x];
        if (!roundableGround.has(tile.kind)) return;
        const fill = tintedFill(tile);
        for (const dy of [-1,1]) {
            const across = grid[y+dy]?.[x];
            if (!across || tintedFill(across) === fill) continue;
            for (const dx of [-1,1]) {
                const side = grid[y][x+dx];
                if (!side || tintedFill(side) === fill) continue;
                const backing = cornerBacking(grid, Math.min(x,x+dx), Math.min(y,y+dy));
                const background = tintedFill(backing);
                if (background === fill) continue;
                brush.save();
                brush.beginPath();
                for (let row = 0; cornerWidths[row] > 0; row++) {
                    const width = cornerWidths[row];
                    brush.rect(x*size + (dx < 0 ? 0 : size-width),
                        y*size + (dy < 0 ? row : size-1-row), width, 1);
                }
                brush.clip();
                brush.fillStyle = background;
                brush.fillRect(x*size, y*size, size, size);
                if (backing.kind === 'sand') renderTileImage(backing, x*size, y*size, brush, x, y);
                brush.restore();
            }
        }
    }

    // Keep the current ground and the adjoining screen during a slide. Shore
    // plants, tree canopies, shadows, actors and weather are separate passes.
    const groundCache = new Map(); window.__ground = groundCache; // TEMP
    let groundVersion = 0;
    function drawOutdoorGround(grid, cols, rows, left, top) {
        const size = Game.config.TILE_SIZE;
        let entry = groundCache.get(grid);
        if (!entry) {
            // Reuse the oldest screen's canvas rather than make a new one per
            // screen: phone browsers are slow to free canvas memory, and the
            // game slows down as abandoned canvases pile up.
            let surface, blend;
            if (groundCache.size === 2) {
                const oldest = groundCache.keys().next().value;
                ({surface, blend} = groundCache.get(oldest));
                groundCache.delete(oldest);
            } else {
                surface = document.createElement('canvas');
                blend = document.createElement('canvas');
            }
            surface.width = cols * size;    // also clears it and resets its drawing state
            surface.height = rows * size;
            // Each colour sample covers four ground pixels. Interpolating the
            // samples across tile boundaries feathers both straight and curved edges.
            blend.width = cols * size / 4;
            blend.height = rows * size / 4;
            entry = {surface, brush: surface.getContext('2d'), blend, blendBrush: blend.getContext('2d'),
                cells: [], features: [], grass: [],
                dirty: new Uint8Array(rows*cols)};
            entry.brush.textRendering = 'optimizeSpeed';
            groundCache.set(grid, entry);
        }
        const font = Game.font(size - 4);
        // The ice: redrawn as it thickens or thins (by quarter inches).
        const ice = Game.Ice.lake(Game.Clock.totalMinutes());
        const frozen = Math.round(ice.inches * 4) + (ice.melting ? 'm' : '');
        const redraw = entry.fade !== seasonTint.fade || entry.version !== groundVersion || entry.font !== font
            || entry.frozen !== frozen;
        // A replacement can change the corners on all eight surrounding tiles.
        if (!redraw) {
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    if (entry.cells[y*cols+x] === grid[y][x]) continue;
                    for (let row = Math.max(0,y-1); row <= Math.min(rows-1,y+1); row++) {
                        entry.dirty.fill(1, row*cols+Math.max(0,x-1), row*cols+Math.min(cols,x+2));
                    }
                }
            }
        }
        const sample = size / 4;
        const painted = [];
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const tile = grid[y][x];
                const i = y * cols + x;
                if (redraw || entry.dirty[i] || entry.features[i] !== !!tile.features) {
                    paintGroundTile(entry.brush, tile, x * size, y * size, true, x, y);
                    paintGroundCorners(entry.brush, grid, x, y, size);
                    painted.push(i);
                    entry.cells[i] = tile;
                    entry.features[i] = !!tile.features;
                    entry.dirty[i] = 1;
                }
            }
        }
        if (painted.length) {
            // Copy between the two canvases in one clipped draw each way, never
            // tile by tile: drawing from a canvas that is still being drawn on
            // makes the browser copy all of it first (on a phone's GPU, a
            // full-screen copy per tile), and a new screen would need hundreds.
            // Sample the painted tiles: the roundable ground, the rest cleared.
            const blendBrush = entry.blendBrush;
            blendBrush.save();
            blendBrush.beginPath();
            for (const i of painted) blendBrush.rect((i % cols)*sample, Math.floor(i / cols)*sample, sample, sample);
            blendBrush.clip();
            blendBrush.clearRect(0, 0, entry.blend.width, entry.blend.height);
            blendBrush.drawImage(entry.surface, 0, 0, entry.blend.width, entry.blend.height);
            blendBrush.restore();
            for (const i of painted) {
                if (!roundableGround.has(grid[Math.floor(i / cols)][i % cols].kind)) {
                    blendBrush.clearRect((i % cols)*sample, Math.floor(i / cols)*sample, sample, sample);
                }
            }
            // Then composite the whole neighbourhood, sampled before any of it
            // changed, over the roundable tiles: keep a little original
            // texture, then paint yard details at full resolution.
            const brush = entry.brush;
            const composite = [];
            for (let i = 0; i < entry.dirty.length; i++) {
                if (!entry.dirty[i]) continue;
                composite.push(i);
            }
            brush.save();
            brush.beginPath();
            for (const i of composite) {
                const x = i % cols, y = Math.floor(i / cols);
                if (roundableGround.has(grid[y][x].kind)) brush.rect(x*size, y*size, size, size);
            }
            brush.clip();
            brush.globalAlpha = 0.8;
            brush.drawImage(entry.blend, 0, 0, entry.surface.width, entry.surface.height);
            brush.restore();
            for (const i of composite) {
                entry.dirty[i] = 0;
                const x = i % cols, y = Math.floor(i / cols);
                const yard = Tile.cottageYard(grid, x, y);
                paintCottageYard(brush, yard, x, y, size);
                entry.grass[i] = Game.Foliage.meadowClump(grid,x,y,yard);
            }
        }
        entry.fade = seasonTint.fade;
        entry.version = groundVersion;
        entry.font = font;
        entry.frozen = frozen;
        ctx.drawImage(entry.surface, left, top);
        return entry.grass;
    }

    // A tile underground: lit while in sight, dimmed once remembered, dark
    // before it's been seen.
    const UNSEEN = 1, REMEMBERED = 2, IN_SIGHT = 3;
    function paintDungeonTile(target, tile, x, y, col, row, state) {
        const size = Game.config.TILE_SIZE;
        if (state === IN_SIGHT) {
            paintGroundTile(target, tile, x, y, false, col, row);
        } else {
            target.fillStyle = state === REMEMBERED ? dimFill(tile.color) : 'rgb(20,20,30)';
            target.fillRect(x, y, size, size);
        }
    }

    // The floor underground, kept on one surface: a tile is repainted only
    // when it comes into sight, drops out of it, is first seen or is replaced
    // (a door opens), so a frame draws the whole floor with one drawImage
    // instead of a fill (and often a sprite) per tile. The GPU replays every
    // canvas call, and that replay is most of what heats a phone. The surface
    // is at the canvas's own resolution (zoomed on the handheld) and copied in
    // whole pixels, so it shows exactly what painting the tiles there did.
    let dungeonFloor = null;
    function drawDungeonFloor(grid, vision, cols, rows, left, top) {
        const size = Game.config.TILE_SIZE;
        startBaking();
        const at = bakedAt(left, top);
        if (!at) {
            // Off whole pixels (or turned): tile by tile, straight onto the canvas.
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) Game.Renderer.renderTile(grid[y][x], x, y, vision, left, top);
            }
            return;
        }
        const scale = bakeView.s;
        let floor = dungeonFloor;
        if (!floor) {
            const surface = document.createElement('canvas');
            floor = dungeonFloor = {surface, brush: surface.getContext('2d'), grid: null};
        }
        if (floor.grid !== grid || floor.version !== groundVersion || floor.cols !== cols || floor.rows !== rows
            || floor.scale !== scale || floor.smooth !== bakeView.smooth) {
            const width = Math.ceil(cols * size * scale), height = Math.ceil(rows * size * scale);
            if (floor.surface.width !== width || floor.surface.height !== height) {
                floor.surface.width = width;        // also clears it and its drawing state
                floor.surface.height = height;
                floor.brush = floor.surface.getContext('2d');
            }
            const brush = floor.brush;
            brush.setTransform(scale, 0, 0, scale, 0, 0);
            brush.imageSmoothingEnabled = bakeView.smooth;
            brush.imageSmoothingQuality = bakeView.quality;
            brush.textRendering = 'optimizeSpeed';
            Object.assign(floor, {grid, cols, rows, scale, smooth: bakeView.smooth, version: groundVersion});
            floor.state = new Uint8Array(cols * rows);  // 0: not painted yet
            floor.cells = new Array(cols * rows);
        }
        const visible = vision && vision.visible, seen = vision && vision.seen;
        const state = floor.state, cells = floor.cells, brush = floor.brush;
        for (let y = 0; y < rows; y++) {
            const line = grid[y];
            for (let x = 0; x < cols; x++) {
                const i = y * cols + x;
                const tile = line[x];
                const now = !visible || visible.has(x, y) ? IN_SIGHT : seen.has(x, y) ? REMEMBERED : UNSEEN;
                if (state[i] === now && cells[i] === tile) continue;
                paintDungeonTile(brush, tile, x * size, y * size, x, y, now);
                state[i] = now;
                cells[i] = tile;
            }
        }
        drawPixelsAt(floor.surface, at[0], at[1]);
    }

    // Layers of the world kept on surfaces the size of the view, redrawn only
    // when the scenery ticks or something in them changed (Game.Frame.scenery())
    // and copied as they were in between: a frame drawn because someone moved,
    // the view glided or a key was pressed then draws only the people and what
    // changes with them. On the handheld a surface reaches a tile past the view
    // on every side, and the view moves in whole screen pixels, so while it
    // glides the surface is copied that many pixels over: the same pixels as
    // drawing the layer there. Past the margin, at a new zoom or shaking, it's
    // drawn afresh.
    //   scene: below the people: ground, plants, water, shadows, falling
    //     leaves, trees and buildings (renderGrid), on black (the canvas under
    //     it). The torches and windows found drawing it are kept with it, as
    //     their flames go on top of the night.
    //   veil: over them, outdoors: fog, and rain or snow (which moves on
    //     with the scenery clock: its drops stay put between ticks).
    function worldLayer(backdrop) {
        return {backdrop, surface: null, brush: null, grid: null, scale: 0, left: 0, top: 0, shaking: false, smooth: null};
    }
    const scene = worldLayer('black');
    const veil = worldLayer(null);

    // Draw `layer` with paint() (onto ctx, under the camera) if it's due, and
    // copy it onto the canvas. `view`: the camera's (null without one).
    function drawLayer(layer, grid, view, shake, paint) {
        const main = ctx;
        if (!main.getTransform().isIdentity) {
            // (Not seen: drawn under some other transform, the layer goes straight on.)
            layer.grid = null;
            withCamera(view, shake, paint);
            return;
        }
        const scale = view ? view.scale : 1;
        const margin = view ? Math.ceil(Game.config.TILE_SIZE * scale) : 0;
        const width = view ? view.w + 2 * margin : canvas.width;
        const height = view ? view.h + 2 * margin : canvas.height;
        const shaking = !!(shake.x || shake.y);
        // How far the view has moved since the surface was drawn, in screen pixels.
        let dx = view ? Math.round((view.left - layer.left) * scale) : 0;
        let dy = view ? Math.round((view.top - layer.top) * scale) : 0;
        if (Game.Frame.scenery() || !layer.surface || layer.grid !== grid || layer.scale !== scale
            || layer.surface.width !== width || layer.surface.height !== height || shaking || layer.shaking
            || layer.smooth !== main.imageSmoothingEnabled || Math.abs(dx) > margin || Math.abs(dy) > margin) {
            if (!layer.surface) layer.surface = document.createElement('canvas');
            if (layer.surface.width !== width || layer.surface.height !== height) {
                layer.surface.width = width;        // also clears it and its drawing state
                layer.surface.height = height;
                layer.brush = null;
            }
            const brush = layer.brush || (layer.brush = layer.surface.getContext('2d'));
            brush.setTransform(1, 0, 0, 1, 0, 0);
            brush.globalAlpha = 1;
            brush.globalCompositeOperation = 'source-over';
            if (layer.backdrop) {
                brush.fillStyle = layer.backdrop;
                brush.fillRect(0, 0, width, height);
            } else {
                brush.clearRect(0, 0, width, height);
            }
            brush.imageSmoothingEnabled = main.imageSmoothingEnabled;
            brush.imageSmoothingQuality = main.imageSmoothingQuality;
            brush.textRendering = main.textRendering;
            brush.translate(margin, margin);
            if (view) {
                brush.scale(scale, scale);
                brush.translate(-view.left, -view.top);
            }
            brush.translate(shake.x, shake.y);
            ctx = brush;
            try {
                paint();
            } finally {
                ctx = main;
            }
            Object.assign(layer, {grid, scale, shaking, smooth: main.imageSmoothingEnabled,
                left: view ? view.left : 0, top: view ? view.top : 0});
            dx = dy = 0;
        }
        main.save();
        if (view) {
            main.beginPath();
            main.rect(view.x, view.y, view.w, view.h);
            main.clip();
        }
        main.imageSmoothingEnabled = false;
        main.drawImage(layer.surface, (view ? view.x : 0) - margin - dx, (view ? view.y : 0) - margin - dy);
        main.restore();
    }

    // draw() under the camera (and a shake), as the world is drawn.
    function withCamera(view, shake, draw) {
        Game.Camera.begin(ctx, view);
        ctx.translate(shake.x, shake.y);
        draw();
        Game.Camera.end(ctx);
    }

    function drawScene(world, playerEid, view, shake) {
        drawLayer(scene, world.grid, view, shake, () => {
            cottageWindowsOnScreen.length = 0;
            caveTorchesOnScreen.length = 0;
            Game.Renderer.renderDungeon(world, playerEid);
        });
    }

    // Fog and rain over the people (the veil), between the clouds and the
    // night's tint. Off the camera while it's copied. Returns a new timing mark.
    function drawVeil(world, view, shake, sliding) {
        const P = Game.Perf;
        const sky = Game.Weather.sky();
        const fog = !P.skip.fog && sky.fog > 0.01;
        const rain = !P.skip.rain;
        const falling = rain && (sky.rain > 0 || Game.Rain.drops.length > 0 || Game.Rain.splashes.length > 0);
        const paint = () => {
            let mark = P.begin();
            if (fog) Game.WeatherView.renderFog(ctx);
            mark = P.lap('render.fog', mark);
            if (rain) Game.WeatherView.renderRain(ctx, world);
            P.end('render.rain', mark);
        };
        if (sliding || (!fog && !falling)) {
            veil.grid = null;
            paint();            // (nothing falling: rain keeps its clock, and draws nothing)
        } else {
            Game.Camera.end(ctx);
            drawLayer(veil, world.grid, view, shake, paint);
            Game.Camera.begin(ctx, view);
            ctx.translate(shake.x, shake.y);
        }
        return P.begin();
    }

    // Draw a tree bending in the wind. The sprite is cut into horizontal
    // slices, and each slice shifts a little less than the one above it: the
    // crown moves most, the canopy's lower edge less, and the trunk not at
    // all: it is stiff, so the tree bends in its leaves instead of sliding. Each slice moves in whole pixels (a smooth
    // per-row shear looked like jelly). The crown is one thick slice, so its
    // round top never breaks into steps; slices get thinner down where the
    // tree actually bends.
    const SWAY_SLICES = [0, 12, 18, 22, 32];     // slice boundaries, in rows of the 32-pixel tree
    const SWAY_BASE = 22 / 32;        // the trunk is stiff: fixed from its top (row 22) down
    const SWAY_CURVE = 0.4;           // < 1: the lower canopy follows the crown closely (fewer steps)

    /** How much of the full shift a slice centred at share `y` of the height gets: 1 at the top, 0 at the base. */
    function swayBend(y) {
        return Math.pow(clamp((SWAY_BASE - y) / SWAY_BASE, 0, 1), SWAY_CURVE);
    }

    function meadowPlantArt(fade) {
        const light = Game.Clock.shadowLight(Game.Clock.minutes());
        const sunlight = light.source === 'sun' ? light.strength * (1 - Game.Weather.sky().cover) : 0;
        return {fade, light, sunlight, grass: imageReady('tallGrass'), fern: imageReady('woodlandFern'),
            dormant: imageReady('dormantGrass')};
    }

    function meadowPlantImage(art, clump) {
        const fern = clump.needsTree && clump.scatter < 0.7;
        return fern ? art.fern : clump.scatter < art.fade ? art.dormant : art.grass;
    }

    // drawShadow: false when the shadow is already down (drawPlantShadows).
    function drawMeadowPlant(art, clump, px, py, x, y, seconds, drawShadow = true) {
        const fern = clump.needsTree && clump.scatter < 0.7;
        const image = meadowPlantImage(art, clump);
        if (!image) return;
        if (drawShadow && !Game.Perf.skip.shadows) {
            drawPlantShadow(ctx, image, px, py, Game.config.TILE_SIZE, fern, art.light, art.sunlight);
        }
        const ripple = Math.sin(seconds*1.9 - x*0.55 - y*0.32);
        const lean = Game.Wind.lean(x,y,seconds) + 0.48*ripple;
        renderSwayingImage(image, px, py, fern ? lean * 0.55 : lean);
    }

    // Baked sway: meadow plants and trees bend in a few shapes (their slices
    // moved by whole pixels), drawn over and over. Each shape is drawn once,
    // at the canvas's own resolution, and copied in whole pixels after that:
    // the same pixels as drawing the slices there. bakeView is set for the
    // outdoor grid pass while the view is a plain scale ({matrix, s, smooth,
    // quality}); without it, or off whole pixels (a handheld slide), the
    // slices are drawn directly. (Plant shadows aren't baked: their sheared
    // silhouettes came out a little differently.)
    let bakeView = null;
    let bakesLeft = 0;              // new shapes allowed this pass
    const BAKES_PER_PASS = 12;
    // Only images drawn this often in a pass are baked: the meadow plants and
    // summer trees, not a fall tree's own look (baking those costs more than it saves).
    const SHARED_USES = 4;
    let bakePass = 0;
    const BAKED_MAX = 400;          // shapes kept before the cache starts over
    let bakedCount = 0, bakeGeneration = 0;
    const bakedByImage = new WeakMap();

    function startBaking() {
        const m = ctx.getTransform();
        bakeView = m.a > 0 && m.a === m.d && !m.b && !m.c
            ? {matrix: m, s: m.a, smooth: ctx.imageSmoothingEnabled, quality: ctx.imageSmoothingQuality} : null;
        bakesLeft = BAKES_PER_PASS;
        bakePass++;
    }

    // Where world point (x, y) lands on the canvas, if it can take a baked
    // shape there: [X, Y] in whole canvas pixels, or null.
    function bakedAt(x, y) {
        if (!bakeView || ctx.globalAlpha !== 1 || ctx.imageSmoothingEnabled !== bakeView.smooth) return null;
        const m = bakeView.matrix;
        const X = m.a * x + m.e, Y = m.d * y + m.f;
        const rx = Math.round(X), ry = Math.round(Y);
        return Math.abs(X - rx) < 1e-6 && Math.abs(Y - ry) < 1e-6 ? [rx, ry] : null;
    }

    // The baked shapes of `image`, at this resolution; null if it isn't
    // drawn often enough to be worth baking (counting this use).
    function bakedFor(image) {
        let entry = bakedByImage.get(image);
        if (!entry) {
            entry = {pass: bakePass, uses: 0, lastUses: 0};
            bakedByImage.set(image, entry);
        }
        if (entry.pass !== bakePass) {
            entry.lastUses = entry.pass === bakePass - 1 ? entry.uses : 0;
            entry.uses = 0;
            entry.pass = bakePass;
        }
        entry.uses++;
        if (Math.max(entry.uses, entry.lastUses) < SHARED_USES) return null;
        if (entry.s !== bakeView.s || entry.smooth !== bakeView.smooth || entry.generation !== bakeGeneration) {
            Object.assign(entry, {s: bakeView.s, smooth: bakeView.smooth, generation: bakeGeneration, sway: new Map()});
        }
        return entry;
    }

    // draw(g) with world point (0, 0) at a whole canvas pixel, covering world box (x0, y0, w, h): {canvas, left, top}.
    function bake(x0, y0, w, h, draw) {
        const s = bakeView.s;
        const left = Math.floor(x0 * s) - 1, top = Math.floor(y0 * s) - 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil((x0 + w) * s) + 1 - left;
        canvas.height = Math.ceil((y0 + h) * s) + 1 - top;
        const g = canvas.getContext('2d');
        g.imageSmoothingEnabled = bakeView.smooth;
        g.imageSmoothingQuality = bakeView.quality;
        g.setTransform(s, 0, 0, s, -left, -top);
        draw(g);
        bakesLeft--;
        if (++bakedCount > BAKED_MAX) {
            bakedCount = 0;
            bakeGeneration++;
        }
        return {canvas, left, top};
    }

    // Copy `canvas` (in canvas pixels) to whole canvas pixel (X, Y), in one
    // call: placed in world units under the view's scale, it lands exactly on
    // whole pixels, and nearest sampling takes each pixel as it is. (Swapping
    // the transform to the identity and back costs three more calls, and the
    // GPU replays every call.)
    function drawPixelsAt(canvas, X, Y) {
        const m = bakeView.matrix, s = bakeView.s;
        const smooth = ctx.imageSmoothingEnabled;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(canvas, (X - m.e) / s, (Y - m.f) / s, canvas.width / s, canvas.height / s);
        ctx.imageSmoothingEnabled = smooth;
    }

    function drawBaked(sprite, at) {
        drawPixelsAt(sprite.canvas, at[0] + sprite.left, at[1] + sprite.top);
    }

    const plantSilhouettes = new WeakMap();
    function drawPlantShadow(ctx, image, x, y, size, fern, light, sunlight) {
        let silhouette = plantSilhouettes.get(image);
        if (!silhouette) {
            silhouette = document.createElement('canvas');
            silhouette.width = image.naturalWidth;
            silhouette.height = image.naturalHeight;
            const brush = silhouette.getContext('2d');
            brush.drawImage(image, 0, 0);
            brush.globalCompositeOperation = 'source-in';
            brush.fillStyle = '#060e18';
            brush.fillRect(0, 0, silhouette.width, silhouette.height);
            plantSilhouettes.set(image, silhouette);
        }
        const rootY = y + size * 0.94;
        ctx.save();
        ctx.fillStyle = 'rgba(6,14,24,0.30)';
        ctx.beginPath();
        ctx.ellipse(x + size * 0.5, rootY, size * (fern ? 0.40 : 0.33),
            size * 0.11, 0, 0, Math.PI * 2);
        ctx.fill();
        if (sunlight > 0.01) {
            // Flatten the sprite onto the ground with its bottom edge fixed at the roots.
            const reach = Math.min(1.6, light.length) * (fern ? 0.34 : 0.24);
            ctx.translate(x, rootY);
            ctx.transform(1, 0, -light.dirX * reach, -light.dirY * reach, 0, 0);
            ctx.globalAlpha *= 0.42 * sunlight;
            ctx.drawImage(silhouette, 0, -size, size, size);
        }
        ctx.restore();
    }

    // The meadow plants' shadows hold still (only the plants sway), so they
    // go down as one layer: drawn at the canvas's resolution, in whole
    // pixels, and redrawn only when the light has moved enough to see or a
    // plant changes, instead of nine canvas calls per plant per frame.
    const plantShadows = {canvas: null, brush: null, grid: null, images: [], clumps: []};
    // How finely the light is followed: a degree of the sun's bearing, 1/64
    // of the shadow's length and 1/64 of its strength.
    const PLANT_SHADOW_STEPS = {angle: 180 / Math.PI, length: 64, sun: 64};
    function drawPlantShadows(grid, grass, art, cols, rows, left, top) {
        const at = bakedAt(left, top);
        if (!at) return false;          // off whole pixels (a handheld slide): each plant draws its own
        const layer = plantShadows;
        const size = Game.config.TILE_SIZE;
        const scale = bakeView.s;
        const light = art.light;
        const angle = Math.round(Math.atan2(light.dirY, light.dirX) * PLANT_SHADOW_STEPS.angle);
        const length = Math.round(Math.min(1.6, light.length) * PLANT_SHADOW_STEPS.length);
        const sun = art.sunlight > 0.01 ? Math.round(art.sunlight * PLANT_SHADOW_STEPS.sun) : 0;
        let stale = layer.grid !== grid || layer.scale !== scale || layer.cols !== cols || layer.rows !== rows
            || layer.angle !== angle || layer.length !== length || layer.sun !== sun;
        const n = cols * rows;
        for (let i = 0; i < n && !stale; i++) {
            const clump = grass[i];
            const shown = clump && (!clump.needsTree || Game.Foliage.besideTree(grid, i % cols, Math.floor(i / cols))) ? clump : null;
            stale = layer.clumps[i] !== shown || (shown && layer.images[i] !== meadowPlantImage(art, shown));
        }
        if (stale) {
            if (!layer.canvas) layer.canvas = document.createElement('canvas');
            const width = Math.ceil(cols * size * scale), height = Math.ceil(rows * size * scale);
            if (layer.canvas.width !== width || layer.canvas.height !== height) {
                layer.canvas.width = width;     // also clears it
                layer.canvas.height = height;
                layer.brush = layer.canvas.getContext('2d');
            }
            const g = layer.brush;
            g.setTransform(1, 0, 0, 1, 0, 0);
            g.clearRect(0, 0, width, height);
            g.setTransform(scale, 0, 0, scale, 0, 0);
            g.imageSmoothingEnabled = bakeView.smooth;
            g.imageSmoothingQuality = bakeView.quality;
            // The light at the steps followed, so the layer is the same
            // whichever moment inside a step drew it.
            const bearing = angle / PLANT_SHADOW_STEPS.angle;
            const stepped = {dirX: Math.cos(bearing), dirY: Math.sin(bearing), length: length / PLANT_SHADOW_STEPS.length};
            const sunlight = sun / PLANT_SHADOW_STEPS.sun;
            for (let i = 0; i < n; i++) {
                const clump = grass[i];
                const shown = clump && (!clump.needsTree || Game.Foliage.besideTree(grid, i % cols, Math.floor(i / cols))) ? clump : null;
                const image = shown && meadowPlantImage(art, shown);
                layer.clumps[i] = shown;
                layer.images[i] = image;
                if (!image) continue;
                const fern = shown.needsTree && shown.scatter < 0.7;
                drawPlantShadow(g, image, (i % cols) * size, Math.floor(i / cols) * size, size, fern, stepped, sunlight);
            }
            layer.clumps.length = layer.images.length = n;
            Object.assign(layer, {grid, scale, cols, rows, angle, length, sun});
        }
        drawPixelsAt(layer.canvas, at[0], at[1]);
        return true;
    }

    // The sprite in SWAY_SLICES, each moved `offsets[i]` whole pixels across.
    function paintSwaySlices(g, image, x, y, offsets, size) {
        const srcW = image.naturalWidth || image.width;
        const srcH = image.naturalHeight || image.height;
        for (let i = 0; i < SWAY_SLICES.length - 1; i++) {
            const top = Math.round(srcH * SWAY_SLICES[i] / 32);
            const rows = Math.round(srcH * SWAY_SLICES[i + 1] / 32) - top;
            if (rows <= 0) continue;
            const destTop = Math.round(size * top / srcH);
            const destBottom = Math.round(size * (top + rows) / srcH);
            g.drawImage(image, 0, top, srcW, rows, x + offsets[i], y + destTop, size, destBottom - destTop);
        }
    }

    const swayOffsets = new Array(SWAY_SLICES.length - 1).fill(0);
    function renderSwayingImage(image, x, y, lean, size = Game.config.TILE_SIZE) {
        const shift = lean * Game.Wind.MAX_SHIFT;
        if (Math.round(shift) === 0 || Game.Perf.skip.sway) {
            ctx.drawImage(image, x, y, size, size);
            return;
        }
        const srcH = image.naturalHeight || image.height;
        // The offsets, and a number naming them (each well inside ±16 px).
        let key = size;
        let lo = 0, hi = 0;
        for (let i = 0; i < SWAY_SLICES.length - 1; i++) {
            const top = Math.round(srcH * SWAY_SLICES[i] / 32);
            const rows = Math.round(srcH * SWAY_SLICES[i + 1] / 32) - top;
            const offset = rows > 0 ? Math.round(shift * swayBend((top + rows / 2) / srcH)) : 0;
            swayOffsets[i] = offset;
            key = key * 32 + clamp(offset + 16, 0, 31);
            lo = Math.min(lo, offset);
            hi = Math.max(hi, offset);
        }
        const at = bakedAt(x, y);
        if (!at) {
            paintSwaySlices(ctx, image, x, y, swayOffsets, size);
            return;
        }
        const entry = bakedFor(image);
        let baked = entry && entry.sway.get(key);
        if (!baked) {
            if (!entry || bakesLeft <= 0) {
                paintSwaySlices(ctx, image, x, y, swayOffsets, size);
                return;
            }
            const offsets = swayOffsets.slice();
            baked = bake(lo - 1, -1, size + hi - lo + 2, size + 2, g => paintSwaySlices(g, image, 0, 0, offsets, size));
            entry.sway.set(key, baked);
        }
        drawBaked(baked, at);
    }


    // Grass and water colours follow the season (dormant grass, colder water).
    const seasonTint = {fade: 0, colors: new Map()};
    // Fishing shores carry measured bottom depths. Keep the strongest contrast
    // near the bank, then ease from open-water blue to navy over deeper holes.
    const shoreBlues = {
        water: [[26, 147, 211], [22, 108, 181], [18, 69, 142], [11, 34, 85]],
        ocean: [[17, 132, 199], [16, 94, 173], [17, 58, 132], [12, 26, 74]]
    };
    const shoreDepths = [1, 3, 6, 14];
    // Only fishing-zone water (measured depths) gets the gradient; overworld
    // water keeps its flat depth-band tiles.
    function hasShoreGradient(tile) {
        return Tile.isWater(tile) && Number.isFinite(tile.depth);
    }
    function shoreWaterColor(tile) {
        const colors = shoreBlues[tile.kind];
        const depth = tile.depth;
        for (let i = 1; i < shoreDepths.length; i++) {
            if (depth <= shoreDepths[i]) {
                const t = Math.max(0, (depth - shoreDepths[i - 1]) / (shoreDepths[i] - shoreDepths[i - 1]));
                return colors[i - 1].map((c, k) => Math.round(c + (colors[i][k] - c) * t));
            }
        }
        return colors[colors.length - 1];
    }
    // Lake ice: snowy white over the shallows, clearer grey-blue over deep
    // water, where the dark below shows through (by the same depth steps).
    // Thin ice is dark and glassy: the less of it, the more the water shows.
    const iceTones = [[226, 234, 240], [204, 220, 232], [170, 194, 214], [128, 156, 184]];
    const thinIce = [52, 84, 112];
    function iceColor(tile) {
        const depth = tile.depth ?? tile.shoreDistance ?? (tile.walkable ? 1 : 4);
        let tone = iceTones[iceTones.length - 1];
        for (let i = 1; i < shoreDepths.length; i++) {
            if (depth <= shoreDepths[i]) {
                const t = Math.max(0, (depth - shoreDepths[i - 1]) / (shoreDepths[i] - shoreDepths[i - 1]));
                tone = iceTones[i - 1].map((c, k) => c + (iceTones[i][k] - c) * t);
                break;
            }
        }
        const thin = clamp(1 - Game.Ice.onTile(tile) / Game.Ice.SAFE, 0, 1) * 0.75;
        return tone.map((c, k) => Math.round(c + (thinIce[k] - c) * thin));
    }

    // A frozen tile's texture: a drift of snow or a hairline crack, the same
    // every time for the same place.
    function paintIceDetail(target, x, y, col, row) {
        const size = Game.config.TILE_SIZE;
        const h = (Math.imul(col | 0, 73856093) ^ Math.imul(row | 0, 19349663)) >>> 0;
        const pick = h % 7;
        if (pick < 2) {
            target.fillStyle = 'rgba(255,255,255,0.45)';
            const w = size * (0.35 + (h >>> 4 & 7) / 20);
            target.fillRect(x + (h >>> 8 & 15) % (size - w), y + 4 + (h >>> 12 & 15) % (size - 8), w, 2);
        } else if (pick === 2) {
            target.fillStyle = 'rgba(70,100,130,0.35)';
            let cx = x + 4 + (h >>> 8 & 15), cy = y + 4 + (h >>> 12 & 15);
            for (let i = 0; i < 6; i++) {
                target.fillRect(cx, cy, 2, 1);
                cx += 2;
                cy += ((h >>> (16 + i)) & 1) ? 1 : -1;
            }
        }
    }

    function updateSeasonTint(day) {
        const fade = day === null ? 0 : Game.Foliage.grassFade(day);
        if (Math.abs(fade - seasonTint.fade) > 0.002) {
            seasonTint.fade = fade;
            seasonTint.colors.clear();
        }
    }
    const caveGround = Tile.darkGrass();
    // Fill styles by colour, built once: tiles are drawn every frame and the
    // palette is small. A colour packs into one number (24 bits), so the
    // lookup makes no string; anything that won't pack is built as needed.
    function packRgb(c) {
        const r = c[0], g = c[1], b = c[2];
        if ((r & 255) !== r || (g & 255) !== g || (b & 255) !== b) return -1;
        return (r << 16) | (g << 8) | b;
    }
    const rgbFills = new Map();
    function rgbFill(c) {
        const key = packRgb(c);
        if (key < 0) return `rgb(${c.join(',')})`;
        let fill = rgbFills.get(key);
        if (!fill) rgbFills.set(key, fill = `rgb(${c.join(',')})`);
        return fill;
    }
    // A remembered tile: its colour at a quarter.
    const dimFills = new Map();
    function dimFill(c) {
        const key = packRgb(c);
        let fill = key < 0 ? undefined : dimFills.get(key);
        if (!fill) {
            fill = `rgb(${c.map(v => Math.floor(v / 4)).join(',')})`;
            if (key >= 0) dimFills.set(key, fill);
        }
        return fill;
    }
    function tintedFill(tile) {
        if (tile.caveCell !== undefined && tile.kind === 'rock') tile = caveGround;
        if (Tile.isIce(tile)) return rgbFill(iceColor(tile));
        const fade = seasonTint.fade;
        const water = Tile.isWater(tile);
        const color = hasShoreGradient(tile) ? shoreWaterColor(tile) : tile.color;
        // Grass, and the ground under trees (a tree tile's own colour is dark grass).
        const grass = Tile.isGrass(tile) || tile.kind === 'tree';
        if (fade <= 0 || !(water || grass) || !Game.Areas.outdoors()) return rgbFill(color);
        const packed = packRgb(color);
        const key = packed < 0 ? (water ? 'w' : 'g') + color.join(',') : (water ? 0x1000000 : 0) + packed;
        let fill = seasonTint.colors.get(key);
        if (!fill) {
            const c = water ? Game.Foliage.waterColor(color, fade) : Game.Foliage.grassColor(color, fade);
            fill = `rgb(${c.join(',')})`;
            seasonTint.colors.set(key, fill);
        }
        return fill;
    }

    function mountCaveTorch(x, y, seconds, phase, wind) {
        // The iron cup and its bracket receive the same daylight as the rock.
        ctx.fillStyle = '#342a28';
        ctx.fillRect(x-2,y+2,5,9);
        ctx.fillRect(x-4,y,8,3);
        ctx.fillStyle = '#9a7558';
        ctx.fillRect(x-1,y+3,2,6);
        ctx.fillRect(x-3,y,6,1);

        const flicker = 0.65*Math.sin(seconds*9+phase) + 0.35*Math.sin(seconds*17+2*phase);
        const tip = Math.round(1.8*Math.sin(seconds*7+phase) + wind);
        caveTorchesOnScreen.push({x, y:y-4, tip, height:8+Math.round(2*flicker),
            radius:Game.config.TILE_SIZE*(1.65+0.10*flicker), strength:0.88+0.10*flicker});
    }

    function drawCaveFlame({x,y,tip,height,strength}) {
        Game.Draw.softGlow(ctx,x,y,10,0.32*strength,[255,173,54],[234,75,15]);
        const foot = y+4;
        ctx.fillStyle = '#e86420';
        ctx.fillRect(x-3,foot-5,6,5);
        ctx.fillRect(x-2,foot-7,4,4);
        ctx.fillStyle = '#ffac3e';
        ctx.fillRect(x-2,foot-5,4,4);
        ctx.fillRect(x-1+Math.sign(tip),foot-height+1,3,height-4);
        ctx.fillRect(x+tip,foot-height-1,2,3);
        ctx.fillStyle = '#fff2ac';
        ctx.fillRect(x-1,foot-4,2,4);
    }

    function drawCottageWindow({x,y,level}) {
        ctx.save();
        ctx.translate(x,y);
        ctx.globalAlpha = level;
        ctx.globalCompositeOperation = 'screen';
        // A pool of transmitted light below the sill, brightest against the foundation.
        ctx.save();
        ctx.translate(21,96);
        ctx.scale(25,15);
        const pool = ctx.createRadialGradient(0,-0.15,0,0,0,1);
        pool.addColorStop(0,'rgba(246,161,64,0.42)');
        pool.addColorStop(0.55,'rgba(234,144,46,0.22)');
        pool.addColorStop(1,'rgba(235,135,42,0)');
        ctx.fillStyle = pool;
        ctx.fillRect(-1,-1,2,2);
        ctx.restore();
        const halo = ctx.createRadialGradient(22,70,1,22,70,14);
        halo.addColorStop(0,'rgba(255,180,76,0.48)');
        halo.addColorStop(1,'rgba(244,142,49,0)');
        ctx.fillStyle = halo;
        ctx.fillRect(8,56,28,28);
        ctx.fillStyle = '#ffcf78';
        for (const px of [19,23]) for (const py of [67,71]) ctx.fillRect(px,py,3,3);
        ctx.restore();
    }

    function cottageExterior(x,y,seconds) {
        if (Game.Clock.isNight()) cottageWindowsOnScreen.push({x,y,level:0.96+0.04*Math.sin(seconds*2.3)});
        if (!Game.Cottage.climate().lit) return;
        const wind = Game.Weather.wind();
        ctx.save();
        ctx.fillStyle = '#bcb7ac';
        for (let i=0;i<8;i++) {
            const age = (seconds/3.4+i/8)%1;
            const drift = age*age*24*Math.min(2,wind.strength);
            const cx = Math.round(x+18+wind.x*drift+Math.sin(seconds*1.7+age*5)*age*3);
            const cy = Math.round(y+4-34*age+wind.y*drift*0.24);
            const r = 1+Math.floor(age*6);
            ctx.globalAlpha = 0.48*(1-age)*Math.min(1,age*16);
            const halfHeight = Math.max(1,Math.round(r*0.65));
            ctx.fillRect(cx-r,cy-halfHeight+1,2*r+1,2*halfHeight-1);
            ctx.fillRect(cx-r+1,cy-halfHeight,2*r-1,1);
            ctx.fillRect(cx-r+1,cy+halfHeight,2*r-1,1);
        }
        ctx.restore();
    }

    function renderCaster(tile, x, y, screenX, screenY, seconds, grid = null, day = null) {
        if (tile.sprite === 'starterCottage') {
            renderTileImage(tile,screenX,screenY,ctx,x,y);
            if (tile.cell === 0) cottageExterior(screenX,screenY,seconds);
            return;
        }
        let image = tileImages[tile.kind];
        if (tile.kind === 'tree' && Game.TreeArt.isReady()) {
            const look = Game.TreeArt.look(grid, x, y, day);
            if (look && !look.state.summer) image = Game.TreeArt.sprite(look.state, look.genes);
        }
        const loaded = image && image.complete !== false && (image.naturalWidth || image.width) > 0;
        if (tile.kind === 'tree') {
            const lean = Game.Wind.lean(x, y, seconds);
            if (loaded) {
                renderSwayingImage(image, screenX, screenY, lean);
            } else {
                renderGlyph(tile.glyph, screenX + lean * Game.Wind.MAX_SHIFT * 0.5, screenY, getTileGlyphColor(tile));
            }
            return;
        }
        if (loaded) {
            ctx.drawImage(image, screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        } else if (tile.glyph && tile.glyph !== '.') {
            renderGlyph(tile.glyph, screenX, screenY, getTileGlyphColor(tile));
        }
    }

    // Whether entity `desc`'s sprite has loaded and can be drawn.
    function entityImageReady(desc) {
        const image = desc.sprite ? tileImages[desc.sprite] : null;
        return !!image && image.complete && image.naturalWidth > 0;
    }

    // How fast an entity's animated sprite (a strip of frames) plays when
    // it stands; a walking strip goes at Game.Walk's pace.
    const ENTITY_FPS = 6;

    function imageReady(name) {
        const image = name ? tileImages[name] : null;
        return !!image && image.complete && image.naturalWidth > 0 ? image : null;
    }

    /**
     * Draw `desc`'s sprite at (x, y). A sprite wider than it is tall is a
     * strip of square frames (the hero's idle, assets/sprites/player/heroIdle.png),
     * played on a loop; `phase` starts it on its own frame.
     *
     * desc.heading ('side', 'up' or 'down', set by Game.Turn as they step)
     * picks the sprite: mid-step (`walk`, from Game.Walk) the one in
     * desc.walkSprites for it, standing the one in desc.sprites; without
     * one, desc.sprite, the side view. Side views are drawn facing right,
     * and mirrored when desc.facing is -1.
     */
    function renderEntityImage(desc, x, y, phase = 0, walk = null, target = ctx) {
        if (!entityImageReady(desc)) return false;
        const heading = desc.heading || 'side';
        let image = walk && walk.walking && desc.walkSprites && imageReady(desc.walkSprites[heading]);
        let fps = Game.Walk.FPS;
        let seconds = walk ? walk.seconds : 0;
        if (!image) {
            image = (desc.sprites && imageReady(desc.sprites[heading])) || tileImages[desc.sprite];
            fps = ENTITY_FPS;
            seconds = animationSeconds();
        }
        const mirror = desc.facing === -1 && (heading === 'side' || image === tileImages[desc.sprite]);
        if (desc.tint) image = tintedImage(desc.sprite, image, desc.tint);
        const T = Game.config.TILE_SIZE;
        const h = image.naturalHeight || image.height;
        const frames = Math.max(1, Math.round((image.naturalWidth || image.width) / h));
        const frame = (Math.floor(seconds * fps) + phase) % frames;

        target.save();
        target.imageSmoothingEnabled = false;
        if (mirror) {
            target.translate(x + T, y);
            target.scale(-1, 1);
            x = 0;
            y = 0;
        }
        target.drawImage(image, frame * h, 0, h, h, x, y, T, T);
        target.restore();
        return true;
    }

    // A tip-up (Game.TipUps) at (x, y): the dark hole in the ice, the wooden
    // cross over it, and its orange flag: folded down flat along the upright
    // while it waits, sprung up and waving once a fish takes the minnow.
    function renderTipUp(tip, x, y) {
        const T = Game.config.TILE_SIZE, u = T / 32;
        const image = tileImages.tipUpSet;
        const ready = image && image.complete && image.naturalWidth > 0;
        const cx = x + T / 2, cy = y + (ready ? 26 : 20) * u;
        ctx.fillStyle = 'rgb(28, 52, 74)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, 6 * u, 3.5 * u, 0, 0, Math.PI * 2);
        ctx.fill();
        if (ready) {
            const frame = Game.TipUps.flagUp(tip) ? 1 + Math.floor(animationSeconds() * 4) % 2 : 0;
            ctx.drawImage(image, frame * 32, 0, 32, 32, x, y, T, T);
            return;
        }
        ctx.fillStyle = 'rgb(122, 84, 46)';
        ctx.fillRect(cx - 11 * u, cy - 1 * u, 22 * u, 2 * u);              // the cross piece over the hole
        ctx.fillRect(cx - 1 * u, cy - 5 * u, 2 * u, 9 * u);                // and the other, seen end-on
        if (Game.TipUps.flagUp(tip)) {
            ctx.fillRect(cx - 1 * u, cy - 20 * u, 2 * u, 16 * u);          // the spring, standing up
            const wave = Math.sin(animationSeconds() * 8) * u;
            ctx.fillStyle = 'rgb(255, 110, 20)';
            ctx.beginPath();
            ctx.moveTo(cx + 1 * u, cy - 20 * u);
            ctx.lineTo(cx + 10 * u, cy - 17 * u + wave);
            ctx.lineTo(cx + 1 * u, cy - 13 * u);
            ctx.closePath();
            ctx.fill();
        } else {
            ctx.fillRect(cx - 1 * u, cy - 1 * u, 13 * u, 1.5 * u);          // the spring, folded down
            ctx.fillStyle = 'rgb(230, 95, 20)';
            ctx.fillRect(cx + 9 * u, cy - 3 * u, 5 * u, 4 * u);
        }
    }

    // The minimap (see renderMinimap): its tiles, drawn when they change.
    const MINIMAP_PAD = 8, MINIMAP_MAX = 160;   // px round it, and most px across
    const MINIMAP_MIN = 80, MINIMAP_OVER = 150; // px: the least room beside the view; across, over it
    const MINIMAP_FADED = 0.2, MINIMAP_FADE_S = 0.25;   // its opacity with the player under it; seconds to fade
    const minimap = {canvas: null, grid: null, key: null, alpha: 1, at: 0};

    function getMapTileColor(tile) {
        if (!tile) return '#050608';
        if (Tile.isIce(tile) || hasShoreGradient(tile)) return tintedFill(tile);

        switch (tile.kind) {
            case 'dungeonEntrance': return '#f6d365';
            case 'tree': return '#0f4f26';
            case 'rock': return '#77736b';
            case 'bridge': return '#9a632f';
            case 'sand': return '#c2aa65';
            case 'water': return tile.walkable ? '#48a7d8' : '#135ea8';
            case 'ocean': return tile.walkable ? '#45a4c8' : '#082f70';
            default: break;
        }

        if (tile.kind === 'downStairs' || tile.kind === 'dungeonExit') return '#f6d365';
        if (!tile.walkable) return '#33343a';
        return tintedFill(tile);
    }


    // Public API
    return {
        // Initialization
        init(canvasId) {
            canvas = document.getElementById(canvasId);
            ctx = canvas.getContext('2d');
            // No ligatures: Azeret Mono would join 'fi' into one glyph, which reads as 'fı'.
            ctx.textRendering = 'optimizeSpeed';
            document.fonts?.addEventListener('loadingdone', () => { groundVersion++; Game.Frame?.invalidate(); });
            
            if (!canvas || !ctx) {
                throw new Error('Canvas not supported or not found');
            }
            
            // Create offscreen lighting canvas
            lightCanvas = document.createElement('canvas');
            lightCanvas.width = Game.config.SCREEN_PIXEL_WIDTH;
            lightCanvas.height = Game.config.SCREEN_PIXEL_HEIGHT;
            lightCtx = lightCanvas.getContext('2d');

            loadTileImage('tallGrass', 'assets/sprites/terrain/tall-grass.png');
            loadTileImage('woodlandFern', 'assets/sprites/terrain/woodland-fern.png');
            loadTileImage('dormantGrass', 'assets/sprites/terrain/tall-grass-dormant.png');
            loadTileImage('tree', 'assets/sprites/terrain/tree.png');
            loadTileImage('starterCottage', 'assets/sprites/terrain/starter-cottage.png');
            Game.TreeArt.prepare();
            loadTileImage('rock', 'assets/sprites/terrain/rock.png');
            loadTileImage('sand', 'assets/sprites/terrain/sand.png');
            loadTileImage('floor', 'assets/sprites/terrain/dungeonFloorAtlas.png');
            loadTileImage('wall', 'assets/sprites/terrain/dungeonWallAtlas.png');
            loadTileImage('bridge', 'assets/sprites/terrain/bridge.png');
            loadTileImage('bridgeVertical', 'assets/sprites/terrain/bridgeVertical.png');
            loadTileImage('dungeonEntrance', 'assets/sprites/terrain/dungeonEntrance.png');
            loadTileImage('overworldCave', 'assets/sprites/terrain/overworld-cave.png');
            loadTileImage('downStairs', 'assets/sprites/terrain/dungeonEntrance.png');
            loadTileImage('dungeonExit', 'assets/sprites/terrain/dungeonExit.png');
            for (const species of [
                'slime', 'orcWarrior', 'goblin', 'giantRat', 'berserker', 'skeletonWarrior',
                'giantSpider', 'caveTroll', 'bear', 'wolf', 'coyote', 'bobcat', 'dragon'
            ]) {
                loadTileImage(species, 'assets/sprites/monsters/' + species + '.png');
                loadTileImage(species + 'Portrait', 'assets/sprites/portraits/' + species + '.png');
            }
            loadTileImage('bedroll', 'assets/sprites/items/bedroll.png');
            loadTileImage('fishing_pole', 'assets/sprites/items/fishing_pole.png');
            loadTileImage('campfire', 'assets/sprites/items/campfire.png');   // a strip of 8 frames (renderCampfires)
            loadTileImage('heroIdle', 'assets/sprites/player/heroIdle.png');   // a strip of 8 frames (renderEntityImage)
            loadTileImage('heroIdleUp', 'assets/sprites/player/heroIdleUp.png');   // the same, from behind
            loadTileImage('heroIdleDown', 'assets/sprites/player/heroIdleDown.png');   // the same, from the front
            loadTileImage('heroWalkDown', 'assets/sprites/player/heroWalkDown.png');   // walking toward the camera, 8 frames: two steps
            loadTileImage('heroWalkUp', 'assets/sprites/player/heroWalkUp.png');   // walking away, the same
            loadTileImage('heroWalk', 'assets/sprites/player/heroWalk.png');   // walking right (mirrored for left), the same
            loadTileImage('angler', 'assets/sprites/npcs/angler.png');
            loadTileImage('anglerPortrait', 'assets/sprites/portraits/angler.png');   // 128×128, for his dialog
            loadTileImage('luna', 'assets/sprites/npcs/luna.png');
            loadTileImage('lunaPortrait', 'assets/sprites/portraits/luna.png');
            loadTileImage('mara', 'assets/sprites/npcs/mara.png');
            loadTileImage('maraPortrait', 'assets/sprites/portraits/mara.png');
            loadTileImage('heroPortrait', 'assets/sprites/portraits/hero.png');   // 128×128, the hero's side of a dialog
            for (const name of ITEM_ART) loadTileImage(name, 'assets/sprites/items/' + name + '.png');
            loadTileImage('tipUpSet', 'assets/sprites/items/tipUpSet.png');
            for (const id of FISH_ART) {
                loadTileImage('fish.' + id, 'assets/sprites/fish/' + id + '.png');
                loadTileImage('fishLarge.' + id, 'assets/sprites/fishLarge/' + id + '.png');
            }
            for (const id of LURE_ART) loadTileImage('lure.' + id, 'assets/sprites/lures/' + id + '.png');
            
            return true;
        },
        
        // Main render function: whatever screens are open (see Game.Screens).
        render() {
            ctx.fillStyle = 'black';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            Game.Screens.render(ctx);
            Game.Fanfare.render(ctx);   // a level up, over everything
        },

        // The world: terrain, entities, light, weather and sky (the 'game'
        // screen draws the HUD over it).
        renderWorld(world, playerEid) {
            const shakeOffset = Game.VisualEffects.DungeonShake.getOffset();

            const P = Game.Perf;
            const off = P.skip;
            let t = P.begin();
            const view = Game.Camera.view();   // (on the handheld, zoomed in around the player)
            const sliding = Game.Slide.active();
            if (!sliding) drawScene(world, playerEid, view, shakeOffset);   // times its own parts
            t = P.begin();
            Game.Camera.begin(ctx, view);
            ctx.translate(shakeOffset.x, shakeOffset.y);
            if (sliding) {
                scene.grid = null;    // (the torches and windows found are the slide's: draw the scene afresh after)
                cottageWindowsOnScreen.length = 0;
                caveTorchesOnScreen.length = 0;
                this.renderOverworldTransition(playerEid);
                t = P.lap('render.slide', t);
            } else {
                this.renderEntities(playerEid, gridOrigin(world.grid));
                Game.VisualEffects.Explosions.render(ctx, gridOrigin(world.grid));
                t = P.lap('render.entities', t);
                if (!off.lighting) this.renderLighting(playerEid);
                t = P.lap('render.lighting', t);
            }
            const seconds = animationSeconds();
            if (Game.Areas.outdoors()) {
                Game.WeatherView.renderClouds(ctx);
                t = P.lap('render.clouds', t);
                t = drawVeil(world, view, shakeOffset, sliding);
                if (!off.tint) Game.WeatherView.renderTint(ctx, caveTorchesOnScreen);
                Game.WeatherView.renderLightning(ctx, seconds);
            }
            else if (Game.Areas.where() !== 'cottage' && Game.Rain.lastSeconds !== null) Game.Rain.reset();
            if (Game.Areas.where() === 'cottage') {
                const flash = Game.Lightning.flash(seconds);
                const room = cottageSurfaces.get(world.grid);
                if (flash > 0.01 && room?.cache.flash) {
                    const origin = gridOrigin(world.grid);
                    ctx.save();
                    ctx.globalCompositeOperation = 'screen';
                    ctx.globalAlpha = flash;
                    ctx.drawImage(room.cache.flash,origin.x,origin.y,room.surface.width,room.surface.height);
                    ctx.restore();
                }
            }
            // Flames make their own light, so they go on top of the night.
            for (const window of cottageWindowsOnScreen) drawCottageWindow(window);
            for (const torch of caveTorchesOnScreen) drawCaveFlame(torch);
            if (!sliding) {
                this.renderCampfires(world);
                if (Game.state.luna?.trailTorch && Game.Areas.where() === 'forest') {
                    const entry = world.chunkPath[world.chunkPath.length - 1]?.entrance;
                    if (entry) this.renderTrailTorch(world.grid, entry, seconds);
                }
            }
            t = P.lap('render.tint', t);
            // Fireflies glow, so they go on top of the night lighting.
            if (!sliding && !off.fireflies) this.renderFireflies(world);
            t = P.lap('render.fireflies', t);
            Game.Camera.end(ctx);
        },

        renderTrailTorch(grid, entry, seconds) {
            const origin = gridOrigin(grid);
            const size = Game.config.TILE_SIZE;
            const x = origin.x + entry.x * size + 6;
            const y = origin.y + entry.y * size + 14;
            const flicker = Math.sin(seconds * 9);
            ctx.save();
            Game.Draw.softGlow(ctx, x, y, 18 + flicker, 0.55, [255, 183, 66], [222, 81, 17]);
            ctx.fillStyle = '#54321d';
            ctx.fillRect(x - 2, y, 4, 14);
            ctx.fillStyle = '#ac8154';
            ctx.fillRect(x - 3, y, 6, 3);
            ctx.fillStyle = '#f87826';
            ctx.fillRect(x - 3, y - 5, 6, 5);
            ctx.fillRect(x - 1, y - 8 + Math.round(flicker), 3, 4);
            ctx.fillStyle = '#ffdf77';
            ctx.fillRect(x - 1, y - 4, 3, 4);
            ctx.restore();
        },

        // Campfires (Game.Campfire): the animated sprite (8 frames of 32×32
        // across, assets/sprites/items/campfire.png), shrunk toward its logs
        // as it burns low. Each fire starts at its own frame so neighbours
        // don't flicker in step. Drawn flames stand in until the image loads.
        renderCampfires(world) {
            const fires = Game.Campfire.fires();
            if (!fires.length) return;
            const T = Game.config.TILE_SIZE;
            const origin = gridOrigin(world.grid);
            const seconds = animationSeconds();
            // In the dark, an orange glow around the flames (the light they
            // throw on the ground is in the sky tint, Game.WeatherView).
            const amb = Game.Weather.ambient(Game.Clock.minutes());
            const dark = 1 - (amb[0] + amb[1] + amb[2]) / (3 * 255);
            ctx.save();
            for (const f of fires) {
                const cx = origin.x + f.x * T + T / 2;
                const base = origin.y + f.y * T + T * 0.8;
                if (dark > 0.05) {
                    // Pulsing slowly with the light in the tint (Game.Campfire.glowPulse).
                    const pulse = Game.Campfire.glowPulse(f, seconds);
                    const r = T * 2.6 * (Game.Campfire.burningLow(f) ? 0.6 : 1);
                    ctx.globalCompositeOperation = 'lighter';
                    Game.Draw.softGlow(ctx, cx, base - T * 0.2, r, 0.7 * dark * pulse, [255, 120, 35], [205, 65, 15]);
                    ctx.globalCompositeOperation = 'source-over';
                }
                const sheet = tileImages.campfire;
                if (sheet && sheet.complete && sheet.naturalWidth) {
                    const frames = Math.max(1, Math.round(sheet.naturalWidth / sheet.naturalHeight));
                    const frame = (Math.floor(seconds * CAMPFIRE_FPS) + f.x * 3 + f.y * 5) % frames;
                    const fw = sheet.naturalWidth / frames;
                    const s = Game.Campfire.burningLow(f) ? 0.7 : 1;
                    const left = origin.x + f.x * T + T * (1 - s) / 2;
                    const top = origin.y + f.y * T + T * (1 - s);
                    ctx.imageSmoothingEnabled = false;
                    ctx.drawImage(sheet, frame * fw, 0, fw, sheet.naturalHeight, left, top, T * s, T * s);
                    continue;
                }
                // Stones
                ctx.fillStyle = 'rgb(120, 115, 108)';
                for (let i = 0; i < 7; i++) {
                    const a = Math.PI * (0.1 + i / 6 * 0.8);
                    ctx.beginPath();
                    ctx.ellipse(cx - Math.cos(a) * T * 0.36, base - Math.sin(a) * T * 0.06 + T * 0.04, T * 0.07, T * 0.05, 0, 0, Math.PI * 2);
                    ctx.fill();
                }
                // Logs
                ctx.strokeStyle = 'rgb(92, 56, 28)';
                ctx.lineWidth = T * 0.1;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(cx - T * 0.26, base + T * 0.02); ctx.lineTo(cx + T * 0.22, base - T * 0.1);
                ctx.moveTo(cx + T * 0.26, base + T * 0.02); ctx.lineTo(cx - T * 0.22, base - T * 0.1);
                ctx.stroke();
                // Flames: red outside, orange, then a yellow heart, each swaying on its own.
                const size = Game.Campfire.burningLow(f) ? 0.55 : 1;
                const layers = [['rgb(220, 50, 30)', 0.42, 0.66], ['rgb(255, 140, 20)', 0.3, 0.5], ['rgb(255, 225, 90)', 0.16, 0.3]];
                layers.forEach(([color, w, h], i) => {
                    const flick = 1 + 0.13 * Math.sin(seconds * 9 + i * 2.1 + f.x) + 0.07 * Math.sin(seconds * 23 + i + f.y);
                    const sway = Math.sin(seconds * 5 + i * 1.7 + f.x * 0.7) * T * 0.05;
                    const halfW = w * T * size / 2;
                    const top = base - h * T * size * flick;
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    ctx.moveTo(cx - halfW, base - T * 0.04);
                    ctx.quadraticCurveTo(cx - halfW, (base + top) / 2, cx + sway, top);
                    ctx.quadraticCurveTo(cx + halfW, (base + top) / 2, cx + halfW, base - T * 0.04);
                    ctx.closePath();
                    ctx.fill();
                });
            }
            ctx.restore();
        },

        // On the handheld, zoomed in (Game.Camera): the whole of the area in
        // the space beside the view, top right, as far as it's been seen (fog
        // of war: what's in sight now bright, what was seen before dimmer,
        // the rest dark), with the view's square on it and the player. Over
        // the view, it fades while the player walks under it; fishing, it's away.
        renderMinimap() {
            const v = Game.Camera.view();
            const grid = Game.world.grid;
            const eid = Game.world.playerEid;
            const sight = eid && Game.ECS.getComponent(eid, 'vision');
            const pos = eid && Game.ECS.getComponent(eid, 'position');
            if (!v || !grid || !sight || !pos) return;
            const cols = gridWidth(grid), rows = gridHeight(grid);
            const W = Game.config.SCREEN_PIXEL_WIDTH;
            // Beside the view if there's room; otherwise over its top right corner.
            const room = W - (v.x + v.w) - 2 * MINIMAP_PAD;
            const beside = room >= MINIMAP_MIN;
            const cell = Math.max(1, Math.floor((beside ? Math.min(room, MINIMAP_MAX) : MINIMAP_OVER) / cols));
            const mw = cols * cell, mh = rows * cell;
            const mx = beside ? v.x + v.w + MINIMAP_PAD + Math.floor((room - mw) / 2) : v.x + v.w - mw - MINIMAP_PAD;
            const my = v.y + MINIMAP_PAD;
            // The tiles only change as the player moves or sees more: drawn
            // to a canvas of their own then, and that drawn each frame.
            const key = cols + 'x' + rows + ':' + cell + ':' + pos.x + ',' + pos.y + ':' + sight.seen.size + ':' + Math.floor(Date.now() / 1000);
            if (!minimap.canvas) minimap.canvas = document.createElement('canvas');
            const c = minimap.canvas;
            if (minimap.grid !== grid || minimap.key !== key) {
                minimap.grid = grid;
                minimap.key = key;
                if (c.width !== mw || c.height !== mh) { c.width = mw; c.height = mh; }
                const g = c.getContext('2d');
                updateSeasonTint(Game.TreeArt.today());
                g.fillStyle = '#07070c';
                g.fillRect(0, 0, mw, mh);
                for (let y = 0; y < rows; y++) {
                    for (let x = 0; x < cols; x++) {
                        if (!sight.seen.has(x, y)) continue;
                        g.fillStyle = getMapTileColor(grid[y][x]);
                        g.fillRect(x * cell, y * cell, cell, cell);
                        if (!sight.visible.has(x, y)) {
                            g.fillStyle = 'rgba(0,0,0,0.45)';
                            g.fillRect(x * cell, y * cell, cell, cell);
                        }
                    }
                }
            }
            // Over the view, it fades while the player is under it or a tile
            // from it (where they're drawn, mid-step), so they aren't hidden.
            const T = Game.config.TILE_SIZE, o = gridOrigin(grid);
            let under = false;
            if (!beside && !Game.Slide.active()) {
                const at = Game.Walk.track(eid, pos.x, pos.y, grid);
                const tile = T * v.scale;
                const px = v.x + (o.x + at.x * T - v.left) * v.scale, py = v.y + (o.y + at.y * T - v.top) * v.scale;
                under = px + tile > mx - tile && px < mx + mw + tile && py + tile > my - tile && py < my + mh + tile;
            }
            const now = performance.now() / 1000;
            const step = minimap.at ? Math.min(1, (now - minimap.at) / MINIMAP_FADE_S) : 1;
            minimap.at = now;
            // Fishing (the view keeping the aim or the bobber in sight), it fades away altogether.
            const target = Game.Camera.focused() ? 0 : under ? MINIMAP_FADED : 1;
            minimap.alpha += Math.sign(target - minimap.alpha) * Math.min(Math.abs(target - minimap.alpha), step);
            if (minimap.alpha <= 0) return;
            ctx.save();
            ctx.globalAlpha = minimap.alpha;
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(mx - 3, my - 3, mw + 6, mh + 6);
            ctx.drawImage(c, mx, my);
            ctx.strokeStyle = 'rgba(160,170,190,0.6)';
            ctx.lineWidth = 1;
            ctx.strokeRect(mx - 2.5, my - 2.5, mw + 5, mh + 5);
            // The player, and the view's square (not mid-slide: it's between two screens then).
            ctx.fillStyle = '#ff3b3b';
            ctx.fillRect(mx + pos.x * cell, my + pos.y * cell, cell, cell);
            if (!Game.Slide.active()) {
                const vx = (v.left - o.x) / T, vy = (v.top - o.y) / T;
                const x0 = Math.max(0, vx), y0 = Math.max(0, vy);
                const x1 = Math.min(cols, vx + Game.Camera.COLS), y1 = Math.min(rows, vy + Game.Camera.ROWS);
                ctx.strokeStyle = '#fff';
                ctx.strokeRect(Math.round(mx + x0 * cell) + 0.5, Math.round(my + y0 * cell) + 0.5,
                    Math.round((x1 - x0) * cell) - 1, Math.round((y1 - y0) * cell) - 1);
            }
            ctx.restore();
        },

        // For the screens (see Game.Draw): the sprite called `name` once
        // loaded, tinted `tint` (a colour) if given; or null.
        sprite(name, tint) {
            const image = imageReady(name);
            return image && tint ? tintedImage(name, image, tint) : image;
        },

        gridOrigin(grid) {
            return gridOrigin(grid);
        },

        /** Make map colours follow today's season (once before drawing a map). */
        updateMapTint() {
            updateSeasonTint(Game.TreeArt.today());
        },

        mapTileColor(tile) {
            return getMapTileColor(tile);
        },
        
        // Dungeon rendering
        renderDungeon(world, playerEid) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return;

            this.renderGrid(world.grid, vision, 0, 0);
        },

        renderOverworldPreview(grid) {
            caveTorchesOnScreen.length = 0;
            this.renderGrid(grid, null, 0, 0);
            for (const torch of caveTorchesOnScreen) drawCaveFlame(torch);
        },

        renderGrid(grid, vision, offsetX, offsetY) {
            const origin = gridOrigin(grid);
            const rows = gridHeight(grid);
            const cols = gridWidth(grid);
            if (origin.x > 0 || origin.y > 0) {
                ctx.fillStyle = 'rgb(12,12,18)';
                ctx.fillRect(offsetX, offsetY, Game.config.SCREEN_PIXEL_WIDTH, Game.config.SCREEN_PIXEL_HEIGHT);
            }
            const left = offsetX + origin.x;
            const top = offsetY + origin.y;
            const outdoors = Game.Areas.outdoors();
            const day = Game.TreeArt.today();
            updateSeasonTint(day);
            const P = Game.Perf;
            const timed = grid === Game.world.grid && !Game.Slide.active();
            let t = P.begin();

            if (!outdoors) {
                if (Game.Areas.where() === 'cottage') {
                    let room = cottageSurfaces.get(grid);
                    if (!room) {
                        room = {surface:document.createElement('canvas'),cache:{}};
                        cottageSurfaces.set(grid,room);
                    }
                    drawIndoorSurroundings(room,grid,origin,offsetX,offsetY);
                    if (cottageArtLoaded) {
                        // Just come in (not drawn a moment ago): the room as it was when we left is
                        // out of date, so it's lit afresh before it's shown, not swapped in frames later.
                        const now = performance.now();
                        const arriving = !(now - room.drawnAt < 500);
                        room.drawnAt = now;
                        if (arriving) room.pending = null;
                        const minute = Game.Clock.minutes();
                        const fire = Game.Cottage.climate().lit;
                        const skyDay = Game.Clock.day();
                        const weather = Game.Weather.sky();
                        const cloudCover = Math.round(weather.cover*16)/16;
                        const light = Game.Clock.shadowLight(minute);
                        const transmission = Math.round(Game.WeatherView.roofTransmission(Game.Places.live().outside,weather,light)*16)/16;
                        const altitude = Game.Clock.sky(minute).sunAlt;
                        // Follow twilight minute by minute. Outside twilight the projected panes move more slowly.
                        const skyMinute = altitude > -17 && altitude < 7 ? Math.floor(minute) : Math.floor(minute/5)*5;
                        if (!room.pending && (!room.art || room.fire !== fire || room.skyMinute !== skyMinute || room.skyDay !== skyDay || room.cloudCover !== cloudCover || room.transmission !== transmission)) {
                            const sun = Game.Clock.sun(skyMinute);
                            const night = !sun.up;
                            const sky = night ? Game.Clock.moon(skyMinute) : sun;
                            const skyColor = Game.Weather.ambient(skyMinute).map(v=>Math.round(v*transmission));
                            const daylight = skyColor.map((v,i) => Game.Util.clamp(
                                (v-Game.Clock.NIGHT_LIGHT[i])/(255-Game.Clock.NIGHT_LIGHT[i]),0,1));
                            const candle = Game.Clock.isNight();
                            const layout = Game.Places.live().layout;
                            const options = {night,fire,sky,daylight,candle,skyColor,cloudCover,transmission};
                            if (!room.art || arriving) {
                                room.art = CottageArt.prepare(room.surface,layout.rows,layout.furniture,true,layout.windowBay,options,room.cache);
                            } else {
                                const surface = document.createElement('canvas');
                                room.pending = {surface,steps:CottageArt.prepareSteps(surface,layout.rows,layout.furniture,true,layout.windowBay,options,room.cache)};
                            }
                            room.transmission = transmission;
                            room.cloudCover = cloudCover;
                            room.skyMinute = skyMinute;
                            room.skyDay = skyDay;
                            room.fire = fire;
                        }
                        if (room.pending) {
                            const deadline = performance.now()+2;
                            let result;
                            do { result = room.pending.steps.next(); } while (!result.done && performance.now()<deadline);
                            if (result.done) {
                                room.art = result.value;
                                room.surface = room.pending.surface;
                                room.pending = null;
                            }
                        }
                        room.art.paint(cottageRug,animationSeconds());
                    }
                    ctx.drawImage(room.surface,left,top);
                    return;
                }
                drawDungeonFloor(grid, vision, cols, rows, left, top);
                if (timed) P.lap('render.ground', t);
                return;
            }
            const grass = drawOutdoorGround(grid, cols, rows, left, top);
            const plants = meadowPlantArt(seasonTint.fade);
            const matrix = ctx.getTransform();
            startBaking();
            // Water features fit inside one tile. Include the tree canopy's
            // overhang so both passes can use the same visible grid bounds.
            const size = Game.config.TILE_SIZE;
            let firstX = 0, lastX = cols, firstY = 0, lastY = rows;
            if (matrix.a > 0 && matrix.d > 0 && !matrix.b && !matrix.c) {
                const margin = Math.ceil(Game.Wind.MAX_SHIFT) + 1;
                firstX = Math.max(0, Math.floor((-matrix.e / matrix.a - left - margin) / size));
                lastX = Math.min(cols, Math.ceil(((ctx.canvas.width - matrix.e) / matrix.a - left + margin) / size));
                firstY = Math.max(0, Math.floor((-matrix.f / matrix.d - top - 1) / size));
                lastY = Math.min(rows, Math.ceil(((ctx.canvas.height - matrix.f) / matrix.d - top + 1) / size));
            }
            // Draw the water surface between submerged features and shoreline plants.
            const featureSeconds = animationSeconds();
            const surface = grid.place?.shore || grid.place?.kind === 'overworld';
            const plantShadowsDown = !P.skip.shadows && drawPlantShadows(grid, grass, plants, cols, rows, left, top);
            for (let y = firstY; y < lastY; y++) {
                for (let x = firstX; x < lastX; x++) {
                    const tile = grid[y][x];
                    const clump = grass[y * cols + x];
                    if (clump && (!clump.needsTree || Game.Foliage.besideTree(grid,x,y))) {
                        drawMeadowPlant(plants, clump, left + x*size, top + y*size, x, y, featureSeconds, !plantShadowsDown);
                    }
                    const frozen = surface && Tile.isIce(tile);
                    const movingWater = surface && Tile.isWater(tile) && !frozen;
                    if (!tile.features && !movingWater) continue;
                    Game.WaterFeatures.draw(ctx, tile, x, y,
                        left + x * Game.config.TILE_SIZE, top + y * Game.config.TILE_SIZE, featureSeconds,
                        movingWater ? grid : null, frozen);
                }
            }
            if (timed) t = P.lap('render.ground', t);
            if (Game.Shadows.active() && !P.skip.shadows) Game.Shadows.render(ctx, grid, left, top);
            if (timed) t = P.lap('render.shadows', t);
            // Falling leaves go between the ground and the trees, so canopies
            // cover them. Only for the live grid (not the slide transition).
            if (timed && !P.skip.leaves) {
                this.renderLeaves(Game.world);
            }
            if (timed) t = P.lap('render.leaves', t);
            const seconds = animationSeconds();
            const cave = imageReady('overworldCave');
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    const tile = grid[y][x];
                    if (cave && tile.caveCell !== undefined) {
                        if (tile.caveCell === 4) {
                            const cx = left+(x-1)*size, cy = top+(y-1)*size;
                            ctx.drawImage(cave, cx, cy, 3*size, 3*size);
                            const wind = clamp(Game.Wind.lean(x,y,seconds),-2,2);
                            mountCaveTorch(cx+23,cy+74,seconds,0,wind);
                            mountCaveTorch(cx+73,cy+74,seconds,2.3,wind);
                        }
                        continue;
                    }
                    if (!Game.Shadows.isCaster(tile.kind)) continue;
                    if (tile.kind === 'tree' && (x < firstX || x >= lastX || y < firstY || y >= lastY)) continue;
                    renderCaster(tile, x, y,
                        left + x * Game.config.TILE_SIZE,
                        top + y * Game.config.TILE_SIZE,
                        seconds, grid, day);
                }
            }
            bakeView = null;
            if (timed) P.end('render.trees', t);
        },

        renderLeaves(world) {
            if (!Game.Areas.outdoors()) {
                if (Game.Leaves.list.length) Game.Leaves.reset();
                return;
            }
            const seconds = animationSeconds();
            const sky = Game.Weather.sky();
            Game.Leaves.source = Game.TreeArt.leafSource(Game.TreeArt.today());
            Game.Leaves.update(world.grid, seconds, sky.rain * (1 - sky.snow));
            const origin = gridOrigin(world.grid);

            drawLeaves(seconds,origin.x,origin.y);
        },


        renderFireflies(world) {
            if (!Game.Areas.outdoors()) return;
            const seconds = animationSeconds();
            const shelter = Game.Fireflies.shelter(Game.Weather.sky().rain, Game.Weather.conditions().temp);
            Game.Fireflies.update(world.grid, seconds, Game.Clock.minutes(), shelter);
            if (Game.Fireflies.list.length === 0) return;
            const origin = gridOrigin(world.grid);

            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (const f of Game.Fireflies.list) {
                const glow = Game.Fireflies.glow(f, seconds);
                if (glow <= 0.02) continue;
                const cx = Math.round(origin.x + f.x);
                const cy = Math.round(origin.y + f.y);

                // A faint glow a few pixels across...
                ctx.globalAlpha = 0.35 * glow;
                ctx.fillStyle = 'rgb(170, 240, 80)';
                ctx.fillRect(cx - 1, cy - 2, 3, 5);
                ctx.fillRect(cx - 2, cy - 1, 5, 3);
                // ...around a tiny bright core.
                ctx.globalAlpha = glow;
                ctx.fillStyle = 'rgb(250, 255, 190)';
                ctx.fillRect(cx, cy, glow > 0.6 ? 2 : 1, glow > 0.6 ? 2 : 1);
            }
            ctx.restore();
        },

        renderOverworldTransition(playerEid) {
            const transition = Game.Slide.current();
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!transition || !vision) return;

            const eased = Game.Slide.progress();
            const width = Game.config.SCREEN_PIXEL_WIDTH;
            const height = Game.config.SCREEN_PIXEL_HEIGHT;
            const dx = transition.direction.x;
            const dy = transition.direction.y;
            // Whole pixels: at a fractional offset every tile edge is
            // anti-aliased and the background shows through as grid lines.
            // The new screen is placed from the old one so they stay butted.
            const oldOffsetX = Math.round(-dx * eased * width);
            const oldOffsetY = Math.round(-dy * eased * height);
            const newOffsetX = oldOffsetX + dx * width;
            const newOffsetY = oldOffsetY + dy * height;

            this.renderGrid(transition.fromGrid, vision, oldOffsetX, oldOffsetY);
            this.renderGrid(transition.toGrid, vision, newOffsetX, newOffsetY);
            const toOrigin = gridOrigin(transition.toGrid);
            this.renderEntities(playerEid, {x: newOffsetX + toOrigin.x, y: newOffsetY + toOrigin.y});
        },
        
        renderTile(tile, x, y, vision, offsetX = 0, offsetY = 0, deferCasterImage = false) {
            const screenX = x * Game.config.TILE_SIZE + offsetX;
            const screenY = y * Game.config.TILE_SIZE + offsetY;
            const isOutdoors = Game.Areas.outdoors();
            const isVisible = isOutdoors || vision.visible.has(x, y);
            const isSeen = isOutdoors || vision.seen.has(x, y);

            if (isVisible) paintGroundTile(ctx, tile, screenX, screenY, deferCasterImage, x, y);
            else paintDungeonTile(ctx, tile, screenX, screenY, x, y, isSeen ? REMEMBERED : UNSEEN);
        },
        
        // Entity rendering
        renderEntities(playerEid, offset = {x: 0, y: 0}) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return;
            
            const entities = Game.ECS.getEntitiesWith(['position', 'descriptor']);
            // The cottage displays its entire floor plan. Only dungeons use the sight mask.
            const useSightMask = Game.Places.underground();
            
            for (const eid of entities) {
                const pos = Game.ECS.getComponent(eid, 'position');
                const desc = Game.ECS.getComponent(eid, 'descriptor');
                const hp = Game.ECS.getComponent(eid, 'health');
                
                // Skip dead entities or invisible ones; campfires are drawn
                // over the night lighting (renderCampfires).
                if ((hp && hp.hp <= 0) || (useSightMask && !vision.visible.has(pos.x, pos.y))) {
                    continue;
                }
                if (Game.ECS.getComponent(eid, 'campfire')) continue;
                const tip = Game.ECS.getComponent(eid, 'tipUp');
                if (tip) {
                    renderTipUp(tip, Math.round(pos.x * Game.config.TILE_SIZE + offset.x), Math.round(pos.y * Game.config.TILE_SIZE + offset.y));
                    continue;
                }

                this.renderEntity(eid, pos, desc, hp, offset);
            }
            
            // Reset text alignment
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        },
        
        renderEntity(eid, pos, desc, hp, offset = {x: 0, y: 0}) {
            // Someone with a walking sprite glides between tiles as they step (Game.Walk).
            const walk = desc.walkSprites ? Game.Walk.track(eid, pos.x, pos.y, Game.world.grid) : null;
            const at = walk || pos;
            const screenX = Math.round(at.x * Game.config.TILE_SIZE + offset.x);
            const screenY = Math.round(at.y * Game.config.TILE_SIZE + offset.y);
            const color = parseColor(Game.VisualEffects.Glow.color(Game.ECS.getComponent(eid, 'glow'), desc.color) || desc.color);
            const room = (eid === Game.world.playerEid || desc.sprite === 'mara') && cottageSurfaces.get(Game.world.grid);

            // A plate under anyone drawn as a glyph who has one (the hero and
            // Nils, until their sprites load), so they stand out from the ground.
            const plate = !entityImageReady(desc) && desc.plate;
            if (plate) {
                ctx.fillStyle = plate;
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            }

            const phase = walk && walk.walking ? 0 : eid;
            const drawn = room && room.art
                ? room.art.drawPlayer(ctx,at.x*32+16,at.y*32+28,offset,animationSeconds(),
                    target => renderEntityImage(desc,0,0,phase,walk,target))
                : renderEntityImage(desc,screenX,screenY,phase,walk);
            if (!drawn) {
                // Render entity glyph
                ctx.font = Game.font(Game.config.TILE_SIZE - 2);
                ctx.fillStyle = `rgb(${color.join(',')})`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(desc.glyph, screenX + Game.config.TILE_SIZE / 2, screenY + Game.config.TILE_SIZE / 2);
            }
            
            // Health bar for damaged non-player entities
            if (hp && hp.hp < hp.maxHp && eid !== Game.world.playerEid) {
                Game.VisualEffects.HealthBars.renderEntityHealthBar(ctx, screenX, screenY, hp, {
                    animated: true,
                    offsetY: -6
                });
            }
        },
        
        // Lighting system with improved LOS edge visibility
        renderLighting(playerEid) {
            if (Game.Areas.where() === 'cottage') return;
            if (Game.Areas.outdoors()) return;

            const pos = Game.ECS.getComponent(playerEid, 'position');
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!pos || !vision) return;
            
            // The darkness changes only with what the player sees (each sight
            // update) and how far: drawn afresh then, and copied as it is.
            const radius = Game.Effects.visionRadius(playerEid);
            const key = lightKey;
            if (key.sight !== Game.Vision.updates || key.visible !== vision.visible || key.seen !== vision.seen
                || key.x !== pos.x || key.y !== pos.y || key.radius !== radius || key.grid !== Game.world.grid) {
                Object.assign(key, {sight: Game.Vision.updates, visible: vision.visible, seen: vision.seen,
                    x: pos.x, y: pos.y, radius, grid: Game.world.grid});
                this.setupLightCanvas();
                this.renderMemoryLayer(vision);
                this.renderVisionGradient(pos, vision, radius);
            }
            
            // Apply lighting to main canvas
            ctx.drawImage(lightCanvas, 0, 0);
        },
        
        setupLightCanvas() {
            if (lightCanvas.width !== Game.config.SCREEN_PIXEL_WIDTH || 
                lightCanvas.height !== Game.config.SCREEN_PIXEL_HEIGHT) {
                lightCanvas.width = Game.config.SCREEN_PIXEL_WIDTH;
                lightCanvas.height = Game.config.SCREEN_PIXEL_HEIGHT;
            }
            
            lightCtx.clearRect(0, 0, lightCanvas.width, lightCanvas.height);
            lightCtx.globalCompositeOperation = 'source-over';
            lightCtx.fillStyle = 'rgba(0,0,0,1)';
            lightCtx.fillRect(0, 0, Game.config.SCREEN_PIXEL_WIDTH, Game.config.SCREEN_PIXEL_HEIGHT);
        },
        
        renderMemoryLayer(vision) {
            if (!vision.seen || vision.seen.size === 0) return;
            
            lightCtx.globalCompositeOperation = 'destination-out';
            lightCtx.beginPath();
            
            vision.seen.forEach((x, y) => {
                if (!vision.visible.has(x, y)) {
                    const tileX = x * Game.config.TILE_SIZE;
                    const tileY = y * Game.config.TILE_SIZE;
                    lightCtx.rect(tileX, tileY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
                }
            });
            
            lightCtx.fillStyle = `rgba(0,0,0,${Game.config.MEMORY_REVEAL})`;
            lightCtx.fill();
        },
        
        // IMPROVED: LOS edge visibility matches memory level
        renderVisionGradient(pos, vision, visionRadius) {
            const centerX = (pos.x + 0.5) * Game.config.TILE_SIZE;
            const centerY = (pos.y + 0.5) * Game.config.TILE_SIZE;
            // Extend radius to cover the corners of the farthest tiles
            const radius = (visionRadius + 0.7) * Game.config.TILE_SIZE;
            
            // Create the main gradient
            const gradient = lightCtx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
            const gamma = 2.2;
            const alphaFunction = t => 1 - Math.pow(t, gamma);
            
            // Memory reveal value (what non-LOS areas show)
            const memoryReveal = Game.config.MEMORY_REVEAL;
            
            gradient.addColorStop(0.00, `rgba(0,0,0,${alphaFunction(0.00)})`);
            gradient.addColorStop(0.50, `rgba(0,0,0,${alphaFunction(0.50)})`);
            gradient.addColorStop(0.75, `rgba(0,0,0,${alphaFunction(0.75)})`);
            gradient.addColorStop(0.90, `rgba(0,0,0,${alphaFunction(0.90)})`);
            // IMPROVED: Instead of going to 0, stop at memory reveal level
            gradient.addColorStop(1.00, `rgba(0,0,0,${memoryReveal})`);
            
            lightCtx.save();
            lightCtx.beginPath();
            
            // Create visibility mask
            vision.visible.forEach((x, y) => {
                const tileX = x * Game.config.TILE_SIZE;
                const tileY = y * Game.config.TILE_SIZE;
                lightCtx.rect(tileX, tileY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            });
            
            lightCtx.clip();
            lightCtx.globalCompositeOperation = 'destination-out';
            lightCtx.fillStyle = gradient;
            lightCtx.fillRect(0, 0, Game.config.SCREEN_PIXEL_WIDTH, Game.config.SCREEN_PIXEL_HEIGHT);
            lightCtx.restore();
            lightCtx.globalCompositeOperation = 'source-over';
        },
        
        // Getters for external access
        getCanvas() { return canvas; },
        getContext() { return ctx; }
    };
})();
