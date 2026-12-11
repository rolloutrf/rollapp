import { randomBytes } from "node:crypto";

// Only this sandboxed document can load the counter. The application CSP stays unchanged.
export function registerCommerceMetrika(app, counterId) {
  app.get("/api/commerce/metrika", (_req, res) => {
    if (!Number.isSafeInteger(counterId) || counterId < 1) return res.sendStatus(404);
    const nonce = randomBytes(18).toString("base64");
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}' https://mc.yandex.ru; connect-src https://mc.yandex.ru https://mc.yandex.com; img-src https://mc.yandex.ru https://mc.yandex.com; frame-ancestors 'self'; sandbox allow-scripts`,
    }).type("html").send(`<!doctype html><meta charset="utf-8">
<script nonce="${nonce}">
  const id = ${counterId};
  window.dataLayer = [];
  window.ym = function () { (ym.a = ym.a || []).push(arguments); };
  ym.l = Date.now();
  ym(id, "init", { ecommerce: true, defer: true });
  ym(id, "hit", "/alice/checkout", { params: { source: "alice" } });
  window.addEventListener("message", event => {
    if (event.source !== parent || parent === window || !event.data) return;
    const { step, id: order, amount, products } = event.data;
    if (["pickup", "review", "complete"].includes(step)) ym(id, "reachGoal", "alice_" + step);
    if (step === "purchase" && order && Number.isSafeInteger(amount) && Array.isArray(products)) {
      // Rolls have no ISO 4217 code. Keep them out of fiat revenue.
      ym(id, "reachGoal", "alice_purchase", { order_id: order, amount, currency: "ROLL" });
      dataLayer.push({ ecommerce: { purchase: { actionField: { id: order, affiliation: "alice" }, products } } });
    }
  });
</script><script async src="https://mc.yandex.ru/metrika/tag.js"></script>`);
  });
}
