/** =========================
 *  Overworld generation: each screen of the world from shared regional
 *  noise (terrain, lakes, rivers, bridges, shores), seams that match the
 *  screens beside it, and the start area. Returns grids: Game.Places makes
 *  them live. It reads the world's seed and changes nothing in the world;
 *  the only thing it keeps is its own cache of each screen's natural
 *  border (by seed, so a new world never reuses one).
 *  ========================= */

Game.OverworldGen = (function() {
    'use strict';
    const {gridWidth, gridHeight} = Game.Util;
    const {Tile} = Game;

    // The grid being worked on, for the duration of one exported call (see
    // withGrid). Calls can nest: generating a neighbour to match seams
    // works on its own grid and then puts this one back.
    let grid = null;

    // Each screen's natural border, before its seams were matched (see
    // naturalSeamEdges), by section key. Only the current seed's are kept.
    let seamEdges = {};
    let seamEdgesSeed = null;

    function withGrid(target, work) {
        const outer = grid;
        grid = target;
        try {
            return work();
        } finally {
            grid = outer;
        }
    }

    function inGrid(x, y) {
        return x >= 0 && y >= 0 && y < grid.length && x < grid[0].length;
    }

    function overworldSectionKey(section) {
        return section.x + ',' + section.y;
    }

    function dungeonIdForSection(section) {
        return overworldSectionKey(section);
    }

    function sectionHasDungeon(section) {
        if (section.x === 0 && section.y === 0) return true;
        return overworldRange(section, 905, 0, 8) === 0;
    }

    // A cave mouth is a 3x3 of rock with the entrance in the middle, open
    // only at the bottom: the tile below it is the way in (and where you come
    // back out), and the one below that is kept open to walk up from.
    const isLand = tile => !!tile && !Tile.isWater(tile) && tile.kind !== 'bridge';

    /** Whether a cave mouth fits with its entrance at (x, y): all land, clear of the screen's edges. */
    function caveMouthFits(x, y) {
        if (x < 2 || x > Game.config.SCREEN_WIDTH - 3 || y < 2 || y > Game.config.SCREEN_HEIGHT - 4) return false;
        for (let dy = -1; dy <= 2; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (dy === 2 && dx !== 0) continue;
                if (!isLand(grid[y + dy][x + dx])) return false;
            }
        }
        return grid[y][x].walkable && grid[y + 1][x].walkable;
    }

    function findOverworldDungeonEntrance(section) {
        const preferred = {
            x: overworldRange(section, 906, 3, Game.config.SCREEN_WIDTH - 4),
            y: overworldRange(section, 907, 3, Game.config.SCREEN_HEIGHT - 5)
        };
        // The spots, nearest first: where a cave mouth fits and its way in
        // still leads out to the screen's edges; failing that, where it fits;
        // failing that, any open land.
        const byDistance = fits => {
            const spots = [];
            for (let y = 1; y < Game.config.SCREEN_HEIGHT - 1; y++) {
                for (let x = 1; x < Game.config.SCREEN_WIDTH - 1; x++) {
                    if (fits(x, y)) spots.push({x, y, distance: Math.abs(x - preferred.x) + Math.abs(y - preferred.y)});
                }
            }
            return spots.sort((a, b) => a.distance - b.distance).map(({x, y}) => ({x, y}));
        };
        const fitting = byDistance(caveMouthFits);
        return fitting.find(spot => wayOutFromCaveMouth(spot.x, spot.y)) || fitting[0]
            || byDistance((x, y) => x >= 2 && x <= Game.config.SCREEN_WIDTH - 3 && y >= 2 && y <= Game.config.SCREEN_HEIGHT - 4
                && grid[y][x].walkable && isLand(grid[y][x]))[0]
            || {x: Math.floor(Game.config.SCREEN_WIDTH / 2), y: Math.floor(Game.config.SCREEN_HEIGHT / 2)};
    }

    /** Whether, with a cave mouth at (x, y), its way in would lead out to the screen's edges. */
    function wayOutFromCaveMouth(x, y) {
        const width = gridWidth(grid), height = gridHeight(grid);
        // The mouth's rock and the entrance: all of its 3x3 but the way in.
        const shut = (cx, cy) => Math.abs(cx - x) <= 1 && Math.abs(cy - y) <= 1 && !(cx === x && cy === y + 1);
        const open = (cx, cy) => inGrid(cx, cy) && !shut(cx, cy)
            && (grid[cy][cx].walkable || (cx === x && (cy === y + 1 || cy === y + 2)));   // (the way in is cleared)
        const seen = new Set([x + ',' + (y + 1)]);
        const queue = [{x, y: y + 1}];
        for (let head = 0; head < queue.length; head++) {
            const c = queue[head];
            if (c.x === 0 || c.y === 0 || c.x === width - 1 || c.y === height - 1) return true;
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = c.x + dx, ny = c.y + dy, key = nx + ',' + ny;
                if (seen.has(key) || !open(nx, ny)) continue;
                seen.add(key);
                queue.push({x: nx, y: ny});
            }
        }
        return false;
    }

    /**
     * The cave mouth with its entrance at (x, y): rock on its sides and top,
     * the entrance, and the way in below it. If that way in is shut off from
     * the screen's edges (in a thicket, say), a path is cut straight down.
     */
    function stampCaveMouth(target, x, y) {
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                const row = target[y+dy];
                const old = row?.[x+dx];
                if (!old) continue;
                let tile;
                if (dx === 0 && dy === 0) tile = Tile.dungeonEntrance();
                else if (dx === 0 && dy === 1) {
                    tile = old.walkable && !Tile.isWater(old) ? Object.assign(new Tile(), old) :
                        Tile.isWater(old) ? Tile.bridge('vertical') : Tile.grass();
                } else tile = Tile.rock();
                tile.caveCell = (dy+1)*3 + dx+1;
                row[x+dx] = tile;
            }
        }
    }

    function placeCaveMouth(x, y) {
        stampCaveMouth(grid, x, y);
        const approach = grid[y+2]?.[x];
        if (approach && !approach.walkable) applyOverworldTile(x, y+2, Tile.isWater(approach) ? Tile.bridge('vertical') : Tile.grass());
        if (startAreaReach(x, y + 1).touchesEdge) return;
        for (let ty = y + 3; ty < Game.config.SCREEN_HEIGHT; ty++) {
            const tile = grid[ty][x];
            if (!tile.walkable) applyOverworldTile(x, ty, Tile.isWater(tile) ? Tile.bridge('vertical') : Tile.grass());
        }
    }

    function placeDungeonEntranceForSection(section) {
        if (!sectionHasDungeon(section)) return null;

        const entrance = section.x === 0 && section.y === 0
            ? { x: Math.floor(Game.config.SCREEN_WIDTH / 2), y: 4 }
            : findOverworldDungeonEntrance(section);
        placeCaveMouth(entrance.x, entrance.y);
        return entrance;
    }

    function overworldNoise(section, x, y, salt) {
        const seed = Game.world.overworldSeed || 1;
        const n = Math.sin(seed + (section.x * 92821) + (section.y * 68917) + (x * 197) + (y * 389) + salt) * 10000;
        return n - Math.floor(n);
    }

    function overworldRandom(section, salt) {
        return overworldNoise(section, 0, 0, salt);
    }

    function overworldRange(section, salt, min, max) {
        return Math.floor(overworldRandom(section, salt) * (max - min + 1)) + min;
    }

    function overworldWorldX(section, x) {
        return section.x * Game.config.SCREEN_WIDTH + x;
    }

    function overworldWorldY(section, y) {
        return section.y * Game.config.SCREEN_HEIGHT + y;
    }

    function overworldWorldNoise(worldX, worldY, salt) {
        const seed = Game.world.overworldSeed || 1;
        const n = Math.sin(seed + (worldX * 197) + (worldY * 389) + salt) * 10000;
        return n - Math.floor(n);
    }

    function overworldField(worldX, worldY, salt) {
        const seed = (Game.world.overworldSeed || 1) * 0.00001;
        const value =
            Math.sin(seed + salt * 1.73 + worldX * 0.071 + worldY * 0.043) +
            Math.sin(seed * 1.7 + salt * 2.31 - worldX * 0.046 + worldY * 0.083) * 0.62 +
            Math.sin(seed * 2.3 + salt * 3.19 + worldX * 0.137 - worldY * 0.108) * 0.34;
        return Math.max(0, Math.min(1, (value / 1.96 + 1) / 2));
    }

    function seededUnit(a, b, salt) {
        const seed = Game.world.overworldSeed || 1;
        const n = Math.sin(seed + a * 127.1 + b * 311.7 + salt * 74.7) * 10000;
        return n - Math.floor(n);
    }

    function seededRange(a, b, salt, min, max) {
        return min + seededUnit(a, b, salt) * (max - min);
    }

    function applyOverworldTile(x, y, tile) {
        if (inGrid(x, y)) grid[y][x] = tile;
    }

    function paintRegionalOverworldTerrain(section) {
        for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
            for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                const tile = grid[y][x];
                if (!tile || Tile.isWater(tile) || tile.kind === 'bridge') continue;

                const worldX = overworldWorldX(section, x);
                const worldY = overworldWorldY(section, y);
                const forest = overworldField(worldX, worldY, 41);
                const ridge = overworldField(worldX, worldY, 87);
                const detail = overworldWorldNoise(worldX, worldY, 113);

                if (ridge > 0.8 && forest < 0.72 && detail > 0.28) {
                    applyOverworldTile(x, y, Tile.rock());
                } else if (forest > 0.61 && detail > 0.16) {
                    applyOverworldTile(x, y, Tile.tree());
                } else if (forest > 0.52 && detail > 0.52) {
                    applyOverworldTile(x, y, Tile.darkGrass());
                } else if (forest < 0.28 || ridge > 0.67) {
                    applyOverworldTile(x, y, Tile.lightGrass());
                } else {
                    applyOverworldTile(x, y, Tile.grass());
                }
            }
        }
    }

    function regionalWaterCellSize() {
        return {
            width: Game.config.SCREEN_WIDTH * 8,
            height: Game.config.SCREEN_HEIGHT * 8
        };
    }

    function regionalRiverCellSize() {
        return {
            width: Game.config.SCREEN_WIDTH * 4,
            height: Game.config.SCREEN_HEIGHT * 4
        };
    }

    function makeRegionalWaterFeature(regionX, regionY) {
        if (seededUnit(regionX, regionY, 700) < 0.38) return null;

        const size = regionalWaterCellSize();
        const cx = regionX * size.width + seededRange(regionX, regionY, 701, size.width * 0.16, size.width * 0.84);
        const cy = regionY * size.height + seededRange(regionX, regionY, 702, size.height * 0.16, size.height * 0.84);
        const huge = seededUnit(regionX, regionY, 703) > 0.74;
        const radiusX = huge
            ? seededRange(regionX, regionY, 704, size.width * 0.34, size.width * 0.68)
            : seededRange(regionX, regionY, 704, size.width * 0.16, size.width * 0.34);
        const radiusY = huge
            ? seededRange(regionX, regionY, 705, size.height * 0.34, size.height * 0.72)
            : seededRange(regionX, regionY, 705, size.height * 0.16, size.height * 0.38);
        const angle = seededRange(regionX, regionY, 706, 0, Math.PI);

        const sourceAngle = seededRange(regionX, regionY, 707, 0, Math.PI * 2);
        const sourceDistance = seededRange(regionX, regionY, 708, size.width * 0.56, size.width * 1.05);
        const source = {
            x: cx + Math.cos(sourceAngle) * sourceDistance,
            y: cy + Math.sin(sourceAngle) * sourceDistance * 0.72
        };
        const mouthAngle = sourceAngle + Math.PI + seededRange(regionX, regionY, 709, -0.55, 0.55);
        const mouth = {
            x: cx + Math.cos(mouthAngle) * radiusX * 0.85,
            y: cy + Math.sin(mouthAngle) * radiusY * 0.85
        };
        const bend = seededRange(regionX, regionY, 710, -0.48, 0.48);
        const mid = {
            x: (source.x + mouth.x) / 2 + Math.cos(sourceAngle + Math.PI / 2) * size.width * bend,
            y: (source.y + mouth.y) / 2 + Math.sin(sourceAngle + Math.PI / 2) * size.height * bend
        };

        return {
            regionX: regionX,
            regionY: regionY,
            cx: cx,
            cy: cy,
            radiusX: radiusX,
            radiusY: radiusY,
            angle: angle,
            huge: huge,
            source: source,
            mouth: mouth,
            mid: mid,
            riverWidth: huge ? 2.2 : 1.7
        };
    }

    function regionalWaterFeaturesNearSection(section) {
        const size = regionalWaterCellSize();
        const centerX = overworldWorldX(section, Math.floor(Game.config.SCREEN_WIDTH / 2));
        const centerY = overworldWorldY(section, Math.floor(Game.config.SCREEN_HEIGHT / 2));
        const baseRegionX = Math.floor(centerX / size.width);
        const baseRegionY = Math.floor(centerY / size.height);
        const features = [];

        for (let ry = baseRegionY - 2; ry <= baseRegionY + 2; ry++) {
            for (let rx = baseRegionX - 2; rx <= baseRegionX + 2; rx++) {
                const feature = makeRegionalWaterFeature(rx, ry);
                if (feature) features.push(feature);
            }
        }

        return features;
    }

    function riverEdgePoint(regionX, regionY, edge, salt) {
        const size = regionalRiverCellSize();
        const left = regionX * size.width;
        const top = regionY * size.height;
        const padX = size.width * 0.12;
        const padY = size.height * 0.12;

        switch (edge) {
            case 0:
                return {
                    x: left + seededRange(regionX, regionY, salt, padX, size.width - padX),
                    y: top - size.height * 0.18
                };
            case 1:
                return {
                    x: left + size.width * 1.18,
                    y: top + seededRange(regionX, regionY, salt, padY, size.height - padY)
                };
            case 2:
                return {
                    x: left + seededRange(regionX, regionY, salt, padX, size.width - padX),
                    y: top + size.height * 1.18
                };
            default:
                return {
                    x: left - size.width * 0.18,
                    y: top + seededRange(regionX, regionY, salt, padY, size.height - padY)
                };
        }
    }

    function makeRegionalRiverFeature(regionX, regionY) {
        const size = regionalRiverCellSize();
        const left = regionX * size.width;
        const top = regionY * size.height;
        const startEdge = Math.floor(seededUnit(regionX, regionY, 741) * 4);
        let endEdge = Math.floor(seededUnit(regionX, regionY, 742) * 4);
        if (endEdge === startEdge) endEdge = (startEdge + 2) % 4;
        if (Math.abs(endEdge - startEdge) === 2 && seededUnit(regionX, regionY, 743) < 0.42) {
            endEdge = (startEdge + (seededUnit(regionX, regionY, 744) < 0.5 ? 1 : 3)) % 4;
        }

        const start = riverEdgePoint(regionX, regionY, startEdge, 745);
        const end = riverEdgePoint(regionX, regionY, endEdge, 746);
        const points = [start];
        const bendSide = seededUnit(regionX, regionY, 747) < 0.5 ? -1 : 1;
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const len = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const nx = -dy / len;
        const ny = dx / len;

        for (let i = 1; i <= 4; i++) {
            const t = i / 5;
            const wave = Math.sin(t * Math.PI) * seededRange(regionX, regionY, 750 + i, size.width * 0.1, size.width * 0.34);
            points.push({
                x: start.x + dx * t + nx * wave * bendSide + seededRange(regionX, regionY, 760 + i, -size.width * 0.08, size.width * 0.08),
                y: start.y + dy * t + ny * wave * bendSide + seededRange(regionX, regionY, 770 + i, -size.height * 0.12, size.height * 0.12)
            });
        }
        points.push(end);

        return {
            regionX: regionX,
            regionY: regionY,
            points: points,
            width: seededRange(regionX, regionY, 780, 1.2, 2.5)
        };
    }

    function regionalRiverFeaturesNearSection(section) {
        const size = regionalRiverCellSize();
        const centerX = overworldWorldX(section, Math.floor(Game.config.SCREEN_WIDTH / 2));
        const centerY = overworldWorldY(section, Math.floor(Game.config.SCREEN_HEIGHT / 2));
        const baseRegionX = Math.floor(centerX / size.width);
        const baseRegionY = Math.floor(centerY / size.height);
        const features = [];

        for (let ry = baseRegionY - 1; ry <= baseRegionY + 1; ry++) {
            for (let rx = baseRegionX - 1; rx <= baseRegionX + 1; rx++) {
                const feature = makeRegionalRiverFeature(rx, ry);
                if (feature) features.push(feature);
            }
        }

        return features;
    }

    function basinValueAt(feature, worldX, worldY) {
        const dx = worldX - feature.cx;
        const dy = worldY - feature.cy;
        const cos = Math.cos(feature.angle);
        const sin = Math.sin(feature.angle);
        const rx = dx * cos + dy * sin;
        const ry = -dx * sin + dy * cos;
        const warp =
            (overworldField(worldX, worldY, 721 + feature.regionX * 13 + feature.regionY * 17) - 0.5) * 0.28 +
            (overworldWorldNoise(Math.floor(worldX / 3), Math.floor(worldY / 3), 722) - 0.5) * 0.14;
        return (rx * rx) / (feature.radiusX * feature.radiusX) +
            (ry * ry) / (feature.radiusY * feature.radiusY) - warp;
    }

    function distanceToSegment(px, py, ax, ay, bx, by) {
        const dx = bx - ax;
        const dy = by - ay;
        const lenSq = dx * dx + dy * dy;
        if (lenSq === 0) {
            const sx = px - ax;
            const sy = py - ay;
            return Math.sqrt(sx * sx + sy * sy);
        }

        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
        const cx = ax + t * dx;
        const cy = ay + t * dy;
        const sx = px - cx;
        const sy = py - cy;
        return Math.sqrt(sx * sx + sy * sy);
    }

    function riverDistanceAt(feature, worldX, worldY) {
        const d1 = distanceToSegment(worldX, worldY, feature.source.x, feature.source.y, feature.mid.x, feature.mid.y);
        const d2 = distanceToSegment(worldX, worldY, feature.mid.x, feature.mid.y, feature.mouth.x, feature.mouth.y);
        return Math.min(d1, d2);
    }

    function riverPathDistanceAt(feature, worldX, worldY) {
        let best = Infinity;
        for (let i = 0; i < feature.points.length - 1; i++) {
            const a = feature.points[i];
            const b = feature.points[i + 1];
            best = Math.min(best, distanceToSegment(worldX, worldY, a.x, a.y, b.x, b.y));
        }
        return best;
    }

    // Whether any of `points`, grown by `pad` on every side, reaches the box.
    function pointsReach(points, pad, box) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of points) {
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
            minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        }
        return maxX + pad >= box.x0 && minX - pad <= box.x1 && maxY + pad >= box.y0 && minY - pad <= box.y1;
    }

    // Whether a lake (its basin or its river) could paint any tile in `box`.
    // The basin's warp is at most 0.21, so it stays inside 1.1 times its
    // longer radius; the river's width noise adds at most 1.15.
    function basinReaches(feature, box) {
        const r = Math.max(feature.radiusX, feature.radiusY) * 1.1 + 1;
        return pointsReach([{x: feature.cx, y: feature.cy}], r, box) ||
            pointsReach([feature.source, feature.mid, feature.mouth], feature.riverWidth + 2.15, box);
    }

    function paintRegionalWater(section) {
        // Only the lakes and rivers that reach this screen: the rest can't
        // paint any of it, and testing them was most of a screen's generation.
        const box = {
            x0: overworldWorldX(section, 0), x1: overworldWorldX(section, Game.config.SCREEN_WIDTH - 1),
            y0: overworldWorldY(section, 0), y1: overworldWorldY(section, Game.config.SCREEN_HEIGHT - 1)
        };
        const basins = regionalWaterFeaturesNearSection(section).filter(feature => basinReaches(feature, box));
        const rivers = regionalRiverFeaturesNearSection(section).filter(feature => pointsReach(feature.points, feature.width + 1.85, box));

        for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
            for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                const worldX = overworldWorldX(section, x);
                const worldY = overworldWorldY(section, y);
                let paintedWater = false;

                for (let i = 0; i < basins.length; i++) {
                    const feature = basins[i];
                    if (basinValueAt(feature, worldX, worldY) <= 1) {
                        applyOverworldTile(x, y, Tile.water());
                        paintedWater = true;
                        break;
                    }

                    const widthNoise = overworldField(worldX, worldY, 731 + feature.regionX * 19);
                    const width = feature.riverWidth + widthNoise * 1.15;
                    if (riverDistanceAt(feature, worldX, worldY) <= width) {
                        applyOverworldTile(x, y, Tile.water());
                        paintedWater = true;
                        break;
                    }
                }

                if (paintedWater) continue;

                for (let i = 0; i < rivers.length; i++) {
                    const feature = rivers[i];
                    const widthNoise = overworldField(worldX, worldY, 790 + feature.regionX * 23 + feature.regionY * 29);
                    const width = feature.width + widthNoise * 0.85;
                    if (riverPathDistanceAt(feature, worldX, worldY) <= width) {
                        applyOverworldTile(x, y, Tile.water());
                        break;
                    }
                }
            }
        }
    }

    function growOverworldPatch(section, seeds, tileFactory, targetSize, salt, options) {
        const frontier = seeds.slice();
        const painted = new Set();
        const avoidWater = !options || options.avoidWater !== false;
        const spreadCutoff = options && options.spreadCutoff !== undefined ? options.spreadCutoff : 0.18;
        let attempts = 0;

        while (frontier.length > 0 && painted.size < targetSize && attempts < targetSize * 12) {
            attempts++;
            const index = Math.floor(overworldRandom(section, salt + attempts) * frontier.length);
            const current = frontier.splice(index, 1)[0];
            const key = current.x + ',' + current.y;

            if (!inGrid(current.x, current.y) || painted.has(key)) continue;
            if (avoidWater && isWaterLike(current.x, current.y)) continue;

            applyOverworldTile(current.x, current.y, tileFactory());
            painted.add(key);

            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (let i = 0; i < dirs.length; i++) {
                const nx = current.x + dirs[i][0];
                const ny = current.y + dirs[i][1];
                if (!inGrid(nx, ny)) continue;

                const spread = overworldNoise(section, nx, ny, salt + attempts + i * 19);
                if (spread > spreadCutoff) frontier.push({x: nx, y: ny});
            }
        }
    }

    function carveOverworldPathTile(cx, cy) {
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (Math.abs(dx) + Math.abs(dy) <= 1) {
                    const x = cx + dx;
                    const y = cy + dy;
                    if (!inGrid(x, y)) continue;
                    if (Tile.isWater(grid[y][x])) {
                        continue;
                    } else {
                        applyOverworldTile(x, y, Tile.grass());
                    }
                }
            }
        }
    }

    function carveOrganicOverworldPath(section, x1, y1, x2, y2, salt) {
        let x = x1;
        let y = y1;
        let steps = 0;
        const maxSteps = Game.config.SCREEN_WIDTH * Game.config.SCREEN_HEIGHT;

        carveOverworldPathTile(x, y);
        while ((x !== x2 || y !== y2) && steps < maxSteps) {
            steps++;
            const dx = Math.sign(x2 - x);
            const dy = Math.sign(y2 - y);
            const horizontalBias = Math.abs(x2 - x) >= Math.abs(y2 - y);
            const n = overworldNoise(section, x, y, salt + steps * 17);

            if (n < 0.18) {
                if (horizontalBias && y !== y2) y += dy;
                else if (!horizontalBias && x !== x2) x += dx;
                else if (x !== x2) x += dx;
                else if (y !== y2) y += dy;
            } else if (n > 0.84) {
                if (horizontalBias && y > 1 && y < Game.config.SCREEN_HEIGHT - 2) {
                    y += overworldNoise(section, x, y, salt + steps * 29) > 0.5 ? 1 : -1;
                } else if (!horizontalBias && x > 1 && x < Game.config.SCREEN_WIDTH - 2) {
                    x += overworldNoise(section, x, y, salt + steps * 31) > 0.5 ? 1 : -1;
                } else if (horizontalBias && x !== x2) {
                    x += dx;
                } else if (y !== y2) {
                    y += dy;
                }
            } else if (horizontalBias && x !== x2) {
                x += dx;
            } else if (!horizontalBias && y !== y2) {
                y += dy;
            } else if (x !== x2) {
                x += dx;
            } else if (y !== y2) {
                y += dy;
            }

            x = Math.min(Math.max(x, 0), Game.config.SCREEN_WIDTH - 1);
            y = Math.min(Math.max(y, 0), Game.config.SCREEN_HEIGHT - 1);
            carveOverworldPathTile(x, y);
        }
    }

    function overworldBoundaryValue(value, salt, min, max) {
        const seed = Game.world.overworldSeed || 1;
        const n = Math.sin(seed + value * 7411 + salt * 1999) * 10000;
        const normalized = n - Math.floor(n);
        return Math.floor(normalized * (max - min + 1)) + min;
    }

    function overworldEdgePoint(section, side) {
        switch (side) {
            case 'west':
                return {x: 0, y: overworldBoundaryValue(section.x, 301, 3, Game.config.SCREEN_HEIGHT - 4)};
            case 'east':
                return {x: Game.config.SCREEN_WIDTH - 1, y: overworldBoundaryValue(section.x + 1, 301, 3, Game.config.SCREEN_HEIGHT - 4)};
            case 'north':
                return {x: overworldBoundaryValue(section.y, 503, 4, Game.config.SCREEN_WIDTH - 5), y: 0};
            case 'south':
                return {x: overworldBoundaryValue(section.y + 1, 503, 4, Game.config.SCREEN_WIDTH - 5), y: Game.config.SCREEN_HEIGHT - 1};
        }
        return {x: Math.floor(Game.config.SCREEN_WIDTH / 2), y: Math.floor(Game.config.SCREEN_HEIGHT / 2)};
    }

    function carveOverworldTrails(section) {
        const hub = {
            x: overworldRange(section, 211, 7, Game.config.SCREEN_WIDTH - 8),
            y: overworldRange(section, 212, 5, Game.config.SCREEN_HEIGHT - 6)
        };
        const west = overworldEdgePoint(section, 'west');
        const east = overworldEdgePoint(section, 'east');
        const north = overworldEdgePoint(section, 'north');
        const south = overworldEdgePoint(section, 'south');

        carveOrganicOverworldPath(section, west.x, west.y, hub.x, hub.y, 220);
        carveOrganicOverworldPath(section, hub.x, hub.y, east.x, east.y, 240);

        if (overworldRandom(section, 260) > 0.25) {
            const branchTarget = overworldRandom(section, 261) > 0.5 ? north : south;
            carveOrganicOverworldPath(section, hub.x, hub.y, branchTarget.x, branchTarget.y, 280);
        } else {
            carveOrganicOverworldPath(section, north.x, north.y, hub.x, hub.y, 300);
            carveOrganicOverworldPath(section, hub.x, hub.y, south.x, south.y, 320);
        }
    }

    function isWaterLike(x, y) {
        if (!inGrid(x, y)) return false;
        return Tile.isWater(grid[y][x]);
    }

    function isLandLike(x, y) {
        return inGrid(x, y) && !isWaterLike(x, y) && grid[y][x].kind !== 'bridge';
    }

    function isBridgeApproach(x, y) {
        return inGrid(x, y) &&
            grid[y][x].walkable &&
            !isWaterLike(x, y) &&
            grid[y][x].kind !== 'bridge' &&
            grid[y][x].kind !== 'dungeonEntrance';
    }

    function cleanupTinyWater() {
        const toGrass = [];

        for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
            for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                if (grid[y][x].kind !== 'water') continue;

                let adjacentWater = 0;
                const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
                for (let i = 0; i < dirs.length; i++) {
                    if (isWaterLike(x + dirs[i][0], y + dirs[i][1])) adjacentWater++;
                }

                if (adjacentWater === 0) toGrass.push({x, y});
            }
        }

        for (let i = 0; i < toGrass.length; i++) {
            applyOverworldTile(toGrass[i].x, toGrass[i].y, Tile.grass());
        }
    }

    function waterRunLength(x, y, dx, dy) {
        let length = 0;
        let cx = x;
        let cy = y;

        while (isWaterLike(cx, cy)) {
            length++;
            cx += dx;
            cy += dy;
        }

        return length;
    }

    function waterBodyTouchesChunkEdge(seeds) {
        const visited = new Set();
        const stack = seeds.slice();
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

        while (stack.length > 0) {
            const current = stack.pop();
            const key = current.x + ',' + current.y;
            if (visited.has(key) || !isWaterLike(current.x, current.y)) continue;

            visited.add(key);

            if (current.x === 0 ||
                current.y === 0 ||
                current.x === Game.config.SCREEN_WIDTH - 1 ||
                current.y === Game.config.SCREEN_HEIGHT - 1) {
                return true;
            }

            for (let i = 0; i < dirs.length; i++) {
                stack.push({x: current.x + dirs[i][0], y: current.y + dirs[i][1]});
            }
        }

        return false;
    }

    function horizontalWaterRunTouchesChunkEdge(startX, endX, y) {
        const seeds = [];
        for (let x = startX; x <= endX; x++) {
            seeds.push({x, y});
        }
        return waterBodyTouchesChunkEdge(seeds);
    }

    function verticalWaterRunTouchesChunkEdge(x, startY, endY) {
        const seeds = [];
        for (let y = startY; y <= endY; y++) {
            seeds.push({x, y});
        }
        return waterBodyTouchesChunkEdge(seeds);
    }

    function addHorizontalBridgeAcrossRun(startX, endX, y) {
        if (endX - startX + 1 < 2) return false;
        if (startX < 1 || endX > Game.config.SCREEN_WIDTH - 2) return false;
        if (!horizontalWaterRunTouchesChunkEdge(startX, endX, y)) return false;
        if (!isBridgeApproach(startX - 1, y) || !isBridgeApproach(endX + 1, y)) return false;

        for (let x = startX; x <= endX; x++) {
            if (grid[y][x].kind !== 'water') return false;
        }
        for (let x = startX; x <= endX; x++) {
            if (!isWaterLike(x, y - 1) || !isWaterLike(x, y + 1)) return false;
        }
        const spanLength = endX - startX + 1;
        const centerX = Math.floor((startX + endX) / 2);
        const verticalDepth = 1 +
            waterRunLength(centerX, y - 1, 0, -1) +
            waterRunLength(centerX, y + 1, 0, 1);
        if (spanLength > verticalDepth) return false;

        for (let x = startX; x <= endX; x++) {
            applyOverworldTile(x, y - 1, Tile.water());
            applyOverworldTile(x, y + 1, Tile.water());
        }
        for (let x = startX; x <= endX; x++) {
            applyOverworldTile(x, y, Tile.bridge());
        }
        return true;
    }

    function addVerticalBridgeAcrossRun(x, startY, endY) {
        if (endY - startY + 1 < 2) return false;
        if (startY < 1 || endY > Game.config.SCREEN_HEIGHT - 2) return false;
        if (!verticalWaterRunTouchesChunkEdge(x, startY, endY)) return false;
        if (!isBridgeApproach(x, startY - 1) || !isBridgeApproach(x, endY + 1)) return false;

        for (let y = startY; y <= endY; y++) {
            if (grid[y][x].kind !== 'water') return false;
        }
        for (let y = startY; y <= endY; y++) {
            if (!isWaterLike(x - 1, y) || !isWaterLike(x + 1, y)) return false;
        }
        const spanLength = endY - startY + 1;
        const centerY = Math.floor((startY + endY) / 2);
        const horizontalDepth = 1 +
            waterRunLength(x - 1, centerY, -1, 0) +
            waterRunLength(x + 1, centerY, 1, 0);
        if (spanLength > horizontalDepth) return false;

        for (let y = startY; y <= endY; y++) {
            applyOverworldTile(x - 1, y, Tile.water());
            applyOverworldTile(x + 1, y, Tile.water());
        }
        for (let y = startY; y <= endY; y++) {
            applyOverworldTile(x, y, Tile.bridge('vertical'));
        }
        return true;
    }

    function hasBridgeNearHorizontalRun(startX, endX, y) {
        for (let yy = y - 1; yy <= y + 1; yy++) {
            for (let x = startX - 1; x <= endX + 1; x++) {
                if (inGrid(x, yy) && grid[yy][x].kind === 'bridge') return true;
            }
        }
        return false;
    }

    function hasBridgeNearVerticalRun(x, startY, endY) {
        for (let y = startY - 1; y <= endY + 1; y++) {
            for (let xx = x - 1; xx <= x + 1; xx++) {
                if (inGrid(xx, y) && grid[y][xx].kind === 'bridge') return true;
            }
        }
        return false;
    }

    function addNaturalBridgeCandidates() {
        for (let y = 2; y < Game.config.SCREEN_HEIGHT - 2; y++) {
            let runStart = null;
            for (let x = 1; x < Game.config.SCREEN_WIDTH - 1; x++) {
                const kind = grid[y][x].kind;
                if (kind === 'water') {
                    if (runStart === null) runStart = x;
                } else {
                    if (runStart !== null) {
                        const runEnd = x - 1;
                        const runLength = runEnd - runStart + 1;
                        if (runLength >= 2 && runLength <= 10 &&
                            !hasBridgeNearHorizontalRun(runStart, runEnd, y) &&
                            isBridgeApproach(runStart - 1, y) && isBridgeApproach(runEnd + 1, y) &&
                            addHorizontalBridgeAcrossRun(runStart, runEnd, y)) {
                            return true;
                        }
                    }
                    runStart = null;
                }
            }
        }

        for (let x = 2; x < Game.config.SCREEN_WIDTH - 2; x++) {
            let runStart = null;
            for (let y = 1; y < Game.config.SCREEN_HEIGHT - 1; y++) {
                const kind = grid[y][x].kind;
                if (kind === 'water') {
                    if (runStart === null) runStart = y;
                } else {
                    if (runStart !== null) {
                        const runEnd = y - 1;
                        const runLength = runEnd - runStart + 1;
                        if (runLength >= 2 && runLength <= 10 &&
                            !hasBridgeNearVerticalRun(x, runStart, runEnd) &&
                            isBridgeApproach(x, runStart - 1) && isBridgeApproach(x, runEnd + 1) &&
                            addVerticalBridgeAcrossRun(x, runStart, runEnd)) {
                            return true;
                        }
                    }
                    runStart = null;
                }
            }
        }

        return false;
    }

    function addFallbackBridge() {
        for (let y = 2; y < Game.config.SCREEN_HEIGHT - 2; y++) {
            let runStart = null;
            for (let x = 1; x < Game.config.SCREEN_WIDTH - 1; x++) {
                const kind = grid[y][x].kind;
                if (kind === 'water') {
                    if (runStart === null) runStart = x;
                } else {
                    if (runStart !== null && isBridgeApproach(runStart - 1, y) && isBridgeApproach(x, y)) {
                        return addHorizontalBridgeAcrossRun(runStart, x - 1, y);
                    }
                    runStart = null;
                }
            }
        }

        for (let x = 2; x < Game.config.SCREEN_WIDTH - 2; x++) {
            let runStart = null;
            for (let y = 1; y < Game.config.SCREEN_HEIGHT - 1; y++) {
                const kind = grid[y][x].kind;
                if (kind === 'water') {
                    if (runStart === null) runStart = y;
                } else {
                    if (runStart !== null && isBridgeApproach(x, runStart - 1) && isBridgeApproach(x, y)) {
                        return addVerticalBridgeAcrossRun(x, runStart, y - 1);
                    }
                    runStart = null;
                }
            }
        }

        return false;
    }

    function bridgeTileHasValidSpan(x, y) {
        let startX = x;
        let endX = x;
        while (inGrid(startX - 1, y) && grid[y][startX - 1].kind === 'bridge') startX--;
        while (inGrid(endX + 1, y) && grid[y][endX + 1].kind === 'bridge') endX++;

        if (endX > startX && isBridgeApproach(startX - 1, y) && isBridgeApproach(endX + 1, y)) {
            let waterOnBothSides = true;
            for (let bx = startX; bx <= endX; bx++) {
                if (!isWaterLike(bx, y - 1) || !isWaterLike(bx, y + 1)) {
                    waterOnBothSides = false;
                    break;
                }
            }
            if (waterOnBothSides) return true;
        }

        let startY = y;
        let endY = y;
        while (inGrid(x, startY - 1) && grid[startY - 1][x].kind === 'bridge') startY--;
        while (inGrid(x, endY + 1) && grid[endY + 1][x].kind === 'bridge') endY++;

        if (endY > startY && isBridgeApproach(x, startY - 1) && isBridgeApproach(x, endY + 1)) {
            let waterOnBothSides = true;
            for (let by = startY; by <= endY; by++) {
                if (!isWaterLike(x - 1, by) || !isWaterLike(x + 1, by)) {
                    waterOnBothSides = false;
                    break;
                }
            }
            if (waterOnBothSides) return true;
        }

        return false;
    }

    function pruneInvalidBridges() {
        const toWater = [];

        for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
            for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                if (grid[y][x].kind === 'bridge' && !bridgeTileHasValidSpan(x, y)) {
                    toWater.push({x, y});
                }
            }
        }

        for (let i = 0; i < toWater.length; i++) {
            applyOverworldTile(toWater[i].x, toWater[i].y, Tile.water());
        }
    }

    function pruneWideBridgeComponents() {
        const visited = new Set();
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

        for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
            for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                const key = x + ',' + y;
                if (visited.has(key) || grid[y][x].kind !== 'bridge') continue;

                const stack = [{x, y}];
                const cells = [];
                visited.add(key);

                while (stack.length > 0) {
                    const current = stack.pop();
                    cells.push(current);

                    for (let i = 0; i < dirs.length; i++) {
                        const nx = current.x + dirs[i][0];
                        const ny = current.y + dirs[i][1];
                        const nkey = nx + ',' + ny;
                        if (!inGrid(nx, ny) || visited.has(nkey)) continue;
                        if (grid[ny][nx].kind !== 'bridge') continue;
                        visited.add(nkey);
                        stack.push({x: nx, y: ny});
                    }
                }

                const xs = cells.map(cell => cell.x);
                const ys = cells.map(cell => cell.y);
                const width = Math.max.apply(null, xs) - Math.min.apply(null, xs) + 1;
                const height = Math.max.apply(null, ys) - Math.min.apply(null, ys) + 1;

                if ((width > 1 && height > 1) || (width === 1 && height === 1)) {
                    for (let i = 0; i < cells.length; i++) {
                        applyOverworldTile(cells[i].x, cells[i].y, Tile.water());
                    }
                }
            }
        }
    }

    function addOverworldBridges() {
        addNaturalBridgeCandidates();
        pruneInvalidBridges();
        pruneWideBridgeComponents();
        cleanupTinyWater();
    }

    function canBecomeShorelineSand(tile) {
        return Tile.isGrass(tile);
    }

    function isGrassLikeTile(tile) {
        return Tile.isGrass(tile);
    }

    function applyShorelineSand() {
        const candidates = new Set();
        const toSand = [];
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < gridWidth(grid); x++) {
                const tile = grid[y][x];
                if (!canBecomeShorelineSand(tile)) continue;

                let waterBorders = 0;
                for (let i = 0; i < dirs.length; i++) {
                    if (isWaterLike(x + dirs[i][0], y + dirs[i][1])) waterBorders++;
                }

                if (waterBorders > 0) toSand.push({x, y, waterBorders});
            }
        }

        for (let i = 0; i < toSand.length; i++) {
            candidates.add(toSand[i].x + ',' + toSand[i].y);
        }

        const smoothedSand = toSand.filter(function(cell) {
            let candidateNeighbors = 0;

            for (let i = 0; i < dirs.length; i++) {
                if (candidates.has((cell.x + dirs[i][0]) + ',' + (cell.y + dirs[i][1]))) {
                    candidateNeighbors++;
                }
            }

            return cell.waterBorders > 1 || candidateNeighbors > 1;
        });

        for (let i = 0; i < smoothedSand.length; i++) {
            applyOverworldTile(smoothedSand[i].x, smoothedSand[i].y, Tile.sand());
        }
    }

    /**
     * Each tile's walking distance (Manhattan) to the nearest tile for
     * which isSource(tile) is true, up to cap: one breadth-first pass from
     * every source at once, in place of searching the sources from every
     * tile. Read it at y * width + x. Farther than cap (or no source) reads cap + 1.
     */
    function distanceField(isSource, cap) {
        const w = gridWidth(grid), h = gridHeight(grid), n = w * h;
        const dist = new Uint8Array(n).fill(cap + 1);
        const queue = new Int32Array(n);
        let head = 0, tail = 0;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (isSource(grid[y][x])) { dist[y * w + x] = 0; queue[tail++] = y * w + x; }
            }
        }
        while (head < tail) {
            const i = queue[head++], next = dist[i] + 1;
            if (next > cap) continue;
            const x = i % w;
            if (x > 0 && dist[i - 1] > next) { dist[i - 1] = next; queue[tail++] = i - 1; }
            if (x < w - 1 && dist[i + 1] > next) { dist[i + 1] = next; queue[tail++] = i + 1; }
            if (i >= w && dist[i - w] > next) { dist[i - w] = next; queue[tail++] = i - w; }
            if (i + w < n && dist[i + w] > next) { dist[i + w] = next; queue[tail++] = i + w; }
        }
        return dist;
    }

    function applyGrassTones() {
        // (Fields first: the tiles toned here are grass, never a source.)
        const w = gridWidth(grid);
        const forest = distanceField(tile => tile.kind === 'tree', 8);
        const shore = distanceField(tile => tile.kind === 'sand' || Tile.isWater(tile), 8);

        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < w; x++) {
                if (!isGrassLikeTile(grid[y][x])) continue;

                const forestDistance = forest[y * w + x];
                const shoreDistance = shore[y * w + x];

                if (forestDistance <= 2 && shoreDistance > 1) {
                    applyOverworldTile(x, y, Tile.darkGrass());
                } else if (shoreDistance <= 2 || forestDistance >= 5) {
                    applyOverworldTile(x, y, Tile.lightGrass());
                } else {
                    applyOverworldTile(x, y, Tile.grass());
                }
            }
        }
    }

    function isWaterToneSource(tile) {
        return !Tile.isWater(tile) && tile.kind !== 'bridge';
    }

    function addOceanKelp(tile, section, x, y) {
        if (tile.kind !== 'ocean' || tile.shoreDistance < 4 || tile.walkable || tile.features) return;
        const wx = overworldWorldX(section, x), wy = overworldWorldY(section, y);
        // A continuous field makes beds across screen edges. Individual tufts
        // break up their margins, and the beds thin out farther offshore.
        const bed = overworldField(wx * 4, wy * 4, 916) + (seededUnit(wx, wy, 917) - 0.5) * 0.16;
        const edge = 0.57 + Math.max(0, tile.shoreDistance - 6) * 0.018;
        if (bed < edge) return;
        tile.features = ['weeds'];   // The weeds layer in ocean water draws kelp.
        if (bed < edge + 0.12) tile.weedsThin = true;
    }

    // Kelp on an overworld screen from a save (made before kelp, or without
    // the shore distances): measured again where it's missing.
    function restoreOceanKelp(section) {
        const w = gridWidth(grid);
        let land = null;
        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < w; x++) {
                const tile = grid[y][x];
                if (tile.kind !== 'ocean') continue;
                if (tile.shoreDistance === undefined) {
                    land ??= distanceField(isWaterToneSource, 14);
                    tile.shoreDistance = land[y * w + x];
                }
                addOceanKelp(tile, section, x, y);
            }
        }
    }

    function applyWaterTones() {
        // (The field first: the tiles toned here are water, never a source.)
        const w = gridWidth(grid);
        const land = distanceField(isWaterToneSource, 14);

        for (let y = 0; y < gridHeight(grid); y++) {
            for (let x = 0; x < w; x++) {
                const kind = grid[y][x].kind;
                if (!Tile.isWater(grid[y][x])) continue;

                const shoreDistance = land[y * w + x];
                if (kind === 'ocean') {
                    if (shoreDistance <= 1) {
                        applyOverworldTile(x, y, Tile.shallowOcean());
                    } else if (shoreDistance <= 3) {
                        applyOverworldTile(x, y, Tile.ocean());
                    } else if (shoreDistance <= 5) {
                        applyOverworldTile(x, y, Tile.midDeepOcean());
                    } else {
                        applyOverworldTile(x, y, Tile.veryDeepOcean());
                    }
                } else if (shoreDistance <= 1) {
                    applyOverworldTile(x, y, Tile.shallowWater());
                } else if (shoreDistance <= 3) {
                    applyOverworldTile(x, y, Tile.water());
                } else if (shoreDistance <= 5) {
                    applyOverworldTile(x, y, Tile.midDeepWater());
                } else {
                    applyOverworldTile(x, y, Tile.veryDeepWater());
                }
                // Keep the distance within each gameplay depth band for the water renderer.
                if (grid.place?.kind === 'overworld') {
                    const tile = grid[y][x];
                    tile.shoreDistance = shoreDistance;
                    addOceanKelp(tile, grid.place, x, y);
                }
            }
        }
    }

    function paintOcean(section) {
        const width = Game.config.SCREEN_WIDTH;
        const height = Game.config.SCREEN_HEIGHT;

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const worldX = overworldWorldX(section, x);
                const worldY = overworldWorldY(section, y);

                const eastCoast = 92 + Math.round(Math.sin(worldY * 0.12) * 7) +
                    Math.round(Math.sin(worldY * 0.035 + 2.3) * 11);
                const southCoast = 72 + Math.round(Math.sin(worldX * 0.11 + 1.1) * 5) +
                    Math.round(Math.sin(worldX * 0.045) * 9);
                const inlandSeaCenterX = -72;
                const inlandSeaCenterY = -44;
                const inlandSea = ((worldX - inlandSeaCenterX) * (worldX - inlandSeaCenterX)) / (24 * 24) +
                    ((worldY - inlandSeaCenterY) * (worldY - inlandSeaCenterY)) / (17 * 17);

                if (worldX > eastCoast || worldY > southCoast || inlandSea < 1) {
                    applyOverworldTile(x, y, Tile.ocean());
                }
            }
        }
    }

    // --- Screen seams ---
    // Two screens meet along a seam: each border tile faces one on the next
    // screen. Those pairs must agree, so stepping across never lands you in a
    // tree or rock you couldn't see: both blocked (tree or rock) or both open.
    // Where only one side is blocked, the seam either adds a match on the other
    // side or clears it, decided by the pair's place in the world, so both
    // screens reach the same answer whichever is generated first. Water, bridges
    // and entrances are never changed (a tree or rock facing one is cleared), and
    // corner tiles are always cleared, so the two seams through a corner agree.
    const SEAM_ADD_CHANCE = 0.5;

    /** A border tile, for the seam: 'tree', 'rock', 'open' (plain land) or 'fixed'. */
    function seamKind(tile) {
        if (!tile) return 'fixed';
        if (tile.kind === 'tree') return 'tree';
        if (tile.kind === 'rock') return 'rock';
        if (Tile.isGrass(tile) || tile.kind === 'sand') return 'open';
        return 'fixed';
    }

    // A border is kept as a string with a letter a tile, the first of its
    // seamKind: one of these is kept for every screen ever generated.
    const SEAM_KINDS = {t: 'tree', r: 'rock', o: 'open', f: 'fixed'};

    function readSeamEdges(grid) {
        const w = gridWidth(grid), h = gridHeight(grid);
        const letter = tile => seamKind(tile)[0];
        let left = '', right = '', top = '', bottom = '';
        for (let y = 0; y < h; y++) {
            left += letter(grid[y][0]);
            right += letter(grid[y][w - 1]);
        }
        for (let x = 0; x < w; x++) {
            top += letter(grid[0][x]);
            bottom += letter(grid[h - 1][x]);
        }
        return {left, right, top, bottom};
    }

    // The recorded borders (see naturalSeamEdges), by section key, for the
    // world's seed: emptied when the seed changes, so a new world never reuses one.
    function seamEdgeCache() {
        const seed = Game.world.overworldSeed || 1;
        if (seed !== seamEdgesSeed) {
            seamEdges = {};
            seamEdgesSeed = seed;
        }
        return seamEdges;
    }

    /**
     * A screen's border as generated, before its seams were matched. Screens not
     * visited yet are generated in the background (generation follows the seed,
     * so it's the same screen the player will find), leaving the live world as it was.
     */
    function naturalSeamEdges(section) {
        const cache = seamEdgeCache();
        const key = overworldSectionKey(section);
        if (!cache[key]) cache[key] = readSeamEdges(buildSection(section).grid);
        return cache[key];
    }

    /** What a border tile becomes, facing `theirs` across the seam (u: the pair's 0-1 roll). */
    function seamOutcome(mine, theirs, u) {
        const mineBlocked = mine === 'tree' || mine === 'rock';
        const theirsBlocked = theirs === 'tree' || theirs === 'rock';
        if (mineBlocked === theirsBlocked) return mine;                // already agree
        if (mine === 'fixed' || theirs === 'fixed') return mineBlocked ? 'open' : mine;
        if (u < SEAM_ADD_CHANCE) return mineBlocked ? mine : theirs;   // add the match
        return mineBlocked ? 'open' : mine;                            // clear it
    }

    /**
     * Match the grid's borders (screen `section`, just generated) to its
     * neighbours'. Records this screen's natural border first.
     */
    function matchOverworldSeams(section) {
        const w = gridWidth(grid), h = gridHeight(grid);
        const natural = readSeamEdges(grid);
        seamEdgeCache()[overworldSectionKey(section)] = natural;

        const set = (x, y, kind) => {
            if (seamKind(grid[y][x]) === kind) return;
            grid[y][x] = kind === 'tree' ? Tile.tree() : kind === 'rock' ? Tile.rock() : Tile.grass();
        };
        const sx = section.x, sy = section.y;
        const left = naturalSeamEdges({x: sx - 1, y: sy}), right = naturalSeamEdges({x: sx + 1, y: sy});
        const top = naturalSeamEdges({x: sx, y: sy - 1}), bottom = naturalSeamEdges({x: sx, y: sy + 1});
        // Each pair's roll comes from the world position of the seam itself.
        const rollX = (worldX, worldY) => seededUnit(worldX, worldY, 911);
        const rollY = (worldX, worldY) => seededUnit(worldX, worldY, 913);
        for (let y = 1; y < h - 1; y++) {
            const wy = overworldWorldY(section, y);
            set(0, y, seamOutcome(SEAM_KINDS[natural.left[y]], SEAM_KINDS[left.right[y]], rollX(overworldWorldX(section, 0), wy)));
            set(w - 1, y, seamOutcome(SEAM_KINDS[natural.right[y]], SEAM_KINDS[right.left[y]], rollX(overworldWorldX({x: sx + 1, y: sy}, 0), wy)));
        }
        for (let x = 1; x < w - 1; x++) {
            const wx = overworldWorldX(section, x);
            set(x, 0, seamOutcome(SEAM_KINDS[natural.top[x]], SEAM_KINDS[top.bottom[x]], rollY(wx, overworldWorldY(section, 0))));
            set(x, h - 1, seamOutcome(SEAM_KINDS[natural.bottom[x]], SEAM_KINDS[bottom.top[x]], rollY(wx, overworldWorldY({x: sx, y: sy + 1}, 0))));
        }
        for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
            const kind = seamKind(grid[y][x]);
            if (kind === 'tree' || kind === 'rock') set(x, y, 'open');
        }
    }

    /**
     * Screen `section` of the overworld as the seed makes it, before its seams
     * are matched: {grid, entrance} (entrance: its dungeon's, or null).
     * Changes nothing in the world.
     */
    function buildSection(section) {
        const built = [];
        // Where this grid is in the world: trees use it to
        // know which tree they are (see Game.Foliage).
        built.place = {kind: 'overworld', x: section.x, y: section.y};
        return withGrid(built, () => {
            const entrance = paintSection(section);
            return {grid: built, entrance};
        });
    }

    function paintSection(section) {
        for (let y = 0; y < Game.config.SCREEN_HEIGHT; y++) {
            grid[y] = [];
            for (let x = 0; x < Game.config.SCREEN_WIDTH; x++) {
                const grassNoise = overworldField(overworldWorldX(section, x), overworldWorldY(section, y), 9);
                if (grassNoise < 0.22) {
                    grid[y][x] = Tile.darkGrass();
                } else if (grassNoise > 0.78) {
                    grid[y][x] = Tile.lightGrass();
                } else {
                    grid[y][x] = Tile.grass();
                }
            }
        }

        paintOcean(section);
        paintRegionalWater(section);
        paintRegionalOverworldTerrain(section);

        if (overworldRandom(section, 71) > 0.55) {
            const lakeX = overworldRange(section, 72, 4, Game.config.SCREEN_WIDTH - 5);
            const lakeY = overworldRange(section, 73, 3, Game.config.SCREEN_HEIGHT - 4);
            growOverworldPatch(
                section,
                [
                    {x: lakeX, y: lakeY},
                    {x: lakeX + 1, y: lakeY},
                    {x: lakeX, y: lakeY + 1},
                    {x: lakeX - 1, y: lakeY}
                ],
                Tile.water,
                overworldRange(section, 74, 18, 46),
                76,
                {avoidWater: false, spreadCutoff: 0.05}
            );
        }

        const forestCount = overworldRange(section, 100, 1, 3);
        for (let i = 0; i < forestCount; i++) {
            const seedX = overworldRange(section, 101 + i * 10, 3, Game.config.SCREEN_WIDTH - 4);
            const seedY = overworldRange(section, 102 + i * 10, 2, Game.config.SCREEN_HEIGHT - 3);
            growOverworldPatch(
                section,
                [
                    {x: seedX, y: seedY},
                    {x: seedX + overworldRange(section, 103 + i * 10, -1, 1), y: seedY + 1}
                ],
                Tile.tree,
                overworldRange(section, 104 + i * 10, 8, 20),
                105 + i * 10,
                {avoidWater: true, spreadCutoff: 0.1}
            );
        }

        const ridgeCount = overworldRange(section, 160, 0, 2);
        for (let i = 0; i < ridgeCount; i++) {
            const startX = overworldRange(section, 161 + i * 10, 2, Game.config.SCREEN_WIDTH - 8);
            const startY = overworldRange(section, 162 + i * 10, 2, Game.config.SCREEN_HEIGHT - 7);
            growOverworldPatch(
                section,
                [{x: startX, y: startY}, {x: startX + 1, y: startY}],
                Tile.rock,
                overworldRange(section, 163 + i * 10, 3, 8),
                165 + i * 10,
                {avoidWater: true}
            );
        }

        carveOverworldTrails(section);
        cleanupTinyWater();
        addOverworldBridges();
        applyShorelineSand();
        applyGrassTones();
        applyWaterTones();
        if (section.x === 0 && section.y === 0) return null;
        return placeDungeonEntranceForSection(section);
    }

    const MIN_START_LAND_TILES = 60;

    /**
     * Walkable tiles reachable from (sx, sy) in the grid, and whether that
     * area reaches a section edge (so the player can travel on).
     */
    function startAreaReach(sx, sy) {
        const width = gridWidth(grid);
        const height = gridHeight(grid);
        const seen = new Set([sx + ',' + sy]);
        const queue = [{x: sx, y: sy}];
        let touchesEdge = false;

        while (queue.length > 0) {
            const cell = queue.shift();
            if (cell.x === 0 || cell.y === 0 || cell.x === width - 1 || cell.y === height - 1) touchesEdge = true;
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (let i = 0; i < dirs.length; i++) {
                const nx = cell.x + dirs[i][0];
                const ny = cell.y + dirs[i][1];
                const key = nx + ',' + ny;
                if (seen.has(key) || !inGrid(nx, ny) || !grid[ny][nx].walkable) continue;
                seen.add(key);
                queue.push({x: nx, y: ny});
            }
        }
        return {size: seen.size, touchesEdge};
    }

    function startAreaIsPlayable(spawn) {
        const reach = startAreaReach(spawn.x, spawn.y);
        return reach.touchesEdge && reach.size >= MIN_START_LAND_TILES;
    }

    // Last resort: lay a straight path (bridge over water, grass otherwise) from
    // the spawn to the nearest section edge.
    function carveStartEscapePath(spawn) {
        const width = Game.config.SCREEN_WIDTH;
        const height = Game.config.SCREEN_HEIGHT;
        const options = [
            {dx: -1, dy: 0, distance: spawn.x},
            {dx: 1, dy: 0, distance: width - 1 - spawn.x},
            {dx: 0, dy: 1, distance: height - 1 - spawn.y}
        ].sort((a, b) => a.distance - b.distance);
        const dir = options[0];

        for (let step = 1; step <= dir.distance; step++) {
            const x = spawn.x + dir.dx * step;
            const y = spawn.y + dir.dy * step;
            const tile = grid[y][x];
            if (tile.walkable) continue;
            const isWater = Tile.isWater(tile);
            applyOverworldTile(x, y, isWater ? Tile.bridge(dir.dy ? 'vertical' : 'horizontal') : Tile.grass());
        }
    }

    /**
     * The world's start screen, for its seed: {grid, spawn, entrance,
     * playable}. playable is false if the start is cut off (an island in a
     * lake, say). Game.Areas.newOverworld chooses a playable start with a
     * natural shoreline near the cottage.
     */
    function generateStart() {
        const start = buildStartSection();
        start.playable = withGrid(start.grid, () => startAreaIsPlayable(start.spawn));
        return start;
    }

    /** The start screen, seams matched: {grid, spawn, entrance}. */
    function buildStartSection() {
        const section = { x: 0, y: 0 };
        const built = buildSection(section);
        const entrance = { x: Math.floor(Game.config.SCREEN_WIDTH / 2), y: 4 };
        const spawn = { x: entrance.x, y: Game.config.SCREEN_HEIGHT - 4 };

        withGrid(built.grid, () => {
            for (let y = entrance.y + 1; y <= spawn.y; y++) {
                applyOverworldTile(entrance.x, y, Tile.grass());
            }
            placeCaveMouth(entrance.x, entrance.y);
            matchOverworldSeams(section);
        });
        return {grid: built.grid, spawn, entrance};
    }

    // Passes on a grid (an overworld screen, or a forest or shore chunk).
    const onGrid = work => (target, ...args) => withGrid(target, () => work(...args));

    return {
        generateStart,
        stampCaveMouth,
        /** Screen `section` as the seed makes it: {grid, entrance}. Changes nothing in the world. */
        generateOverworldSection: buildSection,
        overworldSectionKey,
        /**
         * Work out screen `section`'s natural border (what matching a
         * neighbour's seams needs) ahead of time. Returns false if it was
         * already known (nothing done).
         */
        warmSeamEdges(section) {
            if (seamEdgeCache()[overworldSectionKey(section)]) return false;
            naturalSeamEdges(section);
            return true;
        },
        dungeonIdForSection,
        sectionHasDungeon,
        /** matchOverworldSeams(grid, section): match screen `section`'s borders to its neighbours'. */
        matchOverworldSeams: onGrid(matchOverworldSeams),
        cleanupTinyWater: onGrid(cleanupTinyWater),
        pruneInvalidBridges: onGrid(pruneInvalidBridges),
        pruneWideBridgeComponents: onGrid(pruneWideBridgeComponents),
        applyShorelineSand: onGrid(applyShorelineSand),
        applyGrassTones: onGrid(applyGrassTones),
        applyWaterTones: onGrid(applyWaterTones),
        restoreOceanKelp: onGrid(restoreOceanKelp),
        seamKind,
        seamOutcome,
        MIN_START_LAND_TILES,
        validBridge: onGrid(bridgeTileHasValidSpan),
        startAreaReach: onGrid(startAreaReach),
        startAreaIsPlayable: onGrid(startAreaIsPlayable),
        carveStartEscapePath: onGrid(carveStartEscapePath)
    };
})();
