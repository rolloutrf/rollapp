import { useEffect, useRef, useState } from "react";
import { api } from "@/modules/runtime/api.js";
import { FRIEND_LOCATION_PRECISE_METERS, MAX_FRIEND_LOCATION_ACCURACY_METERS } from "../../../shared/modules/map/friend-location.js";

const LOCATION_REFRESH_INTERVAL_MS = 45_000;
const LOCATION_RESUME_INTERVAL_MS = 15_000;
const STATUS_REFRESH_INTERVAL_MS = 5 * 60_000;

function locationErrorMessage(error) {
  if (error?.code === 1) return "Доступ к геопозиции запрещён в настройках браузера.";
  if (error?.code === 2) return "Устройство пока не передало координаты. Попробуйте ещё раз или укажите точку на карте.";
  if (error?.code === 3) return "Определение геопозиции заняло слишком много времени.";
  return "Не удалось получить геопозицию.";
}

function notify(type, detail = {}) {
  window.dispatchEvent(new CustomEvent(`rollapp:friend-map-${type}`, { detail }));
}

function readPosition(enableHighAccuracy, timeout) {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, {
    enableHighAccuracy, maximumAge: enableHighAccuracy ? 0 : 20_000, timeout,
  }));
}

async function hasLocationPermission() {
  try { return (await navigator.permissions?.query({ name: "geolocation" }))?.state === "granted"; }
  catch { return false; }
}

async function findPosition(canContinue) {
  let approximate;
  try {
    approximate = await readPosition(false, 7_000);
    if (approximate.coords.accuracy < FRIEND_LOCATION_PRECISE_METERS) return approximate;
  } catch (error) {
    if (error?.code === 1) throw error;
  }
  if (!canContinue()) return null;
  try {
    const precise = await readPosition(true, 12_000);
    return approximate && approximate.coords.accuracy < precise.coords.accuracy ? approximate : precise;
  }
  catch (error) {
    if (approximate && error?.code !== 1) return approximate;
    throw error;
  }
}

export function FriendLocationReporter({ userId }) {
  const [sharing, setSharing] = useState(false);
  const consent = useRef(false);
  const requestOnEnable = useRef(false);

  useEffect(() => {
    let active = true;
    let revision = 0;
    const updateSharing = enabled => { consent.current = enabled; setSharing(enabled); };
    const load = () => {
      const request = ++revision;
      return api.get("/friend-map/status", { accountId: userId })
        .then(result => { if (active && request === revision) updateSharing(result.preferences.shareLocation); })
        .catch(() => {});
    };
    void load();
    const timer = window.setInterval(load, STATUS_REFRESH_INTERVAL_MS);
    const update = event => {
      revision++;
      const enabled = event.detail?.shareLocation === true;
      if (enabled && !consent.current) requestOnEnable.current = true;
      if (!enabled) requestOnEnable.current = false;
      updateSharing(enabled);
    };
    window.addEventListener("rollapp:friend-map-preferences", update);
    return () => {
      active = false;
      consent.current = false;
      requestOnEnable.current = false;
      window.clearInterval(timer);
      window.removeEventListener("rollapp:friend-map-preferences", update);
    };
  }, [userId]);

  useEffect(() => {
    if (!sharing || !navigator.geolocation) return undefined;
    const controller = new AbortController();
    const canContinue = () => consent.current && !controller.signal.aborted && !document.hidden;
    let lastAttempt = 0;
    let locating = false;
    let denied = false;
    const locate = async (explicit = false) => {
      if (!canContinue() || locating || (!explicit && (denied || Date.now() - lastAttempt < LOCATION_RESUME_INTERVAL_MS))) return;
      locating = true;
      lastAttempt = Date.now();
      let reading = false;
      try {
        if (!explicit && !await hasLocationPermission()) return;
        if (!canContinue()) return;
        reading = true;
        notify("location-pending", { pending: true });
        const position = await findPosition(canContinue);
        if (!position || !canContinue()) return;
        const { longitude, latitude, accuracy } = position.coords;
        if (![longitude, latitude, accuracy].every(Number.isFinite) || accuracy < 0) {
          throw new Error("Устройство вернуло неполные координаты. Попробуйте ещё раз.");
        }
        const result = await api.post("/friend-map/location", {
          longitude, latitude,
          accuracyMeters: Math.min(MAX_FRIEND_LOCATION_ACCURACY_METERS, accuracy),
        }, { signal: controller.signal, accountId: userId });
        if (canContinue()) { denied = false; notify("location", result); }
      } catch (error) {
        if (!canContinue()) return;
        if (error.status === 403) { consent.current = false; setSharing(false); }
        if (error.code === 1) denied = true;
        if (error.status !== 429) notify("location-error", { code: typeof error.code === "number" ? error.code : null, message: typeof error.code === "number" ? locationErrorMessage(error) : error.message });
      } finally {
        locating = false;
        if (reading && consent.current && !controller.signal.aborted) notify("location-pending", { pending: false });
      }
    };
    const resume = () => { void locate(); };
    const retry = () => { void locate(true); };
    const requestPermission = requestOnEnable.current;
    requestOnEnable.current = false;
    void locate(requestPermission);
    const timer = window.setInterval(resume, LOCATION_REFRESH_INTERVAL_MS);
    window.addEventListener("focus", resume);
    window.addEventListener("rollapp:friend-map-location-retry", retry);
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      window.removeEventListener("rollapp:friend-map-location-retry", retry);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [sharing, userId]);

  return null;
}
