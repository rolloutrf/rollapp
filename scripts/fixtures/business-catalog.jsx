import { createRoot } from "react-dom/client";
import { useRef } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { BusinessCatalogList, BusinessCatalogProvider } from "@/modules/catalog-marketplace/catalog-brands.jsx";
import { PlaceListingDetailsDrawer, PlaceListingsList, usePlaceListings } from "@/modules/catalog-marketplace/place-listings.jsx";
import { api } from "@/modules/runtime/api.js";
import "../../src/styles.css";
import "../../src/index.css";

const query = new URLSearchParams(location.search);
if (query.has("light")) document.documentElement.classList.remove("dark");
const accounts = [
  { username: "example-studio", storefrontTitle: query.has("sphere") ? undefined : "Витрина студии", name: "Студия", avatarUrl: "/favicon.png", offerConsent: false },
  { username: "very-long-business-account-name-for-the-smallest-screen", name: "Независимая студия городских пространств и архитектуры", offerConsent: true },
  { username: "light-workshop", name: "Мастерская света", offerConsent: false },
  { username: "read-only-shop", name: "Магазин без подписки", offerConsent: null },
];
let attempts = 0;
api.get = async (path) => {
  if (path !== (query.has("sphere") ? "/business-catalog/career" : "/wishlist-business/products/accounts")) throw Error(`Unexpected GET ${path}`);
  if (query.has("loading")) return new Promise(() => {});
  if (query.has("error") && attempts++ === 0) throw Error("Сеть недоступна");
  return { accounts: query.has("empty") ? [] : accounts };
};
const calls = [];
window.followCalls = calls;
api.post = async (path, body) => {
  if (path !== "/brand-offer-consents/example-studio") throw Error(`Unexpected POST ${path}`);
  calls.push(body.granted);
  await new Promise(resolve => { window.completeBusinessFollow = resolve; });
  if (calls.length === 1) throw Error("Не удалось изменить подписку. Попробуйте ещё раз.");
  return { granted: body.granted };
};
const places = [
  { slug: "hong", name: "ХОНГ", category: "restaurant", categoryLabel: "Ресторан", subcategory: "лапшичная", description: "Лапшичная в контейнере «Третьего кластера».", addresses: ["8-я Советская ул."], imageUrl: "/art/coffee.svg", links: [{ type: "yandex-maps", url: "https://yandex.ru/maps/org/hong/1/" }], yandex: { url: "https://yandex.ru/maps/org/hong/1/", galleryUrl: "https://yandex.ru/maps/org/hong/1/gallery/", rating: 4.9, reviewCount: 321, workingTimeText: "ежедневно, 12:00–23:00", phones: ["+7 (812) 000-00-00"], photos: ["/art/coffee.svg", "/art/cozy.svg", "/art/pottery.svg"] }, waitCount: 7, isWaiting: false },
  { slug: "af-brew", name: "AF Brew", category: "bar", categoryLabel: "Бар", subcategory: "пивоварня и тапрум", description: "Пивоварня и тапрум в Санкт-Петербурге. Адрес: Курляндская ул., 48.", addresses: ["Курляндская ул., 48"], links: [], waitCount: 0, isWaiting: true },
  { slug: "no-button", name: "Место без кнопки", category: "cinema", categoryLabel: "Кино", subcategory: "", description: "Кино в подборке мест Санкт-Петербурга.", addresses: [], links: [], waitCount: 3, isWaiting: null },
];
api.get = ((originalGet) => async (path) => {
  if (path === "/wishlist-business/products/places") return { places: query.has("empty") ? [] : places };
  return originalGet(path);
})(api.get);
const waitCalls = [];
window.waitCalls = waitCalls;
api.post = ((originalPost) => async (path, body) => {
  const match = /^\/wishlist-business\/products\/places\/([a-z-]+)\/wait$/.exec(path);
  if (!match) return originalPost(path, body);
  waitCalls.push(body.waiting);
  await new Promise(resolve => { window.completePlaceWait = resolve; });
  if (waitCalls.length === 1) throw Error("Не удалось сохранить ожидание. Попробуйте ещё раз.");
  const place = places.find(item => item.slug === match[1]);
  place.waitCount = Math.max(0, place.waitCount + (body.waiting ? 1 : -1));
  place.isWaiting = body.waiting;
  return { waiting: body.waiting, waitCount: place.waitCount };
})(api.post);

function Fixture() {
  const { pathname, search } = useLocation();
  const placeSlug = new URLSearchParams(search).get("place") || "";
  return <div className="app-layout app-layout--dark">
    <main className="app-main">
      <section className="app-page app-page--collection page-stack">
        {query.has("sphere") ? <BusinessCatalogProvider sphere="career"><BusinessCatalogList /></BusinessCatalogProvider> : <PlaceCatalogFixture placeSlug={placeSlug} />}
        <output hidden data-location>{pathname}</output>
        <output hidden data-search>{search}</output>
      </section>
    </main>
  </div>;
}

function PlaceCatalogFixture({ placeSlug }) {
  const location = useLocation();
  const navigate = useNavigate();
  const openerRef = useRef(null);
  const listings = usePlaceListings("products");
  const openPlace = (place, opener) => {
    openerRef.current = opener;
    const search = new URLSearchParams(location.search);
    search.set("place", place.slug);
    navigate({ pathname: location.pathname, search: `?${search}` });
  };
  const closePlace = () => {
    const search = new URLSearchParams(location.search);
    search.delete("place");
    navigate({ pathname: location.pathname, search: search.size ? `?${search}` : "" }, { replace: true });
  };
  return <BusinessCatalogProvider space="products">
    <BusinessCatalogList />
    <PlaceListingsList listings={listings} onOpenPlace={openPlace} />
    {placeSlug && <PlaceListingDetailsDrawer space="products" slug={placeSlug} listings={listings} onClose={closePlace} returnFocusRef={openerRef} />}
  </BusinessCatalogProvider>;
}

createRoot(document.getElementById("root")).render(<MemoryRouter><Fixture /></MemoryRouter>);
