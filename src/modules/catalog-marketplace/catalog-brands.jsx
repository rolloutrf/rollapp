import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Building2, Ellipsis } from "lucide-react";
import { api } from "../runtime/api.js";
import { publicProfilePath, publicSpacePath } from "../../../shared/modules/profile/profile-links.js";
import { APP_WISH_CATALOG_PATH } from "../shell/app-routing.js";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ControlBar } from "@/components/control-bar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar as ProfileAvatar } from "../profile/profile-avatar.jsx";
import { Spinner } from "@/components/ui/spinner";
import { PageActionButton } from "@/components/page-action-button";
import { useSphereSharing } from "../access/sphere-sharing.jsx";
import { SPHERE_SECTION_LABELS } from "../../../shared/modules/access/sphere-sharing.js";

export function brandCatalogPath(space) {
  return `${APP_WISH_CATALOG_PATH}?${new URLSearchParams({ source: "brands", tab: space })}`;
}

export const BusinessCatalogContext = createContext(null);
const loadingState = { accounts: [], loading: true, error: null };
const catalogSites = {
  identity: [{
    title: "TalentCoach",
    name: "Алексей Баранов",
    summary: "Разбор профиля CliftonStrengths и коучинг",
    url: "https://talentcoach.ru/uslugi-dlya-chastnyh-lic/",
  }],
  career: [{
    title: "Лаборатория карьеры",
    summary: "Индивидуальная карьерная консультация",
    url: "https://careerlaboratory.ru/consult-by-all?utm_source=fromconsultalenaold",
  }],
  health: [{
    title: "DOC.FOR.DERM",
    summary: "Клиника косметологии",
    url: "https://docforderm.ru/",
  }, {
    title: "ЛЯГ",
    summary: "Мастерские массажа",
    url: "https://lyag.ru/",
  }],
};

export function BusinessCatalogProvider({ space, sphere, children }) {
  const endpoint = sphere ? `/business-catalog/${sphere}` : space ? `/wishlist-business/${space}/accounts` : null;
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!endpoint) return;
    let active = true;
    api.get(endpoint).then(({ accounts, grants }) => {
      if (active) setResult({ endpoint, revision, accounts, grants, loading: false, error: null });
    }).catch((error) => {
      if (active) setResult({ endpoint, revision, accounts: [], loading: false, error });
    });
    return () => { active = false; };
  }, [endpoint, revision]);
  const state = result?.endpoint === endpoint && result.revision === revision ? result : loadingState;
  const updateConsent = (username, granted) => setResult(current => (
    current?.endpoint === endpoint && current.revision === revision
      ? { ...current, accounts: current.accounts.map(account => account.username === username ? { ...account, offerConsent: granted } : account) }
      : current
  ));
  const removeGrant = (id, section) => setResult(current => (
    current?.endpoint === endpoint && current.revision === revision && current.grants
      ? { ...current, grants: current.grants.filter(grant => grant.id !== id || grant.grantSection !== section) }
      : current
  ));
  return <BusinessCatalogContext.Provider value={{ ...state, space, sphere, endpoint, updateConsent, removeGrant, retry: () => setRevision(value => value + 1) }}>{children}</BusinessCatalogContext.Provider>;
}

