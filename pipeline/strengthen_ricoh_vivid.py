"""Ricoh Vivid: bring the chroma of reds, oranges and browns up to the GR IV table.

The Adobe-based Vivid hardly moves dark browns and oranges (+4 % where the camera's table gives
+12 %). Lightness, hue, greys and every other colour stay as they are: only chroma grows, by the
smoothed ratio of the two cubes. Writes OUT; import_ricoh_looks.py publishes it.

    .venv/bin/python pipeline/strengthen_ricoh_vivid.py VIVID.cube TABLE.cube OUT.cube
"""
import sys
import numpy as np
from scipy.ndimage import gaussian_filter

N = 33
TO_LMS = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]])
TO_LAB = np.array([[.2104542553, .7936177850, -.0040720468], [1.9779984951, -2.4285922050, .4505937099], [.0259040371, .7827717662, -.8086757660]])
FULL, FADE = (5, 65), 35  # OKLab hue of the input that gets all of it, and degrees of fading out


def read(path):
    return np.array([l.split() for l in open(path) if l[:1] in '0123456789-'], float).reshape(N, N, N, 3)


def lab(c):
    c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    return np.cbrt(c @ TO_LMS.T) @ TO_LAB.T


def rgb(l):
    c = (l @ np.linalg.inv(TO_LAB).T) ** 3 @ np.linalg.inv(TO_LMS).T
    return np.where(c <= .0031308, c * 12.92, 1.055 * np.clip(c, 1e-9, None) ** (1 / 2.4) - .055)


def strengthen(vivid, table):
    g = np.linspace(0, 1, N)
    b_, g_, r_ = np.meshgrid(g, g, g, indexing='ij')
    x, v, t = (lab(c) for c in (np.stack([r_, g_, b_], -1), vivid, table))
    chroma = lambda c: np.hypot(c[..., 1], c[..., 2])
    known = np.clip(chroma(x) / .04 - .5, 0, 1)  # near grey the ratio is noise
    ratio = np.clip(chroma(t) / np.maximum(chroma(v), 1e-4), 1, 1.25)
    gain = gaussian_filter(ratio * known, 2, mode='nearest') / np.maximum(gaussian_filter(known, 2, mode='nearest'), 1e-3)
    hue = np.degrees(np.arctan2(x[..., 2], x[..., 1]))
    middle, half = sum(FULL) / 2, (FULL[1] - FULL[0]) / 2
    away = np.clip((np.abs((hue - middle + 180) % 360 - 180) - half) / FADE, 0, 1)
    part = (1 + np.cos(np.pi * away)) / 2 * known
    # Where the screen has no room for more colour, take what fits, so no channel clips.
    want, out = 1 + (gain - 1) * part, vivid.copy()
    room = np.zeros(want.shape)
    for step in np.linspace(0, 1, 41):
        c = rgb(np.concatenate([v[..., :1], v[..., 1:] * (1 + (want - 1) * step)[..., None]], -1))
        room = np.where(((c >= -.002) & (c <= 1.002)).all(-1), step, room)
    grow = gaussian_filter((want - 1) * room, .8, mode='nearest') * (part > 0)
    c = rgb(np.concatenate([v[..., :1], v[..., 1:] * (1 + grow)[..., None]], -1))
    return np.where((grow > 1e-4)[..., None], np.clip(c, 0, 1), vivid)


if __name__ == '__main__':
    source, table, out = sys.argv[1:]
    head = [l for l in open(source) if l[:1] not in '0123456789-']
    new = strengthen(read(source), read(table))
    with open(out, 'w') as f:
        f.writelines(head)
        f.writelines('%.6f %.6f %.6f\n' % tuple(v) for v in new.reshape(-1, 3))
