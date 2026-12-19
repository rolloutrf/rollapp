import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { registerQwenAssets } from './qwen-assets.js';

test('Qwen assets require authentication, fixed paths and verified content', async t => {
  const requests = [];
  const app = express();
  registerQwenAssets(app, {
    requireAuth(req, res, next) {
      if (!req.headers.cookie) return res.sendStatus(401);
      req.user = { id: 'test' };
      next();
    },
    async fetchAsset(url, options) {
      requests.push({ url, options });
      return new Response(Buffer.alloc(2041));
    },
  });
  app.use((_req, res) => res.end());
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const base = origin + '/api/messenger/assistant/qwen/v1/resolve/main/';
  const headers = { cookie: 'test=session', authorization: 'Bearer private' };
  assert.equal((await fetch(base + 'small.wasm')).status, 401);
  assert.equal((await fetch(base + 'unknown.bin', { headers })).status, 404);
  assert.equal((await fetch(base + 'constructor', { headers })).status, 404);
  assert.equal(requests.length, 0);
  await assert.rejects(async () => {
    const response = await fetch(base + 'mlc-chat-config.json?data=private', { headers });
    if (!response.ok) throw new Error('Rejected');
    await response.arrayBuffer();
  });
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/light\/mlc-chat-config\.json$/);
  assert.equal(requests[0].options.headers, undefined);
  assert.equal(requests[0].options.redirect, 'error');
  const csp = async path => (await fetch(origin + '/assets/' + path)).headers.get('Content-Security-Policy');
  assert.match(await csp('qwen-worker-xY1.js'), /'wasm-unsafe-eval'/);
  assert.equal(await csp('other-xY1.js'), null);
});
