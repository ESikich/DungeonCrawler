/** =========================
 *  Renderer Module - With Improved LOS Edge Lighting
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
    
    function getItemRarityColor(rarity) {
        switch (rarity) {
            case 'epic': return '#ff99ff';
            case 'rare': return '#99ccff';
            default: return '#fff';
        }
    }

    function getTileGlyphColor(tile) {
        if (tile.glyph === '>' || tile.glyph === '<') return 'gold';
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

    // Seconds for wind animation (kept small so sin() stays precise).
    function windSeconds() {
        return (Date.now() % 10000000) / 1000;
    }

    // Draw a tree swaying in the wind: the trunk stays put and the canopy
    // shifts as one solid piece, in whole pixels, tipping from the top of the
    // trunk. A smooth per-row shear looked like jelly.
    const SWAY_STRIPS = 8;
    const SWAY_CANOPY_END = 0.56;  // canopy moves fully above this (fraction of tile)
    const SWAY_TRUNK_START = 0.72; // trunk stays fixed below this

    function renderSwayingImage(image, x, y, lean) {
        const T = Game.config.TILE_SIZE;
        const shift = Math.round(lean * Game.Wind.MAX_SHIFT);
        if (shift === 0) {
            ctx.drawImage(image, x, y, T, T);
            return;
        }
        const srcW = image.naturalWidth;
        const srcH = image.naturalHeight;
        for (let i = 0; i < SWAY_STRIPS; i++) {
            const top = i / SWAY_STRIPS;
            const bottom = (i + 1) / SWAY_STRIPS;
            const middle = (top + bottom) / 2;
            const bend = clamp((SWAY_TRUNK_START - middle) / (SWAY_TRUNK_START - SWAY_CANOPY_END), 0, 1);
            const offset = Math.round(shift * bend);
            // Overlap strips by a pixel so no seams show between them.
            const overlap = i < SWAY_STRIPS - 1 ? 1 : 0;
            ctx.drawImage(
                image,
                0, top * srcH, srcW, (bottom - top) * srcH + overlap * srcH / T,
                x + offset, y + top * T, T, (bottom - top) * T + overlap
            );
        }
    }

    function renderCaster(tile, x, y, screenX, screenY, seconds) {
        const image = tileImages[tile.special];
        const loaded = image && image.complete && image.naturalWidth > 0;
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

        if (tile.glyph === '<' || tile.glyph === '>') return '#f6d365';
        if (!tile.walkable) return '#33343a';
        return `rgb(${tile.color.join(',')})`;
    }

    // Forest chunks can be smaller than the play area; center them in it.
    function gridOrigin(grid) {
        const cols = gridWidth(grid);
        const rows = gridHeight(grid);
        return {
            x: Math.max(0, Math.floor((Game.config.DUNGEON_PIXEL_WIDTH - cols * Game.config.TILE_SIZE) / 2)),
            y: Math.max(0, Math.floor((Game.config.DUNGEON_PIXEL_HEIGHT - rows * Game.config.TILE_SIZE) / 2))
        };
    }

    // Things that cast shadows outdoors. height scales shadow length; width is
    // the shadow's breadth in tiles, matched to the sprite so a shadow is never
    // thinner than what casts it; groundY is where the shadow starts (tile units).
    const SHADOW_CASTERS = {
        tree: { height: 1, width: 0.86, groundY: 0.62 },
        rock: { height: 0.55, width: 0.8, groundY: 0.6 }
    };
    const SHADOW_OPACITY = 0.36;
    let shadowCanvas = null;
    let shadowCtx = null;

    function shadowsActive() {
        return Game.state.area === 'overworld' && Game.Clock && Game.Clock.sun(Game.Clock.minutes()).strength > 0.01;
    }

    // Draw every caster's shadow into one layer, then composite it once so
    // overlapping shadows don't stack darker.
    function renderShadows(grid, originX, originY) {
        const sun = Game.Clock.sun(Game.Clock.minutes());
        if (!sun.up || sun.strength <= 0.01) return;

        const T = Game.config.TILE_SIZE;
        const W = Game.config.DUNGEON_PIXEL_WIDTH;
        const H = Game.config.DUNGEON_PIXEL_HEIGHT;
        if (!shadowCanvas) {
            shadowCanvas = document.createElement('canvas');
            shadowCtx = shadowCanvas.getContext('2d');
        }
        if (shadowCanvas.width !== W || shadowCanvas.height !== H) {
            shadowCanvas.width = W;
            shadowCanvas.height = H;
        }
        shadowCtx.clearRect(0, 0, W, H);

        const rows = gridHeight(grid);
        const cols = gridWidth(grid);
        shadowCtx.save();
        shadowCtx.beginPath();
        shadowCtx.rect(originX, originY, cols * T, rows * T);
        shadowCtx.clip();

        // Mostly east/west with a slight southward lean so noon shadows sit just below.
        const dirLength = Math.hypot(sun.dirX, 0.35);
        const dirX = sun.dirX / dirLength;
        const dirY = 0.35 / dirLength;

        // Each shadow is a band as wide as the caster, stretched away from the
        // sun with rounded ends (a round canopy's shadow). A round-capped
        // stroke draws exactly that; at noon it shrinks to a disc underneath.
        shadowCtx.strokeStyle = 'rgb(0, 12, 28)';
        shadowCtx.lineCap = 'round';
        const seconds = windSeconds();
        for (const kind in SHADOW_CASTERS) {
            const caster = SHADOW_CASTERS[kind];
            const length = sun.length * caster.height * T;
            shadowCtx.lineWidth = caster.width * T;
            shadowCtx.beginPath();
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    if (grid[y][x].special !== kind) continue;
                    const startX = originX + x * T + T / 2;
                    const startY = originY + y * T + T * caster.groundY;
                    // The far end of a tree's shadow sways with its canopy.
                    const sway = kind === 'tree' && Game.Wind
                        ? Game.Wind.lean(x, y, seconds) * Game.Wind.MAX_SHIFT * 0.8
                        : 0;
                    shadowCtx.moveTo(startX, startY);
                    shadowCtx.lineTo(startX + dirX * length + sway, startY + dirY * length);
                }
            }
            shadowCtx.stroke();
        }
        shadowCtx.restore();

        // A cloud blocks the sun, so cast shadows fade out beneath it instead
        // of stacking with the cloud's shade: erase the shadow layer by the
        // cloud density (mask alpha = density).
        if (updateCloudField()) {
            shadowCtx.save();
            shadowCtx.globalCompositeOperation = 'destination-out';
            shadowCtx.imageSmoothingEnabled = true;
            shadowCtx.drawImage(cloudMaskCanvas, 0, 0, cloudMaskCanvas.width * CLOUD_CELL, cloudMaskCanvas.height * CLOUD_CELL);
            shadowCtx.restore();
        }

        ctx.save();
        ctx.globalAlpha = SHADOW_OPACITY * sun.strength;
        ctx.drawImage(shadowCanvas, 0, 0);
        ctx.restore();
    }

    // Cloud shadows are computed on a coarse grid (one sample per CLOUD_CELL
    // pixels) and stretched over the play area with smoothing, which keeps
    // them soft and cheap. Multiply, so they only ever darken.
    const CLOUD_CELL = 10;
    const CLOUD_UPDATES_PER_SECOND = 15; // the field drifts slowly; no need to rebuild it every frame
    let cloudCanvas = null;      // multiply layer: how much light reaches the ground
    let cloudCtx = null;
    let cloudImage = null;
    let cloudMaskCanvas = null;  // alpha = cloud density, used to fade cast shadows
    let cloudMaskCtx = null;
    let cloudMaskImage = null;
    let cloudKey = null;
    let cloudVisible = false;

    // The cloud map is one continuous field over the whole world, seen
    // through a camera (in tiles). Every screen slide moves the camera one
    // screen the same way the terrain moves, and during the slide the field is
    // sampled through the moving view, so clouds glide with the ground and
    // stay where they were when you slide back.
    let cloudCamera = null;
    let cloudCameraSeed = null;
    let cloudLastTransition = null;

    function slideEase(transition) {
        const progress = Math.min(1, (Date.now() - transition.startTime) / transition.duration);
        return progress * progress * (3 - 2 * progress);
    }

    /** Top-left of the visible play area in world tiles, for the cloud map. */
    function cloudView() {
        const w = Game.config.DUNGEON_WIDTH, h = Game.config.DUNGEON_HEIGHT;
        if (!cloudCamera || cloudCameraSeed !== Game.world.overworldSeed) {
            const section = Game.world.overworldSection || {x: 0, y: 0};
            cloudCamera = {x: section.x * w, y: section.y * h};
            cloudCameraSeed = Game.world.overworldSeed;
            cloudLastTransition = Game.world.overworldTransition;
        }
        const transition = Game.world.overworldTransition;
        if (transition && transition !== cloudLastTransition) {
            cloudCamera.x += transition.direction.x * w;
            cloudCamera.y += transition.direction.y * h;
        }
        cloudLastTransition = transition;
        if (!transition) return {x: cloudCamera.x, y: cloudCamera.y};
        // Mid-slide the new screen sits (1 - eased) of a screen away.
        const remaining = 1 - slideEase(transition);
        return {
            x: cloudCamera.x - transition.direction.x * remaining * w,
            y: cloudCamera.y - transition.direction.y * remaining * h
        };
    }

    /** Rebuild the cloud layers if they are stale. Returns whether any cloud is on screen. */
    function updateCloudField() {
        if (Game.state.area !== 'overworld' || !Game.Clouds || !Game.Clock) return false;
        const sun = Game.Clock.sun(Game.Clock.minutes());
        if (!sun.up || sun.strength <= 0.01) return false;

        const T = Game.config.TILE_SIZE;
        const cols = Math.ceil(Game.config.DUNGEON_PIXEL_WIDTH / CLOUD_CELL) + 1;
        const rows = Math.ceil(Game.config.DUNGEON_PIXEL_HEIGHT / CLOUD_CELL) + 1;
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
            cloudKey = null;
        }

        const view = cloudView();
        const originX = view.x;
        const originY = view.y;
        const seconds = Math.floor(windSeconds() * CLOUD_UPDATES_PER_SECOND) / CLOUD_UPDATES_PER_SECOND;
        const darken = Game.Clouds.MAX_DARKEN * sun.strength;
        const key = seconds + '|' + originX.toFixed(3) + ',' + originY.toFixed(3) + '|' + darken.toFixed(3) + '|' + Game.world.overworldSeed;
        if (key === cloudKey) return cloudVisible;

        cloudKey = key;
        const data = cloudImage.data;
        const mask = cloudMaskImage.data;
        let any = false;
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const d = Game.Clouds.density(originX + x * CLOUD_CELL / T, originY + y * CLOUD_CELL / T, seconds);
                if (d > 0) any = true;
                const v = Math.round(255 * (1 - darken * d));
                const i = (y * cols + x) * 4;
                data[i] = v;
                data[i + 1] = v;
                data[i + 2] = Math.min(255, v + Math.round(6 * d * sun.strength)); // a hint of sky blue
                data[i + 3] = 255;
                mask[i] = mask[i + 1] = mask[i + 2] = 0;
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

    function renderCloudShadows() {
        if (!updateCloudField()) return;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(cloudCanvas, 0, 0, cloudCanvas.width * CLOUD_CELL, cloudCanvas.height * CLOUD_CELL);
        ctx.restore();
    }

    function renderTimeOfDayTint() {
        if (Game.state.area !== 'overworld' || !Game.Clock) return;
        const light = Game.Clock.light(Game.Clock.minutes());
        if (light[0] >= 255 && light[1] >= 255 && light[2] >= 255) return;
        // Multiply = coloured light falling on the scene; it can only darken.
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = `rgb(${light.join(',')})`;
        ctx.fillRect(0, 0, Game.config.DUNGEON_PIXEL_WIDTH, Game.config.DUNGEON_PIXEL_HEIGHT);
        ctx.restore();
    }

    function parseSectionKey(key) {
        const parts = key.split(',').map(Number);
        if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
        return {x: parts[0], y: parts[1]};
    }

    function getActiveEffects(status) {
        if (!status) return [];

        const effects = [];
        if (status.strengthBoost > 0) effects.push(`Strength +${status.strengthBonusAmount || status.strengthBoost} (${status.strengthBoost}t)`);
        if (status.speedBoost > 0) effects.push(`Speed (${status.speedBoost}t)`);
        if (status.lightBoost > 0) effects.push(`Vision (${status.lightBoost}t)`);
        if (status.accuracyBoost > 0) effects.push(`Accuracy +${status.accuracyBonusAmount || '?'} (${status.accuracyBoost}t)`);
        if (status.evasionBoost > 0) effects.push(`Evasion +${status.evasionBonusAmount || status.agilityBonusAmount || '?'} (${status.evasionBoost}t)`);
        if (status.clarityBoost > 0) effects.push(`Clarity (${status.clarityBoost}t)`);
        if (status.damageReductionBoost > 0) effects.push(`Guard (${status.damageReductionBoost}t)`);
        if (status.regenBoost > 0) effects.push(`Regen (${status.regenBoost}t)`);
        if (status.tempMaxHpBoost > 0) effects.push(`Max HP (${status.tempMaxHpBoost}t)`);
        if (status.glassFuryBoost > 0) effects.push(`Fury (${status.glassFuryBoost}t)`);
        if (status.wardingBoost > 0) effects.push(`Warding (${status.wardingBoost}t)`);
        if (status.poisoned > 0) effects.push(`Poison (${status.poisoned}t)`);
        if (status.bleeding > 0) effects.push(`Bleed (${status.bleeding}t)`);
        if (status.silenced > 0) effects.push(`Silence (${status.silenced}t)`);
        return effects;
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

            loadTileImage('tree', 'tiles/tree.png');
            loadTileImage('rock', 'tiles/rock.png');
            loadTileImage('sand', 'tiles/sand.png');
            loadTileImage('dungeonEntrance', 'tiles/dungeonEntrance.png');
            loadTileImage('downStairs', 'tiles/dungeonEntrance.png');
            loadTileImage('dungeonExit', 'tiles/dungeonExit.png');
            loadTileImage('slime', 'tiles/slime.png');
            loadTileImage('orcWarrior', 'tiles/orcWarrior.png');
            loadTileImage('goblin', 'tiles/goblin.png');
            loadTileImage('giantRat', 'tiles/giantRat.png');
            loadTileImage('berserker', 'tiles/berserker.png');
            loadTileImage('skeletonWarrior', 'tiles/skeletonWarrior.png');
            loadTileImage('giantSpider', 'tiles/giantSpider.png');
            loadTileImage('caveTroll', 'tiles/caveTroll.png');
            
            return true;
        },
        
        // Main render function
        render(gameState, world, playerEid) {
            ctx.fillStyle = 'black';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            switch (gameState.current) {
                case 'start':
                    this.renderStartScreen();
                    break;
                case 'playing':
                case 'paused':
                case 'gameOver':
                    if (playerEid) {
                        this.renderGameView(gameState, world, playerEid);
                    }
                    break;
            }
        },
        
        // Render game view
        renderGameView(gameState, world, playerEid) {
            const shakeOffset = Game.VisualEffects ? Game.VisualEffects.DungeonShake.getOffset() : {x: 0, y: 0};

            ctx.save();
            ctx.translate(shakeOffset.x, shakeOffset.y);
            if (world.overworldTransition) {
                this.renderOverworldTransition(world, playerEid);
            } else {
                this.renderDungeon(world, playerEid);
                this.renderEntities(playerEid, gridOrigin(world.dungeonGrid));
                this.renderExplosions(Game.effects.explosions);
                this.renderLighting(playerEid);
            }
            renderCloudShadows();
            renderTimeOfDayTint();
            // Fireflies glow, so they go on top of the night lighting.
            if (!world.overworldTransition) this.renderFireflies(world);
            ctx.restore();
            
            // UI rendering (delegated to HUD module)
            Game.HUD.render(ctx, gameState, playerEid);
            Game.HUD.renderMessages(ctx, world.messages);

            if (Game.VisualEffects) {
                Game.VisualEffects.render(ctx);
            }
            
            // Overlays
            if (gameState.uiMode === 'inventory') {
                this.renderInventoryOverlay(gameState, playerEid);
            } else if (gameState.uiMode === 'map') {
                this.renderOverworldMapOverlay(gameState, world);
            }
            if (gameState.current === 'paused') {
                this.renderMenuOverlay(gameState, playerEid);
            } else if (gameState.current === 'gameOver') {
                this.renderGameOverOverlay(gameState);
            }
        },
        
        // Start screen
        renderStartScreen() {
            ctx.font = '48px monospace';
            ctx.fillStyle = 'white';
            ctx.textAlign = 'center';
            ctx.fillText('DUNGEON DURGON', canvas.width / 2, canvas.height / 2 - 50);
            
            ctx.font = '24px monospace';
            ctx.fillStyle = 'lime';
            ctx.fillText('Press SPACE to start', canvas.width / 2, canvas.height / 2 + 20);
            
            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            ctx.fillText('WASD: Move | I: Inventory | R: Restart', canvas.width / 2, canvas.height / 2 + 60);
            
            ctx.textAlign = 'left';
        },
        
        // Dungeon rendering
        renderDungeon(world, playerEid) {
            const vision = Game.ECS.getComponent(playerEid, 'vision');
            if (!vision) return;

            this.renderGrid(world.dungeonGrid, vision, 0, 0);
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

            // Outdoors: ground first, then shadows, then trees/rocks on top
            // (trees swaying in the wind). Indoors tiles draw in one pass.
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    this.renderTile(grid[y][x], x, y, vision, left, top, outdoors);
                }
            }

            if (!outdoors) return;
            if (shadowsActive()) renderShadows(grid, left, top);
            // Falling leaves go between the ground and the trees, so canopies
            // cover them. Only for the live grid (not the slide transition).
            if (grid === Game.world.dungeonGrid && !Game.world.overworldTransition) {
                this.renderLeaves(Game.world);
            }
            const seconds = windSeconds();
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < cols; x++) {
                    const tile = grid[y][x];
                    if (!SHADOW_CASTERS[tile.special]) continue;
                    renderCaster(tile, x, y,
                        left + x * Game.config.TILE_SIZE,
                        top + y * Game.config.TILE_SIZE,
                        seconds);
                }
            }
        },

        renderLeaves(world) {
            if (!Game.Leaves) return;
            if (Game.state.area !== 'overworld') {
                if (Game.Leaves.list.length) Game.Leaves.reset();
                return;
            }
            const seconds = windSeconds();
            Game.Leaves.update(world.dungeonGrid, seconds);
            const origin = gridOrigin(world.dungeonGrid);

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
            const seconds = windSeconds();
            Game.Fireflies.update(world.dungeonGrid, seconds, Game.Clock.minutes());
            if (Game.Fireflies.list.length === 0) return;
            const origin = gridOrigin(world.dungeonGrid);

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
            const oldOffsetX = -dx * eased * width;
            const oldOffsetY = -dy * eased * height;
            const newOffsetX = dx * (1 - eased) * width;
            const newOffsetY = dy * (1 - eased) * height;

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
                ctx.fillStyle = `rgb(${tile.color.join(',')})`;
                ctx.fillRect(screenX, screenY, Game.config.TILE_SIZE, Game.config.TILE_SIZE);

                if (deferCasterImage && SHADOW_CASTERS[tile.special]) {
                    return;
                }

                if (renderTileImage(tile, screenX, screenY)) {
                    return;
                }

                if (tile.glyph && tile.glyph !== '.') {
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
        
        // Explosions
        renderExplosions(explosions) {
            if (!explosions || !Array.isArray(explosions)) return;
            
            const now = Date.now();
            
            for (const explosion of explosions) {
                const elapsed = now - explosion.startTime;
                const progress = elapsed / explosion.duration;
                
                if (progress >= 1) continue;
                
                this.renderExplosionEffect(explosion, progress);
            }
        },
        
        renderExplosionEffect(explosion, progress) {
            const centerX = (explosion.x + 0.5) * Game.config.TILE_SIZE;
            const centerY = (explosion.y + 0.5) * Game.config.TILE_SIZE;
            
            // Multiple expanding circles
            const waveColors = ['#ff6600', '#ff9900', '#ffcc00'];
            
            for (let wave = 0; wave < 3; wave++) {
                const waveProgress = Math.max(0, progress - wave * 0.1);
                if (waveProgress <= 0) continue;
                
                const currentRadius = waveProgress * explosion.maxRadius * Game.config.TILE_SIZE;
                const alpha = (1 - waveProgress) * 0.8;
                
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.strokeStyle = waveColors[wave];
                ctx.lineWidth = 4 - wave;
                ctx.beginPath();
                ctx.arc(centerX, centerY, currentRadius, 0, Math.PI * 2);
                ctx.stroke();
                ctx.restore();
            }
            
            // Inner flash effect
            if (progress < 0.3) {
                const flashAlpha = (1 - progress / 0.3) * 0.4;
                ctx.save();
                ctx.globalAlpha = flashAlpha;
                ctx.fillStyle = '#ffff00';
                ctx.beginPath();
                ctx.arc(centerX, centerY, explosion.radius * Game.config.TILE_SIZE * 0.7, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
        },
        
        // Overlays
        renderInventoryOverlay(gameState, playerEid) {
            const inventory = Game.ECS.getComponent(playerEid, 'inventory');
            
            // Background overlay
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            // Inventory panel
            const panelWidth = 620;
            const panelHeight = 520;
            const panelX = (canvas.width - panelWidth) / 2;
            const panelY = (canvas.height - panelHeight) / 2;
            
            // Panel background
            ctx.fillStyle = 'rgba(20,20,40,0.95)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);
            
            // Title
            ctx.fillStyle = '#fff';
            ctx.font = '30px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const itemCount = inventory ? inventory.items.length : 0;
            const capacity = inventory ? inventory.capacity : 0;
            ctx.fillText(`Inventory (${itemCount}/${capacity})`, panelX + 22, panelY + 18);
            
            // Render items
            if (!inventory || inventory.items.length === 0) {
                ctx.fillStyle = '#bbb';
                ctx.font = '24px monospace';
                ctx.fillText('(empty)', panelX + 22, panelY + 86);
            } else {
                ctx.font = '20px monospace';
                ctx.textBaseline = 'alphabetic';
                
                const rowHeight = 28;
                const selectedIndex = clamp(gameState.invSelIndex, 0, inventory.items.length - 1);
                const itemsToShow = Math.min(inventory.items.length, 12);
                
                for (let i = 0; i < itemsToShow; i++) {
                    const itemY = panelY + 88 + i * rowHeight;
                    
                    // Selection highlight
                    if (i === selectedIndex) {
                        ctx.fillStyle = 'rgba(60,60,120,0.85)';
                        ctx.fillRect(panelX + 16, itemY - 20, panelWidth - 32, rowHeight);
                    }
                    
                    // Item text
                    const item = inventory.items[i];
                    const rarityColor = getItemRarityColor(item.rarity);
                    ctx.fillStyle = rarityColor;
                    ctx.fillText(`${(i + 1)}. ${item.name || 'Item'}`, panelX + 24, itemY);
                }
                
                // Description at the very bottom - just above instructions
                const selectedItem = inventory.items[selectedIndex];
                if (selectedItem) {
                    ctx.font = '16px monospace';
                    ctx.fillStyle = '#9cf';
                    ctx.textBaseline = 'top';
                    
                    const desc = selectedItem.desc || 'No description.';
                    const maxChars = Math.floor((panelWidth - 44) / 9);
                    const displayDesc = desc.length > maxChars ? desc.substring(0, maxChars - 3) + '...' : desc;
                    ctx.fillText(displayDesc, panelX + 22, panelY + panelHeight - 58);
                }
            }
            
            // Instructions at very bottom
            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            ctx.textBaseline = 'top';
            ctx.fillText('Up/Down: select   Enter: use   D: drop   I/Esc: close', panelX + 22, panelY + panelHeight - 30);
        },
        
        renderInventoryPanel(x, y, width, height, inventory, selectedIndex) {
            // Panel background
            ctx.fillStyle = 'rgba(20,20,40,0.95)';
            ctx.fillRect(x, y, width, height);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, width, height);
            
            // Title
            ctx.fillStyle = '#fff';
            ctx.font = '30px monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const itemCount = inventory ? inventory.items.length : 0;
            const capacity = inventory ? inventory.capacity : 0;
            ctx.fillText(`Inventory (${itemCount}/${capacity})`, x + 22, y + 18);
            
            // Instructions - Split into multiple lines and ensure they fit
            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            const instructY = y + height - 52;
            ctx.fillText('Up/Down or W/S: select   Enter/Space: use   D: drop', x + 22, instructY);
            ctx.fillText('I/Esc: close inventory', x + 22, instructY + 22);
            
            // Item list - Reserve more space for instructions
            this.renderInventoryItems(x + 22, y + 86, width - 44, height - 170, inventory, selectedIndex);
        },
        
        renderInventoryItems(x, y, width, height, inventory, selectedIndex) {
            if (!inventory || inventory.items.length === 0) {
                ctx.fillStyle = '#bbb';
                ctx.font = '24px monospace';
                ctx.fillText('(empty)', x, y);
                return;
            }
            
            ctx.font = '20px monospace';
            ctx.textBaseline = 'alphabetic';
            
            const rowHeight = 28;
            selectedIndex = clamp(selectedIndex, 0, inventory.items.length - 1);
            
            // Reserve space for description (2 lines max)
            const descriptionSpace = 40;
            const availableHeight = height - descriptionSpace;
            const maxVisibleItems = Math.floor(availableHeight / rowHeight);
            
            // Always show all items up to capacity (12)
            const itemsToShow = Math.min(inventory.items.length, 12);
            
            for (let i = 0; i < itemsToShow; i++) {
                const itemY = y + i * rowHeight + 20;
                
                // Selection highlight
                if (i === selectedIndex) {
                    ctx.fillStyle = 'rgba(60,60,120,0.85)';
                    ctx.fillRect(x - 8, itemY - 20, width, rowHeight);
                }
                
                // Item text
                const item = inventory.items[i];
                const rarityColor = getItemRarityColor(item.rarity);
                ctx.fillStyle = rarityColor;
                ctx.fillText(`${(i + 1)}. ${item.name || 'Item'}`, x, itemY);
            }
            
            // Item description at bottom - keep it compact
            if (inventory.items[selectedIndex]) {
                const selectedItem = inventory.items[selectedIndex];
                const detailsY = y + availableHeight + 10;
                
                ctx.font = '16px monospace';
                ctx.fillStyle = '#9cf';
                ctx.textBaseline = 'top';
                
                // Single line description, truncate if too long
                const desc = selectedItem.desc || 'No description.';
                const maxChars = Math.floor(width / 9);
                const displayDesc = desc.length > maxChars ? desc.substring(0, maxChars - 3) + '...' : desc;
                ctx.fillText(displayDesc, x, detailsY);
            }
        },

        renderOverworldMapOverlay(gameState, world) {
            ctx.fillStyle = 'rgba(0,0,0,0.82)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const entries = [];
            const sections = world.overworldSections || {};
            for (const key in sections) {
                const section = parseSectionKey(key);
                const grid = sections[key];
                if (!section || !grid || grid.length === 0) continue;
                entries.push({key: key, section: section, grid: grid});
            }

            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.font = '28px monospace';
            ctx.fillStyle = '#f4f4f4';
            ctx.fillText('Overworld Map', canvas.width / 2, 24);

            if (entries.length === 0) {
                ctx.font = '20px monospace';
                ctx.fillStyle = '#aaa';
                ctx.fillText('No visited chunks', canvas.width / 2, 82);
                return;
            }

            let minX = entries[0].section.x;
            let maxX = entries[0].section.x;
            let minY = entries[0].section.y;
            let maxY = entries[0].section.y;
            for (let i = 1; i < entries.length; i++) {
                minX = Math.min(minX, entries[i].section.x);
                maxX = Math.max(maxX, entries[i].section.x);
                minY = Math.min(minY, entries[i].section.y);
                maxY = Math.max(maxY, entries[i].section.y);
            }

            const maxVisibleChunks = 6;
            const current = world.overworldSection || {x: 0, y: 0};
            const view = gameState.mapView || {x: minX, y: minY};
            let displayView = {x: view.x, y: view.y};
            const transition = gameState.mapTransition;
            if (transition && transition.from && transition.to) {
                const elapsed = Date.now() - transition.startTime;
                const progress = Math.min(1, elapsed / transition.duration);
                const eased = progress * progress * (3 - 2 * progress);
                displayView = {
                    x: transition.from.x + (transition.to.x - transition.from.x) * eased,
                    y: transition.from.y + (transition.to.y - transition.from.y) * eased
                };
                if (progress >= 1) {
                    gameState.mapTransition = null;
                }
            }
            const viewMinX = view.x;
            const viewMinY = view.y;
            const viewMaxX = Math.min(maxX, viewMinX + maxVisibleChunks - 1);
            const viewMaxY = Math.min(maxY, viewMinY + maxVisibleChunks - 1);
            const visibleEntries = entries.filter(function(entry) {
                return entry.section.x >= viewMinX - 1 && entry.section.x <= viewMaxX + 1 &&
                    entry.section.y >= viewMinY - 1 && entry.section.y <= viewMaxY + 1;
            });
            const chunkCols = viewMaxX - viewMinX + 1;
            const chunkRows = viewMaxY - viewMinY + 1;
            const tileW = Game.config.DUNGEON_WIDTH;
            const tileH = Game.config.DUNGEON_HEIGHT;
            const gap = 4;
            const maxMapWidth = canvas.width - 80;
            const maxMapHeight = Math.max(120, canvas.height - 160);
            const cellByWidth = Math.floor((maxMapWidth - gap * (chunkCols - 1)) / (chunkCols * tileW));
            const cellByHeight = Math.floor((maxMapHeight - gap * (chunkRows - 1)) / (chunkRows * tileH));
            const cellSize = Math.max(1, Math.min(8, cellByWidth, cellByHeight));
            const chunkW = tileW * cellSize;
            const chunkH = tileH * cellSize;
            const mapW = chunkCols * chunkW + (chunkCols - 1) * gap;
            const mapH = chunkRows * chunkH + (chunkRows - 1) * gap;
            const originX = Math.floor((canvas.width - mapW) / 2);
            const originY = Math.floor((canvas.height - mapH) / 2) + 14;
            const slideX = (view.x - displayView.x) * (chunkW + gap);
            const slideY = (view.y - displayView.y) * (chunkH + gap);
            const playerPos = Game.ECS.getComponent(world.playerEid, 'position');
            const playerBlinkOn = Math.floor(Date.now() / 350) % 2 === 0;

            for (let i = 0; i < visibleEntries.length; i++) {
                const entry = visibleEntries[i];
                const chunkX = originX + (entry.section.x - viewMinX) * (chunkW + gap) + slideX;
                const chunkY = originY + (entry.section.y - viewMinY) * (chunkH + gap) + slideY;

                for (let y = 0; y < tileH; y++) {
                    for (let x = 0; x < tileW; x++) {
                        ctx.fillStyle = getMapTileColor(entry.grid[y] && entry.grid[y][x]);
                        ctx.fillRect(chunkX + x * cellSize, chunkY + y * cellSize, cellSize, cellSize);
                    }
                }

                for (let y = 0; y < tileH; y++) {
                    for (let x = 0; x < tileW; x++) {
                        const tile = entry.grid[y] && entry.grid[y][x];
                        if (!tile || tile.special !== 'dungeonEntrance') continue;
                        ctx.fillStyle = '#000';
                        ctx.fillRect(chunkX + x * cellSize, chunkY + y * cellSize, cellSize, cellSize);
                    }
                }

                if (playerBlinkOn && playerPos &&
                    entry.section.x === current.x && entry.section.y === current.y) {
                    const markerSize = Math.max(cellSize, 3);
                    const markerX = chunkX + playerPos.x * cellSize + Math.floor((cellSize - markerSize) / 2);
                    const markerY = chunkY + playerPos.y * cellSize + Math.floor((cellSize - markerSize) / 2);
                    ctx.fillStyle = '#ff1f1f';
                    ctx.fillRect(markerX, markerY, markerSize, markerSize);
                }

                ctx.strokeStyle = entry.section.x === current.x && entry.section.y === current.y ? '#ffffff' : 'rgba(160,160,180,0.55)';
                ctx.lineWidth = entry.section.x === current.x && entry.section.y === current.y ? 2 : 1;
                ctx.strokeRect(chunkX - 1, chunkY - 1, chunkW + 2, chunkH + 2);
            }

            ctx.font = '16px monospace';
            ctx.fillStyle = '#ccc';
            ctx.textAlign = 'center';
            ctx.fillText('Arrows/WASD: scroll   M/Esc: close', canvas.width / 2, canvas.height - 34);
            ctx.textAlign = 'left';
        },
        
        renderMenuOverlay(gameState, playerEid) {
            ctx.fillStyle = 'rgba(0,0,0,0.8)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            const panelWidth = 520;
            const panelHeight = 390;
            const panelX = (canvas.width - panelWidth) / 2;
            const panelY = (canvas.height - panelHeight) / 2;
            const health = Game.ECS.getComponent(playerEid, 'health');
            const stats = Game.ECS.getComponent(playerEid, 'stats');
            const progress = Game.ECS.getComponent(playerEid, 'progress');
            const inventory = Game.ECS.getComponent(playerEid, 'inventory');
            const status = Game.ECS.getComponent(playerEid, 'status');
            const effects = getActiveEffects(status);
            const forestDepth = Game.Forest ? Game.Forest.depth() : 0;
            const area = gameState.area !== 'overworld'
                ? `Floor ${gameState.floor}`
                : (forestDepth > 0 ? `Forest (L${forestDepth})` : 'Overworld');

            ctx.fillStyle = 'rgba(20,20,40,0.96)';
            ctx.fillRect(panelX, panelY, panelWidth, panelHeight);
            ctx.strokeStyle = '#88f';
            ctx.lineWidth = 2;
            ctx.strokeRect(panelX, panelY, panelWidth, panelHeight);

            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.font = '38px monospace';
            ctx.fillStyle = 'yellow';
            ctx.fillText('MENU', canvas.width / 2, panelY + 22);

            ctx.textAlign = 'left';
            ctx.font = '18px monospace';
            ctx.fillStyle = '#fff';
            const leftX = panelX + 34;
            const rightX = panelX + 286;
            let y = panelY + 98;

            ctx.fillStyle = '#ddd';
            ctx.fillText(`Location: ${area}`, leftX, y);
            ctx.fillText(`Health: ${health ? `${health.hp}/${health.maxHp}` : '-'}`, rightX, y);
            y += 28;

            const levelText = progress ? `${progress.level} (${progress.xp}/${progress.next} XP)` : '-';
            ctx.fillText(`Level: ${levelText}`, leftX, y);
            if (stats) ctx.fillText(`STR: ${stats.strength}`, rightX, y);
            y += 28;

            ctx.fillText(`Turn: ${gameState.turnCount}`, leftX, y);
            if (stats) ctx.fillText(`AGI: ${stats.agility}`, rightX, y);
            y += 28;

            const phase = Game.Clock.phase();
            ctx.fillText(`Time: ${Game.Clock.text()} ${phase === 'day' ? 'Day' : 'Night'}`, leftX, y);
            y += 28;

            ctx.fillText(`Gold: ${gameState.playerGold}`, leftX, y);
            if (stats) ctx.fillText(`ACC: ${stats.accuracy}`, rightX, y);
            y += 28;

            const itemText = inventory ? `${inventory.items.length}/${inventory.capacity}` : '-';
            ctx.fillText(`Inventory: ${itemText}`, leftX, y);
            if (stats) ctx.fillText(`EVA: ${stats.evasion}`, rightX, y);
            y += 34;

            ctx.fillStyle = '#88f';
            ctx.fillText('STATUS', leftX, y);
            y += 28;

            ctx.fillStyle = effects.length ? '#8f8' : '#aaa';
            ctx.fillText(effects.length ? effects.slice(0, 2).join(' | ') : 'Clear', leftX, y);

            ctx.textAlign = 'center';
            ctx.font = '18px monospace';
            ctx.fillStyle = '#ccc';
            ctx.fillText('ESC: resume    R: restart', canvas.width / 2, panelY + panelHeight - 44);

            ctx.textAlign = 'left';
        },
        
        renderGameOverOverlay(gameState) {
            ctx.fillStyle = 'rgba(20,0,0,0.95)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            
            const centerX = canvas.width / 2;
            let y = 50;
            
            // Title
            ctx.font = '48px monospace';
            ctx.fillStyle = '#ff6666';
            ctx.textAlign = 'center';
            ctx.fillText('GAME OVER', centerX, y);
            y += 70;
            
            // Death info
            ctx.font = '20px monospace';
            ctx.fillStyle = '#ffaaaa';
            ctx.fillText(`Killed by: ${Game.stats.killedBy}`, centerX, y);
            y += 25;
            ctx.fillText(`Cause: ${Game.stats.deathCause}`, centerX, y);
            y += 50;
            
            // Statistics
            this.renderGameOverStats(centerX, y, gameState);
            
            // Restart instruction
            ctx.font = '24px monospace';
            ctx.fillStyle = '#88ff88';
            ctx.fillText('Press R to restart', centerX, canvas.height - 40);
            
            ctx.textAlign = 'left';
        },
        
        renderGameOverStats(centerX, startY, gameState) {
            // Calculate survival time
            const survivalTime = Game.stats.endTime - Game.stats.startTime;
            const minutes = Math.floor(survivalTime / 60000);
            const seconds = Math.floor((survivalTime % 60000) / 1000);
            
            const lineHeight = 22;
            let y = startY;
            
            // Header
            ctx.font = '18px monospace';
            ctx.fillStyle = 'white';
            ctx.fillText('═══ FINAL STATISTICS ═══', centerX, y);
            y += lineHeight * 1.5;
            
            // Two-column layout
            ctx.textAlign = 'left';
            const leftX = centerX - 180;
            const rightX = centerX + 40;
            
            // Left column
            y = this.renderStatsColumn(leftX, y, lineHeight, [
                { header: 'SURVIVAL', color: '#ffdd88' },
                { text: `Turns Survived: ${gameState.turnCount}` },
                { text: `Time Played: ${minutes}m ${seconds}s` },
                { text: `Floors Descended: ${Game.stats.floorsDescended}` },
                { text: `Deepest Floor: ${Math.abs(gameState.floor)}` },
                { text: `Final Level: ${Game.stats.highestLevel}` },
                { spacing: 10 },
                { header: 'COMBAT', color: '#88ddff' },
                { text: `Enemies Killed: ${Game.stats.enemiesKilled}` },
                { text: `Damage Dealt: ${Game.stats.totalDamageDealt}` },
                { text: `Damage Taken: ${Game.stats.totalDamageTaken}` }
            ]);
            
            // Right column
            this.renderStatsColumn(rightX, startY + lineHeight * 1.5, lineHeight, [
                { header: 'PROGRESSION', color: '#ffdd88' },
                { text: `Total XP Gained: ${Game.stats.totalXpGained}` },
                { text: `Gold Collected: ${Game.stats.goldCollected}` },
                { text: `Final Gold: ${gameState.playerGold}` },
                { spacing: 10 },
                { header: 'ITEMS', color: '#88ff88' },
                { text: `Items Picked Up: ${Game.stats.itemsPickedUp}` },
                { text: `Potions Used: ${Game.stats.potionsUsed}` },
                { text: `Bombs Used: ${Game.stats.bombsUsed}` }
            ]);
        },
        
        renderStatsColumn(x, startY, lineHeight, items) {
            let y = startY;
            
            for (const item of items) {
                if (item.header) {
                    ctx.fillStyle = item.color;
                    ctx.fillText(item.header, x, y);
                    y += lineHeight;
                    ctx.fillStyle = 'white';
                } else if (item.text) {
                    ctx.fillText(item.text, x, y);
                    y += lineHeight;
                } else if (item.spacing) {
                    y += item.spacing;
                }
            }
            
            return y;
        },
        
        // Getters for external access
        getCanvas() { return canvas; },
        getContext() { return ctx; }
    };
})();
