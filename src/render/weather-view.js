/** =========================
 *  Weather view: the sky drawn over the world outdoors (Game.Weather says
 *  what it's doing): cloud shadows drifting over the ground, fog, rain and
 *  snow, lightning, and the colour of the light at each time of day.
 *  ========================= */

Game.WeatherView = (function() {
    'use strict';
    const {animationSeconds, gridOrigin, clamp} = Game.Util;
    const {Tile} = Game;

    // Cloud shadows are computed on a coarse grid (one sample per CLOUD_CELL
    // pixels) and stretched over the play area with smoothing, which keeps
    // them soft and cheap. Multiply, so they only ever darken.
    const CLOUD_CELL = 10;
    const CLOUD_UPDATES_PER_SECOND = 15; // the field drifts slowly; no need to rebuild it every frame
    let cloudCanvas = null;      // multiply layer: how much light reaches the ground
    let cloudCtx = null;
    let cloudImage = null;
    let cloudMaskCanvas = null;  // white, alpha = cloud density: fades cast shadows
    let cloudMaskCtx = null;
    let cloudMaskImage = null;
    let cloudKey = null;
    let cloudSeconds = null;     // the CLOUD_UPDATES_PER_SECOND tick the field was last looked at
    let cloudVersion = 0;        // counts rebuilds: what the shadows' cloud mask was taken from
    let cloudVisible = false;
    // Rain cells: the thickest parts of the cloud, darker, where light rain
    // falls; the weather says how much of the sky they take up. One value
    // per cloud cell, for Game.Rain to aim at.
    let rainCells = null;
    let rainCellsOn = false;

    // The cloud map is one continuous field over the whole world, seen
    // through a camera (in tiles). Every screen slide moves the camera one
    // screen the same way the terrain moves, and during the slide the field is
    // sampled through the moving view, so clouds glide with the ground and
    // stay where they were when you slide back.
    let cloudCamera = null;
    let cloudCameraSeed = null;
    Game.Events.on('world.slid', e => {
        if (!cloudCamera) return;   // made from the screen the player is now on
        cloudCamera.x += e.direction.x * Game.config.SCREEN_WIDTH;
        cloudCamera.y += e.direction.y * Game.config.SCREEN_HEIGHT;
    });

    /** Top-left of the visible play area in world tiles, for the cloud map. */
    function cloudView() {
        const w = Game.config.SCREEN_WIDTH, h = Game.config.SCREEN_HEIGHT;
        if (!cloudCamera || cloudCameraSeed !== Game.world.overworldSeed) {
            const section = Game.world.overworldSection;
            cloudCamera = {x: section.x * w, y: section.y * h};
            cloudCameraSeed = Game.world.overworldSeed;
        }
        const transition = Game.Slide.current();
        if (!transition) return {x: cloudCamera.x, y: cloudCamera.y};
        // Mid-slide the new screen sits (1 - eased) of a screen away.
        const remaining = 1 - Game.Slide.progress();
        return {
            x: cloudCamera.x - transition.direction.x * remaining * w,
            y: cloudCamera.y - transition.direction.y * remaining * h
        };
    }

    // Sample the same drifting cloud and rain-cell field at an exterior doorway.
    function roofTransmission(tile, sky, light) {
        if (!sky.cover && !sky.rainCells) return 1;
        const view = cloudView();
        const n = Game.Clouds.field(view.x+tile.x+0.5-Game.Clouds.driftX,
            view.y+tile.y+0.5-Game.Clouds.driftY,0);
        const cloud = sky.cover ? Game.Clouds.shape(n,Game.Clouds.threshold(sky.cover)) : 0;
        const cell = sky.rainCells ? Game.Clouds.shape(n,Game.Clouds.threshold(sky.rainCells)) : 0;
        return cloudTransmission(cloud,cell,sky.shade*light.strength,sky.cellShade);
    }

    function cloudTransmission(cloud,cell,shade,cellShade) {
        return (1-shade*cloud)*(1-cellShade*cell);
    }

    // Sample noise on a fixed world grid, twice as dense as the mask. A camera
    // pan or wind shift only exposes strips along the edges of the previous grid.
    let fieldKey, fieldLeft, fieldTop, fieldValues, spareValues;
    function cloudFieldGrid(x, y, stride, width, height) {
        const clouds = Game.Clouds;
        const key = [Game.world.overworldSeed, width, height, stride, clouds.SCALE,
            clouds.STRETCH, clouds.WARP, clouds.OCTAVES].join('|');
        const left = Math.floor(x / stride), top = Math.floor(y / stride);
        const dx = left - fieldLeft, dy = top - fieldTop;
        function fill(x0, y0, x1, y1) {
            for (let row = y0; row < y1; row++) {
                for (let col = x0; col < x1; col++) {
                    fieldValues[row * width + col] = clouds.field((left + col) * stride, (top + row) * stride, 0);
                }
            }
        }
        if (key !== fieldKey || Math.abs(dx) >= width || Math.abs(dy) >= height) {
            if (fieldValues?.length !== width * height) {
                fieldValues = new Float64Array(width * height);
                spareValues = new Float64Array(width * height);
            }
            fill(0, 0, width, height);
        } else if (dx || dy) {
            const x0 = Math.max(0, -dx), x1 = Math.min(width, width - dx);
            const y0 = Math.max(0, -dy), y1 = Math.min(height, height - dy);
            [fieldValues, spareValues] = [spareValues, fieldValues];
            for (let row = y0; row < y1; row++) {
                const start = (row + dy) * width + x0 + dx;
                fieldValues.set(spareValues.subarray(start, start + x1 - x0), row * width + x0);
            }
            fill(0, 0, width, y0);
            fill(0, y1, width, height);
            fill(0, y0, x0, y1);
            fill(x1, y0, width, y1);
        }
        fieldKey = key;
        fieldLeft = left;
        fieldTop = top;
        const fx = x / stride - left, fy = y / stride - top;
        return (col, row) => {
            const i = 2 * (row * width + col);
            const upper = fieldValues[i] + fx * (fieldValues[i + 1] - fieldValues[i]);
            const lower = fieldValues[i + width] + fx * (fieldValues[i + width + 1] - fieldValues[i + width]);
            return upper + fy * (lower - upper);
        };
    }

    /** Rebuild the cloud layers if they are stale. Returns whether any cloud is on screen. */
    function updateCloudField(yardOffset) {
        // The weather decides the clouds. They only show when there's sun or
        // moonlight for them to block, or rain cells to darken the sky.
        const sky = Game.Weather.sky();
        const sun = Game.Clock.shadowLight(Game.Clock.minutes());
        const lit = sun.up && sun.strength > 0.01 && sky.cover > 0;
        rainCellsOn = sky.rainCells > 0;
        if (!lit && !rainCellsOn) return false;

        const T = Game.config.TILE_SIZE;
        const cols = Math.ceil(Game.config.SCREEN_PIXEL_WIDTH / CLOUD_CELL) + 1;
        const rows = Math.ceil(Game.config.SCREEN_PIXEL_HEIGHT / CLOUD_CELL) + 1;
        if (!cloudCanvas) {
            cloudCanvas = document.createElement('canvas');
            cloudCtx = cloudCanvas.getContext('2d');
            cloudMaskCanvas = document.createElement('canvas');
            cloudMaskCtx = cloudMaskCanvas.getContext('2d');
        }
        if (cloudCanvas.width !== cols || cloudCanvas.height !== rows || !cloudImage) {
            cloudCanvas.width = cloudMaskCanvas.width = cols;
            cloudCanvas.height = cloudMaskCanvas.height = rows;
            cloudImage = cloudCtx.createImageData(cols, rows);
            cloudMaskImage = cloudMaskCtx.createImageData(cols, rows);
            rainCells = new Float32Array(cols * rows);
            cloudKey = null;
        }

        const view = cloudView();
        const originX = view.x + (yardOffset?.x ?? 0);
        const originY = view.y + (yardOffset?.y ?? 0);
        // Rebuilt when what it shows has changed, at most CLOUD_UPDATES_PER_SECOND:
        // the drift is followed in whole pixels (it creeps between game
        // minutes), so still clouds (night, a held clock, no wind) cost nothing.
        const seconds = Math.floor(animationSeconds() * CLOUD_UPDATES_PER_SECOND);
        const driftX = Math.round(Game.Clouds.driftX * T) / T, driftY = Math.round(Game.Clouds.driftY * T) / T;
        const darken = lit ? sky.shade * sun.strength : 0;
        const cellDarken = sky.cellShade;
        const cellCover = Game.Clouds.threshold(sky.rainCells);
        const cover = Game.Clouds.threshold(sky.cover);
        const scene = originX.toFixed(3) + ',' + originY.toFixed(3) + '|' + darken.toFixed(3) + '|' +
            cellDarken.toFixed(3) + '|' + cover.toFixed(3) + '|' + Game.world.overworldSeed;
        const key = scene + '|' + driftX.toFixed(4) + ',' + driftY.toFixed(4);
        if (key === cloudKey) return cloudVisible;
        // (Only the drift waits for the next tick: a new view or sky shows at once.)
        if (seconds === cloudSeconds && cloudKey !== null && cloudKey.startsWith(scene + '|')) return cloudVisible;
        cloudSeconds = seconds;
        cloudVersion++;

        const sampleField = cloudFieldGrid(originX - driftX, originY - driftY, CLOUD_CELL / (2 * T), cols * 2, rows * 2);
        cloudKey = key;
        const data = cloudImage.data;
        const mask = cloudMaskImage.data;
        let any = false;
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const n = sampleField(x, y);
                const d = Game.Clouds.shape(n, cover);
                const cell = rainCellsOn ? Game.Clouds.shape(n, cellCover) : 0;
                rainCells[y * cols + x] = cell;
                if ((d > 0 && darken > 0) || cell > 0) any = true;
                const v = Math.round(255 * cloudTransmission(d,cell,darken,cellDarken));
                const i = (y * cols + x) * 4;
                data[i] = v;
                data[i + 1] = v;
                data[i + 2] = Math.min(255, v + Math.round(6 * d * sun.strength)); // a hint of sky blue
                data[i + 3] = 255;
                mask[i] = mask[i + 1] = mask[i + 2] = 255;
                mask[i + 3] = Math.round(255 * d);
            }
        }
        cloudVisible = any;
        if (any) {
            cloudCtx.putImageData(cloudImage, 0, 0);
            cloudMaskCtx.putImageData(cloudMaskImage, 0, 0);
        }
        return cloudVisible;
    }

    function renderClouds(ctx, yardOffset) {
        if (!Game.Perf.skip.clouds && updateCloudField(yardOffset)) {
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(cloudCanvas, 0, 0, cloudCanvas.width * CLOUD_CELL, cloudCanvas.height * CLOUD_CELL);
            ctx.restore();
        }
        // Under an overcast the colour drains out of the day.
        const grey = Game.Weather.grey();
        if (grey > 0.01 && !Game.Perf.skip.grey) {
            ctx.save();
            ctx.globalCompositeOperation = 'saturation';
            ctx.globalAlpha = grey;
            ctx.fillStyle = 'rgb(128,128,128)';
            ctx.fillRect(0, 0, Game.config.SCREEN_PIXEL_WIDTH, Game.config.SCREEN_PIXEL_HEIGHT);
            ctx.restore();
        }
    }

    // Fog: a pale veil over everything, lit (and darkened at night) by the
    // light that follows; it thickens in slow drifting banks.
    function renderFog(ctx) {
        const fog = Game.Weather.sky().fog;
        if (fog <= 0.01) return;
        const W = Game.config.SCREEN_PIXEL_WIDTH, H = Game.config.SCREEN_PIXEL_HEIGHT;
        const t = animationSeconds();
        ctx.save();
        ctx.fillStyle = `rgba(214, 218, 222, ${0.55 * fog})`;
        ctx.fillRect(0, 0, W, H);
        // A few soft banks drifting with the wind.
        for (let i = 0; i < 4; i++) {
            const x = ((i * 0.31 + t * 0.006 * (1 + i * 0.3)) % 1.4 - 0.2) * W;
            const y = (0.15 + 0.23 * i) * H;
            const r = (0.35 + 0.1 * i) * W;
            const g = ctx.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, `rgba(224, 228, 232, ${0.25 * fog})`);
            g.addColorStop(1, 'rgba(224, 228, 232, 0)');
            ctx.fillStyle = g;
            ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
        }
        ctx.restore();
    }

    /** How thick the rain cloud is over a play-area pixel (0-1). */
    function rainCellAt(px, py) {
        if (!rainCellsOn || !rainCells || !cloudCanvas) return 0;
        const cols = cloudCanvas.width;
        const x = clamp(Math.floor(px / CLOUD_CELL), 0, cols - 1);
        const y = clamp(Math.floor(py / CLOUD_CELL), 0, cloudCanvas.height - 1);
        return rainCells[y * cols + x];
    }

    // Lightning: the sky flashes (screen blend, so it lifts even the night),
    // and a close strike draws its bolt with a glow, down to the square it
    // landed on. The strikes themselves come from Game.Thunderbolts (they
    // can hit the player), not from here.
    let shookFor = null;   // the strike the screen last shook for
    function renderLightning(ctx, seconds) {
        const W = Game.config.SCREEN_PIXEL_WIDTH, H = Game.config.SCREEN_PIXEL_HEIGHT;
        const strike = Game.Areas.outdoors() ? Game.Lightning.strike : null;
        if (strike && strike.close && strike.tile && !strike.bolt) {
            const T = Game.config.TILE_SIZE, origin = Game.Draw.gridOrigin(Game.world.grid);
            strike.bolt = Game.Lightning.makeBolt(origin.x + (strike.tile.x + 0.5) * T, origin.y + (strike.tile.y + 0.5) * T);
        }
        if (strike && strike.close && shookFor !== strike) {
            shookFor = strike;
            Game.VisualEffects.DungeonShake.apply(3, 300);
        }
        const flash = Game.Lightning.flash(seconds);
        if (flash <= 0.01) return;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.fillStyle = `rgba(205, 215, 255, ${0.8 * flash})`;
        ctx.fillRect(0, 0, W, H);
        const bolt = strike?.bolt;
        const b = Game.Lightning.boltBrightness(seconds);
        if (bolt && b > 0.02) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineJoin = 'round';
            const path = () => {
                ctx.beginPath();
                for (const line of [bolt.main].concat(bolt.branches)) {
                    ctx.moveTo(line[0].x, line[0].y);
                    for (let i = 1; i < line.length; i++) ctx.lineTo(line[i].x, line[i].y);
                }
            };
            for (const [width, color] of [[9, `rgba(120, 140, 255, ${0.18 * b})`], [4, `rgba(170, 190, 255, ${0.45 * b})`], [1.6, `rgba(255, 255, 255, ${b})`]]) {
                path();
                ctx.lineWidth = width;
                ctx.strokeStyle = color;
                ctx.stroke();
            }
            // Where it hits: a burst of light on the ground.
            const glow = ctx.createRadialGradient(bolt.x, bolt.y, 0, bolt.x, bolt.y, 40);
            glow.addColorStop(0, `rgba(230, 235, 255, ${0.7 * b})`);
            glow.addColorStop(1, 'rgba(230, 235, 255, 0)');
            ctx.fillStyle = glow;
            ctx.fillRect(bolt.x - 40, bolt.y - 40, 80, 80);
        }
        ctx.restore();
    }

    // Campfires light up the dark around them: warm light added to the
    // tint before it falls on the scene, so the ground by a fire keeps its
    // colours (warmed) while the rest of the night stays dark.
    let tintCanvas = null;
    let tintCtx = null;
    let tintFor = '';       // the light the tint was drawn in (its lights flicker on the scenery clock)

    function campfireLights() {
        const fires = Game.Slide.active() ? [] : Game.Campfire.fires();
        if (!fires.length) return [];
        const T = Game.config.TILE_SIZE;
        const origin = gridOrigin(Game.world.grid);
        const seconds = animationSeconds();
        return fires.map(f => {
            // A slow pulse, and a smaller pool once it burns low.
            const pulse = Game.Campfire.glowPulse(f, seconds);
            const radius = Game.Campfire.LIGHT_RADIUS * T * (Game.Campfire.burningLow(f) ? 0.6 : 1) * (0.96 + 0.04 * pulse);
            return {x: origin.x + (f.x + 0.5) * T, y: origin.y + (f.y + 0.6) * T, radius, strength: pulse};
        });
    }

    function renderTint(ctx, caveTorches = []) {
        const light = Game.Weather.ambient(Game.Clock.minutes());
        if (light[0] >= 255 && light[1] >= 255 && light[2] >= 255) return;
        const W = Game.config.SCREEN_PIXEL_WIDTH, H = Game.config.SCREEN_PIXEL_HEIGHT;
        const lights = Game.Areas.outdoors() ? campfireLights() : [];
        lights.push(...caveTorches);
        // Multiply = coloured light falling on the scene; it can only darken.
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        if (!lights.length) {
            ctx.fillStyle = `rgb(${light.join(',')})`;
            ctx.fillRect(0, 0, W, H);
            ctx.restore();
            return;
        }
        if (!tintCanvas) {
            tintCanvas = document.createElement('canvas');
            tintCtx = tintCanvas.getContext('2d');
        }
        const key = light.join(',') + '|' + lights.length;
        if (tintCanvas.width !== W || tintCanvas.height !== H) { tintCanvas.width = W; tintCanvas.height = H; tintFor = ''; }
        // Between scenery ticks (only someone moved) the fires burn as they did.
        if (key === tintFor && Game.Frame && !Game.Frame.scenery()) {
            ctx.drawImage(tintCanvas, 0, 0);
            ctx.restore();
            return;
        }
        tintFor = key;
        tintCtx.globalCompositeOperation = 'source-over';
        tintCtx.fillStyle = `rgb(${light.join(',')})`;
        tintCtx.fillRect(0, 0, W, H);
        // The darker it is, the more the fire stands out.
        const dark = 1 - (light[0] + light[1] + light[2]) / (3 * 255);
        tintCtx.globalCompositeOperation = 'lighter';
        for (const l of lights) {
            const a = Math.min(1, dark * 1.8) * l.strength;
            Game.Draw.softGlow(tintCtx, l.x, l.y, l.radius, a, [255, 145, 70], [215, 90, 30]);
        }
        ctx.drawImage(tintCanvas, 0, 0);
        ctx.restore();
    }

    // Rain and snow: streaks, flakes and their landings (Game.Rain), aimed
    // at the rain cells, rippling on water. Every frame of rain or snow:
    // what it needs is kept from frame to frame (the band lists, the one
    // position object, the two lookups below and what they read), so
    // drawing it makes no new objects.
    const rainFrame = {seconds: 0, grid: null, origin: null, sliding: false};
    const rainOptions = {snow: 0, windX: 1};
    const rainBands = [[], [], []];
    const rainFlakes = [];
    const rainAt = {x: 0, y: 0, tailX: 0, tailY: 0};
    const STREAK_STYLES = [0, 1, 2].map(b => `rgba(196, 214, 236, ${0.22 + 0.16 * b})`);
    function rainGustAt(px, py) {
        const T = Game.config.TILE_SIZE;
        return Game.Wind.gust(px / T, py / T, rainFrame.seconds);
    }
    function rainOnWater(px, py) {
        const {grid, origin, sliding} = rainFrame;
        if (!grid || sliding) return false;
        const T = Game.config.TILE_SIZE;
        const row = grid[Math.floor((py - origin.y) / T)];
        const tile = row && row[Math.floor((px - origin.x) / T)];
        return Tile.isWater(tile);
    }

    // Specks and rings at many opacities, gathered by opacity (in steps of
    // 1/FADE_STEPS) and drawn one path per step: a few dozen canvas calls
    // for any amount of rain or snow, instead of one or more per speck. The
    // GPU replays every call, and that replay is what heats a phone.
    const FADE_STEPS = 20;
    const speckSteps = Array.from({length: FADE_STEPS + 1}, () => []);   // x, y, w, h per speck
    const ringSteps = Array.from({length: FADE_STEPS + 1}, () => []);    // x, y, r per ring
    function fadeStep(alpha) {
        return Math.min(FADE_STEPS, Math.round(alpha * FADE_STEPS));
    }
    function addSpeck(alpha, x, y, w, h) {
        const step = fadeStep(alpha);
        if (step > 0) speckSteps[step].push(x, y, w, h);
    }
    function addRing(alpha, x, y, r) {
        const step = fadeStep(alpha);
        if (step > 0) ringSteps[step].push(x, y, r);
    }
    function fillSpecks(ctx) {
        for (let step = 1; step <= FADE_STEPS; step++) {
            const list = speckSteps[step];
            if (!list.length) continue;
            ctx.globalAlpha = step / FADE_STEPS;
            ctx.beginPath();
            for (let i = 0; i < list.length; i += 4) ctx.rect(list[i], list[i + 1], list[i + 2], list[i + 3]);
            ctx.fill();
            list.length = 0;
        }
    }
    function strokeRings(ctx) {
        for (let step = 1; step <= FADE_STEPS; step++) {
            const list = ringSteps[step];
            if (!list.length) continue;
            ctx.globalAlpha = step / FADE_STEPS;
            ctx.beginPath();
            for (let i = 0; i < list.length; i += 3) {
                const x = list[i], y = list[i + 1], r = list[i + 2];
                ctx.moveTo(x + r, y);       // a ring of its own, not joined to the last
                ctx.ellipse(x, y, r, r * 0.55, 0, 0, Math.PI * 2);
            }
            ctx.stroke();
            list.length = 0;
        }
    }

    function renderRain(ctx, world) {
        const seconds = animationSeconds();
        const W = Game.config.SCREEN_PIXEL_WIDTH;
        const H = Game.config.SCREEN_PIXEL_HEIGHT;
        const grid = world?.grid;
        rainFrame.seconds = seconds;
        rainFrame.grid = grid;
        rainFrame.origin = grid && gridOrigin(grid);
        rainFrame.sliding = Game.Slide.active();
        const sky = Game.Weather.sky();
        rainOptions.snow = sky.snow;
        rainOptions.windX = sky.windX;
        Game.Rain.update(seconds, sky.rain, W, H, rainGustAt, rainOnWater, rainCellAt, rainOptions);
        if (!Game.Rain.drops.length && !Game.Rain.splashes.length) return;

        ctx.save();
        ctx.lineCap = 'butt';
        // Streaks, batched into three depth bands (far drops are fainter).
        const bands = rainBands, flakes = rainFlakes, p = rainAt;
        bands[0].length = bands[1].length = bands[2].length = flakes.length = 0;
        for (const d of Game.Rain.drops) {
            if (d.age < 0) continue;
            if (d.flake) { flakes.push(d); continue; }
            bands[Math.min(2, Math.floor((d.depth - 0.4) / 0.2))].push(d);
        }
        for (let b = 0; b < 3; b++) {
            if (!bands[b].length) continue;
            ctx.strokeStyle = STREAK_STYLES[b];
            ctx.lineWidth = b === 2 ? 1.4 : 1;
            ctx.beginPath();
            for (const d of bands[b]) {
                Game.Rain.positionInto(d, p);
                ctx.moveTo(p.x + p.tailX, p.y + p.tailY);
                ctx.lineTo(p.x, p.y);
            }
            ctx.stroke();
        }
        // Snowflakes: soft white specks, brighter and bigger up close.
        for (const d of flakes) {
            Game.Rain.positionInto(d, p);
            addSpeck((0.45 + 0.5 * d.depth) * Game.Rain.flakeAlpha(d), Math.round(p.x), Math.round(p.y), d.size, d.size);
        }
        ctx.fillStyle = 'rgb(245, 248, 255)';
        fillSpecks(ctx);
        // Landings: ripple rings on water, a tiny crown of spray on land.
        for (const s of Game.Rain.splashes) {
            const t = s.age / s.life;
            const fade = 1 - t;
            if (s.water) {
                addRing(0.5 * fade, s.x, s.y, 1 + 5 * t * (0.6 + 0.4 * s.depth));
            } else {
                const spread = 1 + 3 * t;
                const lift = Math.sin(Math.PI * t) * 2.5 * s.depth;
                const alpha = 0.55 * fade * s.depth;
                addSpeck(alpha, Math.round(s.x - spread), Math.round(s.y - lift), 1, 1);
                addSpeck(alpha, Math.round(s.x + spread), Math.round(s.y - lift), 1, 1);
                if (t < 0.35) addSpeck(alpha, Math.round(s.x) - 1, Math.round(s.y), 2, 1);
            }
        }
        ctx.strokeStyle = 'rgb(210, 228, 248)';
        ctx.lineWidth = 1;
        strokeRings(ctx);
        ctx.fillStyle = 'rgb(214, 228, 244)';
        fillSpecks(ctx);
        ctx.restore();
    }

    return {
        renderClouds, roofTransmission,
        renderFog,
        renderRain,
        renderLightning,
        renderTint,
        /** The cloud mask (white, alpha = cloud density) with its cell size, or null with no clouds on screen. */
        cloudMask(yardOffset) {
            return (yardOffset || Game.Areas.outdoors()) && !Game.Perf.skip.clouds && updateCloudField(yardOffset)
                ? {canvas: cloudMaskCanvas, cell: CLOUD_CELL, version: cloudVersion} : null;
        }
    };
})();
