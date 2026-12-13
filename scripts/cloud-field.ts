// AssemblyScript experiment. Build from the repo root:
// npx --yes -p assemblyscript@0.28.9 asc scripts/cloud-field.ts -O3 --runtime stub -o perf-results/cloud-field.wasm
// The host provides the output address in linear memory. No per-cell JS calls.
function hash(x: i32, y: i32, salt: u32): f64 {
    let h = <u32>x * 374761393 ^ <u32>y * 668265263 ^ salt;
    h = (h ^ (h >>> 13)) * 1274126177;
    return <f64>(h ^ (h >>> 16)) / 4294967296.0;
}

function noise(x: f64, y: f64, salt: u32): f64 {
    const ix = <i32>Math.floor(x), iy = <i32>Math.floor(y);
    const fx = x - Math.floor(x), fy = y - Math.floor(y);
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, salt), b = hash(ix + 1, iy, salt);
    const c = hash(ix, iy + 1, salt), d = hash(ix + 1, iy + 1, salt);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function fill(out: usize, stride: i32, width: i32, height: i32,
    originX: f64, originY: f64, step: f64, seed: i32, scale: f64, stretch: f64, warp: f64, octaves: i32): void {
    const salt = <u32>seed * 2246822519;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            let wx = (originX + x * step) / (scale * stretch);
            let wy = (originY + y * step) / scale;
            wx += (noise(wx * 0.7 + 31.3, wy * 0.7, salt) - 0.5) * warp * 2;
            wy += (noise(wx * 0.7, wy * 0.7 + 47.9, salt) - 0.5) * warp * 2;
            let sum: f64 = 0, total: f64 = 0, amp: f64 = 0.5;
            for (let o = 0; o < octaves; o++) {
                sum += noise(wx, wy, salt) * amp;
                total += amp;
                wx = wx * 2.07 + 13.7;
                wy = wy * 2.07 + 7.1;
                amp *= 0.5;
            }
            store<f64>(out + (<usize>(y * stride + x) << 3), sum / total);
        }
    }
}
