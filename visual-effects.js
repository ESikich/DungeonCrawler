/** =========================
 *  Visual effects: the screen shake, floating damage numbers, colour
 *  pulses, health bars and explosions. They run on real time, once a frame
 *  (update), apart from the game's turns; visual-integration.js starts them
 *  from gameplay events.
 *  ========================= */

Game.VisualEffects = (function() {
    'use strict';
    const {parseColor} = Game.Util;
    
    // Private state
    let damageNumbers = [];
    let dungeonShakeData = null;
    let colorPulses = new Map();
    let explosions = [];
    
    function updateDamageNumbers() {
        for (let i = damageNumbers.length - 1; i >= 0; i--) {
            const num = damageNumbers[i];
            
            // Physics - runs every frame
            num.y += num.vy;
            num.vy += 0.05; // gravity
            num.x += (Math.random() - 0.5) * 0.5; // drift
            num.life--;
            
            if (num.life <= 0) {
                damageNumbers.splice(i, 1);
            }
        }
    }
    
    // Get current shake offset for renderer to use
    function getCurrentShakeOffset() {
        if (!dungeonShakeData) return { x: 0, y: 0 };
        
        const elapsed = Date.now() - dungeonShakeData.startTime;
        const progress = elapsed / dungeonShakeData.duration;
        
        if (progress >= 1) {
            dungeonShakeData = null;
            return { x: 0, y: 0 };
        }
        
        const currentIntensity = dungeonShakeData.intensity * Math.pow(1 - progress, 2);
        const offsetX = (Math.random() - 0.5) * currentIntensity;
        const offsetY = (Math.random() - 0.5) * currentIntensity;
        
        return { x: Math.round(offsetX), y: Math.round(offsetY) }; // Round to avoid sub-pixel rendering
    }
    
    return {
        // Once a frame (from Game.Controller.update), whatever the turns do.
        update() {
            updateDamageNumbers();
            this.Explosions.update();
        },
        
        // Dungeon Shake Effect
        DungeonShake: {
            apply(intensity = 8, duration = 400) {
                dungeonShakeData = {
                    intensity: intensity,
                    duration: duration,
                    startTime: Date.now()
                };

            },
            
            isActive() {
                return dungeonShakeData !== null;
            },
            
            getOffset() {
                return getCurrentShakeOffset();
            },
            
            stop() {
                dungeonShakeData = null;
            }
        },
        
        // Floating Damage Numbers
        DamageNumbers: {
            add(x, y, damage, type = 'damage') {
                const colors = {
                    damage: '#ff4444',
                    heal: '#44ff44',
                    xp: '#44aaff',
                    gold: '#ffaa00',
                    critical: '#ff8844'
                };
                
                const screenX = x * Game.config.TILE_SIZE + Game.config.TILE_SIZE / 2;
                const screenY = y * Game.config.TILE_SIZE + Game.config.TILE_SIZE / 2;
                
                damageNumbers.push({
                    x: screenX + (Math.random() - 0.5) * 10,
                    y: screenY,
                    damage: damage,
                    color: colors[type] || colors.damage,
                    life: 120, // frames, not game turns
                    maxLife: 120,
                    vy: -2.0, // pixels per frame
                    type: type,
                    scale: type === 'critical' ? 1.5 : 1
                });
            },
            
            render(ctx, shakeOffset = { x: 0, y: 0 }) {
                ctx.save();
                
                // Apply shake offset to damage numbers so they move with the world
                ctx.translate(shakeOffset.x, shakeOffset.y);
                
                for (const num of damageNumbers) {
                    const alpha = num.life / num.maxLife;
                    const scale = num.scale * (0.8 + alpha * 0.2);
                    
                    ctx.globalAlpha = alpha;
                    ctx.font = `${Math.floor(14 * scale)}px monospace`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    
                    // Shadow for readability
                    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
                    ctx.fillText(num.damage.toString(), num.x + 1, num.y + 1);
                    
                    // Main text
                    ctx.fillStyle = num.color;
                    ctx.fillText(num.damage.toString(), num.x, num.y);
                }
                
                ctx.restore();
            },
            
            clear() {
                damageNumbers = [];
            }
        },
        
        // Color Pulsing - uses Date.now() so it's frame-independent
        ColorPulse: {
            add(entityId, color, speed = 0.003, intensity = 0.4, duration = null) {
                colorPulses.set(entityId, {
                    baseColor: parseColor(color),
                    speed: speed,
                    intensity: intensity,
                    phase: Math.random() * Math.PI * 2,
                    startTime: Date.now(),
                    duration: duration
                });
            },
            
            remove(entityId) {
                colorPulses.delete(entityId);
            },
            
            /**
             * The colour to draw `entityId` in now: a passing pulse if one is
             * running, else its standing `glow` (the entity's glow component:
             * {color, speed, intensity, phase}), else fallbackColor.
             */
            getColor(entityId, fallbackColor, glow = null) {
                let pulse = colorPulses.get(entityId);
                if (pulse && pulse.duration && (Date.now() - pulse.startTime) > pulse.duration) {
                    this.remove(entityId);
                    pulse = null;
                }
                if (!pulse && !glow) return fallbackColor;

                const base = pulse ? pulse.baseColor : parseColor(glow.color);
                const {speed, intensity, phase = 0} = pulse || glow;
                const pulseFactor = 0.9 + Math.sin(Date.now() * speed + phase) * intensity * 0.4;
                const pulsedColor = base.map(c => Math.floor(Math.min(255, c * pulseFactor)));
                return `rgb(${pulsedColor.join(',')})`;
            },
            
            clear() {
                colorPulses.clear();
            }
        },
        
        // Explosions: rings of fire expanding from where a bomb went off.
        Explosions: {
            DURATION: 600,   // ms

            /** An explosion at tile (x, y) reaching `radius` tiles. */
            add(x, y, radius) {
                explosions.push({x, y, radius, maxRadius: radius + 0.5, startTime: Date.now(), duration: this.DURATION});
            },

            update() {
                const now = Date.now();
                explosions = explosions.filter(e => now - e.startTime < e.duration);
            },

            /** Draw them over the world, whose grid's top-left is at `origin` (see gridOrigin). */
            render(ctx, origin = {x: 0, y: 0}) {
                const now = Date.now();
                const T = Game.config.TILE_SIZE;
                for (const e of explosions) {
                    const progress = (now - e.startTime) / e.duration;
                    if (progress >= 1) continue;
                    const centerX = origin.x + (e.x + 0.5) * T;
                    const centerY = origin.y + (e.y + 0.5) * T;
                    // Three expanding rings, one after another...
                    const waveColors = ['#ff6600', '#ff9900', '#ffcc00'];
                    for (let wave = 0; wave < 3; wave++) {
                        const waveProgress = Math.max(0, progress - wave * 0.1);
                        if (waveProgress <= 0) continue;
                        ctx.save();
                        ctx.globalAlpha = (1 - waveProgress) * 0.8;
                        ctx.strokeStyle = waveColors[wave];
                        ctx.lineWidth = 4 - wave;
                        ctx.beginPath();
                        ctx.arc(centerX, centerY, waveProgress * e.maxRadius * T, 0, Math.PI * 2);
                        ctx.stroke();
                        ctx.restore();
                    }
                    // ...around a flash at the start.
                    if (progress < 0.3) {
                        ctx.save();
                        ctx.globalAlpha = (1 - progress / 0.3) * 0.4;
                        ctx.fillStyle = '#ffff00';
                        ctx.beginPath();
                        ctx.arc(centerX, centerY, e.radius * T * 0.7, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.restore();
                    }
                }
            },

            clear() {
                explosions = [];
            }
        },

        // Enhanced Health Bar Rendering
        HealthBars: {
            renderEntityHealthBar(ctx, x, y, hp, options = {}) {
                const defaults = {
                    width: Game.config.TILE_SIZE - 4,
                    height: 4,
                    showBorder: true,
                    animated: true,
                    offsetY: -4
                };
                
                const opts = Object.assign(defaults, options);
                const barX = x + 2;
                const barY = y + opts.offsetY;
                
                const healthPercent = hp.hp / hp.maxHp;
                
                // Smooth color transition
                let barColor;
                if (healthPercent > 0.6) {
                    const greenIntensity = Math.floor(200 + (healthPercent - 0.6) * 137.5);
                    barColor = `rgb(${255 - greenIntensity}, ${greenIntensity}, 0)`;
                } else if (healthPercent > 0.3) {
                    const yellowToRed = (0.6 - healthPercent) / 0.3;
                    const red = Math.floor(255);
                    const green = Math.floor(255 * (1 - yellowToRed));
                    barColor = `rgb(${red}, ${green}, 0)`;
                } else {
                    barColor = '#ff4444';
                }
                
                // Background
                ctx.fillStyle = 'rgba(60, 0, 0, 0.8)';
                ctx.fillRect(barX, barY, opts.width, opts.height);
                
                // Health fill
                if (healthPercent > 0) {
                    ctx.fillStyle = barColor;
                    ctx.fillRect(barX, barY, opts.width * healthPercent, opts.height);
                    
                    // Low health warning pulse - uses Date.now()
                    if (healthPercent < 0.3 && opts.animated) {
                        const pulse = 0.75 + Math.sin(Date.now() * 0.004) * 0.25;
                        ctx.shadowColor = barColor;
                        ctx.shadowBlur = 3 * pulse;
                        ctx.fillRect(barX, barY, opts.width * healthPercent, opts.height);
                        ctx.shadowBlur = 0;
                    }
                }
                
                // Border
                if (opts.showBorder) {
                    ctx.strokeStyle = '#666';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(barX, barY, opts.width, opts.height);
                }
            }
        },
        
        // Render all visual effects
        render(ctx) {
            // Get current shake offset
            const shakeOffset = this.DungeonShake.getOffset();
            
            // Render damage numbers with shake applied
            this.DamageNumbers.render(ctx, shakeOffset);
        },
        
        // Clear all effects
        clear() {
            this.DamageNumbers.clear();
            this.ColorPulse.clear();
            this.DungeonShake.stop();
            this.Explosions.clear();
        }
    };
})();

// quick access functions
Game.VFX = {
    shake(intensity, duration) {
        Game.VisualEffects.DungeonShake.apply(intensity, duration);
    },
    
    damage(x, y, amount) {
        Game.VisualEffects.DamageNumbers.add(x, y, amount, 'damage');
    },
    
    heal(x, y, amount) {
        Game.VisualEffects.DamageNumbers.add(x, y, amount, 'heal');
    },
    
    xp(x, y, amount) {
        Game.VisualEffects.DamageNumbers.add(x, y, amount, 'xp');
    },
    
    gold(x, y, amount) {
        Game.VisualEffects.DamageNumbers.add(x, y, amount, 'gold');
    },
    
    critical(x, y, amount) {
        Game.VisualEffects.DamageNumbers.add(x, y, amount, 'critical');
    },
    
    pulse(entityId, color, speed, intensity, durationMs) {
        Game.VisualEffects.ColorPulse.add(entityId, color, speed, intensity, durationMs);
    },
    
    stopPulse(entityId) {
        Game.VisualEffects.ColorPulse.remove(entityId);
    },

    explosion(x, y, radius) {
        Game.VisualEffects.Explosions.add(x, y, radius);
    },
};
