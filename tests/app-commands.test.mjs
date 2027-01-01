import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A command missing from either list is refused at run time, and the screen may hide the refusal.
test('every app command is listed and granted', () => {
  const read = name => readFileSync(new URL(`../src-tauri/${name}`, import.meta.url), 'utf8')
  const handler = read('src/lib.rs').match(/generate_handler!\[([\s\S]*?)\]/)[1]
  const commands = [...handler.matchAll(/(\w+)\s*,?\s*(?:\n|$)/g)].map(m => m[1]).sort()
  const listed = [...read('build.rs').match(/commands = &\[([^\]]*)\]/)[1].matchAll(/"(\w+)"/g)].map(m => m[1]).sort()
  const granted = [...read('capabilities/default.json').matchAll(/"allow-([\w-]+)"/g)].map(m => m[1].replaceAll('-', '_')).sort()
  assert.ok(commands.length > 30)
  assert.deepEqual(listed, commands)
  assert.deepEqual(granted, commands)
})
