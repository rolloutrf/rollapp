import { IDENTITY_MENU_TABS, identityListGroup } from "../../../shared/modules/shell/sphere-tabs.js";
import { businessCategoryFor } from "../../../shared/modules/catalog-marketplace/business-accounts.js";
import { isBrandCatalogSearch } from "../../../shared/modules/catalog-marketplace/catalog-links.js";
import { useContext } from "react";
import { useLocation, useMatch, useNavigate } from "react-router-dom";
import { Share2 } from "lucide-react";
import { TELEGRAM_WAITLIST_ENABLED } from "../../../shared/modules/identification/telegram-waitlist.js";
import { ControlBar } from "@/components/control-bar";
import { PlanningCanvasChromeContext, PlanningSpaceSwitcher } from "@/modules/planning/planning-space-switcher.jsx";
import { Button as ShadcnButton } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { canAccessSphere } from "./service-navigation.js";
import { isPublicWishDetailPath, APP_BUSINESS_ACCESS_PATH, APP_WISH_CATALOG_PATH } from "./app-routing.js";
import { matchesProfileAddress, publicSpacePath, publicProfileRoute } from "../../../shared/modules/profile/profile-links.js";
import { SPACES } from "../categories/wish-spaces.jsx";
import { CollectionNavigationContext } from "../categories/collection-navigation.jsx";
import { APP_HOME } from "./home-path.jsx";
import { useSession } from "../auth/session.jsx";
import { useToast } from "./toast.jsx";
import { PLANNING_SERVICE, SERVICE_SWITCHER_ITEMS, isFriendsDirectoryPath, serviceChromeFromPath, isAssistantPath } from "./service-menu.jsx";
import { SphereSwitcher, AppBrand } from "./brand.jsx";
import { hasEnabledPlanningSections, resolvePlanningSectionId } from "../../../shared/modules/profile/profile-planning.js";

