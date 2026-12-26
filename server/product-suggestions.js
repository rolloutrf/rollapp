import { createRolloutSuggestions } from "./rollout-suggestions.js";
import { createRateLimit } from "./modules/runtime/rate-limit.js";

import { createProductSuggestions, ProductSuggestionsError } from "./modules/catalog-marketplace/master-suggestions.js";

export function normalizeProductQuery(value) {
  if (typeof value !== "string" || value.length > 160 || /[\u0000-\u001f\u007f]/u.test(value)) return null;
  const query = value.trim().replace(/\s+/gu, " ");
  return query.length >= 3 ? query : null;
}

export function registerProductSuggestionRoutes(app, { requireAuth, service = createProductSuggestions(), rollout = createRolloutSuggestions() }) {
  const rateLimit = createRateLimit({ windowMs: 60_000, max: 30, key: (req) => req.user?.id,
    message: "Подсказки заняты. Можно продолжить ввод вручную.", code: "PRODUCT_SUGGESTIONS_LIMIT" });
  // POST keeps drafts out of URL/access logs. This handler never writes to the database.
  app.post("/api/catalog/product-suggestions", requireAuth, rateLimit, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const query = normalizeProductQuery(req.body?.query);
    if (!query) return res.status(400).json({ error: "Введите от 3 до 160 символов." });
    if (req.body.source === "rollout") {
      try {
        return res.json({ items: await rollout(query), source: "Rollout" });
      } catch {
        return res.status(503).json({ error: "Каталог Роллаута временно недоступен. Введите название вручную." });
      }
    }
    try { return res.json({ items: await service.search(query), source: "rollout_catalog" }); }
    catch (error) {
      if (!(error instanceof ProductSuggestionsError)) console.error("[master-catalog] search failed", error.code);
      const failure = error instanceof ProductSuggestionsError ? error : new ProductSuggestionsError();
      if (failure.retryAfterSeconds) res.set("Retry-After", String(failure.retryAfterSeconds));
      return res.status(failure.status).json({ error: failure.message, retryAfterSeconds: failure.retryAfterSeconds });
    }
  });
}
