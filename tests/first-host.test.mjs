import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../server/worker.mjs';
import { APP_SERVER } from '../scripts/app-update.mjs';

const served = { ASSETS: { fetch: async () => new Response('file') } };
const ask = (url, method = 'GET') => worker.fetch(new Request(url, { method }), served);

test('pages on the first address move to sosang.app', async () => {
  for (const [path, target] of [['/', '/'], ['/index.html', '/'], ['/?from=cafe', '/?from=cafe'], ['/ko', '/ko'], ['/ko/', '/ko/'], ['/en/lumix-lut/', '/en/lumix-lut/']]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await ask(APP_SERVER + path, method);
      assert.equal(response.status, 301, path);
      assert.equal(response.headers.get('Location'), `https://sosang.app${target}`);
    }
  }
});

test('files the installed apps read stay on the first address', async () => {
  for (const path of ['/catalog.json', '/luts/c200/0001STD.cube', '/easy/img/a__b.jpg', '/look-thumbs/a.bin', '/guides/luts-ko.mp4', '/assets/a.js', '/app/releases/1.4.0/sosang.app.tar.gz', '/korea.json', '/app/latest.json', '/app/v2/latest.json', '/api/locale'])
    assert.notEqual((await ask(APP_SERVER + path)).status, 301, path);
});

test('sosang.app and test uploads never redirect', async () => {
  for (const host of ['https://sosang.app', 'https://t1a2b3c4d5e6-sosang.film-lab-jc.workers.dev'])
    for (const path of ['/', '/ko/', '/en/lumix-lut/']) assert.equal((await ask(host + path)).status, 200, host + path);
});
