import assert from 'node:assert/strict';
import test from 'node:test';
import { localCatalogQuery } from '../../../shared/modules/assistant/marketplace-query.js';
import { selectMarketplaceOffers } from './marketplace-selection.js';
import { refreshMarketplaceOffers } from './marketplace-offer-stream.js';

const wish = {
  id: 'item', space: 'products', title: 'Case for iPhone 15 Pro Max SKU: 95115014',
  price: 18500, url: 'https://shop.example/case', description: 'private',
};
const item = {
  title: 'Чехол для iPhone 15 Pro Max', marketplaceId: 'wildberries',
  url: 'https://www.wildberries.ru/catalog/123/detail.aspx', price: 12000, currency: 'RUB', available: true,
};
const failed = { event: 'error', data: { localFallback: true, code: 'openrouter_offers_failed', error: 'Сбой OpenRouter' } };

function fixture(events, infer, controller = new AbortController()) {
  const calls = [];
  const output = [];
  const refresh = (id, options) => refreshMarketplaceOffers(id, {
    ...options, fetchImpl: async (url, init) => {
      assert.equal(url, '/api/wishes/item/marketplace-offers/refresh');
      const event = events[calls.length];
      calls.push(JSON.parse(init.body));
      return new Response('event: ' + event.event + '\ndata: ' + JSON.stringify(event.data) + '\n\n');
    },
  });
  const result = selectMarketplaceOffers(wish, {
    signal: controller.signal, onMessage: message => output.push(message), refresh, infer,
  });
  return { calls, output, result };
}

test('OpenRouter failure retries direct catalogs once with a grounded query and accepts only server cards', async () => {
  const { calls, output, result } = fixture([failed, { event: 'done', data: { snapshot: { offers: [item] } } }], async input => {
    assert.deepEqual(input, { title: 'чехол для iPhone 15 Pro Max', candidates: [] });
    return { reply: JSON.stringify({ query: 'чехол iPhone 15 Pro Max', url: 'https://wrong.example', price: 1 }) };
  });
  await result;
  assert.deepEqual(calls, [{}, { localQuery: 'чехол iPhone 15 Pro Max' }]);
  assert.deepEqual(output.find(({ event }) => event === 'done').data.snapshot.offers, [item]);
  assert.doesNotMatch(JSON.stringify(output), /wrong|OpenRouter/);
});

test('matches the selected index only against eligible cards and never sends links to Qwen', async () => {
  const second = { ...item, url: 'https://market.yandex.ru/card/case/123', marketplaceId: 'yandex-market' };
  const offers = [{ ...item, source: true }, item, { ...item, title: 'iPhone 15 Pro Max' }, second];
  const { result, calls, output } = fixture([{ event: 'done', data: { snapshot: { offers }, localFallback: true } }], async input => {
    assert.equal(input.candidates.length, 2);
    assert.doesNotMatch(JSON.stringify(input), /https|private/);
    return { reply: '{"best":"1","url":"javascript:alert(1)"}' };
  });
  await result;
  assert.deepEqual(calls, [{}]);
  assert.equal(output.at(-1).data.url, second.url);
});

test('a successful cloud response, account errors and app limits never start Qwen', async () => {
  let started = false;
  const infer = async () => { started = true; };
  await fixture([{ event: 'done', data: { snapshot: { offers: [item] } } }], infer).result;
  for (const code of ['marketplace_offers_forbidden', 'marketplace_offers_rate_limited']) {
    await assert.rejects(fixture([{ event: 'error', data: { code } }], infer).result, { code });
  }
  assert.equal(started, false);
});

test('unsupported WebGPU keeps a safe title retry, a second failure is terminal and cancellation wins', async () => {
  const noGpu = fixture([failed, failed], async () => { throw Error('WebGPU'); });
  await assert.rejects(noGpu.result, { code: failed.data.code });
  assert.deepEqual(noGpu.calls, [{}, { localQuery: 'чехол для iPhone 15 Pro Max' }]);
  const owner = new AbortController();
  const cancelled = fixture([failed], async () => {
    owner.abort();
    return { reply: '{"query":"чехол iPhone 15 Pro Max"}' };
  }, owner);
  await assert.rejects(cancelled.result, { name: 'AbortError' });
  assert.equal(cancelled.calls.length, 1);
});

test('catalog queries reject invented tokens, missing variants, extra numbers and URLs', () => {
  for (const query of ['Чехол iPhone 16 Pro Max', 'чехол iPhone 15 Pro', 'https://example.org', 'iPhone 15 Pro Max', 123, null]) {
    assert.equal(localCatalogQuery(wish.title, query), '');
  }
});

test('a retry with multiple real cards uses Qwen to rank them without another network search', async () => {
  const second = { ...item, marketplaceId: 'yandex-market', url: 'https://market.yandex.ru/card/case/123' };
  const { result, calls, output } = fixture([failed, { event: 'done', data: { snapshot: { offers: [item, second] } } }],
    async ({ candidates, title }) => ({ reply: JSON.stringify(candidates.length ? { best: '1' } : { query: title }) }));
  await result;
  assert.equal(calls.length, 2);
  assert.equal(output.at(-1).data.url, second.url);
});

test('case matching rejects phones, other variants and explicit conflicting SKUs', async () => {
  const { marketplaceOfferMatchesWish } = await import('./marketplace-offers.js');
  for (const title of ['iPhone 15 Pro Max', 'Чехол для iPhone 15 Pro', 'Case for iPhone 15 Pro Max SKU: 99999']) {
    assert.equal(marketplaceOfferMatchesWish(wish, { ...item, title }), false);
  }
  assert.equal(marketplaceOfferMatchesWish(wish, item), true);
  assert.equal(marketplaceOfferMatchesWish({ ...wish, title: 'iPhone 15 Pro Max' }, { ...item, title: wish.title }), false);
});
