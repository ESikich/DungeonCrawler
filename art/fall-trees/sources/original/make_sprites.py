"""Seasonal tree sprite + ground/water swatch generator (draft, for review)."""
import math, os, sys, random
from PIL import Image, ImageDraw

SRC = sys.argv[1]
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)

base = Image.open(SRC).convert('RGBA')
W = H = 32

def px(im, x, y):
    return im.getpixel((x, y))

def is_canopy(p):
    r, g, b, a = p
    return a > 0 and g > r and g >= b

def lum(p):
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]

canopy = {(x, y) for y in range(H) for x in range(W) if is_canopy(px(base, x, y))}
cl = sorted(lum(px(base, x, y)) for x, y in canopy)
lo, hi = cl[int(len(cl) * 0.02)], cl[int(len(cl) * 0.98)]

def shade(x, y):
    """0..1 brightness of the original canopy pixel (keeps the painted shading)."""
    return max(0.0, min(1.0, (lum(px(base, x, y)) - lo) / (hi - lo)))

def ramp(colors, t):
    t = max(0.0, min(1.0, t)) * (len(colors) - 1)
    i = min(int(t), len(colors) - 2)
    f = t - i
    a, b = colors[i], colors[i + 1]
    return tuple(round(a[k] + (b[k] - a[k]) * f) for k in range(3))

def quant(t, n=6):
    return round(t * (n - 1)) / (n - 1)

# ---- palettes, dark -> light -------------------------------------------
PAL = {
    'spring':  [(34, 84, 30), (70, 130, 36), (118, 176, 52), (170, 214, 84), (214, 240, 140)],
    'turning': [(40, 82, 28), (92, 128, 30), (150, 160, 40), (205, 186, 60), (240, 214, 100)],
    'yellow':  [(96, 64, 12), (160, 112, 16), (212, 164, 28), (240, 204, 60), (255, 236, 128)],
    'orange':  [(110, 38, 10), (178, 74, 14), (224, 116, 24), (246, 158, 46), (255, 204, 96)],
    'red':     [(70, 10, 16), (128, 18, 22), (176, 34, 28), (214, 62, 38), (242, 112, 66)],
    'russet':  [(62, 32, 14), (102, 52, 20), (140, 78, 30), (168, 104, 46), (196, 136, 72)],
    'dead':    [(58, 38, 22), (90, 62, 34), (120, 88, 52), (146, 114, 72), (170, 140, 96)],
}

# ---- smooth value noise for leaf clumps --------------------------------
def make_noise(seed, cell):
    rnd = random.Random(seed)
    g = {}
    def val(ix, iy):
        if (ix, iy) not in g:
            g[(ix, iy)] = rnd.random()
        return g[(ix, iy)]
    def n(x, y):
        fx, fy = x / cell, y / cell
        ix, iy = math.floor(fx), math.floor(fy)
        tx, ty = fx - ix, fy - iy
        tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
        a = val(ix, iy) + (val(ix + 1, iy) - val(ix, iy)) * tx
        b = val(ix, iy + 1) + (val(ix + 1, iy + 1) - val(ix, iy + 1)) * tx
        return a + (b - a) * ty
    return n

def clump(seed):
    n1, n2 = make_noise(seed, 4.0), make_noise(seed + 99, 2.0)
    return lambda x, y: 0.7 * n1(x, y) + 0.3 * n2(x, y)

# ---- branch skeleton ----------------------------------------------------
TRUNK = [(140, 92, 46), (100, 65, 33), (58, 40, 25)]   # light, mid, dark (from tree.png)
SEGMENTS = [
    # x0, y0, x1, y1, width0, width1
    (15.5, 27, 15.5, 20, 4.6, 3.6),     # trunk
    (15.5, 20, 15.0, 7, 3.0, 1.2),      # leader
    (15.0, 8, 12.0, 1.5, 1.2, 1.0),
    (15.2, 9, 19.5, 2.0, 1.2, 1.0),
    (15.3, 13, 9.0, 7.5, 2.0, 1.1),     # upper left
    (9.0, 7.5, 6.5, 3.5, 1.1, 1.0),
    (14.8, 20, 8.0, 13.5, 2.6, 1.3),    # main left
    (8.0, 13.5, 3.5, 11.5, 1.2, 1.0),
    (10.0, 15.5, 2.5, 17.5, 1.3, 1.0),
    (8.5, 13.5, 6.5, 8.5, 1.0, 1.0),
    (16.2, 19, 22.5, 11.5, 2.6, 1.3),   # main right
    (22.5, 11.5, 25.5, 5.5, 1.2, 1.0),
    (22.5, 11.5, 28.5, 12.5, 1.1, 1.0),
    (19.5, 15.5, 28.5, 17.5, 1.3, 1.0),
    (15.8, 13, 21.0, 7.5, 1.6, 1.0),    # upper right
    (21.0, 7.5, 23.0, 4.0, 1.0, 1.0),
    (13.5, 23, 7.0, 20.5, 1.4, 1.0),    # low limbs
    (17.5, 23, 24.5, 20.5, 1.4, 1.0),
]

