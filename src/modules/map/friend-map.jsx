import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MapPin, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ControlBar } from "@/components/control-bar";
import { PageActionButton } from "@/components/page-action-button";
import { Switch } from "@/components/ui/switch";
import { Avatar } from "@/modules/profile/profile-avatar.jsx";
import { api } from "@/modules/runtime/api.js";
import { EmptyState, LoadingScreen } from "@/modules/shell/page-feedback.jsx";
import { useToast } from "@/modules/shell/toast.jsx";
import { FRIEND_LOCATION_PRECISE_METERS, MAX_FRIEND_LOCATION_ACCURACY_METERS } from "../../../shared/modules/map/friend-location.js";
import "./friend-map.css";

const REFRESH_INTERVAL_MS = 30_000;

function FriendMapCanvas({ apiKey, markers, onSelect, offerManual, onPick, locationAction, locationFeedback, locationTtlMinutes }) {
  const frame = useRef(null);
  const ready = useRef(false);
  const firstRender = useRef(true);
  const centerRequest = useRef(null);
  const picker = useRef(null);
  const instructions = useRef(null);
  const manualTrigger = useRef(null);
  const restoreFocus = useRef(false);
  const [error, setError] = useState("");
  const [mapLoaded, setMapLoaded] = useState(false);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickError, setPickError] = useState("");
  const canPick = Boolean(onPick);
  const selecting = picking && canPick;
  const send = useCallback(() => {
    if (!ready.current || !frame.current?.contentWindow) return;
    frame.current.contentWindow.postMessage({
      source: "rollapp",
      type: "friend-map",
      apiKey,
      markers: selecting ? [] : markers,
      fit: firstRender.current,
    }, window.location.origin);
    firstRender.current = false;
  }, [apiKey, markers, selecting]);

  useEffect(() => {
    const receive = event => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.source !== "rollapp-friend-map") return;
      if (event.data.type === "ready") { ready.current = true; send(); }
      if (event.data.type === "select" && !selecting) onSelect(event.data.markerId);
      if (event.data.type === "error") { setMapLoaded(false); setError(event.data.message || "Не удалось открыть карту"); }
      if (event.data.type === "rendered") { setMapLoaded(true); setError(""); }
      if (event.data.type === "picked-center" && selecting && centerRequest.current && event.data.requestId === centerRequest.current.id) {
        window.clearTimeout(centerRequest.current.timer);
        centerRequest.current = null;
        const { coordinates, zoom } = event.data;
        if (!Array.isArray(coordinates) || coordinates.length !== 2 || !coordinates.every(Number.isFinite) || !(zoom >= 13)) {
          setSaving(false);
          setPickError("Приблизьте карту и попробуйте снова.");
          return;
        }
        void onPick(coordinates).then(() => setPicking(false))
          .catch(failure => setPickError(failure.message))
          .finally(() => setSaving(false));
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [onSelect, onPick, selecting, send]);

  useEffect(() => { send(); }, [send]);
  useLayoutEffect(() => {
    if (selecting) {
      restoreFocus.current = true;
      picker.current?.scrollIntoView({ block: "start", behavior: "instant" });
      instructions.current?.focus({ preventScroll: true });
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      (manualTrigger.current || picker.current)?.focus({ preventScroll: true });
    }
  }, [selecting]);
  useEffect(() => {
    return () => {
      if (centerRequest.current) window.clearTimeout(centerRequest.current.timer);
      centerRequest.current = null;
    };
  }, [selecting]);
  useEffect(() => {
    if (!canPick) {
      setPicking(false);
      setSaving(false);
    }
  }, [canPick]);

  const zoomBy = step => frame.current?.contentWindow?.postMessage({ source: "rollapp", type: "zoom-map", step }, window.location.origin);
  const visibleError = error || (selecting && pickError);

  return <div ref={picker} tabIndex={-1} className="friend-map-stage outline-none" data-map-picking={selecting || undefined}>
    {selecting ? <p ref={instructions} tabIndex={-1} className="text-xs text-muted-foreground outline-none">
      Совместите метку со своим местом. После подтверждения точка будет видна взаимным друзьям {locationTtlMinutes} минут.
    </p> : (locationAction || offerManual) && <ControlBar className="flex flex-wrap gap-2" aria-label="Моя точка">
      {locationAction}
      {offerManual && <PageActionButton ref={manualTrigger} type="button" variant="outline" disabled={!mapLoaded}
        onClick={() => { setPickError(""); setPicking(true); }}>Указать на карте</PageActionButton>}
    </ControlBar>}
    {!selecting && locationFeedback}
    <div className="friend-map-canvas">
      <iframe ref={frame} src="/map-frame.html" title="Друзья на Яндекс Картах"
        onLoad={() => { ready.current = true; send(); }} />
      {selecting && <MapPin className="pointer-events-none absolute start-1/2 top-1/2 size-9 -translate-x-1/2 -translate-y-full fill-background text-primary drop-shadow-md" aria-hidden="true" />}
      {selecting && <ControlBar className="friend-map-zoom" aria-label="Масштаб карты">
        <Button type="button" size="icon" variant="outline" data-control-icon aria-label="Приблизить карту" disabled={saving || !mapLoaded} onClick={() => zoomBy(1)}><Plus aria-hidden="true" /></Button>
        <Button type="button" size="icon" variant="outline" data-control-icon aria-label="Отдалить карту" disabled={saving || !mapLoaded} onClick={() => zoomBy(-1)}><Minus aria-hidden="true" /></Button>
      </ControlBar>}
    </div>
    {visibleError && <p className="text-xs text-destructive" role="alert">{visibleError}</p>}
    {selecting &&
      <ControlBar className="friend-map-picker-actions" aria-label="Подтверждение точки">
        <Button type="button" className="min-w-0 flex-1" aria-label="Показать эту точку" disabled={saving || !mapLoaded} onClick={() => {
          if (!frame.current?.contentWindow || centerRequest.current) return;
          const requestId = crypto.randomUUID();
          centerRequest.current = { id: requestId, timer: window.setTimeout(() => {
            centerRequest.current = null;
            setSaving(false);
            setPickError("Карта пока не передала точку. Попробуйте снова.");
          }, 3000) };
          setPickError("");
          setSaving(true);
          frame.current.contentWindow.postMessage({ source: "rollapp", type: "pick-map-center", requestId }, window.location.origin);
        }}>
          <span className="min-[390px]:hidden">Показать точку</span>
          <span className="hidden min-[390px]:inline">Показать эту точку</span>
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={() => setPicking(false)}>Отмена</Button>
      </ControlBar>
    }
  </div>;
}

