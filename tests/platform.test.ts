import test from 'node:test'
import assert from 'node:assert/strict'
import { CameraError, cameraLutName, contactContext, isApp, listOutdated, osName, SERVER_ORIGIN, serverUrl, usageReport, usageSupport, usbReadRefused } from '../src/platform.ts'

test('the website build keeps same-origin paths and is not the app', () => {
  assert.equal(SERVER_ORIGIN, '')
  assert.equal(isApp(), false)
  assert.equal(serverUrl('/catalog.json'), '/catalog.json')
  assert.equal(serverUrl(undefined), undefined)
  assert.equal(serverUrl('blob:abc'), 'blob:abc')
})

test('the list is read again after a failure that may have changed the camera', () => {
  for (const code of ['camera_error', 'timeout', 'unconfirmed', 'slot_changed', 'rolled_back'] as const) assert.equal(listOutdated(new CameraError(code, '')), true)
  // Nothing was sent, or there is no camera to read from.
  for (const code of ['no_camera', 'busy', 'bad_name', 'bad_cube'] as const) assert.equal(listOutdated(new CameraError(code, '')), false)
  assert.equal(listOutdated(new Error('x')), false)
})

test('only a G9II that refuses the settings read is sent to the SD card', () => {
  const error = (model: string | null, step: string | null, code: 'camera_error' | 'timeout' = 'camera_error') => new CameraError(code, '', null, null, model, step)
  for (const step of ['read-2002', 'read-2002.read-s2001.read-2002.read-l2001']) assert.equal(usbReadRefused(error('DC-G9M2', step)), true)
  // Another camera, another failure, or a failure while writing keeps the usual message.
  for (const e of [error('DC-S9', 'read-2002'), error('DC-G9M2', 'read-2019'), error('DC-G9M2', 'write-2002'), error('DC-G9M2', 'read-timeout', 'timeout'), error('DC-G9M2', null), error(null, null), new Error('x')]) assert.equal(usbReadRefused(e), false)
})

test('camera Library names are printable ASCII up to 95 characters', () => {
  assert.equal(cameraLutName('Portra400_2383STD.cube'), 'Portra400_2383STD.cube')
  assert.equal(cameraLutName('필름 STD.cube'), '__ STD.cube')
  assert.equal(cameraLutName('x'.repeat(120)).length, 95)
})

test('the contact form names the OS from the user agent without guessing', () => {
  assert.equal(osName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), 'macOS')
  assert.equal(osName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0'), 'Windows')
  assert.equal(osName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'iOS')
  assert.equal(osName('Mozilla/5.0 (Linux; Android 15; Pixel 9)'), 'Android')
  assert.equal(osName('Mozilla/5.0 (X11; Linux x86_64)'), 'Linux')
  assert.equal(osName('curl/8.0'), undefined)
})

test('the website sends its context without a version or a camera', async () => {
  assert.deepEqual(await contactContext('ko'), { source: 'web', locale: 'ko', ...(osName(navigator.userAgent) ? { os: osName(navigator.userAgent) } : {}) })
})

test('usage reports carry only the body, the result and the app version', () => {
  const camera = { manufacturer: 'Panasonic', model: 'DC-S5M2', firmware: '3.0', writeSupported: false, writeExperimental: true }
  assert.deepEqual(usageReport('camera_list_luts', 'ok', 6412.4, camera, '0.1.9', 'Windows'),
    { event: 'list', model: 'DC-S5M2', firmware: '3.0', support: 'experimental', result: 'ok', ms: 6412, version: '0.1.9', os: 'Windows' })
  assert.deepEqual(usageReport('camera_status', 'no_camera', 900, null, '0.1.9', undefined),
    { event: 'status', model: '', firmware: '', support: '', result: 'no_camera', ms: 900, version: '0.1.9' })
  assert.deepEqual(usageReport('camera_list_luts', 'no_camera', 5020, null, '0.1.16', 'Windows', 'other'),
    { event: 'list', model: '', firmware: '', support: '', result: 'no_camera', ms: 5020, version: '0.1.16', os: 'Windows', seen: 'other' })
  assert.deepEqual(usageReport('camera_list_luts', 'unknown_layout', 7000, camera, '0.1.17', 'Windows', null, 'no_titles'),
    { event: 'list', model: 'DC-S5M2', firmware: '3.0', support: 'experimental', result: 'unknown_layout', ms: 7000, version: '0.1.17', os: 'Windows', reason: 'no_titles' })
  assert.equal(usageReport('camera_list_luts', 'unknown_layout', 5000, camera, '0.1.19', 'Windows', null, 'no_titles', 'n41.l1.611.0_p-').shape, 'n41.l1.611.0_p-')
  assert.equal('shape' in usageReport('camera_list_luts', 'unknown_layout', 5000, camera, '0.1.19', 'Windows', null, 'no_titles', 'MY LUT NAME')!, false)
  assert.equal(usageReport('camera_register_lut', 'unconfirmed', 30000, camera, '1.3.2', 'macOS', null, null, null, 'verify-2019.verify-usbm9900')!.step, 'verify-2019.verify-usbm9900')
  assert.equal(usageReport('camera_restore_backup', 'verify_failed', 18000, camera, '1.4.2', 'macOS', null, null, null, 'verify-item0460n2')!.step, 'verify-item0460n2')
  for (const step of ['MY LUT NAME', 'verify-', 'verify-2019.', 'other-2019', 'verify-Jane']) assert.equal('step' in usageReport('camera_register_lut', 'unconfirmed', 1, camera, '1.3.2', 'macOS', null, null, null, step)!, false)
  assert.equal(usageReport('courier_list', 'ok', 1, camera, '0.1.9', 'macOS'), null)
  assert.equal(usageSupport({ writeSupported: true, writeExperimental: false }), 'supported')
  assert.equal(usageSupport({ writeSupported: false, writeExperimental: false }), 'unsupported')
})