def seg_dist(px_, py_, s):
    x0, y0, x1, y1, w0, w1 = s
    dx, dy = x1 - x0, y1 - y0
    t = max(0.0, min(1.0, ((px_ - x0) * dx + (py_ - y0) * dy) / (dx * dx + dy * dy)))
    cx, cy = x0 + dx * t, y0 + dy * t
    return math.hypot(px_ - cx, py_ - cy), w0 + (w1 - w0) * t

branch = set()
for y in range(H):
    for x in range(W):
        for s in SEGMENTS:
            d, w = seg_dist(x + 0.5, y + 0.5, s)
            if d <= w / 2:
                branch.add((x, y))
                break
# keep the painted roots from the original sprite
roots = {(x, y) for y in range(26, H) for x in range(W)
         if px(base, x, y)[3] and not is_canopy(px(base, x, y))}

def branch_color(x, y):
    left = (x - 1, y) in branch
    right = (x + 1, y) in branch
    if not left:
        return TRUNK[0]
    if not right:
        return TRUNK[2]
    return TRUNK[1]

# tips: branch pixels with few branch neighbours (for buds / blossoms)
def tips():
    out = []
    for (x, y) in branch:
        if y > 18:
            continue
        nb = sum((x + dx, y + dy) in branch for dx in (-1, 0, 1) for dy in (-1, 0, 1) if dx or dy)
        if nb <= 2:
            out.append((x, y))
    return out

def bare(im):
    for (x, y) in branch:
        im.putpixel((x, y), branch_color(x, y) + (255,))
    for (x, y) in roots:
        im.putpixel((x, y), px(base, x, y))
    return im

# ---- tree builders ------------------------------------------------------
def leaf_color(palette, x, y, n=6):
    return ramp(PAL[palette], quant(shade(x, y), n))

def tree(palettes=('summer',), keep=1.0, seed=1, mix_seed=7, show_branches=None):
    """palettes: one or two palette names; two = patchy mix (clumps decide).
    keep: share of leaves still on the tree (1 = full canopy)."""
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    if show_branches is None:
        show_branches = keep < 1.0
    if show_branches:
        bare(im)
    else:
        im = base.copy()
        # remove nothing: summer canopy already hides the branches
    c = clump(seed)
    m = clump(mix_seed)
    for (x, y) in canopy:
        if keep < 1.0:
            # leaves fall from the outer, lower edges first; clumps hang on
            edge = min(1.0, math.hypot(x - 15.5, (y - 12) * 1.15) / 15.0)
            score = c(x, y) * 0.75 + edge * 0.25
            if score > keep:
                continue
        if palettes == ('summer',):
            col = px(base, x, y)[:3]
        else:
            name = palettes[0]
            if len(palettes) > 1 and m(x, y) * 0.8 + shade(x, y) * 0.35 > 0.62:
                name = palettes[1]
            if name == 'summer':
                col = px(base, x, y)[:3]
            else:
                col = leaf_color(name, x, y)
        im.putpixel((x, y), col + (255,))
    if show_branches:
        # trunk stays visible in front of the lowest leaves
        for (x, y) in branch:
            if y >= 22:
                im.putpixel((x, y), branch_color(x, y) + (255,))
        for (x, y) in roots:
            im.putpixel((x, y), px(base, x, y))
    return im

