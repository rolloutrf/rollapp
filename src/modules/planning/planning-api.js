import { api } from "@/modules/runtime/api.js";

// Capture the selected space per render so pending saves cannot cross into another board.
export function planningApi(spaceId, view) {
  const path = (suffix) => `/planning/${suffix}?${new URLSearchParams({ space: spaceId, ...(view === "calendar" ? { view } : {}) })}`;
  return {
    get: (suffix) => api.get(path(suffix)),
    post: (suffix, body) => api.post(path(suffix), body),
    patch: (suffix, body) => api.patch(path(suffix), body),
    delete: (suffix) => api.delete(path(suffix)),
  };
}
