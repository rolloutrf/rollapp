import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Clock3, Globe, MapPin, Phone, Star, X } from "lucide-react";
import { Button as ShadcnButton, buttonVariants } from "@/components/ui/button";
import { ContentPage, ContentPageActions } from "@/components/content-page";
import { ScreenPortal } from "@/components/ui/screen-portal";
import { useIsMobile } from "@/hooks/use-mobile";
import { ControlBar } from "@/components/control-bar";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from "@/components/ui/carousel";
import { Drawer, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { PageActionButton } from "@/components/page-action-button";
import { BusinessCatalogContext } from "@/modules/catalog-marketplace/catalog-brands.jsx";
import { Avatar as ProfileAvatar } from "@/modules/profile/profile-avatar.jsx";
import { LoadingScreen, EmptyState } from "../shell/page-feedback.jsx";
import { api } from "../runtime/api.js";

const PLACE_LINK_LABELS = { telegram: "Telegram", site: "Сайт", instagram: "Instagram", "yandex-maps": "Яндекс Карты", "the-scouts": "The Scouts" };
const PLACE_LINK_ICONS = { site: Globe, "yandex-maps": MapPin };
const placeLinkLabel = (link) => PLACE_LINK_LABELS[link?.type] || "Ссылка";

export function usePlaceListings(space) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!space) return undefined;
    let active = true;
    api.get(`/wishlist-business/${encodeURIComponent(space)}/places`)
      .then(({ places }) => { if (active) setResult({ space, places: Array.isArray(places) ? places : [], error: null }); })
      .catch((error) => { if (active) setResult({ space, places: [], error }); });
    return () => { active = false; };
  }, [space, revision]);
  return { result, retry: () => setRevision(value => value + 1) };
}

