"""Plot the slowest walking rAF callback in each --profile-route capture.

Usage: python scripts/route-flamechart.py before.cpuprofile after.cpuprofile output.svg [walk|slide]
Uses the sibling Chrome trace to align route markers and callback boundaries.
"""
import bisect
import json
import sys
from collections import defaultdict
from html import escape
from pathlib import Path


def capture(path, phase='walk'):
    marks, callbacks = [], []
    # Chrome's streamed JSON has one event per line. Large traces stay on disk.
    with path.with_suffix('.trace.json').open(encoding='utf-8') as stream:
        for line in stream:
            if '"name":"route:' not in line and '"name":"FireAnimationFrame"' not in line:
                continue
            event = json.loads(line.strip().rstrip(','))
            if event['name'].startswith('route:'):
                marks.append((event['ts'], event['name'][6:], event['tid']))
            elif event['ph'] == 'X':
                callbacks.append((event['dur'], event['ts'], event['tid']))
    marks.sort()
    times = [mark[0] for mark in marks]

    def in_phase(callback):
        _, ts, tid = callback
        index = bisect.bisect_right(times, ts) - 1
        return index >= 0 and marks[index][1].endswith('/' + phase) and marks[index][2] == tid

    duration, start, _ = max(filter(in_phase, callbacks))
    profile = json.loads(path.read_text(encoding='utf-8'))
    nodes = {node['id']: node for node in profile['nodes']}
    parents = {child: node['id'] for node in nodes.values() for child in node.get('children', [])}
    rows = defaultdict(list)
    ts = profile['startTime']
    for node, delta in zip(profile['samples'], profile['timeDeltas']):
        previous, ts = ts, ts + delta
        if previous >= start + duration:
            break
        if ts <= start:
            continue
        stack = []
        while node in nodes:
            stack.append(nodes[node]['callFrame']['functionName'] or '(anonymous)')
            node = parents.get(node)
        stack.reverse()
        # Show the game call tree below its rAF loop, including browser work.
        if 'loop' in stack:
            stack = stack[stack.index('loop'):]
        else:
            stack = [name for name in stack if name != '(root)']
        left, right = max(previous, start) - start, min(ts - start, duration)
        for level in range(len(stack)):
            branch = tuple(stack[:level + 1])
            row = rows[level]
            if row and row[-1][0] == branch and row[-1][2] == left:
                row[-1][2] = right
            else:
                row.append([branch, left, right])
    if not rows:
        raise ValueError('CPU samples do not overlap the selected callback')
    return duration, rows, marks[bisect.bisect_right(times, start) - 1][1]


def plot(paths, output, phase='walk'):
    captures = [capture(path, phase) for path in paths]
    width = 1160
    limit = max(16667, *(duration for duration, _, _ in captures))
    scale = (width - 60) / limit
    body = []
    y = 35
    colors = ['#a5cecc', '#87bfbe', '#80afba', '#c9bd94', '#f4b179', '#e39b64']
    for label, (duration, rows, scene) in zip(['Before', 'After'], captures):
        body.append(f'<text x="24" y="{y}" font-size="21">{label} · {scene} · {duration / 1000:.1f} ms</text>')
        y += 12
        top = y
        for level, spans in sorted(rows.items()):
            for branch, left, right in spans:
                name = escape(branch[-1])
                x, w = 24 + left * scale, (right - left) * scale
                color = colors[level % len(colors)]
                body.append(f'<g><title>{name} ({(right-left)/1000:.2f} ms)</title>'
                            f'<rect x="{x:.2f}" y="{y}" width="{w:.2f}" height="17" fill="{color}"/>')
                if w > 8 + len(name) * 7.5:
                    body.append(f'<text x="{x+3:.2f}" y="{y+13}" font-size="12">{name}</text>')
                body.append('</g>')
            y += 18
        x = 24 + 16667 * scale
        body.append(f'<path d="M{x:.2f} {top}V{y}" stroke="#343b49" stroke-dasharray="4 3"/>')
        y += 34
    body.append(f'<text x="24" y="{y}" font-size="14">Elapsed time on a common scale · dashed line = 16.7 ms (60 Hz) · hover a span for its sampled duration</text>')
    output.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {y+22}">'
                      '<rect width="100%" height="100%" fill="#fff"/><g font-family="sans-serif" fill="#192c32">'
                      + ''.join(body) + '</g></svg>', encoding='utf-8')


if __name__ == '__main__':
    before, after, target = map(Path, sys.argv[1:4])
    plot([before, after], target, sys.argv[4] if len(sys.argv) > 4 else 'walk')
