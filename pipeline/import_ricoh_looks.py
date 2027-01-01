"""Publish RICOH GR IV Image Controls (colour only, default settings) as LUMIX Standard LUTs.

Made in artifacts/gr-test (see its README.md and firmware-table/README.md):
- Vivid, Positive Film, Negative Film: fitted from Adobe Camera Matching profiles for the GR IV
  (Positive refined on the author's GR IV RAW+JPEG pairs; reds to browns of Vivid raised by
  strengthen_ricoh_vivid.py).
- Cinema Yellow, Cinema Green, Cross Processing: built from GR IV image-control tables published in
  xxhgkd/ricoh-pentax-sooc-simulator, lightly smoothed.
Checked on two same-composition brackets shot with the author's GR IV at default settings
(camera Standard JPEG + LUT vs camera JPEG of each control).

Run from film-lab/:
    .venv/bin/python -m pipeline.import_ricoh_looks
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
SRC = ROOT / "artifacts/gr-test/firmware-table/camera"
OUT = PUBLIC / "ricoh-looks"

# file, id, name. Order follows the camera menu.
LOOKS = [
    ("GRVIVID", "vivid", "Vivid"),
    ("GRPOSI", "positive", "Positive Film"),
    ("GRNEGA", "negative", "Negative Film"),
    ("GRCYEL", "cinema_yellow", "Cinema Yellow"),
    ("GRCGRN", "cinema_green", "Cinema Green"),
    ("GRCROSS", "cross", "Cross Processing"),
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
    for src_name, code, name in LOOKS:
        stock_id = f"ricoh_gr_{code}"
        dst = OUT / f"{stock_id}.cube"
        shutil.copyfile(SRC / f"{src_name}.cube", dst)
        digest = sha(dst)
        looks.append({
            "stock": {"id": stock_id, "name": name, "type": "supplied", "stage": "digital",
                      "brand": "Ricoh", "use": "ricoh_image_control", "recommendedPrint": None,
                      "sha256": digest, "creator": "Ricoh"},
            "std": {"path": f"/ricoh-looks/{dst.name}", "name": dst.name, "bytes": dst.stat().st_size, "sha256": digest},
            "sourceFile": f"GR IV Image Control {name} (default settings)",
            "sourceSha256": digest,
        })
        print(f"{name}: {dst.name}")
    catalog_path = PUBLIC / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    catalog["ricohLooks"] = {
        "methodId": "ricoh-image-control-std-v1",
        "cameraId": "S1II",
        "looks": looks,
        "notice": "/licenses/RICOH_GR_LOOKS_NOTICE.txt",
    }
    save_json(catalog_path, catalog)
    print(f"{len(looks)} looks -> catalog.ricohLooks")


if __name__ == "__main__":
    main()
