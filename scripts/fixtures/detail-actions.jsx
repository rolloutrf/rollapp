// The runner rejects API requests. The marketplace scenario emits an in-page stream.
import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { SessionContext } from "@/modules/auth/session.jsx";
import { WishDetailsModal } from "@/modules/card/wish-details.jsx";
import { CatalogWishDetailsContent, CatalogWishDetailsDrawer } from "@/modules/catalog-marketplace/wish-catalog.jsx";
import { ToastContext } from "@/modules/shell/toast.jsx";
import { SharedWishes } from "@/modules/wishlist/public-wishlist.jsx";
import { ContentPage } from "@/components/content-page";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import "../../src/styles.css";
import "../../src/index.css";

const lists = [];
const viewer = { id: "owner", username: "owner", commercePreferences: { marketplace: true } };
const sharedBy = { id: "creator", name: "Автор желания", username: "creator" };
const wishTitle = "Длинное название желания для проверки меню";
const marketplaceTitle = location.search.includes("qwenCase") ? "Case for iPhone 15 Pro Max SKU: 95115014" : "Осветитель Ulanzi L024 40W RGB / Светодиодный осветитель / Видеосвет для съемки контента";

const marketplaceParams = new URLSearchParams(location.search);
if (marketplaceParams.has("marketplaceSearch")) {
  const originalFetch = window.fetch.bind(window);
  const offer = { id: "offer", marketplaceId: "yandex-market", marketplace: "Яндекс Маркет", title: "Осветитель Ulanzi L024 40W RGB", url: "https://market.yandex.ru/card/ulanzi-l024/123", price: null, exact: true };
  window.fetch = (url, options) => {
    if (url === "/api/wishes/fixture/marketplace-offers") {
      if (marketplaceParams.has("marketplaceDirect")) {
        return Promise.resolve(Response.json({ aiConfigured: false, snapshot: { offers: [offer] } }));
      }
      return new Promise(resolve => {
        window.finishMarketplaceRead = () => resolve(Response.json({ aiConfigured: true, snapshot: null }));
      });
    }
    if (url === "/api/wishes/fixture/marketplace-offers/refresh") {
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          const emit = (event, data) => controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          emit("status", { message: "Ищем товар на маркетплейсах…" });
          if (marketplaceParams.has("qwenCase")) {
            const { localQuery } = JSON.parse(options.body);
            if (localQuery) {
              window.catalogRetry = localQuery;
              if (window.emptyRetry) emit("error", { code: "marketplace_offers_not_found", error: "Новых предложений нет" });
              else emit("done", { snapshot: { offers: [{ ...offer, title: "Чехол для iPhone 15 Pro Max", url: "https://market.yandex.ru/card/case/123" }] } });
            } else {
              emit("error", { code: "openrouter_offers_failed", error: "Не удалось связаться с OpenRouter", localFallback: true });
            }
            controller.close();
            return;
          }
          window.previewMarketplaceOffer = () => emit("offers", { offers: [offer] });
          window.finishMarketplaceSearch = (empty = false) => {
            if (options.signal.aborted) return;
            if (empty) emit("error", { error: "Новые карточки товара не найдены", code: "marketplace_offers_not_found" });
            else {
              emit("warning", {
                warning: "Нейропоиск не ответил вовремя; показаны предложения с прямыми ссылками на магазины.",
                code: "marketplace_ai_timeout",
              });
              emit("done", { snapshot: { offers: [offer] } });
            }
            controller.close();
          };
        },
      }), { headers: { "Content-Type": "text/event-stream" } }));
    }
    return originalFetch(url, options);
  };
}

function Board() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const to = `/__detail-actions/item${search}`;
  if (!new URLSearchParams(search).has("board")) return <Link to={to}>Открыть карточку</Link>;
  const wishes = [{ id: "fixture", title: wishTitle, space: "places", status: "active", listIds: [], sharedBy }];
  return <SessionContext.Provider value={{ user: viewer }}><ToastContext.Provider value={() => {}}>
    <div className="app-layout app-layout--dark"><main className="app-main app-main--wishes"><div className="app-page wishes-page">
      <SharedWishes wishes={wishes} profile={viewer} onOpen={() => navigate(to)} />
    </div></main></div>
  </ToastContext.Provider></SessionContext.Provider>;
}

function Detail() {
  useVisualViewport();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const kind = params.get("kind");
  const drawer = params.has("drawer");
  const item = { id: "fixture", title: params.has("marketplaceSearch") ? marketplaceTitle : wishTitle, space: kind === "product" ? "products" : kind === "media" ? "media" : "places", status: params.get("fulfilled") ? "fulfilled" : "active", description: Array(40).fill("Описание карточки с обычной прокруткой документа.").join(" "), listIds: [], owners: [], price: 100, currency: "RUB", reservationCount: params.has("reserved") ? 1 : 0, reservedByMe: params.has("mine"), addedByMe: params.has("added") };
  if (params.has("marketplaceSearch") || params.has("marketplaceOff")) item.url = "https://ozon.ru/product/123/";
  if (params.has("qwenCase") || params.has("marketplaceDirect")) item.url = "https://market.yandex.ru/cc/original?size=8#black";
  if (params.has("buy")) item.url = "https://example.org/golf";
  if (kind === "shared") item.sharedBy = sharedBy;
  const user = params.has("marketplaceOff") ? { ...viewer, commercePreferences: { marketplace: false } } : viewer;
  return <SessionContext.Provider value={{ user }}><ToastContext.Provider value={() => {}}>
    {kind === "catalog" ? drawer
      ? <CatalogWishDetailsDrawer item={item} onClose={() => navigate(-1)} />
      : <ContentPage title="Каталог" onBack={() => navigate(-1)} className="catalog-item-page"><CatalogWishDetailsContent screen item={item} wishlistDisabled={params.has("pending")} wishlistPending={params.has("pending")} onToggleWishlist={() => {}} /></ContentPage>
      : <WishDetailsModal screen={!drawer} wish={item} lists={lists} owner={kind !== "guest" && kind !== "shared"} profile={{ username: "owner" }} onClose={() => navigate(-1)} onEdit={() => {}} />}
  </ToastContext.Provider></SessionContext.Provider>;
}

function Fixture() {
  const navigate = useNavigate();
  React.useEffect(() => {
    window.showBoard = query => navigate(`/__detail-actions?${query}`, { replace: true });
    return () => { delete window.showBoard; };
  }, [navigate]);
  return <MobileFormPages><Routes>
    <Route path="/__detail-actions" element={<Board />} />
    <Route path="/__detail-actions/item" element={<Detail />} />
  </Routes></MobileFormPages>;
}
createRoot(document.getElementById("root")).render(<React.StrictMode><BrowserRouter><Fixture /></BrowserRouter></React.StrictMode>);
