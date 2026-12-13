// Opt-in three-minute session on the real aiming, fishing, and catch screens.
Game.Save.useStore(null);
Game.Controller.initGame();
Game.state.day = (195 - Game.Climate.dayOfYear(0) + 365) % 365;
Game.state.timeMinutes = 6 * 60;
Game.Weather.force = 0;
Game.Areas.enterShore(1, 0, Game.Tile.water());
const inventory = Game.ECS.getComponent(Game.world.playerEid, 'inventory');
inventory.items.push(Game.Items.dataFor('fishingPole'), Game.Items.dataFor('tackleBox'));
Game.Tackle.state().rig = 'bobber-worm';
Game.Tackle.state().bait.worm = 99;
Game.Screens.open('cast', {target: Game.Fishing.startTarget()});

const panel = document.createElement('output');
panel.style.cssText = 'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:1000;background:#172018;color:white;padding:.4em .8em;font:15px system-ui;text-align:center;pointer-events:none';
document.body.append(panel);
panel.textContent = 'Bobber playtest · Arrows aim · Enter casts and starts the 3-minute timer · Space sets the hook';

let casts = 0, bites = 0, landed = 0;
let elapsed = 0, since = null, ended = false;
const duration = 180000;
const activeTime = () => elapsed + (since === null ? 0 : performance.now() - since);
document.addEventListener('visibilitychange', () => {
    elapsed = activeTime();
    since = casts && !ended && !document.hidden && elapsed < duration ? performance.now() : null;
});

const F = Game.Fishing;
const startCast = F.startCast;
F.startCast = (...args) => {
    const run = startCast(...args);
    if (run.ok && !ended && activeTime() < duration) {
        if (run.plan.rig?.id !== 'bobber-worm') {
            if (casts) {
                elapsed = activeTime();
                since = null;
                ended = true;
            }
        } else {
            if (!casts && !document.hidden) since = performance.now();
            casts++;
        }
    }
    return run;
};
const updateFishing = F.updateFishing;
F.updateFishing = (run, seconds) => {
    const previous = run.phase;
    const phase = updateFishing(run, seconds);
    if (!ended && run.plan.rig?.id === 'bobber-worm' && activeTime() < duration) {
        if (previous === 'wait' && phase === 'bite') bites++;
        if (previous === 'reel' && phase === 'done' && run.result.caught) landed++;
    }
    return phase;
};

const timer = setInterval(() => {
    if (!casts) return;
    const ms = Math.min(duration, activeTime());
    const done = ended || ms >= duration;
    const time = done ? 'Finished' : Math.ceil((duration - ms) / 1000) + 's left';
    panel.textContent = time + ' · ' + casts + ' casts · ' + bites + ' bites · ' + landed + ' landed · '
        + (landed * 60000 / Math.max(1, ms)).toFixed(2) + ' fish/min';
    if (done) clearInterval(timer);
}, 200);
