"""Publish Leica colour looks as LUMIX Standard LUTs (colour only, no Monochrom looks).

Made in artifacts/leica (see artifacts/research/leica-looks-2026-12-18.md, sections 5-7):
- Leica Looks (Classic … Silver): the 17-point cubes Leica FOTOS stores, copy found on GitHub
  saintswing/Leica-Fotos, resampled to 33 points. Checked against Leica's own example photos.
- Natural, Vivid: fitted to Leica's official Standard / Natural / Vivid example of one RAW.
- Pure, Cine, Spectra: Leica's official L-Log video LUTs, reached from LUMIX Standard through the
  V-Log Alchemy adapter (S1II), exposure −0.1 to −0.2 stop as checked on Leica's examples.

Run from film-lab/:
    .venv/bin/python -m pipeline.import_leica_looks
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
SRC = ROOT / "artifacts/leica/final-v1"
OUT = PUBLIC / "leica-looks"

# file stem, id, name, source note. Order: camera core looks, Leica Looks, video looks.
LOOKS = [
    ("leica_natural", "natural", "Natural", "Leica core look Natural, fitted to Leica's official example"),
    ("leica_vivid", "vivid", "Vivid", "Leica core look Vivid, fitted to Leica's official example"),
    ("leica_look_classic", "classic", "Classic", "Leica Look Classic (Leica FOTOS cube)"),
    ("leica_look_contemporary", "contemporary", "Contemporary", "Leica Look Contemporary (Leica FOTOS cube)"),
    ("leica_look_eternal", "eternal", "Eternal", "Leica Look Eternal (Leica FOTOS cube)"),
    ("leica_look_chrome", "chrome", "Chrome", "Leica Look Chrome (Leica FOTOS cube)"),
    ("leica_look_teal", "teal", "Teal", "Leica Look Teal (Leica FOTOS cube)"),
    ("leica_look_brass", "brass", "Brass", "Leica Look Brass (Leica FOTOS cube)"),
    ("leica_look_bleach", "bleach", "Bleach", "Leica Look Bleach (Leica FOTOS cube)"),
    ("leica_look_silver", "silver", "Silver", "Leica Look Silver (Leica FOTOS cube)"),
    ("leica_pure", "pure", "Pure", "Leica official L-Log LUT Pure"),
    ("leica_cine", "cine", "Cine", "Leica official L-Log LUT Cine"),
    ("leica_spectra", "spectra", "Spectra", "Leica official L-Log LUT Spectra"),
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
    for src_name, code, name, note in LOOKS:
        stock_id = f"leica_{code}"
        dst = OUT / f"{stock_id}.cube"
        lines = (SRC / f"{src_name}.cube").read_text().splitlines()
        # The web preview (src/lut.ts parseStdCube) requires DOMAIN_MIN/MAX; the Leica FOTOS
        # resamples had none, so their previews failed while the download still worked.
        if not any(l.startswith("DOMAIN_MIN") for l in lines):
            at = next(i for i, l in enumerate(lines) if l.startswith("LUT_3D_SIZE")) + 1
            lines[at:at] = ["DOMAIN_MIN 0.0 0.0 0.0", "DOMAIN_MAX 1.0 1.0 1.0"]
        dst.write_text("\n".join(lines) + "\n")
        assert dst.read_text().splitlines()[1].strip() == "#LUMIXPHOTOSTYLE STD", dst
        digest = sha(dst)
        looks.append({
            "stock": {"id": stock_id, "name": name, "type": "supplied", "stage": "digital",
                      "brand": "Leica", "use": "leica_look", "recommendedPrint": None,
                      "sha256": digest, "creator": "Leica"},
            "std": {"path": f"/leica-looks/{dst.name}", "name": dst.name, "bytes": dst.stat().st_size, "sha256": digest},
            "sourceFile": note,
            "sourceSha256": digest,
        })
        print(f"{name}: {dst.name}")
    catalog_path = PUBLIC / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    catalog["leicaLooks"] = {
        "methodId": "leica-look-std-v1",
        "cameraId": "S1II",
        "looks": looks,
        "notice": "/licenses/LEICA_LOOKS_NOTICE.txt",
    }
    save_json(catalog_path, catalog)
    print(f"{len(looks)} looks -> catalog.leicaLooks")


if __name__ == "__main__":
    main()
