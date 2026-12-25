import test from 'node:test'
import { keyLabel, SHORTCUTS } from '../src/rawShortcuts.ts'
import { english } from '../src/translations/en.ts'
import { captionLines, DEFAULT_FRAME, frameBorders, frameFrom, textColor } from '../src/rawFrame.ts'
import assert from 'node:assert/strict'
import { complete, cropRect, dragOffset, exportPlan, hiddenCount, NEW_EDIT, newHistory, outputSize, paste, record, redo, select, typedNumber, undo, counted, carry, lean } from '../src/rawOutput.ts'

// The same numbers as crates/photo-courier/src/raw.rs (crop_and_frame_match_the_preview).
test('crop keeps the ratio and slides along the cut side', () => {
  assert.deepEqual(cropRect(6000, 4000, '1:1', 0), { x: 1000, y: 0, width: 4000, height: 4000 })
  assert.deepEqual(cropRect(6000, 4000, '1:1', 100), { x: 2000, y: 0, width: 4000, height: 4000 })
  assert.deepEqual(cropRect(4000, 6000, '4:5', -100), { x: 0, y: 0, width: 4000, height: 5000 })
  assert.deepEqual(cropRect(6000, 4000, '', 50), { x: 0, y: 0, width: 6000, height: 4000 })
  assert.deepEqual(outputSize(6000, 4000, '4:5', 2048), { width: 1638, height: 2048 })
  assert.deepEqual(frameBorders(1638, 2048, DEFAULT_FRAME), { side: 66, bottom: 213 })
  assert.deepEqual(frameBorders(2000, 1000, { side: 0, bottom: 25 }), { side: 0, bottom: 250 })
})

test('paste copies only the chosen parts', () => {
  const source = { ...NEW_EDIT, look: 'a', paper: 'p', strength: 40, develop: { ...NEW_EDIT.develop, exposure: 1 }, level: 3, ratio: '1:1' as const, offset: 20 }
  const out = paste(NEW_EDIT, source, { look: true, strength: false, develop: true, ratio: false })
  assert.equal(out.look, 'a'); assert.equal(out.strength, 100); assert.equal(out.develop.exposure, 1)
  assert.equal(out.ratio, ''); assert.equal(out.level, 0)
  const turned = paste(NEW_EDIT, source, { look: false, strength: false, develop: false, ratio: false, level: true })
  assert.equal(turned.level, 3); assert.equal(turned.ratio, ''); assert.equal(turned.look, null)
})

test('a slider drag is one undo step', () => {
  const a = { x: NEW_EDIT }, b = { x: { ...NEW_EDIT, strength: 50 } }, c = { x: { ...NEW_EDIT, strength: 40 } }
  let h = record(newHistory(a), b, 'strength', 1000)
  h = record(h, c, 'strength', 1200)
  assert.equal(h.past.length, 1)
  assert.equal(undo(h).present, a)
  assert.equal(redo(undo(h)).present, c)
})

test('filmstrip selection with command and shift', () => {
  const order = ['a', 'b', 'c', 'd']
  const one = select(order, new Set(), null, 'b', { toggle: false, range: false })
  const range = select(order, one.selected, one.active, 'd', { toggle: false, range: true })
  assert.deepEqual([...range.selected], ['b', 'c', 'd'])
  const without = select(order, range.selected, range.active, 'b', { toggle: true, range: false })
  assert.deepEqual([...without.selected], ['c', 'd'])
  assert.equal(without.active, 'c')
})

test('the frame shows only the chosen details', () => {
  const info = { make: 'Panasonic', model: 'DC-S1M2', lens: 'LUMIX S 24-60', exposure: [1, 640] as [number, number], fNumber: 2.8, focalLength: 59, iso: 100, taken: null }
  assert.deepEqual(captionLines(info, 'Portra 400', { camera: true, lens: false, focal: false, aperture: true, shutter: false, iso: true, lut: true }), ['LUMIX S1II  ·  Portra 400', 'f/2.8   ISO 100'])
  assert.equal(textColor('#ffffff'), '#111111')
  assert.equal(textColor('#000000'), '#f2f2f2')
  assert.equal(frameFrom(true).on, true)
  assert.equal(frameFrom({ side: 7 }).items.iso, true)
})

