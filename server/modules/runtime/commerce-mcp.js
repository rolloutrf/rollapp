import { toNodeHandler } from "@modelcontextprotocol/node";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { commerceConfig, commercePath, registerCommerceOAuth, toolScopes } from "../auth/commerce-oauth.js";
import { searchProducts, getProducts, quoteCart, currency } from "../catalog-marketplace/commerce-catalog.js";
import { checkoutId, createCheckout, getOrder, cancelOrder, readCheckout, confirmCheckout } from "../checkout/commerce-orders.js";
import { createCdekCatalog, CdekError } from "../delivery/cdek.js";
import { RollsError } from "../payments/rolls.js";
import { readCommercePreferences } from "../profile/profile-commerce.js";
import { registerCommerceMetrika } from "./commerce-metrika.js";
import { createRateLimit } from "./rate-limit.js";

const id = z.string().trim().min(1).max(128);
const cartItems = z.array(z.strictObject({ offer_id: id, quantity: z.int().positive().max(1_000_000) })).max(50);
const read = { readOnlyHint: true };
const write = { readOnlyHint: false, idempotentHint: true, destructiveHint: false };

function commerceServer({ authInfo, transaction, config, catalog }) {
  const server = new McpServer({ name: "rollapp-commerce", version: "1.0.0" }, { maxToolInputElements: 500 });
  function register(name, description, inputSchema, handler, annotations = read) {
    server.registerTool(name, { description, inputSchema, annotations }, async input => {
      try {
        const scope = toolScopes[name];
        if (scope && (!authInfo?.userId || !authInfo.scopes.includes(scope))) {
          throw new RollsError("Войдите в Роллапп и разрешите операцию.", "FORBIDDEN", 403);
        }
        // Refresh the shared pickup catalog before taking transaction locks.
        // An existing order can still be recovered if CDEK is offline.
        if (name === "get_checkout_url") await catalog().catch(error => {
          if (!(error instanceof CdekError)) throw error;
        });
        const data = scope ? await transaction(client => handler(client, authInfo.userId, input, config)) : handler(input, config.origin);
        return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (error) {
        const text = error instanceof RollsError ? error.message : "Магазин временно недоступен. Повторите тот же запрос позже.";
        return { isError: true, content: [{ type: "text", text }] };
      }
    });
  }
  register("search_products", "Ищет котов Роллапп по названию, цвету и настроению. Ценовые границы в роллах. Для продолжения передайте next_page в page. Ничего не сохраняет.",
    z.strictObject({ query: z.string().trim().max(160), min_price: z.int().nonnegative().optional(), max_price: z.int().nonnegative().optional(),
      page: z.int().min(1).max(100).optional(), limit: z.int().min(1).max(20).optional() }), searchProducts);
  register("get_products", "Показывает характеристики и доступность по product_id из поиска. Для корзины используйте offer_id выбранного варианта. Ничего не меняет.",
    z.strictObject({ product_ids: z.array(id).min(1).max(20) }), getProducts);
  register("update_cart", "Пересчитывает полный состав корзины Алисы в штуках и роллах. Передайте все offer_id с количеством, для очистки — пустой список. Согласуйте changes с покупателем. Заказ и резерв не создаются.",
    z.strictObject({ items: cartItems }), ({ items }) => quoteCart(items));
  register("get_checkout_url", "После согласования передайте принятые позиции, итог в роллах и уникальный attempt_id. Возвращает merchant_checkout на один час либо изменения для согласования. Повторяйте с тем же attempt_id. Заказ и списание только при подтверждении на сайте после выбора ПВЗ CDEK.",
    z.strictObject({ items: cartItems.min(1), expected_total: z.int().positive(), currency: z.literal(currency),
      attempt_id: id, return_url: z.string().regex(/^[!-~]{1,512}$/).optional() }), createCheckout, write);
  register("get_order", "Проверяет только заказ Алисы текущего покупателя по checkout_id или order_id. Возвращает этап, оплату и актуальные условия отмены без изменения заказа.",
    z.strictObject({ checkout_id: checkoutId.optional(), order_id: z.uuid().optional() })
      .refine(input => Boolean(input.checkout_id) !== Boolean(input.order_id), "Укажите только checkout_id или order_id."), getOrder);
  register("cancel_order", "Полностью отменяет заказ Алисы и возвращает роллы в кошелёк. Сначала покажите условия get_order, номер и сумму. Только при явном согласии покупателя укажите confirmed=true, ожидаемую комиссию в роллах, order_id и устойчивый request_id для повторов.",
    z.strictObject({ order_id: z.uuid(), request_id: id, expected_fee: z.int().nonnegative(), currency: z.literal(currency), confirmed: z.literal(true) }),
    cancelOrder, { ...write, destructiveHint: true });
  return server;
}

export function registerCommerceMcp(app, { query, transaction, requireAuth, asyncRoute, config = commerceConfig() }) {
  registerCommerceMetrika(app, config.counterId);
  const auth = registerCommerceOAuth(app, { config, query, transaction, requireAuth, asyncRoute });
  const catalog = createCdekCatalog(query);
  const serve = toNodeHandler(createMcpHandler(({ authInfo }) => commerceServer({ authInfo, transaction, config, catalog })));
  const limit = createRateLimit({ windowMs: 60_000, max: 180 });
  app.all(commercePath, limit, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.get("Origin") && req.get("Origin") !== config.origin) return res.sendStatus(403);
    if (req.get("Agent-Intent") !== "user-delegated") return res.status(400).json({ error: "Требуется Agent-Intent: user-delegated" });
    next();
  }, asyncRoute(auth), asyncRoute((req, res) => serve(req, res, req.body)));

  // Only the browser session may confirm a debit. The OAuth bearer never becomes a REST session.
  const buyerLimit = createRateLimit({ windowMs: 60_000, max: 20, key: req => req.user.id });
  const buyer = handler => asyncRoute(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      return res.json(await transaction(client => handler(client, req.user.id, req)));
    } catch (error) {
      if (!(error instanceof RollsError)) throw error;
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
  });
  app.get("/api/commerce/checkout/:id", requireAuth, buyerLimit,
    buyer((client, owner, req) => readCheckout(client, owner, req.params.id, config)));
  app.post("/api/commerce/purchases", requireAuth, buyerLimit, buyer(async (client, owner, req) => {
    if (!readCommercePreferences(req.user.enabled_spheres).marketplace) {
      throw new RollsError("Включите «Маркетплейс» в настройках разделов.", "MARKETPLACE_DISABLED", 403);
    }
    return { purchase: await confirmCheckout(client, owner, req.body, config) };
  }));
}
