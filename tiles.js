/** =========================
 *  Tiles and rooms: what a map is made of
 *  ========================= */

// --- Enhanced Tile Constructor ---
function Tile(walkable, opaque, color, glyph, special) {
    this.walkable = walkable;
    this.opaque = opaque;
    this.color = color || [128, 128, 128];
    this.glyph = glyph === undefined ? '?' : glyph;
    this.special = special || null; // For special tile properties
}

Tile.wall = function() {
    return new Tile(false, true, [100, 100, 100], '#');
};

Tile.floor = function() {
    return new Tile(true, false, [50, 50, 50], '.');
};

Tile.stairs = function() {
    return new Tile(true, false, [50, 50, 50], '>', 'downStairs');
};

Tile.upStairs = function() {
    return new Tile(true, false, [50, 50, 50], '<', 'dungeonExit');
};

Tile.grass = function() {
    return new Tile(true, false, [38, 130, 55], '');
};

Tile.lightGrass = function() {
    return new Tile(true, false, [52, 155, 68], '', 'grass');
};

Tile.darkGrass = function() {
    return new Tile(true, false, [28, 105, 45], '', 'grass');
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

Tile.bridge = function() {
    return new Tile(true, false, [126, 82, 42], '=', 'bridge');
};

// New special tiles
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

Tile.specialFloor = function(color) {
    return new Tile(true, false, color, '.', 'special');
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