def with_snow(im, amount=1.0):
    im = im.copy()
    solid = {(x, y) for y in range(H) for x in range(W) if im.getpixel((x, y))[3]}
    snow = []
    for (x, y) in sorted(solid):
        if y < 1 or (x, y - 1) in solid:
            continue
        horiz = (x - 1, y) in solid or (x + 1, y) in solid
        if y < 25 and (horiz or (x - 1, y + 1) in solid or (x + 1, y + 1) in solid):
            snow.append((x, y - 1))
    rnd = random.Random(5)
    for (x, y) in snow:
        if rnd.random() < amount:
            im.putpixel((x, y), (238, 244, 252, 255))
            if (x, y + 1) in solid and rnd.random() < 0.5 * amount:
                im.putpixel((x, y + 1), (196, 210, 228, 255))
    return im

def with_buds(im, color=(170, 220, 90), light=(220, 246, 150), chance=1.0, seed=3):
    im = im.copy()
    rnd = random.Random(seed)
    for (x, y) in tips():
        if rnd.random() > chance:
            continue
        for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 0)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < W and 0 <= ny < H and rnd.random() < 0.7:
                im.putpixel((nx, ny), (light if dy < 0 else color) + (255,))
    return im

def blossom(seed=11):
    """Crabapple / cherry in bloom: bare branches covered in pink clumps."""
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    bare(im)
    c = clump(seed)
    pink = [(150, 60, 96), (206, 104, 140), (240, 156, 184), (252, 204, 220), (255, 240, 246)]
    for (x, y) in canopy:
        if y > 22:
            continue
        if c(x, y) < 0.52:
            im.putpixel((x, y), ramp(pink, quant(shade(x, y), 5)) + (255,))
    for (x, y) in branch:
        if y >= 21:
            im.putpixel((x, y), branch_color(x, y) + (255,))
    return im

# ---- an evergreen, so winter woods aren't only skeletons --------------
def pine(snow=False):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    greens = [(10, 40, 26), (16, 60, 36), (26, 84, 48), (44, 110, 62), (70, 136, 80)]
    tiers = [(1, 9, 5), (6, 16, 8), (11, 22, 11), (16, 27, 14)]  # top, bottom, half-width at bottom
    cx = 15.5
    filled = set()
    for top, bot, hw in tiers:
        for y in range(top, bot + 1):
            t = (y - top) / max(1, bot - top)
            half = 0.8 + hw * t
            for x in range(W):
                d = (x + 0.5 - cx)
                if abs(d) <= half:
                    # light from the upper left, droopy bottom row darker
                    s = 0.55 - d / (half + 1) * 0.45 - (0.25 if y == bot else 0) + (0.15 if y == top else 0)
                    # needle texture
                    if (x * 7 + y * 3) % 5 == 0:
                        s -= 0.18
                    im.putpixel((x, y), ramp(greens, quant(s, 5)) + (255,))
                    filled.add((x, y))
    for y in range(27, 32):
        for x in range(14, 18):
            im.putpixel((x, y), (TRUNK[0] if x == 14 else TRUNK[2] if x == 17 else TRUNK[1]) + (255,))
    if snow:
        for top, bot, hw in tiers:
            for x in range(W):
                col = [y for y in range(top, bot + 1) if (x, y) in filled]
                if not col:
                    continue
                y0 = col[0]
                if y0 > top and (x, y0 - 1) in filled:
                    continue
                d = x + 0.5 - cx
                im.putpixel((x, y0), (240, 246, 252, 255))
                if len(col) > 2 and (x + top) % 3:
                    im.putpixel((x, y0 + 1), ((214, 226, 240) if d < 0 else (182, 198, 222)) + (255,))
    return im

# ---- build the set ------------------------------------------------------
sprites = {}
sprites['summer'] = base.copy()
sprites['spring_buds'] = with_buds(bare(Image.new('RGBA', (W, H))))
sprites['spring_blossom'] = blossom()
sprites['spring_leafout'] = tree(('spring',), keep=0.55, seed=4)
sprites['spring_full'] = tree(('spring',), keep=1.0, show_branches=False)

sprites['fall_turning'] = tree(('summer', 'turning'), keep=1.0, show_branches=False)
sprites['fall_turning_more'] = tree(('turning', 'orange'), keep=1.0, show_branches=False, mix_seed=3)
for name in ('yellow', 'orange', 'red', 'russet'):
    sprites[f'fall_{name}_peak'] = tree((name,), keep=1.0, show_branches=False)
    sprites[f'fall_{name}_thin'] = tree((name,), keep=0.55, seed=2)
    sprites[f'fall_{name}_sparse'] = tree((name,), keep=0.34, seed=2)
