/** =========================
 *  Fanfare: levelling up, made a moment of. The chime plays
 *  (Game.Soundscape.levelUp) and a banner pops up over whatever's on
 *  screen (the world, the catch, a battle): LEVEL UP!, the new level, and
 *  what it gave. It stays BANNER_MS, then fades.
 *
 *  levelUp({level, gains}) starts it (gains: Game.Combat.levelGains).
 *  Out of a fight it comes with the level (the 'player.levelUp' event); in
 *  one, the battle screen starts it as the story tells of it (the XP is
 *  counted before the story's told). The renderer draws it (render) over
 *  every screen. Several levels at once show the last, with one chime.
 *  ========================= */

Game.Fanfare = (function() {
    'use strict';

    const BANNER_MS = 3200;   // up this long in all...
    const POP_MS = 320;       // ...popping in over this...
    const FADE_MS = 700;      // ...and fading out over the last of it
    const FLASH_MS = 220;     // a white flash as it comes
    const CHIME_AGAIN_MS = 1000;   // a level up sooner than this after the last: no second chime
    const SPARKS = 28;        // rising past the words all along
    const BURST = 44;         // flying out from the title as it pops in...
    const BURST_MS = 1300;    // ...over this long
    const RING_MS = 650;      // a ring of light spreading from it
    const STARS = 12;         // twinkling round the words
    const COLORS = ['255,225,77', '255,250,220', '255,190,60', '160,230,255'];

    /** The burst and the stars for one banner: where each goes, made once. */
    function scatter() {
        const burst = [];
        for (let i = 0; i < BURST; i++) {
            const angle = (i / BURST) * Math.PI * 2 + Math.random() * 0.3;
            const speed = 550 + Math.random() * 500;   // px a second, at the start
            burst.push({dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed * 0.6 - 60,
                size: 3 + Math.random() * 3.5, star: Math.random() < 0.4, color: COLORS[i % COLORS.length]});
        }
        const stars = [];
        for (let i = 0; i < STARS; i++) {
            const side = i % 2 ? 1 : -1;
            stars.push({x: side * (150 + Math.random() * 210), y: -70 + Math.random() * 120,
                size: 5 + Math.random() * 7, phase: Math.random() * Math.PI * 2, speed: 3 + Math.random() * 3});
        }
        return {burst, stars};
    }

    /** A four-pointed star of `r` at (x, y). */
    function star(ctx, x, y, r) {
        const w = r * 0.28;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.quadraticCurveTo(x + w, y - w, x + r, y);
        ctx.quadraticCurveTo(x + w, y + w, x, y + r);
        ctx.quadraticCurveTo(x - w, y + w, x - r, y);
        ctx.quadraticCurveTo(x - w, y - w, x, y - r);
        ctx.fill();
    }

    let banner = null;        // {at, level, gains}

    const api = {
        BANNER_MS,

        /** Level up: the chime, and the banner for `level` with its `gains`. */
        levelUp({level, gains}) {
            const now = Date.now();
            if (!banner || now - banner.at > CHIME_AGAIN_MS) Game.Soundscape.levelUp();
            banner = Object.assign({at: now, level, gains: gains || Game.Combat.levelGains(level)}, scatter());
        },

        /** The banner up now ({at, level, gains}), or null. */
        current() {
            if (banner && Date.now() - banner.at >= BANNER_MS) banner = null;
            return banner;
        },

        /** What the banner says under the level: "+10 Max HP  +1 Strength ...". */
        gainsText(gains) {
            const parts = [];
            if (gains.maxHp) parts.push('+' + gains.maxHp + ' Max HP');
            if (gains.strength) parts.push('+' + gains.strength + ' Strength');
            if (gains.accuracy) parts.push('+' + gains.accuracy + ' Accuracy');
            if (gains.agility) parts.push('+' + gains.agility + ' Agility');
            return parts.join('   ');
        },

        /** Draw the banner, if one's up, over everything. */
        render(ctx) {
            const b = this.current();
            if (!b) return;
            const t = Date.now() - b.at;
            const W = ctx.canvas.width, H = ctx.canvas.height;
            const fade = Math.min(1, (BANNER_MS - t) / FADE_MS);
            // Pops in a little too big, then settles.
            const p = Math.min(1, t / POP_MS);
            const scale = p < 1 ? 0.6 + 0.55 * Math.sin(p * Math.PI * 0.75) : 1;
            const cy = Math.round(H * 0.36), bandH = 170;

            ctx.save();
            if (t < FLASH_MS) {
                ctx.fillStyle = `rgba(255,255,240,${0.3 * (1 - t / FLASH_MS)})`;
                ctx.fillRect(0, 0, W, H);
            }
            ctx.globalAlpha = fade;
            // A dark band across the middle, soft at its edges, so it reads over anything.
            const band = ctx.createLinearGradient(0, cy - bandH / 2, 0, cy + bandH / 2);
            band.addColorStop(0, 'rgba(0,0,0,0)');
            band.addColorStop(0.25, 'rgba(10,8,0,0.72)');
            band.addColorStop(0.75, 'rgba(10,8,0,0.72)');
            band.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = band;
            ctx.fillRect(0, cy - bandH / 2, W, bandH);

            const tx = W / 2, ty = cy - 22;   // the title's middle

            // A glow behind the title, breathing.
            const glowR = 260 * (0.9 + 0.1 * Math.sin(t / 260));
            const glow = ctx.createRadialGradient(tx, ty, 0, tx, ty, glowR);
            glow.addColorStop(0, `rgba(255,210,80,${0.24 * Math.min(1, t / POP_MS)})`);
            glow.addColorStop(1, 'rgba(255,210,80,0)');
            ctx.fillStyle = glow;
            ctx.fillRect(tx - glowR, ty - glowR, glowR * 2, glowR * 2);

            // A ring of light spreading from the title as it lands.
            if (t < RING_MS) {
                const k = t / RING_MS;
                ctx.strokeStyle = `rgba(255,240,180,${0.85 * (1 - k)})`;
                ctx.lineWidth = 6 * (1 - k) + 1;
                ctx.beginPath();
                ctx.ellipse(tx, ty, 40 + k * 380, 16 + k * 150, 0, 0, Math.PI * 2);
                ctx.stroke();
            }

            // Sparks rising past the words, each on its own loop.
            for (let i = 0; i < SPARKS; i++) {
                const life = ((t / 1500) + i / SPARKS) % 1;
                const x = tx + Math.sin(i * 2.4) * 280 + Math.sin(t / 300 + i) * 10;
                const y = cy + 70 - life * 170;
                const a = Math.sin(life * Math.PI) * 0.95;
                const r = 2 + (i % 3) * 1.3;
                ctx.fillStyle = `rgba(${COLORS[i % 3]},${a})`;
                ctx.fillRect(Math.round(x - r / 2), Math.round(y - r / 2), Math.round(r), Math.round(r));
            }

            // The burst: out from the title, slowing, falling a little, fading.
            if (t < BURST_MS) {
                const s = t / 1000, k = t / BURST_MS;
                const travel = (1 - Math.exp(-2.6 * s)) / 2.6;   // drag: quick out, then drifting
                for (const p of b.burst) {
                    const x = tx + p.dx * travel, y = ty + p.dy * travel + 90 * s * s;
                    const a = (1 - k) * (1 - k);
                    ctx.fillStyle = `rgba(${p.color},${a})`;
                    if (p.star) star(ctx, x, y, p.size * 1.8 * (1 - k * 0.5));
                    else ctx.fillRect(Math.round(x - p.size / 2), Math.round(y - p.size / 2), Math.round(p.size), Math.round(p.size));
                }
            }

            // Stars twinkling round the words.
            for (const st of b.stars) {
                const tw = Math.max(0, Math.sin(t / 1000 * st.speed + st.phase));
                if (tw <= 0.05 || t < POP_MS) continue;
                ctx.fillStyle = `rgba(255,250,220,${tw * 0.9})`;
                star(ctx, tx + st.x, ty + st.y, st.size * tw);
            }

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.save();
            ctx.translate(W / 2, cy - 22);
            ctx.scale(scale, scale);
            ctx.font = Game.font(56);
            ctx.lineJoin = 'round';
            ctx.lineWidth = 8;
            ctx.strokeStyle = '#3a2400';
            ctx.strokeText('LEVEL UP!', 0, 0);
            // A shine sweeping across the gold, once, as it lands.
            const gold = ctx.createLinearGradient(-200, 0, 200, 0);
            const sweep = Math.min(1, Math.max(0, (t - POP_MS) / 600));
            gold.addColorStop(0, '#ffd23a');
            gold.addColorStop(Math.max(0, sweep - 0.12), '#ffd23a');
            gold.addColorStop(sweep, '#fffbe0');
            gold.addColorStop(Math.min(1, sweep + 0.12), '#ffd23a');
            gold.addColorStop(1, '#ffd23a');
            ctx.fillStyle = gold;
            ctx.fillText('LEVEL UP!', 0, 0);
            ctx.restore();

            ctx.font = Game.font(26);
            ctx.lineWidth = 5;
            ctx.strokeStyle = 'rgba(0,0,0,0.8)';
            ctx.strokeText('Level ' + b.level, W / 2, cy + 26);
            ctx.fillStyle = '#fff';
            ctx.fillText('Level ' + b.level, W / 2, cy + 26);
            ctx.font = Game.font(17);
            ctx.fillStyle = '#9fe89a';
            ctx.fillText(this.gainsText(b.gains) + '   HP restored', W / 2, cy + 58);
            ctx.restore();
        },

        /** Take the banner down (a new run). */
        reset() {
            banner = null;
        }
    };

    // Out of a fight, at once; in one, the battle screen calls levelUp as the story tells it.
    Game.Events.on('player.levelUp', e => { if (!Game.Battle.current()) api.levelUp(e); });
    Game.Events.on('game.resetStart', () => api.reset());
    return api;
})();
