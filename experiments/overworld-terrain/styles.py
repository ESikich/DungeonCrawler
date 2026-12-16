"""Classify the finished 25 by 17 tile grid, without using its seed or generator."""
from functools import lru_cache


def neighbors(i):
    x = i % 25
    if x: yield i - 1
    if x < 24: yield i + 1
    if i >= 25: yield i - 25
    if i < 400: yield i + 25


def components(tiles, kinds):
    remaining = {i for i, tile in enumerate(tiles) if tile in kinds}
    while remaining:
        group = [remaining.pop()]
        for cell in group:
            for other in neighbors(cell):
                if other in remaining:
                    remaining.remove(other)
                    group.append(other)
        yield group


def at_edge(i):
    return i < 25 or i >= 400 or i % 25 in (0, 24)


@lru_cache(maxsize=2048)
def terrain_style(tiles):
    grass, water, ocean = (tiles.count(k) for k in "045")
    if ocean:
        if 425 - water - ocean - tiles.count("6") >= 85:
            for sea in components(tiles, "5"):
                if len(sea) >= 64 and any(at_edge(i) for i in sea):
                    shore = sum(tiles[j] not in "456" for i in sea for j in neighbors(i))
                    if shore >= 10:
                        return "coast"
        return "other"
    if 10 <= water <= 119:
        # A bridge can cross a pond. Count only water when measuring its area.
        for body in components(tiles, "46"):
            area = sum(tiles[i] == "4" for i in body)
            if area >= max(10, water * .6) and not any(at_edge(i) for i in body):
                cells = set(body)
                if any({i + 1, i + 25, i + 26} <= cells for i in body):
                    return "pond"
    if 255 <= grass <= 400 and water <= 25:
        if any(len(meadow) >= 170 for meadow in components(tiles, "0")):
            return "plains"
    return "other"
