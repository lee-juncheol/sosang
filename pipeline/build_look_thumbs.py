"""스튜디오 목록 카드용 작은 LUT: public/look-thumbs/<색 id>.bin (17×17×17 RGB 8비트, 약 15 KB).

33 격자 S1II STD LUT에서 한 칸씩 건너뛴 값이라 그 점들의 색은 원본과 같다. 필름은 추천 인화지와
추천 현상 기준. 필름·색을 더하거나 LUT를 다시 만들면 다시 실행한다: python pipeline/build_look_thumbs.py
"""
import json, pathlib
from concurrent.futures import ProcessPoolExecutor
import numpy as np

PUB = pathlib.Path(__file__).resolve().parents[1] / 'public'
OUT = PUB / 'look-thumbs'


def cube(path):
    rows = [l for l in open(PUB / path.lstrip('/')) if l[:1].isdigit() or l[:1] == '-']
    return np.array([l.split() for l in rows], float).reshape(33, 33, 33, 3)


def make(item):
    look, path = item
    (OUT / f'{look}.bin').write_bytes((cube(path)[::2, ::2, ::2].clip(0, 1) * 255 + .5).astype(np.uint8).tobytes())
    return look


def sources():
    catalog = json.load(open(PUB / 'catalog.json'))
    found = {}
    for film in catalog['films']:
        combos = [c for c in catalog['combinations'] if c['film'] == film['id'] and (c.get('files') or {}).get('std')
                  and c['processMode'] in ('negative_print', 'positive_direct')]
        paper = [c for c in combos if c.get('paper') == film.get('recommendedPrint')] or combos
        pick = next((c for c in paper if c.get('filmCast')), None) or next(c for c in paper if not c.get('labAim'))
        found[film['id']] = pick['files']['std']['path']
    for key in ('suppliedFuji', 'nikonRecipes', 'sonyLooks', 'ricohLooks', 'leicaLooks', 'sosangLooks'):
        for look in catalog[key]['looks']:
            found[look['stock']['id']] = look['std']['path']
    return found


if __name__ == '__main__':
    found = sources()
    OUT.mkdir(exist_ok=True)
    for old in OUT.glob('*.bin'):
        if old.stem not in found:
            old.unlink()
    with ProcessPoolExecutor(6) as pool:
        print(len(list(pool.map(make, found.items(), chunksize=8))), '개')
