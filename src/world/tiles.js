/** =========================
 *  Tiles and rooms: what a map is made of
 *  ========================= */

(function() {
    'use strict';

    // A tile's kind says what it is ('grass', 'tree', 'water', 'downStairs'...);
    // every tile has one. Its colour and glyph are only how it looks: code that
    // asks what a tile is should go by kind (or Tile.isWater, Tile.isGrass),
    // never by colour.
    function Tile(walkable, opaque, color, glyph, kind) {
        this.walkable = walkable;
        this.opaque = opaque;
        this.color = color || [128, 128, 128];
        this.glyph = glyph === undefined ? '?' : glyph;
        this.kind = kind;
    }

    // --- Shared tiles ---
    //
    // A map is mostly the same few tiles over and over: a whole world has
    // a few hundred that differ in any way. Once a grid is made, each of its
    // tiles is swapped for the one shared, frozen tile just like it
    // (shareGrid), so a screen is 425 references to those, not 425 tiles of
    // its own (about 2 KB rather than 60). A shared tile can't be changed:
    // to change a tile on a map, put a new one in its place (grid[y][x] =
    // Tile.grass()), as the game always has. Making a grid, tiles are new
    // and can be changed freely until it's shared.
    const sharedTiles = new Map();

    function keyPart(value) {
        if (Array.isArray(value)) return '[' + value.map(keyPart).join(',') + ']';
        if (value && typeof value === 'object') return JSON.stringify(value);
        return typeof value + ':' + value;
    }

    /** The shared, frozen tile just like `tile` (it, frozen, if it's the first like it). */
    Tile.shared = function(tile) {
        if (!tile || Object.isFrozen(tile)) return tile;
        let key = '';
        for (const field in tile) key += field + '=' + keyPart(tile[field]) + ';';
        let shared = sharedTiles.get(key);
        if (!shared) {
            for (const field in tile) if (Array.isArray(tile[field])) Object.freeze(tile[field]);
            shared = Object.freeze(tile);
            sharedTiles.set(key, shared);
        }
        return shared;
    };

    /** Swap every tile of `grid` for its shared tile (see Tile.shared). Returns the grid. */
    Tile.shareGrid = function(grid) {
        if (!Array.isArray(grid)) return grid;
        for (const row of grid) {
            for (let x = 0; x < row.length; x++) row[x] = Tile.shared(row[x]);
        }
        return grid;
    };

    /** Whether `tile` is water of any kind: a lake or river, or the ocean. */
    Tile.isWater = function(tile) {
        return !!tile && (tile.kind === 'water' || tile.kind === 'ocean');
    };

    /**
     * Whether `tile` is frozen over now: lake or river water outdoors with
     * ice on it (see Game.Ice). The ocean never freezes. The tile stays
     * water underneath, so fishing still finds it.
     */
    Tile.isIce = function(tile) {
        return Game.Ice.onTile(tile) > 0;
    };

    /**
     * Whether `tile` can be stood on now: walkable ground, or ice thick
     * enough to hold you (Game.Ice.HOLD), but not a rock frozen into it.
     */
    Tile.canWalk = function(tile) {
        if (!tile) return false;
        if (tile.walkable) return true;
        return Game.Ice.onTile(tile) >= Game.Ice.HOLD && !(tile.features && tile.features.includes('rock'));
    };

    /** Whether `tile` is grass of any shade. */
    Tile.isGrass = function(tile) {
        return !!tile && (tile.kind === 'grass' || tile.kind === 'lightGrass' || tile.kind === 'darkGrass');
    };

    Tile.cottageYard = function(grid, x, y) {
        const tile = grid[y][x];
        if (!(Tile.isGrass(tile) || tile.kind === 'sand') || tile.features) return null;
        const cottageCell = (col, row) => {
            const neighbor = grid[row]?.[col];
            return neighbor?.sprite === 'starterCottage' ? neighbor.cell : -1;
        };
        const above = cottageCell(x,y-1);
        const approach = cottageCell(x,y-2) === 7 && cottageCell(x,y-1) < 0;
        const woodpile = cottageCell(x+1,y) === 6;
        const border = above === 6 || above === 8 || cottageCell(x-1,y) === 5;
        if (above === 7 || approach) return approach ? 'approach' : 'doorstep';
        if (woodpile) return 'woodpile';
        if (border) return above === 8 ? 'rightBorder' : 'border';
        return null;
    };

    Tile.wall = function() {
        return new Tile(false, true, [100, 100, 100], '#', 'wall');
    };

    Tile.floor = function() {
        return new Tile(true, false, [50, 50, 50], '.', 'floor');
    };

    Tile.stairs = function() {
        return new Tile(true, false, [50, 50, 50], '>', 'downStairs');
    };

    Tile.upStairs = function() {
        return new Tile(true, false, [50, 50, 50], '<', 'dungeonExit');
    };

    Tile.grass = function() {
        return new Tile(true, false, [38, 130, 55], '', 'grass');
    };

    Tile.lightGrass = function() {
        return new Tile(true, false, [52, 155, 68], '', 'lightGrass');
    };

    Tile.darkGrass = function() {
        return new Tile(true, false, [28, 105, 45], '', 'darkGrass');
    };

    Tile.tree = function() {
        return new Tile(false, true, [18, 82, 35], 'T', 'tree');
    };

    Tile.rock = function() {
        return new Tile(false, true, [105, 105, 95], 'o', 'rock');
    };

    Tile.sand = function() {
        return new Tile(true, false, [194, 178, 128], '', 'sand');
    };

    Tile.dungeonEntrance = function() {
        return new Tile(true, false, [0, 0, 0], '', 'dungeonEntrance');
    };

    Tile.bridge = function(direction = 'horizontal') {
        const tile = new Tile(true, false, [126, 82, 42], '=', 'bridge');
        tile.sprite = direction === 'vertical' ? 'bridgeVertical' : 'bridge';
        return tile;
    };

    // Water: lakes and rivers, and the ocean, in tones by depth
    Tile.water = function() {
        return new Tile(false, false, [30, 100, 200], '~', 'water');
    };

    Tile.waterTone = function(color, walkable) {
        return new Tile(walkable === true, false, color, '~', 'water');
    };

    Tile.shallowWater = function() {
        return Tile.waterTone([62, 156, 224], true);
    };

    Tile.deepWater = function() {
        return Tile.waterTone([18, 72, 160]);
    };

    Tile.midDeepWater = function() {
        return Tile.waterTone([12, 56, 140]);
    };

    Tile.veryDeepWater = function() {
        return Tile.waterTone([6, 34, 105]);
    };

    Tile.ocean = function() {
        return new Tile(false, false, [26, 108, 184], '~', 'ocean');
    };

    Tile.oceanTone = function(color, walkable) {
        return new Tile(walkable === true, false, color, '~', 'ocean');
    };

    Tile.shallowOcean = function() {
        return Tile.oceanTone([56, 162, 210], true);
    };

    Tile.deepOcean = function() {
        return Tile.oceanTone([8, 42, 118]);
    };

    Tile.midDeepOcean = function() {
        return Tile.oceanTone([10, 64, 128]);
    };

    Tile.veryDeepOcean = function() {
        return Tile.oceanTone([4, 42, 96]);
    };

    Tile.lava = function() {
        return new Tile(false, false, [255, 100, 30], '~', 'lava');
    };

    Tile.pillar = function() {
        return new Tile(false, true, [120, 120, 120], 'O', 'pillar');
    };

    Tile.door = function() {
        return new Tile(true, false, [139, 69, 19], '+', 'door');
    };

    // Floor in a colour of its own (special rooms, hazards, shrines).
    Tile.specialFloor = function(color) {
        return new Tile(true, false, color, '.', 'floor');
    };

    // --- Enhanced Room Constructor ---
    function Room(x, y, w, h, type) {
        this.x = x;
        this.y = y;
        this.width = w;
        this.height = h;
        this.type = type || 'normal';
        this.connected = false;
        this.features = [];
    }

    Room.prototype.centerX = function() {
        return this.x + Math.floor(this.width / 2);
    };

    Room.prototype.centerY = function() {
        return this.y + Math.floor(this.height / 2);
    };

    Room.prototype.intersects = function(other, buffer = 0) {
        return !(this.x + this.width + buffer <= other.x ||
                 other.x + other.width + buffer <= this.x ||
                 this.y + this.height + buffer <= other.y ||
                 other.y + other.height + buffer <= this.y);
    };

    Room.prototype.getArea = function() {
        return this.width * this.height;
    };

    Room.prototype.addFeature = function(feature) {
        this.features.push(feature);
    };

    Game.Tile = Tile;
    Game.Room = Room;
})();
