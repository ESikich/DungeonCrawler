"""Contact sheet: every tree sprite at 4x on grass, plus a mock scene per season."""
import os, sys, random
from PIL import Image, ImageDraw

D = sys.argv[1]
OUT = sys.argv[2]
Z = 4
T = 32 * Z
GRASS = {'spring': (58, 146, 60), 'summer': (38, 130, 55), 'fall': (104, 116, 50),
         'late': (118, 102, 58), 'winter': (220, 228, 238)}

def load(n):
    return Image.open(os.path.join(D, n + '.png')).convert('RGBA')

def big(im, z=Z):
    return im.resize((32 * z, 32 * z), Image.NEAREST)

rows = [
    ('Spring', 'spring', ['spring_buds', 'spring_blossom', 'spring_leafout', 'spring_full']),
    ('Summer', 'summer', ['summer']),
    ('Fall: turning', 'fall', ['fall_turning', 'fall_turning_more', 'fall_mixed_peak', 'fall_mixed_thin']),
    ('Yellow (aspen/birch)', 'fall', ['fall_yellow_peak', 'fall_yellow_thin', 'fall_yellow_sparse', 'bare']),
    ('Orange (sugar maple)', 'fall', ['fall_orange_peak', 'fall_orange_thin', 'fall_orange_sparse', 'bare']),
    ('Red (red maple)', 'fall', ['fall_red_peak', 'fall_red_thin', 'fall_red_sparse', 'bare']),
    ('Russet (oak)', 'late', ['fall_russet_peak', 'fall_russet_thin', 'fall_russet_sparse', 'oak_winter']),
    ('Winter', 'winter', ['bare', 'bare_snow', 'oak_winter_snow', 'pine', 'pine_snow']),
]
LABEL_W = 200
cols = max(len(r[2]) for r in rows)
pad = 10
sheet = Image.new('RGBA', (LABEL_W + cols * (T + pad), len(rows) * (T + pad + 14)), (24, 24, 28, 255))
d = ImageDraw.Draw(sheet)
for r, (label, g, names) in enumerate(rows):
    y = r * (T + pad + 14)
    d.text((8, y + T // 2), label, fill=(230, 230, 230))
    for c, n in enumerate(names):
        x = LABEL_W + c * (T + pad)
        cell = Image.new('RGBA', (T, T), GRASS[g] + (255,))
        im = big(load('tree_' + n))
        cell.alpha_composite(im)
        sheet.alpha_composite(cell, (x, y))
        d.text((x, y + T + 1), n, fill=(160, 160, 170))
sheet.save(os.path.join(OUT, 'sheet_trees.png'))

# --- mock scenes: a little lakeshore wood per season ---------------------
MW, MH = 14, 9
rnd = random.Random(42)
layout = []
for y in range(MH):
    row = []
    for x in range(MW):
        if x >= 10 and y >= 2:
            row.append('W' if x > 10 or y > 4 else 'S')
        elif rnd.random() < 0.35 and not (x >= 9 and y >= 2):
            row.append('T')
        else:
            row.append('g' if rnd.random() < 0.6 else ('G' if rnd.random() < 0.5 else 'd'))
    layout.append(row)
species = [[rnd.choice(['yellow', 'orange', 'red', 'russet', 'pine', 'yellow', 'orange'])
            for _ in range(MW)] for _ in range(MH)]

def scene(season):
    z = 2
    tz = 32 * z
    im = Image.new('RGBA', (MW * tz, MH * tz))
    gk = {'spring': 'spring', 'summer': 'summer', 'fall': 'fall', 'late_fall': 'late_fall', 'winter': 'winter'}[season]
    wk = {'spring': 'spring', 'summer': 'summer', 'fall': 'fall', 'late_fall': 'fall', 'winter': 'winter'}[season]
    for y in range(MH):
        for x in range(MW):
            ch = layout[y][x]
            if ch == 'W':
                n = f'water_{wk}_{0 if x > 12 else 1}'
                if season == 'winter' and (x + y) % 5 == 0:
                    n = 'ice_crack'
            elif ch == 'S':
                n = f'water_{wk}_2'
            else:
                n = f'ground_{gk}_' + {'d': '0', 'g': '1', 'G': '2', 'T': '1'}[ch]
                if season == 'fall' and (x * 3 + y) % 4 == 0:
                    n = 'litter_fall'
                if season == 'late_fall' and (x + y * 2) % 2 == 0:
                    n = 'litter_late'
                if season == 'winter' and (x * 5 + y) % 3 == 0:
                    n = 'snow_sparkle'
            im.alpha_composite(big(load(n), z), (x * tz, y * tz))
    for y in range(MH):
        for x in range(MW):
            if layout[y][x] != 'T':
                continue
            sp = species[y][x]
            if sp == 'pine':
                n = 'pine_snow' if season == 'winter' else 'pine'
            elif season == 'spring':
                n = ['spring_buds', 'spring_blossom', 'spring_leafout', 'spring_full'][(x + y) % 4]
            elif season == 'summer':
                n = 'summer'
            elif season == 'fall':
                n = f'fall_{sp}_peak' if (x + y) % 3 else 'fall_turning'
            elif season == 'late_fall':
                n = {'yellow': 'bare', 'orange': 'fall_orange_sparse', 'red': 'fall_red_thin',
                     'russet': 'fall_russet_thin'}[sp]
            else:
                n = 'oak_winter_snow' if sp == 'russet' else 'bare_snow'
            im.alpha_composite(big(load('tree_' + n), z), (x * tz, y * tz))
    return im

seasons = ['spring', 'summer', 'fall', 'late_fall', 'winter']
scenes = [scene(s) for s in seasons]
sw, sh = scenes[0].size
out = Image.new('RGBA', (sw * 2 + 10, (sh + 20) * 3), (24, 24, 28, 255))
d = ImageDraw.Draw(out)
for i, (s, im) in enumerate(zip(seasons, scenes)):
    x, y = (i % 2) * (sw + 10), (i // 2) * (sh + 20)
    d.text((x + 4, y + 4), s.replace('_', ' '), fill=(230, 230, 230))
    out.alpha_composite(im, (x, y + 18))
out.save(os.path.join(OUT, 'sheet_scenes.png'))
print('ok')
