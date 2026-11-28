export const PROFILE_SPHERE_IDS = Object.freeze([
  "identity",
  "health",
  "wishlist",
  "education",
  "career",
]);

export const OPTIONAL_PROFILE_SPHERE_IDS = Object.freeze(
  PROFILE_SPHERE_IDS.filter((sphere) => sphere !== "wishlist"),
);

export const DEFAULT_ENABLED_SPHERES = Object.freeze(["wishlist"]);

export function normalizeEnabledSpheres(value, accountType = "personal") {
  if (accountType === "business") return [...DEFAULT_ENABLED_SPHERES];
  const requested = new Set(Array.isArray(value) ? value : []);
  requested.add("wishlist");
  return PROFILE_SPHERE_IDS.filter((sphere) => requested.has(sphere));
}

export function enabledSphereIds(account) {
  const stored = account?.enabledSpheres ?? account?.enabled_spheres;
  if (Array.isArray(stored)) {
    return normalizeEnabledSpheres(stored, account?.accountType ?? account?.account_type);
  }
  // Compatibility for component fixtures and clients created before per-sphere
  // preferences existed. Persisted accounts always receive enabled_spheres.
  if (account?.canDiscoverSpheres === true || account?.can_discover_spheres === true) {
    return [...PROFILE_SPHERE_IDS];
  }
  return [...DEFAULT_ENABLED_SPHERES];
}

export function isSphereEnabled(account, sphere) {
  return PROFILE_SPHERE_IDS.includes(sphere) && enabledSphereIds(account).includes(sphere);
}

export function hasEnabledOptionalSpheres(account) {
  return OPTIONAL_PROFILE_SPHERE_IDS.some((sphere) => isSphereEnabled(account, sphere));
}
