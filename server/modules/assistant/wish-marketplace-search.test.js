import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { findWishMarketplaceOffers } from "./wish-marketplace-search.js";

const wish = { title: "Ulanzi L024", space: "products" };
const offer = {
  title: "Ulanzi L024",
  marketplaceId: "ozon",
  url: "https://www.ozon.ru/product/12345/",
};
const credential = { provider: "openrouter", apiKey: "test" };

test("direct search results survive an AI timeout and are returned for the saved snapshot", async () => {
  const previews = [];
  const signal = new AbortController().signal;
  const { result, aiSearch, resolvedOffers } = await findWishMarketplaceOffers(wish, {
    credential,
    marketplaceIds: ["ozon"],
    signal,
    aiTimeoutMs: 10,
    aiSearch: async (_wish, _credential, { signal: providerSignal }) => {
      await delay(1_000, null, { signal: providerSignal });
      assert.fail("The AI request should have been cancelled");
    },
    searchCatalogs: async (_wish, options) => {
      assert.equal(options.signal, signal);
      return [];
    },
    searchIndex: async (_wish, options) => {
      assert.equal(options.signal, signal);
      return [offer];
    },
    onPreview: (offers) => previews.push(offers),
    onIndexError: assert.fail,
  });

  assert.equal(signal.aborted, false);
  assert.equal(aiSearch.status, "rejected");
  assert.equal(aiSearch.reason.code, "marketplace_ai_timeout");
  assert.deepEqual(previews, [[offer]]);
  assert.deepEqual(resolvedOffers, [offer]);
  assert.deepEqual(result.offers, [offer]);
});

test("closing the request still cancels the search after it previews a usable offer", async () => {
  const controller = new AbortController();
  const reason = new Error("Request closed");
  await assert.rejects(findWishMarketplaceOffers(wish, {
    credential,
    marketplaceIds: ["ozon"],
    signal: controller.signal,
    aiSearch: async (_wish, _credential, { signal }) => {
      await delay(1_000, null, { signal });
      assert.fail("The AI request should have been cancelled");
    },
    searchCatalogs: async () => [offer],
    searchIndex: assert.fail,
    onPreview: () => controller.abort(reason),
    onIndexError: assert.fail,
  }), (error) => error === reason);
});

test("a local query changes only catalog search terms and never calls the cloud model", async () => {
  const { fetchMarketplaceResolvedOffers } = await import("./marketplace-resolvers.js");
  const title = "Case for iPhone 15 Pro Max SKU: 95115014";
  const searchQuery = "чехол iPhone 15 Pro Max";
  const requests = [];
  const { result } = await findWishMarketplaceOffers({ title, space: "products", price: 18500 }, {
    credential, searchQuery, marketplaceIds: ["wildberries"], signal: new AbortController().signal,
    aiSearch: async () => { requests.push("cloud"); },
    searchCatalogs: (original, options) => fetchMarketplaceResolvedOffers(original, {
      ...options,
      fetchImpl: async url => {
        requests.push(url.searchParams.get("query"));
        return Response.json({ products: [
          "iPhone 15 Pro Max", "Чехол iPhone 15 Pro", "Чехол для iPhone 16 Pro Max", "Чехол для iPhone 15 Pro Max",
        ].map((name, index) => ({ name, id: index + 1, sizes: [{ price: { product: 1200000 } }] })) });
      },
    }),
    searchIndex: assert.fail, onPreview() {}, onIndexError: assert.fail,
  });
  assert.deepEqual(requests, [searchQuery]);
  assert.deepEqual(result.offers.map(offer => offer.url), ["https://www.wildberries.ru/catalog/4/detail.aspx"]);
});

test("preview and saved offers retain the original even if direct lookup fails", async () => {
  const url = "https://ozon.ru/t/original?size=8#black";
  const previews = [];
  const { result } = await findWishMarketplaceOffers({ ...wish, url }, {
    credential, signal: new AbortController().signal,
    searchCatalogs: async () => { throw Error("Unavailable"); },
    aiSearch: async () => ({ offers: [offer] }),
    onPreview: rows => previews.push(rows),
  });
  assert.equal(previews.length, 1);
  for (const rows of [previews[0], result.offers]) {
    assert.deepEqual(rows.map(row => row.url), [url, offer.url]);
    assert.equal(rows[0].source, true);
  }
});
