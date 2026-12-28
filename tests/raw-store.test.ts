import test from 'node:test'
import assert from 'node:assert/strict'
import { complete, NEW_EDIT, pickLook, newHistory, record, undo, type Edit } from '../src/rawOutput.ts'
import { applyPreset, hasPreset, knownIds, leanOne, makePreset, readPresets, reconcile, safeEdit, toIdentify, withEdits } from '../src/rawStore.ts'

const edit = (next: Partial<Edit>): Edit => complete(next)
const file = (path: string | null, id: string, saved: number, value: unknown, name = path ?? 'old') => ({ file: `${name}.sosang`, path, id, saved, newer: false, edit: value })

test('settings survive a trip through a file, and strange files do no harm', () => {
  const full = edit({ look: 'portra', paper: 'pe', strength: 60, develop: { ...NEW_EDIT.develop, exposure: 1.25, denoise: 80 }, ratio: '4:5', offset: -20, level: 1.5, rating: 4, flag: -1, lens: false,
    curve: { ...NEW_EDIT.curve, rgb: [[0, 0.1], [0.5, 0.6], [1, 1]] }, color: { mixer: { red: { hue: 20 } }, grading: { shadows: { hue: 200, saturation: 30 }, balance: -10 }, calibration: { shadowTint: 5 } } })
  assert.deepEqual(safeEdit(JSON.parse(JSON.stringify(leanOne(full)))), full)
  for (const value of [null, 3, 'x', [], { develop: 'x', curve: { rgb: [[0]] }, color: { mixer: [1] }, ratio: '7:1', rating: 'a', flag: 9 }]) assert.deepEqual(safeEdit(value), { ...NEW_EDIT, dynamic: false })
  const wild = safeEdit({ strength: 1e9, develop: { exposure: -99, other: 5 }, rating: 77 })
  assert.equal(wild.strength, 100); assert.equal(wild.develop.exposure, -3); assert.equal(wild.rating, 5); assert.ok(!('other' in wild.develop))
})

test('the newer of file and app wins, and older settings get a file', () => {
  const edits = { a: edit({ rating: 1 }), b: edit({ rating: 1 }), c: edit({ rating: 1 }) }
  const files = { a: { id: '1', saved: 10 }, b: { id: '2', saved: 30 }, d: { id: '4', saved: 50 }, e: { id: '5', saved: 20 } }
  const found = ['a', 'b', 'd', 'e'].map((p, i) => file(p, String([1, 2, 4, 5][i]), 20, { rating: 5 }))
  const { gained, pending } = reconcile(['a', 'b', 'c', 'd', 'e'], found, [], edits, files)
  // e: the app lost its copy, so the file with the same date is used rather than removed.
  assert.deepEqual(Object.keys(gained), ['a', 'e']); assert.equal(gained.a.rating, 5)
  // c has settings from before there were files; d was reset after the file was written.
  assert.deepEqual(pending.map(p => p.path), ['b', 'c', 'd'])
  const locked = reconcile(['a'], [{ ...found[0], newer: true }], [], edits, files)
  assert.deepEqual([[...locked.locked], Object.keys(locked.gained), locked.pending], [['a'], [], []])
})

test('a renamed or copied photo finds its settings', () => {
  const orphan = file(null, '9-x', 20, { rating: 4 })
  assert.deepEqual(toIdentify(['new', 'other'], [orphan], {}, {}), ['new', 'other'])
  assert.deepEqual(knownIds([orphan], { card: { id: '7-y', saved: 5 } }), ['9-x', '7-y'])
  const byFile = reconcile(['new', 'other'], [orphan], [['new', '9-x'], ['other', '']], {}, {})
  assert.equal(byFile.gained.new.rating, 4); assert.deepEqual(byFile.pending, [{ path: 'new', replaces: 'old.sosang' }]); assert.ok(!byFile.gained.other)
  const byApp = reconcile(['copy'], [], [['copy', '7-y']], { card: edit({ rating: 2 }) }, { card: { id: '7-y', saved: 5 } })
  assert.equal(byApp.gained.copy.rating, 2)
})

