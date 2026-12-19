import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createRateLimit } from '../runtime/rate-limit.js';

// Public Qwen2.5-0.5B-Instruct-q4f32_1-MLC mirror on кластер.роллаут.рф.
// Only fixed paths, no client cookies, query strings or messages go upstream.
const mirror = 'https://xn--80akne1aeh.xn--80avakjqg.xn--p1ai/qwen/resolve/main/';
const assets = {
  'small.wasm': [5713183, '6ba8b8f85be2e86f7ca16454d199bfc83e672ec010f4f6e265240c22505f5829'],
  'mlc-chat-config.json': [2041, '6ac10b5805b22c82f1867d9be61530d03755e8741c2b7335f120ffa1c15ae8f1'],
  'params_shard_0.bin': [68067328, 'cb329fab0c8928aa483b43cf425b8dc19c9b669418c102c0411f45fb0a515b55'],
  'params_shard_1.bin': [33234176, '08da1b93fd5d427aa7dafb5af8e2ffc68a630698186eb41abb1229f090fdd990'],
  'params_shard_2.bin': [33505280, '114106e371472c94f39c28834f95a44924eeac8202d9520bbb46d5f7457657c4'],
  'params_shard_3.bin': [33053696, '2de95c1472f18315d1bf1e26c34a79b2f3645141e221d9a7da825203ea6ee90e'],
  'params_shard_4.bin': [33020928, '8e6f54644b2cbbb9c041083c1e3a8a3475e3a5b37e5e361140e35cff5f50d9e6'],
  'params_shard_5.bin': [29211648, 'e78186d6ef6ddc381b5d1846ebb7c3ddc62bf5a1bc9544966fca084f5305f8a3'],
  'params_shard_6.bin': [33297408, '8d625775408fb8ffc99430e4293a7283cd372683965b982649c73daa856cb41d'],
  'params_shard_7.bin': [14605824, '5d333f26220b8c084c5019b0e25ff2bebf1cccbc7c1f1a59724f9ba6d4afb5a9'],
  'tensor-cache.json': [102431, 'bfb7adf1d3c1b8ea6606e6f126a126c575ce39381a4712ca65da992beb177e98'],
  'tokenizer.json': [7031645, 'c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539'],
};

// Withhold the last chunk until verification. WebLLM must never cache a
// complete but incorrect artifact. Avoid buffering whole shards in Node.
async function* verified(source, [size, digest]) {
  const hash = createHash('sha256');
  let remaining = size;
  for await (const chunk of source) {
    remaining -= chunk.length;
    if (remaining < 0) throw new Error('Oversized Qwen asset');
    hash.update(chunk);
    if (!remaining) {
      if (hash.digest('hex') !== digest) throw new Error('Invalid Qwen asset');
      yield chunk;
      return;
    }
    yield chunk;
  }
  throw new Error('Incomplete Qwen asset');
}

export function registerQwenAssets(app, { requireAuth, fetchAsset = fetch }) {
  // Only the dedicated, bundled Qwen worker needs WebAssembly compilation.
  app.get(/^\/assets\/qwen-worker-[\w-]+\.js$/, (_req, res, next) => {
    res.set("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'");
    next();
  });
  const limit = createRateLimit({ windowMs: 60_000, max: 36, key: req => req.user.id });
  app.get('/api/messenger/assistant/qwen/v1/resolve/main/:name', requireAuth, limit, async (req, res) => {
    const { name } = req.params;
    if (!Object.hasOwn(assets, name)) return res.sendStatus(404);
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      const path = name === 'small.wasm' ? name : 'light/' + name;
      const response = await fetchAsset(mirror + path, {
        redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]),
      });
      if (!response.ok || !response.body) return res.sendStatus(502);
      res.type(name).set('Cache-Control', 'private, max-age=31536000, immutable, no-transform');
      await pipeline(verified(response.body, assets[name]), res);
    } catch {
      if (!res.destroyed && !res.headersSent) res.sendStatus(502);
      else res.destroy();
    } finally {
      controller.abort();
    }
  });
}
