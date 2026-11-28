import { enabledSphereIds, hasEnabledOptionalSpheres, isSphereEnabled } from "../../../shared/modules/profile/profile-spheres.js";

export function canAccessPrivateSpheres(user) {
  return hasEnabledOptionalSpheres(user);
}

export function canAccessSphere(user, sphere) {
  return isSphereEnabled(user, sphere);
}

export function serviceSwitcherItemsForUser(items, user) {
  const enabled = new Set(enabledSphereIds(user));
  return items.filter((item) => enabled.has(item.id) || (item.id === "rolls" && Boolean(user)));
}