test('another photo under an old name starts fresh, and the old settings wait for theirs', () => {
  const edits = { card: edit({ rating: 2 }) }, files = { card: { id: '7-y', saved: 5 } }
  assert.deepEqual(reconcile(['card'], [], [], edits, files).gained, {}, 'unreadable: nothing is dropped')
  const next = reconcile(['card'], [], [['card', '']], edits, files)
  assert.deepEqual(next.gained.card, NEW_EDIT); assert.deepEqual(next.pending, [])
  assert.ok(!reconcile(['card'], [file('card', '7-y', 9, { rating: 2 })], [['card', '8-z']], {}, { card: { saved: 0 } }).gained.card)
  const later = reconcile(['mac'], [], [['mac', '7-y']], { ...edits, ...next.gained }, { ...files, ...next.records })
  assert.equal(later.gained.mac.rating, 2)
})

test('undo keeps what came from files', () => {
  const h = withEdits(record(newHistory({}), { a: edit({ rating: 1 }) }, '', 1), { b: edit({ rating: 3 }) })
  assert.equal(undo(h).present.b.rating, 3); assert.equal(undo(h).present.a, undefined)
})

test('a preset sets only its parts', () => {
  const source = edit({ look: 'x', strength: 50, develop: { ...NEW_EDIT.develop, contrast: 20 }, ratio: '1:1', rating: 5 })
  const preset = makePreset('p', ' 여름 ', source, { look: true, strength: true, develop: false, ratio: false })
  assert.equal(preset.name, '여름')
  const target = edit({ rating: 2, develop: { ...NEW_EDIT.develop, exposure: 1 } }), out = applyPreset(target, preset)
  assert.deepEqual([out.look, out.strength, out.develop.contrast, out.develop.exposure, out.ratio, out.rating], ['x', 50, 0, 1, '', 2])
  assert.ok(hasPreset(out, preset)); assert.ok(!hasPreset(target, preset))
  const [again] = readPresets(JSON.stringify([preset, { id: 1 }, null]))
  assert.deepEqual(applyPreset(target, again), out)
  assert.deepEqual(readPresets('{'), [])
})

test('i.Dynamic is on for untouched photos and stays off for settings made before it existed', () => {
  assert.equal(complete(undefined).dynamic, true)
  const old = complete({ look: 'portra', rating: 3 })
  assert.equal(old.dynamic, false)
  assert.equal(leanOne(NEW_EDIT), null)
  assert.deepEqual(leanOne({ ...NEW_EDIT, dynamic: false }), { dynamic: false })
  for (const dynamic of [true, false]) {
    const kept = { ...NEW_EDIT, rating: 2, dynamic }
    assert.deepEqual(complete(leanOne(kept)!), kept)
    assert.equal(safeEdit(JSON.parse(JSON.stringify(leanOne(kept)))).dynamic, dynamic)
  }
  assert.equal(safeEdit(leanOne(old)).dynamic, false)
  // A preset or pasted settings leave it as it is on the photo.
  const preset = makePreset('p', 'p', { ...NEW_EDIT, look: 'x', dynamic: false }, { look: true, strength: true, develop: true, ratio: true, level: true, effects: true })
  assert.equal(applyPreset(NEW_EDIT, preset).dynamic, true)
  assert.equal(applyPreset(old, preset).dynamic, false)
})

test('the first LUT starts at the strength of the camera', () => {
  assert.deepEqual(pickLook(NEW_EDIT, 'a', 80), { look: 'a', paper: null, strength: 80 })
  assert.equal(pickLook(NEW_EDIT, 'a', null).strength, 100)
  // A strength that is set, or a LUT that is on, stays in charge.
  assert.equal(pickLook({ ...NEW_EDIT, strength: 40 }, 'a', 80).strength, 40)
  assert.equal(pickLook({ ...NEW_EDIT, look: 'b' }, 'a', 80).strength, 100)
  assert.deepEqual(pickLook({ ...NEW_EDIT, look: 'b', strength: 40 }, null, 80), { look: null, paper: null })
})
