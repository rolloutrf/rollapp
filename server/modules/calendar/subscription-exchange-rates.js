import { SUBSCRIPTION_CURRENCIES } from "../../../shared/modules/calendar/subscription-calendar.js";
import { isPlanningDate } from "../../../shared/modules/planning/planning.js";

const source = "https://api.frankfurter.dev/v2/rates?base=USD";
const hour = 60 * 60 * 1000;
const day = 24 * hour;

function currentQuotes(rows, now) {
  return Object.fromEntries(rows.filter((row) => {
    if (!row || typeof row !== "object") return false;
    const { base, quote, rate, date } = row;
    if (base !== "USD" || quote === "USD" || !SUBSCRIPTION_CURRENCIES.includes(quote)) return false;
    if (!Number.isFinite(rate) || rate <= 0 || !isPlanningDate(date)) return false;
    const daysOld = (now - Date.parse(date)) / day;
    return daysOld >= -1 && daysOld < 8;
  }).map(({ quote, rate, date }) => [quote, { rate, date }]));
}

export function createSubscriptionRatesLoader({ fetchRates = fetch, now = Date.now } = {}) {
  let rows = [];
  let refreshAt = 0;
  let stale = false;
  let request;
  return async () => {
    if (now() >= refreshAt) {
      request ??= (async () => {
        try {
          const response = await fetchRates(source, { signal: AbortSignal.timeout(5000), redirect: "error" });
          if (!response.ok) throw new Error("Exchange rates unavailable");
          const latest = await response.json();
          if (!Array.isArray(latest) || !Object.keys(currentQuotes(latest, now())).length) throw new Error("Exchange rates missing");
          rows = latest;
          stale = false;
          refreshAt = now() + hour;
        } catch {
          stale = true;
          refreshAt = now() + 60_000;
        }
      })();
      await request;
      request = undefined;
    }
    const quotes = currentQuotes(rows, now());
    return Object.keys(quotes).length ? { quotes, stale } : null;
  };
}

export function registerSubscriptionExchangeRates(app, { requireAuth, asyncRoute, loadRates = createSubscriptionRatesLoader() }) {
  app.get("/api/planning/subscriptions/exchange-rates", requireAuth, asyncRoute(async (_req, res) => {
    const snapshot = await loadRates();
    res.set("Cache-Control", "no-store");
    if (!snapshot) return res.status(503).json({ error: "Курсы валют временно недоступны" });
    res.json(snapshot);
  }));
}