test('full-mode settings are counted for the simple mode', () => {
  const simple = { ...NEW_EDIT, look: 'a', rating: 3, develop: { ...NEW_EDIT.develop, exposure: 1, denoise: 80 }, effects: { ...NEW_EDIT.effects, grain: 30 } }
  assert.equal(hiddenCount(simple), 0)
  // A band moved back to zero, a hue without saturation and a detail of an unused effect change nothing.
  assert.equal(hiddenCount({ ...simple, color: { mixer: { red: { saturation: 0 } }, grading: { shadows: { hue: 40 }, balance: 10 }, calibration: {} }, effects: { ...simple.effects, vignetteSize: 80 } }), 0)
  const full = { ...simple, develop: { ...simple.develop, whites: 20 }, effects: { ...simple.effects, grainSize: 70 }, lens: false, color: { mixer: { red: { saturation: -100 } }, grading: {}, calibration: {} }, curve: { ...NEW_EDIT.curve, r: [[0, 0.1], [1, 1]] as [number, number][] } }
  assert.equal(hiddenCount(full), 5)
})

test('dragging a cropped picture moves the kept part, as one undo step', () => {
  // 6000×4000 to 1:1 leaves 2000px to spare: 500px right is a quarter of the way back.
  assert.equal(dragOffset(6000, 4000, '1:1', 0, 500, 300), -50)
  assert.equal(dragOffset(6000, 4000, '1:1', 80, -5000, 0), 100)
  assert.equal(dragOffset(4000, 6000, '4:5', 0, 300, 250), -50)
  assert.equal(dragOffset(4000, 4000, '1:1', 0, 300, 300), 0)
  const at = (offset: number) => ({ x: { ...NEW_EDIT, offset } })
  let h = record(newHistory(at(0)), at(10), 'drag:1', 1000)
  h = record(h, at(20), 'drag:1', 9000)
  assert.equal(h.past.length, 1)
  assert.equal(record(h, at(30), 'drag:2', 9100).past.length, 2)
})

test('Instagram sizes: exact with and without a frame, and a ratio of its own is kept', () => {
  const total = (edit: { ratio: '' | '1:1' | '4:5' | '16:9'; offset: number }, use: 'feed' | 'story', all: boolean, frame: { side: number; bottom: number } | null, w: number, h: number) => {
    const plan = exportPlan(edit, use, 0, all, frame, w, h)
    const size = outputSize(w, h, plan.ratio, plan.longEdge)
    const short = Math.min(size.width, size.height), px = (n: number) => Math.round(short * n / 100)
    return [size.width + px(frame?.side ?? 0) * 2, size.height + px(frame?.side ?? 0) + px(frame?.bottom ?? 0)]
  }
  const none = { ratio: '' as const, offset: 0 }
  for (const [w, h] of [[6000, 4000], [4000, 6000], [5776, 4336]]) {
    assert.deepEqual(total(none, 'feed', false, null, w, h), [1080, 1350])
    assert.deepEqual(total(none, 'story', false, null, w, h), [1080, 1920])
    for (const frame of [{ side: 4, bottom: 13 }, { side: 0, bottom: 40 }, { side: 20, bottom: 40 }, { side: 7.3, bottom: 0 }]) for (const [use, goal] of [['feed', [1080, 1350]], ['story', [1080, 1920]]] as const) {
      const got = total(none, use, false, frame, w, h)
      assert.ok(Math.abs(got[0] - goal[0]) <= 1 && Math.abs(got[1] - goal[1]) <= 1, `${use} ${JSON.stringify(frame)} ${got}`)
    }
  }
  const square = { ratio: '1:1' as const, offset: -40 }
  assert.deepEqual(exportPlan(square, 'feed', 0, false, null, 6000, 4000), { ratio: '1:1', offset: -40, longEdge: 1080 })
  assert.deepEqual(exportPlan(square, 'feed', 0, true, null, 6000, 4000), { ratio: '4:5', offset: -40, longEdge: 1350 })
  // 16:9 cuts above and below, so its position says nothing about a 4:5 crop.
  assert.equal(exportPlan({ ratio: '16:9', offset: 70 }, 'feed', 0, true, null, 6000, 4000).offset, 0)
  assert.deepEqual(exportPlan({ ratio: '4:5', offset: 25 }, 'feed', 0, false, null, 6000, 4000), { ratio: '4:5', offset: 25, longEdge: 1350 })
  assert.deepEqual(exportPlan(square, '', 2048, true, null, 6000, 4000), { ratio: '1:1', offset: -40, longEdge: 2048 })
})

