"""Lift the shadows of the published Classic Chrome / Classic Neg. STD cubes (2026-12-21).

Why: same-scene pairs (FUJIFILM X-E5 camera JPG vs LUMIX L10 JPG with these cubes in camera,
aligned and brightness-matched, artifacts/easy-mode/align.py) agree in midtones and highlights,
but the L10 is about one stop darker in the darkest quarter. The X-E5 settings (DR100/DR200,
+1 EV) do not explain it: the gap is the same across DR settings. The cubes press shadows harder
than the camera does (Classic Chrome grey 0.10 -> 0.04).

How: measured tone map (L10 -> Fuji, sRGB-encoded luminance, pooled percentiles, 7 Classic
Chrome and 8 Classic Neg. pairs) becomes a smooth monotone curve that is identity from 0.55 up
and keeps black at 0. It is applied to each cube output as a luminance ratio (hue and the
saturation ratio unchanged). Originals kept in artifacts/fuji-shadow-lift/before/.

Run from film-lab/:  .venv/bin/python -m pipeline.fuji_shadow_lift
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
KEEP = ROOT / "artifacts/fuji-shadow-lift"
TOP = 0.55  # identity from here up

# (L10 output, Fuji) in sRGB-encoded luminance, measured bins up to TOP (see docstring).
MAPS = {
    "fuji_sim_classic_chrome": ("fuji-classic-chrome-s1ii-std.cube",
        [(0.03, 0.04), (0.08, 0.14), (0.12, 0.21), (0.18, 0.26), (0.23, 0.30), (0.28, 0.35),
         (0.33, 0.38), (0.38, 0.42), (0.43, 0.46), (0.47, 0.50)]),
    "fuji_sim_classic_neg": ("fuji-classic-neg-s1ii-std.cube",
        [(0.03, 0.03), (0.08, 0.11), (0.12, 0.17), (0.18, 0.22), (0.23, 0.28), (0.28, 0.35),
         (0.33, 0.37), (0.38, 0.41), (0.43, 0.45), (0.47, 0.49)]),
}

lin = lambda x: np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4)
enc = lambda y: np.where(y <= 0.0031308, y * 12.92, 1.055 * np.clip(y, 0, None) ** (1 / 2.4) - 0.055)
W = np.array([0.2126, 0.7152, 0.0722])


def curve(points):
    pts = [(0.0, 0.0)] + list(points) + [(TOP, TOP), (0.7, 0.7), (1.0, 1.0)]
    x, y = map(np.array, zip(*pts))
    y = np.maximum.accumulate(y)  # monotone
    return PchipInterpolator(x, y)


def lift(rgb: np.ndarray, f) -> np.ndarray:
    Y = lin(rgb) @ W
    Ye = enc(Y)
    target = lin(np.clip(f(np.clip(Ye, 0, 1)), 0, 1))
    ratio = np.where(Y > 1e-6, target / np.maximum(Y, 1e-6), 1.0)
    out = enc(np.clip(lin(rgb) * ratio[..., None], 0, 1))
    return np.where((Ye >= TOP)[..., None], rgb, out)


def main() -> None:
    (KEEP / "before").mkdir(parents=True, exist_ok=True)
    catalog_path = PUBLIC / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    prov_path = PUBLIC / "supplied-fuji/provenance.json"
    prov = json.loads(prov_path.read_text())
    for stock_id, (name, points) in MAPS.items():
        path = PUBLIC / "supplied-fuji" / name
        before = KEEP / "before" / name
        if not before.exists():
            shutil.copyfile(path, before)
        old_sha = hashlib.sha256(before.read_bytes()).hexdigest()  # the file this lift replaces
        lines = before.read_text().splitlines()
        head = [l for l in lines if not (l[:1].isdigit() or l[:1] == "-")]
        rows = np.array([[float(v) for v in l.split()] for l in lines if l[:1].isdigit() or l[:1] == "-"])
        new = np.clip(lift(rows, curve(points)), 0, 1)
        at = next(i for i, l in enumerate(head) if l.startswith("LUT_3D_SIZE"))
        head[at:at] = ["# Shadow lift 2026-12-21: darkest quarter raised to match X-E5 camera JPGs of the same",
                       "# scenes (L10 pairs); midtones and highlights (encoded luminance >= 0.55) unchanged."]
        path.write_text("\n".join(head + [f"{r:.6f} {g:.6f} {b:.6f}" for r, g, b in new]) + "\n")
        data = path.read_bytes()
        sha, size = hashlib.sha256(data).hexdigest(), len(data)
        for look in catalog["suppliedFuji"]["looks"]:
            if look["stock"]["id"] == stock_id:
                look["std"].update(bytes=size, sha256=sha)
                if look["stock"].get("sha256") == old_sha:
                    look["stock"]["sha256"] = sha
        def walk(node):
            if isinstance(node, dict):
                if node.get("name") == name and "sha256" in node and "bytes" in node:
                    node.update(bytes=size, sha256=sha)
                for v in node.values(): walk(v)
            elif isinstance(node, list):
                for v in node: walk(v)
        walk(prov)
        rec = next(l for l in prov["looks"] if l["id"] == stock_id)
        nums = [l for l in path.read_text().splitlines() if l[:1].isdigit() or l[:1] == "-"]
        vals = np.array([[float(v) for v in l.split()] for l in nums])
        rec.update(numericRowsSha256=hashlib.sha256("".join(" ".join(l.split()) + "\n" for l in nums).encode()).hexdigest(),
                   minimum=float(f"{vals.min():.6f}"), maximum=float(f"{vals.max():.6f}"), numericRowsUnchanged=False)
        rep = rec["repair"]
        if rep.get("shadowLift") is None:  # first run: the file being replaced is the sky-repair version
            rep["shadowLift"] = {"method": "film-lab-fuji-shadow-lift-2026-12-21", "date": "2026-12-21",
                                 "replacedSha256": old_sha, "identityFromEncodedLuma": TOP,
                                 "measuredFrom": "X-E5 vs L10 same-scene camera JPG pairs",
                                 "curve": [list(p) for p in points]}
            rep["earlierDistributedSha256"] = rep["previousDistributedSha256"]
            rep["previousDistributedSha256"] = old_sha
            rep["method"] = "film-lab-fuji-sky-repair-2026-11-13 + film-lab-fuji-shadow-lift-2026-12-21"
        g = np.array([0.05, 0.1, 0.2, 0.3, 0.46, 0.6, 0.8])
        print(name, "grey:", " ".join(f"{a:.2f}" for a in g), "| lift:", " ".join(f"{v:.2f}" for v in curve(points)(g)))
    catalog_path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")
    prov_path.write_text(json.dumps(prov, indent=2, ensure_ascii=False) + "\n")
    data = prov_path.read_bytes()
    catalog["suppliedFuji"]["provenance"].update(bytes=len(data), sha256=hashlib.sha256(data).hexdigest())
    catalog_path.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