function PlaceWaitButton({ place, space, primary = false, onError }) {
  const [waiting, setWaiting] = useState(place.isWaiting);
  const [waitCount, setWaitCount] = useState(place.waitCount || 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const label = waiting ? "Ждёте на Роллапп" : "Жду на Роллапп";
  const change = async () => {
    if (lock.current) return;
    lock.current = true;
    const next = !waiting;
    setWaiting(next);
    setWaitCount(count => Math.max(0, count + (next ? 1 : -1)));
    setBusy(true);
    setError("");
    onError?.("");
    try {
      const result = await api.post(`/wishlist-business/${encodeURIComponent(space)}/places/${encodeURIComponent(place.slug)}/wait`, { waiting: next });
      setWaiting(result.waiting);
      setWaitCount(result.waitCount);
    } catch (failure) {
      setWaiting(!next);
      setWaitCount(count => Math.max(0, count + (next ? -1 : 1)));
      if (onError) onError(failure.message);
      else setError(failure.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return <div className="grid min-w-0 flex-1 gap-2">
    <PageActionButton className="w-full" type="button" variant={waiting ? "secondary" : primary ? "default" : "outline"} aria-pressed={waiting}
      aria-label={`${label} · ${place.name}`} aria-busy={busy || undefined} disabled={busy} onClick={change}>
      <span className="min-w-0 truncate">{label}{waitCount > 0 ? ` (${waitCount})` : ""}</span>
    </PageActionButton>
    {error && <p role="alert" className="w-full text-xs text-destructive wrap-anywhere">{error}</p>}
  </div>;
}

export function usePlaceNavigation(slug) {
  const navigate = useNavigate();
  const location = useLocation();
  const returnFocusRef = useRef(null);
  const sourceScroll = useRef(null);
  useLayoutEffect(() => {
    if (slug || sourceScroll.current === null) return;
    window.scrollTo({ top: sourceScroll.current, behavior: "instant" });
    returnFocusRef.current?.focus({ preventScroll: true });
    sourceScroll.current = null;
  }, [slug]);
  function openPlace(place, opener) {
    returnFocusRef.current = opener;
    sourceScroll.current = window.scrollY;
    const search = new URLSearchParams(location.search);
    search.set("place", place.slug);
    navigate({ pathname: location.pathname, search: `?${search}` }, { state: { fromPlaceList: true } });
  }
  function closePlace() {
    if (location.state?.fromPlaceList) return navigate(-1);
    const search = new URLSearchParams(location.search);
    search.delete("place");
    navigate({ pathname: location.pathname, search: search.size ? `?${search}` : "" }, { replace: true });
  }
  return { openPlace, closePlace, returnFocusRef };
}

function PlaceListingCard({ place, space, onOpenPlace, mobile }) {
  const open = event => onOpenPlace(place, event.currentTarget);
  const name = place.name;
  const addresses = (place.addresses || []).filter(Boolean).join("; ");
  const meta = [place.subcategory || place.categoryLabel, addresses].filter(Boolean).join(" · ");
  const avatar = { name, avatarUrl: place.avatarUrl || place.imageUrl || "" };
  return <li className="business-catalog-card">
    <ShadcnButton type="button" variant="ghost" className="contact-card__open" aria-label={`Открыть карточку места ${name}`} aria-haspopup={mobile ? undefined : "dialog"} onClick={open} />
    <div className="business-catalog-card__profile">
      <span className="contact-card__avatar-wrap">
        <ProfileAvatar user={avatar} size="lg" className="contact-card__avatar" aria-hidden="true" />
      </span>
      <span className="business-catalog-card__identity">
        <strong>{name}</strong>
        {meta && <span className="text-xs text-muted-foreground wrap-anywhere">{meta}</span>}
      </span>
    </div>
    {typeof place.isWaiting === "boolean" && <footer className="business-catalog-card__footer">
      <PlaceWaitButton place={place} space={space} />
    </footer>}
  </li>;
}

export function PlaceListingDetailsDrawer({ space, slug, listings, onClose, returnFocusRef }) {
  const mobile = useIsMobile();
  const own = usePlaceListings(listings ? null : space);
  const { result, retry } = listings || own;
  const loaded = result && result.space === space;
  const place = loaded && !result.error ? result.places.find(candidate => candidate.slug === slug) : null;
  const links = (place?.links || []).filter(link => link?.url)
    .filter((link, index, all) => link.type !== "the-scouts" || index === all.findIndex(candidate => candidate.type === "the-scouts"));
  const yandex = place?.yandex || null;
  if (yandex?.url && !links.some(link => link.type === "yandex-maps")) links.push({ type: "yandex-maps", url: yandex.url });
  const scout = place?.scout || null;
  const yandexPhotos = Array.isArray(yandex?.photos) ? yandex.photos.filter(Boolean) : [];
  const scoutPhotos = Array.isArray(scout?.photos) ? scout.photos.filter(Boolean) : [];
  const photos = yandexPhotos.length ? yandexPhotos : scoutPhotos;
  const photoHref = yandexPhotos.length ? (yandex.galleryUrl || yandex.url) : scout?.url;
  const photoSourceLabel = yandexPhotos.length ? "Яндекс Картах" : "The Scouts";
  const rating = Number.isFinite(Number(yandex?.rating)) ? Number(yandex.rating) : null;
  const reviewCount = Number.isFinite(Number(yandex?.reviewCount)) ? Number(yandex.reviewCount) : null;
  const workingTimeText = yandex?.workingTimeText || scout?.workingTimeText || "";
  const phones = Array.isArray(yandex?.phones) ? yandex.phones : [];
  const title = place?.name || "Место рядом";
  const [waitError, setWaitError] = useState("");
  const body = (
      <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [&>*]:shrink-0">
        {mobile && !place && <h1 className="text-2xl font-semibold">{title}</h1>}
        {!loaded ? <LoadingScreen /> : result.error ? <EmptyState icon={MapPin} title="Не удалось загрузить место" text={result.error.message} /> : !place ? (
          <EmptyState icon={MapPin} title="Место не найдено" text="Возможно, карточку уже убрали из каталога." />
        ) : <>
          {photos.length > 0 && <Carousel className="place-listing-gallery" opts={{ align: "start", containScroll: "trimSnaps" }}
            aria-label={`Галерея ${place.name}`}>
            <CarouselContent className="-ml-2">
              {photos.map((photo, index) => <CarouselItem key={photo} className={mobile ? "basis-full pl-2" : "basis-4/5 pl-2"}>
                <a className="place-listing-gallery__item" href={photoHref} target="_blank" rel="noreferrer"
                  aria-label={`Открыть фото ${index + 1} места ${place.name} в ${photoSourceLabel}`}>
                  <img src={photo} alt={`${place.name}, фото ${index + 1}`} loading={index === 0 ? "eager" : "lazy"}
                    onError={(event) => { event.currentTarget.closest("a").hidden = true; }} />
                </a>
              </CarouselItem>)}
            </CarouselContent>
            {photos.length > 1 && <>
              <CarouselPrevious data-control-icon size="icon-lg" aria-label="Предыдущее фото"
                className="left-2 z-2 size-12 bg-background/90" />
              <CarouselNext data-control-icon size="icon-lg" aria-label="Следующее фото"
                className="right-2 z-2 size-12 bg-background/90" />
            </>}
          </Carousel>}
          {mobile && <h1 className="wrap-anywhere text-2xl font-semibold">{title}</h1>}
          {place.description && <p className="text-pretty">{place.description}</p>}
          {(place.addresses || []).filter(Boolean).length > 0 && <section aria-label="Адреса" className="grid gap-2">
            {(place.addresses || []).filter(Boolean).map(address => <p key={address} className="flex min-w-0 items-start gap-2 wrap-anywhere">
              <MapPin aria-hidden="true" className="mt-1 size-5 shrink-0 text-muted-foreground" />{address}
            </p>)}
          </section>}
          {(rating !== null || workingTimeText || phones.length > 0) && <section
            aria-label={yandex?.workingTimeText || rating !== null || phones.length ? "Информация из Яндекс Карт" : "Информация из The Scouts"}
            className="grid gap-2">
            {rating !== null && <p className="flex min-w-0 items-start gap-2">
              <Star aria-hidden="true" className="mt-1 size-5 shrink-0 text-muted-foreground" />
              <span>Рейтинг {rating.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}{reviewCount !== null ? ` · ${reviewCount.toLocaleString("ru-RU")} отзывов` : ""}</span>
            </p>}
            {workingTimeText && <p className="flex min-w-0 items-start gap-2">
              <Clock3 aria-hidden="true" className="mt-1 size-5 shrink-0 text-muted-foreground" />{workingTimeText}
            </p>}
            {phones.map(phone => <a key={phone} className="flex min-w-0 items-start gap-2 wrap-anywhere" href={`tel:${phone.replace(/[^+\d]/g, "")}`}>
              <Phone aria-hidden="true" className="mt-1 size-5 shrink-0 text-muted-foreground" />{phone}
            </a>)}
          </section>}
          {links.length > 0 && <ControlBar as="section" aria-label="Ссылки" className="flex flex-wrap gap-2">
            {links.map(link => {
              const label = placeLinkLabel(link);
              const Icon = PLACE_LINK_ICONS[link.type];
              return <a key={link.url} href={link.url} target="_blank" rel="noreferrer" data-slot="button"
                data-control-icon={Icon ? "" : undefined} title={Icon ? label : undefined}
                className={buttonVariants({ variant: "outline", size: Icon ? "icon" : "default" })}
                aria-label={`${label}: ${place.name}`}>
                {Icon ? <Icon aria-hidden="true" /> : label}
              </a>;
            })}
          </ControlBar>}
        </>}
        {waitError && <p role="alert" className="text-destructive wrap-anywhere">{waitError}</p>}
      </div>
  );
  const action = result?.error && loaded
    ? <PageActionButton className="w-full" type="button" onClick={retry}>Повторить</PageActionButton>
    : place && typeof place.isWaiting === "boolean" &&
      <PlaceWaitButton key={`${place.slug}:${place.isWaiting}`} place={place} space={space} primary onError={mobile ? setWaitError : undefined} />;

  if (mobile) return <ScreenPortal container={document.body}>
    <ContentPage title="Каталог" onBack={onClose} className="catalog-item-page place-listing-details">
      {body}
      {action && <ContentPageActions aria-label="Действия с местом">{action}</ContentPageActions>}
    </ContentPage>
  </ScreenPortal>;

  return <Drawer open onOpenChange={(open) => { if (!open) onClose?.(); }}>
    <DrawerContent className="place-listing-details app-drawer--compact rollapp-body" finalFocus={returnFocusRef}>
      <DrawerSectionHeader title={<><span className="sr-only">Место: </span>{title}</>}
        description={loaded ? "Карточка места" : "Загружаем карточку места"} descriptionClassName="sr-only"
        endAction={<DrawerClose render={<ShadcnButton type="button" variant="outline" size="icon" />} aria-label="Закрыть">
          <X aria-hidden="true" />
        </DrawerClose>} />
      {body}
      {action && <DrawerFooter>{action}</DrawerFooter>}
    </DrawerContent>
  </Drawer>;
}

export function PlaceListingsList({ listings, onOpenPlace } = {}) {
  const context = useContext(BusinessCatalogContext);
  const space = context?.space || null;
  const mobile = useIsMobile();
  const own = usePlaceListings(listings ? null : space);
  const { result, retry } = listings || own;
  if (!space || !result || result.space !== space) return null;
  if (result.error) return <div className="flex justify-center">
    <PageActionButton type="button" variant="outline" onClick={retry}>Повторить</PageActionButton>
  </div>;
  if (!result.places.length) return null;
  return <ul className="contacts-grid rollapp-body mx-auto w-full max-w-(--layout-collection-width)" role="list" aria-label="Места рядом">
    {result.places.map(place => <PlaceListingCard key={`${space}:${place.slug}`} place={place} space={space} mobile={mobile} onOpenPlace={onOpenPlace} />)}
  </ul>;
}