test('a typed gauge number keeps to its range and step', () => {
  assert.equal(typedNumber('+25', -100, 100, 1), 25)
  assert.equal(typedNumber('−1,23', -3, 3, 0.05), -1.25)
  assert.equal(typedNumber(' 4.26° ', -15, 15, 0.1), 4.3)
  assert.equal(typedNumber('900', -100, 100, 1), 100)
  assert.equal(typedNumber('', -100, 100, 1), null)
  assert.equal(typedNumber('abc', -100, 100, 1), null)
})

test('one photo has a message of its own', () => {
  assert.equal(counted('{0}장 내보내기', 1), '1장 내보내기')
  assert.equal(counted('{0}장 내보내기', 12), '{0}장 내보내기')
})

test('auto sync carries only what was changed', () => {
  const from = complete({ look: 'a', develop: { ...NEW_EDIT.develop, exposure: 1, contrast: 5 } })
  const other = complete({ look: 'b', rating: 3, develop: { ...NEW_EDIT.develop, exposure: -2, shadows: 30 }, color: { ...NEW_EDIT.color, mixer: { red: { hue: 7 } } } })
  const moved = carry(other, from, { develop: { ...from.develop, contrast: 20 } })
  assert.deepEqual(moved, { ...other, develop: { ...other.develop, contrast: 20 } })
  assert.equal(carry(other, from, { look: 'c' }).look, 'c')
  const mixed = carry(other, from, { color: { ...from.color, mixer: { red: { saturation: 4 } } } })
  assert.deepEqual(mixed.color.mixer, { red: { hue: 7, saturation: 4 } })
  const toned = complete({ color: { ...NEW_EDIT.color, grading: { shadows: { hue: 10, saturation: 20, luminance: 5 } } } })
  assert.deepEqual(carry(toned, from, { color: { ...from.color, grading: { shadows: { hue: 90, saturation: 0, luminance: 0 } } } }).color.grading, { shadows: { hue: 90, saturation: 20, luminance: 5 } })
})

test('shortcuts are written as on each system', () => {
  assert.equal(keyLabel('mod+shift+alt+E', true), '⌥⇧⌘E')
  assert.equal(keyLabel('mod+shift+alt+E', false), 'Ctrl+Shift+Alt+E')
  for (const group of SHORTCUTS) for (const [label] of [[group.title], ...group.keys]) assert.ok(english[label], label)
})

test('a chosen long edge includes the frame', () => {
  const frame = { side: 4, bottom: 13 }
  for (const [w, h] of [[6000, 4000], [4000, 6000]]) {
    const plan = exportPlan({ ratio: '', offset: 0 }, '', 2048, false, frame, w, h)
    const inner = outputSize(w, h, plan.ratio, plan.longEdge), short = Math.min(inner.width, inner.height)
    const side = Math.round(short * 0.04), bottom = Math.round(short * 0.13)
    const total = Math.max(inner.width + side * 2, inner.height + side + bottom)
    assert.ok(total <= 2048 && total >= 2046, `${total}`)
  }
  assert.equal(exportPlan({ ratio: '', offset: 0 }, '', 0, false, frame, 6000, 4000).longEdge, 0)
})

test('only changed values are stored and come back whole', () => {
  const edit = { ...NEW_EDIT, rating: 3, develop: { ...NEW_EDIT.develop, exposure: 0.5 } }
  const stored = lean({ a: edit, b: NEW_EDIT })
  assert.deepEqual(stored, { a: { rating: 3, develop: { exposure: 0.5 } } })
  assert.deepEqual(complete(stored.a), edit)
})
