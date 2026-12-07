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
    
    // Private rendering state
    let canvas = null;
    let ctx = null;
    let lightCanvas = null;
    let lightCtx = null;
    const tileImages = {};
    
    // Private helper functions
    function renderGlyph(glyph, x, y, color) {
        ctx.font = `${Game.config.TILE_SIZE - 4}px monospace`;
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glyph, x + Game.config.TILE_SIZE / 2, y + Game.config.TILE_SIZE / 2);
    }
    
    function getTileGlyphColor(tile) {
        if (tile.special === 'downStairs' || tile.special === 'dungeonExit') return 'gold';
        if (tile.special === 'tree') return 'rgb(0, 45, 20)';
        if (tile.special === 'rock') return 'rgb(125, 80, 45)';
        if (tile.special === 'bridge') return 'rgb(82, 48, 24)';
        return 'white';
    }

    function loadTileImage(name, src) {
        const image = new Image();
        image.src = src;
        tileImages[name] = image;
    }

    function renderTileImage(tile, x, y) {
        const image = tileImages[tile.special];
        if (!image || !image.complete || image.naturalWidth === 0) return false;

        ctx.drawImage(image, x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        return true;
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

    function renderSwayingImage(image, x, y, lean) {
        const T = Game.config.TILE_SIZE;
        const shift = lean * Game.Wind.MAX_SHIFT;
        if (Math.round(shift) === 0 || Game.Perf.skip.sway) {
            ctx.drawImage(image, x, y, T, T);
            return;
        }
        const srcW = image.naturalWidth || image.width;
        const srcH = image.naturalHeight || image.height;
        for (let i = 0; i < SWAY_SLICES.length - 1; i++) {
            const top = Math.round(srcH * SWAY_SLICES[i] / 32);
            const rows = Math.round(srcH * SWAY_SLICES[i + 1] / 32) - top;
            if (rows <= 0) continue;
            const offset = Math.round(shift * swayBend((top + rows / 2) / srcH));
            const destTop = Math.round(T * top / srcH);
            const destBottom = Math.round(T * (top + rows) / srcH);
            ctx.drawImage(image, 0, top, srcW, rows, x + offset, y + destTop, T, destBottom - destTop);
        }
    }


    // Grass and water colours follow the season (dormant grass, colder water).
    const seasonTint = {fade: 0, colors: new Map()};
    function updateSeasonTint(day) {
        const fade = day === null ? 0 : Game.Foliage.grassFade(day);
        if (Math.abs(fade - seasonTint.fade) > 0.002) {
            seasonTint.fade = fade;
            seasonTint.colors.clear();
        }
    }
    function tintedFill(tile) {
        const fade = seasonTint.fade;
        const water = tile.special === 'water' || tile.special === 'ocean';
        // Grass, and the ground under trees (a tree tile's own colour is dark grass).
        const grass = (tile.walkable && (!tile.special || tile.special === 'grass')) || tile.special === 'tree';
        if (fade <= 0 || !(water || grass) || Game.state.area !== 'overworld') return `rgb(${tile.color.join(',')})`;
        const key = (water ? 'w' : 'g') + tile.color.join(',');
        let fill = seasonTint.colors.get(key);
        if (!fill) {
            const c = water ? Game.Foliage.waterColor(tile.color, fade) : Game.Foliage.grassColor(tile.color, fade);
            fill = `rgb(${c.join(',')})`;
            seasonTint.colors.set(key, fill);
        }
        return fill;
    }

    function renderCaster(tile, x, y, screenX, screenY, seconds, grid = null, day = null) {
        let image = tileImages[tile.special];
        if (tile.special === 'tree' && Game.TreeArt.isReady()) {
            const look = Game.TreeArt.look(grid, x, y, day);
            if (look && !look.state.summer) image = Game.TreeArt.sprite(look.state, look.genes);
        }
        const loaded = image && image.complete !== false && (image.naturalWidth || image.width) > 0;
        if (tile.special === 'tree' && Game.Wind) {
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

    function renderEntityImage(desc, x, y) {
        const image = desc.sprite ? tileImages[desc.sprite] : null;
        if (!image || !image.complete || image.naturalWidth === 0) return false;

        ctx.drawImage(image, x, y, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
        return true;
    }

    function getMapTileColor(tile) {
        if (!tile) return '#050608';

        switch (tile.special) {
            case 'dungeonEntrance': return '#f6d365';
            case 'tree': return '#0f4f26';
            case 'rock': return '#77736b';
            case 'bridge': return '#9a632f';
            case 'sand': return '#c2aa65';
            case 'water': return tile.walkable ? '#48a7d8' : '#135ea8';
            case 'ocean': return tile.walkable ? '#45a4c8' : '#082f70';
            default: break;
        }

        if (tile.special === 'downStairs' || tile.special === 'dungeonExit') return '#f6d365';
        if (!tile.walkable) return '#33343a';
        return tintedFill(tile);
    }


    // Public API
    return {
        // Initialization
        init(canvasId) {
            canvas = document.getElementById(canvasId);
            ctx = canvas.getContext('2d');
            
            if (!canvas || !ctx) {
                throw new Error('Canvas not supported or not found');
            }
            
            // Create offscreen lighting canvas
            lightCanvas = document.createElement('canvas');
            lightCanvas.width = Game.config.DUNGEON_PIXEL_WIDTH;
            lightCanvas.height = Game.config.DUNGEON_PIXEL_HEIGHT;
            lightCtx = lightCanvas.getContext('2d');

            loadTileImage('tree', 'assets/sprites/terrain/tree.png');
            Game.TreeArt.prepare();
            loadTileImage('rock', 'assets/sprites/terrain/rock.png');
            loadTileImage('sand', 'assets/sprites/terrain/sand.png');
            loadTileImage('dungeonEntrance', 'assets/sprites/terrain/dungeonEntrance.png');
            loadTileImage('downStairs', 'assets/sprites/terrain/dungeonEntrance.png');
            loadTileImage('dungeonExit', 'assets/sprites/terrain/dungeonExit.png');
            loadTileImage('slime', 'assets/sprites/monsters/slime.png');
            loadTileImage('orcWarrior', 'assets/sprites/monsters/orcWarrior.png');
            loadTileImage('goblin', 'assets/sprites/monsters/goblin.png');
            loadTileImage('giantRat', 'assets/sprites/monsters/giantRat.png');
            loadTileImage('berserker', 'assets/sprites/monsters/berserker.png');
            loadTileImage('skeletonWarrior', 'assets/sprites/monsters/skeletonWarrior.png');
            loadTileImage('giantSpider', 'assets/sprites/monsters/giantSpider.png');
            loadTileImage('caveTroll', 'assets/sprites/monsters/caveTroll.png');
            loadTileImage('bedroll', 'assets/sprites/items/bedroll.png');
            loadTileImage('fishing_pole', 'assets/sprites/items/fishing_pole.png');
            
            return true;
        },
        
        // Main render function: whatever screens are open (see Game.Screens).
        render() {
            ctx.fillStyle = 'black';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            Game.Screens.render(ctx);
        },

        // The world: terrain, entities, light, weather and sky (the 'game'
        // screen draws the HUD over it).
        renderWorld(world, playerEid) {
            const shakeOffset = Game.VisualEffects ? Game.VisualEffects.DungeonShake.getOffset() : {x: 0, y: 0};

            const P = Game.Perf;
            const off = P.skip;
            let t = P.begin();
            ctx.save();
            ctx.translate(shakeOffset.x, shakeOffset.y);
            if (world.overworldTransition) {
                this.renderOverworldTransition(world, playerEid);
                t = P.lap('render.slide', t);
            } else {
                this.renderDungeon(world, playerEid);   // times its own parts
                t = P.begin();
                this.renderEntities(playerEid, gridOrigin(world.grid));
                if (Game.VisualEffects) Game.VisualEffects.Explosions.render(ctx, gridOrigin(world.grid));
                t = P.lap('render.entities', t);
                if (!off.lighting) this.renderLighting(playerEid);
                t = P.lap('render.lighting', t);
            }
            Game.WeatherView.renderClouds(ctx);
            t = P.lap('render.clouds', t);
            if (!off.fog) Game.WeatherView.renderFog(ctx);
            t = P.lap('render.fog', t);
            // Rain falls through the light, so night and overcast dim it too.
            if (!off.rain) Game.WeatherView.renderRain(ctx, world);
            t = P.lap('render.rain', t);
            if (!off.tint) Game.WeatherView.renderTint(ctx);
            if (Game.Weather) Game.WeatherView.renderLightning(ctx, animationSeconds());
            t = P.lap('render.tint', t);
            // Fireflies glow, so they go on top of the night lighting.
            if (!world.overworldTransition && !off.fireflies) this.renderFireflies(world);
            t = P.lap('render.fireflies', t);
            ctx.restore();
        },

        // For the screens (see Game.Draw).
        sprite(name) {
            return tileImages[name] || null;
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

        renderGrid(grid, vision, offsetX, offsetY) {
            const origin = gridOrigin(grid);
            const rows = gridHeight(grid);
            const cols = gridWidth(grid);
            if (origin.x > 0 || origin.y > 0) {
                ctx.fillStyle = 'rgb(12,12,18)';
                ctx.fillRect(offsetX, offsetY, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
            }
            const left = offsetX + origin.x;
            const top = offsetY + origin.y;
            const outdoors = Game.state.area === 'overworld';
            const day = Game.TreeArt.today();
            updateSeasonTint(day);
            const P = Game.Perf;
            const timed = grid === Game.world.grid && !Game.world.overworldTransition;
            let t = P.begin();

            // Outdoors: ground first, then shadows, then trees/rocks on top
            // (trees swaying in the wind). Indoors tiles draw in one pass.
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    this.renderTile(grid[y][x], x, y, vision, left, top, outdoors);
                }
            }

            if (!outdoors) {
                if (timed) P.lap('render.ground', t);
                return;
            }
            // Reeds, lily pads, weeds and rocks in the water (shore chunks).
            if (Game.WaterFeatures) {
                const featureSeconds = animationSeconds();
                for (let y = 0; y < rows; y++) {
                    for (let x = 0; x < cols; x++) {
                        const tile = grid[y][x];
                        if (!tile.features) continue;
                        Game.WaterFeatures.draw(ctx, tile, x, y,
                            left + x * Game.config.TILE_SIZE, top + y * Game.config.TILE_SIZE, featureSeconds);
                    }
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
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    const tile = grid[y][x];
                    if (!Game.Shadows.isCaster(tile.special)) continue;
                    renderCaster(tile, x, y,
                        left + x * Game.config.TILE_SIZE,
                        top + y * Game.config.TILE_SIZE,
                        seconds, grid, day);
                }
            }
            if (timed) P.end('render.trees', t);
        },

        renderLeaves(world) {
            if (!Game.Leaves) return;
            if (Game.state.area !== 'overworld') {
                if (Game.Leaves.list.length) Game.Leaves.reset();
                return;
            }
            const seconds = animationSeconds();
            const sky = Game.Weather ? Game.Weather.sky() : {rain: 0, snow: 0};
            Game.Leaves.source = Game.TreeArt.leafSource(Game.TreeArt.today());
            Game.Leaves.update(world.grid, seconds, sky.rain * (1 - sky.snow));
            const origin = gridOrigin(world.grid);

            ctx.save();
            for (const leaf of Game.Leaves.list) {
                const alpha = Game.Leaves.opacity(leaf);
                if (alpha <= 0) continue;
                // Tumbling: the leaf flips between edge-on and face-on.
                const tumble = Math.abs(Math.sin(seconds * 7 + leaf.phase));
                const w = tumble > 0.66 ? 5 : tumble > 0.33 ? 4 : 2;
                const h = 4;
                const px = Math.round(origin.x + leaf.x);
                const py = Math.round(origin.y + leaf.y);
                // Shadow on the ground below the leaf: separates it from the
                // grass and makes it read as airborne.
                ctx.globalAlpha = alpha * 0.45;
                ctx.fillStyle = 'rgb(0, 24, 8)';
                ctx.fillRect(px + 3, py + 6, w, 2);
                ctx.globalAlpha = alpha;
                ctx.fillStyle = `rgb(${leaf.color.join(',')})`;
                ctx.fillRect(px, py, w, h);
                // Highlight and darker edge give the fleck some shape.
                ctx.fillStyle = `rgb(${leaf.color.map(c => Math.min(255, Math.floor(c * 1.15 + 20))).join(',')})`;
                ctx.fillRect(px, py, Math.max(1, w - 2), 1);
                ctx.fillStyle = `rgb(${leaf.color.map(c => Math.floor(c * 0.6)).join(',')})`;
                ctx.fillRect(px + w - 1, py + h - 1, 1, 1);
            }
            ctx.restore();
        },


        renderFireflies(world) {
            if (!Game.Fireflies || Game.state.area !== 'overworld') return;
            const seconds = animationSeconds();
            const shelter = Game.Weather ? Game.Fireflies.shelter(Game.Weather.sky().rain, Game.Weather.conditions().temp) : 0;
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
                ctx.fillStyle = `rgba(170, 240, 80, ${0.35 * glow})`;
                ctx.fillRect(cx - 1, cy - 2, 3, 5);
                ctx.fillRect(cx - 2, cy - 1, 5, 3);
                // ...around a tiny bright core.
                ctx.fillStyle = `rgba(250, 255, 190, ${glow})`;
                ctx.fillRect(cx, cy, glow > 0.6 ? 2 : 1, glow > 0.6 ? 2 : 1);
            }
            ctx.restore();
        },

        renderOverworldTransition(world, playerEid) {
            const transition = world.overworldTransition;
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!transition || !vision) return;

            const progress = Math.min(1, (Date.now() - transition.startTime) / transition.duration);
            const eased = slideEase(transition);
            const width = Game.config.DUNGEON_PIXEL_WIDTH;
            const height = Game.config.DUNGEON_PIXEL_HEIGHT;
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

            if (progress >= 1) {
                world.overworldTransition = null;
            }
        },
        
        renderTile(tile, x, y, vision, offsetX = 0, offsetY = 0, deferCasterImage = false) {
            const screenX = x * Game.config.TILE_SIZE + offsetX;
            const screenY = y * Game.config.TILE_SIZE + offsetY;
            const isOverworld = Game.state.area === 'overworld';
            const isVisible = isOverworld || vision.visible.has(`${x},${y}`);
            const isSeen = isOverworld || vision.seen.has(`${x},${y}`);

            if (isVisible) {
                // Fully visible
                ctx.fillStyle = tintedFill(tile);
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);

                if (deferCasterImage && Game.Shadows.isCaster(tile.special)) {
                    return;
                }

                if (renderTileImage(tile, screenX, screenY)) {
                    return;
                }

                // Water features (Game.WaterFeatures) draw over the plain tile instead of its wave mark.
                if (tile.glyph && tile.glyph !== '.' && !tile.features) {
                    renderGlyph(tile.glyph, screenX, screenY, getTileGlyphColor(tile));
                }
            } else if (isSeen) {
                // Memory (dimmed)
                const dimColor = tile.color.map(c => Math.floor(c / 4));
                ctx.fillStyle = `rgb(${dimColor.join(',')})`;
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            } else {
                // Unseen
                ctx.fillStyle = 'rgb(20,20,30)';
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            }
        },
        
        // Entity rendering
        renderEntities(playerEid, offset = {x: 0, y: 0}) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return;
            
            const entities = Game.ECS.getEntitiesWith(['position', 'descriptor']);
            
            for (const eid of entities) {
                const pos = Game.ECS.getComponent(eid, 'position');
                const desc = Game.ECS.getComponent(eid, 'descriptor');
                const hp = Game.ECS.getComponent(eid, 'health');
                const isOverworld = Game.state.area === 'overworld';
                
                // Skip dead entities or invisible ones
                if ((hp && hp.hp <= 0) || (!isOverworld && !vision.visible.has(`${pos.x},${pos.y}`))) {
                    continue;
                }
                
                this.renderEntity(eid, pos, desc, hp, offset);
            }
            
            // Reset text alignment
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
        },
        
        renderEntity(eid, pos, desc, hp, offset = {x: 0, y: 0}) {
            const screenX = pos.x * Game.config.TILE_SIZE + offset.x;
            const screenY = pos.y * Game.config.TILE_SIZE + offset.y;
            const pulsedColor = desc.glyph === '@'
                ? desc.color
                : (Game.VisualEffects?.ColorPulse?.getColor(eid, desc.color) || desc.color);
            const color = parseColor(pulsedColor);

            if (desc.glyph === '@') {
                ctx.fillStyle = 'rgb(0, 70, 32)';
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            }
            
            if (!renderEntityImage(desc, screenX, screenY)) {
                // Render entity glyph
                ctx.font = `${Game.config.TILE_SIZE - 2}px monospace`;
                ctx.fillStyle = `rgb(${color.join(',')})`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(desc.glyph, screenX + Game.config.TILE_SIZE / 2, screenY + Game.config.TILE_SIZE / 2);
            }
            
            // Health bar for damaged non-player entities
            if (hp && hp.hp < hp.maxHp && desc.glyph !== '@') {
                if (Game.VisualEffects?.HealthBars?.renderEntityHealthBar) {
                    Game.VisualEffects.HealthBars.renderEntityHealthBar(ctx, screenX, screenY, hp, {
                        animated: true,
                        offsetY: -6
                    });
                } else {
                    this.renderEntityHealthBar(screenX, screenY, hp);
                }
            }
        },
        
        renderEntityHealthBar(x, y, hp) {
            const barWidth = Game.config.TILE_SIZE - 4;
            const barHeight = 4;
            const barX = x + 2;
            const barY = y - 2;
            
            // Background
            ctx.fillStyle = 'rgba(100,0,0,0.8)';
            ctx.fillRect(barX, barY, barWidth, barHeight);
            
            // Fill
            const fillPercent = hp.hp / hp.maxHp;
            const fillWidth = barWidth * fillPercent;
            
            if (fillPercent > 0.6) {
                ctx.fillStyle = 'rgba(0,255,0,0.8)';
            } else if (fillPercent > 0.3) {
                ctx.fillStyle = 'rgba(255,255,0,0.8)';
            } else {
                ctx.fillStyle = 'rgba(255,0,0,0.8)';
            }
            
            ctx.fillRect(barX, barY, fillWidth, barHeight);
        },
        
        // Lighting system with improved LOS edge visibility
        renderLighting(playerEid) {
            if (Game.state.area === 'overworld') return;

            const pos = Game.ECS.getComponent(playerEid, 'position');
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!pos || !vision) return;
            
            this.setupLightCanvas();
            this.renderMemoryLayer(vision);
            this.renderVisionGradient(pos, vision);
            
            // Apply lighting to main canvas
            ctx.drawImage(lightCanvas, 0, 0);
        },
        
        setupLightCanvas() {
            if (lightCanvas.width !== Game.config.DUNGEON_PIXEL_WIDTH || 
                lightCanvas.height !== Game.config.DUNGEON_PIXEL_HEIGHT) {
                lightCanvas.width = Game.config.DUNGEON_PIXEL_WIDTH;
                lightCanvas.height = Game.config.DUNGEON_PIXEL_HEIGHT;
            }
            
            lightCtx.clearRect(0, 0, lightCanvas.width, lightCanvas.height);
            lightCtx.globalCompositeOperation = 'source-over';
            lightCtx.fillStyle = 'rgba(0,0,0,1)';
            lightCtx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
        },
        
        renderMemoryLayer(vision) {
            if (!vision.seen || vision.seen.size === 0) return;
            
            lightCtx.globalCompositeOperation = 'destination-out';
            lightCtx.beginPath();
            
            vision.seen.forEach(key => {
                if (!vision.visible.has(key)) {
                    const [x, y] = key.split(',').map(Number);
                    const tileX = x * Game.config.TILE_SIZE;
                    const tileY = y * Game.config.TILE_SIZE;
                    lightCtx.rect(tileX, tileY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
                }
            });
            
            lightCtx.fillStyle = `rgba(0,0,0,${Game.config.MEMORY_REVEAL})`;
            lightCtx.fill();
        },
        
        // IMPROVED: LOS edge visibility matches memory level
        renderVisionGradient(pos, vision) {
            const centerX = (pos.x + 0.5) * Game.config.TILE_SIZE;
            const centerY = (pos.y + 0.5) * Game.config.TILE_SIZE;
            // Extend radius to cover the corners of the farthest tiles
            const radius = (vision.radius + 0.7) * Game.config.TILE_SIZE;
            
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
            vision.visible.forEach(key => {
                const [x, y] = key.split(',').map(Number);
                const tileX = x * Game.config.TILE_SIZE;
                const tileY = y * Game.config.TILE_SIZE;
                lightCtx.rect(tileX, tileY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);
            });
            
            lightCtx.clip();
            lightCtx.globalCompositeOperation = 'destination-out';
            lightCtx.fillStyle = gradient;
            lightCtx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
            lightCtx.restore();
            lightCtx.globalCompositeOperation = 'source-over';
        },
        
        // Getters for external access
        getCanvas() { return canvas; },
        getContext() { return ctx; }
    };
})();