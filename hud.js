/** =========================
 *  HUD Module - Readable Display Panel
 *  ========================= */

Game.HUD = (function() {
    'use strict';
    
    const CONFIG = {
        height: 156,
        padding: 20,
        columnGap: 22,

        bars: {
            height: 20
        },

        maxMessages: 4,
        messageLifetime: 5000
    };
    
    // Color palette
    const COLORS = {
        background: 'rgba(16,16,32,0.95)',
        border: '#444',
        healthBg: '#400',
        healthFill: '#4a4',
        healthWarn: '#aa4',
        healthBad: '#a44',
        xpBg: '#223',
        xpFill: '#48f',
        text: '#fff',
        textDim: '#aaa',
        gold: '#fc0',
        status: '#8f8',
        info: '#88f',
        panelLine: 'rgba(120, 255, 170, 0.28)'
    };

    function getHudHeight(canvasHeight) {
        const dungeonHeight = Game.config && Game.config.DUNGEON_PIXEL_HEIGHT ? Game.config.DUNGEON_PIXEL_HEIGHT : 0;
        const availableHeight = dungeonHeight > 0 ? canvasHeight - dungeonHeight : 0;
        return Math.max(CONFIG.height, availableHeight);
    }

    function drawBar(ctx, x, y, width, height, fillPercent, bgColor, fillColor) {
        ctx.fillStyle = bgColor;
        ctx.fillRect(x, y, width, height);

        if (fillPercent > 0) {
            ctx.fillStyle = fillColor;
            ctx.fillRect(x, y, width * fillPercent, height);
        }

        ctx.strokeStyle = '#666';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, width, height);
    }

    function drawLabel(ctx, label, value, x, y, valueColor) {
        ctx.font = '15px "Share Tech Mono", monospace';
        ctx.fillStyle = COLORS.textDim;
        ctx.fillText(label, x, y);

        ctx.font = '28px "Share Tech Mono", monospace';
        ctx.fillStyle = valueColor || COLORS.text;
        ctx.fillText(value, x, y + 16);
    }

    function fitText(ctx, text, maxWidth) {
        if (ctx.measureText(text).width <= maxWidth) return text;

        let fitted = text;
        while (fitted.length > 1 && ctx.measureText(fitted + '...').width > maxWidth) {
            fitted = fitted.slice(0, -1);
        }
        return fitted + '...';
    }

    // Break text into lines no wider than maxWidth, at spaces.
    function wrapText(ctx, text, maxWidth) {
        const words = String(text).split(' ');
        const lines = [];
        let line = '';
        for (const word of words) {
            const next = line ? line + ' ' + word : word;
            if (line && ctx.measureText(next).width > maxWidth) {
                lines.push(line);
                line = word;
            } else {
                line = next;
            }
        }
        if (line) lines.push(line);
        return lines;
    }

    function getHealthColor(hp, maxHp) {
        const ratio = hp / maxHp;
        if (ratio > 0.6) return COLORS.healthFill;
        if (ratio > 0.3) return COLORS.healthWarn;
        return COLORS.healthBad;
    }

    function getActiveEffects(status) {
        if (!status) return [];

        const effects = [];
        if (status.strengthBoost > 0) effects.push(`STR +${status.strengthBonusAmount || status.strengthBoost} (${status.strengthBoost}t)`);
        if (status.speedBoost > 0) effects.push(`SPD (${status.speedBoost}t)`);
        if (status.lightBoost > 0) effects.push(`VIS (${status.lightBoost}t)`);
        if (status.accuracyBoost > 0) effects.push(`ACC +${status.accuracyBonusAmount || '?'} (${status.accuracyBoost}t)`);
        if (status.evasionBoost > 0) effects.push(`EVA +${status.evasionBonusAmount || status.agilityBonusAmount || '?'} (${status.evasionBoost}t)`);
        if (status.clarityBoost > 0) effects.push(`CLARITY (${status.clarityBoost}t)`);
        if (status.damageReductionBoost > 0) effects.push(`WARD (${status.damageReductionBoost}t)`);
        if (status.regenBoost > 0) effects.push(`REGEN (${status.regenBoost}t)`);
        if (status.tempMaxHpBoost > 0) effects.push(`MAX HP (${status.tempMaxHpBoost}t)`);
        if (status.glassFuryBoost > 0) effects.push(`FURY (${status.glassFuryBoost}t)`);
        if (status.wardingBoost > 0) effects.push(`WARDING (${status.wardingBoost}t)`);
        if (status.poisoned > 0) effects.push(`POISON (${status.poisoned}t)`);
        if (status.bleeding > 0) effects.push(`BLEED (${status.bleeding}t)`);
        if (status.silenced > 0) effects.push(`SILENCE (${status.silenced}t)`);
        return effects;
    }

    /**
     * Draw the moon at phase `phase` of `cycle` (0 new, cycle/2 full),
     * centred at (cx, cy). Waxing moons are lit on the right, waning on the
     * left; the terminator is a half-ellipse whose width follows the phase.
     */
    function drawMoon(ctx, cx, cy, r, phase, cycle) {
        const angle = 2 * Math.PI * phase / cycle;
        const k = Math.cos(angle);            // 1 new .. -1 full
        const waxing = phase > 0 && phase < cycle / 2;
        ctx.save();
        ctx.translate(cx, cy);
        if (!waxing) ctx.scale(-1, 1);        // waning: lit on the left
        // Unlit disc, faint so a new moon still reads as an icon.
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(70, 80, 110, 0.85)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(150, 165, 200, 0.6)';
        ctx.stroke();
        if (k < 0.999) {
            ctx.beginPath();
            ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);       // lit limb (right)
            const rx = Math.max(0.01, r * Math.abs(k));
            if (k > 0) ctx.ellipse(0, 0, rx, r, 0, Math.PI / 2, -Math.PI / 2, true);  // crescent
            else ctx.ellipse(0, 0, rx, r, 0, Math.PI / 2, Math.PI * 1.5, false);      // gibbous
            ctx.closePath();
            ctx.fillStyle = 'rgb(232, 236, 248)';
            ctx.fill();
        }
        ctx.restore();
    }

    const Sections = {
        renderMeters(ctx, x, y, width, components) {
            const hp = components.health;
            if (!hp) return;
            const meterGap = 18;
            const meterWidth = Math.floor((width - meterGap) / 2);
            const xpX = x + meterWidth + meterGap;

            ctx.font = '16px "Share Tech Mono", monospace';
            ctx.fillStyle = COLORS.textDim;
            ctx.fillText('HEALTH', x, y);

            ctx.font = '28px "Share Tech Mono", monospace';
            ctx.fillStyle = getHealthColor(hp.hp, hp.maxHp);
            ctx.fillText(`${hp.hp}/${hp.maxHp}`, x, y + 18);

            const barY = y + 58;
            const fillPercent = hp.maxHp > 0 ? hp.hp / hp.maxHp : 0;
            const fillColor = getHealthColor(hp.hp, hp.maxHp);
            drawBar(ctx, x, barY, meterWidth, CONFIG.bars.height, fillPercent, COLORS.healthBg, fillColor);

            const prog = components.progress;
            if (prog) {
                ctx.font = '16px "Share Tech Mono", monospace';
                ctx.fillStyle = COLORS.textDim;
                ctx.fillText(`LEVEL ${prog.level}`, xpX, y);

                ctx.font = '28px "Share Tech Mono", monospace';
                ctx.fillStyle = COLORS.info;
                ctx.fillText(`XP ${prog.xp}/${prog.next}`, xpX, y + 18);

                const xpFillPercent = Math.min(1, prog.xp / Math.max(1, prog.next));
                drawBar(ctx, xpX, barY, meterWidth, CONFIG.bars.height, xpFillPercent, COLORS.xpBg, COLORS.xpFill);
            }
        },

        renderStatus(ctx, x, y, width, components) {
            const effects = getActiveEffects(components.status);
            if (effects.length === 0) return 0;

            const statusText = effects.slice(0, 2).join('  ');

            ctx.font = '16px "Share Tech Mono", monospace';
            ctx.fillStyle = COLORS.status;
            ctx.fillText('STATUS', x, y);

            ctx.font = '22px "Share Tech Mono", monospace';
            ctx.fillStyle = COLORS.status;
            ctx.fillText(fitText(ctx, statusText, width), x, y + 30);
            return 56;
        },

        renderClock(ctx, rightX, y) {
            if (!Game.Clock) return;
            const isDay = Game.Clock.phase() === 'day';
            const label = `${isDay ? 'DAY' : 'NIGHT'}  ${Game.Clock.text()}`;
            ctx.save();
            ctx.textAlign = 'right';
            ctx.font = '16px "Share Tech Mono", monospace';
            ctx.fillStyle = isDay ? 'rgb(255, 218, 128)' : 'rgb(142, 170, 255)';
            ctx.fillText(label, rightX, y);
            // The temperature, the moon's current phase, then the date, left of the clock.
            let width = ctx.measureText(label).width;
            if (Game.Weather && Game.WeatherSim) {
                const temp = Game.Weather.tempText();
                ctx.fillStyle = COLORS.textDim;
                ctx.fillText(temp, rightX - width - 12, y);
                width += ctx.measureText(temp).width + 12;
            }
            const moonX = rightX - width - 14;
            drawMoon(ctx, moonX, y + 8, 7, Game.Clock.moonPhase(), 1);
            ctx.fillStyle = COLORS.textDim;
            ctx.fillText(Game.Clock.dateText().toUpperCase(), moonX - 16, y);
            ctx.restore();
        },

        renderControls(ctx, x, y, width) {
            ctx.font = '20px "Share Tech Mono", monospace';
            ctx.fillStyle = COLORS.textDim;
            ctx.fillText('WASD MOVE', x, y);
            ctx.fillText('I INVENTORY', x + width * 0.25, y);
            ctx.fillText('M MAP', x + width * 0.49, y);
            ctx.fillText('L LOG', x + width * 0.635, y);
            ctx.fillText('ESC MENU', x + width * 0.78, y);
        },

        renderUpdates(ctx, x, y, width, messages, bottomY) {
            ctx.font = '18px "Share Tech Mono", monospace';
            ctx.fillStyle = COLORS.textDim;
            ctx.fillText('UPDATES', x, y);

            ctx.font = '18px "Share Tech Mono", monospace';
            ctx.fillStyle = '#ddd';

            if (!messages || messages.length === 0) {
                ctx.fillStyle = COLORS.textDim;
                ctx.fillText('No recent updates', x, y + 32);
                return;
            }

            // Long messages wrap. The newest gets room first; older ones fill
            // what's left above it, and drop out when there isn't any.
            ctx.font = '17px "Share Tech Mono", monospace';
            const lineHeight = 20;
            const maxLines = Math.max(1, Math.floor((bottomY - (y + 28)) / lineHeight));
            const blocks = [];
            let used = 0;
            for (let i = messages.length - 1; i >= 0 && blocks.length < CONFIG.maxMessages && used < maxLines; i--) {
                let lines = wrapText(ctx, messages[i].text, width);
                if (used + lines.length > maxLines) {
                    if (blocks.length > 0) break;
                    lines = lines.slice(0, maxLines);
                    lines[maxLines - 1] = fitText(ctx, lines[maxLines - 1] + '...', width);
                }
                blocks.unshift({index: i, lines});
                used += lines.length;
            }

            let lineY = y + 28;
            for (const block of blocks) {
                const message = messages[block.index];
                const age = Date.now() - message.time;
                const lifetime = message.lifetime || CONFIG.messageLifetime;
                ctx.globalAlpha = Math.max(0.45, 1 - (age / lifetime));
                ctx.fillStyle = block.index === messages.length - 1 ? '#fff' : '#bbb';
                for (const line of block.lines) {
                    ctx.fillText(line, x, lineY);
                    lineY += lineHeight;
                }
                ctx.globalAlpha = 1;
            }
        }
    };
    
    // Public API
    return {
        drawMoon,

        getHeight() { 
            return CONFIG.height; 
        },
        
        render(ctx, gameState, playerEid) {
            const components = this.gatherComponents(playerEid);
            if (!components.health) return;
            
            const canvasWidth = ctx.canvas.width;
            const canvasHeight = ctx.canvas.height;
            const hudHeight = getHudHeight(canvasHeight);
            const hudY = canvasHeight - hudHeight;
            
            // Setup
            ctx.save();
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            
            ctx.fillStyle = COLORS.background;
            ctx.fillRect(0, hudY, canvasWidth, hudHeight);
            ctx.strokeStyle = COLORS.border;
            ctx.lineWidth = 1;
            ctx.strokeRect(0, hudY, canvasWidth, hudHeight);

            ctx.strokeStyle = COLORS.panelLine;
            ctx.beginPath();
            ctx.moveTo(CONFIG.padding, hudY + 1);
            ctx.lineTo(canvasWidth - CONFIG.padding, hudY + 1);
            ctx.stroke();

            const contentWidth = canvasWidth - CONFIG.padding * 2;
            const gap = CONFIG.columnGap;
            const meterWidth = Math.floor(contentWidth * 0.34);
            const infoWidth = contentWidth - meterWidth - gap;
            const meterX = CONFIG.padding;
            const infoX = meterX + meterWidth + gap;
            const contentY = hudY + CONFIG.padding;
            const controlsY = hudY + hudHeight - 26;

            if (false) { // Set to true to see zone boundaries
                ctx.strokeStyle = '#f00';
                ctx.strokeRect(meterX, contentY, meterWidth, hudHeight - CONFIG.padding * 2);
                ctx.strokeStyle = '#0f0';
                ctx.strokeRect(infoX, contentY, infoWidth, hudHeight - CONFIG.padding * 2);
            }

            ctx.strokeStyle = COLORS.panelLine;
            ctx.beginPath();
            ctx.moveTo(infoX - gap / 2, contentY + 4);
            ctx.lineTo(infoX - gap / 2, controlsY - 10);
            ctx.moveTo(CONFIG.padding, controlsY - 12);
            ctx.lineTo(canvasWidth - CONFIG.padding, controlsY - 12);
            ctx.stroke();

            Sections.renderMeters(ctx, meterX, contentY, meterWidth - 8, components);
            const statusHeight = Sections.renderStatus(ctx, infoX, contentY, infoWidth, components);
            const updatesY = contentY + statusHeight;
            Sections.renderUpdates(ctx, infoX, updatesY, infoWidth, Game.world.messages, controlsY - 16);
            Sections.renderClock(ctx, infoX + infoWidth, contentY);
            Sections.renderControls(ctx, CONFIG.padding, controlsY, contentWidth);

            if (components.health && components.health.hp / components.health.maxHp < 0.3) {
                const pulse = 0.55 + Math.sin(Date.now() * 0.004) * 0.25;
                const healthMeterWidth = Math.floor((meterWidth - 8 - 18) / 2);
                const barY = contentY + 58;

                ctx.save();
                ctx.shadowColor = '#ff4444';
                ctx.shadowBlur = 4 * pulse;
                ctx.strokeStyle = `rgba(255, 68, 68, ${pulse * 0.5})`;
                ctx.lineWidth = 2;
                ctx.strokeRect(meterX - 2, barY - 2, healthMeterWidth + 4, CONFIG.bars.height + 4);
                ctx.restore();
            }
            
            ctx.restore();
        },
        
        renderMessages(ctx, messages) {
            // Messages are rendered inside the HUD panel.
        },
        
        gatherComponents(playerEid) {
            return {
                health: Game.ECS.getComponent(playerEid, 'health'),
                stats: Game.ECS.getComponent(playerEid, 'stats'),
                inventory: Game.ECS.getComponent(playerEid, 'inventory'),
                progress: Game.ECS.getComponent(playerEid, 'progress'),
                status: Game.ECS.getComponent(playerEid, 'status')
            };
        },
        
        // Configuration
        updateConfig(newConfig) {
            Object.assign(CONFIG, newConfig);
        },
        
        setColorScheme(newColors) {
            Object.assign(COLORS, newColors);
        },
        
        getBounds(canvasWidth, canvasHeight) {
            const hudHeight = getHudHeight(canvasHeight);
            return {
                x: 0,
                y: canvasHeight - hudHeight,
                width: canvasWidth,
                height: hudHeight
            };
        },
        
        containsPoint(x, y, canvasWidth, canvasHeight) {
            const bounds = this.getBounds(canvasWidth, canvasHeight);
            return x >= bounds.x && x < bounds.x + bounds.width &&
                   y >= bounds.y && y < bounds.y + bounds.height;
        },
        
        // Debug helper
        toggleZoneDebug() {
            // You can call this to visualize zone boundaries during development
            console.log('Zone boundaries can be toggled in the render method');
        }
    };
})();
