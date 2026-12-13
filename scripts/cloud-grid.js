// Injected only by the cloud profiler. Store a half-cell world-space grid and
// reuse its overlapping samples when the camera or wind moves the viewport.
module.exports = function cloudGrid(wasm) {
    let current, spare, output, key, left, top;
    const api = {mode: 'baseline', stats: {}, reset, sample};
    function reset(mode) {
        api.mode = mode;
        api.stats = {walk: {ms: 0, builds: 0}, slide: {ms: 0, builds: 0}, fieldSamples: 0};
        key = null;
    }
    function sample(x, y, step, cols, rows) {
        const clouds = Game.Clouds, seed = Game.world.overworldSeed;
        const cached = api.mode.startsWith('cached');
        const width = cached ? cols * 2 : cols, height = cached ? rows * 2 : rows;
        const stride = cached ? step / 2 : step;
        const gx = Math.floor(x / stride), gy = Math.floor(y / stride);
        const newKey = [api.mode, seed, step, cols, rows, clouds.SCALE, clouds.STRETCH, clouds.WARP, clouds.OCTAVES].join('|');
        const valid = newKey === key;
        if (!valid) {
            // Reserve a page before the experiment buffers for module static data.
            const bytes = 65536 + 2 * width * height * 8;
            const missing = bytes - wasm.memory.buffer.byteLength;
            if (missing > 0) wasm.memory.grow(Math.ceil(missing / 65536));
            current = new Float64Array(wasm.memory.buffer, 65536, width * height);
            spare = new Float64Array(wasm.memory.buffer, 65536 + width * height * 8, width * height);
            output = new Float64Array(cols * rows);
            key = newKey;
        }
        function fill(x0, y0, x1, y1) {
            if (x1 <= x0 || y1 <= y0) return;
            api.stats.fieldSamples += (x1 - x0) * (y1 - y0);
            const originX = cached ? (gx + x0) * stride : x;
            const originY = cached ? (gy + y0) * stride : y;
            if (api.mode.endsWith('wasm')) {
                wasm.fill(current.byteOffset + (y0 * width + x0) * 8, width, x1-x0, y1-y0,
                    originX, originY, stride, seed, clouds.SCALE, clouds.STRETCH, clouds.WARP, clouds.OCTAVES);
            } else {
                for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
                    current[j*width+i] = clouds.field(originX+(i-x0)*stride, originY+(j-y0)*stride, 0);
                }
            }
        }
        if (!cached || !valid || Math.abs(gx-left) >= width || Math.abs(gy-top) >= height) {
            fill(0, 0, width, height);
        } else if (gx !== left || gy !== top) {
            const dx = gx-left, dy = gy-top;
            const x0 = Math.max(0,-dx), x1 = Math.min(width,width-dx);
            const y0 = Math.max(0,-dy), y1 = Math.min(height,height-dy);
            [spare, current] = [current, spare];
            for (let j = y0; j < y1; j++) {
                const from = (j+dy)*width + x0+dx;
                current.set(spare.subarray(from, from+x1-x0), j*width+x0);
            }
            fill(0,0,width,y0);
            fill(0,y1,width,height);
            fill(0,y0,x0,y1);
            fill(x1,y0,width,y1);
        }
        left = gx;
        top = gy;
        if (!cached) return current;
        const fx = x/stride-gx, fy = y/stride-gy;
        for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
            const k = j*2*width + i*2;
            const a = current[k] + fx*(current[k+1]-current[k]);
            const b = current[k+width] + fx*(current[k+width+1]-current[k+width]);
            output[j*cols+i] = a + fy*(b-a);
        }
        return output;
    }
    reset('baseline');
    return api;
};
