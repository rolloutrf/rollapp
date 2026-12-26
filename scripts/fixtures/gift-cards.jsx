import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ControlBar } from "@/components/control-bar";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { BusinessGiftAction, ProfileGiftCards } from "@/modules/loyalty/gift-cards.jsx";
import App from "@/App";
import { BusinessMarketplacePage } from "@/modules/catalog-marketplace/business-marketplace-page.jsx";
import { api } from "@/modules/runtime/api.js";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import "../../src/styles.css";
import "../../src/index.css";

const commercePreferences = { finance: true, transfers: true, fundraisers: true, certificates: true, marketplace: true };
const business = { id: "business", name: "Мастерская подарков и хорошего настроения", username: "studio", bio: "Делаем подарки для особых случаев.", commercePreferences };
const user = { id: "owner", name: "Владелец", commercePreferences };
const friend = { id: "friend", name: "Получатель подарочной карты", username: "friend" };
const params = new URLSearchParams(location.search);
const state = { balance: 100, cards: params.has("offers") ? [{id:"card-111111", balance:25, business}, {id:"card-222222", balance:25, business}, {id:"other-card", balance:100, business:{id:"other",name:"Другой бизнес",username:"other"}}] : params.has("cards") ? [{id:"first-card",balance:25,business},{id:"second-card",balance:50,business}] : [], calls: [], checkoutChecks: [], giftChecks: [], requests: new Map(), lost: false };
const reloadGiftState = sessionStorage.getItem("gift-fixture-reload");
if (reloadGiftState) {
  const previous = JSON.parse(reloadGiftState);
  sessionStorage.removeItem("gift-fixture-reload");
  Object.assign(state, previous, { requests: new Map(previous.requests) });
}
state.reads = [];
if (params.has("wallet-error")) {
  state.cards[1].balance = 0;
  state.walletUnavailable = true;
}
state.sellerItems = (params.has("empty") || params.has("owner-empty")) ? [] : [{ id: "seller-item", space: "products", title: "Товар мастерской", description: "Описание товара", brand: "Мастерская", active: true, price: "1 000 ₽", business }];
const personal = { ...user, username: "owner", accountType: "personal" };
const wishes = [
  { id: "fulfilled", title: "Кофемолка", description: "Ручная кофемолка", status: "fulfilled", space: "products", listIds: [], userId: user.id },
  { id: "active", title: "Кофеварка", price: 3500, currency: "RUB", status: "active", space: "products", listIds: [], userId: user.id },
];
state.sales = params.has("sale-buyer")
  ? [{ id: "wish-sale:peer", space: "products", title: "Товар участника", active: true, personalSale: true,
    business: params.get("sale-buyer") === "owner" ? personal : friend }]
  : [];
