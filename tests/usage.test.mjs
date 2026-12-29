import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { usageRow } from '../server/worker.mjs';

function database() {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      const statement = { sql, values: [], bind(...values) { statement.values = values; return statement; }, async run() { statements.push(statement); return {}; } };
      return statement;
    },
  };
}

const good = { event: 'register', model: 'DC-S1M2', firmware: '1.5', support: 'supported', result: 'ok', ms: 24810, version: '0.1.9', os: 'macOS' };

function send(body, { origin = 'tauri://localhost', method = 'POST', env = { USAGE: database() } } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' };
  if (origin) headers.Origin = origin;
  const init = { method, headers };
  if (method === 'POST') init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return worker.fetch(new Request('https://sosang.example/api/usage', init), env);
}

test('a report from the app is stored as one row without anything about the sender', async () => {
  const env = { USAGE: database() };
  const response = await send(good, { env });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'tauri://localhost');
  const insert = env.USAGE.statements.find(s => s.sql.startsWith('INSERT'));
  assert.match(insert.values[0], /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(insert.values.slice(1), ['register', 'DC-S1M2', '1.5', 'supported', 'ok', 24810, '0.1.9', 'macOS', '', '', '', '']);
  assert(!JSON.stringify(insert.values).includes('203.0.113.7'));
});

test('only the desktop app may report', async () => {
  for (const origin of ['https://sosang.example', 'https://evil.example', null]) {
    const env = { USAGE: database() };
    assert.equal((await send(good, { origin, env })).status, 403);
    assert.equal(env.USAGE.statements.length, 0);
  }
  assert.equal((await send(undefined, { method: 'OPTIONS' })).status, 204);
  assert.equal((await send(undefined, { method: 'GET' })).status, 405);
});

test('reports outside the fixed shape are refused', () => {
  assert.deepEqual(usageRow(good), { ...good, seen: '', reason: '', shape: '', step: '' });
  assert.deepEqual(usageRow({ ...good, event: 'card_register', model: 'DC-L10', firmware: '' }), { ...good, event: 'card_register', model: 'DC-L10', firmware: '', seen: '', reason: '', shape: '', step: '' });
  assert.deepEqual(usageRow({ event: 'status', result: 'no_camera', ms: 900, version: '0.1.9' }), { event: 'status', model: '', firmware: '', support: '', result: 'no_camera', ms: 900, version: '0.1.9', os: '', seen: '', reason: '', shape: '', step: '' });
  assert.deepEqual(usageRow({ event: 'list', result: 'no_camera', ms: 5020, version: '0.1.16', seen: 'storage' }).seen, 'storage');
  assert.equal(usageRow({ event: 'list', model: 'DC-S9', firmware: '2.0', result: 'unknown_layout', ms: 7000, version: '0.1.17', reason: 'no_titles' }).reason, 'no_titles');
  const shape = 'n41.l1.611.0_p0.41.968.h301.0.39704.0.39688_i2f6.0.39704';
  const layout = { event: 'list', model: 'DC-S9', firmware: '2.1', result: 'unknown_layout', ms: 5000, version: '0.1.19', reason: 'no_titles', shape };
  assert.equal(usageRow(layout).shape, shape);
  // Layout numbers come only with unreadable settings data, and only as numbers.
  assert.equal(usageRow({ ...good, shape }), null);
  for (const bad of ['n41 MY LUT', 'n41.l1.<b>', 'x'.repeat(201), 41]) assert.equal(usageRow({ ...layout, shape: bad }), null, String(bad));
  // Failed steps come only with a failure, and only as fixed words and codes.
  const failed = { ...good, result: 'unconfirmed', step: 'verify-2019.verify-usbm9900' };
  assert.equal(usageRow(failed).step, failed.step);
  assert.equal(usageRow({ ...failed, result: 'verify_failed', step: 'verify-item0460n2.verify-bytes9197673' }).step, 'verify-item0460n2.verify-bytes9197673');
  assert.equal(usageRow({ ...failed, result: 'ok' }), null);
  for (const bad of ['MY LUT NAME', 'verify-', 'verify-2019.', 'other-2019', 'verify-Jane', 'x'.repeat(200), 2019]) assert.equal(usageRow({ ...failed, step: bad }), null, String(bad));
  for (const change of [
    { event: 'photo' }, { result: 'OK!' }, { ms: -1 }, { ms: 1.5 }, { ms: 4_000_000 }, { version: 'dev' },
    { model: 'x'.repeat(41) }, { model: 'serial\n123' }, { firmware: 7 }, { support: 'maybe' }, { os: '<script>' }, { seen: 'Jane iPhone' }, { reason: 'item 0x02f6 not found' },
  ]) assert.equal(usageRow({ ...good, ...change }), null, JSON.stringify(change));
  for (const value of [null, [], 'text']) assert.equal(usageRow(value), null);
});

test('the rate limit and a missing database stop a report before it is stored', async () => {
  const env = { USAGE: database(), USAGE_LIMIT: { async limit() { return { success: false }; } } };
  assert.equal((await send(good, { env })).status, 429);
  assert.equal(env.USAGE.statements.length, 0);
  assert.equal((await send(good, { env: {} })).status, 503);
  assert.equal((await send('{bad', {})).status, 400);
});

test('a private preview version never writes statistics or sends inquiries', async () => {
  const { isPreviewHost } = await import('../server/worker.mjs');
  assert.equal(isPreviewHost('t1a2b3c4d5e6-sosang.someone.workers.dev'), true);
  assert.equal(isPreviewHost('sosang.someone.workers.dev'), false);
  assert.equal(isPreviewHost('sosang.app'), false);
  for (const path of ['/api/usage', '/api/download', '/api/contact']) {
    const env = { USAGE: database(), CONTACT: { put() { throw new Error('preview must not store'); } } };
    const response = await worker.fetch(new Request('https://t1a2b3c4d5e6-sosang.someone.workers.dev' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://t1a2b3c4d5e6-sosang.someone.workers.dev' }, body: JSON.stringify(good),
    }), env, { waitUntil() {} });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    assert.equal(env.USAGE.statements.length, 0);
  }
  const env = { USAGE: database() };
  assert.equal((await send(good, { env })).status, 200);
  assert(env.USAGE.statements.some(s => s.sql.startsWith('INSERT')), 'production still records');
});
