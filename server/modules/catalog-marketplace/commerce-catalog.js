import { STORE_CATS, catByOffer, catTitle } from "../../../shared/modules/catalog-marketplace/store-cats.js";
import { CAT_STORE_PRICE } from "../../../shared/modules/checkout/cat-store-price.js";
import { ROLLS_MAX_TRANSFER } from "../../../shared/modules/payments/rolls.js";

export const currency = "ROLL";
export const storeContext = "Магазин котов Роллапп. Оплата внутренними роллами. Пункт выдачи CDEK в России выбирается при оформлении, доплаты за доставку нет.";
const normalize = text => text.toLocaleLowerCase("ru").replaceAll("ё", "е");

function product(cat, origin) {
  const product_id = `cat:${cat.id}`;
  return {
    product_id, name: catTitle(cat), price: CAT_STORE_PRICE, currency, unit: "шт.", available: true,
    product_url: `${origin}/app/store?tab=products#${product_id}`, image_url: origin + cat.image,
  };
}

export function searchProducts({ query, min_price, max_price, page = 1, limit = 6 }, origin) {
  const terms = normalize(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const matches = STORE_CATS.filter(cat => {
    const title = normalize(catTitle(cat));
    return CAT_STORE_PRICE >= (min_price ?? 0) && CAT_STORE_PRICE <= (max_price ?? Infinity)
      && terms.every(term => title.includes(term) || ["коты", "котов", "котики", "котик"].includes(term));
  });
  const start = (page - 1) * limit;
  return { items: matches.slice(start, start + limit).map(cat => product(cat, origin)),
    next_page: start + limit < matches.length ? page + 1 : null, context: storeContext };
}

export function getProducts({ product_ids }, origin) {
  const products = [];
  for (const id of new Set(product_ids)) {
    const cat = catByOffer(id);
    if (!cat) {
      products.push({ product_id: id, available: false, variants: [] });
      continue;
    }
    const card = product(cat, origin);
    products.push({ ...card, color: cat.name, mood: cat.mood || undefined,
      variants: [{ offer_id: id, unit: card.unit, quantity_step: 1, min_quantity: 1,
        max_quantity: Math.floor(ROLLS_MAX_TRANSFER / CAT_STORE_PRICE), price: card.price, currency, available: true }] });
  }
  return { products, context: storeContext };
}

// Alice owns the cart. Every call quotes the complete list against today's store.
export function quoteCart(requested) {
  const items = [];
  const changes = [];
  let total = 0;
  const quantities = new Map();
  for (const { offer_id, quantity } of requested) {
    quantities.set(offer_id, (quantities.get(offer_id) ?? 0) + quantity);
  }
  for (const [offer_id, quantity] of quantities) {
    const cat = catByOffer(offer_id);
    const accepted = cat ? Math.min(quantity, Math.floor((ROLLS_MAX_TRANSFER - total) / CAT_STORE_PRICE)) : 0;
    if (accepted !== quantity) changes.push({ offer_id, requested: quantity, accepted,
      reason: cat ? "Достигнут лимит суммы заказа" : "Товар недоступен. Выберите другой вариант через search_products." });
    if (!accepted) continue;
    items.push({ offer_id, name: catTitle(cat), quantity: accepted, unit_price: CAT_STORE_PRICE });
    total += accepted * CAT_STORE_PRICE;
  }
  return { items, items_total: total, currency, changes, delivery: { method: "ПВЗ CDEK", price: 0 }, context: storeContext };
}
