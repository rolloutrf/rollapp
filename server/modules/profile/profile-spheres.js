import { z } from "zod";
import { PROFILE_SPHERE_IDS } from "../../../shared/modules/profile/profile-spheres.js";

// Additive and deliberately separate from verify-only production startup.
export const profileSpheresColumn = "ALTER TABLE users ADD COLUMN IF NOT EXISTS enabled_spheres TEXT[] NOT NULL DEFAULT ARRAY['wishlist']::TEXT[]";

export const profileSpheresPatchSchema = z.array(z.enum(PROFILE_SPHERE_IDS))
  .max(PROFILE_SPHERE_IDS.length);

export function privateSphereFromRequest(req) {
  const explicit = String(req.params?.sphere || req.body?.sphere || req.query?.sphere || "");
  if (PROFILE_SPHERE_IDS.includes(explicit) && explicit !== "wishlist") return explicit;
  const pathname = String(req.path || req.originalUrl || "").split("?", 1)[0];
  if (pathname.startsWith("/api/identity")) return "identity";
  if (pathname.startsWith("/api/health")) return "health";
  if (pathname.startsWith("/api/education")) return "education";
  if (pathname.startsWith("/api/career") || pathname.startsWith("/api/contacts")) return "career";
  return null;
}
