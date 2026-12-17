"""Add freely licensed LUMIX Standard JPEGs (e.g. Wikimedia Commons) as STD preview samples.

Run from film-lab: .venv/bin/python -I -m pipeline.import_free_samples selection.json
selection.json: [{"file": "/abs/image.jpg", "metadataFrom": "/abs/original.jpg|.RW2 (optional)",
  "sourceKind": "camera-jpeg|camera-jpeg-thumbnail|raw-embedded-jpeg", "site": "Wikimedia Commons", "id": "free_xxx", "name": "...", "nameEn": "...",
  "category": "...", "categoryEn": "...", "sourceUrl": "https://commons.wikimedia.org/wiki/File:...",
  "author": "...", "license": "CC BY-SA 4.0", "licenseUrl": "https://creativecommons.org/..."}]
Only camera-rendered JPEGs (camera firmware in Software) with Photo Style Standard are accepted: the
original JPEG, the site's resized copy of a verified original, or the full-HD JPEG the camera embeds in its RW2.
No LUT, tone or colour edit is applied; EXIF/XMP are removed from the prepared WebP.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import hashlib
import shutil
import types

# pipeline.common installs spektrafilm engine extensions on import; samples need none of it.
ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'


def sha256(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def save_json(path: Path, value) -> None:
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False) + '\n')
    tmp.replace(path)


sys.modules.setdefault('pipeline.common', types.SimpleNamespace(ROOT=ROOT, PUBLIC=PUBLIC, save_json=save_json, sha256=sha256))
from pipeline.import_user_gallery import SAMPLE_METADATA_FIELDS, public_metadata, read_srgb, save_webp  # noqa: E402

SAMPLE_ROOT = ROOT / 'assets/samples'
MODELS = {'DC-GH6': ('GH6', 'LUMIX GH6'), 'DC-GH7': ('GH7', 'LUMIX GH7'), 'DC-S5M2': ('S5II', 'LUMIX S5II'), 'DC-S5M2X': ('S5IIX', 'LUMIX S5IIX'),
          'DC-S9': ('S9', 'LUMIX S9'), 'DC-G9M2': ('G9II', 'LUMIX G9II'), 'DC-S1M2': ('S1II', 'LUMIX S1II'), 'DC-S1RM2': ('S1RII', 'LUMIX S1RII'),
          'DC-S1M2ES': ('S1IIE', 'LUMIX S1IIE')}
FIELDS = ('FileName', 'DateTimeOriginal', 'Software', 'PhotoStyle', 'LUT1Name', 'LUT1Opacity', 'LUT2Opacity', *SAMPLE_METADATA_FIELDS)


def exif(path: Path) -> dict:
    out = subprocess.run(['exiftool', '-j', *[f'-{f}' for f in FIELDS], str(path)], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)[0]


def main(selection_path: str) -> None:
    selection = json.loads(Path(selection_path).read_text())
    manifest = json.loads((SAMPLE_ROOT / 'manifest.json').read_text())
    known = {s['id'] for s in manifest}
    for item in selection:
        if item['id'] in known:
            print('skip existing', item['id']); continue
        source = Path(item['file'])
        row = exif(Path(item.get('metadataFrom') or source))
        kind = item.get('sourceKind', 'camera-jpeg')
        site = item.get('site', 'Wikimedia Commons')
        if not re.match(r'^Ver\.\d', str(row.get('Software', '')).strip()):
            raise ValueError(f"Edited file (Software={row.get('Software')}): {source}")
        if row.get('PhotoStyle') != 'Standard or Custom':
            raise ValueError(f"Photo Style is not Standard: {source}")
        if row.get('LUT1Opacity', 0) not in (0, None) or row.get('LUT2Opacity', 0) not in (0, None):
            raise ValueError(f"Camera LUT was applied: {source}")
        if row.get('Model') not in MODELS:
            raise ValueError(f"Unsupported model {row.get('Model')}: {source}")
        camera_id, camera_name = MODELS[row['Model']]
        own = bool(item.get('own'))
        if own and row.get('Model') != 'DC-S1M2':
            raise ValueError(f"Own samples must come from the S1II: {source}")
        if not re.fullmatch(r'std_[a-z0-9_]{3,40}' if own else r'free_[a-z0-9_]{3,40}', item['id']):
            raise ValueError(f"Bad id: {item['id']}")
        image = read_srgb(source, row)
        destination = SAMPLE_ROOT / f"{item['id']}.webp"
        width, height = save_webp(image, destination, 1920, 95)
        thumbnail = SAMPLE_ROOT / 'thumbs' / f"{item['id']}.webp"
        thumb_width, thumb_height = save_webp(image, thumbnail, 480, 85)
        metadata = public_metadata(row, SAMPLE_METADATA_FIELDS)
        metadata.update({'PhotoStyle': row['PhotoStyle'], 'LUT1Name': row.get('LUT1Name', ''), 'LUT1Opacity': row.get('LUT1Opacity', 0), 'LUT2Opacity': row.get('LUT2Opacity', 0), 'Software': str(row['Software']).strip()})
        captured = row.get('DateTimeOriginal')
        source_name = item.get('sourceFilename') or re.sub(r'\.head(?=\.)', '', Path(item.get('metadataFrom') or source).name)
        if own:
            credit = f"사용자 촬영 · LUMIX S1II · {source_name} · Standard / LUT OFF"
            credit_en = f"User photograph · LUMIX S1II · {source_name} · Standard / LUT OFF"
        else:
            credit = credit_en = f"{item['author']} · {item['license']} · {site} · {camera_name} · Standard"
        entry = {
            'id': item['id'], 'name': item['name'], 'nameEn': item['nameEn'], 'category': item['category'], 'categoryEn': item['categoryEn'],
            'credit': credit, 'creditEn': credit_en,
            'sourceKind': kind,
            'source': None if own else item['sourceUrl'], 'sourceFilename': source_name, 'inputKind': 'camera-std',
            'cameraId': camera_id, 'cameraName': camera_name,
            'capturedAt': datetime.strptime(captured, '%Y:%m:%d %H:%M:%S').isoformat() if captured else None,
            'originalSha256': sha256(source), 'preparedSha256': sha256(destination),
            'thumbnailPath': f"/samples/thumbs/{item['id']}.webp", 'thumbnailSha256': sha256(thumbnail),
            'thumbnailWidth': thumb_width, 'thumbnailHeight': thumb_height,
            'cameraMetadata': metadata,
            'license': 'User photograph; all rights reserved. Not covered by the LUT or source-code license.' if own else f"{item['license']} ({item['licenseUrl']}), by {item['author']}; resized and converted to WebP. Not covered by the LUT or source-code license.",
            'width': width, 'height': height,
            'preparation': 'EXIF orientation applied; resized to max 1920px with Lanczos; WebP quality 95 with sRGB ICC; source ICC honoured; no LUT, tone or saturation edit; EXIF and XMP removed.',
        }
        if own:
            del entry['sourceKind']
        manifest.append(entry)
        print('added', item['id'], camera_id, width, height)
    save_json(SAMPLE_ROOT / 'manifest.json', manifest)
    # Same steps as pipeline.samples.prepare for camera-std samples, keeping the existing chart.
    public_manifest = json.loads((PUBLIC / 'samples/manifest.json').read_text())
    present = {s['id'] for s in public_manifest}
    added = []
    for sample in manifest:
        if sample['id'] in present:
            continue
        sample = dict(sample, path=f"/samples/{sample['id']}.webp")
        shutil.copyfile(SAMPLE_ROOT / f"{sample['id']}.webp", PUBLIC / 'samples' / f"{sample['id']}.webp")
        shutil.copyfile(SAMPLE_ROOT / 'thumbs' / f"{sample['id']}.webp", PUBLIC / 'samples/thumbs' / f"{sample['id']}.webp")
        sample['input'] = 'Encoded sRGB / Standard pixels -> exported STD LUT directly (tetrahedral) -> sRGB'
        sample['previewLut'] = 'std'
        added.append(sample)
    chart = [s for s in public_manifest if s['inputKind'] != 'camera-std']
    samples = [s for s in public_manifest if s['inputKind'] == 'camera-std'] + added + chart
    save_json(PUBLIC / 'samples/manifest.json', samples)
    catalog_path = PUBLIC / 'catalog.json'
    catalog = json.loads(catalog_path.read_text())
    catalog['samples'] = samples
    save_json(catalog_path, catalog)


if __name__ == '__main__':
    main(sys.argv[1])
