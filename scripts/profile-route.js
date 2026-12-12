// Shared capture for --profile-route in the desktop and phone runners.
const fs = require('node:fs');
const {sample} = require('./sleep-frames');
const planLeg = require('./overworld-leg');

module.exports = async function profileRoute(send, on, evaluate, prefix, sweep = false, shadowSource) {
    if (shadowSource) await evaluate(fs.readFileSync(shadowSource, 'utf8') + '\n;0');
    const replay = marks => evaluate(sweep ? `(${require('./camera-sweep')})(${marks})`
        : `(${sample})(true, ${planLeg}, ${marks})`);
    await replay(false);
    const done = new Promise(resolve => on(event => {
        if (event.method === 'Tracing.tracingComplete') resolve(event.params.stream);
    }));
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', {interval: 1000});
    await send('Tracing.start', {transferMode: 'ReturnAsStream', categories:
        'blink.user_timing,devtools.timeline,cc,gpu,viz,disabled-by-default-devtools.timeline.frame'});
    await send('Profiler.start');
    try {
        const result = await replay(true);
        const shadowDay = await evaluate('globalThis.shadowDayExperiment');
        if (shadowDay) result.shadowDay = shadowDay;
        fs.writeFileSync(prefix + '.json', JSON.stringify(result, null, 2));
    } finally {
        const {profile} = await send('Profiler.stop');
        fs.writeFileSync(prefix + '.cpuprofile', JSON.stringify(profile));
        await send('Tracing.end');
        const handle = await done;
        const file = fs.openSync(prefix + '.trace.json', 'w');
        try {
            let chunk;
            do {
                chunk = await send('IO.read', {handle, size: 1024 * 1024});
                fs.writeFileSync(file, chunk.data, chunk.base64Encoded ? 'base64' : 'utf8');
            } while (!chunk.eof);
        } finally {
            fs.closeSync(file);
            await send('IO.close', {handle});
            await send('Profiler.disable');
        }
    }
    console.log('Captured route, CPU profile and Chrome trace:', prefix);
};
