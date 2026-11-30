import assert from "node:assert/strict";
import { test } from "node:test";
import { createSubscriptionRatesLoader } from "./subscription-exchange-rates.js";

test("subscription rates share one anonymous request, cache for an hour and age out on failures", async () => {
  const date = "2026-11-29";
  let now = Date.parse(date);
  let requests = 0;
  let failure = false;
  const load = createSubscriptionRatesLoader({
    now: () => now,
    fetchRates: async (url) => {
      requests += 1;
      assert.equal(url, "https://api.frankfurter.dev/v2/rates?base=USD");
      if (failure) return new Response(null, { status: 503 });
      return Response.json([
        { base: "USD", quote: "RUB", rate: 82.2, date },
        { base: "USD", quote: "EUR", rate: 0, date },
        { base: "USD", quote: "BYN", rate: 3, date: "2026-11-01" },
        { base: "EUR", quote: "RUB", rate: 105, date },
      ]);
    },
  });
  const fresh = { quotes: { RUB: { rate: 82.2, date } }, stale: false };
  assert.deepEqual(await Promise.all([load(), load()]), [fresh, fresh]);
  now += 59 * 60_000;
  assert.deepEqual(await load(), fresh);
  assert.equal(requests, 1);
  failure = true;
  now += 60_000;
  assert.deepEqual(await load(), { ...fresh, stale: true });
  assert.deepEqual(await load(), { ...fresh, stale: true });
  assert.equal(requests, 2);
  now += 8 * 86_400_000;
  assert.equal(await load(), null);
});
