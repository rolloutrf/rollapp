import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LocateFixed } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { api } from "@/modules/runtime/api.js";
import { useToast } from "@/modules/shell/toast.jsx";

const REFRESH_INTERVAL_MS = 30_000;
const CONTACT_BATCH_SIZE = 200;

export function contactProximityStatus(data, contactId) {
  if (!data?.preferences?.shareLocation) return null;
  if (data.selfLocationApproximate) return { state: "unavailable", label: "Нужна более точная геопозиция" };
  if (!data.selfLocationAvailable) {
    return { state: "pending", label: "Определяем вашу геопозицию…" };
  }
  const proximity = data.contactProximities?.[contactId];
  if (!proximity) return { state: "unavailable", label: "Сейчас недоступно" };
  return {
    state: proximity.band,
    label: `${proximity.label} · ${proximity.approximateDistance}`,
  };
}

export function useContactProximities(contactIds, enabled = true) {
  const idsKey = useMemo(() => JSON.stringify(contactIds || []), [contactIds]);
  const requestId = useRef(0);
  const [state, setState] = useState({ data: null, loading: enabled, error: null, locationError: "", busy: false });
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!enabled) return null;
    const currentRequest = ++requestId.current;
    if (!quiet) setState(current => ({ ...current, loading: current.data == null, error: null }));
    try {
      const contactIds = JSON.parse(idsKey);
      const batches = contactIds.length
        ? Array.from({ length: Math.ceil(contactIds.length / CONTACT_BATCH_SIZE) }, (_, index) => (
            contactIds.slice(index * CONTACT_BATCH_SIZE, (index + 1) * CONTACT_BATCH_SIZE)
          ))
        : [[]];
      const results = await Promise.all(batches.map(batch => (
        api.post("/friend-map/contact-proximities", { contactIds: batch })
      )));
      const result = {
        ...results[0],
        contactProximities: Object.assign({}, ...results.map(item => item.contactProximities || {})),
      };
      if (currentRequest === requestId.current) {
        setState(current => ({ ...current, data: result, loading: false, error: null }));
      }
      return result;
    } catch (error) {
      if (currentRequest === requestId.current) {
        setState(current => ({ ...current, loading: false, error: quiet && current.data ? current.error : error }));
      }
      return null;
    }
  }, [enabled, idsKey]);

  useEffect(() => {
    if (!enabled) {
      requestId.current += 1;
      setState({ data: null, loading: false, error: null, locationError: "", busy: false });
      return undefined;
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load({ quiet: true });
    }, REFRESH_INTERVAL_MS);
    return () => {
      requestId.current += 1;
      window.clearInterval(timer);
    };
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled) return undefined;
    const location = () => {
      setState(current => ({ ...current, locationError: "" }));
      void load({ quiet: true });
    };
    const locationError = event => setState(current => ({
      ...current,
      locationError: event.detail?.message || "Не удалось получить геопозицию.",
    }));
    window.addEventListener("rollapp:friend-map-location", location);
    window.addEventListener("rollapp:friend-map-location-error", locationError);
    return () => {
      window.removeEventListener("rollapp:friend-map-location", location);
      window.removeEventListener("rollapp:friend-map-location-error", locationError);
    };
  }, [enabled, load]);

  const setSharing = useCallback(async (shareLocation) => {
    const preferences = state.data?.preferences || { shareLocation: false, nearbyNotifications: false };
    setState(current => ({ ...current, busy: true, error: null }));
    try {
      const result = await api.patch("/friend-map/preferences", {
        shareLocation,
        nearbyNotifications: shareLocation ? preferences.nearbyNotifications : false,
      });
      setState(current => ({
        ...current,
        busy: false,
        locationError: "",
        data: {
          ...(current.data || { contactProximities: {}, selfLocationAvailable: false }),
          preferences: result.preferences,
          ...(!result.preferences.shareLocation && { contactProximities: {}, selfLocationAvailable: false }),
        },
      }));
      window.dispatchEvent(new CustomEvent("rollapp:friend-map-preferences", {
        detail: { ...result.preferences, requestLocation: shareLocation && !preferences.shareLocation },
      }));
      return result.preferences;
    } catch (error) {
      setState(current => ({ ...current, busy: false, error }));
      throw error;
    }
  }, [state.data?.preferences]);

  return { ...state, reload: load, setSharing };
}

export function ContactProximityControls({ proximity }) {
  const toast = useToast();
  const geolocationAvailable = typeof navigator !== "undefined" && Boolean(navigator.geolocation);
  const sharing = proximity.data?.preferences?.shareLocation === true;
  const toggle = async (shareLocation) => {
    try {
      await proximity.setSharing(shareLocation);
      toast(shareLocation
        ? "Геопозиция доступна только взаимным друзьям"
        : "Определение геопозиции выключено");
    } catch (error) {
      toast(error.message, "error");
    }
  };
  return (
    <section className="contacts-proximity" aria-label="Близость контактов">
      <label className="contacts-proximity__setting">
        <span className="contacts-proximity__copy">
          <strong><LocateFixed aria-hidden="true" />Определять мою геопозицию</strong>
          <small>В контактах видна только округлённая близость. Свежие координаты доступны только взаимным друзьям и исчезают через {proximity.data?.locationTtlMinutes || 10} минут.</small>
        </span>
        <Switch
          checked={sharing}
          disabled={proximity.loading || proximity.busy || !proximity.data || !geolocationAvailable}
          aria-label="Определять мою геопозицию"
          onCheckedChange={toggle}
        />
      </label>
      <p className="contacts-proximity__hint">Расстояние появится у контакта со ссылкой на его профиль РОЛЛАПП, когда оба вы включили геопозицию.</p>
      {!geolocationAvailable && <p role="alert" className="contacts-proximity__error">Этот браузер не поддерживает геопозицию.</p>}
      {proximity.locationError && <p role="alert" className="contacts-proximity__error">{proximity.locationError}</p>}
      {proximity.error && <p role="alert" className="contacts-proximity__error">{proximity.error.message}</p>}
    </section>
  );
}
