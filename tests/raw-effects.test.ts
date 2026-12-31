import test from 'node:test'
import assert from 'node:assert/strict'
import { NO_EFFECTS, vignetteAt } from '../src/rawEffects.ts'
import { NEUTRAL_DEVELOP, RANGE } from '../src/rawDevelop.ts'
import { applyDetail, detailMaps } from '../src/rawDetail.ts'

// The same numbers as crates/photo-courier/src/effects.rs (matches_the_preview_formulas).
test('the vignette matches the saved file', () => {
  const e = { ...NO_EFFECTS, vignette: 50 }
  assert.equal(vignetteAt(0, e), 1)
  assert.ok(Math.abs(vignetteAt(1, e) - 0.575) < 1e-9)
})

// The same picture and numbers as effects.rs (detail_matches_the_preview).
const W = 512, H = 48
const picture = Uint16Array.from({ length: W * H * 3 }, (_, i) => {
  const at = Math.floor(i / 3), x = at % W, y = Math.floor(at / W), light = 0.02 + (x * 7 + y * 3) % 16 / 32 + (x > 320 ? 0.8 : 0)
  return Math.floor(light * [1, 0.8, 0.6][i % 3] / RANGE * 65535 + 0.5)
})
const DETAIL: [object, number[]][] = [
  [{ texture: 100 }, [0.173185, 0.193834, 0.201473]], [{ clarity: 100 }, [0.189287, 0.210072, 0.201429]], [{ clarity: -100 }, [0.200689, 0.195475, 0.199338]], [{ dehaze: 100 }, [0.105371, 0.02, 0.02]], [{ dehaze: -100 }, [0.614, 0.614, 0.614]], [{ texture: -50, clarity: 60, dehaze: 40 }, [0.168588, 0.120784, 0.11146]],
]
test('texture, clarity and dehaze match the saved file', () => {
  const detail = detailMaps(picture, W, H)
  const got = DETAIL.map(([set]) => [[0.2, 0.3], [0.63, 0.5], [0.9, 0.8]].map(([u, v]) => applyDetail(detail, [0.2, 0.16, 0.12], u, v, { ...NEUTRAL_DEVELOP, ...set })[0]))
  got.forEach((values, i) => values.forEach((v, k) => assert.ok(Math.abs(v - DETAIL[i][1][k]) < 2e-4, JSON.stringify(got.map(r => r.map(x => +x.toFixed(6)))))))
})
