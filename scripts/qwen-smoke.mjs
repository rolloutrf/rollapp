// Opt-in real model check. No account, database, or cloud inference.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { once } from 'node:events';
import express from 'express';
import { chromium } from 'playwright-core';
import { browserLaunchOptions } from './browser-runtime.mjs';
import { catalogTitle, localCatalogQuery } from '../shared/modules/assistant/marketplace-query.js';
import { registerQwenAssets } from '../server/modules/assistant/qwen-assets.js';

const app = express();
const files = (await readdir('dist/assets')).filter(file => /^qwen-worker-.*\.js$/.test(file));
assert.equal(files.length, 1, 'Build the Rollapp client before this check');
const downloads = [];
registerQwenAssets(app, {
  requireAuth(req, res, next) {
    req.user = { id: 'browser-check' };
    downloads.push(req.path);
    res.on('close', () => {
      if (!res.writableFinished || res.statusCode !== 200) console.error(req.path, res.statusCode, res.writableFinished);
    });
    next();
  },
});
app.get('/', (_req, res) => res.send('<!doctype html><title>Qwen</title><link rel="icon" href="data:,">'));
app.use(express.static('dist'));
const browser = await chromium.launch(browserLaunchOptions());
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const page = await browser.newPage();
  // Routing disables Chrome's HTTP cache. The second worker must reuse IndexedDB.
  await page.route('**/*', route => route.continue());
  page.on('console', message => console.log(message.text().slice(0, 200)));
  page.on('requestfailed', request => console.error(request.url(), request.failure()));
  await page.goto('http://127.0.0.1:' + server.address().port);
  const title = 'Case for iPhone 15 Pro Max SKU: 95115014';
  for (const pass of ['query', 'rank', 'chat', 'cached']) {
    const reply = await page.evaluate(({file, pass, title}) => new Promise((resolve, reject) => {
      const worker = window.qwen ??= new Worker('/assets/' + file, { type: 'module' });
      const timeout = setTimeout(() => reject(Error('timeout')), 300_000);
      worker.onerror = event => reject(Error(event.message));
      worker.onmessage = ({ data }) => {
        if (data.error) reject(Error(pass + ' ' + data.error));
        if (!data.reply) return;
        clearTimeout(timeout);
        if (pass === 'chat' || pass === 'cached') {
          worker.terminate();
          window.qwen = null;
        }
        resolve(data.reply);
      };
      const candidates = pass === 'rank' ? [
        { index: 0, title: 'Чехол для iPhone 15 Pro Max', price: 12000, currency: 'RUB', available: true },
        { index: 1, title: 'Чехол для iPhone 15 Pro Max', price: 13000, currency: 'RUB', available: true },
      ] : [];
      worker.postMessage(['query', 'rank'].includes(pass) ? { title, candidates }
        : [{ role: 'user', content: 'Сколько будет 2 + 2? Ответь одной цифрой.' }]);
    }), { file: files[0], pass, title: catalogTitle(title) });
    if (pass === 'query') assert.ok(localCatalogQuery(title, JSON.parse(reply).query), reply);
    else if (pass === 'rank') assert.ok(['0', '1'].includes(JSON.parse(reply).best), reply);
    else assert.match(reply, /4/);
    assert.equal(downloads.length, 12, 'Expected a single download of each model file');
    console.log(pass, reply, downloads.length);
  }
} finally {
  await browser.close();
  server.close();
}