sprites['fall_mixed_peak'] = tree(('orange', 'red'), keep=1.0, show_branches=False)
sprites['fall_mixed_thin'] = tree(('orange', 'yellow'), keep=0.55, seed=6)
sprites['bare'] = bare(Image.new('RGBA', (W, H)))
sprites['oak_winter'] = tree(('dead',), keep=0.35, seed=9)   # oaks keep brown leaves all winter
sprites['bare_snow'] = with_snow(sprites['bare'])
sprites['oak_winter_snow'] = with_snow(sprites['oak_winter'], 0.8)
sprites['pine'] = pine()
sprites['pine_snow'] = pine(snow=True)

for k, im in sprites.items():
    im.save(os.path.join(OUT, f'tree_{k}.png'))

# ---- ground + water swatches -------------------------------------------
GROUND = {
    #             dark grass       grass            light grass
    'spring':   [(40, 118, 48), (58, 146, 60), (86, 172, 74)],
    'summer':   [(28, 105, 45), (38, 130, 55), (52, 155, 68)],
    'fall':     [(74, 96, 40), (104, 116, 50), (138, 132, 64)],
    'late_fall':[(92, 80, 46), (118, 102, 58), (146, 126, 76)],
    'winter':   [(196, 208, 224), (220, 228, 238), (240, 244, 250)],
}
WATER = {
    #             deep             water            shallow
    'spring':   [(22, 76, 150), (36, 100, 186), (70, 150, 206)],
    'summer':   [(18, 72, 160), (30, 100, 200), (62, 156, 224)],
    'fall':     [(20, 60, 120), (32, 84, 150), (66, 124, 170)],
    'winter':   [(150, 186, 214), (178, 208, 230), (206, 226, 240)],  # frozen: ice
}

def litter_tile(base_col, seed, density=0.12):
    """Grass tile with fallen leaves scattered on it (overlay idea)."""
    rnd = random.Random(seed)
    im = Image.new('RGBA', (W, H), base_col + (255,))
    leaf_pals = [PAL['yellow'], PAL['orange'], PAL['red'], PAL['russet']]
    for _ in range(int(W * H * density / 3)):
        x, y = rnd.randrange(W - 1), rnd.randrange(H - 1)
        pal = rnd.choice(leaf_pals)
        im.putpixel((x, y), ramp(pal, 0.75) + (255,))
        im.putpixel((x + 1, y), ramp(pal, 0.45) + (255,))
        if rnd.random() < 0.5:
            im.putpixel((x, y + 1), ramp(pal, 0.3) + (255,))
    return im

def snow_tile(base_col, seed):
    rnd = random.Random(seed)
    im = Image.new('RGBA', (W, H), base_col + (255,))
    for _ in range(18):
        x, y = rnd.randrange(W), rnd.randrange(H)
        im.putpixel((x, y), (255, 255, 255, 255) if rnd.random() < 0.6 else (186, 200, 220, 255))
    return im

def ice_tile(base_col, seed):
    rnd = random.Random(seed)
    im = Image.new('RGBA', (W, H), base_col + (255,))
    d = ImageDraw.Draw(im)
    x, y = rnd.randrange(4, 28), 0
    pts = [(x, y)]
    while y < H:
        x += rnd.choice((-2, -1, 1, 2)); y += rnd.randrange(3, 7)
        pts.append((x, y))
    d.line(pts, fill=tuple(min(255, c + 30) for c in base_col) + (255,))
    return im

swatch = {}
for s, cols in GROUND.items():
    for i, c in enumerate(cols):
        swatch[f'ground_{s}_{i}'] = Image.new('RGBA', (W, H), c + (255,))
for s, cols in WATER.items():
    for i, c in enumerate(cols):
        swatch[f'water_{s}_{i}'] = Image.new('RGBA', (W, H), c + (255,))
swatch['litter_fall'] = litter_tile(GROUND['fall'][1], 1)
swatch['litter_late'] = litter_tile(GROUND['late_fall'][1], 2, 0.2)
swatch['snow_sparkle'] = snow_tile(GROUND['winter'][1], 3)
swatch['ice_crack'] = ice_tile(WATER['winter'][1], 4)
for k, im in swatch.items():
    im.save(os.path.join(OUT, f'{k}.png'))

print(len(sprites), 'tree sprites,', len(swatch), 'swatches ->', OUT)
