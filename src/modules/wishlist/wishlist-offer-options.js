import { useEffect, useState } from "react";
import { api } from "@/modules/runtime/api.js";

export function useWishlistOfferOptions(path, delay = 0) {
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await api.get(path, { signal: request.signal });
        if (!request.signal.aborted) setResult({ path, revision, data });
      } catch (error) {
        if (!request.signal.aborted) setResult({ path, revision, error: error.message });
      }
    }, delay);
    return () => { clearTimeout(timer); request.abort(); };
  }, [path, revision, delay]);
  return { ...(result?.path === path && result.revision === revision ? result : {}), retry: () => setRevision(value => value + 1) };
}

export function useWishlistOfferBuyers(space, search) {
  const filters = search.trim();
  const path = `/wishlist-business/${space}/buyers${filters ? `?search=${encodeURIComponent(filters)}` : ""}`;
  return useWishlistOfferOptions(path, filters ? 250 : 0);
}
