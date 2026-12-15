/** =========================
 *  Visual Effects Integration
 *  Visual reactions to gameplay events (the effects update with the main loop)
 *  ========================= */

// Visual reactions to gameplay events
Game.Events.on('combat.damage', function(event) {
    if (!event.position) return;

    if (event.isCritical) {
        Game.VFX.critical(event.position.x, event.position.y, event.amount);
        Game.VFX.shake(6, 200);
    } else {
        Game.VFX.damage(event.position.x, event.position.y, event.amount);
        if (event.source !== 'bomb') {
            Game.VFX.shake(3, 150);
        }
    }
});

Game.Events.on('player.death', function() {
    Game.VFX.shake(12, 800);
});

Game.Events.on('progression.xpAwarded', function(event) {
    if (event.position) {
        Game.VFX.xp(event.position.x, event.position.y, event.amount);
    }
});

Game.Events.on('player.healed', function(event) {
    // Sleep heals a point at a time as the clock runs; the health meter
    // rising shows it, so no floating numbers.
    if (event.position && event.amount > 0 && event.source !== 'sleep') {
        Game.VFX.heal(event.position.x, event.position.y, event.amount);
    }
});

Game.Events.on('player.levelUp', function() {
    Game.VFX.shake(4, 300);
});

Game.Events.on('item.permanentBoostApplied', function(event) {
    const shakes = {
        vision: [3, 200],
        health: [2, 150],
        strength: [4, 250]
    };
    const shake = shakes[event.boostType] || [3, 200];

    if (event.boostType === 'health' && event.position && event.amount) {
        Game.VFX.heal(event.position.x, event.position.y, event.amount);
    }
    Game.VFX.shake(shake[0], shake[1]);
});

Game.Events.on('item.bombUsed', function(event) {
    const radius = event.radius || 1;
    if (event.position) Game.VFX.explosion(event.position.x, event.position.y, radius);
    Game.VFX.shake(8 + radius * 2, 400 + radius * 100);
});

Game.Events.on('item.goldPickedUp', function(event) {
    if (event.position) {
        Game.VFX.gold(event.position.x, event.position.y, event.amount);
    }
});

Game.Events.on('item.pickedUp', function(event) {
    if (event.rarity === 'epic') {
        Game.VFX.shake(2, 100);
    } else if (event.rarity === 'rare') {
        Game.VFX.shake(1, 50);
    }
});

// Rare items glow while they're on the ground: that's their 'glow'
// component (see Game.Items), drawn by the renderer.

Game.Events.on('world.descendStart', function() {
    Game.VFX.shake(6, 500);
});

Game.Events.on('world.descended', function() {
    Game.VisualEffects.clear();
});

Game.Events.on('game.resetStart', function() {
    Game.VisualEffects.clear();

    const canvas = Game.Renderer.getCanvas();
    if (canvas) {
        canvas.style.transform = 'translate(0px, 0px)';
    }
});