window.giftHarness = state;
const sellerPage = { title: "Старое название витрины", description: "Старое описание витрины.", published: params.has("owner") || !params.has("dashboard") };
function publishSellerItem(item) {
  if (!item.active || sellerPage.published || !state.sellerItems.includes(item)) return;
  for (const previous of state.sellerItems) if (previous !== item) previous.active = false;
  sellerPage.published = true;
}
const clone = (value) => JSON.parse(JSON.stringify(value));
// Explicit UI transport. Real API and production writes are forbidden here.
api.get = async (path) => {
  state.reads.push(path);
  if (params.has("error")) throw new Error("Не удалось загрузить карты");
  const businessCategory = params.get("business-category") || (params.has("seller") ? "seller" : null);
  const seller = businessCategory === "seller";
  const sellerSpace = seller ? params.get("seller-space") || "products" : null;
  const owner = params.has("owner") || params.has("dashboard");
  if (path === "/me") {
    if (params.has("hold-profile-session") && !state.sessionReleased) await new Promise(resolve => {
      state.releaseSession = () => { state.sessionReleased = true; resolve(); };
    });
    const enabledPlanningSections = params.has("profile-sections") ? ["calendar"] : [];
    return { user: params.has("guest") ? null : owner ? { ...business, accountType: "business", businessCategory, sellerSpace, enabledPlanningSections } : { ...user, username: "owner", accountType: "personal" } };
  }
  if (path === "/sphere-shares/incoming") {
    if (params.has("profile-sections") && !state.accessReleased) await new Promise(resolve => {
      state.releaseAccess = () => { state.accessReleased = true; resolve(); };
    });
    return { shares: [] };
  }
  if (params.has("profile-sections") && path === "/planning/spaces?kind=calendar") return { spaces: [] };
  if (params.has("profile-sections") && ["/profile/studio/calendar", "/profile/studio/calendar?summary=1"].includes(path)) return { profile: business, isOwner: true, slots: [] };
  if (params.has("brand-certificates") && path === "/catalog/brands?space=products") {
    return { brands: [{ id: "brand", label: "BORK", slug: "bork.ru" }] };
  }
  if (params.has("brand-certificates") && path.startsWith("/catalog?")) {
    const query = new URL(path, location.origin).searchParams;
    if (query.get("sections") !== "certificates" || query.get("brand") !== "bork.ru") throw new Error("Expected certificate section request");
    const brand = { id: "brand", label: "BORK", slug: "bork.ru" };
    return { brand, items: [{ id: "product", title: "Товар бренда", space: "products", brand }], total: 1,
      certificates: [{ id: "certificate", title: "Подарочный сертификат", price: 2700, currency: "RUB", space: "products", brand }] };
  }
  if (path === "/dashboard" && params.has("sales")) return { profile: personal, lists: [], wishes, groups: [] };
  if (path === "/dashboard" && params.has("classifieds")) return { profile: personal, lists: [], wishes: [], groups: [] };
  if (path === "/gift-suggestions" && params.has("classifieds")) return { items: [] };
  if ((params.has("classifieds") || params.has("profile-sections")) && (path === "/profile/owner/announcements" || path === "/profile/studio/announcements")) {
    return { profile: owner ? business : personal, isOwner: true, announcements: [
      { id: "profile-announcement", createdAt: "2026-11-14T10:00:00Z", title: "Объявление профиля", body: "Текст объявления" },
    ] };
  }
  if (path === "/profile/owner" && params.has("sales")) return { profile: personal, lists: [], wishes, groups: [], isOwner: true };
  if (path.startsWith("/wishlist-business/products/sales")) {
    const wishId = new URL(path, location.origin).searchParams.get("wish");
    const editor = wishId ? state.sales.find(item => item.id === `wish-sale:${wishId}`) || { ...wishes[0], id: undefined, active: false } : null;
    return clone({ items: state.sales, editor });
  }
  if (/^\/wishlist-business\/[^/]+\/store(?:\?|$)/.test(path) && params.has("store-only")) {
    return { items: [...state.sellerItems, { id: "wish-sale:peer", title: "Товар участника", active: true, personalSale: true, business: friend }], pages: [{ title: "Витрина продавца", username: "studio" }] };
  }
  if (path === "/wishlist-business/products/store" && (params.has("sales") || params.has("sale-buyer"))) {
    return clone({ items: state.sales.filter(item => item.active), pages: [] });
  }
  if (path === "/profile/studio") return {
    profile: { ...business, accountType: params.has("personal") ? "personal" : "business", businessCategory, sellerSpace },
    lists: [], wishes: [], groups: [], isOwner: owner, isFollowing: params.has("following"), followersCount: 0, followingCount: 0,
  };
  if (path === "/business-profiles/studio/offers" && params.has("empty")) return { items: [] };
  if (path === "/business-profiles/studio/offers") return { items: [{ id:"offer", sphere:"career", kind:"store", itemType:"service", title:"Консультация", description:"Описание услуги", priceRolls:20, business }] };
  if (path === "/wishlist-business/products/profiles/studio") {
    if (params.has("listing-error")) throw new Error("Товары временно недоступны");
    return { items: sellerPage.published ? state.sellerItems.filter(item => item.active) : [], pages: sellerPage.published ? [{ ...sellerPage, username: "studio" }] : [] };
  }
  if (path === "/wishlist-business/products/page") {
    if (!owner || !seller) throw new Error("Запрос владельца недоступен");
    return clone({ items: state.sellerItems.map(item => ({ ...item, active: item.active && sellerPage.published })), page: sellerPage });
  }
  if (path === "/wishlist-business/places/profiles/studio") return { items: [], pages: [] };
  if (path === "/wishlist-business/products/buyers") return { buyers: [] };
  if (params.has("sale-buyer") && path === "/messenger/conversations") return { conversations: [{ id: "sale-chat", peer: friend, unread: 0 }] };
  if (params.has("sale-buyer") && path.startsWith("/messenger/conversations/sale-chat/messages")) return { peer: friend, messages: [], hasMore: false };
  if (params.has("sale-buyer") && path === "/messenger/subscriptions") return { users: [] };
  if (path === "/rolls/gift-cards") {
    if (state.holdCardDetails) {
      state.holdCardDetails = false;
      await new Promise((resolve) => { state.finishCardDetails = resolve; });
    }
    const cards = clone(state.cards);
    if (params.has("missing-card")) state.cards = state.cards.filter((card) => card.id !== "second-card");
    return { cards };
  }
  if (path === "/rolls") {
    if (state.walletUnavailable) throw new Error("Кошелёк временно недоступен");
    return { balance: state.balance };
  }
  if (params.has("store-only") && path === "/rolls/orders") return { orders: [] };
  if (params.has("store-only") && path === "/delivery/cdek/cities") return { cities: [] };
  if (path.startsWith("/rolls/gift-cards/operations/")) {
    const [, kind, key] = path.match(/\/operations\/(issue|topup|send)\/([^/]+)$/);
    state.giftChecks.push({ kind, key });
    const card = state.requests.get(key)?.card;
    return { card: clone(card?.kind === kind ? card : null) };
  }
  if (path.startsWith("/business-marketplace/career/purchases/") && params.has("offers")) {
    const key = path.split("/").at(-1);
    state.checkoutChecks.push(key);
    return { purchase: clone(state.requests.get(key)?.purchase ?? null) };
  }
  if (path.startsWith("/rolls/recipients?q=")) return { people: [friend] };
  throw new Error(`Unexpected fixture read: ${path}`);
};
api.uploadImage = async (file) => {
  state.calls.push({ path: "/uploads/images", name: file.name, size: file.size });
  if (!state.photoFailed) {
    state.photoFailed = true;
    throw new Error("Фото временно недоступно");
  }
  return { imageUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOo6D6IFTEMpAQAyI5UwfdZU4cAAAAASUVORK5CYII=" };
};
api.patch = async (path, payload) => {
  state.calls.push({ path, payload: clone(payload) });
  if (path === "/me") {
    Object.assign(business, payload);
    return { user: { ...business, accountType: "business", businessCategory: "seller", sellerSpace: "products" } };
  }
  const item = state.sellerItems.find((item) => path === `/wishlist-business/products/items/${item.id}`)
    || state.sales.find((item) => path === `/wishlist-business/products/sales/${encodeURIComponent(item.id)}`);
  if (!item) throw new Error(`Unexpected fixture mutation: ${path}`);
  Object.assign(item, payload);
  const sourceWish = wishes.find((wish) => item.id === `wish-sale:${wish.id}`);
  if (sourceWish) sourceWish.sale = { id: item.id, space: item.space, active: Boolean(item.active) };
  publishSellerItem(item);
  return { id: item.id, item: clone(item) };
};
api.post = async (path, payload) => {
  // Read-only suggestions do not belong to the authored mutation history.
  if (path === "/catalog/product-suggestions") return { items: [], source: "rollout_catalog" };
  if (path === "/wishes/backfill-previews" && (params.has("sales") || params.has("classifieds"))) return { updated: 0 };
  state.calls.push({ path, payload: clone(payload) });
  if (path === "/messenger/conversations" && params.has("sale-buyer")) return { conversation: { id: "sale-chat", peer: friend } };
  const soldItem = state.sales.find((item) => path === `/wishlist-business/products/sales/${encodeURIComponent(item.id)}/sold`);
  if (soldItem) {
    soldItem.active = false;
    soldItem.sold = true;
    const sourceWish = wishes.find((wish) => wish.id === soldItem.sourceWishId);
    if (sourceWish) {
      sourceWish.status = "sold";
      sourceWish.sale = { id: soldItem.id, space: soldItem.space, active: false };
    }
    return { item: clone(soldItem), replayed: false };
  }
  if (path === "/wishlist-business/products/sales") {
    const { wishId, requestId, ...fields } = payload;
    const id = wishId ? `wish-sale:${wishId}` : `wish-sale:manual:${requestId}`;
    const existing = state.sales.find((item) => item.id === id);
    if (existing) return { id, item: clone(existing), replayed: true };
    state.sales.push({ ...fields, id, space: "products", personalSale: true, business: personal, ...(wishId ? { sourceWishId: wishId, sold: false } : {}) });
    const sourceWish = wishes.find((wish) => wish.id === wishId);
    if (sourceWish) sourceWish.sale = { id, space: "products", active: Boolean(fields.active) };
    throw new Error("Ответ сервера потерян");
  }
  if (path === "/wishlist-business/products/items") {
    const { requestId, ...fields } = payload;
    const existing = state.sellerItems.find((item) => item.id === requestId);
    if (existing) return { id: requestId, item: clone(existing), replayed: true };
    const item = { ...fields, id: requestId, space: "products", business };
    state.sellerItems.unshift(item);
    publishSellerItem(item);
    await new Promise((resolve) => { state.completeItemSave = resolve; });
    throw new Error("Ответ сервера потерян");
  }
  if (state.requests.has(payload.idempotencyKey)) return clone(state.requests.get(payload.idempotencyKey));
  const loss = state.nextGiftLoss;
  state.nextGiftLoss = undefined;
  if (loss) state.lost = true;
  if (loss === "missing") throw new Error("Запрос не дошёл");

  let card = state.cards[0];
  let kind;
  if (path.includes("/purchases")) { state.cards.find((entry) => entry.id === payload.giftCardId).balance -= 20; }
  else if (path === "/rolls/gift-cards") {
    kind = "issue";
    card = { id: crypto.randomUUID(), balance: 0, business };
    state.cards.unshift(card);
  } else if (path.endsWith("/topup")) {
    kind = "topup";
    card = state.cards.find((entry) => path === `/rolls/gift-cards/${entry.id}/topup`);
    card.balance += payload.amount; state.balance -= payload.amount;
  } else if (path.endsWith("/send")) {
    kind = "send";
    card = state.cards.find((entry) => path === `/rolls/gift-cards/${entry.id}/send`);
    if (payload.expectedBalance === undefined) {
      throw Object.assign(new Error("Обновите карту и подтвердите сумму подарка снова"),
        { status: 409, code: "GIFT_BALANCE_CONFIRMATION_REQUIRED" });
    }
    if (payload.expectedBalance !== card.balance) {
      throw Object.assign(new Error("Остаток карты изменился. Проверьте сумму подарка и подтвердите отправку снова."),
        { status: 409, code: "GIFT_BALANCE_CHANGED" });
    }
    state.cards = state.cards.filter((entry) => entry.id !== card.id);
  } else throw new Error(`Unexpected fixture mutation: ${path}`);
  const result = !kind
    ? { purchase: { id: crypto.randomUUID(), balance: state.balance, itemId: payload.itemId,
        sphere: "career", amount: 20, giftCardId: payload.giftCardId ?? null, status: "placed", protected: false } }
    : { card: { id: card.id, kind, businessId: card.business.id,
        ...(kind === "topup" && { amount: payload.amount }),
        ...(kind === "send" && { recipientId: payload.recipientId }) } };
  state.requests.set(payload.idempotencyKey, result);
  if (loss === "posted" || ((path.endsWith("/topup") || path.includes("/purchases")) && !state.lost)) {
    state.lost = true;
    throw new Error("Simulated lost response");
  }
  return clone(result);
};
function Fixture() {
  useVisualViewport();
  return <div className="app-layout app-layout--dark"><main className="app-main app-main--wishes"><div className="app-page page-stack rollapp-body">
    {params.has("offers") ? <BusinessMarketplacePage businessUsername="studio" kind="store" user={user} /> : (
      <section className="flex flex-col items-center gap-4">
        <div className="size-24 rounded-full bg-muted" aria-label="Аватар бизнеса" />
        <h1>{business.name}</h1>
        <ControlBar>
          <BusinessGiftAction business={business} user={params.has("guest") ? null : user} />
        </ControlBar>
      </section>
    )}
    {!params.has("guest") && <ProfileGiftCards user={user} />}
  </div></main></div>;
}
if (params.has("public")) history.replaceState({}, "", params.has("legacy-storefront") ? "/app/wishes/business?tab=products" : params.has("other-space") ? "/studio/places" : params.has("dashboard") ? "/app/wishes?tab=products" : "/studio/products");
if (params.has("profile-sections") && params.has("direct")) history.replaceState({}, "", "/app/business/access?tab=places");
if (params.has("profile-sections") && params.has("member-number")) history.replaceState({}, "", "/app/member-number");
if (params.has("sales")) history.replaceState({}, "", params.get("sales") === "direct" ? "/app/wishes/sales?tab=products" : "/app/wishes?tab=products");
if (params.has("sale-buyer")) history.replaceState({}, "", "/app/wishes/listings?tab=products");
if (params.has("store-only")) {
  const search = new URLSearchParams({ tab: params.get("store-only") || "products" });
  if (params.has("business")) search.set("business", params.get("business"));
  history.replaceState({}, "", `/app/store?${search}`);
}
if (params.has("classifieds")) {
  const start = params.get("classifieds") === "home" ? "/app/wishes" : "/app/classifieds";
  const space = params.get("space");
  history.replaceState({}, "", space ? `${start}?${new URLSearchParams({ tab: space })}` : start);
}
if (params.has("brand-certificates")) history.replaceState({}, "", "/app/wishes/catalog?source=brands&brand=bork.ru");
const fullApp = ["public", "sales", "sale-buyer", "store-only", "classifieds", "brand-certificates"].some((mode) => params.has(mode));
createRoot(document.getElementById("root")).render(<BrowserRouter>{fullApp ? <App /> : <MobileFormPages><Fixture /></MobileFormPages>}</BrowserRouter>);
