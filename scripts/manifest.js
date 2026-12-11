// The game's scripts, in load order (index.html must match: see the
// smoke test). The game is plain scripts sharing the Game namespace, so a
// file can only use what loads before it.
const browserScripts = [
    'globals.js',
    'profiler.js',
    'sound-loops.js',
    'sound.js',
    'utils.js',
    'slide.js',
    'walk.js',
    'messages.js',
    'tiles.js',
    'clock.js',
    'ambience.js',
    'astro.js',
    'climate.js',
    'weather.js',
    'ecs.js',
    'effects.js',
    'overworld-gen.js',
    'dungeon-gen.js',
    'items.js',
    'item-catalog.js',
    'camp.js',
    'tiredness.js',
    'hunger.js',
    'campfire.js',
    'body-heat.js',
    'waders.js',
    'monsters.js',
    'vision.js',
    'combat.js',
    'turn.js',
    'battle.js',
    'places.js',
    'dungeons.js',
    'water-features.js',
    'fishing-rules.js',
    'tackle.js',
    'fishing.js',
    'fishing-catch.js',
    'angler.js',
    'chunks.js',
    'areas.js',
    'thunderbolts.js',
    'foliage.js',
    'foliage-art.js',
    'hud.js',
    'tree-art.js',
    'weather-view.js',
    'shadows.js',
    'camera.js',
    'renderer.js',
    'visual-effects.js',
    'visual-integration.js',
    'soundscape.js',
    'main.js',
    'screens/screens.js',
    'screens/draw.js',
    'screens/game-screens.js',
    'screens/menu-screen.js',
    'screens/settings-screen.js',
    'screens/fishing-screens.js',
    'screens/battle-screen.js',
    'mobile-controls.js',
    'devpanel.js',
    'crt-shader.js',
    'tv-noise.js'
];

// What only draws, or needs a real page (canvas, WebGL, the DOM): left out
// when the game runs headless in Node, for the tests and the simulations.
const browserOnly = new Set([
    'foliage-art.js',
    'hud.js',
    'tree-art.js',
    'weather-view.js',
    'shadows.js',
    'renderer.js',
    'visual-effects.js',
    'visual-integration.js',
    'mobile-controls.js',
    'devpanel.js',
    'crt-shader.js',
    'tv-noise.js'
]);

const smokeScripts = browserScripts.filter(file => !browserOnly.has(file));

module.exports = {
    browserScripts,
    smokeScripts
};