export function GlobalAppChrome() {
  const location = useLocation();
  const clients = useMatch(APP_BUSINESS_ACCESS_PATH);
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const toast = useToast();
  const { user, loading: sessionLoading } = useSession();
  const canvasChrome = useContext(PlanningCanvasChromeContext);
  const search = new URLSearchParams(location.search);
  const planningPage = location.pathname === PLANNING_SERVICE.path;
  const planningTab = search.get("tab");
  const openCanvas = planningPage && !sessionLoading && Boolean(user) && Boolean(search.get("canvas"))
    && (!planningTab || planningTab === "canvas") && resolvePlanningSectionId(user, planningTab) === "canvas";
  const hasPlanning = Boolean(user) && hasEnabledPlanningSections(user);
  const waitlistLanding = TELEGRAM_WAITLIST_ENABLED && location.pathname === "/" && !user;
  const { collection } = useContext(CollectionNavigationContext);
  const collectionSpace = collection?.pathname === location.pathname ? collection.space : null;
  const brandCatalog = location.pathname === APP_WISH_CATALOG_PATH && isBrandCatalogSearch(location.search);
  const requestedService = serviceChromeFromPath(location.pathname);
  const sharedOwner = search.get("owner");
  const service = ["wishlist", "planning"].includes(requestedService?.id) || canAccessSphere(user, requestedService?.id) || sharedOwner
    ? requestedService
    : null;
  const publicRoute = publicProfileRoute(location.pathname);
  const businessProfile = user?.accountType === "business" && (
    clients || matchesProfileAddress(user, publicRoute?.username) || (location.pathname === APP_HOME && !sharedOwner)
  );
  const businessCategory = businessProfile ? businessCategoryFor(user) : null;
  const sellerSpace = businessCategory?.id === "seller" ? SPACES.find(({ id }) => id === user.sellerSpace) : null;
  const categoryLabel = sellerSpace?.label || businessCategory?.label;
  const CategoryIcon = sellerSpace?.icon || SERVICE_SWITCHER_ITEMS.find(({ id }) => id === businessCategory?.sphere)?.icon;
  const requestedTab = publicRoute?.space || collectionSpace || planningTab;
  const identityMenu = service?.id === "identity" && !sharedOwner;
  const serviceOptions = identityMenu ? IDENTITY_MENU_TABS : service?.id === "planning" ? [] : service?.tabs || [];
  const options = location.pathname.startsWith("/s/") || isFriendsDirectoryPath(location.pathname) ? [] : sharedOwner
    ? serviceOptions.filter((option) => option.id === requestedTab || (!requestedTab && option === serviceOptions[0]))
    : serviceOptions;
  const group = identityMenu ? identityListGroup(requestedTab) : null;
  const normalizedTab = service?.id === "identity" && ["gallup", "hogan"].includes(requestedTab)
    ? "identity-reports" : group?.items[0].id ?? requestedTab;
  const current = options.find((option) => option.id === normalizedTab) || options[0] || null;
  const selectTab = (tabId) => {
    if (!tabId || tabId === current?.id) return;
    if (publicRoute) {
      navigate(publicSpacePath(publicRoute, tabId));
      return;
    }
    const search = new URLSearchParams(location.search);
    search.set("tab", tabId);
    if (brandCatalog) search.delete("brand");
    if (location.pathname === APP_HOME) search.delete("publication");
    navigate({ pathname: location.pathname, search: `?${search.toString()}`, hash: location.hash }, { replace: true });
  };
  const share = async () => {
    const detail = { handled: false };
    window.dispatchEvent(new CustomEvent("rollapp:share-request", { detail }));
    if (detail.handled) return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast("Ссылка скопирована");
    } catch {
      toast("Не удалось скопировать ссылку", "error");
    }
  };
  if (waitlistLanding || isAssistantPath(location.pathname)) return null;
  if ((isMobile && location.pathname.startsWith("/app/messenger")) || (isMobile && planningPage && !openCanvas) || location.pathname.startsWith(`${APP_WISH_CATALOG_PATH}/item/`) || (isMobile && isPublicWishDetailPath(location.pathname))) return null;
  const sectionSelector = sessionLoading || businessProfile ? null : planningPage && user
    ? <div className="planning-fab-space global-service-select"><PlanningSpaceSwitcher /></div>
    : current && (
        <Select value={current.id} onValueChange={selectTab}>
          <SelectTrigger className="space-select global-service-select"
            aria-label={brandCatalog ? "Разделы каталога бизнес-аккаунтов" : `Раздел сервиса ${service.label}`} title={`Разделы: ${service.label}`}>
            <SelectValue>{(selected) => {
              const option = options.find((item) => item.id === selected) || current;
              const Icon = option.icon;
              return <>{Icon && <Icon aria-hidden="true" />}<span className="space-select__label">{option.label}</span></>;
            }}</SelectValue>
          </SelectTrigger>
          <SelectContent className="space-select__content global-service-select__content app-navigation-popup" side={isMobile ? "top" : "bottom"} align={isMobile && !user ? "end" : "center"} alignItemWithTrigger={false}>
            {options.map((option) => (
              <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
  return <>
    <ControlBar as="header" className="global-app-chrome" data-mobile-navigation={isMobile || undefined}
      data-planning-canvas={openCanvas || undefined}
      data-business-category={categoryLabel ? "" : undefined} aria-label="Панель приложения">
      {(!openCanvas || !isMobile) && <AppBrand showSwitcher={!isMobile} />}
      {categoryLabel && (
        <div className="global-business-category col-start-2 flex h-(--layout-control-size) min-w-0 max-w-full items-center justify-self-center gap-2 rounded-full bg-primary px-3 text-center text-xs font-medium text-primary-foreground md:text-rollapp-body">
          {CategoryIcon && <CategoryIcon className="size-(--layout-control-icon-size) shrink-0" aria-hidden="true" />}
          <span className="sr-only">Категория бизнеса</span>
          <span className="min-w-0 wrap-anywhere">{categoryLabel}</span>
        </div>
      )}
      {!isMobile && sectionSelector}
      {service && <div className="global-app-chrome__actions">
        <ShadcnButton data-control-icon className="global-app-chrome__share rounded-full" variant="outline" size="icon" type="button" aria-label="Поделиться" title="Поделиться" onClick={share}><Share2 aria-hidden="true" /></ShadcnButton>
        {openCanvas && <div className="contents" ref={canvasChrome?.setActionsHost} />}
      </div>}
    </ControlBar>
    {isMobile && !planningPage && location.pathname !== "/register" && <ControlBar as="nav" className="mobile-app-navigation" data-has-planning={hasPlanning || undefined} aria-label="Навигация приложения">
      <SphereSwitcher docked />
      {sectionSelector && <div className="mobile-app-navigation__section">{sectionSelector}</div>}
    </ControlBar>}
  </>;
}

export function AppBrandSpacer() {
  return <span className="app-brand-spacer" aria-hidden="true" />;
}
