"""Publish sosang's own light looks as LUMIX Standard LUTs, with their easy-mode preview photos.

The cubes are made in artifacts/light-look (seven.py) and copied unchanged. Previews apply each
cube to the site's LUMIX Standard samples only.

Run from film-lab/ (--src: folder with the cubes):
    .venv/bin/python -m pipeline.import_sosang_looks
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
OUT = PUBLIC / "sosang-looks"
IMG = PUBLIC / "easy/img"

# file, catalog id, English name (also the file name), Korean name (the t() key)
LOOKS = [
    ("PeachSoda", "sosang_peach_soda", "Peach Soda", "복숭아 소다"),
    ("PinkLemonade", "sosang_pink_lemonade", "Pink Lemonade", "핑크 레모네이드"),
    ("WhiteShirt", "sosang_white_shirt", "White Shirt", "하얀 셔츠"),
    ("DawnPool", "sosang_dawn_pool", "Dawn Pool", "새벽 수영장"),
    ("ButterToast", "sosang_butter_toast", "Butter Toast", "버터 토스트"),
    ("FourPM", "sosang_four_pm", "Four PM", "오후 네 시"),
    ("MilkTea", "sosang_milk_tea", "Milk Tea", "밀크티"),
    ("Wedding", "sosang_wedding", "Wedding", "웨딩"),
    ("WeddingBlue", "sosang_wedding_blue", "Wedding Blue", "웨딩 블루"),
]
SAMPLES = ["std_dog_pink", "std_pana7062", "std_ddp_sky", "std_pink_blossom", "std_bouquet"]


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_cube(path: Path) -> np.ndarray:
    lines = path.read_text().splitlines()
    assert "#LUMIXPHOTOSTYLE STD" in lines and any(l.startswith("DOMAIN_MIN") for l in lines), path.name
    rows = np.array([l.split() for l in lines if l[:1] in "0123456789-" and l], float)
    assert rows.shape == (33 ** 3, 3), path.name
    return rows.reshape(33, 33, 33, 3)


def apply(cube: np.ndarray, rgb: np.ndarray) -> np.ndarray:
    p = rgb * 32
    i = np.minimum(p.astype(int), 31)
    f, out = p - i, 0.0
    for b in (0, 1):
        for g in (0, 1):
            for r in (0, 1):
                w = (f[..., 2] if b else 1 - f[..., 2]) * (f[..., 1] if g else 1 - f[..., 1]) * (f[..., 0] if r else 1 - f[..., 0])
                out = out + w[..., None] * cube[i[..., 2] + b, i[..., 1] + g, i[..., 0] + r]
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", type=Path, default=ROOT / "artifacts/light-look/luts")
    src_dir = parser.parse_args().src
    OUT.mkdir(exist_ok=True)
    photos = {}
    for sample in SAMPLES:
        size = Image.open(IMG / f"{sample}__orig.jpg").size
        photo = Image.open(PUBLIC / f"samples/{sample}.webp").convert("RGB").resize(size, Image.LANCZOS)
        photos[sample] = np.asarray(photo) / 255
    looks = []
    for file, stock_id, name, label in LOOKS:
        dst = OUT / f"{stock_id}.cube"
        shutil.copyfile(src_dir / f"{file}.cube", dst)
        digest, cube = sha(dst), load_cube(dst)
        for sample, rgb in photos.items():
            pixels = (apply(cube, rgb).clip(0, 1) * 255 + 0.5).astype(np.uint8)
            Image.fromarray(pixels).save(IMG / f"{sample}__{stock_id}.jpg", quality=82, optimize=True, progressive=True)
        looks.append({
            "stock": {"id": stock_id, "name": name, "label": label, "type": "supplied", "stage": "digital",
                      "brand": "sosang", "use": "sosang_look", "recommendedPrint": None, "sha256": digest, "creator": "sosang"},
            "std": {"path": f"/sosang-looks/{dst.name}", "name": dst.name, "bytes": dst.stat().st_size, "sha256": digest},
            "sourceFile": f"{file}.cube",
            "sourceSha256": digest,
        })
        print(f"{name}: {dst.name}")
    catalog_path = PUBLIC / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    catalog["sosangLooks"] = {"methodId": "sosang-look-std-v1", "cameraId": "S1II", "looks": looks}
    tmp = catalog_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(catalog, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    tmp.replace(catalog_path)
    print(f"{len(looks)} looks -> catalog.sosangLooks")


if __name__ == "__main__":
    main()
