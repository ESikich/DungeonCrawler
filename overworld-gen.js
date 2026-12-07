/** =========================
 *  Overworld generation: each screen of the world from shared regional
 *  noise (terrain, lakes, rivers, bridges, shores), seams that match the
 *  screens beside it, and the start area. Writes into Game.world.grid.
 *  ========================= */

Game.OverworldGen = (function() {
    'use strict';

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

    function rememberDungeonEntrance(section, entrance) {
        const id = dungeonIdForSection(section);
        if (!Game.world.dungeons[id]) {
            Game.world.dungeons[id] = {
                id: id,
                section: {x: section.x, y: section.y},
                entrance: {x: entrance.x, y: entrance.y},
                maxDepth: null
            };
        } else {
            Game.world.dungeons[id].section = {x: section.x, y: section.y};
            Game.world.dungeons[id].entrance = {x: entrance.x, y: entrance.y};
        }
        return Game.world.dungeons[id];
    }

    function findOverworldDungeonEntrance(section) {
        const preferred = {
            x: overworldRange(section, 906, 3, Game.config.DUNGEON_WIDTH - 4),
            y: overworldRange(section, 907, 3, Game.config.DUNGEON_HEIGHT - 4)
        };
        let best = null;
        let bestDistance = Infinity;

        for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1; y++) {
            for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                const tile = Game.world.grid[y][x];
                if (!tile || !tile.walkable || tile.special === 'bridge') continue;

                const distance = Math.abs(x - preferred.x) + Math.abs(y - preferred.y);
                if (distance < bestDistance) {
                    best = {x: x, y: y};
                    bestDistance = distance;
                }
            }
        }

        return best || {x: Math.floor(Game.config.DUNGEON_WIDTH / 2), y: Math.floor(Game.config.DUNGEON_HEIGHT / 2)};
    }

    function placeDungeonEntranceForSection(section) {
        if (!sectionHasDungeon(section)) return null;

        const entrance = section.x === 0 && section.y === 0
            ? { x: Math.floor(Game.config.DUNGEON_WIDTH / 2), y: 4 }
            : findOverworldDungeonEntrance(section);
        applyOverworldTile(entrance.x, entrance.y, Tile.dungeonEntrance());
        rememberDungeonEntrance(section, entrance);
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
        return section.x * Game.config.DUNGEON_WIDTH + x;
    }

    function overworldWorldY(section, y) {
        return section.y * Game.config.DUNGEON_HEIGHT + y;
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
        if (inBounds(x, y)) Game.world.grid[y][x] = tile;
    }

    function paintRegionalOverworldTerrain(section) {
        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                const tile = Game.world.grid[y][x];
                if (!tile || tile.special === 'water' || tile.special === 'ocean' || tile.special === 'bridge') continue;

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
            width: Game.config.DUNGEON_WIDTH * 8,
            height: Game.config.DUNGEON_HEIGHT * 8
        };
    }

    function regionalRiverCellSize() {
        return {
            width: Game.config.DUNGEON_WIDTH * 4,
            height: Game.config.DUNGEON_HEIGHT * 4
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
        const centerX = overworldWorldX(section, Math.floor(Game.config.DUNGEON_WIDTH / 2));
        const centerY = overworldWorldY(section, Math.floor(Game.config.DUNGEON_HEIGHT / 2));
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
        const centerX = overworldWorldX(section, Math.floor(Game.config.DUNGEON_WIDTH / 2));
        const centerY = overworldWorldY(section, Math.floor(Game.config.DUNGEON_HEIGHT / 2));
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

    function paintRegionalWater(section) {
        const basins = regionalWaterFeaturesNearSection(section);
        const rivers = regionalRiverFeaturesNearSection(section);

        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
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

            if (!inBounds(current.x, current.y) || painted.has(key)) continue;
            if (avoidWater && isWaterLike(current.x, current.y)) continue;

            applyOverworldTile(current.x, current.y, tileFactory());
            painted.add(key);

            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (let i = 0; i < dirs.length; i++) {
                const nx = current.x + dirs[i][0];
                const ny = current.y + dirs[i][1];
                if (!inBounds(nx, ny)) continue;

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
                    if (!inBounds(x, y)) continue;
                    if (Game.world.grid[y][x].special === 'water' ||
                        Game.world.grid[y][x].special === 'ocean') {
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
        const maxSteps = Game.config.DUNGEON_WIDTH * Game.config.DUNGEON_HEIGHT;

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
                if (horizontalBias && y > 1 && y < Game.config.DUNGEON_HEIGHT - 2) {
                    y += overworldNoise(section, x, y, salt + steps * 29) > 0.5 ? 1 : -1;
                } else if (!horizontalBias && x > 1 && x < Game.config.DUNGEON_WIDTH - 2) {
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

            x = Math.min(Math.max(x, 0), Game.config.DUNGEON_WIDTH - 1);
            y = Math.min(Math.max(y, 0), Game.config.DUNGEON_HEIGHT - 1);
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
                return {x: 0, y: overworldBoundaryValue(section.x, 301, 3, Game.config.DUNGEON_HEIGHT - 4)};
            case 'east':
                return {x: Game.config.DUNGEON_WIDTH - 1, y: overworldBoundaryValue(section.x + 1, 301, 3, Game.config.DUNGEON_HEIGHT - 4)};
            case 'north':
                return {x: overworldBoundaryValue(section.y, 503, 4, Game.config.DUNGEON_WIDTH - 5), y: 0};
            case 'south':
                return {x: overworldBoundaryValue(section.y + 1, 503, 4, Game.config.DUNGEON_WIDTH - 5), y: Game.config.DUNGEON_HEIGHT - 1};
        }
        return {x: Math.floor(Game.config.DUNGEON_WIDTH / 2), y: Math.floor(Game.config.DUNGEON_HEIGHT / 2)};
    }

    function carveOverworldTrails(section) {
        const hub = {
            x: overworldRange(section, 211, 7, Game.config.DUNGEON_WIDTH - 8),
            y: overworldRange(section, 212, 5, Game.config.DUNGEON_HEIGHT - 6)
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
        if (!inBounds(x, y)) return false;
        const special = Game.world.grid[y][x].special;
        return special === 'water' || special === 'ocean';
    }

    function isLandLike(x, y) {
        return inBounds(x, y) && !isWaterLike(x, y) && Game.world.grid[y][x].special !== 'bridge';
    }

    function isBridgeApproach(x, y) {
        return inBounds(x, y) &&
            Game.world.grid[y][x].walkable &&
            !isWaterLike(x, y) &&
            Game.world.grid[y][x].special !== 'bridge' &&
            Game.world.grid[y][x].special !== 'dungeonEntrance';
    }

    function cleanupTinyWater() {
        const toGrass = [];

        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                if (Game.world.grid[y][x].special !== 'water') continue;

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
                current.x === Game.config.DUNGEON_WIDTH - 1 ||
                current.y === Game.config.DUNGEON_HEIGHT - 1) {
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
        if (startX < 1 || endX > Game.config.DUNGEON_WIDTH - 2) return false;
        if (!horizontalWaterRunTouchesChunkEdge(startX, endX, y)) return false;
        if (!isBridgeApproach(startX - 1, y) || !isBridgeApproach(endX + 1, y)) return false;

        for (let x = startX; x <= endX; x++) {
            if (Game.world.grid[y][x].special !== 'water') return false;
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
        if (startY < 1 || endY > Game.config.DUNGEON_HEIGHT - 2) return false;
        if (!verticalWaterRunTouchesChunkEdge(x, startY, endY)) return false;
        if (!isBridgeApproach(x, startY - 1) || !isBridgeApproach(x, endY + 1)) return false;

        for (let y = startY; y <= endY; y++) {
            if (Game.world.grid[y][x].special !== 'water') return false;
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
            applyOverworldTile(x, y, Tile.bridge());
        }
        return true;
    }

    function hasBridgeNearHorizontalRun(startX, endX, y) {
        for (let yy = y - 1; yy <= y + 1; yy++) {
            for (let x = startX - 1; x <= endX + 1; x++) {
                if (inBounds(x, yy) && Game.world.grid[yy][x].special === 'bridge') return true;
            }
        }
        return false;
    }

    function hasBridgeNearVerticalRun(x, startY, endY) {
        for (let y = startY - 1; y <= endY + 1; y++) {
            for (let xx = x - 1; xx <= x + 1; xx++) {
                if (inBounds(xx, y) && Game.world.grid[y][xx].special === 'bridge') return true;
            }
        }
        return false;
    }

    function addNaturalBridgeCandidates() {
        for (let y = 2; y < Game.config.DUNGEON_HEIGHT - 2; y++) {
            let runStart = null;
            for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                const special = Game.world.grid[y][x].special;
                if (special === 'water') {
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

        for (let x = 2; x < Game.config.DUNGEON_WIDTH - 2; x++) {
            let runStart = null;
            for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1; y++) {
                const special = Game.world.grid[y][x].special;
                if (special === 'water') {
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
        for (let y = 2; y < Game.config.DUNGEON_HEIGHT - 2; y++) {
            let runStart = null;
            for (let x = 1; x < Game.config.DUNGEON_WIDTH - 1; x++) {
                const special = Game.world.grid[y][x].special;
                if (special === 'water') {
                    if (runStart === null) runStart = x;
                } else {
                    if (runStart !== null && isBridgeApproach(runStart - 1, y) && isBridgeApproach(x, y)) {
                        return addHorizontalBridgeAcrossRun(runStart, x - 1, y);
                    }
                    runStart = null;
                }
            }
        }

        for (let x = 2; x < Game.config.DUNGEON_WIDTH - 2; x++) {
            let runStart = null;
            for (let y = 1; y < Game.config.DUNGEON_HEIGHT - 1; y++) {
                const special = Game.world.grid[y][x].special;
                if (special === 'water') {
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
        while (inBounds(startX - 1, y) && Game.world.grid[y][startX - 1].special === 'bridge') startX--;
        while (inBounds(endX + 1, y) && Game.world.grid[y][endX + 1].special === 'bridge') endX++;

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
        while (inBounds(x, startY - 1) && Game.world.grid[startY - 1][x].special === 'bridge') startY--;
        while (inBounds(x, endY + 1) && Game.world.grid[endY + 1][x].special === 'bridge') endY++;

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

        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                if (Game.world.grid[y][x].special === 'bridge' && !bridgeTileHasValidSpan(x, y)) {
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

        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                const key = x + ',' + y;
                if (visited.has(key) || Game.world.grid[y][x].special !== 'bridge') continue;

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
                        if (!inBounds(nx, ny) || visited.has(nkey)) continue;
                        if (Game.world.grid[ny][nx].special !== 'bridge') continue;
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
        return tile.walkable && (!tile.special || tile.special === 'grass');
    }

    function isGrassLikeTile(tile) {
        return tile.walkable && (!tile.special || tile.special === 'grass');
    }

    function applyShorelineSand() {
        const candidates = new Set();
        const toSand = [];
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

        for (let y = 0; y < gridHeight(Game.world.grid); y++) {
            for (let x = 0; x < gridWidth(Game.world.grid); x++) {
                const tile = Game.world.grid[y][x];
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

    function nearestDistance(x, y, sources, maxDistance) {
        let nearest = maxDistance + 1;

        for (let i = 0; i < sources.length; i++) {
            const distance = Math.abs(x - sources[i].x) + Math.abs(y - sources[i].y);
            if (distance < nearest) nearest = distance;
            if (nearest === 1) break;
        }

        return nearest;
    }

    function applyGrassTones() {
        const forestSources = [];
        const shoreSources = [];

        for (let y = 0; y < gridHeight(Game.world.grid); y++) {
            for (let x = 0; x < gridWidth(Game.world.grid); x++) {
                const special = Game.world.grid[y][x].special;
                if (special === 'tree') forestSources.push({x, y});
                if (special === 'sand' || special === 'water' || special === 'ocean') shoreSources.push({x, y});
            }
        }

        for (let y = 0; y < gridHeight(Game.world.grid); y++) {
            for (let x = 0; x < gridWidth(Game.world.grid); x++) {
                if (!isGrassLikeTile(Game.world.grid[y][x])) continue;

                const forestDistance = nearestDistance(x, y, forestSources, 8);
                const shoreDistance = nearestDistance(x, y, shoreSources, 8);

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
        return tile.special !== 'water' && tile.special !== 'ocean' && tile.special !== 'bridge';
    }

    function applyWaterTones() {
        const landSources = [];

        for (let y = 0; y < gridHeight(Game.world.grid); y++) {
            for (let x = 0; x < gridWidth(Game.world.grid); x++) {
                if (isWaterToneSource(Game.world.grid[y][x])) {
                    landSources.push({x, y});
                }
            }
        }

        for (let y = 0; y < gridHeight(Game.world.grid); y++) {
            for (let x = 0; x < gridWidth(Game.world.grid); x++) {
                const special = Game.world.grid[y][x].special;
                if (special !== 'water' && special !== 'ocean') continue;

                const shoreDistance = nearestDistance(x, y, landSources, 6);
                if (special === 'ocean') {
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
            }
        }
    }

    function paintOcean(section) {
        const width = Game.config.DUNGEON_WIDTH;
        const height = Game.config.DUNGEON_HEIGHT;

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
        if (tile.special === 'tree') return 'tree';
        if (tile.special === 'rock') return 'rock';
        if (tile.walkable && (!tile.special || tile.special === 'grass' || tile.special === 'sand')) return 'open';
        return 'fixed';
    }

    function readSeamEdges(grid) {
        const w = gridWidth(grid), h = gridHeight(grid);
        const edges = {left: [], right: [], top: [], bottom: []};
        for (let y = 0; y < h; y++) {
            edges.left.push(seamKind(grid[y][0]));
            edges.right.push(seamKind(grid[y][w - 1]));
        }
        for (let x = 0; x < w; x++) {
            edges.top.push(seamKind(grid[0][x]));
            edges.bottom.push(seamKind(grid[h - 1][x]));
        }
        return edges;
    }

    /**
     * A screen's border as generated, before its seams were matched. Screens not
     * visited yet are generated in the background (generation follows the seed,
     * so it's the same screen the player will find), leaving the live world as it was.
     */
    /** Key for a screen's recorded border (the seed too, so a new world never reuses one). */
    function seamEdgesKey(section) {
        return (Game.world.overworldSeed || 1) + ':' + overworldSectionKey(section);
    }

    function naturalSeamEdges(section) {
        const key = seamEdgesKey(section);
        if (!Game.world.overworldEdges) Game.world.overworldEdges = {};
        if (Game.world.overworldEdges[key]) return Game.world.overworldEdges[key];

        const saved = {
            area: Game.state.area, floor: Game.state.floor,
            grid: Game.world.grid, rooms: Game.world.rooms, stairsPos: Game.world.stairsPos,
            section: Game.world.overworldSection, dungeons: Object.assign({}, Game.world.dungeons)
        };
        generateOverworldSection(section);
        const edges = readSeamEdges(Game.world.grid);
        Game.state.area = saved.area; Game.state.floor = saved.floor;
        Game.world.grid = saved.grid; Game.world.rooms = saved.rooms; Game.world.stairsPos = saved.stairsPos;
        Game.world.overworldSection = saved.section; Game.world.dungeons = saved.dungeons;

        Game.world.overworldEdges[key] = edges;
        return edges;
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
     * Match the live grid's borders (screen `section`, just generated) to its
     * neighbours'. Records this screen's natural border first.
     */
    function matchOverworldSeams(section) {
        const grid = Game.world.grid;
        const w = gridWidth(grid), h = gridHeight(grid);
        if (!Game.world.overworldEdges) Game.world.overworldEdges = {};
        const natural = readSeamEdges(grid);
        Game.world.overworldEdges[seamEdgesKey(section)] = natural;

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
            set(0, y, seamOutcome(natural.left[y], left.right[y], rollX(overworldWorldX(section, 0), wy)));
            set(w - 1, y, seamOutcome(natural.right[y], right.left[y], rollX(overworldWorldX({x: sx + 1, y: sy}, 0), wy)));
        }
        for (let x = 1; x < w - 1; x++) {
            const wx = overworldWorldX(section, x);
            set(x, 0, seamOutcome(natural.top[x], top.bottom[x], rollY(wx, overworldWorldY(section, 0))));
            set(x, h - 1, seamOutcome(natural.bottom[x], bottom.top[x], rollY(wx, overworldWorldY({x: sx, y: sy + 1}, 0))));
        }
        for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
            const kind = seamKind(grid[y][x]);
            if (kind === 'tree' || kind === 'rock') set(x, y, 'open');
        }
    }

    function generateOverworldSection(section) {
        Game.state.area = 'overworld';
        Game.state.floor = 0;
        Game.world.grid = [];
        // Where this grid is in the world (cloneGrid carries it): trees use it to
        // know which tree they are (see Game.Foliage).
        Game.world.grid.place = {kind: 'overworld', x: section.x, y: section.y};
        Game.world.rooms = [new Room(1, 1, Game.config.DUNGEON_WIDTH - 2, Game.config.DUNGEON_HEIGHT - 2, 'overworld')];
        Game.world.stairsPos = { x: null, y: null };
        Game.world.overworldSection = { x: section.x, y: section.y };

        for (let y = 0; y < Game.config.DUNGEON_HEIGHT; y++) {
            Game.world.grid[y] = [];
            for (let x = 0; x < Game.config.DUNGEON_WIDTH; x++) {
                const grassNoise = overworldField(overworldWorldX(section, x), overworldWorldY(section, y), 9);
                if (grassNoise < 0.22) {
                    Game.world.grid[y][x] = Tile.darkGrass();
                } else if (grassNoise > 0.78) {
                    Game.world.grid[y][x] = Tile.lightGrass();
                } else {
                    Game.world.grid[y][x] = Tile.grass();
                }
            }
        }

        paintOcean(section);
        paintRegionalWater(section);
        paintRegionalOverworldTerrain(section);

        const midX = Math.floor(Game.config.DUNGEON_WIDTH / 2);
        const midY = Math.floor(Game.config.DUNGEON_HEIGHT / 2);

        if (overworldRandom(section, 71) > 0.55) {
            const lakeX = overworldRange(section, 72, 4, Game.config.DUNGEON_WIDTH - 5);
            const lakeY = overworldRange(section, 73, 3, Game.config.DUNGEON_HEIGHT - 4);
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
            const seedX = overworldRange(section, 101 + i * 10, 3, Game.config.DUNGEON_WIDTH - 4);
            const seedY = overworldRange(section, 102 + i * 10, 2, Game.config.DUNGEON_HEIGHT - 3);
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
            const startX = overworldRange(section, 161 + i * 10, 2, Game.config.DUNGEON_WIDTH - 8);
            const startY = overworldRange(section, 162 + i * 10, 2, Game.config.DUNGEON_HEIGHT - 7);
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
        if (!(section.x === 0 && section.y === 0)) {
            placeDungeonEntranceForSection(section);
        }

        return { x: midX, y: midY };
    }

    const MIN_START_LAND_TILES = 60;
    const MAX_START_ATTEMPTS = 25;

    /**
     * Walkable tiles reachable from (sx, sy) in the live grid, and whether that
     * area reaches a section edge (so the player can travel on).
     */
    function startAreaReach(sx, sy) {
        const width = gridWidth(Game.world.grid);
        const height = gridHeight(Game.world.grid);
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
                if (seen.has(key) || !inBounds(nx, ny) || !Game.world.grid[ny][nx].walkable) continue;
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
        const width = Game.config.DUNGEON_WIDTH;
        const height = Game.config.DUNGEON_HEIGHT;
        const options = [
            {dx: -1, dy: 0, distance: spawn.x},
            {dx: 1, dy: 0, distance: width - 1 - spawn.x},
            {dx: 0, dy: 1, distance: height - 1 - spawn.y}
        ].sort((a, b) => a.distance - b.distance);
        const dir = options[0];

        for (let step = 1; step <= dir.distance; step++) {
            const x = spawn.x + dir.dx * step;
            const y = spawn.y + dir.dy * step;
            const tile = Game.world.grid[y][x];
            if (tile.walkable) continue;
            const isWater = tile.special === 'water' || tile.special === 'ocean';
            applyOverworldTile(x, y, isWater ? Tile.bridge() : Tile.grass());
        }
    }

    function generateOverworld() {
        for (let attempt = 1; attempt <= MAX_START_ATTEMPTS; attempt++) {
            const spawn = generateStartSection();
            if (startAreaIsPlayable(spawn)) return spawn;
            if (attempt === MAX_START_ATTEMPTS) {
                carveStartEscapePath(spawn);
                return spawn;
            }

            // The start is cut off (e.g. an island in a lake): reroll the world.
            Game.world.overworldSeed = Math.floor(Math.random() * 1000000000);
            Game.world.overworldSections = {};
            Game.world.overworldEdges = {};
            Game.world.dungeons = {};
            Game.world.forestSections = {};
            Game.world.forestPath = [];
            Game.world.outdoorEntities = {};
        }
    }

    function generateStartSection() {
        const section = { x: 0, y: 0 };
        generateOverworldSection(section);

        const entrance = { x: Math.floor(Game.config.DUNGEON_WIDTH / 2), y: 4 };
        const spawn = { x: entrance.x, y: Game.config.DUNGEON_HEIGHT - 4 };
        placeDungeonEntranceForSection(section);

        for (let y = entrance.y + 1; y <= spawn.y; y++) {
            applyOverworldTile(entrance.x, y, Tile.grass());
        }
        applyOverworldTile(entrance.x, entrance.y, Tile.dungeonEntrance());
        rememberDungeonEntrance(section, entrance);
        matchOverworldSeams(section);

        Game.world.dungeonEntrancePos = entrance;
        Game.world.overworldReturnPos = { x: entrance.x, y: entrance.y + 1 };
        Game.world.overworldGrid = Game.world.grid;
        Game.world.overworldSection = section;
        Game.world.overworldSections[overworldSectionKey(section)] = Game.world.grid;
        return spawn;
    }

    return {
        generateOverworld,
        generateOverworldSection,
        overworldSectionKey,
        dungeonIdForSection,
        sectionHasDungeon,
        rememberDungeonEntrance,
        matchOverworldSeams,
        cleanupTinyWater,
        pruneInvalidBridges,
        pruneWideBridgeComponents,
        applyShorelineSand,
        applyGrassTones,
        applyWaterTones,
        seamKind,
        seamOutcome,
        MIN_START_LAND_TILES,
        startAreaReach,
        startAreaIsPlayable,
        carveStartEscapePath
    };
})();
