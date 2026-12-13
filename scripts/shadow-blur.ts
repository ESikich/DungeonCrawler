// Rebuild from the repo root with AssemblyScript 0.28.9:
// npx --yes -p assemblyscript@0.28.9 asc scripts/shadow-blur.ts -O3 --runtime stub -o assets/shadow-blur.wasm
function get(ptr: usize, i: i32): f64 {
    return load<f32>(ptr + (<usize>i << 2));
}

function put(ptr: usize, i: i32, v: f64): void {
    store<f32>(ptr + (<usize>i << 2), <f32>v);
}

export function gaussian(buf: usize, temp: usize, kernel: usize, w: i32, h: i32, r: i32): void {
    for (let pass = 0; pass < 2; pass++) {
        const src = pass == 0 ? buf : temp, dst = pass == 0 ? temp : buf;
        const stride = pass == 0 ? 1 : w;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = y*w+x;
                const lo = max(-r, pass == 0 ? -x : -y);
                const hi = min(r, pass == 0 ? w-1-x : h-1-y);
                let v: f64 = 0;
                for (let k = lo; k <= hi; k++) v += get(src,i+k*stride) * get(kernel,r+k);
                put(dst,i,v);
            }
        }
    }
}

function box(src: usize, dst: usize, len: i32, n: i32, r: i32, step: i32, stride: i32): void {
    const inv: f64 = 1.0 / <f64>(2*r+1);
    for (let line = 0; line < n; line++) {
        const base = line*stride;
        let acc: f64 = 0;
        for (let k = 0; k <= min(r,len-1); k++) acc += get(src,base+k*step);
        for (let i = 0; i < len; i++) {
            put(dst,base+i*step,acc*inv);
            if (i+r+1 < len) acc += get(src,base+(i+r+1)*step);
            if (i-r >= 0) acc -= get(src,base+(i-r)*step);
        }
    }
}

export function boxes(buf: usize, temp: usize, w: i32, h: i32, narrow: i32, passes: i32): void {
    for (let i = 0; i < 3; i++) {
        const radius = ((i < passes ? narrow : narrow+2)-1)/2;
        box(buf,temp,w,h,radius,1,w);
        box(temp,buf,h,w,radius,w,1);
    }
}
