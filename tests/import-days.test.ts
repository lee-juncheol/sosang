import test from 'node:test'
import assert from 'node:assert/strict'
import { byDay, dayFolder, dayOf, parentOf, sizeText } from '../src/importDays.ts'

const photo = (name: string, taken: string | null, modified: number | null = null) => ({ path: `/card/${name}`, name, subfolder: '', modified, bytes: 10, taken })

test('imported photos are sorted into folders by the day they were taken', () => {
  assert.equal(dayOf(photo('a', '2026:12:26 23:59:59', 0)), '2026-12-26')
  assert.equal(dayOf(photo('a', null, new Date(2026, 0, 5, 0, 10).getTime())), '2026-01-05')
  assert.equal(dayOf(photo('a', null)), '')
  assert.equal(dayFolder('2026-12-26', true), '2026/2026-12-26')
  assert.equal(dayFolder('2026-12-26', false), '')
  assert.equal(dayFolder('', true), '')
  const days = byDay([photo('P2', '2026:12:25 10:00:00'), photo('P3', '2026:12:26 10:00:00'), photo('P1', '2026:12:25 11:00:00'), photo('P0', null)])
  assert.deepEqual(days.map(d => [d.day, d.photos.map(p => p.name)]), [['2026-12-26', ['P3']], ['2026-12-25', ['P1', 'P2']], ['', ['P0']]])
})

test('sizes and folders read well', () => {
  assert.equal(sizeText(0), '0 MB')
  assert.equal(sizeText(12_300_000), '12 MB')
  assert.equal(sizeText(1_240_000_000), '1.2 GB')
  assert.equal(parentOf('/a/b/P1.RW2'), '/a/b')
  assert.equal(parentOf('E:\\DCIM\\100\\P1.RW2'), 'E:\\DCIM\\100')
})