export function FriendMapPage({ accountId }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [locationError, setLocationError] = useState("");
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const readId = useRef(0);
  const geolocationAvailable = typeof navigator !== "undefined" && Boolean(navigator.geolocation);

  const load = useCallback(async ({ quiet = false } = {}) => {
    const request = ++readId.current;
    try {
      const result = await api.get("/friend-map", { accountId });
      if (request !== readId.current) return;
      setData(result);
      setError("");
    } catch (failure) {
      if (!quiet && request === readId.current) setError(failure.message);
    }
  }, [accountId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load({ quiet: true });
    }, REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const location = event => {
      setLocationError("");
      setData(current => current?.preferences.shareLocation ? { ...current, selfLocation: event.detail?.location || current.selfLocation } : current);
      void load({ quiet: true });
    };
    const locationError = event => setLocationError(event.detail?.message || "Не удалось получить геопозицию.");
    const pending = event => setLocating(event.detail?.pending === true);
    window.addEventListener("rollapp:friend-map-location", location);
    window.addEventListener("rollapp:friend-map-location-error", locationError);
    window.addEventListener("rollapp:friend-map-location-pending", pending);
    return () => {
      window.removeEventListener("rollapp:friend-map-location", location);
      window.removeEventListener("rollapp:friend-map-location-error", locationError);
      window.removeEventListener("rollapp:friend-map-location-pending", pending);
    };
  }, [load]);

  const savePreferences = async preferences => {
    const requestLocation = preferences.shareLocation && !data.preferences.shareLocation;
    setBusy(true);
    try {
      const result = await api.patch("/friend-map/preferences", preferences, { accountId });
      readId.current++;
      setData(current => ({ ...current, preferences: result.preferences,
        ...(!result.preferences.shareLocation ? { selfLocation: null, friends: [] } : {}) }));
      window.dispatchEvent(new CustomEvent("rollapp:friend-map-preferences", {
        detail: { ...result.preferences, requestLocation },
      }));
      setLocationError("");
      if (!result.preferences.shareLocation) setLocating(false);
      toast(result.preferences.shareLocation ? "Геопозиция доступна только взаимным друзьям" : "Передача геопозиции выключена");
    } catch (failure) {
      toast(failure.message, "error");
    } finally { setBusy(false); }
  };

  const publishManual = useCallback(async ([longitude, latitude]) => {
    const wrappedLongitude = ((longitude + 180) % 360 + 360) % 360 - 180;
    const result = await api.post("/friend-map/location", { longitude: wrappedLongitude, latitude, accuracyMeters: MAX_FRIEND_LOCATION_ACCURACY_METERS }, { accountId });
    window.dispatchEvent(new CustomEvent("rollapp:friend-map-location", { detail: result }));
    toast("Точка показана взаимным друзьям");
  }, [toast, accountId]);

  const markers = useMemo(() => (data?.friends ?? []).map(friend => ({
    id: `friend:${friend.id}`,
    title: friend.name,
    imageUrl: friend.avatarUrl,
    coordinates: friend.coordinates,
  })), [data?.friends]);

  if (!data && !error) return <LoadingScreen compact />;
  if (!data) return <div className="grid justify-items-center gap-3">
    <EmptyState icon={MapPin} title="Карта пока недоступна" text={error} />
    <Button type="button" variant="outline" onClick={() => void load()}>Повторить</Button>
  </div>;

  const offerManual = data.preferences.shareLocation && (!data.selfLocation
    || data.selfLocation.accuracyMeters >= FRIEND_LOCATION_PRECISE_METERS || Boolean(locationError) || !geolocationAvailable);
  const locationAction = offerManual && geolocationAvailable && <PageActionButton type="button" variant="outline"
    disabled={locating || busy} onClick={() => window.dispatchEvent(new Event("rollapp:friend-map-location-retry"))}>
    Определить геопозицию
  </PageActionButton>;
  const locationStatus = data.preferences.shareLocation && (locating ? "Определяем геопозицию…"
    : locationError || (!geolocationAvailable && "Этот браузер не передаёт геопозицию."));
  const locationFeedback = locationStatus && <p role="status" className="text-xs text-muted-foreground">{locationStatus}</p>;

  return <section className="friend-map-page" aria-label="Карта друзей">
    {data.configured ? <FriendMapCanvas apiKey={data.mapsApiKey} markers={markers} onSelect={setSelectedId} locationTtlMinutes={data.locationTtlMinutes}
      onPick={data.preferences.shareLocation ? publishManual : null} offerManual={offerManual} locationAction={locationAction} locationFeedback={locationFeedback} />
      : <div className="friend-map-stage">
        <EmptyState icon={MapPin} title="Нужен ключ Яндекс Карт"
          text="Добавьте API-ключ с ограничением по HTTP Referer в конфигурацию сервера." />
        {locationAction && <ControlBar className="flex" aria-label="Моя точка">{locationAction}</ControlBar>}
        {locationFeedback}
      </div>}
    <div className="friend-map-sidebar">
      <section className="friend-map-settings" aria-label="Моя геопозиция">
        <h2 className="font-heading text-xl font-semibold">Геопозиция</h2>
        <label className="friend-map-setting">
          <span className="friend-map-setting__copy">
            <strong>Показывать меня взаимным друзьям</strong>
            <small className="text-xs text-muted-foreground">Без обновления точка исчезнет через {data.locationTtlMinutes} минут.</small>
          </span>
          <Switch checked={data.preferences.shareLocation} disabled={busy || (!data.preferences.shareLocation && !geolocationAvailable && !data.configured)}
            onCheckedChange={shareLocation => void savePreferences({ shareLocation, nearbyNotifications: shareLocation ? data.preferences.nearbyNotifications : false })} />
        </label>
        <label className="friend-map-setting">
          <span className="friend-map-setting__copy">
            <strong>Оповещать, когда друг ближе километра</strong>
            <small className="text-xs text-muted-foreground">Уведомление приходит при входе друга в радиус.</small>
          </span>
          <Switch checked={data.preferences.nearbyNotifications}
            disabled={busy || !data.preferences.shareLocation || !data.notificationsConfigured}
            onCheckedChange={nearbyNotifications => void savePreferences({ shareLocation: true, nearbyNotifications })} />
        </label>
        {!data.notificationsConfigured && <p className="text-sm text-muted-foreground">Серверные оповещения ещё не подключены.</p>}
        {data.preferences.shareLocation && data.selfLocation?.accuracyMeters >= FRIEND_LOCATION_PRECISE_METERS &&
          <p className="text-xs text-muted-foreground">Взаимным друзьям видна приблизительная геопозиция. Для оповещений рядом требуется более точная геопозиция.</p>}
      </section>

      {markers.length > 0 ? <ul className="friend-map-items" aria-label="Друзья на карте">
        {data.friends.map(friend => <li key={friend.id} className="friend-map-item" data-selected={selectedId === `friend:${friend.id}` || undefined}>
          <div className="flex min-w-0 items-center gap-3">
            <Avatar user={{ name: friend.name, avatarUrl: friend.avatarUrl }} size="sm" aria-hidden="true" />
            <span className="grid min-w-0 gap-1">
              <strong className="truncate">{friend.name}</strong>
              <small className="text-muted-foreground wrap-anywhere">@{friend.username} · обновлено недавно</small>
            </span>
          </div>
        </li>)}
      </ul> : <p className="text-xs text-muted-foreground" role="status">На карте пока нет друзей.</p>}
    </div>
  </section>;
}