export function BusinessCatalogList({ hideEmpty = false }) {
  const { accounts, grants, space, sphere, endpoint, loading, error, updateConsent, removeGrant, retry } = useContext(BusinessCatalogContext);
  const access = useSphereSharing();
  const consentHintId = useId();
  if (loading) return <p role="status" className="rollapp-body flex items-center justify-center gap-2"><Spinner />Загружаем бизнес-аккаунты…</p>;
  if (error) return <Alert variant="destructive" className="wish-catalog-page__error">
    <AlertTitle>Не удалось загрузить бизнес-аккаунты</AlertTitle>
    <AlertDescription>{error.message}</AlertDescription>
    <PageActionButton type="button" variant="outline" onClick={retry}>Повторить</PageActionButton>
  </Alert>;
  const people = grants ?? (access.active && access.isOwner && !access.error ? access.people : []);
  const legacyAccounts = people.filter((person, index) => people.findIndex(entry => entry.username === person.username) === index &&
    !accounts.some(account => account.username === person.username));
  const sites = catalogSites[sphere] ?? [];
  const revokeGrant = async (grant) => {
    await api.post("/sphere-shares", { viewerId: grant.id, sphere: grants ? sphere : access.sphere, section: grant.grantSection, granted: false });
    if (grants) removeGrant(grant.id, grant.grantSection);
    if (access.active) await access.reload({ background: true });
  };
  if (!accounts.length && !legacyAccounts.length && !sites.length) return hideEmpty ? null : <EmptyState icon={Building2} title="В этом разделе пока нет бизнес-аккаунтов"
    text={sphere ? "Здесь появятся бизнес-аккаунты этой сферы." : "Здесь появятся аккаунты продавцов этого раздела."} />;
  return <>
    {accounts.some(account => typeof account.offerConsent === "boolean") && <p id={consentHintId} className="rollapp-body text-pretty">
      {space
        ? "Выберите, кому открыть доступ к вашим желаниям. Продавец сможет присылать предложения. Скрытые желания и списки останутся закрытыми."
        : "Выберите, кому открыть доступ к запросам из плана покупок и разрешить присылать предложения."}
    </p>}
    <ul className="contacts-grid rollapp-body mx-auto w-full max-w-(--layout-collection-width)" role="list" aria-label={sites.length ? "Каталог брендов" : "Бизнес-аккаунты"}>
      {[...accounts, ...legacyAccounts].map(account => <BusinessCatalogAccount key={`${endpoint}:${account.username}`} account={account}
        path={space ? publicSpacePath(account, space) : publicProfilePath(account)} onChange={updateConsent}
        grants={people.filter(person => person.username === account.username)} onRevokeGrant={revokeGrant} consentHintId={consentHintId} />)}
      {sites.map(site => <li key={site.url} className="business-catalog-card">
        <a className="business-catalog-card__profile" href={site.url} aria-label={`Открыть сайт ${site.title}`}>
          <BusinessCatalogIdentity profile={{ name: site.name ?? site.title }} title={site.title}
            subtitle={[site.name, site.summary].filter(Boolean).join(" · ")} />
        </a>
      </li>)}
    </ul>
  </>;
}

function BusinessCatalogIdentity({ profile, title, subtitle }) {
  return <>
    <span className="contact-card__avatar-wrap">
      <ProfileAvatar user={profile} size="lg" className="contact-card__avatar" aria-hidden="true" />
    </span>
    <span className="business-catalog-card__identity">
      <strong>{title}</strong>
      <span className="text-xs text-muted-foreground wrap-anywhere">{subtitle}</span>
    </span>
  </>;
}

function BusinessCatalogAccount({ account, path, onChange, grants, onRevokeGrant, consentHintId }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const consentButton = useRef(null);
  const name = account.storefrontTitle || account.name;
  const canChangeConsent = typeof account.offerConsent === "boolean";
  const action = account.offerConsent ? "Закрыть доступ" : "Открыть доступ";

  async function save(operation) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (failure) {
      setError(failure.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const changeConsent = () => save(async () => {
    const { granted } = await api.post(`/brand-offer-consents/${encodeURIComponent(account.username)}`, { granted: !account.offerConsent });
    onChange(account.username, granted);
  });
  const focusConsent = (event) => {
    if (!event.ctrlKey || !consentButton.current) return;
    event.preventDefault();
    consentButton.current.focus();
  };
  return <li className="business-catalog-card">
    <Link to={path} className="business-catalog-card__profile" aria-label={`Открыть профиль ${name} (@${account.username})`}
      onClick={focusConsent} onContextMenu={focusConsent}>
      <BusinessCatalogIdentity profile={account} title={name} subtitle={`@${account.username}`} />
    </Link>
    {canChangeConsent && <footer className="business-catalog-card__footer">
      <Button ref={consentButton} type="button" variant={account.offerConsent ? "secondary" : "outline"}
        className="h-auto rounded-full py-2 whitespace-normal" aria-label={`${action} · ${name}`} aria-describedby={consentHintId}
        aria-busy={busy || undefined} disabled={busy} onClick={changeConsent}><span>{action}</span></Button>
    </footer>}
    {grants.length > 0 && <ControlBar className="absolute top-3 right-3 z-10">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon" data-control-icon
          aria-label={`Ранее выданные права бренда «${name}»`} />}><Ellipsis aria-hidden="true" /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className="w-max max-w-(--available-width)">
          {grants.map(grant => <DropdownMenuItem key={grant.grantSection} variant="destructive" className="whitespace-normal" disabled={busy}
            onClick={() => save(() => onRevokeGrant(grant))}>Закрыть доступ к «{SPHERE_SECTION_LABELS[grant.grantSection]}»</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </ControlBar>}
    {error && <p role="alert" className="px-2 text-xs text-destructive wrap-anywhere">{error}</p>}
  </li>;
}
