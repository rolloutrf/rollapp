import { z } from "zod";
import { PROFILE_COMMERCE_FEATURES } from "../../../shared/modules/profile/profile-commerce.js";

const markerPrefix = "commerce:enabled:";
const enabledMarker = (feature) => `${markerPrefix}${feature}`;

export const profileCommercePatchSchema = z.object(Object.fromEntries(
  PROFILE_COMMERCE_FEATURES.map((feature) => [feature, z.boolean().optional()]),
)).strict().refine((patch) => Object.keys(patch).length > 0);

export function readCommercePreferences(storedSpheres) {
  const stored = new Set(storedSpheres);
  return Object.fromEntries(PROFILE_COMMERCE_FEATURES.map((feature) => [feature, stored.has(enabledMarker(feature))]));
}

export function mergeProfileSectionPreferences(storedSpheres, enabledSpheres, commercePreferences) {
  const previous = storedSpheres ?? [];
  // Keep the new settings separate from sphere IDs in the API and in access checks.
  const stored = new Set(enabledSpheres
    ? [...enabledSpheres, ...previous.filter((id) => id?.startsWith(markerPrefix))]
    : previous);
  for (const [feature, enabled] of Object.entries(commercePreferences ?? {})) {
    stored.delete(`commerce:disabled:${feature}`);
    if (enabled) stored.add(enabledMarker(feature));
    else stored.delete(enabledMarker(feature));
  }
  return [...stored];
}

export async function saveCommercePreferences(transaction, userId, preferences) {
  return transaction(async (client) => {
    const { rows: [user] } = await client.query("SELECT enabled_spheres FROM users WHERE id=$1 FOR UPDATE", [userId]);
    if (!user) return null;
    const sections = mergeProfileSectionPreferences(user.enabled_spheres, null, preferences);
    const { rows: [saved] } = await client.query(
      "UPDATE users SET enabled_spheres=$2::text[] WHERE id=$1 RETURNING *", [userId, sections],
    );
    return saved;
  });
}
