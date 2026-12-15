"""Publish Sony Creative Looks (colour only) as LUMIX Standard LUTs.

The cubes are fitted in artifacts/sony-test from Imaging Edge renders: 34 ILCE-7M4 RAW files,
each rendered in ST and in every look (default settings, DRO off), one LUT per look fitted on
28 photos and checked on 6 held out (see artifacts/sony-test/README.md).
FL2 and FL3 are fitted the same way from 50 ILCE-7M5 (Alpha 7 V) sample RAW files.
BW and SE (sepia) are left out on purpose.

Run from film-lab/:
    .venv/bin/python -m pipeline.import_sony_looks
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
FIT = ROOT / "artifacts/sony-test/fit/final"
OUT = PUBLIC / "sony-looks"
# Looks only the Alpha 7 V (ILCE-7M5) offers, fitted from its RAW files (artifacts/sony-test/a7v).
A7V_FIT = ROOT / "artifacts/sony-test/a7v/fit/l10"
A7V_LOOKS = {"FL2", "FL3"}

# code, Sony's name. Order follows the camera menu.
LOOKS = [
    ("PT", "Portrait"),
    ("NT", "Neutral"),
    ("VV", "Vivid"),
    ("VV2", "Vivid 2"),
    ("FL", "Film"),
    ("FL2", "Film 2"),
    ("FL3", "Film 3"),
    ("IN", "Instant"),
    ("SH", "Soft Highkey"),
]


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save_json(path: Path, value) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
    tmp.replace(path)


def main() -> None:
    OUT.mkdir(exist_ok=True)
    looks = []
    for code, name in LOOKS:
        src = (A7V_FIT if code in A7V_LOOKS else FIT) / f"{code}.cube"
        stock_id = f"sony_cl_{code.lower()}"
        dst = OUT / f"{stock_id}.cube"
        shutil.copyfile(src, dst)
        digest = sha(dst)
        looks.append({
            "stock": {"id": stock_id, "name": f"{code} · {name}", "type": "supplied", "stage": "digital",
                      "brand": "Sony", "use": "sony_creative_look", "recommendedPrint": None,
                      "sha256": digest, "creator": "Sony"},
            "std": {"path": f"/sony-looks/{dst.name}", "name": dst.name, "bytes": dst.stat().st_size, "sha256": digest},
            "sourceFile": f"Imaging Edge render, Creative Look {code}",
            "sourceSha256": digest,
        })
        print(f"{code}: {dst.name}")
    catalog_path = PUBLIC / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    catalog["sonyLooks"] = {
        "methodId": "sony-creative-look-std-v1",
        "cameraId": "S1II",
        "looks": looks,
        "notice": "/licenses/SONY_CREATIVE_LOOKS_NOTICE.txt",
    }
    save_json(catalog_path, catalog)
    print(f"{len(looks)} looks -> catalog.sonyLooks")


if __name__ == "__main__":
    main()
