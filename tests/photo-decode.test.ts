import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeOriented } from '../src/usePhoto.ts'

type Call = unknown[]
function withBitmap(impl: (...args: Call) => Promise<unknown>, run: () => Promise<void>) {
  const saved = (globalThis as { createImageBitmap?: unknown }).createImageBitmap
  ;(globalThis as { createImageBitmap?: unknown }).createImageBitmap = impl
  return run().finally(() => { (globalThis as { createImageBitmap?: unknown }).createImageBitmap = saved })
}

test('photos are decoded with the EXIF orientation where the browser knows from-image', async () => {
  const calls: Call[] = []
  await withBitmap(async (...args) => { calls.push(args); return 'bitmap' }, async () => {
    assert.equal(await decodeOriented(new Blob(['x'])), 'bitmap')
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0][1], { imageOrientation: 'from-image' })
})

test('older WebKit that rejects from-image with a bare TypeError decodes with its default', async () => {
  const calls: Call[] = []
  await withBitmap(async (...args) => {
    calls.push(args)
    if (args.length > 1) throw new TypeError('Type error')
    return 'bitmap'
  }, async () => {
    assert.equal(await decodeOriented(new Blob(['x'])), 'bitmap')
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].length, 1)
})

test('a photo that cannot be decoded still fails', async () => {
  await withBitmap(async () => { throw new DOMException('bad', 'InvalidStateError') }, async () => {
    await assert.rejects(decodeOriented(new Blob(['x'])), /bad/)
  })
})
