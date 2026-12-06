"""Render the indexed fall atlas at any point from gold (0) to crimson (1)."""
import argparse
import math
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent


def colorize(atlas, ramps, phase):
    if not 0 <= phase <= 1:
        raise ValueError("phase must be between 0 and 1")
    position = phase * (ramps.height - 1)
    low = math.floor(position)
    high = min(low + 1, ramps.height - 1)
    blend = position - low
    palette = atlas.getpalette()
    for shade in range(ramps.width):
        start = ramps.getpixel((shade, low))
        end = ramps.getpixel((shade, high))
        offset = 3 * (shade + 1)
        palette[offset:offset + 3] = [
            round(a + (b - a) * blend) for a, b in zip(start, end)
        ]
    result = atlas.copy()
    result.putpalette(palette)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", type=float)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    with Image.open(HERE / "fall_coverage.png") as atlas, Image.open(HERE / "foliage_ramps.png") as ramps:
        colorize(atlas, ramps, args.phase).save(args.output, transparency=0)
