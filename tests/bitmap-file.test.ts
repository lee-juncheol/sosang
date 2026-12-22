import test from 'node:test'
import assert from 'node:assert/strict'
import { bitmapFile } from '../src/bitmapFile.ts'

test('opaque pixels become a bottom-up 24-bit BMP with padded rows', async () => {
  // 3 × 2: rows of 9 bytes are padded to 12.
  const pixels = new Uint8ClampedArray(Array.from({ length: 6 }, (_, i) => [i * 10 + 1, i * 10 + 2, i * 10 + 3, 255]).flat())
  const blob = bitmapFile(pixels, 3, 2)!
  const file = new Uint8Array(await blob.arrayBuffer()), view = new DataView(file.buffer)
  assert.equal(blob.type, 'image/bmp')
  assert.equal(file.length, 54 + 24)
  assert.equal(view.getUint32(2, true), file.length)
  assert.equal(view.getUint32(14, true), 40) // WebKit refuses longer headers.
  assert.deepEqual([view.getInt32(18, true), view.getInt32(22, true), view.getUint16(28, true)], [3, 2, 24])
  assert.deepEqual([...file.slice(54, 66)], [33, 32, 31, 43, 42, 41, 53, 52, 51, 0, 0, 0])
  assert.deepEqual([...file.slice(66, 78)], [3, 2, 1, 13, 12, 11, 23, 22, 21, 0, 0, 0])
})

test('a picture with transparency or a wrong size is left to PNG', () => {
  assert.equal(bitmapFile(new Uint8ClampedArray([1, 2, 3, 254]), 1, 1), null)
  assert.equal(bitmapFile(new Uint8ClampedArray(4), 2, 1), null)
})
