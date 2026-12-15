/** =========================
 *  HUD Module - Readable Display Panel
 *  ========================= */

Game.HUD = (function() {
    'use strict';
    
    const CONFIG = {
        height: 156,
        padding: 20,
        columnGap: 22,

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
        const dungeonHeight = Game.config && Game.config.SCREEN_PIXEL_HEIGHT ? Game.config.SCREEN_PIXEL_HEIGHT : 0;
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
        ctx.font = Game.font(17);
        ctx.fillStyle = COLORS.textDim;
        ctx.fillText(label, x, y);

        ctx.font = Game.font(28);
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

    // The vitals column: a row each for health and level, label on the left,
    // bar in the middle, value on the right; then a row for how the player
    // is (tired, and the effects on them).
    const VITALS = {
        labelWidth: 46,
        valueWidth: 100,
        barHeight: 16,
        rowGap: 32,           // from one row's top to the next
        chipHeight: 22,
        chipGap: 5,
        chipPad: 5            // each side of a chip's text
    };

    // The colour of each stage of tiredness (Game.Tiredness).
    const TIRED_COLORS = {sleepy: '#ec6', tired: '#f94', exhausted: '#f55'};
    // And of hunger (Game.Hunger); starving blinks.
    const HUNGER_COLORS = {peckish: '#ec6', hungry: '#f94', ravenous: '#f55', starving: '#f33'};
    // Body heat (Game.BodyHeat): blues for the cold, the hunger colours for the heat.
    const HEAT_COLORS = {chilly: '#9cf', cold: '#7af', freezing: '#69f', hypothermic: '#58f',
        warm: '#ec6', hot: '#f94', overheated: '#f55', heatstroke: '#f33'};
    const WET_COLORS = {damp: '#9bb', wet: '#7cc', soaked: '#5bd'};

    // Where a vitals row's bar is (and the health bar, for the low-health glow).
    function barRect(x, y, width) {
        return {x: x + VITALS.labelWidth, y: y + 2, w: width - VITALS.labelWidth - VITALS.valueWidth, h: VITALS.barHeight};
    }

    function renderVitalRow(ctx, x, y, width, label, fill, value, colors) {
        ctx.font = Game.font(18);
        ctx.fillStyle = COLORS.textDim;
        ctx.fillText(label, x, y + 2);
        const bar = barRect(x, y, width);
        drawBar(ctx, bar.x, bar.y, bar.w, bar.h, fill, colors.bg, colors.fill);
        ctx.save();
        ctx.textAlign = 'right';
        ctx.font = Game.font(20);
        ctx.fillStyle = colors.value;
        ctx.fillText(value, x + width, y);
        ctx.restore();
    }

    // A small boxed label, its text `px` high; returns its width.
    function drawChip(ctx, text, x, y, color, px = 17) {
        ctx.font = Game.font(px);
        const w = Math.ceil(ctx.measureText(text).width) + VITALS.chipPad * 2;
        const h = VITALS.chipHeight;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.fillStyle = color;
        ctx.fillText(text, x + VITALS.chipPad, y + Math.round((h - px) / 2) + 1);
        return w;
    }

    // How warm it feels to the player, after the thermometer, when it's
    // out by 3°F or more (wind chill, sun, a fire, being wet; underground,
    // the cave's own air): ' feels 22°'.
    function feelsText(air) {
        const feels = Math.round(Game.BodyHeat.feelsLike());
        return Math.abs(feels - air) >= 3 ? ` feels ${feels}°` : '';
    }

    // What the clock line says: {isDay, label, temp}.
    function clockParts() {
        const isDay = Game.Clock.phase() === 'day';
        const indoors = Game.Areas.where() === 'cottage';
        const label = `${isDay ? 'DAY' : 'NIGHT'}  ${Game.Clock.text(indoors)}`;
        const air = indoors ? Game.Cottage.climate().temp : Game.Weather.conditions().temp;
        const temp = (indoors ? 'Indoors ' : '') + Math.round(air) + '°F' + feelsText(air);
        return {isDay, label, temp};
    }

    // How faded message `message` is now (see renderUpdates).
    function messageAlpha(message) {
        const age = Date.now() - message.time;
        const lifetime = message.lifetime || CONFIG.messageLifetime;
        return Math.max(0.45, 1 - (age / lifetime));
    }

    // The 'starving' and 'hypothermic'/'heatstroke' chips blink.
    function blinkOn() {
        return Math.floor(Date.now() / 500) % 2;
    }

    const Sections = {
        renderVitals(ctx, x, y, width, components) {
            const hp = components.health;
            if (!hp) return;
            const maxHp = components.maxHp;
            const hpColor = getHealthColor(hp.hp, maxHp);
            renderVitalRow(ctx, x, y, width, 'HP', maxHp > 0 ? hp.hp / maxHp : 0, `${hp.hp}/${maxHp}`,
                {bg: COLORS.healthBg, fill: hpColor, value: hpColor});

            const prog = components.progress;
            if (prog) {
                renderVitalRow(ctx, x, y + VITALS.rowGap, width, `LV${prog.level}`,
                    Math.min(1, prog.xp / Math.max(1, prog.next)), `${prog.xp}/${prog.next} XP`,
                    {bg: COLORS.xpBg, fill: COLORS.xpFill, value: COLORS.info});
            }
            this.renderConditions(ctx, x, y + VITALS.rowGap * 2 + 2, width, components);
        },

        // Tiredness, hunger, body heat and wetness (a word each, in its stage's colour), then
        // the effects (all of them buffs) as chips. The conditions always show: the
        // chips get smaller until everything fits, or failing that until the
        // conditions and a '+3 BUFFS' chip do, with as many buffs between as fit.
        renderConditions(ctx, x, y, width, components) {
            const conds = [];
            if (components.tired) conds.push({text: components.tired.tag, color: TIRED_COLORS[components.tired.key] || COLORS.text});
            if (components.hungry) {
                const blink = components.hungry.key === 'starving' && blinkOn();
                conds.push({text: components.hungry.tag, color: blink ? '#922' : HUNGER_COLORS[components.hungry.key] || COLORS.text});
            }
            if (components.heat) {
                const k = components.heat.key;
                const blink = (k === 'hypothermic' || k === 'heatstroke') && blinkOn();
                conds.push({text: components.heat.tag, color: blink ? (k === 'heatstroke' ? '#922' : '#239') : HEAT_COLORS[k] || COLORS.text});
            }
            if (components.wet) conds.push({text: components.wet.tag, color: WET_COLORS[components.wet.key] || COLORS.text});
            // 'SPD (12t)' reads as 'SPD 12' on a chip: the turns left.
            const buffs = components.effects.map(label => ({text: label.replace(/ \((\d+)t\)$/, ' $1'), color: COLORS.status}));
            const more = n => ({text: '+' + n + ' BUFF' + (n > 1 ? 'S' : ''), color: COLORS.status});

            const GAP = VITALS.chipGap, MIN_PX = 12;
            const chipW = c => Math.ceil(ctx.measureText(c.text).width) + VITALS.chipPad * 2;
            const rowW = (chips, px) => {
                ctx.font = Game.font(px);
                return chips.reduce((sum, c) => sum + chipW(c) + GAP, -GAP);
            };
            const all = conds.concat(buffs);
            const fits = px => rowW(all, px) <= width || rowW(conds.concat(buffs.length ? [more(buffs.length)] : []), px) <= width;
            let px = 17;
            while (px > MIN_PX && rowW(all, px) > width) px--;
            if (rowW(all, px) > width) {
                // Not everything: back up to the biggest size the conditions and the count fit at.
                px = 17;
                while (px > MIN_PX && !fits(px)) px--;
            }
            ctx.font = Game.font(px);
            let cx = x;
            const draw = c => { cx += drawChip(ctx, c.text, cx, y, c.color, px) + GAP; };
            conds.forEach(draw);
            for (let i = 0; i < buffs.length; i++) {
                const left = buffs.length - i - 1;
                const reserve = left > 0 ? chipW(more(left)) + GAP : 0;
                if (cx + chipW(buffs[i]) + reserve > x + width) {
                    draw(more(buffs.length - i));
                    return;
                }
                draw(buffs[i]);
            }
        },

        // The temperature and clock, right-aligned at rightX; in a smaller
        // size if they'd run wider than maxWidth (fonts differ). The date and
        // the moon are on the menu's time and weather page.
        renderClock(ctx, rightX, y, maxWidth, clock = clockParts()) {
            const {isDay, label, temp} = clock;
            ctx.save();
            ctx.textAlign = 'right';
            for (let px = 16; px >= 11; px--) {
                ctx.font = Game.font(px);
                if (ctx.measureText(label + temp).width + 12 <= maxWidth) break;
            }
            ctx.fillStyle = isDay ? 'rgb(255, 218, 128)' : 'rgb(142, 170, 255)';
            ctx.fillText(label, rightX, y);
            // The temperature, left of the clock.
            ctx.fillStyle = COLORS.textDim;
            ctx.fillText(temp, rightX - ctx.measureText(label).width - 12, y);
            ctx.restore();
        },

        // The keys (or the handheld's buttons) that work now, spread evenly
        // across: the top screen's (see Game.Screens.controls).
        renderControls(ctx, x, y, width) {
            ctx.font = Game.font(20);
            ctx.fillStyle = COLORS.textDim;
            const keys = Game.Screens.controls(Game.handheld());
            if (!keys.length) return;
            const widths = keys.map(k => ctx.measureText(k).width);
            // (One key sits at the left.)
            const gap = keys.length > 1 ? (width - widths.reduce((a, b) => a + b, 0)) / (keys.length - 1) : 0;
            let kx = x;
            keys.forEach((k, i) => {
                ctx.fillText(k, kx, y);
                kx += widths[i] + gap;
            });
        },

        renderUpdates(ctx, x, y, width, messages, bottomY) {
            // (The clock line runs along the top of this column: the messages go under it.)
            if (!messages || messages.length === 0) return;

            // Long messages wrap. The newest gets room first; older ones fill
            // what's left above it, and drop out when there isn't any.
            ctx.font = Game.font(18);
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
                ctx.globalAlpha = messageAlpha(messages[block.index]);
                ctx.fillStyle = block.index === messages.length - 1 ? '#fff' : '#bbb';
                for (const line of block.lines) {
                    ctx.fillText(line, x, lineY);
                    lineY += lineHeight;
                }
                ctx.globalAlpha = 1;
            }
        }
    };
    
    // The panel as it is now, onto ctx (all but the low-health glow).
    function paint(ctx, components, clock, canvasWidth, hudY, hudHeight) {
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
        const meterWidth = Math.floor(contentWidth * 0.4);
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

        Sections.renderVitals(ctx, meterX, contentY, meterWidth - 8, components);
        Sections.renderUpdates(ctx, infoX, contentY, infoWidth, Game.world.messages, controlsY - 16);
        Sections.renderClock(ctx, infoX + infoWidth, contentY, infoWidth - 8, clock);
        Sections.renderControls(ctx, CONFIG.padding, controlsY, contentWidth);
        ctx.restore();
    }

    // Everything the panel shows, as a string: when it changes, the panel is painted again.
    const panel = {canvas: null, key: null};
    function panelKey(canvasWidth, canvasHeight, components, clock) {
        const fonts = typeof document !== 'undefined' && document.fonts ? document.fonts.status : '';
        const stage = c => c ? c.tag + ':' + c.key : '';
        const blinks = components.hungry?.key === 'starving' || components.heat?.key === 'hypothermic' ||
            components.heat?.key === 'heatstroke';
        const messages = Game.world.messages || [];
        const shown = messages.slice(-CONFIG.maxMessages)
            .map(m => m.text + '\u0001' + Math.round(messageAlpha(m) * 255)).join('\u0002');
        const progress = components.progress;
        return [canvasWidth, canvasHeight, Game.font(18), fonts, components.health.hp, components.maxHp,
            progress ? progress.level + '/' + progress.xp + '/' + progress.next : '',
            stage(components.tired), stage(components.hungry), stage(components.heat), stage(components.wet),
            blinks ? blinkOn() : '', components.effects.join('\u0001'), messages.length, shown,
            clock.isDay, clock.label, clock.temp, Game.Screens.controls(Game.handheld()).join('\u0001')].join('\u0000');
    }

    // Public API
    return {
        drawMoon,
        /** The colour of each stage of tiredness, hunger, body heat and wetness, by stage key. */
        STAGE_COLORS: {tired: TIRED_COLORS, hunger: HUNGER_COLORS, heat: HEAT_COLORS, wet: WET_COLORS},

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
            const clock = clockParts();

            // The panel changes a few times a turn, not every frame: it's
            // painted aside when what it shows changes, and copied in.
            const key = panelKey(canvasWidth, canvasHeight, components, clock);
            if (key !== panel.key || !panel.canvas) {
                panel.canvas ||= document.createElement('canvas');
                // One row above the panel: its border line is half over it.
                if (panel.canvas.width !== canvasWidth || panel.canvas.height !== hudHeight + 1) {
                    panel.canvas.width = canvasWidth;
                    panel.canvas.height = hudHeight + 1;
                }
                const g = panel.canvas.getContext('2d');
                g.clearRect(0, 0, panel.canvas.width, panel.canvas.height);
                g.save();
                g.translate(0, 1 - hudY);
                paint(g, components, clock, canvasWidth, hudY, hudHeight);
                g.restore();
                panel.key = key;
            }
            ctx.drawImage(panel.canvas, 0, hudY - 1);

            // Low health: the bar's glow pulses, so it's drawn every frame.
            if (components.health.hp / components.maxHp < 0.3) {
                const meterWidth = Math.floor((canvasWidth - CONFIG.padding * 2) * 0.4);
                const pulse = 0.55 + Math.sin(Date.now() * 0.004) * 0.25;
                const bar = barRect(CONFIG.padding, hudY + CONFIG.padding, meterWidth - 8);

                ctx.save();
                ctx.shadowColor = '#ff4444';
                ctx.shadowBlur = 4 * pulse;
                ctx.strokeStyle = `rgba(255, 68, 68, ${pulse * 0.5})`;
                ctx.lineWidth = 2;
                ctx.strokeRect(bar.x - 2, bar.y - 2, bar.w + 4, bar.h + 4);
                ctx.restore();
            }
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
                maxHp: Game.Effects.maxHp(playerEid),
                effects: Game.Effects.labels(playerEid, true),
                tired: Game.Tiredness.tag() ? {tag: Game.Tiredness.tag(), key: Game.Tiredness.stage().key} : null,
                hungry: Game.Hunger.tag() ? {tag: Game.Hunger.tag(), key: Game.Hunger.stage().key} : null,
                heat: Game.BodyHeat.tag() ? {tag: Game.BodyHeat.tag(), key: Game.BodyHeat.stage().key} : null,
                wet: Game.BodyHeat.wetTag() ? {tag: Game.BodyHeat.wetTag(), key: Game.BodyHeat.wetStage().key} : null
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
